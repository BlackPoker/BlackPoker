/**
 * アクションの一覧は、プレイヤーごとに持つ（#722 の2、#734 段2の順5）。
 *
 * 公式ルール（source/core/core.rst「オーナー」）：「アクションの定義はプレイヤー毎に保持する」
 */
import { describe, expect, it } from "vitest";
import { RulePackage } from "../../domain/rules/RulePackage";
import { getPlayerActions } from "../../engine/rules/playerActions";
import { RegulationRulePackageSelector } from "../../engine/regulation/RegulationRulePackageSelector";
import { GameSession } from "../../engine/session/GameSession";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { extraGame, extraRules, putTrump, refresh } from "./extraGame";

const idsOf = (session: GameSession, player: string, rules: RulePackage = extraRules) =>
  getPlayerActions(player, { state: session.state, actions: rules.actions, components: rules.components }).map((a) => a.id);

describe("アクションの一覧は、プレイヤーごとに持つ", () => {
  it("共通のアクションに、自分の切札のアクションだけが足される", () => {
    const session = extraGame(1, { p1: ["SA"], p2: ["C9"] });
    expect(idsOf(session, "p1")).toContain("action.revolutionDraw");
    expect(idsOf(session, "p1")).not.toContain("action.counterattack");
    expect(idsOf(session, "p2")).toContain("action.counterattack");
    expect(idsOf(session, "p2")).not.toContain("action.revolutionDraw");
    expect(idsOf(session, "p1").filter((id) => id !== "action.revolutionDraw")).toEqual(idsOf(session, "p2").filter((id) => id !== "action.counterattack"));
  });

  it("2人とも同じ切札なら、2人とも持つ。裏向きでも、持ち主の一覧には入っている", () => {
    const session = extraGame(1, { p1: ["SA", "-C9"], p2: ["-SA", "C9"] });
    for (const player of ["p1", "p2"]) expect(idsOf(session, player)).toEqual(expect.arrayContaining(["action.revolutionDraw", "action.counterattack"]));
  });

  it("切札のないレギュレーションでは、2人とも、ルールの一覧のまま", () => {
    const session = extraGame(1, { p1: [], p2: [] });
    const actions = extraRules.actions.slice(0, 5);
    const components = extraRules.components.filter((c) => c.type !== "trump");
    expect(getPlayerActions("p1", { state: session.state, actions, components })).toEqual(actions);
  });

  it("フレームに切札だけを足して、そのアクションを足し忘れたら、エラーで止まる", () => {
    const catalog = loadRegulationCatalogForBrowser();
    const extra = catalog.frames.get("extra")!;
    const actions = extra.actions!.filter((id) => id !== "action.counterattack");
    expect(() => RegulationRulePackageSelector.selectRulePackage(
      extraRules, catalog.formats.get("mast")!, undefined, { ...extra, actions }
    )).toThrow(/action\.counterattack/);
  });

  // 段2の切札には、自分から起こすアクションがないので、要塞に1つ足して確かめる（スラッシュなどと同じ形）
  const withDirect: RulePackage = {
    ...extraRules,
    actions: [...extraRules.actions, {
      id: "action.testTrumpAction", name: "試験の切札のアクション", type: "magic",
      request: { trigger: "direct", speed: "normal", timing: "quick" }, effect: [],
    }],
    components: extraRules.components.map((c) => (c.id === "trump.fortress" ? { ...c, actions: [...c.actions!, "action.testTrumpAction"] } : c)),
  };

  it.each(["p1", "p2"])("裏向きの切札のアクションは、持ち主だけが選べて、相手に渡す依頼には名前も出ない（持ち主 %s）", (owner) => {
    const base = extraGame(1, { p1: [], p2: [] });
    putTrump(base.state.players[owner], "-C9");
    const session = new GameSession(base.state, withDirect, { matchId: base.matchId, matchSeed: base.matchSeed });
    for (const player of ["p1", "p2"]) {
      session.state.turnPlayer = session.state.chancePlayer = session.state.focusPlayer = player;
      const request = refresh(session);
      expect(request.playerId).toBe(player);
      expect(JSON.stringify(request).includes("testTrumpAction")).toBe(player === owner);
    }
  });
});
