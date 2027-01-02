import type { DecisionResponse } from "../../domain/decision/DecisionResponse";
import type { GameSession } from "../../engine/session/GameSession";

/**
 * 画面に出ている判断に、まだ答えられるか。
 * エンジンは、手を受け取ると盤面の版を進めてから効果を動かす。その途中で例外が出ると、同じ判断にはもう答えられず、対戦は止まる。
 */
export function canStillAnswer(session: GameSession | null, decision: Pick<DecisionResponse, "stateVersion">): boolean {
  return session?.stateVersion === decision.stateVersion;
}
