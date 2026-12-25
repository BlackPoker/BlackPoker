/** 切札 ドレイン・救済・修繕のアクションの記録が、本当に起きたことと合うか（#743） */
import { describe, expect, it } from "vitest";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { act, arm, Board, board, extraRules, name, pass, passAll, play, putUnit, refresh, setGrave, settle, Side, submit, unitOf, waiting } from "../rules-vnext/extraGame";
import { findTrumpChanges } from "../../engine/session/playtest/TrumpLog";
import { record } from "./gameLogSupport";

const start = (mine: Side, theirs: Side = {}, prepare: (b: Board) => void = () => {}) => {
  const b = board(mine, theirs);
  prepare(b);
  refresh(b.session);
  return { ...b, log: record(b.session), names: { me: b.me.name, foe: b.foe.name } };
};
const lines = (messages: readonly string[], ...starts: string[]) => messages.filter((m) => starts.some((s) => m.startsWith(`[${s}]`)));
/** 並べる順を、いつも index 番目の選択肢で答える。index が負なら、最後の選択肢 */
const answer = (session: any, index: number) => {
  while (waiting(session).source.type === "EFFECT_RESOLUTION") submit(session, index < 0 ? waiting(session).patterns.length - 1 : index);
};
const SHOWN = ["STATE", "DEFEATED", "DAMAGE", "LIFE", "RESOLVE", "COST"];

describe("ドレイン", () => {
  it("移した兵士の名前と、ダメージ、残りのライフを書く", () => {
    const { session, log, names, foeKey, myKey } = start({ trumps: ["S3"], field: ["S5"] });
    act(session, { action: "action.drain" });
    passAll(session);
    const expected = (left: string) => [
      `[STATE] ${names.me} の 一般兵 ♠5 がライフの一番下へ戻りました`,
      `[DAMAGE] 「ドレイン」で ${names.foe} に 2 ダメージ！ (残りライフ: ${left})`,
      `[RESOLVE] 「ドレイン」が解決されました (発動者: ${names.me})`,
    ];
    expect(lines(log[myKey], ...SHOWN)).toEqual(expected("10枚以上"));
    expect(lines(log[foeKey], ...SHOWN)).toEqual(expected(`${session.state.players[foeKey].life.length}枚`));
  });

  it("伏せた防壁を移したときは、相手にも2人用の記録にも、札の名前を書かない", () => {
    const { session, log, names, foeKey } = start({ trumps: ["S3"], field: ["-SK"] });
    act(session, { action: "action.drain" });
    passAll(session);
    for (const l of [log.both, log[foeKey]]) {
      expect(lines(l, "STATE")).toEqual([`[STATE] ${names.me} の 防壁① がライフの一番下へ戻りました`]);
      expect(l.join("\n")).not.toContain("♠K");
    }
    expect(JSON.stringify(log.flashes)).not.toContain("♠K");
  });

  it("装備兵を移したときは、並べた順が違っても、同じ記録になる", () => {
    const run = (index: number) => {
      const { session, log } = start({ trumps: ["S3"], field: ["S5"] }, {}, (b) => arm(b.me, "S5", "S9"));
      act(session, { action: "action.drain" });
      while (waiting(session).source.type === "ACTION_REQUEST") pass(session);
      submit(session, 0);
      answer(session, index);
      return [log.both, log.p1, log.p2].map((l) => lines(l, ...SHOWN));
    };
    const [one, other] = [run(0), run(-1)];
    expect(one[0]).toContainEqual(expect.stringMatching(/の 装備兵 ♠5\+♠9 がライフの一番下へ戻りました$/));
    expect(other).toEqual(one);
  });

  it("自分の場にキャラクターがいなければ、理由を書く", () => {
    const { session, log, names } = start({ trumps: ["S3"] });
    act(session, { action: "action.drain" });
    passAll(session);
    expect(lines(log.both, ...SHOWN)).toEqual([`[RESOLVE] 「ドレイン」は発動者のキャラクターがいないため、効果を発揮せずに解決されました (発動者: ${names.me})`]);
  });
});

describe("ライフの枚数の見え方（公開レベル：10枚未満のときだけ、枚数が分かる）", () => {
  const leaveLife = (player: any, count: number) => player.grave.push(...player.life.splice(count));
  /** 相手が見る、me のライフの枚数 */
  const seen = ({ session, myKey, foeKey }: Board) =>
    ObservationFactory.createObservation(session.state, foeKey, { components: extraRules.components }).players.find((p) => p.playerId === myKey)!.lifeDisplay;

  it.each([[8, "8", "9"], [9, "9", "10以上"], [10, "10以上", "10以上"]])("自分のライフが%s枚のときにドレインを使うと、相手に見える枚数は %s から %s になる", (count, before, after) => {
    const b = start({ trumps: ["S3"], field: ["S5"] }, {}, ({ me }) => leaveLife(me, count));
    expect(seen(b)).toBe(before);
    act(b.session, { action: "action.drain" });
    passAll(b.session);
    expect([b.me.life.length, seen(b)]).toEqual([count + 1, after]);
  });

  it.each([[13, "10枚以上"], [12, "10枚以上"], [11, "9枚"], [3, "1枚"]])("相手のライフが%s枚なら、ドレインの記録の残りライフは %s", (count, left) => {
    const { session, log, names, myKey } = start({ trumps: ["S3"], field: ["S5"] }, {}, ({ foe }) => leaveLife(foe, count));
    act(session, { action: "action.drain" });
    passAll(session);
    expect(lines(log[myKey], "DAMAGE")).toEqual([`[DAMAGE] 「ドレイン」で ${names.foe} に 2 ダメージ！ (残りライフ: ${left})`]);
  });

  it("救済でライフが増えた後のドローも、残りの枚数が合う", () => {
    const b = start({ trumps: ["H8"], field: ["S5", "S6"], hand: ["H2"] }, { field: ["C7"] }, ({ me, foe }) => { leaveLife(me, 7); leaveLife(foe, 6); });
    play(b.session, b.me, "action.salvation", ["H2"]);
    while (waiting(b.session).source.type === "ACTION_REQUEST") pass(b.session);
    answer(b.session, 0);
    expect([b.me.life.length, b.foe.life.length, seen(b)]).toEqual([9, 7, "9"]);
    act(b.session, { action: "action.end" });
    passAll(b.session);
    expect(lines(b.log.both, "DRAW").map((m) => m.replace(/.*残りライフ: /, ""))).toEqual([`${b.foe.life.length}枚)`]);
  });
});

describe("救済", () => {
  const save = (key: string, mine: string[], theirs: string[], index = 0) => {
    const b = start({ trumps: ["H8"], field: mine, hand: [key] }, { field: theirs });
    play(b.session, b.me, "action.salvation", [key]);
    while (waiting(b.session).source.type === "ACTION_REQUEST" && b.session.state.stage.requests.length > 0) pass(b.session);
    answer(b.session, index);
    return b;
  };

  it("ライフへ戻った兵士を、2人の分とも書く。残った兵士は書かない", () => {
    const { log, names } = save("H6", ["S6", "S5", "S9"], ["C7", "C2"]);
    for (const l of [log.both, log.p1, log.p2]) expect(lines(l, ...SHOWN).sort()).toEqual([
      `[STATE] ${names.me} の 一般兵 ♠6 がライフの一番上へ戻りました`,
      `[STATE] ${names.me} の 一般兵 ♠9 がライフの一番上へ戻りました`,
      `[STATE] ${names.foe} の 一般兵 ♣7 がライフの一番上へ戻りました`,
      `[RESOLVE] 「救済」が解決されました (発動者: ${names.me})`,
    ].sort());
  });

  it("並べた順が違っても、同じ記録になる", () => {
    const run = (index: number) => { const { log } = save("H2", ["S6", "S5", "S9"], ["C7", "C2"], index); return [log.both, log.p1, log.p2]; };
    expect(run(-1)).toEqual(run(0));
  });

  it("当てはまる兵士がいなければ、理由を書く", () => {
    const { log, names } = save("HK", ["S6"], ["C7"]);
    expect(lines(log.both, ...SHOWN)).toEqual([`[RESOLVE] 「救済」は当てはまるものがなく、効果を発揮せずに解決されました (発動者: ${names.me})`]);
  });
});

describe("対象を失ったリクエストには、失う直前の対象の名前を書く。だれが見ても同じ文", () => {
  /** 「対象を失い」の行の、対象の名前 */
  const lostTarget = (log: ReturnType<typeof start>["log"]) => {
    const [both, p1, p2] = [log.both, log.p1, log.p2].map((l) => lines(l, "RESOLVE"));
    expect([p1, p2]).toEqual([both, both]);
    const lost = both.filter((l) => l.includes("は対象を失い、"));
    expect(lost).toHaveLength(1);
    return lost[0].match(/、対象: (.*)\)$/)?.[1];
  };

  it.each(["action.trumpDestroy", "action.close"])("表切札が先に墓地へ：%s の上に切札破壊を積む", (action) => {
    const { session, log, names, me, foe } = start({ field: ["-S5", "-S6"], hand: ["SQ", "C9", "H2"] }, { trumps: ["C9"] });
    const [{ unitId }] = foe.trumps, [q, c9, h2] = me.hand.map((c: any) => c.id);
    act(session, { action, key: q, target: unitId, ...(action === "action.close" && { discard: h2 }) });
    act(session, { action: "action.trumpDestroy", key: c9, target: unitId });
    passAll(session);
    expect(foe.trumps).toEqual([]);
    expect(lostTarget(log)).toBe(`${names.foe} の 要塞 ♣9`);
  });

  // 今のアクションでは、裏切札が墓地へ移る場面はない。増えても名前が出ないように、命令を直接動かして見る
  it("裏切札になってから墓地へ：札の名前を書かない（墓地で相手に見えるのは、一番上だけ）", () => {
    const { session, log, names, me, foe, myKey, foeKey } = start({ field: ["-S5"], hand: ["S9", "SQ", "H2"] }, { trumps: ["C9"] });
    const [{ unitId }] = foe.trumps;
    play(session, me, "action.trumpDestroy", ["S9"], unitId);
    act(session, { action: "action.close", target: unitId });
    for (let i = 0; i < 4 && foe.trumps[0].face === "up"; i++) pass(session);
    expect([foe.trumps[0].face, session.state.stage.requests.length]).toEqual(["down", 1]);
    pass(session); // 名前は、最後に答えた時の盤面から取る
    const before = JSON.parse(JSON.stringify(session.state));
    session.registry.execute("moveMatchingTrumpsToGrave", { card: { suit: "club", rank: "9" } }, { state: session.state, playerKey: foeKey as any, components: extraRules.components, actions: extraRules.actions, logRecorder: session.logRecorder });
    const moved = (viewer?: string) => findTrumpChanges(before, session.state, viewer, (key) => session.state.players[key].name).map((c) => c.text);
    expect([moved(), moved(myKey)]).toEqual([[`${names.foe} の 裏切札 が墓地へ送られました`], [`${names.foe} の 裏切札 が墓地へ送られました`]]);
    expect(moved(foeKey)).toEqual([`${names.foe} の 裏切札 ♣9 が墓地へ送られました`]); // 持ち主は、中身を知っている
    passAll(session);
    expect(foe.trumps).toEqual([]);
    expect(lostTarget(log)).toBe(`${names.foe} の 裏切札`);
  });

  it("リセットの♣8は、表のまま墓地へ移るので、札の名前を書く", () => {
    const { session, log, names, me, foe, myKey } = start({ field: ["-S5"], hand: ["S9", "H2", "H3"] }, { trumps: ["C8"], field: ["C4"] });
    act(session, { action: "action.trumpDestroy", target: foe.trumps[0].unitId });
    pass(session);
    act(session, { action: "action.reset" });
    settle(session, (q) => (q.source.type === "EFFECT_RESOLUTION" ? q.patterns.length - 1 : 0)); // 手札を2枚捨てる
    passAll(session);
    expect([me.hand.length, foe.trumps.length]).toEqual([0, 0]);
    expect(lostTarget(log)).toBe(`${names.foe} の リセット ♣8`);
    expect(lines(log[myKey], "切札")).toEqual([`[切札] ${names.foe} の リセット ♣8 が墓地へ送られました`]);
  });

  it("裏切札になって、まだ置いてある：持ち主が見る記録にも、札の名前を書かない", () => {
    const { session, log, names, me, foe } = start({ field: ["-S5"], hand: ["SQ", "S9", "H2"] }, { trumps: ["C9"] });
    const [{ unitId }] = foe.trumps;
    play(session, me, "action.trumpDestroy", ["S9"], unitId);
    act(session, { action: "action.close", target: unitId });
    passAll(session);
    expect(foe.trumps[0].face).toBe("down");
    expect(lostTarget(log)).toBe(`${names.foe} の 裏切札`);
  });

  it("ライフへ：装備の対象の兵士が、救済でライフへ戻る", () => {
    const { session, log, names, me } = start({ field: ["S5", "-CQ"], hand: ["S9"] }, { trumps: ["H8"], hand: ["H2"] });
    act(session, { action: "action.mountSoldier", target: me.field[0].unitId });
    settle(session);
    pass(session);
    act(session, { action: "action.salvation" });
    passAll(session);
    expect(lostTarget(log)).toBe(`${names.me} の 一般兵 ♠5`);
  });

  it("手札へ：ツイストの対象の防壁が、帰還で手札へ戻る。番号だけを書く", () => {
    const { session, log, names, me, foeKey } = start({ field: ["-S5", "-CQ"], hand: ["D5", "D6", "S8", "S9"] });
    const [d5, d6, s8, s9] = me.hand.map((c: any) => c.id), { unitId } = me.field[1];
    act(session, { action: "action.twist", key: d5, discard: d6, target: unitId });
    act(session, { action: "action.unsummons", key: `${s8}+${s9}`, target: unitId });
    passAll(session);
    expect(lostTarget(log)).toBe(`${names.me} の 防壁②`);
    for (const l of [log.both, log[foeKey]]) expect(l.join()).not.toMatch(/♣Q|♠5/);
  });

  /** ステージの一番上を解決して、次の行動まで進める。効果の選択は、始めの選択肢 */
  const resolveTop = (session: Board["session"]) => {
    const rest = session.state.stage.requests.length - 1;
    while (session.state.stage.requests.length > rest) { settle(session); if (session.state.stage.requests.length > rest) pass(session); }
    settle(session);
  };
  /** 場の2体目をツイストの対象にしてから、上に積んだリバースで裏返し、leave でそのユニットが場を離れる。1体目は、帰還のコスト */
  const reverseAndLeave = (field: string[], leave: "action.unsummons" | "action.down") => {
    const b = start({ field, hand: ["D5", "D6", "C8", "H8", "S9", "S10"] });
    const [d5, d6, c8, h8, s9, s10] = b.me.hand.map((c: any) => c.id), { unitId } = b.me.field[1];
    act(b.session, { action: "action.twist", key: d5, discard: d6, target: unitId });
    act(b.session, { action: "action.reverse", key: `${c8}+${h8}`, target: unitId });
    resolveTop(b.session);
    act(b.session, leave === "action.down" ? { action: leave, key: s9, discard: s10, target: unitId } : { action: leave, key: `${s9}+${s10}`, target: unitId });
    passAll(b.session);
    return b;
  };

  it("防壁が表になってから手札へ：表の兵士の名前と札を書く。すぐ上の行と同じ名前", () => {
    const { log, names } = reverseAndLeave(["-H7", "-C5"], "action.unsummons");
    expect(lostTarget(log)).toBe(`${names.me} の 一般兵 ♣5`);
    expect(log.both).toContain(`[STATE] ${names.me} の 一般兵 ♣5 が手札へ戻りました`);
  });

  it("防壁が表になってから墓地へ：表の兵士の名前と札を書く。すぐ上の行と同じ名前", () => {
    const { log, names } = reverseAndLeave(["-H7", "-H6"], "action.down");
    expect(lostTarget(log)).toBe(`${names.me} の 一般兵 ♡6`);
    expect(log.both).toContain(`[DEFEATED] ${names.me} の 一般兵 ♡6 が墓地へ送られました`);
  });

  it("兵士が裏の防壁になってから手札へ：番号だけを書く", () => {
    const { log, names } = reverseAndLeave(["-H7", "C5"], "action.unsummons");
    expect(lostTarget(log)).toBe(`${names.me} の 防壁②`);
    expect(log.both).toContain(`[STATE] ${names.me} の 防壁② が手札へ戻りました`);
  });

  it("先に別の防壁が場を離れて、番号が詰まってから失う：詰まった後の番号を書く", () => {
    const { session, log, names, me } = start({ field: ["-H7", "-H9", "-S5", "-CQ"], hand: ["D5", "D6", "S8", "S9", "C8", "C9"] });
    const [d5, d6, s8, s9, c8, c9] = me.hand.map((c: any) => c.id), [, , first, target] = me.field.map((u: any) => u.unitId);
    act(session, { action: "action.twist", key: d5, discard: d6, target });
    act(session, { action: "action.unsummons", key: `${s8}+${s9}`, target: first });
    resolveTop(session);
    act(session, { action: "action.unsummons", key: `${c8}+${c9}`, target });
    passAll(session);
    expect(lostTarget(log)).toBe(`${names.me} の 防壁③`);
    expect(lines(log.both, "STATE").filter((l) => l.includes("手札へ"))).toEqual(Array(2).fill(`[STATE] ${names.me} の 防壁③ が手札へ戻りました`));
  });

  it("裏切札になってから、また表になって墓地へ：表の切札の名前と札を書く", () => {
    const { session, log, names, me, foe } = start({ trumps: ["C8"], field: ["-S5"], hand: ["S9", "C9"] }, { trumps: ["C9"], hand: ["H4", "H5"] });
    const [s9, c9] = me.hand.map((c: any) => c.id), [{ unitId }] = foe.trumps;
    act(session, { action: "action.trumpDestroy", key: s9, target: unitId });
    act(session, { action: "action.reset" });
    settle(session); // 相手は手札を捨てない
    expect(foe.trumps[0].face).toBe("down");
    pass(session);
    act(session, { action: "action.quickOpen" });
    settle(session);
    expect(foe.trumps[0].face).toBe("up");
    putUnit(me, "-S6"); // 2回目の切札破壊のコスト（初めの防壁は、リセットで墓地へ行った）
    pass(session);
    act(session, { action: "action.trumpDestroy", key: c9, target: unitId });
    passAll(session);
    expect(foe.trumps).toEqual([]);
    expect(lostTarget(log)).toBe(`${names.foe} の 要塞 ♣9`);
  });

  it("コストで誘発した暴動を先に解決していて、まだステージに積まれていないリクエストの対象も、答えるたびに名前を残す", () => {
    const { session, me } = start({ field: ["S5"], hand: ["H3", "C6"] }, { trumps: ["C5"] });
    play(session, me, "action.up", ["H3"], me.field[0].unitId);
    expect([waiting(session).source.type, session.state.stage.requests.length]).toEqual(["ZONE_TOP_SELECTION", 0]);
    submit(session, 0);
    const events = session.logRecorder.getMatchLog().events;
    const up = events.find((e) => e.type === "request.created" && e.actionRef === "action.up") as any;
    const answered = events.filter((e) => e.type === "decision.responded").at(-1) as any;
    expect(answered.targetUnits).toEqual({ [up.requestId]: { playerId: up.controller, name: "一般兵", cardCode: "S5" } });
  });

  it("対象変更の後に失ったら、変わった後の対象を書く", () => {
    const { session, log, names, me } = start({ field: ["C4", "C6", "-H7"], hand: ["H3", "D2", "C2", "C3", "S8", "S9"] });
    const [h3, d2, c2, c3, s8, s9] = me.hand.map((c: any) => c.id), [first, second] = me.field.map((u: any) => u.unitId);
    act(session, { action: "action.up", key: h3, discard: d2, target: first });
    act(session, { action: "action.changeTarget", key: `${c2}+${c3}` });
    while (session.state.stage.requests.length > 1) {
      const { source, patterns, catalog } = waiting(session);
      if (source.type === "ACTION_REQUEST") pass(session);
      else submit(session, Math.max(0, patterns.findIndex((p) => JSON.stringify(catalog.effectSelections?.[p.effectSelectionRef!] ?? "").includes(second))));
    }
    settle(session);
    act(session, { action: "action.unsummons", key: `${s8}+${s9}`, target: second });
    passAll(session);
    expect(lostTarget(log)).toBe(`${names.me} の 一般兵 ♣6`);
  });
});

describe("修繕", () => {
  const repair = (field: string, grave: string[], key?: string) => {
    const b = start({ trumps: ["D8"], field: [field] }, {}, ({ me }) => setGrave(me, ...grave));
    act(b.session, { action: "action.repair", target: b.me.field[0].unitId });
    while (waiting(b.session).source.type === "ZONE_TOP_SELECTION") submit(b.session, 0);
    if (key) {
      const { catalog, patterns, observation } = waiting(b.session);
      const cards = observation!.players.find((p) => p.isViewer)!.grave as any[];
      submit(b.session, patterns.findIndex((p) => cards.find((c) => c.cardInstanceId === catalog.effectSelections[p.effectSelectionRef!].selectedValues![0]).code === key));
      while (waiting(b.session).source.type === "ZONE_TOP_SELECTION") submit(b.session, 0);
    }
    return b;
  };

  it("だれが、何の効果で、どのキーカードで装備をリクエストしたかを書く。装備は、ふつうの解決として書く", () => {
    const { session, log, names, me } = repair("S5", ["S9", "H3"], "S9");
    for (const l of [log.both, log.p1, log.p2]) expect(lines(l, "STATE", "RESOLVE")).toEqual([
      `[STATE] 「修繕」で ${names.me} が「装備」をリクエストしました (キーカード: ♠9)`,
      `[RESOLVE] 「修繕」が解決されました (発動者: ${names.me}、対象: ${names.me} の 一般兵 ♠5)`,
    ]);
    expect(log.flashes.map((f) => [f.detailBadge, f.mainText])).toContainEqual(["リクエスト", `「修繕」で ${names.me} が「装備」をリクエストしました (キーカード: ♠9)`]);
    const seen = log.both.length;
    passAll(session);
    expect(name(me.field[0])).toBe("S5+S9");
    expect(lines(log.both.slice(seen), ...SHOWN)).toEqual([`[RESOLVE] 「装備」が解決されました (発動者: ${names.me}、対象: ${names.me} の 一般兵 ♠5)`]);
  });

  it("同じスートがなければ、兵士が墓地へ送られたことを書く", () => {
    const { log, names } = repair("SK", ["H3", "C4"]);
    expect(lines(log.both, "DEFEATED", "RESOLVE").slice(0, 2)).toEqual([
      `[DEFEATED] ${names.me} の 英雄 ♠K が墓地へ送られました`,
      `[RESOLVE] 「修繕」が解決されました (発動者: ${names.me}、対象: ${names.me} の 英雄 ♠K)`,
    ]);
  });

  it("魔術士は装備できないので、条件に合わなかったことを書く", () => {
    const { log, names, me } = repair("JJoker", ["H3", "C4"]);
    expect(lines(log.both, "STATE", "DEFEATED", "RESOLVE")).toEqual([`[RESOLVE] 「修繕」は装備の対象にできず、効果を発揮せずに解決されました (発動者: ${names.me}、対象: ${names.me} の 魔術士 ★Joker)`]);
    expect(unitOf(me, "JJoker")).toBeDefined();
  });
});
