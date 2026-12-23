import type { ActionRequest } from "../../../domain/rules/RulePackage";
import { hideUnitIds } from "../../decision/hiddenNames";
import { nameSacrificedUnits } from "./costNames";
import type { GameSession } from "../GameSession";

/** 払ったコストの S に、どの兵士かが分かる札を添える。払ったユニットは、もう場にいないので、墓地から引く */
function withSacrificedNames(request: ActionRequest, state: any): ActionRequest {
  const { selectedCostPayment, paidCostSummary } = request;
  if (!selectedCostPayment?.sacrificedUnitIds?.length || !paidCostSummary) return request;
  const units = state?.players?.[request.controller]?.grave ?? [];
  return { ...request, paidCostSummary: nameSacrificedUnits(paidCostSummary, selectedCostPayment.sacrificedUnitIds, units) };
}

/** 画面のステージの所に出すリクエスト。viewer から見えないユニットの ID は付け替える */
export function stageRequestsFor(state: any, viewer: string): ActionRequest[] {
  const requests: ActionRequest[] = state?.stage?.requests ?? [];
  return hideUnitIds(requests.map((request) => withSacrificedNames(request, state)), state, viewer);
}

/**
 * コストやキーカードで誘発したものを先に処理する間、待っている直接リクエスト。なければ undefined。
 * この間、リクエストはステージ（state.stage）にない。画面のステージの所に出すためのもので、AI の観測には入れない。
 * ステージのリクエストと同じように、viewer から見えないユニットの ID は付け替える。
 */
export function waitingRequestFor(session: GameSession | null | undefined, viewer: string): ActionRequest | undefined {
  return session?.waitingRequest && hideUnitIds(withSacrificedNames(session.waitingRequest, session.state), session.state, viewer);
}
