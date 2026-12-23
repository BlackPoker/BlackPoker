/** 切札 ドレイン・救済・修繕のアクションの記録が、本当に起きたことと合うか（#743） */
import { describe, expect, it } from "vitest";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { act, arm, Board, board, extraRules, name, pass, passAll, play, refresh, setGrave, settle, Side, submit, unitOf, waiting } from "../rules-vnext/extraGame";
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
      `[STATE] ${names.me} の 一般兵 ♠5 がライフへ戻りました`,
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
      expect(lines(l, "STATE")).toEqual([`[STATE] ${names.me} の 防壁① がライフへ戻りました`]);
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
    expect(one[0]).toContainEqual(expect.stringMatching(/の 装備兵 ♠5\+♠9 がライフへ戻りました$/));
    expect(other).toEqual(one);
  });

  it("自分の場にキャラクターがいなければ、理由を書く", () => {
    const { session, log, names } = start({ trumps: ["S3"] });
    act(session, { action: "action.drain" });
    passAll(session);
    expect(lines(log.both, ...SHOWN)).toEqual([`[RESOLVE] 「ドレイン」は選べるものがなく、効果を発揮せずに解決されました (発動者: ${names.me})`]);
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
      `[STATE] ${names.me} の 一般兵 ♠6 がライフへ戻りました`,
      `[STATE] ${names.me} の 一般兵 ♠9 がライフへ戻りました`,
      `[STATE] ${names.foe} の 一般兵 ♣7 がライフへ戻りました`,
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
    expect(lines(log.both, "STATE", "DEFEATED", "RESOLVE")).toEqual([`[RESOLVE] 「修繕」は条件に合わず、効果を発揮せずに解決されました (発動者: ${names.me}、対象: ${names.me} の 魔術士 ★Joker)`]);
    expect(unitOf(me, "JJoker")).toBeDefined();
  });
});
