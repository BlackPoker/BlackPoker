/** 2枚組の兵士（リアニメーター・破砕士・策士・騎士）のアクションの記録が、本当に起きたことと合うか（#746） */
import { describe, expect, it } from "vitest";
import { act, Board, codes, pass, passAll, play, refresh, resolved, setGrave, settle, Side, submit, takeCard, waiting } from "../rules-vnext/extraGame";
import { choose, pairBoard, PAIRS, passToChoice } from "../rules-vnext/extraPairs";
import { record } from "./gameLogSupport";

const start = (mine: Side, theirs: Side = {}, prepare: (b: Board) => void = () => {}) => {
  const b = pairBoard(mine, theirs);
  prepare(b);
  refresh(b.session);
  return { ...b, log: record(b.session), names: { me: b.me.name, foe: b.foe.name } };
};
const SHOWN = ["STATE", "DEFEATED", "DRAW", "LIFE", "RESOLVE", "切札"];
const lines = (messages: readonly string[], ...starts: string[]) => messages.filter((m) => (starts.length ? starts : SHOWN).some((s) => m.startsWith(`[${s}]`)));
const mark = (code: string) => `${{ S: "♠", H: "♡", D: "♢", C: "♣" }[code[0]]}${code.slice(1)}`;

describe.each(PAIRS.map((p) => [p.title, p] as const))("%sの召喚と再生", (title, pair) => {
  const unit = `${title} ${mark(pair.trump)}+${mark(pair.key)}`;

  it("場に出たことを、2枚の札の名前と、切札とキーカードを合わせたことが分かる1行で書く。切札が墓地へ行ったとは書かない", () => {
    const { session, me, log, names } = start({ trumps: [pair.trump], hand: [pair.key, "H9"], field: ["-C2"] }, {}, (b) => setGrave(b.me));
    play(session, me, `action.${pair.quick}`, [pair.key]);
    passToChoice(session);
    settle(session);
    for (const l of [log.both, log.p1, log.p2]) {
      expect(l.filter((m) => m.includes(title) && m.includes("場に出ました"))).toEqual([`[STATE] ${names.me} の ${unit} が、切札とキーカードを合わせて場に出ました`]);
      expect(l.join("\n")).not.toMatch(new RegExp(`${title} ${mark(pair.trump)} が墓地へ`));
    }
  });

  it("解決する前に切札が裏になったら、そう書く", () => {
    const { session, me, log, names } = start({ trumps: [pair.trump], hand: [pair.key], field: ["-C2"] });
    play(session, me, `action.${pair.summon}`, [pair.key]);
    me.trumps[0].face = "down";
    refresh(session);
    passToChoice(session);
    expect(lines(log.both, "RESOLVE")).toEqual([`[RESOLVE] 「${title}召喚」は切札が裏になり、効果を発揮せずに解決されました (発動者: ${names.me})`]);
  });

  it("墓地へ移った2枚と、切札に戻った札を、起きた順に書く。対象だったときの名前にも、札を2枚とも書く", () => {
    const { session, foe, log, names } = start({ trumps: ["S2"], field: ["SK"] }, { field: [`${pair.trump}+${pair.key}`] });
    act(session, { action: "action.slash", target: foe.field[0].unitId });
    settle(session);
    for (const l of [log.both, log.p1, log.p2]) {
      const shown = lines(l, "DEFEATED", "切札", "RESOLVE").filter((m) => m.includes(title));
      expect(shown).toEqual([
        `[DEFEATED] ${names.foe} の ${unit} が墓地へ送られました`,
        `[RESOLVE] 「スラッシュ」が解決されました (発動者: ${names.me}、対象: ${names.foe} の ${unit})`,
        `[切札] ${names.foe} の ${title} ${mark(pair.trump)} が墓地から表切札として置かれました`,
        `[RESOLVE] 「${title}再生」が解決されました (発動者: ${names.foe})`,
      ]);
    }
  });

  it("再生が解決する前に、墓地から J がなくなっていたら、理由を書く", () => {
    const { session, foe, log, names } = start({ trumps: ["S2"], field: ["SK"] }, { field: [`${pair.trump}+${pair.key}`] });
    act(session, { action: "action.slash", target: foe.field[0].unitId });
    const j = takeCard(foe, pair.trump);
    foe.life.push(j);
    const pending = session.state.pendingGraveTopSelections[0];
    pending.candidateCardIds = pending.candidateCardIds.filter((id: string) => id !== j.id);
    refresh(session);
    settle(session);
    expect(lines(log.both, "RESOLVE")).toContain(`[RESOLVE] 「${title}再生」は選べるものがなく、効果を発揮せずに解決されました (発動者: ${names.foe})`);
  });
});

describe.each(PAIRS.map((p) => [p.title, p] as const))("%sが対象のリクエスト", (title, pair) => {
  const target = `${title} ${mark(pair.trump)}+${mark(pair.key)}`, logged = { name: title, cardCode: `${pair.trump}+${pair.key}` };
  const hand = ["H3", "H2", "C2", "C3", "S8", "S9"].filter((c) => c !== pair.key);
  const setup = () => {
    const b = start({ field: ["C4", `${pair.trump}+${pair.key}`, "-D7", "-D8"], hand });
    const [h3, h2, c2, c3, s8, s9] = b.me.hand.map((c: any) => c.id), [soldier, two] = b.me.field.map((u: any) => u.unitId);
    const up = (unitId: string) => act(b.session, { action: "action.up", key: h3, discard: h2, target: unitId });
    /** 対象変更を解決して、アップの対象を want にする */
    const change = (want: string) => {
      act(b.session, { action: "action.changeTarget", key: `${c2}+${c3}` });
      while (b.session.state.stage.requests.length > 1) {
        const { source, patterns, catalog } = waiting(b.session);
        if (source.type === "ACTION_REQUEST") pass(b.session);
        else submit(b.session, Math.max(0, patterns.findIndex((p) => JSON.stringify(catalog.effectSelections?.[p.effectSelectionRef!] ?? "").includes(want))));
      }
      settle(b.session);
    };
    const bounce = (unitId: string) => act(b.session, { action: "action.unsummons", key: `${s8}+${s9}`, target: unitId });
    /** 対戦の記録に残った、アップの対象の名前。リクエストしたときと、その後の、判断に答えるたびのもの */
    const targets = () => {
      const events: any[] = b.session.logRecorder.getMatchLog().events as any;
      const id = events.find((e) => e.type === "request.created" && e.actionRef === "action.up").requestId;
      const created = events.find((e) => e.type === "request.created" && e.requestId === id).targetUnit;
      return { created, answered: events.flatMap((e) => (e.type === "decision.responded" && e.targetUnits?.[id] ? [e.targetUnits[id]] : [])) };
    };
    const resolvedUp = () => [b.log.both, b.log.p1, b.log.p2].map((l) => lines(l, "RESOLVE").filter((m) => m.startsWith("[RESOLVE] 「アップ」")));
    return { ...b, soldier, two, up, change, bounce, targets, resolvedUp };
  };

  it("リクエストしたときと、判断に答えるたびの名前に、札を2枚とも書く", () => {
    const { session, two, up, targets, resolvedUp, myKey, names } = setup();
    up(two);
    passAll(session);
    const targetUnit = { playerId: myKey, ...logged };
    expect(targets()).toEqual({ created: targetUnit, answered: [targetUnit, targetUnit] }); // 2人のパス
    for (const l of resolvedUp()) expect(l).toEqual([`[RESOLVE] 「アップ」が解決されました (発動者: ${names.me}、対象: ${names.me} の ${target})`]);
  });

  it("対象変更でこの兵士に変わったときの名前にも、札を2枚とも書く。その後に対象を失った行も同じ", () => {
    const { session, soldier, two, up, change, bounce, targets, resolvedUp, myKey, names } = setup();
    up(soldier);
    change(two);
    bounce(two);
    passAll(session);
    const { created, answered } = targets();
    expect(created).toEqual({ playerId: myKey, name: "一般兵", cardCode: "C4" });
    expect([answered[0], answered.at(-1)]).toEqual([created, { playerId: myKey, ...logged }]);
    for (const l of resolvedUp()) expect(l).toEqual([expect.stringMatching(/「アップ」は対象を失い、/)]);
    for (const [line] of resolvedUp()) expect(line.endsWith(`、対象: ${names.me} の ${target})`)).toBe(true);
  });

  it("対象を失ったときは、失う直前の名前で、札を2枚とも書く", () => {
    const { session, two, up, bounce, resolvedUp, names } = setup();
    up(two);
    bounce(two);
    passAll(session);
    for (const [line] of resolvedUp()) {
      expect(line).toContain("「アップ」は対象を失い、");
      expect(line.endsWith(`、対象: ${names.me} の ${target})`)).toBe(true);
    }
  });
});

describe.each(PAIRS.map((p) => [p.title, p] as const))("対象の%sが、解決の前に場を離れる。対象を失った行の名前は、場を離れた行の名前と同じ", (title, pair) => {
  const spec = `${pair.trump}+${pair.key}`, unit = `${title} ${mark(pair.trump)}+${mark(pair.key)}`;
  type Started = ReturnType<typeof start>;
  /** 手札のカードの ID を、"C10+H10" のように書いた札の名前から作る */
  const ids = ({ me }: Started, cards: string) => cards.split("+").map((c) => me.hand.find((h: any) => `${h.suit}${h.rank}` === c).id).join("+");
  /** ステージの一番上だけを解決する。効果の選択は、始めの選択肢 */
  const resolveTop = ({ session }: Started) => {
    const rest = session.state.stage.requests.length - 1;
    settle(session);
    while (session.state.stage.requests.length > rest) { pass(session); settle(session); }
  };
  /** 「アクションは対象を失い」の行の、対象の名前。だれが見ても同じ */
  const lostTarget = ({ log }: Started, action: string) => {
    const [both, ...others] = [log.both, log.p1, log.p2].map((l) => lines(l, "RESOLVE").filter((m) => m.startsWith(`[RESOLVE] 「${action}」は対象を失い、`)));
    expect(others).toEqual([both, both]);
    expect(both).toHaveLength(1);
    return both[0].match(/、対象: (.*)\)$/)?.[1];
  };
  /** 2枚組の兵士を、防壁2体にする */
  const reverse = (b: Started, target: string) => { act(b.session, { action: "action.reverse", key: ids(b, "C10+H10"), target }); resolveTop(b); };

  it("防壁2体になる", () => {
    const b = start({ field: ["-D7", "-D8", spec], hand: ["H3", "H2", "C10", "H10"] });
    const target = b.me.field[2].unitId;
    act(b.session, { action: "action.up", key: ids(b, "H3"), discard: ids(b, "H2"), target });
    reverse(b, target);
    passAll(b.session);
    expect(b.me.field.map((u: any) => u.face)).toEqual(Array(4).fill("down"));
    // リバースで変わったことは、リバースの解決の行で分かる（[STATE] の行はない）
    expect(b.log.both).toContain(`[RESOLVE] 「リバース」が解決されました (発動者: ${b.names.me}、対象: ${b.names.me} の ${unit})`);
    expect(lostTarget(b, "アップ")).toBe(`${b.names.me} の ${unit}`);
  });

  it("防壁2体になった後の1体を対象にする。もう1体が先に場を離れて、番号が詰まってから手札へ", () => {
    const b = start({ field: ["-D7", "-D8", spec], hand: ["D4", "D6", "C10", "H10", "S8", "S9", "C8", "C9"] });
    reverse(b, b.me.field[2].unitId);
    const [, , first, target] = b.me.field.map((u: any) => u.unitId);
    act(b.session, { action: "action.twist", key: ids(b, "D4"), discard: ids(b, "D6"), target });
    act(b.session, { action: "action.unsummons", key: ids(b, "S8+S9"), target: first });
    resolveTop(b);
    act(b.session, { action: "action.unsummons", key: ids(b, "C8+C9"), target });
    passAll(b.session);
    expect(lines(b.log.both, "STATE").filter((l) => l.includes("手札へ"))).toEqual(Array(2).fill(`[STATE] ${b.names.me} の 防壁③ が手札へ戻りました`));
    expect(lostTarget(b, "ツイスト")).toBe(`${b.names.me} の 防壁③`);
    // 防壁になった後の行には、だれの記録にも札の名前を書かない
    const lost = lines(b.log.both, "RESOLVE").filter((l) => l.includes("ツイスト"));
    expect(lost.join()).not.toMatch(/[♠♡♢♣]/);
  });

  it.each([
    ["誘惑で手札へ", "H3", (b: Started, target: string) => act(b.session, { action: "action.allure", target }), "[STATE]", "手札へ戻りました"],
    ["救済でライフへ", "H8", (b: Started) => act(b.session, { action: "action.salvation", key: ids(b, "H9") }), "[STATE]", "ライフの一番上へ戻りました"],
    ["リセットで墓地へ", "C8", (b: Started) => act(b.session, { action: "action.reset" }), "[DEFEATED]", "墓地へ送られました"],
  ] as const)("%s", (_, trump, leave, tag, how) => {
    const b = start({ trumps: [trump], field: ["-D7", "-D8", spec, "H4"], hand: ["H2", "C2", "H9"] });
    const target = b.me.field[2].unitId;
    act(b.session, { action: "action.up", key: ids(b, "H2"), discard: ids(b, "C2"), target });
    leave(b, target);
    passAll(b.session);
    for (const l of [b.log.both, b.log.p1, b.log.p2]) expect(l.filter((m) => m.includes(title) && m.includes(how))).toEqual([`${tag} ${b.names.me} の ${unit} が${how}`]);
    expect(lostTarget(b, "アップ")).toBe(`${b.names.me} の ${unit}`);
  });
});

describe.each(PAIRS.map((p) => [p.title, p] as const))("%sがライフへ戻る", (title, pair) => {
  const unit = `${title} ${mark(pair.trump)}+${mark(pair.key)}`, spec = `${pair.trump}+${pair.key}`;

  /** 並べる順を、最初の選択肢か最後の選択肢で答えて、解決し終わるまで進める */
  const finish = (session: any, last: boolean) => {
    while (waiting(session).source.type === "EFFECT_RESOLUTION") submit(session, last ? waiting(session).patterns.length - 1 : 0);
  };

  it.each([false, true])("ドレイン：ライフの一番下へ戻ったことを、札を2枚とも書いた1行で書く（並べる順が違っても同じ：%s）", (last) => {
    const { session, log, names } = start({ trumps: ["S3"], field: [spec] });
    act(session, { action: "action.drain" });
    passToChoice(session);
    finish(session, last);
    for (const l of [log.both, log.p1, log.p2]) expect(lines(l, "STATE", "DEFEATED", "切札")).toEqual([`[STATE] ${names.me} の ${unit} がライフの一番下へ戻りました`]);
  });

  it.each([false, true])("救済：ライフの一番上へ戻ったことを、札を2枚とも書いた1行で書く（並べる順が違っても同じ：%s）", (last) => {
    const { session, me, log, names } = start({ trumps: ["H8"], field: [spec], hand: ["H2"] }, { field: ["C6"] });
    play(session, me, "action.salvation", ["H2"]);
    passToChoice(session);
    finish(session, last);
    for (const l of [log.both, log.p1, log.p2]) expect(lines(l, "STATE", "DEFEATED").filter((m) => m.includes(title))).toEqual([`[STATE] ${names.me} の ${unit} がライフの一番上へ戻りました`]);
  });
});

describe("先読み", () => {
  it.each([["top", "一番上"], ["bottom", "一番下"]])("%s：引いた枚数と、手札1枚をライフの%sに置いたことを書く。札の名前は、本人だけが見る", (position, place) => {
    const { session, me, log, names, myKey, foeKey } = start({ field: ["DJ+C5"], hand: ["S9"] }, {}, (b) => b.me.life.unshift(takeCard(b.me, "H4"), takeCard(b.me, "D6")));
    act(session, { action: "action.strategistPredict" });
    choose(session, "H4");
    choose(session, position);
    const expected = (card: string) => [
      expect.stringMatching(new RegExp(`^\\[DRAW\\] .*${names.me} がライフから 2枚 ドローしました`)),
      `[STATE] ${names.me} が手札1枚${card}をライフの${place}に置きました`,
      `[RESOLVE] 「先読み」が解決されました (発動者: ${names.me})`,
    ];
    const withoutDrive = (l: string[]) => lines(l, "DRAW", "STATE", "RESOLVE").filter((m) => !m.includes("drive")).sort();
    expect(withoutDrive(log[myKey])).toEqual(expected("（♡4）").sort());
    for (const l of [log[foeKey], log.both]) {
      expect(withoutDrive(l)).toEqual(expected("").sort());
      expect(l.join("\n")).not.toMatch(/♡4|♢6|♠9/);
    }
    expect(JSON.stringify(log.flashes)).not.toMatch(/♡4|♢6|♠9/);
    expect(codes(me.hand)).toEqual(["S9", "D6"]);
  });
});

describe("ほかの記録", () => {
  it("転生召喚：墓地へ移った対象と、墓地から場に出た兵士を書く", () => {
    const { session, me, log, names } = start({ field: ["SJ+H5", "S4"] }, {}, (b) => setGrave(b.me, "C7"));
    act(session, { action: "action.reincarnationSummon", target: me.field[1].unitId });
    choose(session, "C7");
    settle(session);
    expect(lines(log.both, "DEFEATED", "STATE").filter((m) => !m.includes("drive"))).toEqual([
      `[DEFEATED] ${names.me} の 一般兵 ♠4 が墓地へ送られました`,
      `[STATE] ${names.me} の 一般兵 ♣7 が墓地から場に出ました`,
    ]);
  });

  it("粉砕：対象にした相手の伏せた防壁は、番号だけを書く。札の名前は、だれの記録の対象にも書かない", () => {
    const { session, log, names } = start({ field: ["HJ+D5"] }, { field: ["-C5", "-C6"] });
    submit(session, waiting(session).patterns.findIndex((p) => p.targetSelectionRef !== undefined && waiting(session).catalog.targetSelections[p.targetSelectionRef].targetUnitId?.startsWith("hidden")));
    settle(session);
    for (const l of [log.both, log.p1, log.p2]) expect(lines(l, "RESOLVE")).toEqual([`[RESOLVE] 「粉砕」が解決されました (発動者: ${names.me}、対象: ${names.foe} の 防壁①)`]);
  });

  it("転生召喚で墓地が空でも、対象が墓地へ移ったことを書き、効果がなかったとは書かない", () => {
    const { session, me, log } = start({ field: ["SJ+H5", "S4"] }, {}, (b) => setGrave(b.me));
    act(session, { action: "action.reincarnationSummon", target: me.field[1].unitId });
    settle(session);
    expect(log.both.join("\n")).not.toContain("効果を発揮せずに");
    expect(lines(log.both, "DEFEATED")).toHaveLength(1);
  });

  it("薙払：相手の場にキャラクターがいなければ、理由を書く", () => {
    const { session, log, names } = start({ field: ["CJ+S5"] });
    act(session, { action: "action.knightSweep" });
    expect(lines(log.both, "RESOLVE")).toEqual([`[RESOLVE] 「薙払」は対戦相手のキャラクターがいないため、効果を発揮せずに解決されました (発動者: ${names.me})`]);
  });

  it("破砕士召喚：移した相手の防壁と、場に出た破砕士を書く。2体を選んだとは書かない", () => {
    const { session, me, foe, log, names } = start({ trumps: ["HJ"], hand: ["D5"], field: ["-C2"] }, { field: ["-C5", "C6"] });
    play(session, me, "action.summonWallBreaker", ["D5"]);
    passToChoice(session);
    submit(session, 1);
    settle(session);
    expect(foe.field).toHaveLength(1);
    expect(lines(log.both, "DEFEATED", "STATE").filter((m) => !m.includes("drive"))).toEqual([
      `[DEFEATED] ${names.foe} の 防壁① が墓地へ送られました`,
      `[STATE] ${names.me} の 破砕士 ♡J+♢5 が、切札とキーカードを合わせて場に出ました`,
    ]);
  });

  it("防壁にされた2枚組の兵士は、2体の防壁になったと書く。相手にも、もう一度札の名前は書かない", () => {
    const { session, log, names, me } = start({ trumps: ["H7"], field: ["SJ+H5"] });
    act(session, { action: "action.end" });
    for (let i = 0; i < 30 && !me.field.every((u: any) => u.face === "down"); i++) {
      const { patterns } = session.advance() as any && (session.advance() as any).request;
      const at = patterns.findIndex((p: any) => p.kind === "PASS");
      submit(session, at >= 0 ? at : patterns.length - 1);
    }
    expect(lines(log.both, "STATE")).toContain(`[STATE] ${names.me} の リアニメーター ♠J+♡5 が 防壁 2体 になりました`);
    expect(resolved(session, "action.reanimatorRevive")).toHaveLength(0);
    passAll(session);
  });
});
