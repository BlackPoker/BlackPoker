/**
 * ユニットとフォグの新しい ID を、対戦の中の通し番号で作る（例: unit-p1-12、fog-p2-13）。
 *
 * 札の ID（マークと数字が入っている）とコンポーネントの ID は入れない。伏せたユニットの中身が、ID から読めてしまうため（#718）。
 * 番号は盤面（state.nextUnitSeq）が持つので、保存して再開しても続きから数え、同じ対戦をやり直せば同じ ID になる。
 */
export function createUnitId(state: any, playerKey: string, kind: "unit" | "fog" = "unit"): string {
  state.nextUnitSeq = (state.nextUnitSeq ?? 0) + 1;
  return `${kind}-${playerKey}-${state.nextUnitSeq}`;
}
