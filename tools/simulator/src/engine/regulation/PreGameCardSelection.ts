/**
 * 対戦の前に、デッキから選んで取り分ける札の、共通の部品（候補を並べる、調べる、取り出す、自動で選ぶ）。
 *
 * どの種類（レアカード、シナリオ手札など）にも同じように使う。種類ごとの違いは `PreGameCardKinds.ts` の表に書く。
 */
import { deriveSeed, shuffleDeterministic } from "../random/DeterministicShuffle";
import { SeededRandom } from "../random/RandomSource";
import { rankToValue } from "../rules/cardUtils";
import type { InGameCard } from "./OfficialRegulationMatchSetup";
import type { CardOccurrenceSelection, SimulatorDeckProfile } from "./SimulatorDeckProfileResolver";

/** 選べる札の候補。同じスート・同じランクの札（Joker など）は occurrence（0, 1, ...）で見分ける */
export interface PreGameCardCandidate {
  readonly id: string;
  readonly suit: "S" | "H" | "D" | "C" | "J";
  readonly rank: string;
  readonly value: number;
  readonly occurrence: number;
  readonly displayLabel: string;
}

export interface SelectionValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

const SUIT_SYMBOLS: Record<string, string> = { S: "♠", H: "♥", D: "♦", C: "♣" };

/** 札の表示名。2枚目からは「(#2)」を付ける */
export function formatCardLabel(suit: string, rank: string, occurrence: number = 0): string {
  const suffix = occurrence > 0 ? ` (#${occurrence + 1})` : "";
  if (suit === "J" || rank === "Joker") return `Joker${suffix}`;
  return `${SUIT_SYMBOLS[suit] ?? "★"}${rank}${suffix}`;
}

/** 物理カード1枚を見分けるキー（候補の id と同じ） */
export function getSelectionKey(selection: CardOccurrenceSelection): string {
  return `${selection.suit}-${selection.rank}-${selection.occurrence ?? 0}`;
}

export function toSelection({ suit, rank, occurrence }: PreGameCardCandidate): CardOccurrenceSelection {
  return { suit, rank, occurrence };
}

/** 並んだ札に、同じ札の何枚目か（occurrence）を付ける */
function withOccurrences<T extends { readonly suit: string; readonly rank: string }>(
  cards: readonly T[]
): { readonly card: T; readonly occurrence: number }[] {
  const counts = new Map<string, number>();
  return cards.map((card) => {
    const key = `${card.suit}-${card.rank}`;
    const occurrence = counts.get(key) ?? 0;
    counts.set(key, occurrence + 1);
    return { card, occurrence };
  });
}

/** デッキの札を、デッキの順に、選べる候補として並べる */
export function enumerateCandidates(deckProfile: SimulatorDeckProfile): readonly PreGameCardCandidate[] {
  return withOccurrences(deckProfile.cards).map(({ card, occurrence }) => ({
    id: getSelectionKey({ suit: card.suit, rank: card.rank, occurrence }),
    suit: card.suit,
    rank: card.rank,
    value: card.value !== undefined ? card.value : rankToValue(card.rank),
    occurrence,
    displayLabel: formatCardLabel(card.suit, card.rank, occurrence),
  }));
}

/** 選んだ札が正しくないときの文 */
export interface SelectionErrorTexts {
  readonly wrongCount: (required: number, actual: number) => string;
  readonly badOccurrence: (index: number, occurrence: unknown) => string;
  readonly duplicated: (selection: CardOccurrenceSelection) => string;
  readonly notInDeck: (selection: CardOccurrenceSelection, copiesInDeck: number) => string;
}

const labelOf = (s: CardOccurrenceSelection) => formatCardLabel(s.suit, s.rank, s.occurrence ?? 0);

function defaultErrorTexts(label: string): SelectionErrorTexts {
  return {
    wrongCount: (required, actual) => `${label}の指定件数 (${actual}) が必要件数 (${required}) と一致しません。`,
    badOccurrence: (index, occurrence) => `インデックス ${index} の occurrence が不正です: ${occurrence}`,
    duplicated: (s) => `同一の${label}が重複して選択されています: ${getSelectionKey(s)}`,
    notInDeck: (s) => `指定された${label} (${labelOf(s)}) はデッキ内に存在しません。`,
  };
}

/** 1人が選んだ1種類の札を調べる。間違いは全部返す */
export function validateCardSelections(args: {
  readonly label: string;
  /** フレームの定義での、枚数の項目名（枚数そのものが正しくないときの文に使う） */
  readonly countField: string;
  readonly count: number;
  readonly deckProfile: SimulatorDeckProfile;
  readonly selections?: readonly CardOccurrenceSelection[];
  readonly errorTexts?: SelectionErrorTexts;
  /** 使ってよい札。書かなければデッキのどの札でもよい */
  readonly isSelectable?: (candidate: PreGameCardCandidate) => boolean;
}): SelectionValidationResult {
  const { label, count, selections, isSelectable } = args;
  const fail = (error: string) => ({ valid: false, errors: [error] });

  if (!Number.isInteger(count) || count < 0) return fail(`不正な ${args.countField} です: ${count}`);
  if (count === 0) {
    return selections?.length > 0
      ? fail(`${label}が不要な環境ですが、選択が指定されています。`)
      : { valid: true, errors: [] };
  }
  if (!Array.isArray(selections)) return fail(`${label}が選択されていません。`);

  const texts = args.errorTexts ?? defaultErrorTexts(label);
  const errors: string[] = [];
  if (selections.length !== count) errors.push(texts.wrongCount(count, selections.length));

  const candidates = new Map(enumerateCandidates(args.deckProfile).map((c) => [c.id, c]));
  const seen = new Set<string>();
  selections.forEach((selection, index) => {
    if (!selection || typeof selection !== "object") {
      errors.push(`インデックス ${index} の選択形式が不正です。`);
      return;
    }
    if (!["S", "H", "D", "C", "J"].includes(selection.suit)) {
      errors.push(`インデックス ${index} のスートが不正です: "${selection.suit}"`);
    }
    if (typeof selection.rank !== "string" || selection.rank.trim() === "") {
      errors.push(`インデックス ${index} のランクが不正です: "${selection.rank}"`);
    }
    const occurrence = selection.occurrence ?? 0;
    if (!Number.isInteger(occurrence) || occurrence < 0) {
      errors.push(texts.badOccurrence(index, occurrence));
      return;
    }

    const key = getSelectionKey(selection);
    if (seen.has(key)) errors.push(texts.duplicated(selection));
    seen.add(key);

    const candidate = candidates.get(key);
    if (!candidate) {
      const copies = args.deckProfile.cards.filter((c) => c.suit === selection.suit && c.rank === selection.rank);
      errors.push(texts.notInDeck(selection, copies.length));
    } else if (isSelectable && !isSelectable(candidate)) {
      errors.push(`${label}に使えないカードが指定されています: ${candidate.displayLabel}`);
    }
  });
  return { valid: errors.length === 0, errors };
}

interface LabeledSelections {
  readonly label: string;
  readonly selections?: readonly CardOccurrenceSelection[];
}

/** 同じ物理カードを、2つの種類で選んでいないか調べる */
export function validateNoSharedCards(a: LabeledSelections, b: LabeledSelections): SelectionValidationResult {
  const used = new Set((a.selections ?? []).map(getSelectionKey));
  const errors = (b.selections ?? [])
    .filter((selection) => used.has(getSelectionKey(selection)))
    .map((s) => `${a.label}と${b.label}で同一の物理カードが重複して選択されています: ${labelOf(s)}`);
  return { valid: errors.length === 0, errors };
}

/**
 * シャッフルの前に、選んだ札をデッキから取り分ける（公式ルール第9.1.2版 8.3.1.3）。
 * 残りの札は、デッキの順のまま。選んだ札は、組ごとに、選んだ順で返す。
 */
export function reserveCards(
  deck: readonly InGameCard[],
  groups: readonly LabeledSelections[],
  duplicatedText = "同一の物理カードが重複して選択されました"
): { readonly reserved: InGameCard[][]; readonly remainingDeck: InGameCard[] } {
  const cardsByKey = new Map(
    withOccurrences(deck).map(({ card, occurrence }) => [`${card.suit}-${card.rank}-${occurrence}`, card])
  );
  const taken = new Set<InGameCard>();
  const reserved = groups.map(({ label, selections }) =>
    (selections ?? []).map((selection) => {
      const card = cardsByKey.get(getSelectionKey(selection));
      if (!card) throw new Error(`指定された${label} (${labelOf(selection)}) がデッキ内に見つかりません`);
      if (taken.has(card)) throw new Error(`${duplicatedText}: ${card.id}`);
      taken.add(card);
      return card;
    })
  );
  return { reserved, remainingDeck: deck.filter((card) => !taken.has(card)) };
}

/** 自動で選ぶときに渡すもの */
export interface AutomaticPickArgs {
  readonly deckProfile: SimulatorDeckProfile;
  readonly count: number;
  /** 同じ席が、ほかの種類で先に選んだ札 */
  readonly excluded: readonly CardOccurrenceSelection[];
  readonly matchSeed: number;
  readonly seat: "p1" | "p2";
  readonly isSelectable?: (candidate: PreGameCardCandidate) => boolean;
}

/**
 * 対戦の種から、いつも同じ札を自動で選ぶ。
 * 山札のシャッフルとは別の乱数の列（`seedLabel`）を使うので、山札の並びは変わらない。
 */
export function pickBySeed(
  args: AutomaticPickArgs & { readonly label: string; readonly seedLabel: string }
): readonly CardOccurrenceSelection[] {
  const { deckProfile, count, isSelectable } = args;
  if (count <= 0) return [];

  const excluded = new Set(args.excluded.map(getSelectionKey));
  const available = enumerateCandidates(deckProfile).filter(
    (c) => !excluded.has(c.id) && (!isSelectable || isSelectable(c))
  );
  if (available.length < count) {
    throw new Error(`利用可能な候補カード数 (${available.length}) が必要${args.label}数 (${count}) 未満です`);
  }
  const rng = new SeededRandom(deriveSeed(args.matchSeed, `${args.seat}-${args.seedLabel}`));
  return shuffleDeterministic(available, rng).slice(0, count).map(toSelection);
}
