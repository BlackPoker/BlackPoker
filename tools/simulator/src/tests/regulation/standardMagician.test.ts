import { describe, it, expect, beforeAll } from "vitest";
import * as path from "path";
import {
  loadRegulationCatalog,
  getRegulation,
  getFormat,
  getFrame,
  clearRegulationCache,
} from "../../engine/regulation/RegulationLoader";
import { RegulationValidator } from "../../engine/regulation/RegulationValidator";
import { RegulationRulePackageSelector } from "../../engine/regulation/RegulationRulePackageSelector";
import { OfficialRegulationMatchSetup } from "../../engine/regulation/OfficialRegulationMatchSetup";
import { loadRulePackageFromDirectory } from "../../engine/rules/RuleLoader";
import { CommandRegistry, CommandContext } from "../../engine/rules/CommandRegistry";
import { CostResolver } from "../../engine/rules/CostResolver";
import { ActionCostEvaluator, InvalidActionCostError } from "../../engine/rules/ActionCostEvaluator";
import { AbilityEvaluator } from "../../engine/rules/AbilityEvaluator";
import { ActionRequestValidator, ValidationError } from "../../engine/rules/ActionRequestValidator";
import { LegalPatternGenerator } from "../../engine/decision/LegalPatternGenerator";
import { PatternExecutor } from "../../engine/decision/PatternExecutor";
import { FirstLegalPolicy, RandomPolicy } from "../../engine/simulation/DecisionPolicy";
import { BaselineParticipants, createManualGenericGenomeDNA } from "../../engine/ai/BaselinePolicies";
import { GenomePolicy } from "../../engine/ai/GenomePolicy";
import { DecisionFeatureEncoder } from "../../engine/ai/DecisionFeatureEncoder";
import { FEATURE_SCHEMA_VERSION } from "../../domain/ai/DecisionFeatureTypes";
import type { ActionDefinition, ComponentDefinition, RulePackage } from "../../domain/rules/RulePackage";
import type { CostPayment } from "../../domain/decision/DecisionCatalog";

describe("Official Regulation Phase 3.0-B - Magician & Generic Cost Modifier Tests", () => {
  let catalog: any;
  let fullRulePackage: RulePackage;
  let standardFormat: any;
  let standardPackReg: any;
  let packFrame: any;
  let standardRulePackage: RulePackage;
  let lightFormat: any;
  let lightPackReg: any;
  let lightRulePackage: RulePackage;

  let costEvaluator: ActionCostEvaluator;
  let costResolver: CostResolver;
  let validator: ActionRequestValidator;
  let abilityEvaluator: AbilityEvaluator;

  beforeAll(async () => {
    clearRegulationCache();
    catalog = await loadRegulationCatalog();
    const rulesDir = path.resolve(__dirname, "../../data/rules-vnext");
    fullRulePackage = await loadRulePackageFromDirectory(rulesDir);

    standardFormat = await getFormat("standard");
    standardPackReg = await getRegulation("standard-pack");
    packFrame = await getFrame("pack");
    standardRulePackage = RegulationRulePackageSelector.selectRulePackage(
      fullRulePackage,
      standardFormat,
      standardPackReg
    );

    lightFormat = await getFormat("light");
    lightPackReg = await getRegulation("light-pack");
    lightRulePackage = RegulationRulePackageSelector.selectRulePackage(
      fullRulePackage,
      lightFormat,
      lightPackReg
    );

    abilityEvaluator = new AbilityEvaluator();
    costEvaluator = new ActionCostEvaluator(abilityEvaluator);
    costResolver = new CostResolver();
    validator = new ActionRequestValidator();
  });

  // =========================================================================
  // Test A: character.magician exact definition
  // =========================================================================
  it("Test A: character.magician exact definition in official-base.yaml", () => {
    const comp = fullRulePackage.components.find((c) => c.id === "character.magician");
    expect(comp).toBeDefined();
    expect(comp!.id).toBe("character.magician");
    expect(comp!.name).toBe("魔術士");
    expect(comp!.ruby).toBe("まじゅつし");
    expect(comp!.type).toBe("character");
    expect(comp!.zone).toBe("field");
    expect(comp!.display?.kind).toBe("魔術士");

    // unitCondition
    expect(comp!.unitCondition?.cards?.count).toBe(1);
    expect(comp!.unitCondition?.cards?.rank).toBe("Joker");
    expect(comp!.unitCondition?.face).toBe("up");

    // properties
    expect(comp!.properties?.characterType).toBe("soldier");
    expect(comp!.properties?.size).toBe(0);
    expect(comp!.properties?.labels).toEqual(["attack", "defense", "haste"]);
    // 公式ルールのプリセット配置 (source/common/common.rst) で引き直すのは「兵士として定義されていないキャラクター」の場合だけ。
    // 魔術士は act.yaml で兵士 (format: std,pro,mast) と定義されているので、プリセットの兵士になれる (#705)
    expect(comp!.properties?.eligibleAsPresetSoldier).toBe(true);

    // abilities (DSL costModifier)
    expect(comp!.abilities).toBeDefined();
    expect(Array.isArray(comp!.abilities)).toBe(true);
    const mod = comp!.abilities!.find((a: any) => a.costModifier);
    expect(mod).toBeDefined();
    expect(mod.costModifier.filter).toEqual({
      actionType: "sorcery",
    });
    expect(mod.costModifier.remove).toEqual({
      symbol: "D",
    });

    // text
    expect(comp!.text?.summary).toContain("Jokerのカードは魔術士として扱う");
    expect(comp!.text?.ability).toContain("タイプが「魔術」の自分のアクションのコストDを無しとする");
  });

  // =========================================================================
  // Test B: action.summonMagician exact metadata
  // =========================================================================
  it("Test B: action.summonMagician exact metadata in examples/summon-magician.yaml", () => {
    const act = fullRulePackage.actions.find((a) => a.id === "action.summonMagician");
    expect(act).toBeDefined();
    expect(act!.id).toBe("action.summonMagician");
    expect(act!.name).toBe("魔術士召喚");
    expect(act!.ruby).toBe("まじゅつししょうかん");
    expect(act!.type).toBe("summon");

    // request
    expect(act!.request?.trigger).toBe("direct");
    expect(act!.request?.speed).toBe("normal");
    expect(act!.request?.timing).toBe("main");

    // cost & key
    expect(act!.cost).toBe("BD");
    expect(act!.key?.id).toBe("key");
    expect(act!.key?.condition?.card?.rank).toBe("Joker");
    expect(act!.key?.condition?.card?.zone).toBe("hand");

    // effect
    expect(act!.effect).toBeDefined();
    const summonCmd = act!.effect!.find((e: any) => e.summonUnit);
    expect(summonCmd).toBeDefined();
    expect((summonCmd as any).summonUnit).toEqual({
      card: "key",
      component: "character.magician",
      face: "up",
      state: "charge",
    });
  });

  // =========================================================================
  // Test C: Standard RulePackage composition includes Magician, Light does not
  // =========================================================================
  it("Test C: Standard RulePackage includes Magician action and component; Light does not", () => {
    const stdAct = standardRulePackage.actions.find((a) => a.id === "action.summonMagician");
    const stdComp = standardRulePackage.components.find((c) => c.id === "character.magician");
    expect(stdAct).toBeDefined();
    expect(stdComp).toBeDefined();

    const lightAct = lightRulePackage.actions.find((a) => a.id === "action.summonMagician");
    const lightComp = lightRulePackage.components.find((c) => c.id === "character.magician");
    expect(lightAct).toBeUndefined();
    expect(lightComp).toBeUndefined();
  });

  // =========================================================================
  // Test D: No Joker -> Magician Summon illegal
  // =========================================================================
  it("Test D: Magician Summon is illegal when player has no Joker in hand", () => {
    const action = standardRulePackage.actions.find((a) => a.id === "action.summonMagician")!;
    const state = {
      stateVersion: 1,
      turnPlayer: "p1",
      chancePlayer: "p1",
      stage: { requests: [] },
      players: {
        p1: {
          hand: [
            { id: "c1", suit: "S", rank: "A", value: 1 },
            { id: "c2", suit: "H", rank: "5", value: 5 },
          ],
          field: [
            { unitId: "b1", componentId: "character.bulwark", kind: "防壁", state: "charge", cards: [] },
          ],
          life: [{ id: "l1" }],
          grave: [],
        },
        p2: { hand: [], field: [], life: [], grave: [] },
      },
    };

    const patterns = LegalPatternGenerator.generateActionRequestDecision(state, "p1", standardRulePackage);
    const summonPatterns = patterns.request.patterns.filter(
      (p) =>
        p.kind === "ACTION" &&
        patterns.request.catalog.actions[p.actionSelectionRef!]?.actionId === "action.summonMagician"
    );
    expect(summonPatterns.length).toBe(0);

    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCard: { id: "c1", suit: "S", rank: "A", value: 1 },
      actions: standardRulePackage.actions,
      components: standardRulePackage.components,
    };
    expect(() => validator.validateActionRequest(action, context)).toThrow(ValidationError);
  });

  // =========================================================================
  // Test E: Joker in hand, but NO extra card for D -> illegal
  // =========================================================================
  it("Test E: Magician Summon is illegal when hand contains ONLY the Joker (no extra card for D)", () => {
    const action = standardRulePackage.actions.find((a) => a.id === "action.summonMagician")!;
    const jokerCard = { id: "joker-1", suit: "J", rank: "Joker", value: 0 };
    const state = {
      stateVersion: 1,
      turnPlayer: "p1",
      chancePlayer: "p1",
      stage: { requests: [] },
      players: {
        p1: {
          hand: [jokerCard],
          field: [
            { unitId: "b1", componentId: "character.bulwark", kind: "防壁", state: "charge", cards: [] },
          ],
          life: [{ id: "l1" }],
          grave: [],
        },
        p2: { hand: [], field: [], life: [], grave: [] },
      },
    };

    const patterns = LegalPatternGenerator.generateActionRequestDecision(state, "p1", standardRulePackage);
    const summonPatterns = patterns.request.patterns.filter(
      (p) =>
        p.kind === "ACTION" &&
        patterns.request.catalog.actions[p.actionSelectionRef!]?.actionId === "action.summonMagician"
    );
    expect(summonPatterns.length).toBe(0);

    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCard: jokerCard,
      actions: standardRulePackage.actions,
      components: standardRulePackage.components,
    };
    expect(() => validator.validateActionRequest(action, context)).toThrow(ValidationError);
  });

  // =========================================================================
  // Test F: Joker + D card in hand, but NO charged Bulwark -> illegal
  // =========================================================================
  it("Test F: Magician Summon is illegal when player has NO charged Bulwark", () => {
    const action = standardRulePackage.actions.find((a) => a.id === "action.summonMagician")!;
    const jokerCard = { id: "joker-1", suit: "J", rank: "Joker", value: 0 };
    const discardCard = { id: "c2", suit: "H", rank: "5", value: 5 };

    // Case 1: 0 Bulwarks
    const stateNoBulwark = {
      stateVersion: 1,
      turnPlayer: "p1",
      chancePlayer: "p1",
      stage: { requests: [] },
      players: {
        p1: {
          hand: [jokerCard, discardCard],
          field: [],
          life: [{ id: "l1" }],
          grave: [],
        },
        p2: { hand: [], field: [], life: [], grave: [] },
      },
    };

    const patterns1 = LegalPatternGenerator.generateActionRequestDecision(stateNoBulwark, "p1", standardRulePackage);
    const summonPatterns1 = patterns1.request.patterns.filter(
      (p) =>
        p.kind === "ACTION" &&
        patterns1.request.catalog.actions[p.actionSelectionRef!]?.actionId === "action.summonMagician"
    );
    expect(summonPatterns1.length).toBe(0);

    // Case 2: Bulwark exists, but state is "drive"
    const stateDrivenBulwark = {
      stateVersion: 1,
      turnPlayer: "p1",
      chancePlayer: "p1",
      stage: { requests: [] },
      players: {
        p1: {
          hand: [jokerCard, discardCard],
          field: [
            { unitId: "b1", componentId: "character.bulwark", kind: "防壁", state: "drive", cards: [] },
          ],
          life: [{ id: "l1" }],
          grave: [],
        },
        p2: { hand: [], field: [], life: [], grave: [] },
      },
    };

    const patterns2 = LegalPatternGenerator.generateActionRequestDecision(stateDrivenBulwark, "p1", standardRulePackage);
    const summonPatterns2 = patterns2.request.patterns.filter(
      (p) =>
        p.kind === "ACTION" &&
        patterns2.request.catalog.actions[p.actionSelectionRef!]?.actionId === "action.summonMagician"
    );
    expect(summonPatterns2.length).toBe(0);
  });

  // =========================================================================
  // Test G & H: Joker + D Card + charged Bulwark -> Legal & Joker NOT in D Payment
  // =========================================================================
  it("Test G & H: Magician Summon is legal with Joker + D Card + charged Bulwark, and Joker is NEVER in discardedCardIds", () => {
    const jokerCard = { id: "joker-1", suit: "J", rank: "Joker", value: 0 };
    const discardCard = { id: "c2", suit: "H", rank: "5", value: 5 };
    const state = {
      stateVersion: 1,
      turnPlayer: "p1",
      chancePlayer: "p1",
      stage: { requests: [] },
      players: {
        p1: {
          hand: [jokerCard, discardCard],
          field: [
            { unitId: "b1", componentId: "character.bulwark", kind: "防壁", state: "charge", cards: [] },
          ],
          life: [{ id: "l1" }],
          grave: [],
        },
        p2: { hand: [], field: [], life: [], grave: [] },
      },
    };

    const res = LegalPatternGenerator.generateActionRequestDecision(state, "p1", standardRulePackage);
    const summonPatterns = res.request.patterns.filter(
      (p) =>
        p.kind === "ACTION" &&
        res.request.catalog.actions[p.actionSelectionRef!]?.actionId === "action.summonMagician"
    );
    expect(summonPatterns.length).toBeGreaterThan(0);

    for (const pat of summonPatterns) {
      const keyCardSel = res.request.catalog.cardSelections[pat.keyCardSelectionRef!];
      expect(keyCardSel.cardIds).toEqual(["joker-1"]);

      const costPayment = res.request.catalog.costPayments[pat.costPaymentRef!];
      expect(costPayment.discardedCardIds).toEqual(["c2"]);
      expect(costPayment.discardedCardIds).not.toContain("joker-1");
      expect(costPayment.drivenBulwarkUnitIds).toEqual(["b1"]);
      expect(costPayment.lifeCount).toBe(0);
    }
  });

  // =========================================================================
  // Test I: Magician Summon execution results
  // =========================================================================
  it("Test I: Magician Summon execution transfers D card to Grave, drives Bulwark, puts Joker on Field with face up, charge, size 0, and haste", () => {
    const registry = new CommandRegistry();
    const jokerCard = { id: "joker-1", suit: "J", rank: "Joker", value: 0 };
    const discardCard = { id: "c2", suit: "H", rank: "5", value: 5 };
    const bulwarkUnit = { unitId: "b1", componentId: "character.bulwark", kind: "防壁", state: "charge", cards: [] };

    const state = {
      stateVersion: 1,
      turnPlayer: "p1",
      chancePlayer: "p1",
      turnCount: 1,
      stage: { requests: [] },
      players: {
        p1: {
          hand: [jokerCard, discardCard],
          field: [bulwarkUnit],
          life: [{ id: "l1" }],
          grave: [],
        },
        p2: { hand: [], field: [], life: [], grave: [] },
      },
    };

    const res = LegalPatternGenerator.generateActionRequestDecision(state, "p1", standardRulePackage);
    const summonPattern = res.request.patterns.find(
      (p) =>
        p.kind === "ACTION" &&
        res.request.catalog.actions[p.actionSelectionRef!]?.actionId === "action.summonMagician"
    )!;
    expect(summonPattern).toBeDefined();

    // Execute pattern
    const { actionRequest, context } = PatternExecutor.executePattern(
      summonPattern,
      res.request,
      state,
      standardRulePackage,
      registry
    );

    // Verify ActionRequest properties
    expect(actionRequest.actionId).toBe("action.summonMagician");
    expect(actionRequest.cost).toBe("BD"); // Base cost preserved
    expect(actionRequest.selectedCostPayment?.discardedCardIds).toEqual(["c2"]);
    expect(actionRequest.selectedCostPayment?.drivenBulwarkUnitIds).toEqual(["b1"]);

    // Verify GameState changes after execution
    const p1 = state.players.p1;
    // Hand loses both cards
    expect(p1.hand.length).toBe(0);

    // Grave receives D card
    expect(p1.grave.length).toBe(1);
    expect(p1.grave[0].cards[0].id).toBe("c2");

    // Bulwark transitioned from charge to drive
    const bulwarkAfter = p1.field.find((u: any) => u.unitId === "b1");
    expect(bulwarkAfter?.state).toBe("drive");

    // Field has Magician
    const magician: any = p1.field.find((u: any) => u.componentId === "character.magician");
    expect(magician).toBeDefined();
    expect(magician.face).toBe("up");
    expect(magician.state).toBe("charge");
    expect(magician.cards.map((c: any) => c.id)).toEqual(["joker-1"]);
    expect(magician.labels).toContain("attack");
    expect(magician.labels).toContain("defense");
    expect(magician.labels).toContain("haste");

    // Size 0 verification
    const calculatedSize = abilityEvaluator.calculateUnitSize(magician, state);
    expect(calculatedSize).toBe(0);
  });

  // =========================================================================
  // Test J: Without Magician, Up requires D
  // =========================================================================
  it("Test J: Without Magician, action.up has effective cost D and requires D payment", () => {
    const upAction = standardRulePackage.actions.find((a) => a.id === "action.up")!;
    const heartKey = { id: "h-3", suit: "H", rank: "3", value: 3 };

    // Player has heart key, but NO spare card for D
    const stateNoSpare = {
      stateVersion: 1,
      turnPlayer: "p1",
      chancePlayer: "p1",
      stage: { requests: [] },
      players: {
        p1: {
          hand: [heartKey],
          field: [
            { unitId: "s1", componentId: "character.soldier", kind: "一般兵", state: "charge", cards: [{ value: 3 }] },
          ],
          life: [{ id: "l1" }],
          grave: [],
        },
        p2: { hand: [], field: [], life: [], grave: [] },
      },
    };

    const effectiveCost = costEvaluator.resolveEffectiveCost(
      upAction,
      stateNoSpare,
      "p1",
      standardRulePackage.components
    );
    expect(effectiveCost).toBe("D");

    const resNoSpare = LegalPatternGenerator.generateActionRequestDecision(stateNoSpare, "p1", standardRulePackage);
    const upPatternsNoSpare = resNoSpare.request.patterns.filter(
      (p) =>
        p.kind === "ACTION" &&
        resNoSpare.request.catalog.actions[p.actionSelectionRef!]?.actionId === "action.up"
    );
    expect(upPatternsNoSpare.length).toBe(0);

    // When spare card is added, Up becomes legal with D payment
    stateNoSpare.players.p1.hand.push({ id: "spare-1", suit: "S", rank: "2", value: 2 });
    const resWithSpare = LegalPatternGenerator.generateActionRequestDecision(stateNoSpare, "p1", standardRulePackage);
    const upPatternsWithSpare = resWithSpare.request.patterns.filter(
      (p) =>
        p.kind === "ACTION" &&
        resWithSpare.request.catalog.actions[p.actionSelectionRef!]?.actionId === "action.up"
    );
    expect(upPatternsWithSpare.length).toBeGreaterThan(0);
    const costPayment = resWithSpare.request.catalog.costPayments[upPatternsWithSpare[0].costPaymentRef!];
    expect(costPayment.discardedCardIds).toEqual(["spare-1"]);
  });

  // =========================================================================
  // Test K: Own Magician on field -> Up D removed
  // =========================================================================
  it("Test K: With own Magician on field, action.up has effective cost empty and requires NO D payment", () => {
    const upAction = standardRulePackage.actions.find((a) => a.id === "action.up")!;
    const heartKey = { id: "h-3", suit: "H", rank: "3", value: 3 };

    const stateWithMagician = {
      stateVersion: 1,
      turnPlayer: "p1",
      chancePlayer: "p1",
      stage: { requests: [] },
      players: {
        p1: {
          hand: [heartKey], // ONLY key card, NO extra cards
          field: [
            { unitId: "m1", componentId: "character.magician", kind: "魔術士", state: "charge", face: "up", cards: [] },
            { unitId: "s1", componentId: "character.soldier", kind: "一般兵", state: "charge", cards: [{ value: 3 }] },
          ],
          life: [{ id: "l1" }],
          grave: [],
        },
        p2: { hand: [], field: [], life: [], grave: [] },
      },
    };

    const effectiveCost = costEvaluator.resolveEffectiveCost(
      upAction,
      stateWithMagician,
      "p1",
      standardRulePackage.components
    );
    expect(effectiveCost).toBe("");

    const res = LegalPatternGenerator.generateActionRequestDecision(stateWithMagician, "p1", standardRulePackage);
    const upPatterns = res.request.patterns.filter(
      (p) =>
        p.kind === "ACTION" &&
        res.request.catalog.actions[p.actionSelectionRef!]?.actionId === "action.up"
    );
    expect(upPatterns.length).toBeGreaterThan(0);

    const costPayment = res.request.catalog.costPayments[upPatterns[0].costPaymentRef!];
    expect(costPayment.discardedCardIds).toEqual([]);
    expect(costPayment.drivenBulwarkUnitIds).toEqual([]);
    expect(costPayment.lifeCount).toBe(0);
    expect(costPayment.summary).toBe("コストなし");
  });

  // =========================================================================
  // Test L: Opponent Magician does NOT affect my action cost
  // =========================================================================
  it("Test L: Opponent Magician on field does NOT reduce player's action cost (Controller-only)", () => {
    const upAction = standardRulePackage.actions.find((a) => a.id === "action.up")!;
    const heartKey = { id: "h-3", suit: "H", rank: "3", value: 3 };

    // P1 has NO magician, P2 has Magician
    const state = {
      stateVersion: 1,
      turnPlayer: "p1",
      chancePlayer: "p1",
      stage: { requests: [] },
      players: {
        p1: {
          hand: [heartKey],
          field: [
            { unitId: "s1", componentId: "character.soldier", kind: "一般兵", state: "charge", cards: [{ value: 3 }] },
          ],
          life: [{ id: "l1" }],
          grave: [],
        },
        p2: {
          hand: [],
          field: [
            { unitId: "m2", componentId: "character.magician", kind: "魔術士", state: "charge", face: "up", cards: [] },
          ],
          life: [{ id: "l2" }],
          grave: [],
        },
      },
    };

    // P1 cost for Up is D (not reduced)
    const p1Cost = costEvaluator.resolveEffectiveCost(upAction, state, "p1", standardRulePackage.components);
    expect(p1Cost).toBe("D");

    // P2 cost for Up would be empty (reduced)
    const p2Cost = costEvaluator.resolveEffectiveCost(upAction, state, "p2", standardRulePackage.components);
    expect(p2Cost).toBe("");
  });

  // =========================================================================
  // Test M: Magician leaves field -> D restored in next Decision
  // =========================================================================
  it("Test M: Magician leaving field restores D cost dynamically without stale cache", () => {
    const upAction = standardRulePackage.actions.find((a) => a.id === "action.up")!;
    const heartKey = { id: "h-3", suit: "H", rank: "3", value: 3 };

    const state = {
      stateVersion: 1,
      turnPlayer: "p1",
      chancePlayer: "p1",
      stage: { requests: [] },
      players: {
        p1: {
          hand: [heartKey],
          field: [
            { unitId: "m1", componentId: "character.magician", kind: "魔術士", state: "charge", face: "up", cards: [] },
            { unitId: "s1", componentId: "character.soldier", kind: "一般兵", state: "charge", cards: [{ value: 3 }] },
          ],
          life: [{ id: "l1" }],
          grave: [],
        },
        p2: { hand: [], field: [], life: [], grave: [] },
      },
    };

    expect(costEvaluator.resolveEffectiveCost(upAction, state, "p1", standardRulePackage.components)).toBe("");

    // Magician removed from field (e.g. moved to grave)
    state.players.p1.field = state.players.p1.field.filter((u: any) => u.unitId !== "m1");
    state.stateVersion = 2;

    expect(costEvaluator.resolveEffectiveCost(upAction, state, "p1", standardRulePackage.components)).toBe("D");

    const res = LegalPatternGenerator.generateActionRequestDecision(state, "p1", standardRulePackage);
    const upPatterns = res.request.patterns.filter(
      (p) =>
        p.kind === "ACTION" &&
        res.request.catalog.actions[p.actionSelectionRef!]?.actionId === "action.up"
    );
    // Cannot pay D since hand only has heartKey
    expect(upPatterns.length).toBe(0);
  });

  // =========================================================================
  // Test N: Multiple Magician idempotence
  // =========================================================================
  it("Test N: Multiple Magicians on field are idempotent and do NOT perform arithmetic over-reduction", () => {
    const state = {
      stateVersion: 1,
      players: {
        p1: {
          field: [
            { unitId: "m1", componentId: "character.magician", kind: "魔術士", state: "charge", face: "up", cards: [] },
            { unitId: "m2", componentId: "character.magician", kind: "魔術士", state: "charge", face: "up", cards: [] },
          ],
        },
      },
    };

    const actionDD: ActionDefinition = {
      id: "synthetic.sorceryDD",
      name: "合成魔術DD",
      type: "sorcery",
      request: { trigger: "direct", speed: "normal", timing: "quick" },
      cost: "DD",
    };

    const actionBD: ActionDefinition = {
      id: "synthetic.sorceryBD",
      name: "合成魔術BD",
      type: "sorcery",
      request: { trigger: "direct", speed: "normal", timing: "quick" },
      cost: "BD",
    };

    expect(costEvaluator.resolveEffectiveCost(actionDD, state, "p1", standardRulePackage.components)).toBe("");
    expect(costEvaluator.resolveEffectiveCost(actionBD, state, "p1", standardRulePackage.components)).toBe("B");
  });

  // =========================================================================
  // Test O, P, Q, R: Synthetic actions boundary checks
  // =========================================================================
  it("Test O: Synthetic Sorcery DD -> no D", () => {
    const state = {
      players: {
        p1: {
          field: [{ unitId: "m1", componentId: "character.magician", face: "up" }],
        },
      },
    };
    const action: ActionDefinition = {
      id: "syn.sorcery.dd",
      name: "Sorcery DD",
      type: "sorcery",
      request: { trigger: "direct", speed: "normal", timing: "quick" },
      cost: "DD",
    };
    expect(costEvaluator.resolveEffectiveCost(action, state, "p1", standardRulePackage.components)).toBe("");
  });

  it("Test P: Synthetic Sorcery BD -> B", () => {
    const state = {
      players: {
        p1: {
          field: [{ unitId: "m1", componentId: "character.magician", face: "up" }],
        },
      },
    };
    const action: ActionDefinition = {
      id: "syn.sorcery.bd",
      name: "Sorcery BD",
      type: "sorcery",
      request: { trigger: "direct", speed: "normal", timing: "quick" },
      cost: "BD",
    };
    expect(costEvaluator.resolveEffectiveCost(action, state, "p1", standardRulePackage.components)).toBe("B");
  });

  it.each(["main", "quick"])("Test Q: Synthetic Magic D (%s) -> D (Magic type NOT affected)", (timing) => {
    const state = {
      players: {
        p1: {
          field: [{ unitId: "m1", componentId: "character.magician", face: "up" }],
        },
      },
    };
    const action: ActionDefinition = {
      id: "syn.magic.d",
      name: "Magic D",
      type: "magic",
      request: { trigger: "direct", speed: "normal", timing },
      cost: "D",
    };
    expect(costEvaluator.resolveEffectiveCost(action, state, "p1", standardRulePackage.components)).toBe("D");
  });

  // 能力の文が見るのは、タイプだけ。タイミングは見ない (#711)
  it("Test Q2: Synthetic Main Sorcery D -> no D (only the type matters)", () => {
    const state = {
      players: {
        p1: {
          field: [{ unitId: "m1", componentId: "character.magician", face: "up" }],
        },
      },
    };
    const action: ActionDefinition = {
      id: "syn.sorcery.main_d",
      name: "Main Sorcery D",
      type: "sorcery",
      request: { trigger: "direct", speed: "normal", timing: "main" },
      cost: "D",
    };
    expect(costEvaluator.resolveEffectiveCost(action, state, "p1", standardRulePackage.components)).toBe("");
  });

  it("Test R: Synthetic Quick Summon D -> D (Summon type NOT affected)", () => {
    const state = {
      players: {
        p1: {
          field: [{ unitId: "m1", componentId: "character.magician", face: "up" }],
        },
      },
    };
    const action: ActionDefinition = {
      id: "syn.qs.d",
      name: "QS D",
      type: "summon",
      request: { trigger: "direct", speed: "normal", timing: "quick" },
      cost: "D",
    };
    expect(costEvaluator.resolveEffectiveCost(action, state, "p1", standardRulePackage.components)).toBe("D");
  });

  // =========================================================================
  // Test S: Forged CostPayment mismatch -> reject fail-closed
  // =========================================================================
  it("Test S: Forged CostPayment is rejected when it does not match effective cost", () => {
    // 1. Effective cost is "" (no cost), but forged payment attempts to discard a card
    const forgedDiscardWhenFree: CostPayment = {
      discardedCardIds: ["c1"],
      drivenBulwarkUnitIds: [],
      sacrificedUnitIds: [],
      lifeCount: 0,
    };
    expect(costResolver.matchesCost(forgedDiscardWhenFree, "")).toBe(false);

    // 2. Effective cost is "B", but forged payment has no drive
    const forgedEmptyWhenB: CostPayment = {
      discardedCardIds: [],
      drivenBulwarkUnitIds: [],
      sacrificedUnitIds: [],
      lifeCount: 0,
    };
    expect(costResolver.matchesCost(forgedEmptyWhenB, "B")).toBe(false);

    // 3. Valid payment matching B
    const validB: CostPayment = {
      discardedCardIds: [],
      drivenBulwarkUnitIds: ["b1"],
      sacrificedUnitIds: [],
      lifeCount: 0,
    };
    expect(costResolver.matchesCost(validB, "B")).toBe(true);
  });

  // =========================================================================
  // Test T: DecisionCatalog cost presents effective cost
  // =========================================================================
  it("Test T: DecisionCatalog.actions[ref].cost displays effective cost", () => {
    const heartKey = { id: "h-3", suit: "H", rank: "3", value: 3 };

    // Case 1: Magician on field -> Up cost in catalog is undefined (costなし)
    const stateWithMagician = {
      stateVersion: 1,
      turnPlayer: "p1",
      chancePlayer: "p1",
      stage: { requests: [] },
      players: {
        p1: {
          hand: [heartKey],
          field: [
            { unitId: "m1", componentId: "character.magician", kind: "魔術士", state: "charge", face: "up", cards: [] },
            { unitId: "s1", componentId: "character.soldier", kind: "一般兵", state: "charge", cards: [{ value: 3 }] },
          ],
          life: [{ id: "l1" }],
          grave: [],
        },
        p2: { hand: [], field: [], life: [], grave: [] },
      },
    };

    const res1 = LegalPatternGenerator.generateActionRequestDecision(stateWithMagician, "p1", standardRulePackage);
    const upActionSel1 = res1.request.catalog.actions.find((a) => a.actionId === "action.up");
    expect(upActionSel1).toBeDefined();
    expect(upActionSel1!.cost).toBeUndefined();

    // Case 2: No Magician on field -> Up cost in catalog is "D"
    const stateNoMagician = {
      stateVersion: 1,
      turnPlayer: "p1",
      chancePlayer: "p1",
      stage: { requests: [] },
      players: {
        p1: {
          hand: [heartKey, { id: "c2", suit: "S", rank: "2", value: 2 }],
          field: [
            { unitId: "s1", componentId: "character.soldier", kind: "一般兵", state: "charge", cards: [{ value: 3 }] },
          ],
          life: [{ id: "l1" }],
          grave: [],
        },
        p2: { hand: [], field: [], life: [], grave: [] },
      },
    };

    const res2 = LegalPatternGenerator.generateActionRequestDecision(stateNoMagician, "p1", standardRulePackage);
    const upActionSel2 = res2.request.catalog.actions.find((a) => a.actionId === "action.up");
    expect(upActionSel2).toBeDefined();
    expect(upActionSel2!.cost).toBe("D");
  });

  // =========================================================================
  // Test U: Light regression
  // =========================================================================
  it("Test U: Light Format environments remain 100% unaffected by Magician", () => {
    expect(lightRulePackage.actions.some((a) => a.id === "action.summonMagician")).toBe(false);
    expect(lightRulePackage.components.some((c) => c.id === "character.magician")).toBe(false);

    const validation = RegulationValidator.validateRegulation(catalog, "light-pack");
    expect(validation.ruleLegal).toBe(true);
    expect(validation.simulatorImplemented).toBe(true);
  });

  // =========================================================================
  // Test V: standard-pack has simulatorImplemented = true in Phase 3.0-H (standard-entry16 is false)
  // =========================================================================
  it("Test V: standard-pack has simulatorImplemented = true in Phase 3.0-H (standard-entry16 is false)", () => {
    const validation = RegulationValidator.validateRegulation(catalog, "standard-pack");
    expect(validation.ruleLegal).toBe(true);
    expect(validation.recommended).toBe(true);
    expect(validation.simulatorImplemented).toBe(true);

    const standardEntry16 = RegulationValidator.validateCombination(catalog, "standard", "entry16");
    expect(standardEntry16.simulatorImplemented).toBe(false);
  });

  // =========================================================================
  // Test W: FEATURE_SCHEMA_VERSION = 6 & DNA dimension 23738 & AI compatibility
  // =========================================================================
  it("Test W: AI feature schema version and DNA dimension remain unchanged and compatible", () => {
    expect(FEATURE_SCHEMA_VERSION).toBe(6);
    expect(DecisionFeatureEncoder.SCHEMA_VERSION).toBe(6);

    const heartKey = { id: "h-3", suit: "H", rank: "3", value: 3 };
    const state = {
      stateVersion: 1,
      turnPlayer: "p1",
      chancePlayer: "p1",
      stage: { requests: [] },
      players: {
        p1: {
          hand: [heartKey],
          field: [
            { unitId: "m1", componentId: "character.magician", kind: "魔術士", state: "charge", face: "up", cards: [] },
            { unitId: "s1", componentId: "character.soldier", kind: "一般兵", state: "charge", cards: [{ value: 3 }] },
          ],
          life: [{ id: "l1" }],
          grave: [],
        },
        p2: { hand: [], field: [], life: [], grave: [] },
      },
    };

    const res = LegalPatternGenerator.generateActionRequestDecision(state, "p1", standardRulePackage);

    // Feature encoding
    const encoded = DecisionFeatureEncoder.encode(res.request);
    expect(encoded.featureSchemaVersion).toBe(6);

    // AI Policies evaluation
    const firstLegal = new FirstLegalPolicy();
    const firstDecision = firstLegal.choose(res.request);
    expect(firstDecision.selectedPatternRef).toBeDefined();

    const seededRandom = new RandomPolicy(42);
    const randomDecision = seededRandom.choose(res.request);
    expect(randomDecision.selectedPatternRef).toBeDefined();

    const manualGeneric = new GenomePolicy(createManualGenericGenomeDNA());
    const manualDecision = manualGeneric.choose(res.request);
    expect(manualDecision.selectedPatternRef).toBeDefined();
  });

  // =========================================================================
  // Test X: Forged Payment: Joker simultaneously as Key + D -> reject
  // =========================================================================
  it("Test X: Forged Payment specifying Joker as both Key Card and D cost card is rejected", () => {
    const jokerCard = { id: "joker-1", suit: "J", rank: "Joker", value: 0 };
    const context: CommandContext = {
      state: {
        players: {
          p1: {
            hand: [jokerCard],
            field: [{ unitId: "b1", componentId: "character.bulwark", kind: "防壁", state: "charge" }],
            life: [{ id: "l1" }],
          },
        },
      },
      playerKey: "p1",
      keyCard: jokerCard,
    };

    const forgedPayment: CostPayment = {
      discardedCardIds: ["joker-1"], // same as keyCard!
      drivenBulwarkUnitIds: ["b1"],
      sacrificedUnitIds: [],
      lifeCount: 0,
    };

    expect(costResolver.matchesCost(forgedPayment, "BD", context)).toBe(false);
    expect(costResolver.canPaySelection(forgedPayment, context, "BD")).toBe(false);
  });

  // =========================================================================
  // Test Y: Forged Payment: duplicate discardedCardIds -> reject
  // =========================================================================
  it("Test Y: Forged Payment with duplicate discardedCardIds is rejected", () => {
    const forgedPayment: CostPayment = {
      discardedCardIds: ["card-1", "card-1"],
      drivenBulwarkUnitIds: [],
      sacrificedUnitIds: [],
      lifeCount: 0,
    };
    expect(costResolver.matchesCost(forgedPayment, "DD")).toBe(false);
  });

  // =========================================================================
  // Test Z: Forged Payment: duplicate Bulwark IDs -> reject
  // =========================================================================
  it("Test Z: Forged Payment with duplicate drivenBulwarkUnitIds is rejected", () => {
    const forgedPayment: CostPayment = {
      discardedCardIds: [],
      drivenBulwarkUnitIds: ["b1", "b1"],
      sacrificedUnitIds: [],
      lifeCount: 0,
    };
    expect(costResolver.matchesCost(forgedPayment, "BB")).toBe(false);
  });

  // =========================================================================
  // Test AA: Forged Payment: extra sacrificedUnitIds -> reject
  // =========================================================================
  it("Test AA: Forged Payment specifying unexpected sacrificedUnitIds is rejected", () => {
    const forgedPayment: CostPayment = {
      discardedCardIds: [],
      drivenBulwarkUnitIds: ["b1"],
      sacrificedUnitIds: ["unit-fake"],
      lifeCount: 0,
    };
    expect(costResolver.matchesCost(forgedPayment, "B")).toBe(false);
  });

  // =========================================================================
  // Test AB: Field-only ability: Field Magician -> D removed; Trump Magician -> D NOT removed
  // =========================================================================
  it("Test AB: Magician ability is strictly Field-only; Trump zone Magician does NOT remove D", () => {
    const upAction = standardRulePackage.actions.find((a) => a.id === "action.up")!;

    // Magician in Trump zone (not field)
    const stateTrumpMagician = {
      players: {
        p1: {
          trumps: [
            { unitId: "m-trump", componentId: "character.magician", face: "up" },
          ],
          field: [
            { unitId: "s1", componentId: "character.soldier", face: "up" },
          ],
        },
      },
    };

    const costTrump = costEvaluator.resolveEffectiveCost(
      upAction,
      stateTrumpMagician,
      "p1",
      standardRulePackage.components
    );
    expect(costTrump).toBe("D"); // D is NOT removed

    // Magician in Field zone
    const stateFieldMagician = {
      players: {
        p1: {
          field: [
            { unitId: "m-field", componentId: "character.magician", face: "up" },
            { unitId: "s1", componentId: "character.soldier", face: "up" },
          ],
        },
      },
    };

    const costField = costEvaluator.resolveEffectiveCost(
      upAction,
      stateFieldMagician,
      "p1",
      standardRulePackage.components
    );
    expect(costField).toBe(""); // D is removed
  });

  // =========================================================================
  // Test AC: Summon Integration: Magician Summon -> 正常解決 -> その後のSorcery D removed
  // =========================================================================
  it("Test AC: End-to-end integration: executing action.summonMagician directly activates D cost reduction for subsequent Sorcery", () => {
    const registry = new CommandRegistry();
    const jokerCard = { id: "joker-1", suit: "J", rank: "Joker", value: 0 };
    const discardCard = { id: "d-1", suit: "S", rank: "2", value: 2 };
    const heartKey = { id: "h-3", suit: "H", rank: "3", value: 3 };

    // Initial state: P1 has Joker, D card, and Heart key (for Up)
    const state = {
      stateVersion: 1,
      turnPlayer: "p1",
      chancePlayer: "p1",
      turnCount: 1,
      stage: { requests: [] },
      players: {
        p1: {
          hand: [jokerCard, discardCard, heartKey],
          field: [
            { unitId: "b1", componentId: "character.bulwark", kind: "防壁", state: "charge", cards: [] },
            { unitId: "s1", componentId: "character.soldier", kind: "一般兵", state: "charge", cards: [{ value: 3 }] },
          ],
          life: [{ id: "l1" }],
          grave: [],
        },
        p2: { hand: [], field: [], life: [], grave: [] },
      },
    };

    // 1. Initial Decision: Summon Magician pattern is available
    const decision1 = LegalPatternGenerator.generateActionRequestDecision(state, "p1", standardRulePackage);
    const summonPat = decision1.request.patterns.find(
      (p) =>
        p.kind === "ACTION" &&
        decision1.request.catalog.actions[p.actionSelectionRef!]?.actionId === "action.summonMagician"
    )!;
    expect(summonPat).toBeDefined();

    // 2. Execute Magician Summon
    PatternExecutor.executePattern(summonPat, decision1.request, state, standardRulePackage, registry);

    // Verify state after Magician Summon:
    // P1 Hand now contains ONLY heartKey (Joker is on field, d-1 is in grave)
    expect(state.players.p1.hand.map((c: any) => c.id)).toEqual(["h-3"]);
    expect(state.players.p1.field.some((u: any) => u.componentId === "character.magician")).toBe(true);

    // 3. Generate Next Decision:
    state.stateVersion = 2;
    const decision2 = LegalPatternGenerator.generateActionRequestDecision(state, "p1", standardRulePackage);

    // 4. Action Up should now be LEGAL even though hand has NO extra card for D!
    const upPatterns = decision2.request.patterns.filter(
      (p) =>
        p.kind === "ACTION" &&
        decision2.request.catalog.actions[p.actionSelectionRef!]?.actionId === "action.up"
    );
    expect(upPatterns.length).toBeGreaterThan(0);

    const costPayment = decision2.request.catalog.costPayments[upPatterns[0].costPaymentRef!];
    expect(costPayment.discardedCardIds).toEqual([]);
    expect(costPayment.summary).toBe("コストなし");
  });

  // =========================================================================
  // Test AD: Base Cost immutable
  // =========================================================================
  it("Test AD: ActionDefinition.cost is completely immutable after effective cost evaluation", () => {
    const upAction = standardRulePackage.actions.find((a) => a.id === "action.up")!;
    expect(upAction.cost).toBe("D");

    const state = {
      players: {
        p1: {
          field: [{ unitId: "m1", componentId: "character.magician", face: "up" }],
        },
      },
    };

    const effective = costEvaluator.resolveEffectiveCost(upAction, state, "p1", standardRulePackage.components);
    expect(effective).toBe("");
    // ActionDefinition itself must remain untouched!
    expect(upAction.cost).toBe("D");
  });

  // =========================================================================
  // Test AE: Relative cost ordering preserved
  // =========================================================================
  it("Test AE: Cost symbol relative order is preserved when D is removed", () => {
    const state = {
      players: {
        p1: {
          field: [{ unitId: "m1", componentId: "character.magician", face: "up" }],
        },
      },
    };

    const actionDBL: ActionDefinition = {
      id: "syn.dbl",
      name: "DBL",
      type: "sorcery",
      request: { trigger: "direct", speed: "normal", timing: "quick" },
      cost: "DBL",
    };
    expect(costEvaluator.resolveEffectiveCost(actionDBL, state, "p1", standardRulePackage.components)).toBe("BL");

    const actionBDD: ActionDefinition = {
      id: "syn.bdd",
      name: "BDD",
      type: "sorcery",
      request: { trigger: "direct", speed: "normal", timing: "quick" },
      cost: "BDD",
    };
    expect(costEvaluator.resolveEffectiveCost(actionBDD, state, "p1", standardRulePackage.components)).toBe("B");

    const actionDLD: ActionDefinition = {
      id: "syn.dld",
      name: "DLD",
      type: "sorcery",
      request: { trigger: "direct", speed: "normal", timing: "quick" },
      cost: "DLD",
    };
    expect(costEvaluator.resolveEffectiveCost(actionDLD, state, "p1", standardRulePackage.components)).toBe("L");
  });

  // =========================================================================
  // Natural standard53 Fixed Seed Integration Test
  // =========================================================================
  it("Natural standard53 Fixture: fixed seed yields Joker in hand, Magician Summon is legal without post-start mutation", () => {
    let targetSeed = -1;
    for (let s = 1; s <= 100; s++) {
      const outcome = OfficialRegulationMatchSetup.setupMatch(standardPackReg, packFrame, standardRulePackage, s);
      if (outcome.type === "READY") {
        const p1Hand = outcome.state.players.p1.hand || [];
        if (p1Hand.some((c: any) => c.rank === "Joker")) {
          targetSeed = s;
          break;
        }
      }
    }
    expect(targetSeed).toBeGreaterThan(0);

    const outcome = OfficialRegulationMatchSetup.setupMatch(standardPackReg, packFrame, standardRulePackage, targetSeed);
    expect(outcome.type).toBe("READY");
    if (outcome.type === "READY") {
      const p1Hand = outcome.state.players.p1.hand || [];
      const jokerCard = p1Hand.find((c: any) => c.rank === "Joker");
      expect(jokerCard).toBeDefined();

      const chargedBulwark = outcome.state.players.p1.field?.find(
        (u: any) => (u.componentId === "character.bulwark" || u.kind === "防壁") && u.state === "charge"
      );
      expect(chargedBulwark).toBeDefined();

      outcome.state.chancePlayer = "p1";
      outcome.state.turnPlayer = "p1";
      outcome.state.stage = { requests: [] };

      const decision = LegalPatternGenerator.generateActionRequestDecision(outcome.state, "p1", standardRulePackage);
      const summonPat = decision.request.patterns.find(
        (p) =>
          p.kind === "ACTION" &&
          decision.request.catalog.actions[p.actionSelectionRef!]?.actionId === "action.summonMagician"
      );
      expect(summonPat).toBeDefined();
    }
  });

  // =========================================================================
  // Phase 3.0-B-R1: Fail-Closed Invalid Effective Cost Tests (Test AF - AO)
  // =========================================================================
  it("Test AF: ActionCostEvaluator throws InvalidActionCostError on invalid cost 'X'", () => {
    const invalidAction: ActionDefinition = {
      id: "syn.invalid_x",
      name: "Invalid X",
      type: "magic",
      request: { trigger: "direct", speed: "normal", timing: "quick" },
      cost: "X",
    };
    expect(() => {
      costEvaluator.resolveEffectiveCost(invalidAction, {}, "p1", standardRulePackage.components);
    }).toThrow(InvalidActionCostError);
  });

  it("Test AG: ActionCostEvaluator throws InvalidActionCostError on invalid cost 'BDX'", () => {
    const invalidAction: ActionDefinition = {
      id: "syn.invalid_bdx",
      name: "Invalid BDX",
      type: "magic",
      request: { trigger: "direct", speed: "normal", timing: "quick" },
      cost: "BDX",
    };
    expect(() => {
      costEvaluator.resolveEffectiveCost(invalidAction, {}, "p1", standardRulePackage.components);
    }).toThrow(InvalidActionCostError);
  });

  it("Test AH: LegalPatternGenerator skips invalid cost 'X' Action while generating patterns for valid actions", () => {
    const state = {
      chancePlayer: "p1",
      turnPlayer: "p1",
      players: {
        p1: {
          hand: [
            { id: "h1", suit: "S", rank: "A", value: 1 },
            { id: "h2", suit: "H", rank: "7", value: 7 },
          ],
          field: [{ unitId: "u1", componentId: "character.soldier", face: "up", state: "charge", size: 5 }],
          grave: [],
          life: [],
        },
        p2: {
          field: [{ unitId: "u2", componentId: "character.soldier", face: "up", state: "charge", size: 5 }],
        },
      },
      stage: { requests: [] },
    };

    const invalidAction: ActionDefinition = {
      id: "action.invalid_x",
      name: "Invalid X Action",
      type: "magic",
      request: { trigger: "direct", speed: "normal", timing: "main" },
      cost: "X",
    };

    const mixedRulePackage: RulePackage = {
      ...standardRulePackage,
      actions: [...standardRulePackage.actions, invalidAction],
    };

    const decision = LegalPatternGenerator.generateActionRequestDecision(state, "p1", mixedRulePackage);
    // invalidAction のパターンは生成されないこと
    const invalidPattern = decision.request.patterns.find((p) => {
      if (p.kind !== "ACTION" || p.actionSelectionRef === undefined) return false;
      const act = decision.request.catalog.actions[p.actionSelectionRef];
      return act?.actionId === "action.invalid_x";
    });
    expect(invalidPattern).toBeUndefined();

    // 正常な通常アクション（アタック等）は生成されていること
    const normalPattern = decision.request.patterns.find((p) => {
      if (p.kind !== "ACTION" || p.actionSelectionRef === undefined) return false;
      const act = decision.request.catalog.actions[p.actionSelectionRef];
      return act?.actionId === "action.attack";
    });
    expect(normalPattern).toBeDefined();
  });

  it("Test AI: ActionRequestValidator rejects Action with invalid cost 'X'", () => {
    const invalidAction: ActionDefinition = {
      id: "action.invalid_x",
      name: "Invalid X",
      type: "magic",
      request: { trigger: "direct", speed: "normal", timing: "main" },
      cost: "X",
    };
    const context: CommandContext = {
      state: {
        players: {
          p1: { hand: [{ id: "c1", suit: "S", rank: "2", value: 2 }] },
        },
      },
      playerKey: "p1",
      actions: [invalidAction],
      components: standardRulePackage.components,
    };
    expect(() => {
      validator.validateActionRequest(invalidAction, context);
    }).toThrow(ValidationError);
  });

  it("Test AJ: CommandRegistry.createRequest rejects Action with invalid cost 'X'", () => {
    const registry = new CommandRegistry();
    const invalidAction: ActionDefinition = {
      id: "action.invalid_x",
      name: "Invalid X",
      type: "magic",
      request: { trigger: "direct", speed: "normal", timing: "main" },
      cost: "X",
    };
    const context: CommandContext = {
      state: {
        players: {
          p1: { hand: [{ id: "c1", suit: "S", rank: "2", value: 2 }] },
        },
      },
      playerKey: "p1",
      actions: [invalidAction],
      components: standardRulePackage.components,
    };
    expect(() => {
      registry.createRequest(invalidAction, context);
    }).toThrow();
  });

  it("Test AK-R2: PatternExecutor rejects pattern execution of Action with invalid cost 'X' after validateResponse passes", () => {
    const invalidAction: ActionDefinition = {
      id: "action.invalid_x",
      name: "Invalid X",
      type: "magic",
      request: { trigger: "direct", speed: "normal", timing: "main" },
      cost: "X",
    };
    const rulePkg: RulePackage = {
      ...standardRulePackage,
      actions: [invalidAction],
    };
    const state = {
      stateVersion: 1,
      chancePlayer: "p1",
      turnPlayer: "p1",
      players: {
        p1: { hand: [{ id: "c1", suit: "S", rank: "2", value: 2 }] },
      },
      stage: { requests: [] },
    };
    const decisionRequest: any = {
      decisionId: "dec-invalid-cost",
      stateVersion: 1,
      decisionType: "ACTION_REQUEST",
      playerId: "p1",
      catalog: {
        actions: [{ actionId: "action.invalid_x", actionName: "Invalid X", cost: "X" }],
        cardSelections: [],
        unitSelections: [],
        costPayments: [
          {
            discardedCardIds: [],
            drivenBulwarkUnitIds: [],
            sacrificedUnitIds: [],
            lifeCount: 0,
            summary: "コストなし",
          },
        ],
        targetSelections: [],
        effectSelections: [],
        orderSelections: [],
      },
      patterns: [
        {
          patternId: "pat-inv-1",
          kind: "ACTION",
          actionSelectionRef: 0,
          costPaymentRef: 0,
        },
      ],
    };
    const response: any = {
      decisionId: "dec-invalid-cost",
      stateVersion: 1,
      selectedPatternRef: 0,
    };
    const registry = new CommandRegistry();

    // 1. validateResponse 自体は正常に通過することを確認（形式エラーで落ちていないことの実証）
    expect(() => {
      PatternExecutor.validateResponse(decisionRequest, response, state.stateVersion);
    }).not.toThrow();

    // 2. 実行時に invalid cost そのものにより reject されることを確認
    expect(() => {
      PatternExecutor.executeResponse(decisionRequest, response, state, rulePkg, registry);
    }).toThrow(ValidationError);

    expect(() => {
      PatternExecutor.executeResponse(decisionRequest, response, state, rulePkg, registry);
    }).toThrow(/コスト定義.*不正/);
  });

  it("Test AL: Valid No Cost: cost undefined / empty string is treated as legitimate no-cost", () => {
    const actionUndef: ActionDefinition = {
      id: "syn.undef",
      name: "No Cost Undef",
      type: "magic",
      request: { trigger: "direct", speed: "normal", timing: "main" },
    };
    const actionEmpty: ActionDefinition = {
      id: "syn.empty",
      name: "No Cost Empty",
      type: "magic",
      request: { trigger: "direct", speed: "normal", timing: "main" },
      cost: "",
    };
    const actionSpaces: ActionDefinition = {
      id: "syn.spaces",
      name: "No Cost Spaces",
      type: "magic",
      request: { trigger: "direct", speed: "normal", timing: "main" },
      cost: "   ",
    };

    expect(costEvaluator.resolveEffectiveCost(actionUndef, {}, "p1", standardRulePackage.components)).toBe("");
    expect(costEvaluator.resolveEffectiveCost(actionEmpty, {}, "p1", standardRulePackage.components)).toBe("");
    expect(costEvaluator.resolveEffectiveCost(actionSpaces, {}, "p1", standardRulePackage.components)).toBe("");
  });

  it("Test AM: Magician regression: Sorcery D becomes cost-free with Magician", () => {
    const state = {
      players: {
        p1: {
          field: [{ unitId: "m1", componentId: "character.magician", face: "up" }],
        },
      },
    };
    const upAction = standardRulePackage.actions.find((a) => a.id === "action.up")!;
    expect(upAction.cost).toBe("D");
    const effCost = costEvaluator.resolveEffectiveCost(upAction, state, "p1", standardRulePackage.components);
    expect(effCost).toBe("");
  });

  it("Test AN: Magician regression: Sorcery BD becomes 'B' with Magician", () => {
    const state = {
      players: {
        p1: {
          field: [{ unitId: "m1", componentId: "character.magician", face: "up" }],
        },
      },
    };
    const sorceryBD: ActionDefinition = {
      id: "syn.sorcery_bd",
      name: "Sorcery BD",
      type: "sorcery",
      request: { trigger: "direct", speed: "normal", timing: "quick" },
      cost: "BD",
    };
    const effCost = costEvaluator.resolveEffectiveCost(sorceryBD, state, "p1", standardRulePackage.components);
    expect(effCost).toBe("B");
  });

  it("Test AO: ActionDefinition.cost remains strictly immutable after both valid and invalid cost evaluations", () => {
    const validAction: ActionDefinition = {
      id: "syn.valid_dbl",
      name: "DBL",
      type: "sorcery",
      request: { trigger: "direct", speed: "normal", timing: "quick" },
      cost: "DBL",
    };
    const invalidAction: ActionDefinition = {
      id: "syn.invalid_x",
      name: "Invalid X",
      type: "magic",
      request: { trigger: "direct", speed: "normal", timing: "quick" },
      cost: "X",
    };

    const state = {
      players: {
        p1: {
          field: [{ unitId: "m1", componentId: "character.magician", face: "up" }],
        },
      },
    };

    expect(costEvaluator.resolveEffectiveCost(validAction, state, "p1", standardRulePackage.components)).toBe("BL");
    expect(validAction.cost).toBe("DBL");

    expect(() => {
      costEvaluator.resolveEffectiveCost(invalidAction, state, "p1", standardRulePackage.components);
    }).toThrow(InvalidActionCostError);
    expect(invalidAction.cost).toBe("X");
  });

  it("Test AP: LegalPatternGenerator skips Action that throws InvalidActionCostError without error", () => {
    const state = {
      chancePlayer: "p1",
      turnPlayer: "p1",
      players: {
        p1: {
          hand: [{ id: "h1", suit: "S", rank: "A", value: 1 }],
          field: [{ unitId: "u1", componentId: "character.soldier", face: "up", state: "charge", size: 5 }],
          grave: [],
          life: [],
        },
        p2: {
          field: [{ unitId: "u2", componentId: "character.soldier", face: "up", state: "charge", size: 5 }],
        },
      },
      stage: { requests: [] },
    };

    const invalidAction: ActionDefinition = {
      id: "action.invalid_x",
      name: "Invalid X Action",
      type: "magic",
      request: { trigger: "direct", speed: "normal", timing: "main" },
      cost: "X",
    };

    const mixedPkg: RulePackage = {
      ...standardRulePackage,
      actions: [...standardRulePackage.actions, invalidAction],
    };

    // InvalidActionCostError はスキップされ、Decision 全体は例外なく完了する
    expect(() => {
      const decision = LegalPatternGenerator.generateActionRequestDecision(state, "p1", mixedPkg);
      const invalidPat = decision.request.patterns.find(
        (p) =>
          p.kind === "ACTION" &&
          p.actionSelectionRef !== undefined &&
          decision.request.catalog.actions[p.actionSelectionRef]?.actionId === "action.invalid_x"
      );
      expect(invalidPat).toBeUndefined();
    }).not.toThrow();
  });

  it("Test AQ: LegalPatternGenerator rethrows unexpected Error and does not swallow it", () => {
    const state = {
      chancePlayer: "p1",
      turnPlayer: "p1",
      players: {
        p1: {
          hand: [{ id: "h1", suit: "S", rank: "A", value: 1 }],
          field: [{ unitId: "u1", componentId: "character.soldier", face: "up", state: "charge", size: 5 }],
          grave: [],
          life: [],
        },
      },
      stage: { requests: [] },
    };

    const originalCostEvaluator = (LegalPatternGenerator as any).costEvaluator;
    try {
      (LegalPatternGenerator as any).costEvaluator = {
        resolveEffectiveCost: () => {
          throw new Error("unexpected internal programming failure");
        },
      };

      expect(() => {
        LegalPatternGenerator.generateActionRequestDecision(state, "p1", standardRulePackage);
      }).toThrow("unexpected internal programming failure");
    } finally {
      (LegalPatternGenerator as any).costEvaluator = originalCostEvaluator;
    }
  });

  it("Test AR: LegalPatternGenerator generates patterns for valid actions normally", () => {
    const state = {
      chancePlayer: "p1",
      turnPlayer: "p1",
      players: {
        p1: {
          hand: [{ id: "h1", suit: "S", rank: "A", value: 1 }],
          field: [{ unitId: "u1", componentId: "character.soldier", face: "up", state: "charge", size: 5 }],
          grave: [],
          life: [],
        },
        p2: {
          field: [{ unitId: "u2", componentId: "character.soldier", face: "up", state: "charge", size: 5 }],
        },
      },
      stage: { requests: [] },
    };

    const decision = LegalPatternGenerator.generateActionRequestDecision(state, "p1", standardRulePackage);
    expect(decision.request.patterns.length).toBeGreaterThan(0);
    const attackPat = decision.request.patterns.find(
      (p) =>
        p.kind === "ACTION" &&
        p.actionSelectionRef !== undefined &&
        decision.request.catalog.actions[p.actionSelectionRef]?.actionId === "action.attack"
    );
    expect(attackPat).toBeDefined();
  });

  it("Test AS: Magician regression: Sorcery D becomes no-cost with Magician", () => {
    const state = {
      players: {
        p1: {
          field: [{ unitId: "m1", componentId: "character.magician", face: "up" }],
        },
      },
    };
    const upAction = standardRulePackage.actions.find((a) => a.id === "action.up")!;
    const effCost = costEvaluator.resolveEffectiveCost(upAction, state, "p1", standardRulePackage.components);
    expect(effCost).toBe("");
  });

  it("Test AT: Valid No Cost: undefined / empty cost evaluates to empty string without error", () => {
    const undefAction: ActionDefinition = {
      id: "syn.no_cost_undef",
      name: "No Cost Undef",
      type: "magic",
      request: { trigger: "direct", speed: "normal", timing: "main" },
    };
    const emptyAction: ActionDefinition = {
      id: "syn.no_cost_empty",
      name: "No Cost Empty",
      type: "magic",
      request: { trigger: "direct", speed: "normal", timing: "main" },
      cost: "",
    };

    expect(costEvaluator.resolveEffectiveCost(undefAction, {}, "p1", standardRulePackage.components)).toBe("");
    expect(costEvaluator.resolveEffectiveCost(emptyAction, {}, "p1", standardRulePackage.components)).toBe("");
  });
});
