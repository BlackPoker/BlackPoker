import { formatCardDisplay } from "../../rules/cardUtils";
import { getCharacterType } from "../../rules/characterUtils";
import { getPresentationRules } from "./PresentationRules";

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
