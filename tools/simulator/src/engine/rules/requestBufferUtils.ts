import { ActionDefinition, TriggeredActionRequest } from "../../domain/rules/RulePackage";

/**
 * タイミングがメインのアクションかどうかを判定します。
 * block / damageJudge はフェーズではなく、メインアクションの起動条件を表す内部タイミング種別です。
 */
function isMainTiming(action: ActionDefinition): boolean {
  const timing = action.request?.timing;
  return timing === "main" || timing === "block" || timing === "damageJudge";
}

/**
 * 公式ルール（source/core/core.rst「誘発アクション処理」）の [5-D-3]・[5-D-6]・[5-D-7]・[5-D-9]。
 * スピードが通常でタイミングがメインの誘発は、ステージが空でなければ破棄します。
 * 破棄したときは、リクエストバッファから取り除き、履歴に理由を残して true を返します。
 */
export function discardIfStageIsOccupied(state: any, request: TriggeredActionRequest, logRecorder?: any): boolean {
  if (request.action.request?.speed === "immediate" || !isMainTiming(request.action)) return false;
  if (!state.stage?.requests?.length) return false;

  const { requests, history } = state.requestBuffer;
  requests.splice(requests.indexOf(request), 1);
  const reason = `5-D-9: main action discarded because the stage is not empty (actionId: ${request.actionId})`;
  history.push({
    actionId: request.actionId,
    status: "discarded",
    reason,
    sourceEvent: request.sourceEvent,
  });
  logRecorder?.record({
    type: "requestBuffer.discarded",
    stateVersion: state.stateVersion ?? state.version ?? 1,
    actionRef: request.actionId,
    controller: request.controller,
    reason,
  });
  console.log(`[TRIGGER-DISCARD] ステージが空でないため、メインの誘発を破棄: ${request.actionId} (コントローラー: ${request.controller})`);
  return true;
}
