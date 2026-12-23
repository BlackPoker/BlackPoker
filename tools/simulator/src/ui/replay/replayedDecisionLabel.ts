import type { PlayerKey } from "../../domain/decision/DecisionSource";
import type { ReplayExecutedDecision } from "../../engine/replay/ReplayReconstructionService";
import { describeDecisionKind } from "../decision/decisionKinds";

/**
 * 再生の画面で、直前の判断として出す文。パスと、リクエストしたアクションの名前は、2人とも知っている。
 * 効果の選択の文には、選んだ札の名前が入る（防壁設置で伏せた札など）ので、選んだ人の視点でだけ出し、相手には何の選択かだけを出す。
 */
export function describeReplayedDecision({ entry, request }: ReplayExecutedDecision, viewer: PlayerKey): string | undefined {
  const pattern = request.patterns?.[entry.response.selectedPatternRef];
  switch (pattern?.kind) {
    case undefined:
      return undefined;
    case "PASS":
      return "パス";
    case "ACTION":
      return request.catalog?.actions?.[pattern.actionSelectionRef!]?.actionName ?? "アクション";
    case "EFFECT_SELECTION":
      if (request.playerId !== viewer) return describeDecisionKind(request).sheetTitle;
      return request.catalog?.effectSelections?.[pattern.effectSelectionRef!]?.summary || "効果解決";
    default:
      return pattern?.kind;
  }
}
