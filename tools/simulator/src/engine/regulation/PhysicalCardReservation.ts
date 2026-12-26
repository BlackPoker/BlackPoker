import type { InGameCard } from "./OfficialRegulationMatchSetup";
import {
  formatCardLabel,
  reserveCards,
  SelectionErrorTexts,
  SelectionValidationResult,
  validateCardSelections,
  validateNoSharedCards,
} from "./PreGameCardSelection";
import type { CardOccurrenceSelection, SimulatorDeckProfile } from "./SimulatorDeckProfileResolver";
import { cardRefText } from "../rules/cardUtils";

export type ReservationValidationResult = SelectionValidationResult;

export interface PlayerPreShuffleSelections {
  readonly scenarioHand?: readonly CardOccurrenceSelection[];
  readonly rareCards?: readonly CardOccurrenceSelection[];
}

export interface PreShuffleReservationOutcome {
  readonly reservedScenarioHandCards: InGameCard[];
  readonly reservedRareCards: InGameCard[];
  readonly remainingDeck: InGameCard[];
}

/** シナリオ手札が正しくないときの文 */
export const SCENARIO_HAND_ERROR_TEXTS: SelectionErrorTexts = {
  wrongCount: (required, actual) =>
    `シナリオ手札の枚数が一致しません: 要求 ${required} 枚に対し ${actual} 枚指定されています。`,
  badOccurrence: (index, occurrence) => `不正な occurrence です (index ${index}): ${occurrence}`,
  duplicated: (s) =>
    `同一のカードがシナリオ手札内で重複して選択されています: ${formatCardLabel(s.suit, s.rank, s.occurrence ?? 0)}`,
  notInDeck: (s, copies) =>
    copies === 0
      ? `デッキ内に存在しないカードが指定されています: ${cardRefText(s)}`
      : `指定された occurrence (#${(s.occurrence ?? 0) + 1}) はデッキ内の枚数 (${copies}枚) を超えています: ${cardRefText(s)}`,
};

/** シナリオ手札とレアカードを、前からの名前で調べて取り分ける入口。中身は `PreGameCardSelection.ts` の共通の部品 */
export class PhysicalCardReservation {
  /** 選んだシナリオ手札が、デッキと必要な枚数に合っているか調べる */
  public static validateScenarioHandSelections(
    deckProfile: SimulatorDeckProfile,
    scenarioHandCount: number,
    selections?: readonly CardOccurrenceSelection[]
  ): ReservationValidationResult {
    return validateCardSelections({
      label: "シナリオ手札",
      countField: "scenarioHandCount",
      count: scenarioHandCount,
      deckProfile,
      selections,
      errorTexts: SCENARIO_HAND_ERROR_TEXTS,
    });
  }

  /** シナリオ手札とレアカードで、同じ物理カードを選んでいないか調べる */
  public static validateMutualExclusion(
    scenarioHand?: readonly CardOccurrenceSelection[],
    rareCards?: readonly CardOccurrenceSelection[]
  ): ReservationValidationResult {
    return validateNoSharedCards(
      { label: "シナリオ手札", selections: scenarioHand },
      { label: "レアカード", selections: rareCards }
    );
  }

  /** シャッフルの前に、シナリオ手札とレアカードをデッキからまとめて取り分ける */
  public static extractReservations(
    rawDeck: InGameCard[],
    selections: PlayerPreShuffleSelections
  ): PreShuffleReservationOutcome {
    const { reserved, remainingDeck } = reserveCards(rawDeck, [
      { label: "シナリオ手札", selections: selections.scenarioHand },
      { label: "レアカード", selections: selections.rareCards },
    ]);
    return { reservedScenarioHandCards: reserved[0], reservedRareCards: reserved[1], remainingDeck };
  }
}

export const validateScenarioHandSelections = PhysicalCardReservation.validateScenarioHandSelections;
export const validateMutualExclusion = PhysicalCardReservation.validateMutualExclusion;
export const extractReservations = PhysicalCardReservation.extractReservations;
