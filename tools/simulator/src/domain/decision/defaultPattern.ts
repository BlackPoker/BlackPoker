import type { DecisionRequest } from "./DecisionRequest";

/** 今の一番上のままでもよい、墓地の一番上の選び直しか（一番上でないカードを取り出したとき） */
export const isGraveTopReselection = ({ source }: Pick<DecisionRequest, "source">): boolean =>
  source?.type === "ZONE_TOP_SELECTION" && source.reason === "CARD_REMOVED";

/**
 * 選ばないでおくと、どう進むかが決まっている判断の、その選択肢の番号。決まっていない判断なら undefined。
 * - 墓地の一番上の選び直し：今の一番上のまま
 * - 誘発を処理する順番：先に誘発したもの
 */
export const findDefaultPattern = (request: Pick<DecisionRequest, "source">): number | undefined =>
  isGraveTopReselection(request) || request.source?.type === "TRIGGER_ORDER" ? 0 : undefined;
