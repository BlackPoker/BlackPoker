import { formatCardDisplay } from "../../rules/cardUtils";
import { getCharacterType } from "../../rules/characterUtils";
import { getPresentationRules } from "./PresentationRules";

export interface PaidCounts {
  readonly discardedCardIds?: readonly string[];
  readonly drivenBulwarkUnitIds?: readonly string[];
  readonly sacrificedUnitIds?: readonly string[];
  readonly lifeCount?: number;
}

/**
 * コストの文の印を、払う数だけ並べる（例: 2体を墓地へ送るなら "$S (…)" → "$SS (…)"）。画面に出すときにだけ使う。
 * 文そのものを変えない理由は、下の nameSacrificedUnits と同じ。
 */
export function repeatCostMarks(summary: string, paid: PaidCounts | undefined): string {
  const counts: Record<string, number | undefined> = { D: paid?.discardedCardIds?.length, B: paid?.drivenBulwarkUnitIds?.length, S: paid?.sacrificedUnitIds?.length, L: paid?.lifeCount };
  return summary.replace(/\$([DBSL])(?= \()/g, (_, mark: string) => "$" + mark.repeat(counts[mark] || 1));
}

/**
 * コストの文の「$S (一般兵 墓地)」に、どの兵士かが分かる札を添える（例: "$S (一般兵 ♡6 墓地)"）。画面に出すときにだけ使う。
 * 文そのものは、保存した対戦の盤面や AI の診断データに残っていて、後で比べるので、作る所（CostPaymentEnumerator）では変えない。
 *
 * 払った後の文は相手にも見える。兵士は表で場にいたので札を書き、伏せてある防壁と、何か分からないユニットは、名前だけのままにする。
 * 払う人が選んでいるとき（isPayer）は、自分の防壁なので、防壁の札も書く（例: "$S (防壁① ♡7 墓地)"）。
 * unitIds の並びは、文の中の名前の並びと同じ。units は、そのユニットを探す所（払う前は場、払った後は墓地）。
 */
export function nameSacrificedUnits(summary: string, unitIds: readonly string[], units: readonly any[], isPayer = false): string {
  return summary.replace(/(\$S \()([^)]*)( 墓地\))/, (_, start: string, names: string, end: string) =>
    start + names.split(", ").map((name, i) => {
      const unit = units.find((u) => u?.unitId === unitIds[i]);
      const cards = isPayer || getCharacterType(unit, getPresentationRules().components) === "soldier" ? (unit?.cards ?? []).map(formatCardDisplay) : [];
      return [name, cards.join("+")].filter(Boolean).join(" ");
    }).join(", ") + end);
}
