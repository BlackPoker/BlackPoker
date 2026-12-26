/** ユニットの、画面に出す見え方。一覧の盤面（UnitCard）と卓（TableUnit）の両方が使う */
export interface UnitAppearance {
  readonly isBulwark: boolean;
  readonly isFaceDown: boolean;
  readonly isDrive: boolean;
  /** 伏せてあり、見ている人には中身が知らされていない */
  readonly isHidden: boolean;
  readonly displaySize: number | string;
  /** 防壁の札の数字。見えなければ空 */
  readonly bulwarkRank: string;
}

export const isBulwarkUnit = (unit: any): boolean => unit.componentId === "character.bulwark" || unit.kind === "防壁";

export function describeUnitAppearance(
  unit: any,
  showCardDetails: boolean,
  isBulwark: boolean = isBulwarkUnit(unit),
  isFaceDown: boolean = unit.face === "down"
): UnitAppearance {
  const isHidden = isFaceDown && !showCardDetails;
  const cards: readonly any[] = Array.isArray(unit.cards) && !isHidden ? unit.cards : [];
  // Engine の calculateUnitSize 結果 (currentSize) や unit.size があれば、それを優先
  const unitSize = unit.currentSize !== undefined ? unit.currentSize : unit.size;
  return {
    isBulwark,
    isFaceDown,
    isDrive: unit.state === "drive",
    isHidden,
    displaySize: unitSize !== undefined ? unitSize : isHidden ? "?" : cards.reduce((sum, c) => sum + (c.value || 0), 0),
    bulwarkRank: cards[0]?.rank || cards[0]?.code || "",
  };
}
