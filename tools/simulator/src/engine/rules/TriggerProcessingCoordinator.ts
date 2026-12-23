import { CommandContext, CommandRegistry } from "./CommandRegistry";
import { ActionRequest, RequestBuffer, RulePackage, TriggeredActionRequest } from "../../domain/rules/RulePackage";
import { ActionRequestValidator } from "./ActionRequestValidator";
import { CostResolver } from "./CostResolver";
import { getRequestKeyCards } from "./keyCardUtils";
import { discardIfStageIsOccupied } from "./requestBufferUtils";
import { PlayerKey } from "../../domain/decision/DecisionSource";
import type { DecisionRequest } from "../../domain/decision/DecisionRequest";
import type { EffectContinuation } from "../session/GameSession";

/** 即時誘発の解決が、プレイヤーの選択を待って止まっている状態。続きは CommandRegistry.resumeRequest で進める */
export interface InterruptedImmediateResolution {
  readonly request: ActionRequest;
  readonly context: CommandContext;
  readonly decisionRequest: DecisionRequest;
  readonly continuation: EffectContinuation;
}

export interface TriggerProcessingResult {
  readonly immediateResolvedCount: number;
  readonly normalQueuedCount: number;
  readonly stagedRequests: readonly ActionRequest[];
  readonly interruptedImmediateResolution?: InterruptedImmediateResolution;
}

/**
 * 公式ルール9.4.1に従い、リクエストバッファ内の誘発リクエストを優先度順に処理するコーディネーター。
 * 
 * 処理順序（公式ルール9.4.1）:
 * 1. speed: "immediate" (即時) → speed: "normal" (通常)
 * 2. controller: turnPlayer からターン順
 * 3. timing: "main" (メイン) → "quick" (クイック)
 */
export class TriggerProcessingCoordinator {
  private validator = new ActionRequestValidator();
  private costResolver = new CostResolver();

  /**
   * ターン順における各プレイヤーの優先度インデックスを計算
   */
  private static getPlayerPriorityIndex(playerId: PlayerKey, turnPlayer: PlayerKey, allPlayerIds: PlayerKey[]): number {
    const turnIndex = allPlayerIds.indexOf(turnPlayer);
    const playerIndex = allPlayerIds.indexOf(playerId);
    if (turnIndex === -1 || playerIndex === -1) return 0;
    return (playerIndex - turnIndex + allPlayerIds.length) % allPlayerIds.length;
  }

  /**
   * 公式ルール9.4.1に基づく誘発リクエストの比較・ソート関数
   */
  static compareRequests(
    a: TriggeredActionRequest,
    b: TriggeredActionRequest,
    turnPlayer: PlayerKey,
    allPlayerIds: PlayerKey[]
  ): number {
    // 1. スピード: immediate (0) < normal (1)
    const speedA = a.action.request?.speed === "immediate" ? 0 : 1;
    const speedB = b.action.request?.speed === "immediate" ? 0 : 1;
    if (speedA !== speedB) return speedA - speedB;

    // 2. プレイヤー順: turnPlayer からターン順
    const pA = this.getPlayerPriorityIndex(a.controller as PlayerKey, turnPlayer, allPlayerIds);
    const pB = this.getPlayerPriorityIndex(b.controller as PlayerKey, turnPlayer, allPlayerIds);
    if (pA !== pB) return pA - pB;

    // 3. タイミング: main (0) < quick (1) < others (2)
    const getTimingPriority = (timing?: string) => {
      if (timing === "main" || timing === "block" || timing === "damageJudge") return 0;
      if (timing === "quick") return 1;
      return 2;
    };
    const timingA = getTimingPriority(a.action.request?.timing);
    const timingB = getTimingPriority(b.action.request?.timing);
    if (timingA !== timingB) return timingA - timingB;

    // 4. 連番 / 登録順 (FIFO安定性)
    return (a.sequence || 0) - (b.sequence || 0);
  }

  /**
   * バッファ内の次の最優先リクエストを非破壊で参照します（元の配列順序や要素を変更しません）。
   */
  peekNextRequest(state: any): TriggeredActionRequest | undefined {
    if (!state || !state.requestBuffer) return undefined;
    const requestBuffer = state.requestBuffer as RequestBuffer;
    if (!requestBuffer.requests || requestBuffer.requests.length === 0) return undefined;

    const turnPlayer: PlayerKey = state.turnPlayer || "p1";
    const allPlayerIds: PlayerKey[] = Object.keys(state.players || {}) as PlayerKey[];

    // 元配列を変更しないようシャローコピーしてソート
    const sorted = [...requestBuffer.requests].sort((a, b) =>
      TriggerProcessingCoordinator.compareRequests(a, b, turnPlayer, allPlayerIds)
    );

    return sorted[0];
  }

  /**
   * バッファ内の指定されたリクエスト（または最優先リクエスト）を1件取り出します。
   */
  takeNextRequest(state: any, targetReq?: TriggeredActionRequest): TriggeredActionRequest | undefined {
    if (!state || !state.requestBuffer) return undefined;
    const requestBuffer = state.requestBuffer as RequestBuffer;
    if (!requestBuffer.requests || requestBuffer.requests.length === 0) return undefined;

    const reqToTake = targetReq || this.peekNextRequest(state);
    if (!reqToTake) return undefined;

    const index = requestBuffer.requests.indexOf(reqToTake);
    if (index !== -1) {
      requestBuffer.requests.splice(index, 1);
      return reqToTake;
    }

    return undefined;
  }

  /**
   * リクエストバッファ内の全誘発リクエストを公式ルール9.4.1順序で処理します。
   * validation 成功確認後に buffer 削除 & sequence 確定 & stage 積載/即時解決を行い、
   * validation 失敗時は buffer や sequence を破壊しません。
   * - immediate: stage を経由せず、ほかのアクションと同じ resolveRequest で解決（コアフロー[5-D-4]）。
   *   効果の途中で選択が必要になったら interruptedImmediateResolution を返して止まる。
   *   残りの誘発リクエストはバッファに残り、続きが解決した後の次の呼び出しで処理する
   * - normal: stage へ積載 (未解決)
   *
   * options.isGameFinished を渡すと、即時誘発を1件解決するごとに勝敗を確認し（コアフロー[5-D-5]）、
   * 決着していれば残りの誘発リクエストを処理せずに戻ります。
   */
  processPendingTriggers(
    state: any,
    rulePackage: RulePackage,
    registry: CommandRegistry,
    options?: { readonly isGameFinished?: () => boolean }
  ): TriggerProcessingResult {
    let immediateResolvedCount = 0;
    let normalQueuedCount = 0;
    const stagedRequests: ActionRequest[] = [];

    while (state.requestBuffer && state.requestBuffer.requests && state.requestBuffer.requests.length > 0) {
      // 保留中の Grave TOP 選択が存在する場合は、後続の誘発処理へ進む前に意思決定を待つ
      if (state.pendingGraveTopSelections && state.pendingGraveTopSelections.length > 0) {
        break;
      }

      // 1. 最優先候補を peek（バッファはまだ破壊しない）
      const triggeredReq = this.peekNextRequest(state);
      if (!triggeredReq) break;
      if (discardIfStageIsOccupied(state, triggeredReq, registry.logRecorder)) continue;

      const isImmediate = triggeredReq.action.request?.speed === "immediate";

      // 2. validation 用の仮 context
      const tempContext: CommandContext = {
        state,
        playerKey: triggeredReq.controller,
        keyCards: getRequestKeyCards({ ...triggeredReq, triggered: true }),
        targetComponent: (triggeredReq as any).targetComponent,
        actions: rulePackage.actions,
        components: rulePackage.components,
        triggered: true,
      };

      // 3. validation（失敗時はここで例外がスローされ、buffer/sequence/stage は一切変更されない）
      this.validator.validateActionRequest(triggeredReq.action, tempContext);

      // 4. validation 成功後、正式に buffer から取り出し sequence を確定
      this.takeNextRequest(state, triggeredReq);
      state.nextRequestSeq = (state.nextRequestSeq || 0) + 1;
      const seq = state.nextRequestSeq;
      const actionRequestId = `req-${seq}`;

      const logRecorder = registry.logRecorder;
      if (logRecorder) {
        logRecorder.record({
          type: "requestBuffer.dequeued",
          stateVersion: state.stateVersion ?? state.version ?? 1,
          actionRef: triggeredReq.actionId,
          controller: triggeredReq.controller,
          requestId: actionRequestId,
          speed: isImmediate ? "immediate" : "normal",
        });
      }

      const actionReq: ActionRequest = {
        id: actionRequestId,
        actionId: triggeredReq.actionId,
        controller: triggeredReq.controller,
        keyCards: triggeredReq.keyCards,
        status: "pending",
        sequence: seq,
        action: triggeredReq.action,
        triggered: true,
        source: "requestBuffer",
        sourceEvent: triggeredReq.sourceEvent,
        definitionOwner: triggeredReq.definitionOwner,
        triggerBindings: triggeredReq.triggerBindings,
      };

      if (logRecorder) {
        logRecorder.record({
          type: "request.created",
          stateVersion: state.stateVersion ?? state.version ?? 1,
          requestId: actionReq.id,
          actionRef: actionReq.actionId,
          requester: actionReq.controller,
          controller: actionReq.controller,
          definitionOwner: actionReq.definitionOwner,
          speed: isImmediate ? "immediate" : "normal",
          timing: actionReq.action.request?.timing,
          keyCardIds: actionReq.keyCards?.map((c: any) => c.id).filter(Boolean),
        });
      }

      const context: CommandContext = {
        ...tempContext,
        currentRequest: actionReq,
        sourceEvent: triggeredReq.sourceEvent,
        logRecorder,
      };

      if (isImmediate) {
        if (triggeredReq.action.cost) {
          this.costResolver.pay(triggeredReq.action.cost, context, registry.getEffectInterpreter());
        }
        const resolution = registry.resolveRequest(actionReq, context);
        if (resolution.type === "WAITING_FOR_DECISION") {
          return {
            immediateResolvedCount,
            normalQueuedCount,
            stagedRequests,
            interruptedImmediateResolution: {
              request: resolution.request,
              context: resolution.context!,
              decisionRequest: resolution.decisionRequest,
              continuation: resolution.continuation!,
            },
          };
        }
        immediateResolvedCount++;

        // [5-D-5] 即時誘発を1件解決するごとの勝敗判定（決着したら残りの誘発は処理しない）
        if (options?.isGameFinished?.()) {
          break;
        }
      } else {
        // 通常誘発: stage へ積載（未解決）
        if (!state.stage) state.stage = { requests: [], history: [] };
        if (!state.stage.requests) state.stage.requests = [];
        const depthBefore = state.stage.requests.length;
        state.stage.requests.push(actionReq);
        const depthAfter = state.stage.requests.length;

        if (logRecorder) {
          logRecorder.record({
            type: "stage.pushed",
            stateVersion: state.stateVersion ?? state.version ?? 1,
            requestId: actionReq.id,
            actionRef: actionReq.actionId,
            depthBefore,
            depthAfter,
            topRequestId: actionReq.id,
          });
        }

        state.requestBuffer.history.push({
          actionId: triggeredReq.actionId,
          status: "movedToStage",
          reason: `requestBuffer item moved to stage as ${actionRequestId}`,
          sourceEvent: triggeredReq.sourceEvent,
        });

        normalQueuedCount++;
        stagedRequests.push(actionReq);
        console.log(`[BUFFER-MOVE] 通常誘発アクションをステージへ積載: ${triggeredReq.actionId} (ID: ${actionReq.id}, controller: ${actionReq.controller}, definitionOwner: ${actionReq.definitionOwner})`);
      }

    }

    return {
      immediateResolvedCount,
      normalQueuedCount,
      stagedRequests,
    };
  }
}
