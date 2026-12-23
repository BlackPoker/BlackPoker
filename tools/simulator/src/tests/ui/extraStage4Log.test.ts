/** 切札 スラッシュ・誘惑・交渉・スイッチのアクションの記録が、本当に起きたことと合うか（#739） */
import { describe, expect, it } from "vitest";
import { act, Board, board, passAll, refresh, settle, Side, takeCard } from "../rules-vnext/extraGame";
import { record } from "./gameLogSupport";

const start = (mine: Side, theirs: Side = {}, prepare: (b: Board) => void = () => {}) => {
  const b = board(mine, theirs);
  prepare(b);
  refresh(b.session);
  return { ...b, log: record(b.session), names: { me: b.me.name, foe: b.foe.name } };
};
/** その行だけ。3通りの見方（2人とも・自分・相手）で同じことも確かめる */
const lines = (log: ReturnType<typeof record>, ...starts: string[]) => {
  const [both, p1, p2] = [log.both, log.p1, log.p2].map((l) => l.filter((m) => starts.some((s) => m.startsWith(`[${s}]`))));
  expect([p1, p2]).toEqual([both, both]);
  return both;
};

describe("コスト C は、どのキーユニットをドライブしたかを書く", () => {
  it("スラッシュ：防壁を払ったとは書かない", () => {
    const { session, log, names, foe } = start({ trumps: ["S2"], field: ["S5", "-H2"] }, { field: ["D4"] });
    act(session, { action: "action.slash", target: foe.field[0].unitId });
    expect(lines(log, "COST", "DEFEATED", "RESOLVE")).toEqual([
      `[COST] ${names.me} がコストを支払いました: キーユニット 一般兵 ♠5 をdrive`,
      `[DEFEATED] ${names.foe} の 一般兵 ♢4 が墓地へ送られました`,
      `[RESOLVE] 「スラッシュ」が解決されました (発動者: ${names.me}、対象: ${names.foe} の 一般兵 ♢4)`,
    ]);
  });

  it("交渉：対象にした自分の防壁を、コストと数えない", () => {
    const { session, log, names, me } = start({ trumps: ["D3"], field: ["D5", "-H2"] });
    act(session, { action: "action.negotiate", target: me.field[1].unitId });
    expect(lines(log, "COST")).toEqual([`[COST] ${names.me} がコストを支払いました: キーユニット 一般兵 ♢5 をdrive`]);
    expect(lines(log, "STATE")).toEqual([
      `[STATE] ${names.me} の 一般兵 ♢5 が charge → drive に切り替わりました`,
      `[STATE] ${names.me} の 防壁① が charge → drive に切り替わりました`,
    ]);
  });

  it("装備兵は、札を全部書く", () => {
    const { session, log, names } = start({ trumps: ["C4"], field: ["C5"] }, {}, ({ me }) => {
      me.field[0].cards.push(takeCard(me, "C7"));
      Object.assign(me.field[0], { componentId: "character.armedSoldier", kind: "装備兵" });
    });
    act(session, { action: "action.switch" });
    settle(session);
    expect(lines(log, "COST")).toEqual([`[COST] ${names.me} がコストを支払いました: キーユニット 装備兵 ♣5+♣7 をdrive`]);
  });
});

describe("手札へ戻った兵士を書く", () => {
  it("誘惑", () => {
    const { session, log, names, foe } = start({ trumps: ["H3"], field: ["H5"] }, { field: ["DK"] });
    act(session, { action: "action.allure", target: foe.field[0].unitId });
    expect(lines(log, "STATE", "DEFEATED").slice(1)).toEqual([`[STATE] ${names.foe} の 英雄 ♢K が手札へ戻りました`]);
  });

  it("スイッチ：手札が0枚でも、キーユニットが戻ったので「効果を発揮せず」とは書かない", () => {
    for (const hand of [["H8"], []]) {
      const { session, log, names } = start({ trumps: ["C4"], field: ["C5"], hand });
      act(session, { action: "action.switch" });
      settle(session);
      expect(lines(log, "STATE", "RESOLVE").filter((l) => !l.includes("drive"))).toEqual([
        ...(hand.length ? [`[STATE] ${names.me} の 一般兵 ♡8 が手札から場に出ました`] : []),
        `[STATE] ${names.me} の 一般兵 ♣5 が手札へ戻りました`,
        `[RESOLVE] 「スイッチ」が解決されました (発動者: ${names.me})`,
      ]);
    }
  });
});

describe("対象に何も起きなかったとき", () => {
  it("スラッシュ：対象のほうが大きければ、理由を書く", () => {
    const { session, log, names, foe } = start({ trumps: ["S2"], field: ["S5"] }, { field: ["D9"] });
    act(session, { action: "action.slash", target: foe.field[0].unitId });
    expect(lines(log, "RESOLVE")).toEqual([`[RESOLVE] 「スラッシュ」は対象のサイズのほうが大きく、効果を発揮せずに解決されました (発動者: ${names.me}、対象: ${names.foe} の 一般兵 ♢9)`]);
  });

  it("交渉：対象がもうドライブ状態なら、向きが変わったとは書かない", () => {
    const { session, log, names, foe } = start({ trumps: ["D3"], field: ["D5"] }, { field: ["C9"] }, (b) => (b.foe.field[0].state = "drive"));
    act(session, { action: "action.negotiate", target: foe.field[0].unitId });
    expect(lines(log, "STATE")).toEqual([`[STATE] ${names.me} の 一般兵 ♢5 が charge → drive に切り替わりました`]);
  });
});

it("伏せたものの中身を、相手の記録と、2人で見る記録に出さない（交渉の対象の防壁、スイッチの残りの手札、クイック兵士召喚のコスト）", () => {
  const wall = start({ trumps: ["D3"], field: ["D5"] }, { field: ["-C8"], hand: ["HQ"] });
  act(wall.session, { action: "action.negotiate", target: `hidden-${wall.foeKey}-field-0` });
  expect([...wall.log.both, ...wall.log[wall.myKey]].join()).not.toMatch(/♣8|C-?8|♡Q|H-?Q/);
  expect(wall.session.state.stage.history.at(-1).paidCostSummary ?? "").not.toMatch(/C-?8/);

  const hand = start({ trumps: ["C4"], field: ["C5"], hand: ["H8", "D9"] });
  act(hand.session, { action: "action.switch" });
  settle(hand.session);
  expect([...hand.log.both, ...hand.log[hand.foeKey]].join()).not.toMatch(/♢9|D-?9/);

  const summon = start({ trumps: ["C4"], hand: ["C8", "D9", "H9"] });
  act(summon.session, { action: "action.quickSoldierSummonC" });
  passAll(summon.session);
  expect(summon.log[summon.foeKey].join()).not.toMatch(/♢9|♡9/);
});
