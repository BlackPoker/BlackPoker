import type { InGameCard } from "./OfficialRegulationMatchSetup";
import {
  enumerateCandidates,
  formatCardLabel,
  getSelectionKey,
  PreGameCardCandidate,
  reserveCards,
  SelectionValidationResult,
  toSelection,
  validateCardSelections,
} from "./PreGameCardSelection";
import type { CardOccurrenceSelection, SimulatorDeckProfile } from "./SimulatorDeckProfileResolver";

export type { CardOccurrenceSelection };
export type RareCardCandidate = PreGameCardCandidate;
export { enumerateCandidates, formatCardLabel as formatRareCardLabel };

/** 選んだレアカードが、デッキと必要な枚数に合っているか調べる */
export function validateSelections(
  deckProfile: SimulatorDeckProfile,
  rareCardCount: number,
  selections?: readonly CardOccurrenceSelection[]
): SelectionValidationResult {
  return validateCardSelections({
    label: "レアカード",
    countField: "rareCardCount",
    count: rareCardCount,
    deckProfile,
    selections,
  });
}

/**
 * 選ばれていないときのレアカードを、必要な枚数だけ決める。
 * デッキの既定の札 → Joker → デッキの順。いつも同じ札になる。
 */
export function resolveDefaultRareCardSelections(
  deckProfile: SimulatorDeckProfile,
  rareCardCount: number,
  excluded: readonly CardOccurrenceSelection[] = []
): CardOccurrenceSelection[] {
  if (!Number.isInteger(rareCardCount) || rareCardCount <= 0) return [];

  const candidates = enumerateCandidates(deckProfile);
  const preferred = (deckProfile.defaultRareCardSelections ?? [])
    .map((selection) => candidates.find((c) => c.id === getSelectionKey(selection)))
    .filter((c) => c !== undefined);
  const jokers = candidates.filter((c) => c.suit === "J" || c.rank === "Joker");
  const excludedKeys = new Set(excluded.map(getSelectionKey));
  return [...new Set([...preferred, ...jokers, ...candidates])]
    .filter((c) => !excludedKeys.has(c.id))
    .slice(0, rareCardCount)
    .map(toSelection);
}

/** シャッフルの前に、選んだレアカードをデッキから取り分ける */
export function extractRareCards(
  rawDeck: InGameCard[],
  selections: readonly CardOccurrenceSelection[]
): { rareCards: InGameCard[]; remainingDeck: InGameCard[] } {
  const { reserved, remainingDeck } = reserveCards(
    rawDeck,
    [{ label: "レアカード", selections }],
    "同一の Rare Card が重複して選択されました"
  );
  return { rareCards: reserved[0], remainingDeck };
}

/** レアカードを選ぶときの入口。中身は `PreGameCardSelection.ts` の共通の部品 */
export class RareCardSelectionService {
  public static enumerateCandidates = enumerateCandidates;
  public static validateSelections = validateSelections;
  public static extractRareCards = extractRareCards;
  public static formatRareCardLabel = formatCardLabel;
  public static resolveDefaultRareCardSelections = resolveDefaultRareCardSelections;
}
