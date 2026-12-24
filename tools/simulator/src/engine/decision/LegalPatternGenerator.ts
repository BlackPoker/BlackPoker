import { DecisionRequest, BlockAssignmentStreamProvider } from "../../domain/decision/DecisionRequest.js";
import { DecisionCatalog, ActionSelection, CardSelection, UnitSelection, CostPayment, TargetSelection, EffectSelection, UnitAssignment, OrderSelection } from "../../domain/decision/DecisionCatalog";
import { LegalPattern } from "../../domain/decision/LegalPattern";
import { PlayerKey, DecisionSource, RULE_SYSTEM_CHANCE, CardSearch, LifePosition, UnitChoice } from "../../domain/decision/DecisionSource";
import { RulePackage, ActionDefinition, ComponentDefinition, ActionRequest } from "../../domain/rules/RulePackage";
import { ObservationFactory } from "./ObservationFactory";
import { hideUnitIds } from "./hiddenNames";
import { CostPaymentEnumerator } from "./CostPaymentEnumerator";
import { TargetSelectionEnumerator } from "./TargetSelectionEnumerator";
import { ActionRequestValidator, ValidationError } from "../rules/ActionRequestValidator";
import { ActionActivationConditionEvaluator } from "../rules/ActionActivationConditionEvaluator";
import { ActionCostEvaluator, InvalidActionCostError } from "../rules/ActionCostEvaluator";
import { CommandContext } from "../rules/CommandRegistry";
import { getPlayerActions } from "../rules/playerActions";
import { findPlacedUnit } from "../rules/unitLookup";
import { listKeyUnits, nameKeyUnit } from "../rules/keyUnitUtils";
import { listRequiredFirst } from "../rules/requiredActions";
import { getUnitDisplayName, isSoldierType } from "../rules/characterUtils";
import { formatSuitSymbol, matchesSuit, matchesRank, rankToValue, formatCardCodeShort, formatCardDisplay, normalizeSuit } from "../rules/cardUtils";
import { validateOptionSelectionDefinition } from "../rules/OptionSelectionValidator";
import { resolveKeyCardSourceZone, getKeyCardsFromSource } from "../rules/keyCardUtils";
import { matchesKeyGroupConstraints } from "../rules/keyCardGroupUtils";


/** 効果の途中の選択の依頼を作るときの、共通の指定。components は、観測に切札の名前などを入れるために渡す */
interface EffectDecisionOptions {
  stateVersion?: number;
  matchId?: string;
  decisionId?: string;
  selectionId?: string;
  components?: readonly ComponentDefinition[];
  /** カードを選ばなくてもよい（初めの選択肢に「選ばない」を足す） */
  optional?: boolean;
  unitChoice?: UnitChoice;
  lifePosition?: LifePosition;
  search?: CardSearch;
  /** 必ず選ぶユニット。選ばない組み合わせは作らない */
  requiredUnitIds?: readonly string[];
}

export interface DecisionGenerationMetrics {
  actionCount: number;
  keyCardCount: number;
  costCount: number;
  targetCount: number;
  finalPatternCount: number;
  elapsedMs: number;
}

/**
 * 全合法完成パターンの生成と DecisionRequest の構築を行うエンジン。
 */
export class LegalPatternGenerator {
  private static validator = new ActionRequestValidator();
  private static costEvaluator = new ActionCostEvaluator();

  /**
   * 現在の盤面から、指定プレイヤー向けの合法な完成パターン全件を含む DecisionRequest を生成します。
   */
  static generateActionRequestDecision(
    state: any,
    playerId: PlayerKey,
    rulePackage: RulePackage,
    options?: { stateVersion?: number; matchId?: string; decisionId?: string; includePass?: boolean }
  ): { request: DecisionRequest; metrics: DecisionGenerationMetrics } {
    const startTime = typeof performance !== "undefined" ? performance.now() : Date.now();

    const stateVersion = options?.stateVersion ?? (state.stateVersion || 1);
    const matchId = options?.matchId ?? (state.matchId || "match-1");
    const decisionId = options?.decisionId ?? `dec-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    const observation = ObservationFactory.createObservation(state, playerId, { components: rulePackage.components });

    // 1. タイミングとチャンスに基づく候補アクションの抽出
    const player = state.players?.[playerId];
    const candidateActions = this.filterCandidateActions(
      getPlayerActions(playerId, { state, actions: rulePackage.actions, components: rulePackage.components }),
      state,
      playerId,
      rulePackage.components
    );

    let totalKeyCards = 0;
    let totalCosts = 0;
    let totalTargets = 0;

    const rawPatterns: Array<{
      action: ActionDefinition;
      keyCards: any[];
      keyUnit?: any;
      costPayment: CostPayment;
      targetSelection: TargetSelection;
    }> = [];

    for (const action of candidateActions) {
      // 2. キーカード候補の列挙 (SSOT: key source zone)
      const sourceZone = resolveKeyCardSourceZone(action);
      const sourceCards = getKeyCardsFromSource(player, sourceZone);
      const keyCardCombinations = this.enumerateKeyCardCombinations(action, sourceCards);
      totalKeyCards += keyCardCombinations.length;

      // Effective Cost の導出 (SSOT)
      let effectiveCost: string;
      try {
        effectiveCost = this.costEvaluator.resolveEffectiveCost(
          action,
          state,
          playerId,
          rulePackage.components
        );
      } catch (err) {
        if (err instanceof InvalidActionCostError) {
          // 不正なコスト定義を持つ Action は合法パターン生成からスキップ (fail-closed)
          continue;
        }
        throw err;
      }

      const keyUnits = listKeyUnits(action, state, playerId, rulePackage.components);

      for (const keyCards of keyCardCombinations) {
        const keyCardSet = new Set<string>(keyCards.map((c) => c.id));

        // 3. コスト支払い候補の列挙（キーカードは除外）。キーユニットを選ぶアクションは、キーユニットごとに並べる
        const costPayments = (action.keyUnit ? keyUnits : [undefined]).flatMap((keyUnit) =>
          CostPaymentEnumerator.enumeratePayments(effectiveCost, player, keyCardSet, rulePackage.components, keyUnit)
            .map((costPayment) => ({ keyUnit, costPayment }))
        );
        totalCosts += costPayments.length;

        // 4. 対象候補の列挙
        const targetSelections = TargetSelectionEnumerator.enumerateTargets(
          action,
          state,
          playerId,
          rulePackage.components,
          { actions: rulePackage.actions }
        );
        totalTargets += targetSelections.length;

        // 5. 直積の生成とバリデーション
        for (const { keyUnit, costPayment } of costPayments) {
          for (const targetSel of targetSelections) {
            // 対象コンポーネント/プレイヤー/リクエストの解決
            let targetComponent: any = undefined;
            let targetPlayerKey: string | undefined = targetSel.targetPlayerKey;
            let targetRequest: any = undefined;

            if (targetSel.targetType === "unit" && targetSel.targetUnitId) {
              targetComponent = findPlacedUnit(state, targetSel.targetUnitId)?.unit;
            } else if (targetSel.targetType === "request" && targetSel.targetRequestId) {
              targetRequest = state.stage?.requests?.find(
                (r: any) => r.id === targetSel.targetRequestId
              );
            }

            const validateContext: CommandContext = {
              state,
              playerKey: playerId,
              keyCards,
              keyCard: keyCards.length === 1 ? keyCards[0] : undefined,
              keyUnit,
              targetComponent,
              targetPlayerKey,
              targetRequest,
              actions: rulePackage.actions,
              components: rulePackage.components,
            };

            try {
              this.validator.validateActionRequest(action, validateContext);
              rawPatterns.push({
                action,
                keyCards,
                keyUnit,
                costPayment,
                targetSelection: targetSel,
              });
            } catch (e) {
              // バリデーション不合格の組み合わせだけを除外する。ルールの書き間違いなどのエラーは、隠さずに止める
              if (!(e instanceof ValidationError)) throw e;
            }
          }
        }
      }
    }

    // 6. 共有カタログの作成（重複排除）
    const actionCatalog: ActionSelection[] = [];
    const cardSelectionCatalog: CardSelection[] = [];
    const unitSelectionCatalog: UnitSelection[] = [];
    const costPaymentCatalog: CostPayment[] = [];
    const targetSelectionCatalog: TargetSelection[] = [];

    const actionMap = new Map<string, number>();
    const cardMap = new Map<string, number>();
    const unitMap = new Map<string, number>();
    const costMap = new Map<string, number>();
    const targetMap = new Map<string, number>();

    const getActionRef = (act: ActionDefinition): number => {
      if (actionMap.has(act.id)) return actionMap.get(act.id)!;
      const ref = actionCatalog.length;
      const effectiveCost = LegalPatternGenerator.costEvaluator.resolveEffectiveCost(
        act,
        state,
        playerId,
        rulePackage.components
      );
      actionCatalog.push({
        actionId: act.id,
        actionName: act.name,
        timing: act.request?.timing,
        speed: act.request?.speed,
        cost: effectiveCost || undefined,
      });
      actionMap.set(act.id, ref);
      return ref;
    };

    const getCardSelectionRef = (cards: any[]): number => {
      const ids = cards.map((c) => c.id).sort();
      const key = ids.join(",");
      if (cardMap.has(key)) return cardMap.get(key)!;
      const ref = cardSelectionCatalog.length;
      cardSelectionCatalog.push({
        cardIds: cards.map((c) => c.id),
        displayCodes: cards.map((c) => `${formatSuitSymbol(c.suit)}${c.rank}`),
      });
      cardMap.set(key, ref);
      return ref;
    };

    const getKeyUnitSelectionRef = (unit: any): number => {
      if (unitMap.has(unit.unitId)) return unitMap.get(unit.unitId)!;
      const ref = unitSelectionCatalog.length;
      unitSelectionCatalog.push({ unitIds: [unit.unitId], displayNames: [nameKeyUnit(unit, player.field)] });
      unitMap.set(unit.unitId, ref);
      return ref;
    };

    const getCostPaymentRef = (cost: CostPayment): number => {
      const key = `${cost.discardedCardIds.join(",")}|${cost.drivenBulwarkUnitIds.join(",")}|${cost.sacrificedUnitIds?.join(",") || ""}|${cost.lifeCount}|${cost.drivenKeyUnitId ?? ""}`;
      if (costMap.has(key)) return costMap.get(key)!;
      const ref = costPaymentCatalog.length;
      costPaymentCatalog.push(cost);
      costMap.set(key, ref);
      return ref;
    };

    const getTargetSelectionRef = (target: TargetSelection): number => {
      const key = `${target.targetDefinitionId || ""}:${target.targetType}:${target.targetPlayerKey || ""}:${target.targetUnitId || ""}:${target.targetRequestId || ""}`;
      if (targetMap.has(key)) return targetMap.get(key)!;
      const ref = targetSelectionCatalog.length;
      targetSelectionCatalog.push(target);
      targetMap.set(key, ref);
      return ref;
    };

    // 7. パターン一覧の構築と安定ソート
    const patterns: LegalPattern[] = rawPatterns.map((rp, index) => {
      const actionRef = getActionRef(rp.action);
      const keyCardRef = rp.keyCards.length > 0 ? getCardSelectionRef(rp.keyCards) : undefined;
      const costRef = getCostPaymentRef(rp.costPayment);
      const targetRef = getTargetSelectionRef(rp.targetSelection);

      const keyStr = rp.keyCards.map((c) => c.id).join(",");
      const costStr = `${rp.costPayment.discardedCardIds.join(",")}-${rp.costPayment.drivenBulwarkUnitIds.join(",")}-${rp.costPayment.sacrificedUnitIds?.join(",") || ""}-${rp.costPayment.lifeCount}`;
      // リクエストとユニットの対象には持ち主（targetPlayerKey）も入っているので、先にそれぞれの ID を見る。
      // 持ち主を先に見ると、同じ人の2つのリクエストのどちらを対象にしても、同じ名前になってしまう
      const targetStr = rp.targetSelection.targetUnitId || rp.targetSelection.targetRequestId || rp.targetSelection.targetPlayerKey || "none";
      const patternId = `pat-${rp.action.id}-${[keyStr, rp.keyUnit?.unitId].filter(Boolean).join("-") || "nokey"}-${costStr}-${targetStr}`;

      return {
        patternId,
        kind: "ACTION" as const,
        actionSelectionRef: actionRef,
        keyCardSelectionRef: keyCardRef,
        ...(rp.keyUnit && { keyUnitSelectionRef: getKeyUnitSelectionRef(rp.keyUnit) }),
        costPaymentRef: costRef,
        targetSelectionRef: targetRef,
      };
    });

    // 選択肢の並び：アクション ID の文字コード順。同じアクションの中は、上で作った順（キーカード → コスト → 対象。
    // どれも、選ぶ人から見える手札・場・ステージの並び）のまま。
    // 札やユニットの ID と、画面の文では並べない（見えない札の大小が、並びから読めてしまうため。#718）
    const actionIdOf = (p: LegalPattern) => actionCatalog[p.actionSelectionRef!]?.actionId || "";
    patterns.sort((a, b) => {
      const [idA, idB] = [actionIdOf(a), actionIdOf(b)];
      return idA === idB ? 0 : idA < idB ? -1 : 1;
    });

    // PASS パターンの付与（第9.2版コアフロー[3]: ステージが空でない場合のみパス可能）
    const stageRequests = state.stage?.requests || [];
    const canPass = stageRequests.length > 0 && playerId !== RULE_SYSTEM_CHANCE;
    if (options?.includePass !== false && canPass) {
      patterns.push({
        patternId: "pat-pass",
        kind: "PASS",
      });
    }

    const catalog: DecisionCatalog = {
      actions: Object.freeze(actionCatalog),
      cardSelections: Object.freeze(cardSelectionCatalog),
      unitSelections: Object.freeze(unitSelectionCatalog),
      costPayments: Object.freeze(costPaymentCatalog),
      targetSelections: Object.freeze(targetSelectionCatalog),
      effectSelections: Object.freeze([]),
      orderSelections: Object.freeze([]),
    };

    // 選べる一覧にアタックがある間、巨人のためにエンドが出ないことを、画面で説明するための印
    const requiredFirst = listRequiredFirst({ state, playerKey: playerId, actions: rulePackage.actions, components: rulePackage.components })
      .filter(({ actionId }) => actionMap.has(actionId));
    const source: DecisionSource = {
      type: "ACTION_REQUEST",
      playerId,
      ...(requiredFirst.length > 0 && { requiredFirst }),
    };

    const endTime = typeof performance !== "undefined" ? performance.now() : Date.now();
    const elapsedMs = endTime - startTime;

    const request = this.hideUnseenUnits({
      protocolVersion: "1.0.0",
      matchId,
      decisionId,
      stateVersion,
      playerId,
      source,
      observation,
      catalog,
      patterns: Object.freeze(patterns),
    }, state);

    const metrics: DecisionGenerationMetrics = {
      actionCount: candidateActions.length,
      keyCardCount: totalKeyCards,
      costCount: totalCosts,
      targetCount: totalTargets,
      finalPatternCount: patterns.length,
      elapsedMs,
    };

    return { request, metrics };
  }

  /**
   * 候補の一覧と手の名前から、選ぶ人に見えないユニットの ID を消す。
   * 並べ替えの後に行うので、選択肢の番号は変わらない。元の ID に戻すのは PatternExecutor と CommandRegistry.resumeRequest。
   */
  private static hideUnseenUnits(request: DecisionRequest, state: any): DecisionRequest {
    const { catalog, patterns } = request;
    return { ...request, ...hideUnitIds({ catalog, patterns }, state, request.playerId) };
  }

  /**
   * 現在のタイミングとチャンスから候補となり得るアクションを抽出
   */
  private static filterCandidateActions(
    actions: readonly ActionDefinition[],
    state: any,
    playerId: PlayerKey,
    components: RulePackage["components"]
  ): ActionDefinition[] {
    if (!playerId || playerId === RULE_SYSTEM_CHANCE || state.chancePlayer === RULE_SYSTEM_CHANCE) {
      return [];
    }
    const isTurnPlayer = state.turnPlayer === playerId;
    const isChancePlayer = state.chancePlayer === playerId;
    const stageRequests = state.stage?.requests || [];
    const isStageEmpty = stageRequests.length === 0;

    return actions.filter((action) => {
      // triggered アクションは直接リクエストできないため除外
      if (action.type === "triggered" || action.request?.trigger === "triggered") {
        return false;
      }

      // 使用回数制限 (usageLimit) の判定
      if (action.request?.usageLimit) {
        const { scope = "turn", max = 1 } = action.request.usageLimit;
        if (scope === "turn" && state.turnUsage) {
          const usedCount = state.turnUsage?.[playerId]?.[action.id] || 0;
          if (usedCount >= max) {
            return false;
          }
        }
      }

      // 起動条件 (activationCondition) の判定
      if (action.activationCondition) {
        const condResult = ActionActivationConditionEvaluator.evaluate(
          action.activationCondition,
          { state, playerKey: playerId, components }
        );
        if (!condResult.isLegal) {
          return false;
        }
      }

      const timing = action.request?.timing || "main";

      if (timing === "main") {
        return isTurnPlayer && isChancePlayer && isStageEmpty;
      } else if (timing === "quick") {
        return isChancePlayer;
      } else if (timing === "block") {
        return isChancePlayer && isStageEmpty;
      } else if (timing === "damageJudge") {
        return isTurnPlayer && isChancePlayer && isStageEmpty;
      }
      return false;
    });
  }

  /**
   * アクション定義のキーカード条件を満たす手札カードの組み合わせを列挙
   */
  private static enumerateKeyCardCombinations(action: ActionDefinition, hand: any[]): any[][] {
    if (!action.key) {
      return [[]]; // キーカード不要
    }

    const keyDef = action.key;
    const expectedCount = keyDef.count !== undefined ? keyDef.count : 1;

    let results: any[][];
    if (keyDef.conditions && Array.isArray(keyDef.conditions)) {
      // 複数キーカード条件（投擲、防壁破壊など）
      results = this.enumerateMultiKeyConditions(keyDef.conditions, hand);
    } else if (keyDef.condition) {
      // 単一キーカード条件（アップ、ダウン、ツイストなど）
      const cond = keyDef.condition.card;
      const validCards = hand.filter((card) => {
        if (!cond) return true;
        return (
          matchesSuit(card.suit, cond.suit) &&
          matchesRank(card.rank, card.value || 0, cond.rank)
        );
      });

      if (expectedCount === 1) {
        results = validCards.map((c) => [c]);
      } else {
        results = this.getCombinations(validCards, expectedCount);
      }
    } else {
      return [[]];
    }

    results = results.filter((combo) => matchesKeyGroupConstraints(combo, keyDef).isValid);

    return results;
  }

  /**
   * 複数キーカード条件の組み合わせ列挙
   */
  private static enumerateMultiKeyConditions(conditions: any[], hand: any[]): any[][] {
    if (hand.length < conditions.length) return [];

    const combinations = this.getCombinations(hand, conditions.length);
    const results: any[][] = [];

    for (const combo of combinations) {
      // 二部マッチング全順列判定
      const perms = this.getPermutations(combo);
      for (const p of perms) {
        let allMatch = true;
        for (let i = 0; i < conditions.length; i++) {
          const card = p[i];
          const cond = conditions[i].card;
          if (!cond) continue;
          if (!matchesSuit(card.suit, cond.suit) || !matchesRank(card.rank, card.value || 0, cond.rank)) {
            allMatch = false;
            break;
          }
        }
        if (allMatch) {
          results.push(combo);
          break;
        }
      }
    }

    return results;
  }

  /**
   * 効果解決時の選択（EFFECT_SELECTION）用 DecisionRequest を生成します。
   */
  static generateEffectSelectionDecision(
    state: any,
    playerId: PlayerKey,
    sourceRequest: any,
    effectStepId: string,
    candidates: any[],
    options?: EffectDecisionOptions
  ): DecisionRequest {
    const stateVersion = options?.stateVersion ?? (state.stateVersion || 1);
    const matchId = options?.matchId ?? (state.matchId || "match-1");
    const decisionId = options?.decisionId ?? `dec-eff-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    const observation = ObservationFactory.createObservation(state, playerId, { currentRequest: sourceRequest, components: options?.components });

    // 候補ユニット群から空集合を含む 2^N 通りの組み合わせ（全部分集合）を列挙。数の上限があれば、それより多い組み合わせは作らない
    const { unitChoice } = options ?? {};
    const needed = unitChoice ? unitChoice.min - unitChoice.chosenUnitIds.length - unitChoice.laterCount : 0;
    const most = unitChoice?.max === undefined ? undefined : unitChoice.max - unitChoice.chosenUnitIds.length;
    const subsets = most === undefined
      ? this.getPowerSet(candidates)
      : Array.from({ length: most + 1 }, (_, count) => this.getCombinations(candidates, count)).flat();
    const { requiredUnitIds = [] } = options ?? {};
    const powerSet = subsets.filter((subset) => subset.length >= needed && requiredUnitIds.every((id) => subset.some((u) => u.unitId === id)));
    // 相手の場からも選べるとき（破砕士召喚の防壁）は、だれのものかを付ける。伏せたユニットは、盤面の番号だけ
    const ownerOf = (u: any) => findPlacedUnit(state, u.unitId)?.ownerKey ?? playerId;
    const nameOf = (u: any) => [`${ownerOf(u) === playerId ? "" : "相手の"}${getUnitDisplayName(u, state.players?.[ownerOf(u)]?.field ?? [])}`, ...(u.face === "down" ? [] : [(u.cards ?? []).map(formatCardDisplay).join("+")])].join(" ");

    const effectSelections: any[] = [];
    const patterns: LegalPattern[] = [];

    powerSet.forEach((subset, index) => {
      const selectedValues = subset.map((u) => u.unitId);
      const summary = unitChoice
        ? `${subset.length}体を選ぶ${subset.length > 0 ? `: ${subset.map(nameOf).join("、")}` : ""}`
        : subset.length === 0
        ? "アタッカーなし (0体)"
        : `アタッカー: ${subset.map((u) => u.kind || u.unitId).join(", ")}`;

      const effSel: EffectSelection = {
        selectionType: "unit",
        selectedValues,
        summary,
        candidateCount: candidates.length,
      };
      effectSelections.push(effSel);

      const pattern: LegalPattern = {
        patternId: `effect-select-${index}-${selectedValues.join("_") || "none"}`,
        kind: "EFFECT_SELECTION",
        effectSelectionRef: index,
      };
      patterns.push(pattern);
    });

    const catalog: DecisionCatalog = {
      actions: [],
      cardSelections: [],
      unitSelections: [],
      costPayments: [],
      targetSelections: [],
      effectSelections,
      orderSelections: [],
    };

    const source: DecisionSource = {
      type: "EFFECT_RESOLUTION",
      sourceRequestRef: sourceRequest.id,
      sourceActionId: sourceRequest.actionId,
      ...(options?.unitChoice && { unitChoice: options.unitChoice }),
      ...(requiredUnitIds.length > 0 && { requiredUnitIds }),
      effectStepId,
      playerId,
    };

    return this.hideUnseenUnits({
      protocolVersion: "1.0.0",
      decisionId,
      stateVersion,
      matchId,
      playerId,
      source,
      catalog,
      patterns,
      observation,
    }, state);
  }

  /**
   * 対象選択（EFFECT_SELECTION - target / selectActionTarget 等）用 DecisionRequest を生成します。
   */
  static generateTargetSelectionDecision(
    state: any,
    playerId: PlayerKey,
    sourceRequest: any,
    effectStepId: string,
    candidates: TargetSelection[],
    options?: EffectDecisionOptions
  ): DecisionRequest {
    const stateVersion = options?.stateVersion ?? (state.stateVersion || 1);
    const matchId = options?.matchId ?? (state.matchId || "match-1");
    const decisionId = options?.decisionId ?? `dec-tgt-eff-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    const observation = ObservationFactory.createObservation(state, playerId, { currentRequest: sourceRequest, components: options?.components });

    const effectSelections: EffectSelection[] = [];
    const targetSelections: TargetSelection[] = [];
    const patterns: LegalPattern[] = [];

    const targetMap = new Map<string, number>();

    candidates.forEach((target, index) => {
      let targetRef = targetSelections.length;
      const key = `${target.targetDefinitionId || ""}:${target.targetType}:${target.targetPlayerKey || ""}:${target.targetUnitId || ""}:${target.targetRequestId || ""}`;
      if (targetMap.has(key)) {
        targetRef = targetMap.get(key)!;
      } else {
        targetSelections.push(target);
        targetMap.set(key, targetRef);
      }

      const summary = target.displayName || target.primaryLabel || `対象: ${target.targetType}`;
      const effSel: EffectSelection = {
        selectionType: "target",
        targetSelection: target,
        summary,
        candidateCount: candidates.length,
      };
      const effRef = effectSelections.length;
      effectSelections.push(effSel);

      const slot = target.targetDefinitionId || "target";
      const targetRefStr = target.targetUnitId || target.targetRequestId || target.targetPlayerKey || "none";
      const pattern: LegalPattern = {
        patternId: `effect-target-${slot}-${target.targetType}-${targetRefStr}`,
        kind: "EFFECT_SELECTION",
        effectSelectionRef: effRef,
        targetSelectionRef: targetRef,
      };
      patterns.push(pattern);
    });

    const catalog: DecisionCatalog = {
      actions: [],
      cardSelections: [],
      unitSelections: [],
      costPayments: [],
      targetSelections,
      effectSelections,
      orderSelections: [],
    };

    const source: DecisionSource = {
      type: "EFFECT_RESOLUTION",
      sourceRequestRef: sourceRequest.id,
      sourceActionId: sourceRequest.actionId,
      effectStepId,
      playerId,
    };

    return this.hideUnseenUnits({
      protocolVersion: "1.0.0",
      decisionId,
      stateVersion,
      matchId,
      playerId,
      source,
      catalog,
      patterns,
      observation,
    }, state);
  }

  /**
   * カード選択（EFFECT_SELECTION - card / discardDownTo 等）用 DecisionRequest を生成します。
   */
  static generateCardSelectionDecision(
    state: any,
    playerId: PlayerKey,
    sourceRequest: any,
    effectStepId: string,
    candidates: any[],
    requiredCount: number = 1,
    options?: EffectDecisionOptions
  ): DecisionRequest {
    const stateVersion = options?.stateVersion ?? (state.stateVersion || 1);
    const matchId = options?.matchId ?? (state.matchId || "match-1");
    const decisionId = options?.decisionId ?? `dec-card-eff-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    const observation = ObservationFactory.createObservation(state, playerId, { currentRequest: sourceRequest, components: options?.components });

    // candidates から requiredCount 枚の組み合わせ（k-combinations）を生成
    const combos = [...(options?.optional ? [[]] : []), ...this.getCombinations(candidates, Math.min(requiredCount, candidates.length))];

    // レアカード置き場の候補は、ほかの領域の候補（同じ Joker など）と見分けられるように表示する
    const rareCardIds = new Set<string>(
      Object.values<any>(state.players || {}).flatMap((p) => (p?.rareCards || []).map((c: any) => c.id))
    );

    const effectSelections: any[] = [];
    const patterns: LegalPattern[] = [];

    combos.forEach((combo, index) => {
      const selectedValues = combo.map((c) => c.id);
      const cardNames = combo
        .map((c) => (rareCardIds.has(c.id) ? `レアカード ${formatCardDisplay(c)}` : formatCardDisplay(c)))
        .join(", ");

      let summary = combo.length === 0 ? "選ばない" : `カード選択 (${combo.length}枚): [${cardNames}]`;
      if (options?.selectionId === "bulwarkCard" || sourceRequest?.actionId === "action.setBulwark" || sourceRequest?.action?.id === "action.setBulwark") {
        summary = `防壁カード選択: [${cardNames}]`;
      } else if (effectStepId === "discardDownTo" || options?.selectionId === "discardCards") {
        summary = `手札破棄 (${combo.length}枚): [${cardNames}]`;
      }


      const cards = combo.map((c: any) => ({
        visibility: "KNOWN" as const,
        cardInstanceId: c.id,
        suit: c.suit,
        rank: c.rank,
        value: typeof c.value === "number" ? c.value : rankToValue(c.rank),
        faceUp: true,
        code: c.code,
      }));

      const effSel: EffectSelection = {
        selectionType: "card",
        selectedValues,
        summary,
        cards,
        candidateCount: candidates.length,
      };
      effectSelections.push(effSel);


      const pattern: LegalPattern = {
        patternId: `effect-card-select-${index}-${selectedValues.join("_") || "none"}`,
        kind: "EFFECT_SELECTION",
        effectSelectionRef: index,
      };
      patterns.push(pattern);
    });

    const catalog: DecisionCatalog = {
      actions: [],
      cardSelections: [],
      unitSelections: [],
      costPayments: [],
      targetSelections: [],
      effectSelections,
      orderSelections: [],
    };

    const source: DecisionSource = {
      type: "EFFECT_RESOLUTION",
      sourceRequestRef: sourceRequest.id,
      sourceActionId: sourceRequest.actionId,
      effectStepId,
      playerId,
    };

    return this.hideUnseenUnits({
      protocolVersion: "1.0.0",
      decisionId,
      stateVersion,
      matchId,
      playerId,
      source,
      catalog,
      patterns,
      observation,
    }, state);
  }

  /**
   * 汎用選択肢（EFFECT_SELECTION - option）用 DecisionRequest を生成します。
   * options 配列の順序（canonical presentation order）をそのまま維持してカタログおよびパターンを生成します。
   */
  static generateOptionSelectionDecision(
    state: any,
    playerId: PlayerKey,
    sourceRequest: any,
    effectStepId: string,
    options: Array<{ value: string; label?: string }>,
    extraOptions?: EffectDecisionOptions
  ): DecisionRequest {
    const stateVersion = extraOptions?.stateVersion ?? (state.stateVersion || 1);
    const matchId = extraOptions?.matchId ?? (state.matchId || "match-1");
    const decisionId = extraOptions?.decisionId ?? `dec-opt-eff-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    // 選択肢定義の厳格バリデーション (fail-closed)
    const selectionId = extraOptions?.selectionId || effectStepId || "option";
    const validated = validateOptionSelectionDefinition({ id: selectionId, options });

    const observation = ObservationFactory.createObservation(state, playerId, { currentRequest: sourceRequest, components: extraOptions?.components });

    const effectSelections: any[] = [];
    const patterns: LegalPattern[] = [];

    validated.options.forEach((opt, index) => {
      const selectedValues = [opt.value];
      const summary = opt.label || `選択: ${opt.value}`;

      const effSel: EffectSelection = {
        selectionType: "option",
        selectedValues,
        summary,
        candidateCount: validated.options.length,
      };
      effectSelections.push(effSel);

      const pattern: LegalPattern = {
        patternId: `effect-option-${index}-${opt.value}`,
        kind: "EFFECT_SELECTION",
        effectSelectionRef: index,
      };
      patterns.push(pattern);
    });

    const catalog: DecisionCatalog = {
      actions: [],
      cardSelections: [],
      unitSelections: [],
      costPayments: [],
      targetSelections: [],
      effectSelections,
      orderSelections: [],
    };

    const source: DecisionSource = {
      type: "EFFECT_RESOLUTION",
      sourceRequestRef: sourceRequest.id,
      sourceActionId: sourceRequest.actionId,
      effectStepId,
      playerId,
      ...(extraOptions?.search && { search: extraOptions.search }),
    };

    return this.hideUnseenUnits({
      protocolVersion: "1.0.0",
      decisionId,
      stateVersion,
      matchId,
      playerId,
      source,
      catalog,
      patterns,
      observation,
    }, state);
  }

  /**
   * ユニット構成カードの順序選択時（EFFECT_RESOLUTION）の DecisionRequest を生成します。
   * 全順列 (N!) ではなく、未決定の残りカードから1枚ずつ選ぶ逐次決定 (最大 N-1 回) を採用します。
   */
  static generateOrderSelectionDecision(
    state: any,
    playerId: PlayerKey,
    sourceRequest: any,
    effectStepId: string,
    candidates: any[],
    options?: EffectDecisionOptions & { currentSelections?: Record<string, any> }
  ): DecisionRequest {
    const stateVersion = options?.stateVersion ?? (state.stateVersion || 1);
    const matchId = options?.matchId ?? (state.matchId || "match-1");
    const decisionId = options?.decisionId ?? `dec-ord-eff-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    const selectionId = options?.selectionId || effectStepId || "order";
    const partialOrder: string[] = Array.isArray(options?.currentSelections?.[selectionId])
      ? options!.currentSelections![selectionId]
      : [];

    const observation = ObservationFactory.createObservation(state, playerId, { currentRequest: sourceRequest, components: options?.components });

    // 未決定の候補カード群
    const remainingCards = candidates.filter((c) => !partialOrder.includes(c.id));

    const orderSelections: OrderSelection[] = [];
    const patterns: LegalPattern[] = [];

    remainingCards.forEach((card, index) => {
      const nextPartialIds = [...partialOrder, card.id];
      const orderedCards = nextPartialIds.map((id) => candidates.find((c) => c.id === id) || { id });
      const cardDisplays = orderedCards.map((c) => formatCardDisplay(c));
      const summary = `上から ${cardDisplays.join(" → ")}`;

      orderSelections.push({
        orderedIds: nextPartialIds,
        summary,
      });

      patterns.push({
        patternId: `effect-order-${index}-${card.id}`,
        kind: "EFFECT_SELECTION",
        orderSelectionRef: index,
      });
    });

    const catalog: DecisionCatalog = {
      actions: [],
      cardSelections: [],
      unitSelections: [],
      costPayments: [],
      targetSelections: [],
      effectSelections: [],
      orderSelections,
    };

    const source: DecisionSource = {
      type: "EFFECT_RESOLUTION",
      sourceRequestRef: sourceRequest.id,
      sourceActionId: sourceRequest.actionId,
      ...(options?.lifePosition && { lifePosition: options.lifePosition }),
      effectStepId,
      playerId,
    };

    return this.hideUnseenUnits({
      protocolVersion: "1.0.0",
      decisionId,
      stateVersion,
      matchId,
      playerId,
      source,
      catalog,
      patterns,
      observation,
    }, state);
  }

  /**
   * 場のユニットを並べる順を、1体ずつ選ぶ DecisionRequest（selectUnitOrder）。まだ1体も選んでいなければ、並べ替えないことも選べる。
   * 残りが1体になれば決まるので、選ぶのは多くても「数 - 1」回。
   */
  static generateUnitOrderDecision(
    state: any,
    playerId: PlayerKey,
    sourceRequest: any,
    effectStepId: string,
    candidates: readonly any[],
    options: { stateVersion: number; matchId?: string; partialOrder: readonly string[]; components?: readonly ComponentDefinition[] }
  ): DecisionRequest {
    const { stateVersion, matchId = "match-1", partialOrder, components } = options;
    const field = state.players[playerId].field;
    const nameOf = (id: string) => {
      const unit = candidates.find((u) => u.unitId === id);
      return [getUnitDisplayName(unit, field), (unit.cards ?? []).map(formatCardDisplay).join("+")].join(" ");
    };
    const orderSelections: OrderSelection[] = [
      ...(partialOrder.length === 0 ? [{ orderedIds: [], summary: "並べ替えない" }] : []),
      ...candidates
        .filter((u) => !partialOrder.includes(u.unitId))
        .map((u) => [...partialOrder, u.unitId])
        .map((orderedIds) => ({ orderedIds, summary: `${orderedIds.length}番目に ${nameOf(orderedIds[orderedIds.length - 1])}` })),
    ];
    return this.hideUnseenUnits({
      protocolVersion: "1.0.0",
      decisionId: `dec-uord-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      stateVersion,
      matchId,
      playerId,
      source: { type: "EFFECT_RESOLUTION", sourceRequestRef: sourceRequest.id, sourceActionId: sourceRequest.actionId, effectStepId, playerId },
      catalog: { actions: [], cardSelections: [], unitSelections: [], costPayments: [], targetSelections: [], effectSelections: [], orderSelections },
      patterns: orderSelections.map(({ orderedIds }, i) => ({
        patternId: `effect-unit-order-${i}-${orderedIds[orderedIds.length - 1] ?? "none"}`,
        kind: "EFFECT_SELECTION" as const,
        orderSelectionRef: i,
      })),
      observation: ObservationFactory.createObservation(state, playerId, { currentRequest: sourceRequest, components }),
    }, state);
  }

  /**
   * 最新のブロック割当て生成メトリクス
   */
  public static latestBlockAssignmentMetrics?: BlockAssignmentMetrics;

  /**
   * 配列から k 個を選ぶ組み合わせを中間配列を作らず 1 件ずつ遅延生成するジェネレータ
   * 空間計算量: O(k)
   */
  public static *iterateCombinations<T>(array: readonly T[], k: number): Generator<T[], void, unknown> {
    if (k === 0) {
      yield [];
      return;
    }
    if (array.length < k) return;
    const current: T[] = [];
    function* helper(start: number): Generator<T[], void, unknown> {
      if (current.length === k) {
        yield [...current];
        return;
      }
      for (let i = start; i < array.length; i++) {
        current.push(array[i]);
        yield* helper(i + 1);
        current.pop();
      }
    }
    yield* helper(0);
  }

  /**
   * ブロック割り当ての合法パターンを DFS 探索順序（従来の generateBlockAssignmentDecision と完全に同一）で
   * 1 件ずつオンデマンドに yield する遅延ジェネレータ。
   *
   * 空間計算量: O(A + B)（アタッカー数 A、ブロッカー数 B の線形。数百万手でも数 KB 程度）。
   * 共有可変参照を防ぐため、yield 時には各 assignment オブジェクトおよび配列を完全に複製して返します。
   *
   * @param from 何番目から並べるか。それより前は、並べずに、数だけ計算して飛ばす
   */
  public static *iterateBlockAssignments(
    attackers: readonly any[],
    candidateBlockers: readonly any[],
    components: readonly ComponentDefinition[] = [],
    from = 0
  ): Generator<UnitAssignment[], void, unknown> {
    const currentAssignments: UnitAssignment[] = [];
    const usedBlockerIds = new Set<string>();
    const count = LegalPatternGenerator.createBlockAssignmentCounter();
    let skip = from;

    function* backtrack(attackerIndex: number): Generator<UnitAssignment[], void, unknown> {
      if (skip > 0) {
        const unused = candidateBlockers.filter((b) => !usedBlockerIds.has(b.unitId));
        const soldiers = unused.filter((b) => isSoldierType(b, components)).length;
        const total = count(attackers.length - attackerIndex, soldiers, unused.length - soldiers);
        if (skip >= total) {
          skip -= total;
          return;
        }
      }

      if (attackerIndex === attackers.length) {
        yield currentAssignments.map((a) => ({
          sourceUnitId: a.sourceUnitId,
          selectedUnitIds: [...a.selectedUnitIds],
        }));
        return;
      }

      const attacker = attackers[attackerIndex];
      const available = candidateBlockers.filter((b) => !usedBlockerIds.has(b.unitId));

      // 1. 0体ブロック (常に合法)
      currentAssignments.push({
        sourceUnitId: attacker.unitId,
        selectedUnitIds: [],
      });
      yield* backtrack(attackerIndex + 1);
      currentAssignments.pop();

      // 2. 単一ブロッカー (任意の利用可能ブロッカー1体)
      for (const blocker of available) {
        currentAssignments.push({
          sourceUnitId: attacker.unitId,
          selectedUnitIds: [blocker.unitId],
        });
        usedBlockerIds.add(blocker.unitId);
        yield* backtrack(attackerIndex + 1);
        usedBlockerIds.delete(blocker.unitId);
        currentAssignments.pop();
      }

      // 3. 複数兵士ブロッカー (利用可能な兵士ユニットのみから 2体以上の組み合わせ)
      const availableSoldiers = available.filter((b) => isSoldierType(b, components));
      if (availableSoldiers.length >= 2) {
        for (let k = 2; k <= availableSoldiers.length; k++) {
          for (const combo of LegalPatternGenerator.iterateCombinations(availableSoldiers, k)) {
            const soldierIds = combo.map((s) => s.unitId);
            currentAssignments.push({
              sourceUnitId: attacker.unitId,
              selectedUnitIds: soldierIds,
            });
            for (const id of soldierIds) usedBlockerIds.add(id);
            yield* backtrack(attackerIndex + 1);
            for (const id of soldierIds) usedBlockerIds.delete(id);
            currentAssignments.pop();
          }
        }
      }
    }

    yield* backtrack(0);
  }

  /**
   * ブロック割り当ての要約文字列を生成（オンデマンド）
   */
  public static createBlockAssignmentSummary(
    assignments: readonly UnitAssignment[],
    attackers: readonly any[],
    candidateBlockers: readonly any[]
  ): string {
    if (!assignments || assignments.length === 0) {
      return "全アタッカー ブロックなし";
    }
    const summaryParts = assignments.map((a) => {
      const attackerUnit = attackers.find((u: any) => u.unitId === a.sourceUnitId);
      const attackerName = attackerUnit?.kind || a.sourceUnitId;
      if (a.selectedUnitIds.length === 0) {
        return `${attackerName} -> [ブロックなし]`;
      }
      const blockerNames = a.selectedUnitIds.map((bid) => {
        const u = candidateBlockers.find((b: any) => b.unitId === bid);
        return u?.kind || bid;
      });
      return `${attackerName} -> [${blockerNames.join(", ")}]`;
    });
    return summaryParts.length > 0 ? summaryParts.join(" | ") : "全アタッカー ブロックなし";
  }

  /**
   * ブロック割り当ての合法パターン総数を高速計算
   */
  public static calculateBlockAssignmentPatternCount(
    attackers: readonly any[],
    candidateBlockers: readonly any[],
    components: readonly ComponentDefinition[] = []
  ): number {
    if (attackers.length === 0) return 1;
    const soldiers = candidateBlockers.filter((b) => isSoldierType(b, components)).length;
    return this.createBlockAssignmentCounter()(attackers.length, soldiers, candidateBlockers.length - soldiers);
  }

  /**
   * 指定インデックスの割り当てを取得
   */
  public static getBlockAssignmentAt(
    index: number,
    attackers: readonly any[],
    candidateBlockers: readonly any[],
    components: readonly ComponentDefinition[] = []
  ): UnitAssignment[] | undefined {
    if (!Number.isSafeInteger(index) || index < 0) return undefined;
    for (const assignments of this.iterateBlockAssignments(attackers, candidateBlockers, components, index)) return assignments;
    return undefined;
  }

  /** n 個から k 個を選ぶ組み合わせの数 */
  private static countCombinations(n: number, k: number): number {
    return k === 0 ? 1 : (this.countCombinations(n - 1, k - 1) * n) / k;
  }

  /** 残りのアタッカー、兵士、兵士でないブロッカーの数から、その先の割り当ての数を、並べずに計算する関数を作る */
  private static createBlockAssignmentCounter(): (rest: number, soldiers: number, others: number) => number {
    const memo = new Map<string, number>();
    const count = (rest: number, soldiers: number, others: number): number => {
      if (rest === 0) return 1;
      const key = `${rest},${soldiers},${others}`;
      let total = memo.get(key);
      if (total === undefined) {
        total = others > 0 ? others * count(rest - 1, soldiers, others - 1) : 0;
        for (let k = 0; k <= soldiers; k++) total += this.countCombinations(soldiers, k) * count(rest - 1, soldiers - k, others);
        memo.set(key, total);
      }
      return total;
    };
    return count;
  }

  /**
   * 割り当てが iterateBlockAssignments の何番目に出るかを、並べずに計算で求める。合法でない割り当ては undefined。
   * 並び順：アタッカーごとに、0体 → 1体（候補の順）→ 兵士2体以上（少ない順。同じ数なら、組み合わせの順）。
   */
  private static indexOfBlockAssignment(
    assignments: readonly UnitAssignment[],
    attackers: readonly any[],
    candidateBlockers: readonly any[],
    components: readonly ComponentDefinition[]
  ): number | undefined {
    const count = this.createBlockAssignmentCounter();
    const chosen = new Map(assignments.filter((a) => a.selectedUnitIds.length > 0).map((a) => [a.sourceUnitId, a.selectedUnitIds]));
    let available = candidateBlockers.map((unit) => ({ id: unit.unitId, soldier: isSoldierType(unit, components) }));
    let index = 0;
    for (const [i, { unitId }] of attackers.entries()) {
      const ids = chosen.get(unitId);
      chosen.delete(unitId);
      if (!ids) continue;
      const rest = attackers.length - i - 1;
      const picked = available.filter((b) => ids.includes(b.id));
      if (picked.length !== ids.length) return undefined;
      const soldiers = available.filter((b) => b.soldier), others = available.length - soldiers.length;
      const size = picked.length;
      // 0体と、先に並ぶ1体
      index += count(rest, soldiers.length, others);
      for (const b of size === 1 ? available.slice(0, available.indexOf(picked[0])) : available) {
        index += b.soldier ? count(rest, soldiers.length - 1, others) : count(rest, soldiers.length, others - 1);
      }
      if (size > 1) {
        if (picked.some((b) => !b.soldier)) return undefined;
        for (let k = 2; k < size; k++) index += this.countCombinations(soldiers.length, k) * count(rest, soldiers.length - k, others);
        // 同じ数の組み合わせのうち、先に並ぶもの
        let before = 0, next = 0;
        picked.forEach((b, n) => {
          const at = soldiers.indexOf(b);
          for (; next < at; next++) before += this.countCombinations(soldiers.length - next - 1, size - n - 1);
          next = at + 1;
        });
        index += before * count(rest, soldiers.length - size, others);
      }
      available = available.filter((b) => !picked.includes(b));
    }
    return chosen.size > 0 ? undefined : index; // 残っていれば、アタッカーでないユニットが入っていた
  }

  /**
   * BlockAssignmentStreamProvider を生成
   */
  public static createBlockAssignmentStreamProvider(
    attackers: readonly any[],
    candidateBlockers: readonly any[],
    components: readonly ComponentDefinition[] = []
  ): BlockAssignmentStreamProvider {
    const patternCount = this.calculateBlockAssignmentPatternCount(attackers, candidateBlockers, components);
    if (!Number.isSafeInteger(patternCount) || patternCount < 0) {
      throw new Error(
        `Block assignment pattern count overflow: calculated ${patternCount} exceeds Number.MAX_SAFE_INTEGER.`
      );
    }

    const candidateCount = candidateBlockers.length;
    const attackerCount = attackers.length;

    return {
      patternCount,
      candidateCount,
      attackerCount,
      iterateAssignments: () => this.iterateBlockAssignments(attackers, candidateBlockers, components),
      getAssignmentAt: (index: number) => this.getBlockAssignmentAt(index, attackers, candidateBlockers, components),
      indexOfAssignment: (assignments: readonly UnitAssignment[]) => this.indexOfBlockAssignment(assignments, attackers, candidateBlockers, components),
      createSummary: (assignments: readonly UnitAssignment[]) =>
        this.createBlockAssignmentSummary(assignments, attackers, candidateBlockers),
      instantiatePatternAt: (index: number) => {
        if (!Number.isSafeInteger(index) || index < 0 || index >= patternCount) {
          return undefined;
        }
        const assignments = this.getBlockAssignmentAt(index, attackers, candidateBlockers, components);
        if (!assignments) return undefined;
        const summary = this.createBlockAssignmentSummary(assignments, attackers, candidateBlockers);
        const effectSelection: EffectSelection = {
          selectionType: "unitAssignment",
          assignments,
          summary,
          candidateCount,
        };
        const pattern: LegalPattern = {
          patternId: `pat-block-${index}`,
          kind: "EFFECT_SELECTION",
          effectSelectionRef: index,
        };
        return { pattern, effectSelection };
      },
    };
  }

  /**
   * ブロック効果解決時（EFFECT_RESOLUTION）のアタッカー毎のブロッカー割当てDecisionRequestを生成
   *
   * @param options.maxFullPatternLimit 一括配列として生成するパターンの上限（デフォルト: 256）。
   *                                    これを超える場合は patterns 配列の巨大生成を抑止し、
   *                                    blockAssignmentStream による遅延ストリーミング評価に切り替えます。
   */
  public static generateBlockAssignmentDecision(
    state: any,
    playerId: PlayerKey,
    sourceRequest: ActionRequest,
    effectStepId: string,
    attackers: any[],
    candidateBlockers: any[],
    components: readonly ComponentDefinition[] = [],
    options?: { readonly maxFullPatternLimit?: number }
  ): { request: DecisionRequest; metrics: BlockAssignmentMetrics } {
    const startTime = Date.now();
    const decisionId = `dec-eff-${sourceRequest.id}-${effectStepId}-${Date.now()}`;
    const stateVersion = state?.stateVersion ?? state?.version ?? 1;
    const matchId = state?.matchId ?? "match-local";
    const observation = ObservationFactory.createObservation(state, playerId, { currentRequest: sourceRequest, components });

    const maxLimit = options?.maxFullPatternLimit ?? 256;
    const streamProvider = this.createBlockAssignmentStreamProvider(attackers, candidateBlockers, components);
    const patternCount = streamProvider.patternCount;

    const effectSelections: EffectSelection[] = [];
    const patterns: LegalPattern[] = [];

    // パターン数が上限以下、または明示的に全件展開が求められている場合のみ一括アロケーション
    if (patternCount <= maxLimit) {
      let idx = 0;
      for (const assignments of streamProvider.iterateAssignments()) {
        const summary = streamProvider.createSummary(assignments);
        effectSelections.push({
          selectionType: "unitAssignment",
          assignments,
          summary,
          candidateCount: candidateBlockers.length,
        });
        patterns.push({
          patternId: `pat-block-${idx}`,
          kind: "EFFECT_SELECTION",
          effectSelectionRef: idx,
        });
        idx++;
      }
    }

    const catalog: DecisionCatalog = {
      actions: [],
      cardSelections: [],
      unitSelections: [],
      costPayments: [],
      targetSelections: [],
      effectSelections,
      orderSelections: [],
    };

    const source: DecisionSource = {
      type: "EFFECT_RESOLUTION",
      sourceRequestRef: sourceRequest.id,
      sourceActionId: sourceRequest.actionId,
      effectStepId,
      playerId,
    };

    const elapsedMs = Date.now() - startTime;
    const metrics: BlockAssignmentMetrics = {
      attackersCount: attackers.length,
      blockersCount: candidateBlockers.length,
      patternCount,
      elapsedMs,
    };
    this.latestBlockAssignmentMetrics = metrics;

    const request = this.hideUnseenUnits({
      protocolVersion: "1.0.0",
      decisionId,
      stateVersion,
      matchId,
      playerId,
      source,
      catalog,
      patterns,
      observation,
      blockAssignmentStream: streamProvider,
      blockAssignmentStreamMeta: {
        attackerUnitIds: attackers.map((u: any) => u.unitId ?? u.id ?? ""),
        candidateBlockerUnitIds: candidateBlockers.map((u: any) => u.unitId ?? u.id ?? ""),
        patternCount: streamProvider.patternCount,
      },
    }, state);

    return { request, metrics };
  }

  /**
   * 配列の全部分集合（空集合を含む 2^N 通り）を生成
   */
  private static getPowerSet<T>(array: readonly T[]): T[][] {
    const result: T[][] = [[]];
    for (const elem of array) {
      const len = result.length;
      for (let i = 0; i < len; i++) {
        result.push([...result[i], elem]);
      }
    }
    // ソート: 要素数昇順、同要素数なら元の順序を維持
    return result.sort((a, b) => a.length - b.length);
  }

  private static getCombinations<T>(array: readonly T[], k: number): T[][] {
    if (k === 0) return [[]];
    if (array.length < k) return [];
    const result: T[][] = [];
    const helper = (start: number, current: T[]) => {
      if (current.length === k) {
        result.push([...current]);
        return;
      }
      for (let i = start; i < array.length; i++) {
        current.push(array[i]);
        helper(i + 1, current);
        current.pop();
      }
    };
    helper(0, []);
    return result;
  }

  private static getPermutations<T>(arr: T[]): T[][] {
    if (arr.length <= 1) return [arr];
    const result: T[][] = [];
    for (let i = 0; i < arr.length; i++) {
      const rest = [...arr.slice(0, i), ...arr.slice(i + 1)];
      const subPerms = this.getPermutations(rest);
      for (const p of subPerms) {
        result.push([arr[i], ...p]);
      }
    }
    return result;
  }
}

export interface BlockAssignmentMetrics {
  readonly attackersCount: number;
  readonly blockersCount: number;
  readonly patternCount: number;
  readonly elapsedMs: number;
}
