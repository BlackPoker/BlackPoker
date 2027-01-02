/**
 * 墓地から、一番上でないカードを取り出したときも、残ったカードから一番上を選び直せる（#738）。
 *
 * 公式の文は source/common/common-etc.rst の「墓地の一番上のカードの扱い」：
 * 「墓地からカードを別の領域に移したとき: 墓地に残ったカードの中から任意の1枚を選んで一番上に置くことができます。」
 * 「どちらの場合も、一番上に置くカードは、その墓地の持ち主が選びます。」
 */
import { describe, expect, it } from "vitest";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { PlaytestPolicyFactory } from "../../engine/playtest/PlaytestPolicyFactory";
import { selectAutoGraveTopCandidate } from "../../engine/playtest/GraveTopAutoSelector";
import { GraveTopCoordinator } from "../../engine/rules/GraveTopCoordinator";
import { act, Board, codes, fieldOf, play, refresh, saveAndLoad, setGrave, setHand, Side, submit, unitOf, waiting } from "./extraGame";
import { choices, choose, expectSameCards, graveTop, pairBoard, passToChoice, stage, trumpsOf } from "./extraPairs";

const start = (field: string[], grave: string[], theirs: Side = {}, trumps: string[] = []) => {
  const b = pairBoard({ field, trumps }, theirs);
  setGrave(b.me, ...grave);
  refresh(b.session);
  return b;
};
/** 転生召喚：♠4 を墓地へ移し（一番上になる）、墓地の card を場に出す。キーカードがないので、選んだ一番上がそのまま残る */
const takeOut = (b: Board, card: string) => {
  act(b.session, { action: "action.reincarnationSummon", target: unitOf(b.me, "S4").unitId });
  choose(b.session, card);
};
const topChanges = (b: Board) => b.session.logRecorder.getMatchLog().events.filter((e) => e.type === "zone.top.changed").length;

describe("一番上でないカードを取り出したとき", () => {
  it("残ったカード全部から、持ち主が一番上を選べる。今の一番上が最初に並び、「今のまま」と書いてある", () => {
    const b = start(["SJ+H5", "S4"], ["S9", "HK", "C7"]);
    const before = structuredClone(b.session.state);
    takeOut(b, "HK");
    const { source, playerId, catalog } = waiting(b.session);
    expect([source.type, playerId, fieldOf(b.me)]).toEqual(["ZONE_TOP_SELECTION", b.myKey, ["SJ+H5", "HK"]]);
    expect(choices(b.session)).toEqual(["S4", "S9", "C7"]);
    expect(catalog.effectSelections.map((e) => e.summary!.endsWith("（今のまま）"))).toEqual([true, false, false]);
    choose(b.session, "C7");
    expect([graveTop(b.me), waiting(b.session).source.type]).toEqual(["C7", "ACTION_REQUEST"]);
    expectSameCards(b.session, before);
  });

  it("選び直さずに進めると、一番上はそのままで、変わったという記録も残らない", () => {
    const b = start(["SJ+H5", "S4"], ["S9", "HK", "C7"]);
    takeOut(b, "HK");
    const changes = topChanges(b);
    choose(b.session, "S4");
    expect([graveTop(b.me), waiting(b.session).source.type, topChanges(b)]).toEqual(["S4", "ACTION_REQUEST", changes]);
  });

  it("残りが1枚なら、聞かない", () => {
    const b = start(["SJ+H5", "S4"], ["HK"]);
    takeOut(b, "HK");
    expect([waiting(b.session).source.type, codes(b.me.grave), graveTop(b.me)]).toEqual(["ACTION_REQUEST", ["S4"], "S4"]);
  });

  it("選んでいる間、相手に見えるのは、今の一番上と枚数だけ（今までと同じ）", () => {
    const b = start(["SJ+H5", "S4"], ["S9", "HK", "C7"]);
    takeOut(b, "HK");
    const seen = ObservationFactory.createObservation(b.session.state, b.foeKey).players.find((p) => p.playerId === b.myKey)!;
    expect(seen.graveTopCard).toMatchObject({ suit: "S", rank: "4" });
    expect([seen.graveCount, seen.grave]).toEqual([3, [seen.graveTopCard]]);
  });

  it("途中で保存して戻しても、選べる", () => {
    const b = start(["SJ+H5", "S4"], ["S9", "HK", "C7"]);
    takeOut(b, "HK");
    const next = saveAndLoad(b.session);
    expect(choices(next)).toEqual(["S4", "S9", "C7"]);
    choose(next, "S9");
    expect([graveTop(next.state.players[b.myKey]), waiting(next).source.type]).toEqual(["S9", "ACTION_REQUEST"]);
  });

  it("修繕：キーカードにするカードを取り出したときも選べて、その後、装備はステージに残っている", () => {
    const b = start(["S5"], ["S9", "H3"], {}, ["D8"]);
    act(b.session, { action: "action.repair", target: unitOf(b.me, "S5").unitId });
    choose(b.session, "S9");
    const [top, ...rest] = choices(b.session);
    expect([waiting(b.session).source.type, top, rest]).toEqual(["ZONE_TOP_SELECTION", graveTop(b.me), ["H3"]]);
    choose(b.session, "H3");
    expect([graveTop(b.me), stage(b.session), waiting(b.session).source.type]).toEqual(["H3", ["mountSoldier"], "ACTION_REQUEST"]);
  });

  it("再生：切札の札が墓地から戻ったときも選べる", () => {
    // コスト S で、リアニメーター（♠J と♡5）を墓地へ移す
    const b = start(["SJ+H5"], ["D9", "C7"]);
    b.me.life.unshift(b.me.life.splice(b.me.life.findIndex((c: any) => ["10", "J", "Q", "K", "A"].includes(c.rank)), 1)[0]);
    refresh(b.session);
    act(b.session, { action: "action.reincarnationSummon", target: unitOf(b.me, "H5").unitId });
    choose(b.session, "C7");
    // 2枚が同時に墓地へ移ったので、その2枚から選ぶ。♠J は、まだ墓地にある
    expect(choices(b.session)).toEqual(["SJ", "H5"]);
    choose(b.session, "H5");
    submit(b.session, 0); // ♣7 を取り出した後の選び直しは、今のまま
    submit(b.session, 1); // 世代交代より先に、再生
    expect([trumpsOf(b.me), waiting(b.session).source]).toMatchObject([["SJ"], { type: "ZONE_TOP_SELECTION", playerId: b.myKey }]);
    expect([choices(b.session)[0], [...choices(b.session)].sort()]).toEqual([graveTop(b.me), codes(b.me.grave).sort()]);
  });
});

describe("取り出した後すぐに、キーカードが墓地に乗るとき", () => {
  /** キーカード2枚でリクエストし、墓地から ♠9 を選ぶ */
  const useKeys = (action: string, keys: string[], field: string[]) => {
    const b = pairBoard({ field, hand: keys });
    setGrave(b.me, "C7", "S9", "D4");
    refresh(b.session);
    play(b.session, b.me, action, keys);
    passToChoice(b.session);
    choose(b.session, "S9");
    return b;
  };

  it.each([["リアニメイト", "action.reanimate", ["S3", "H4"], ["C5"]], ["再会", "action.reunion", ["H3", "H4"], []]])("%sでは、選び直しを聞かない。聞かれるのは、乗ったキーカード2枚の、どちらを一番上にするかだけ", (_, action, keys, field) => {
    const b = useKeys(action, keys, field);
    expect([waiting(b.session).source, [...choices(b.session)].sort()]).toMatchObject([{ type: "ZONE_TOP_SELECTION", reason: "MULTI_CARD_GRAVE_MOVE" }, [...keys].sort()]);
    choose(b.session, keys[1]);
    expect([waiting(b.session).source.type, graveTop(b.me)]).toEqual(["ACTION_REQUEST", keys[1]]);
  });

  it("キーカードを使う自分のアップがステージに残っていても、今の転生召喚（キーカードなし）では聞く", () => {
    const b = start(["SJ+H5", "S4"], ["S9", "HK", "C7"]);
    setHand(b.me, ["H8", "D3"]);
    refresh(b.session);
    play(b.session, b.me, "action.up", ["H8"], unitOf(b.me, "S4").unitId);
    takeOut(b, "HK");
    expect([waiting(b.session).source, stage(b.session)]).toMatchObject([{ type: "ZONE_TOP_SELECTION", reason: "CARD_REMOVED" }, ["up"]]);
  });
});

describe("1つの命令で、続けて取り出したときは、1つの選択にまとめる", () => {
  const removeAll = (top: string, ...removed: string[]) => {
    const player = { grave: ["a", "b", "c", "d"].map((id) => ({ id, suit: "S", rank: "2" })), graveTopCardId: top };
    const state: any = { stateVersion: 1, players: { p1: player } };
    for (const id of removed) GraveTopCoordinator.removeCardFromGrave(player, id, state, "p1");
    return { top: player.graveTopCardId, pending: state.pendingGraveTopSelections ?? [] };
  };

  it("一番上でないカードを2枚", () => {
    expect(removeAll("a", "b", "c")).toEqual({ top: "a", pending: [{ playerId: "p1", candidateCardIds: ["a", "d"], previousTopCardId: "a", reason: "CARD_REMOVED" }] });
  });
  it("一番上でないカードの後に、一番上のカード。「今のまま」はない", () => {
    expect(removeAll("a", "b", "a")).toEqual({ top: undefined, pending: [{ playerId: "p1", candidateCardIds: ["c", "d"], previousTopCardId: "a", reason: "TOP_REMOVED" }] });
  });
  it("残りが1枚になったら、聞かない", () => {
    expect(removeAll("a", "b", "c", "d")).toEqual({ top: "a", pending: [] });
  });
});

describe("人のほかが選ぶとき", () => {
  it("「墓地の一番上を自動で選ぶ」設定と、対戦画面の AI は、今の一番上のまま進む", () => {
    const b = start(["SJ+H5", "S4"], ["S9", "HK", "C7"]);
    takeOut(b, "HK");
    const request = waiting(b.session);
    for (let matchSeed = 1; matchSeed <= 20; matchSeed++) expect(selectAutoGraveTopCandidate({ request, matchSeed }).selectedPatternRef).toBe(0);
    for (const [id, regulation] of [["seededRandom"], ["manualGenericGenome"], ["playtestConservative"], ["extra-student", "mast-extra"]] as const) {
      for (let seed = 1; seed <= 5; seed++) expect(PlaytestPolicyFactory.createPolicy(id, seed, "p1", regulation).choose(request).selectedPatternRef).toBe(0);
    }
    submit(b.session, 0);
    expect([graveTop(b.me), waiting(b.session).source.type]).toEqual(["S4", "ACTION_REQUEST"]);
  });
});
