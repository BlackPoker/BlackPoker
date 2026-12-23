/** 効果で選ぶものが今1つもないアクションは、選べるままにして、決める前に知らせる（#736） */
import React from "react";
import TestRenderer from "react-test-renderer";
import { describe, expect, it } from "vitest";
import { describeEmptyChoice } from "../../engine/session/playtest/EmptyChoice";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { act, Board, board, findPattern, passAll, putUnit, refresh, setHand, settle, Side, waiting } from "../rules-vnext/extraGame";
import { textOf } from "../fixtures/extraOpening/playtestScreen";
import { record } from "./gameLogSupport";

/** 手 p についての知らせ */
const noticeOf = ({ session }: Pick<Board, "session">, index: number) => {
  const { patterns, catalog, playerId } = waiting(session);
  const p = patterns[index];
  return describeEmptyChoice(catalog.actions[p.actionSelectionRef!].actionId, session.state, playerId, catalog.costPayments[p.costPaymentRef ?? -1], catalog.cardSelections[p.keyCardSelectionRef ?? -1]?.cardIds);
};
/** クローズ中（このターンは表にできない）の切札にする */
const closeTrump = (player: any, unit: any) => {
  unit.face = "down";
  player.fog.push({ unitId: "test-close-fog", componentId: "fog.closeFog", bindings: { target: unit.unitId }, cards: [] });
};
const NO_TRUMP = "表にできる切札がありません。コストだけを払います。";
const NO_HAND = "手札に、選べるカードがありません。コストだけを払います。";

describe("知らせと、本当に起きることが合う", () => {
  it.each<[string, string, Side, string | undefined, ((b: Board) => void)?]>([
    ["2枚とも表のクイックオープン", "action.quickOpen", { trumps: ["SA", "C9"], hand: ["H3", "H4"] }, NO_TRUMP],
    ["1枚が表、もう1枚がクローズ中のクイックオープン", "action.quickOpen", { trumps: ["SA", "C9"], hand: ["H3", "H4"] }, NO_TRUMP, ({ me }) => closeTrump(me, me.trumps[1])],
    ["2枚とも表のメインオープン", "action.open", { trumps: ["SA", "C9"], field: ["-H3", "-H4"] }, NO_TRUMP],
    ["裏切札が1枚あるクイックオープン", "action.quickOpen", { trumps: ["SA", "-C9"], hand: ["H3", "H4"] }, undefined],
    ["手札0枚の防壁設置", "action.setBulwark", {}, NO_HAND],
    ["手札1枚の防壁設置", "action.setBulwark", { hand: ["H3"] }, undefined],
    ["手札1枚のクイック防壁設置（その1枚をコストで捨てる）", "action.quickSetBulwark", { trumps: ["DA"], hand: ["H3"] }, NO_HAND],
    ["手札2枚のクイック防壁設置", "action.quickSetBulwark", { trumps: ["DA"], hand: ["H3", "H4"] }, undefined],
  ])("%s", (_, action, mine, expected, prepare) => {
    const b = board(mine);
    prepare?.(b);
    refresh(b.session);
    const index = findPattern(waiting(b.session), { action });
    expect(index).toBeGreaterThanOrEqual(0); // 選べるまま
    expect(noticeOf(b, index)).toBe(expected);
    const log = record(b.session);
    act(b.session, { action });
    settle(b.session);
    expect(log.both.some((l) => l.includes("は選べるものがなく"))).toBe(expected !== undefined);
  });

  it("墓地から選ぶもの：墓地が空なら知らせる。続きが起きるリアニメイトは、選べないことだけを書く", () => {
    const start = (hand: string[], grave: number) => {
      const b = board({ hand, field: ["C5"] });
      b.me.life.push(...b.me.grave.splice(grave));
      b.me.graveTopCardId = b.me.grave[0]?.id;
      refresh(b.session);
      return b;
    };
    const none = start(["H3", "H4"], 0);
    expect(noticeOf(none, findPattern(waiting(none.session), { action: "action.reunion" }))).toBe("墓地に、選べるカードがありません。このままでは、何も起きません。");
    const reanimate = start(["S3", "H4"], 0);
    expect(noticeOf(reanimate, findPattern(waiting(reanimate.session), { action: "action.reanimate" }))).toBe("墓地に、選べるカードがありません。");
    const some = board({ hand: ["H3", "H4"] });
    some.me.grave = [some.me.life.pop()];
    some.me.graveTopCardId = some.me.grave[0].id;
    refresh(some.session);
    expect(noticeOf(some, findPattern(waiting(some.session), { action: "action.reunion" }))).toBeUndefined();
  });

  it("コストで墓地が増えて、選べるようになるかもしれないとき（蘇生）は、知らせない", () => {
    const b = board({ trumps: ["S5"], field: ["-H2"] });
    b.me.life.push(...b.me.grave.splice(0));
    b.me.graveTopCardId = undefined;
    refresh(b.session);
    expect(noticeOf(b, findPattern(waiting(b.session), { action: "action.resurrection" }))).toBeUndefined();
  });

  it("選ぶものがあるときと、選ぶもののないアクションには、出ない", () => {
    const b = board({ trumps: ["-C9"], hand: ["S3", "H2", "C4", "S9"], field: ["H8", "-C6"] }, { field: ["C5"] });
    waiting(b.session).patterns.forEach((p, index) => {
      if (p.kind === "ACTION") expect(noticeOf(b, index)).toBeUndefined();
    });
  });
});

describe("操作パネル", () => {
  const panel = (b: Board, action: string) => {
    const request = waiting(b.session);
    const p = request.patterns[findPattern(request, { action })];
    const { root } = TestRenderer.create(
      <DecisionPanel
        request={request}
        onSubmit={() => {}}
        initialActionRef={p.actionSelectionRef}
        initialCostRef={p.costPaymentRef}
        describeEmptyChoice={(id, payment, keys) => describeEmptyChoice(id, b.session.state, request.playerId, payment, keys)}
      />
    );
    return {
      notices: root.findAllByProps({ role: "status" }).filter((n) => typeof n.type === "string").map(textOf),
      canRequest: !root.findAll((n) => n.type === "button" && textOf(n).startsWith("リクエスト"))[0].props.disabled,
    };
  };

  it("決定のボタンの上に知らせを出し、ボタンは押せるまま", () => {
    const b = board({ trumps: ["SA", "C9"], hand: ["H3", "H4"] });
    expect(panel(b, "action.quickOpen")).toEqual({ notices: [NO_TRUMP], canRequest: true });
    expect(panel(b, "action.setBulwark")).toEqual({ notices: [], canRequest: true });
    const closed = board({ trumps: ["SA", "-C9"], hand: ["H3", "H4"] });
    expect(panel(closed, "action.quickOpen")).toEqual({ notices: [], canRequest: true });
  });
});

it("自分の番の人に見えるものだけで決める：相手の切札・手札・墓地を入れ替えても、同じ知らせ", () => {
  const b = board({ trumps: ["SA", "C9"], hand: ["H3", "H4"] }, { trumps: ["-S5"], hand: ["D3"] });
  const all = () => waiting(b.session).patterns.map((p, index) => (p.kind === "ACTION" ? noticeOf(b, index) : ""));
  const before = all();
  setHand(b.foe, []);
  b.foe.trumps.forEach((u: any) => (u.face = "up"));
  putUnit(b.foe, "C5");
  expect(all()).toEqual(before);
  passAll(b.session);
});
