import type { ActionRequest } from "../../../domain/rules/RulePackage";
import { hideUnitIds } from "../../decision/hiddenNames";
import type { GameSession } from "../GameSession";

/**
 * コストやキーカードで誘発したものを先に処理する間、待っている直接リクエスト。なければ undefined。
 * この間、リクエストはステージ（state.stage）にない。画面のステージの所に出すためのもので、AI の観測には入れない。
 * ステージのリクエストと同じように、viewer から見えないユニットの ID は付け替える。
 */
export function waitingRequestFor(session: GameSession | null | undefined, viewer: string): ActionRequest | undefined {
  return session?.waitingRequest && hideUnitIds(session.waitingRequest, session.state, viewer);
}
