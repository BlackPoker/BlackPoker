import type { PlayerKey } from "../../domain/decision/DecisionSource";
import type { ReplayExecutedDecision } from "../../engine/replay/ReplayReconstructionService";
import { nameJoker } from "../../engine/rules/cardUtils";
import { describeDecisionKind } from "../decision/decisionKinds";

/**
 * 再生の画面で、直前の判断として出す文。パスと、リクエストしたアクションの名前は、2人とも知っている。
 * 効果の選択の文には、選んだ札の名前が入る（防壁設置で伏せた札など）ので、選んだ人の視点でだけ出し、相手には何の選択かだけを出す。
 */
export function describeReplayedDecision({ entry, request }: ReplayExecutedDecision, viewer: PlayerKey): string | undefined {
  const ref = entry.response.selectedPatternRef;
  // ブロックの割り当てが多いときは、選択肢が並んでいないので、選んだものだけを作る
  const streamed = request.patterns?.length ? undefined : request.blockAssignmentStream?.instantiatePatternAt(ref);
  const pattern = streamed?.pattern ?? request.patterns?.[ref];
  switch (pattern?.kind) {
    case undefined:
      return undefined;
    case "PASS":
      return "パス";
    case "ACTION":
      return request.catalog?.actions?.[pattern.actionSelectionRef!]?.actionName ?? "アクション";
    case "EFFECT_SELECTION":
      if (request.playerId !== viewer) return describeDecisionKind(request).sheetTitle;
      return nameJoker((streamed?.effectSelection ?? request.catalog?.effectSelections?.[pattern.effectSelectionRef!])?.summary || "効果解決", "★J");
    default:
      return pattern?.kind;
  }
}
