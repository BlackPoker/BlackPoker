import { DecisionRequest } from "../../domain/decision/DecisionRequest";
import { DecisionResponse } from "../../domain/decision/DecisionResponse";
import { LegalPattern } from "../../domain/decision/LegalPattern";
import { ActionRequest, ActionRequestTarget, RulePackage, ActionDefinition } from "../../domain/rules/RulePackage";
import { CommandRegistry, CommandContext } from "../rules/CommandRegistry";
import { CostResolver } from "../rules/CostResolver";
import { ActionRequestValidator } from "../rules/ActionRequestValidator";
import { ActionCostEvaluator } from "../rules/ActionCostEvaluator";
import { resolveKeyCardSourceZone, getKeyCardsFromSource } from "../rules/keyCardUtils";
import { PatternInstantiationError } from "../../domain/decision/PatternInstantiationError";
import { revealUnitIds } from "./hiddenNames";
import { findPlacedUnit } from "../rules/unitLookup";

/**
 * 選択された LegalPattern の検証、復元、および ActionRequest の構築を行うクラス。
 */
export class PatternExecutor {
  private static validator = new ActionRequestValidator();
  private static costResolver = new CostResolver();
  private static costEvaluator = new ActionCostEvaluator();

  /**
   * 【後方互換・単体テスト用ラッパー】
   * パターンを即座に解決まで実行します（コアフローでは GameSession / CoreFlowCoordinator を使用してください）。
   */
  static executeResponse(
    request: DecisionRequest,
    response: DecisionResponse,
    state: any,
    rulePackage: RulePackage,
    registry: CommandRegistry
  ): { actionRequest?: ActionRequest; context?: CommandContext } {
    // 1. レスポンスの検証
    this.validateResponse(request, response);

    const isStreaming = Boolean(
      request.blockAssignmentStream && (!request.patterns || request.patterns.length === 0)
    );
    const pattern = isStreaming
      ? request.blockAssignmentStream!.instantiatePatternAt(response.selectedPatternRef)?.pattern
      : request.patterns[response.selectedPatternRef];
    if (!pattern) {
      if (isStreaming) {
        throw new PatternInstantiationError(
          response.selectedPatternRef,
          request.blockAssignmentStream?.patternCount,
          `選択されたストリーミングパターンの実体化に失敗しました: ${response.selectedPatternRef}`
        );
      }
      throw new Error(`選択されたパターンの取得に失敗しました: ${response.selectedPatternRef}`);
    }
    if (pattern.kind === "PASS") {
      return {};
    }
    return this.executePattern(pattern, request, state, rulePackage, registry);
  }

  /**
   * 【後方互換・単体テスト用ラッパー】
   */
  static executePattern(
    pattern: LegalPattern,
    request: DecisionRequest,
    state: any,
    rulePackage: RulePackage,
    registry: CommandRegistry
  ): { actionRequest: ActionRequest; context: CommandContext } {
    // 1. リクエストの作成（ステージへ積載）
    const { actionRequest, context } = this.createRequestFromPattern(
      pattern,
      request,
      state,
      rulePackage,
      registry
    );

    // 2. ステージ上のトップリクエストを解決
    registry.resolveTopRequest(context);

    return { actionRequest, context };
  }

  /**
   * LegalPattern から ActionRequest を構築してステージに積載します（解決は行いません）。
   * placement に "none" を渡すと、ステージに積まずに返します（コアフロー[4]だけを行う）。
   */
  static createRequestFromPattern(
    pattern: LegalPattern,
    request: DecisionRequest,
    state: any,
    rulePackage: RulePackage,
    registry: CommandRegistry,
    placement?: "none"
  ): { actionRequest: ActionRequest; context: CommandContext } {
    const catalog = request.catalog;

    // アクション定義の取得
    if (pattern.actionSelectionRef === undefined || !catalog.actions[pattern.actionSelectionRef]) {
      throw new Error(`不正なアクション参照です: ${pattern.actionSelectionRef}`);
    }
    const actionSelection = catalog.actions[pattern.actionSelectionRef];
    const actionDef = rulePackage.actions.find((a) => a.id === actionSelection.actionId);
    if (!actionDef) {
      throw new Error(`アクション定義が見つかりません: ${actionSelection.actionId}`);
    }

    // キーカードの復元
    const keyCards: any[] = [];
    if (pattern.keyCardSelectionRef !== undefined) {
      const cardSel = catalog.cardSelections[pattern.keyCardSelectionRef];
      if (cardSel && cardSel.cardIds.length > 0) {
        const player = state.players?.[request.playerId];
        if (player) {
          const sourceZone = resolveKeyCardSourceZone(actionDef);
          const sourceCards = getKeyCardsFromSource(player, sourceZone);
          for (const cardId of cardSel.cardIds) {
            const card = sourceCards.find((c: any) => c.id === cardId);
            if (card) keyCards.push(card);
          }
        }
      }
    }

    // キーユニットの復元（自分の場のユニットなので、ID は元のまま）
    const keyUnitId = pattern.keyUnitSelectionRef !== undefined
      ? catalog.unitSelections[pattern.keyUnitSelectionRef]?.unitIds[0]
      : undefined;
    const keyUnit = keyUnitId && state.players?.[request.playerId]?.field?.find((u: any) => u.unitId === keyUnitId);

    // コスト支払いの復元
    const costPayment = pattern.costPaymentRef !== undefined
      ? catalog.costPayments[pattern.costPaymentRef]
      : undefined;

    // 対象の復元（見えないユニットの名前は、盤面が変わる前に、ここで元の ID に戻す）
    let targetComponent: any = undefined;
    let targetPlayerKey: string | undefined = undefined;
    let targetRequest: any = undefined;
    const targetSel = pattern.targetSelectionRef !== undefined
      ? revealUnitIds(catalog.targetSelections[pattern.targetSelectionRef], state)
      : undefined;

    if (targetSel) {
      if (targetSel.targetType === "unit" && targetSel.targetUnitId) {
        const placed = findPlacedUnit(state, targetSel.targetUnitId);
        targetComponent = placed?.unit;
        targetPlayerKey = placed?.ownerKey;
      } else if (targetSel.targetType === "player" && targetSel.targetPlayerKey) {
        targetPlayerKey = targetSel.targetPlayerKey;
      } else if (targetSel.targetType === "request" && targetSel.targetRequestId) {
        targetRequest = state.stage?.requests?.find(
          (r: any) => r.id === targetSel.targetRequestId
        );
      }
    }

    const context: CommandContext = {
      state,
      playerKey: request.playerId,
      keyCards,
      keyCard: keyCards.length === 1 ? keyCards[0] : undefined,
      keyUnit,
      targetComponent,
      targetPlayerKey,
      targetRequest,
      actions: rulePackage.actions,
      components: rulePackage.components,
    };

    // 実行直前の再バリデーション（validateActionRequest / canPaySelection は createRequest 内でも実行される）
    this.validator.validateActionRequest(actionDef, context);
    const effectiveCost = PatternExecutor.costEvaluator.resolveEffectiveCost(
      actionDef,
      context.state,
      context.playerKey,
      context.components
    );
    if (costPayment && !PatternExecutor.costResolver.canPaySelection(costPayment, context, effectiveCost)) {
      throw new Error(`選択されたコストを支払うことができません: ${costPayment.summary}`);
    }

    // リクエストの生成とコスト支払い（sourcePatternId はエンジンの中の記録なので、元の ID で残す）
    const sourcePatternId = revealUnitIds(pattern.patternId, state);
    const actionRequest = registry.createRequest(actionDef, context, {
      selectedCostPayment: costPayment,
      sourcePatternId,
      decisionId: request.decisionId,
      placement,
    });


    return { actionRequest, context };
  }

  /**
   * DecisionResponse の妥当性を検証
   */
  static validateResponse(
    request: DecisionRequest,
    response: DecisionResponse,
    currentStateVersion?: number
  ): void {
    if (response.decisionId !== request.decisionId) {
      throw new Error(
        `Decision ID が一致しません。要求: ${request.decisionId}, 回答: ${response.decisionId}`
      );
    }
    if (response.stateVersion !== request.stateVersion) {
      throw new Error(
        `State Version が一致しません。要求: ${request.stateVersion}, 回答: ${response.stateVersion}`
      );
    }
    if (currentStateVersion !== undefined && response.stateVersion !== currentStateVersion) {
      throw new Error(
        `State Version が現在の盤面状態と一致しません。現在: ${currentStateVersion}, 回答: ${response.stateVersion}`
      );
    }
    if (
      response.selectedPatternRef < 0 ||
      (!Number.isSafeInteger(response.selectedPatternRef)) ||
      (request.blockAssignmentStream && (!request.patterns || request.patterns.length === 0) && (response.selectedPatternRef >= request.blockAssignmentStream.patternCount || !Number.isSafeInteger(request.blockAssignmentStream.patternCount) || request.blockAssignmentStream.patternCount < 0)) ||
      ((!request.blockAssignmentStream || (request.patterns && request.patterns.length > 0)) && response.selectedPatternRef >= request.patterns.length)
    ) {
      throw new Error(
        `selectedPatternRef が範囲外です。インデックス: ${response.selectedPatternRef}, 有効範囲: 0..${
          (request.blockAssignmentStream && (!request.patterns || request.patterns.length === 0) ? request.blockAssignmentStream.patternCount : request.patterns.length) - 1
        }`
      );
    }
  }
}
