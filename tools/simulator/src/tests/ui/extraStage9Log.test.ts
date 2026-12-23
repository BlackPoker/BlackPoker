/** 分かりにくい表示の直し（#752 の4）の、記録の分。画面の分は extraStage9Screen.test.tsx */
import { describe, expect, it } from "vitest";
import { noEffectReason } from "../../engine/session/playtest/ResolutionLog";
import { getPresentationRules } from "../../engine/session/playtest/PresentationRules";
import { act, Board, pass, passAll, play, refresh, settle, Side } from "../rules-vnext/extraGame";
import { pairBoard, passToChoice } from "../rules-vnext/extraPairs";
import { record } from "./gameLogSupport";

const start = (mine: Side, theirs: Side = {}, prepare: (b: Board) => void = () => {}) => {
  const b = pairBoard(mine, theirs);
  prepare(b);
  refresh(b.session);
  return { ...b, log: record(b.session), names: { me: b.me.name, foe: b.foe.name } };
};
const lines = (messages: readonly string[], ...starts: string[]) => messages.filter((m) => starts.some((s) => m.startsWith(`[${s}]`)));
/** 3通りの見る人（2人とも、p1、p2）で同じ行 */
const same = (log: ReturnType<typeof record>, ...starts: string[]) => {
  const [both, p1, p2] = [log.both, log.p1, log.p2].map((l) => lines(l, ...starts));
  expect([p1, p2]).toEqual([both, both]);
  return both;
};

describe("不発の記録に、理由を書く", () => {
  it("クローズで切札が裏になった：切札が裏になり", () => {
    const { session, me, log, names } = start({ trumps: ["HK"], field: ["C2", "C3"], hand: ["DK"] }, { hand: ["SQ", "H2"] });
    act(session, { action: "action.summonGiant" });
    settle(session);
    pass(session);
    act(session, { action: "action.close", target: me.trumps[0].unitId });
    passAll(session);
    expect(me.trumps[0].face).toBe("down");
    expect(same(log, "RESOLVE")).toEqual([
      `[RESOLVE] 「クローズ」が解決されました (発動者: ${names.foe}、対象: ${names.me} の 巨人 ♡K)`,
      `[RESOLVE] 「巨人召喚」は切札が裏になり、効果を発揮せずに解決されました (発動者: ${names.me})`,
    ]);
    expect(log.flashes.map((f) => [f.detailBadge, f.subText])).toContainEqual(["不発", "切札が裏になり、効果を発揮せずに解決されました"]);
  });

  it("切札破壊で切札が墓地へ行った：切札がなくなり", () => {
    const { session, me, log, names } = start({ trumps: ["HK"], field: ["C2", "C3"], hand: ["DK"] });
    act(session, { action: "action.summonGiant" });
    settle(session);
    me.grave.push(me.trumps.pop());
    refresh(session);
    passToChoice(session);
    expect(same(log, "RESOLVE")).toEqual([`[RESOLVE] 「巨人召喚」は切札がなくなり、効果を発揮せずに解決されました (発動者: ${names.me})`]);
  });

  it("サイズが0の魔術士への死の槍：割り切れないのではなく、サイズが0だから", () => {
    const { session, me, foe, log, names } = start({ hand: ["S5", "D2"] }, { field: ["JJoker"] });
    play(session, me, "action.deathLance", ["S5", "D2"], foe.field[0].unitId);
    passAll(session);
    expect(same(log, "RESOLVE")).toEqual([`[RESOLVE] 「死の槍」は対象のサイズが0なので、効果を発揮せずに解決されました (発動者: ${names.me}、対象: ${names.foe} の 魔術士 ★Joker)`]);
  });

  it("条件に合わないと何も起きないアクションの、どの条件にも理由がある（条件を足したら、文も足す）", () => {
    const events = (id: string): any[] => [{ type: "request.resolve.started", requestId: "r", actionRef: id }, { type: "request.resolved", requestId: "r", actionRef: id }];
    const player = { hand: [], field: [], grave: [], fog: [], trumps: [] };
    const soldier = { unitId: "u", componentId: "character.soldier", kind: "一般兵", face: "up", state: "charge", cards: [{ id: "c", suit: "C", rank: "3", value: 3 }] };
    const state = { players: { p1: { ...player, hand: [{ id: "h", suit: "S", rank: "2", value: 2 }] }, p2: { ...player, field: [soldier] } } };
    const requestOf = (a: any) => ({ id: "r", controller: "p1", keyCards: [{ suit: "D", rank: "5", value: 5 }], targets: [a.targets?.[0]?.type === "player" ? { type: "player", targetPlayerKey: "p2" } : { type: "unit", unitId: "u" }] });
    const reasons = getPresentationRules().actions.flatMap((a) => {
      const [first]: any[] = a.effect ?? [];
      const isConditional = first && ("guardCondition" in first || (("if" in first || "checkActiveComponent" in first || "checkActionTarget" in first || "matchRequestKeyCards" in first) && !first.if?.else));
      return isConditional ? [[a.name, noEffectReason(events(a.id)[1], events(a.id), requestOf(a), state)]] : [];
    });
    expect(Object.fromEntries(reasons)).toMatchObject({
      カウンター: "キーカードの数字が足りず", 死の槍: "対象のサイズを♢の数字で割り切れず", 罠カウンター: "同じカードがなく", スラッシュ: "対象のサイズのほうが大きく", 切札破壊: "対象と同じカードでなく",
      修繕: "装備の対象にできず", 内乱: "対戦相手の手札のほうが少なく", 魔王召喚: "切札がなくなり", リアニメーター召喚: "切札がなくなり",
    });
    expect(reasons.filter(([, reason]) => reason === undefined || reason === "条件に合わず")).toEqual([]);
  });
});
