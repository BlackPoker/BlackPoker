import { CommandRegistry } from "../../engine/rules/CommandRegistry";
import { GameSession } from "../../engine/session/GameSession";

/**
 * ツイストは、効果を実行するときに、使ったプレイヤーがドライブ状態かチャージ状態かを選ぶ
 * （裁定：もりくま、2026-12-21、#718 のコメント）。試験で、その選択に答えて先へ進める。
 */
type TwistState = "charge" | "drive";

/** 対戦（GameSession）が、ツイストの選択で止まっているとき */
export function chooseTwistState(session: GameSession, state: TwistState) {
  const request = session.pendingDecision!;
  const selectedPatternRef = request.patterns.findIndex(
    (p) => request.catalog.effectSelections[p.effectSelectionRef!]?.selectedValues?.[0] === state
  );
  return session.submitDecision({ decisionId: request.decisionId, stateVersion: request.stateVersion, selectedPatternRef });
}

/** CommandRegistry を直接使う試験で、ツイストの解決が選択で止まったとき */
export function resumeTwist(registry: CommandRegistry, waiting: any, state: TwistState) {
  if (waiting?.type !== "WAITING_FOR_DECISION") throw new Error(`ツイストの選択で止まっていない: ${waiting?.type}`);
  return registry.resumeRequest(waiting.request, waiting.continuation, [state], waiting.context);
}
