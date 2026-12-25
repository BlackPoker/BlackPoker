/**
 * 何の切札かは、表裏とカードから毎回決める（#734 段2の順2）。
 *
 * 公式ルール（source/common/common-component.rst「ユニットとコンポーネントスクリプトの対応」）：ユニットがスクリプトのユニット条件に合うと、そのコンポーネントとして扱う。
 * act-frame.yaml の trumpKey：革命は ♠A、要塞は ♣9、裏切札は「全て(裏向き)」。
 */
import { describe, expect, it } from "vitest";
import { AbilityEvaluator } from "../../engine/rules/AbilityEvaluator";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { TriggerResolver } from "../../engine/rules/TriggerResolver";
import { resolveTrumpComponent } from "../../engine/rules/trumpUtils";
import { SemanticFingerprintCalculator } from "../../engine/ai/SemanticFingerprintCalculator";
import { GameSession } from "../../engine/session/GameSession";
import { requestText } from "../decision/hiddenIdLeak";
import { extraGame, extraRules, putTrump, refresh, waiting } from "./extraGame";

const { components } = extraRules;
const abilities = new AbilityEvaluator();
const trumpsSeenBy = (session: GameSession, viewer: "p1" | "p2", owner: string, options: any = { components }) =>
  ObservationFactory.createObservation(session.state, viewer, options).players.find((p) => p.playerId === owner)!.trumps;
const has = (session: GameSession, key: string, player: string) => abilities.findActiveAbilities(key, session.state, components, player).length > 0;

describe("切札は、表裏とカードから決まる", () => {
  it("♠A が表なら革命、♣9 が表なら要塞。ユニットに何も書いていなくても、能力が効く", () => {
    const session = extraGame(1, { p1: ["SA", "-C9"], p2: ["C9", "-SA"] });
    expect([has(session, "damageJudgeModifier", "p1"), has(session, "preventDamage", "p1")]).toEqual([true, false]);
    expect([has(session, "damageJudgeModifier", "p2"), has(session, "preventDamage", "p2")]).toEqual([false, true]);
  });

  it("ユニットに書いてある名前ではなく、カードで決まる", () => {
    const session = extraGame(1, { p1: ["C9"], p2: [] });
    session.state.players.p1.trumps[0].componentId = "trump.revolution";
    expect([has(session, "damageJudgeModifier", "p1"), has(session, "preventDamage", "p1")]).toEqual([false, true]);
  });

  it("裏にするだけで、能力がすぐ消える。表にするだけで、すぐ効く", () => {
    const session = extraGame(1, { p1: ["SA"], p2: [] });
    const [trump] = session.state.players.p1.trumps;
    trump.face = "down";
    expect(has(session, "damageJudgeModifier", "p1")).toBe(false);
    trump.face = "up";
    expect(has(session, "damageJudgeModifier", "p1")).toBe(true);
  });

  it("表向きで、個別の切札に当てはまらない札は、能力のない「未割当の切札」になる（#672）。その定義もなければ、エラーで止まる", () => {
    const session = extraGame(1, { p1: ["-H6"], p2: [] });
    expect(has(session, "damageJudgeModifier", "p1")).toBe(false); // 裏なら、どの札でも裏切札
    session.state.players.p1.trumps[0].face = "up";
    expect(has(session, "damageJudgeModifier", "p1")).toBe(false);
    const without = extraRules.components.filter((c) => c.id !== "trump.unassignedTrump");
    expect(resolveTrumpComponent(session.state.players.p1.trumps[0], extraRules.components)?.name).toBe("未割当の切札");
    expect(() => resolveTrumpComponent(session.state.players.p1.trumps[0], without)).toThrow(/コンポーネント定義が存在しません/);
  });

  it.each(["p1", "p2"])("誘発条件の「自分の表切札に「要塞」があり」も、カードで見る（持ち主 %s）", (owner) => {
    const other = owner === "p1" ? "p2" : "p1";
    const session = extraGame(1, { p1: [], p2: [] });
    putTrump(session.state.players[owner], "C9");
    putTrump(session.state.players[other], "-C9"); // 裏なので、反撃は誘発しない
    const counterattack = extraRules.actions.find((a) => a.id === "action.counterattack")!;
    const moved = (player: string) => ({ type: "cardMoved", payload: {
      card: { id: "b", owner: player }, playerKey: player, fromZone: "field", toZone: "grave", characterType: "bulwark",
      cause: { actionId: "action.damageJudge" }, combat: { role: "blocker" } } });
    // 切札が表かは、出来事が起きたときではなく、誘発チェックの始め（confirmHeld）に見る
    const triggered = (player: string) => {
      const context = { state: { ...session.state, requestBuffer: { requests: [], history: [] } } as any, playerKey: "p1" as const, components, actions: [counterattack] };
      const resolver = new TriggerResolver();
      resolver.resolveTriggers(moved(player), context);
      resolver.confirmHeld(context);
      return context.state.requestBuffer.requests.map((r: any) => r.controller);
    };
    expect([triggered(owner), triggered(other)]).toEqual([[owner], []]);
  });
});

describe("切札は、だれにどう見えるか（public-level.csv。相手に見えるのは、裏向きの切札の枚数と場所だけ）", () => {
  const session = () => extraGame(1, { p1: ["SA", "-C9"], p2: [] });

  it("表向きの切札は、2人とも同じに見える", () => {
    for (const viewer of ["p1", "p2"] as const) {
      expect(trumpsSeenBy(session(), viewer, "p1")[0]).toMatchObject({
        unitId: "trump-p1-0", kind: "革命", componentId: "trump.revolution", face: "up", cards: [{ visibility: "KNOWN", suit: "S", rank: "A", faceUp: true }],
      });
    }
  });

  it("裏向きの切札は、だれが見ても裏切札。持ち主だけが、カードを見られる", () => {
    const secret = { kind: "裏切札", componentId: "trump.secretTrump", face: "down", labels: [] };
    expect(trumpsSeenBy(session(), "p1", "p1")[1]).toMatchObject({ ...secret, unitId: "trump-p1-1", cards: [{ visibility: "KNOWN", suit: "C", rank: "9", faceUp: false }] });
    const seen = trumpsSeenBy(session(), "p2", "p1")[1];
    expect(seen).toMatchObject({ ...secret, unitId: "hidden-p1-trumps-1", cards: [{ visibility: "HIDDEN", opaqueCardId: "hidden-p1-trumps-1-0" }] });
    expect(seen.currentSize).toBeUndefined();
  });

  it("ユニットに種類の名前が書き残してあっても、相手には出ない。部品の一覧を渡し忘れても、出ない", () => {
    const s = session();
    Object.assign(s.state.players.p1.trumps[1], { componentId: "trump.fortress", kind: "要塞", labels: ["要塞の印"] });
    for (const options of [{ components }, undefined]) {
      expect(JSON.stringify(ObservationFactory.createObservation(s.state, "p2", options))).not.toMatch(/fortress|要塞/);
    }
  });

  it("相手が伏せて出した兵士も、種類・ラベルが出ない（始め方で、先攻が決まるまで伏せておく兵士）", () => {
    const s = session();
    const soldier = s.state.players.p1.field.find((u: any) => u.face !== "down");
    soldier.face = "down";
    const seen = (viewer: "p1" | "p2") => ObservationFactory.createObservation(s.state, viewer, { components })
      .players.find((p) => p.playerId === "p1")!.field.find((_, i) => s.state.players.p1.field[i] === soldier)!;
    expect(seen("p2")).toMatchObject({ kind: "裏向きのユニット", labels: [] });
    expect(seen("p2").componentId).toBeUndefined();
    expect(seen("p1")).toMatchObject({ kind: soldier.kind, componentId: soldier.componentId });
  });

  it("切札にサイズはない（サイズを書くと、対戦 AI が、ブロックできるユニットとして数える）", () => {
    const sizes = trumpsSeenBy(session(), "p1", "p1").concat(trumpsSeenBy(session(), "p2", "p1")).map((t) => t.currentSize);
    expect(sizes).toEqual([undefined, undefined, undefined, undefined]);
  });

  it("画面と AI に渡す依頼の観測にも、切札の名前が入る", () => {
    const names = waiting(session()).observation.players.find((p) => p.playerId === "p1")!.trumps.map((t) => t.kind);
    expect(names).toEqual(["革命", "裏切札"]);
  });
});

describe("種類の違う切札を入れ替えても、相手に渡す依頼の全部が変わらない", () => {
  /** p1 の裏切札だけが違う2つの対戦。ユニットには、わざと種類の名前とラベルも書いておく */
  const withSecret = (viewer: string, code: string, extra: object) => {
    const owner = viewer === "p1" ? "p2" : "p1";
    const session = extraGame(1, { p1: [], p2: [] });
    const { players } = session.state;
    for (const player of Object.values<any>(players)) putTrump(player, player === players[owner] ? "SA" : "C9", "open");
    // 同じ盤面から、裏切札の札だけを入れ替える（もう1枚は、ライフの一番下に入れる）
    const cards = ["C9", "D2"].map((c) => putTrump(players[owner], `-${c}`, "x")).map((u) => u.cards[0]);
    players[owner].trumps.length = 1;
    const at = code === "C9" ? 0 : 1;
    players[owner].trumps.push({ unitId: `secret-${code}`, face: "down", cards: [cards[at]], ...extra });
    players[owner].life.unshift(cards[1 - at]);
    session.state.turnPlayer = session.state.chancePlayer = session.state.focusPlayer = viewer;
    return refresh(session);
  };

  it.each(["p1", "p2"])("見る人 %s", (viewer) => {
    const a = withSecret(viewer, "C9", { componentId: "trump.fortress", kind: "要塞", labels: ["あ"] });
    const b = withSecret(viewer, "D2", { componentId: "trump.revolution", kind: "革命", labels: ["い"] });
    expect(a.playerId).toBe(viewer);
    expect(requestText(a)).toBe(requestText(b));
    expect(SemanticFingerprintCalculator.computeDrsf3(a)).toBe(SemanticFingerprintCalculator.computeDrsf3(b));
  });

  it("盤面の指紋に、伏せた札の仮の名前がそのまま残らない", () => {
    const text = JSON.stringify((SemanticFingerprintCalculator as any).extractDecisionRequestProjection(withSecret("p1", "C9", {})));
    expect(text).not.toContain("hidden-");
  });
});
