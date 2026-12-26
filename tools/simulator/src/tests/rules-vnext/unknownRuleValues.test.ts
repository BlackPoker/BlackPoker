import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import * as path from "path";
import { loadRulePackageFromDirectory } from "../../engine/rules/RuleLoader";
import { CommandContext, CommandRegistry } from "../../engine/rules/CommandRegistry";
import { ActionRequestValidator, ValidationError } from "../../engine/rules/ActionRequestValidator";
import { ActionTargetService } from "../../engine/rules/ActionTargetService";
import { ExpressionEvaluator } from "../../engine/rules/ExpressionEvaluator";
import { LegalPatternGenerator } from "../../engine/decision/LegalPatternGenerator";
import { matchesRank } from "../../engine/rules/cardUtils";
import { RulePackage } from "../../domain/rules/RulePackage";

/**
 * ルールの YAML に知らない値を書いたとき、黙って別の動きをせずに止まること（#730）。
 */
describe("ルールの YAML の知らない値", () => {
  const card = (id: string, suit: string, value: number) => ({ id, suit, rank: String(value), value });

  let rulePackage: RulePackage;
  let context: CommandContext;
  let registry: CommandRegistry;

  beforeAll(async () => {
    rulePackage = await loadRulePackageFromDirectory(path.resolve(__dirname, "../../data/rules-vnext"));
  });

  beforeEach(() => {
    const player = (name: string, suit: string) => ({
      name,
      life: [2, 3, 4, 5].map((v) => card(`${name}-life-${v}`, suit, v)),
      hand: [],
      field: [],
      grave: [],
      fog: [],
    });
    registry = new CommandRegistry();
    context = {
      state: { turnPlayer: "p1", nonTurnPlayer: "p2", players: { p1: player("p1", "S"), p2: player("p2", "H") }, stage: { requests: [] } },
      playerKey: "p1",
      actions: rulePackage.actions,
      components: rulePackage.components,
    };
  });

  const lifeCounts = () => [context.state.players.p1.life.length, context.state.players.p2.life.length];

  describe("dealDamage", () => {
    it.each([
      ["self", [1, 4]],
      ["controller", [1, 4]],
      ["opponent", [4, 1]],
      ["turnPlayer", [1, 4]],
      ["nonTurnPlayer", [4, 1]],
    ])("target: %s は、そのプレイヤーに与える", (target, expected) => {
      registry.execute("dealDamage", { target, amount: 3 }, context);
      expect(lifeCounts()).toEqual(expected);
    });

    it("targetPlayer は、対象のプレイヤーに与える", () => {
      registry.execute("dealDamage", { target: "targetPlayer", amount: 3 }, { ...context, targetPlayerKey: "p1" });
      expect(lifeCounts()).toEqual([1, 4]);
    });

    it.each([["oponent"], ["targetPlayer"], [undefined]])("target: %s（対象なし）は、だれにも与えずに止まる", (target) => {
      expect(() => registry.execute("dealDamage", { target, amount: 3 }, context)).toThrow();
      expect(lifeCounts()).toEqual([4, 4]);
    });

    it("amount が数でなければ止まる。0 以下は何もしない", () => {
      expect(() => registry.execute("dealDamage", { target: "opponent", amount: "keyCards.heart.rankValue" }, context)).toThrow(/amount/);
      registry.execute("dealDamage", { target: "opponent", amount: 0 }, context);
      expect(lifeCounts()).toEqual([4, 4]);
    });
  });

  it("moveToGraveyard の target は「target」だけ", () => {
    expect(() => registry.execute("moveToGraveyard", { target: "targetUnit" }, context)).toThrow(/targetUnit/);
  });

  it("条件の式の知らない言葉で止まる", () => {
    const evaluator = new ExpressionEvaluator();
    expect(evaluator.evaluateCondition("key.rankValue == 5", { ...context, keyCard: card("k", "S", 5) })).toBe(true);
    expect(() => evaluator.evaluateCondition("key.rank == 0", context)).toThrow(/key\.rank/);
  });

  it("引用符のない数字の rank で止まる", () => {
    expect(matchesRank("5", 5, "5")).toBe(true);
    expect(() => matchesRank("9", 9, 5)).toThrow(/rank/);
  });

  it("合法手を作るとき、除くのは検査で不合格のものだけ。ルールの書き間違いなどのエラーは隠さない", () => {
    context.state.players.p1.hand = [card("s5", "S", 5)];
    context.state.chancePlayer = "p1";
    const soldier = { ...rulePackage.actions.find((a) => a.id === "action.summonSoldier")!, cost: undefined };
    const generate = () => LegalPatternGenerator.generateActionRequestDecision(context.state, "p1", { ...rulePackage, actions: [soldier] });
    const validate = vi.spyOn(ActionRequestValidator.prototype, "validateActionRequest");
    try {
      validate.mockImplementation(() => {
        throw new ValidationError("不合格");
      });
      expect(generate).not.toThrow();
      validate.mockImplementation(() => {
        throw new Error("ルールの書き間違い");
      });
      expect(generate).toThrow("ルールの書き間違い");
    } finally {
      validate.mockRestore();
    }
  });

  describe("カウンターの対象にならないアクション", () => {
    const requestOf = (id: string, actionId: string, extra: any = {}) => ({
      id,
      actionId,
      controller: "p2",
      status: "pending",
      keyCards: [card(`${id}-key`, "S", 2)],
      ...extra,
    });

    it("counterableOnly は、カウンターの YAML に書いてある", () => {
      const counter = rulePackage.actions.find((a) => a.id === "action.counter")!;
      expect(counter.targets![0].condition).toMatchObject({ counterableOnly: true });
    });

    it.each([
      ["action.up", true],
      ["action.swordRain", false],
    ])("リクエストを受け取るときの検査：%s", (actionId, allowed) => {
      const targetRequest = requestOf("r1", actionId);
      context.state.stage.requests = [targetRequest];
      context.state.chancePlayer = "p1";
      const key = card("c9", "C", 9);
      context.state.players.p1.hand = [key];
      const counter = { ...rulePackage.actions.find((a) => a.id === "action.counter")!, cost: undefined };
      const validate = () =>
        new ActionRequestValidator().validateActionRequest(counter, { ...context, keyCards: [key], keyCard: key, targetRequest } as any);
      if (allowed) expect(validate).not.toThrow();
      else expect(validate).toThrow(/カウンターの対象にできません/);
    });

    it.each([
      ["action.up", true],
      ["action.swordRain", false],
    ])("対象変更で、カウンターの対象を変えるとき：%s", (actionId, allowed) => {
      const counterRequest = requestOf("counter", "action.counter", {
        targets: [{ type: "request", targetDefinitionId: "targetRequest", requestId: "r0" }],
      });
      context.state.stage.requests = [requestOf("r0", "action.up"), requestOf("r1", actionId), counterRequest];
      const replace = () =>
        ActionTargetService.replaceTarget(
          counterRequest as any,
          { targetType: "request", targetDefinitionId: "targetRequest", targetRequestId: "r1" } as any,
          context.state,
          rulePackage.components as any,
          undefined,
          rulePackage.actions
        );
      if (allowed) expect(replace).not.toThrow();
      else expect(replace).toThrow(/カウンターの対象にできません/);
    });
  });
});
