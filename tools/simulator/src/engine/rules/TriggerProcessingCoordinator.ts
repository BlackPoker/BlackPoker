import { CommandContext, CommandRegistry } from "./CommandRegistry";
import { ActionRequest, RequestBuffer, RulePackage, TriggeredActionRequest, TriggerGroup } from "../../domain/rules/RulePackage";
import { ActionRequestValidator } from "./ActionRequestValidator";
import { CostResolver } from "./CostResolver";
import { getRequestKeyCards } from "./keyCardUtils";
import { discardIfStageIsOccupied, isMainTiming, pushRequestToStage } from "./requestBufferUtils";
import { distinctTriggers } from "./triggerOrder";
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
  /** 次に処理するものを、そのコントローラーが選ぶのを待って止まったときの、選べる誘発（先に誘発した順）。選んだものを chosenTriggerId で渡して続ける */
  readonly orderChoices?: readonly TriggeredActionRequest[];
}

export interface TriggerProcessingOptions {
  readonly isGameFinished?: () => boolean;
  /** 同じ組の誘発が2つ以上あるとき、どれから処理するかを聞く（[5-D-2]）。省くと、先に誘発したものから処理する */
  readonly asksOrder?: boolean;
  /** 前に止まったときに選ばれた誘発の id。これを初めに処理する */
  readonly chosenTriggerId?: string;
}

/** 誘発したリクエストの、処理の組（[5-5]・[5-6]・[5-10]・[5-11] のどれを、だれの分として行うか） */
function groupOf({ action, controller }: TriggeredActionRequest): TriggerGroup {
  return {
    speed: action.request?.speed === "immediate" ? "immediate" : "normal",
    controller,
    timing: isMainTiming(action) ? "main" : "quick",
  };
}

/**
 * 組を調べる順番（source/core/triggerflow.puml）。current は、今処理している組（なければ、誘発チェックの始め）。
 * 今のプレイヤーの分を全部終えてから、次のプレイヤーへ移る。全員を見終わったら、ターンプレイヤーに戻って残りを見て、
 * そのスピードがなくなったら、もう一方のスピードに移る。
 */
function listGroups(turnPlayer: string, allPlayerIds: readonly string[], current?: TriggerGroup): TriggerGroup[] {
  const start = Math.max(allPlayerIds.indexOf(turnPlayer), 0);
  const players = [...allPlayerIds.slice(start), ...allPlayerIds.slice(0, start)];
  const groups = (speed: TriggerGroup["speed"], controllers: readonly string[]) =>
    controllers.flatMap((controller) => (["main", "quick"] as const).map((timing) => ({ speed, controller, timing })));

  if (!current) return [...groups("immediate", players), ...groups("normal", players)];
  const { speed, controller } = current;
  return [
    current,
    ...groups(speed, players.slice(Math.max(players.indexOf(controller), 0))), // [5-4]・[5-9] のくり返しと、その後の人
    ...groups(speed, players), // [5-3]・[5-8] に戻る
    ...groups(speed === "immediate" ? "normal" : "immediate", players),
  ];
}

/**
 * 公式の誘発チェック（source/core/core.rst）に従い、リクエストバッファ内の誘発リクエストを順番に処理するコーディネーター。
 */
export class TriggerProcessingCoordinator {
  private validator = new ActionRequestValidator();
  private costResolver = new CostResolver();

  /**
   * 誘発リクエストを処理する順に並べる比較関数。current は、今処理している組。
   * 同じ組の中は、誘発した順（[5-D-2] で対象プレイヤーに聞くときの、選択肢の順になる）。
   */
  static compareRequests(
    a: TriggeredActionRequest,
    b: TriggeredActionRequest,
    turnPlayer: PlayerKey,
    allPlayerIds: PlayerKey[],
    current?: TriggerGroup
  ): number {
    const groups = listGroups(turnPlayer, allPlayerIds, current);
    const rank = (request: TriggeredActionRequest) => {
      const own = groupOf(request);
      return groups.findIndex((g) => g.speed === own.speed && g.controller === own.controller && g.timing === own.timing);
    };
    return rank(a) - rank(b) || (a.sequence || 0) - (b.sequence || 0);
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
      TriggerProcessingCoordinator.compareRequests(a, b, turnPlayer, allPlayerIds, requestBuffer.current)
    );

    return sorted[0];
  }

  /** first と同じ組の誘発から、対象プレイヤーが次に処理するものとして選べるもの（[5-D-2]）。first が先頭 */
  private listOrderChoices(state: any, first: TriggeredActionRequest): TriggeredActionRequest[] {
    const { speed, controller, timing } = groupOf(first);
    const sameGroup = (state.requestBuffer as RequestBuffer).requests.filter((r) => {
      const own = groupOf(r);
      return own.speed === speed && own.controller === controller && own.timing === timing;
    });
    return distinctTriggers(sameGroup.sort((a, b) => (a.sequence || 0) - (b.sequence || 0)));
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
   * リクエストバッファ内の全誘発リクエストを、公式の誘発チェックの順番で処理します。
   * validation 成功確認後に buffer 削除 & sequence 確定 & stage 積載/即時解決を行い、
   * validation 失敗時は buffer や sequence を破壊しません。
   * - immediate: stage を経由せず、ほかのアクションと同じ resolveRequest で解決（コアフロー[5-D-4]）。
   *   効果の途中で選択が必要になったら interruptedImmediateResolution を返して止まる。
   *   残りの誘発リクエストはバッファに残り、続きが解決した後の次の呼び出しで、今の組（requestBuffer.current）から処理する
   * - normal: stage へ積載 (未解決)
   *
   * options.asksOrder のとき、今の組に、区別のつく誘発が2つ以上あれば、orderChoices を返して止まります（コアフロー[5-D-2]）。
   *
   * options.isGameFinished を渡すと、即時誘発を1件解決するごとに勝敗を確認し（コアフロー[5-D-5]）、
   * 決着していれば残りの誘発リクエストを処理せずに戻ります。
   */
  processPendingTriggers(
    state: any,
    rulePackage: RulePackage,
    registry: CommandRegistry,
    options: TriggerProcessingOptions = {}
  ): TriggerProcessingResult {
    let immediateResolvedCount = 0;
    let normalQueuedCount = 0;
    const stagedRequests: ActionRequest[] = [];

    while (state.requestBuffer && state.requestBuffer.requests && state.requestBuffer.requests.length > 0) {
      // 保留中の Grave TOP 選択が存在する場合は、後続の誘発処理へ進む前に意思決定を待つ
      if (state.pendingGraveTopSelections && state.pendingGraveTopSelections.length > 0) {
        break;
      }

      // [5-1] 「自分の表切札に「内乱」があり」のような条件は、ここでもう一度見る（効果の途中で裏になっていれば、誘発しない）
      registry.triggerResolver.confirmHeld({ state, playerKey: state.turnPlayer, components: rulePackage.components, logRecorder: registry.logRecorder });

      // 1. 最優先候補を peek（バッファはまだ破壊しない）
      const firstReq = this.peekNextRequest(state);
      if (!firstReq) break;
      if (discardIfStageIsOccupied(state, firstReq, registry.logRecorder)) continue;

      // [5-D-2] どのリクエストを取り出すかは、対象プレイヤーが決める
      const orderChoices = options.asksOrder ? this.listOrderChoices(state, firstReq) : [firstReq];
      const chosenReq = orderChoices.find((r) => r.id === options.chosenTriggerId);
      if (orderChoices.length > 1 && !chosenReq) {
        return { immediateResolvedCount, normalQueuedCount, stagedRequests, orderChoices };
      }
      const triggeredReq = chosenReq ?? firstReq;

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
      state.requestBuffer.current = groupOf(triggeredReq);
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
        if (options.isGameFinished?.()) {
          break;
        }
      } else {
        // 通常誘発: stage へ積載（未解決）
        pushRequestToStage(state, actionReq, logRecorder);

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

    // 誘発チェックが終わったら、次は始めの組から
    if (state.requestBuffer?.current && state.requestBuffer.requests.length === 0) delete state.requestBuffer.current;

    return {
      immediateResolvedCount,
      normalQueuedCount,
      stagedRequests,
    };
  }
}
