/** 対戦の前に選んだ札を、種類の表（`PreGameCardKinds.ts`）に沿って調べ、足りない分を選び、デッキから取り分ける。 */
import type { FrameSetupDefinition } from "../../domain/regulation/RegulationDefinition";
import type { ComponentDefinition } from "../../domain/rules/RulePackage";
import type { InGameCard } from "./OfficialRegulationMatchSetup";
import {
  getPreGameCardKinds,
  getRequiredCount,
  pickScenarioSelections,
  PreGameCardKind,
  PreGameSeat,
  PreGameSelections,
  PreGameSelectionField,
  SelectionsBySeat,
} from "./PreGameCardKinds";
import {
  reserveCards,
  SelectionValidationResult,
  validateCardSelections,
  validateNoSharedCards,
} from "./PreGameCardSelection";
import type { CardOccurrenceSelection, SimulatorDeckProfile } from "./SimulatorDeckProfileResolver";

/** 選んでよい札と枚数を決めるもの */
export interface PreGameSelectionRules {
  readonly setup: FrameSetupDefinition;
  readonly deckProfile: SimulatorDeckProfile;
  readonly components: readonly ComponentDefinition[];
}

/** 自動で選ぶときに見るもの。相手の札や、シャッフルした山札の並びは入れない */
export interface PreGameSelectionContext extends PreGameSelectionRules {
  readonly matchSeed: number;
}

/** 1人が選んだ1種類の札を調べる */
export function validateKind(
  kind: PreGameCardKind,
  rules: PreGameSelectionRules,
  selections: readonly CardOccurrenceSelection[] | undefined
): SelectionValidationResult {
  return validateCardSelections({
    label: kind.label,
    countField: kind.countField,
    count: getRequiredCount(kind, rules.setup),
    deckProfile: rules.deckProfile,
    selections,
    errorTexts: kind.errorTexts,
    isSelectable: kind.isSelectable && ((candidate) => kind.isSelectable!(candidate, rules.components)),
  });
}

export interface SharedCardError {
  readonly earlierKind: PreGameCardKind;
  readonly errors: readonly string[];
}

/** 1人が選んだ札が、表で前にある種類の札と重なっていないか調べる。重なっていれば、最初の1つを返す */
export function findSharedCards(
  kind: PreGameCardKind & { readonly field: PreGameSelectionField },
  selections: PreGameSelections,
  seat: PreGameSeat
): SharedCardError | undefined {
  const kinds = getPreGameCardKinds();
  for (const earlierKind of kinds.slice(0, kinds.findIndex(({ field }) => field === kind.field))) {
    const { valid, errors } = validateNoSharedCards(
      { label: kind.label, selections: selections[kind.field]?.[seat] },
      { label: earlierKind.label, selections: selections[earlierKind.field]?.[seat] }
    );
    if (!valid) return { earlierKind, errors };
  }
  return undefined;
}

/** 1つの席の1種類を、ほかの種類で選んだ札を避けて、自動で選ぶ */
export function pickKindAutomatically(
  kind: PreGameCardKind & { readonly field: PreGameSelectionField },
  context: PreGameSelectionContext,
  selections: PreGameSelections,
  seat: PreGameSeat
): readonly CardOccurrenceSelection[] {
  const conditions = [kind.isSelectable, kind.isPreferred].filter((isAllowed) => isAllowed !== undefined);
  return kind.pickAutomatically({
    deckProfile: context.deckProfile,
    count: getRequiredCount(kind, context.setup),
    excluded: getPreGameCardKinds()
      .filter(({ field }) => field !== kind.field)
      .flatMap(({ field }) => selections[field]?.[seat] ?? []),
    matchSeed: context.matchSeed,
    seat,
    isSelectable: conditions.length > 0 ? (candidate) => conditions.every((isAllowed) => isAllowed(candidate, context.components)) : undefined,
  });
}

/** 両方の席の札を、全部自動で選ぶ。同じ種なら、いつも同じ札になる */
export function selectPreGameCardsAutomatically(context: PreGameSelectionContext): PreGameSelections {
  const selections: { [F in PreGameSelectionField]?: SelectionsBySeat } = {};
  for (const kind of getPreGameCardKinds()) {
    if (getRequiredCount(kind, context.setup) === 0) continue;
    selections[kind.field] = {
      p1: pickKindAutomatically(kind, context, selections, "p1"),
      p2: pickKindAutomatically(kind, context, selections, "p2"),
    };
  }
  return selections;
}

export interface ReservedPreGameCards {
  readonly reserved: readonly { readonly kind: PreGameCardKind; readonly cards: readonly InGameCard[] }[];
  readonly remainingDeck: InGameCard[];
}

/**
 * 1つの席の選んだ札を調べて、シャッフルの前のデッキから取り分ける。
 * 選ばれていない種類は、表の既定の札を使う。既定がなければ、勝手に選ばずエラーにする。
 */
export function reservePreGameCards(args: {
  readonly rules: PreGameSelectionRules;
  readonly selections: PreGameSelections;
  readonly seat: PreGameSeat;
  readonly rawDeck: readonly InGameCard[];
}): ReservedPreGameCards {
  const { rules, seat } = args;
  const owner = seat === "p1" ? "Player A" : "Player B";
  const kinds = getPreGameCardKinds();

  const selections: { [F in PreGameSelectionField]?: SelectionsBySeat } = {};
  for (const kind of kinds) {
    const chosen = args.selections[kind.field]?.[seat] ?? kind.defaultSelections?.(rules.deckProfile);
    const validation = validateKind(kind, rules, chosen);
    if (!validation.valid) throw new Error(`${owner} の${kind.label}選択エラー: ${validation.errors.join(", ")}`);
    selections[kind.field] = { [seat]: chosen };

    const shared = findSharedCards(kind, selections, seat);
    if (shared) throw new Error(`${owner} の物理カード重複エラー: ${shared.errors.join(", ")}`);
  }

  const { reserved, remainingDeck } = reserveCards(
    args.rawDeck,
    kinds.map(({ field, label }) => ({ label, selections: selections[field]?.[seat] }))
  );
  return { reserved: kinds.map((kind, index) => ({ kind, cards: reserved[index] })), remainingDeck };
}

/** シナリオの1つの席が使う札。選ばれていない種類は、表の既定の札（既定がなければ undefined） */
export function resolveScenarioSelections(
  setup: FrameSetupDefinition,
  deckProfile: SimulatorDeckProfile,
  source: PreGameSelections | undefined,
  seat: PreGameSeat
): readonly { readonly kind: PreGameCardKind; readonly selections?: readonly CardOccurrenceSelection[] }[] {
  const chosen = pickScenarioSelections(source);
  return getPreGameCardKinds()
    .filter((kind) => kind.usedInScenario && getRequiredCount(kind, setup) > 0)
    .map((kind) => ({ kind, selections: chosen[kind.field]?.[seat] ?? kind.defaultSelections?.(deckProfile) }));
}
