/** 対戦の前に札を選ぶ画面の、種類ごとの文と色。種類そのもの（枚数・置き場・使ってよい札）は `PreGameCardKinds.ts` の表。 */
import {
  getPreGameCardKinds,
  PreGameCardKind,
  PreGameSelectionField,
  PreGameSelections,
  SelectionsBySeat,
} from "../../engine/regulation/PreGameCardKinds";

export interface PreGameCardPanelStyle {
  /** data-testid の頭に付ける名前 */
  readonly testId: string;
  readonly proceedTestId: string;
  readonly icon: string;
  /** 「…をn枚選んでください」の「…」 */
  readonly purpose: string;
  /** 選び終わったあとに出す、札の扱いの説明 */
  readonly afterConfirmed: string;
  /** Player A が選び終わって、隠したものの名前 */
  readonly protectedName: string;
  /** 使ってよいが勧めない札（`isPreferred` でないもの）を、分けて並べる所の見出し */
  readonly otherCardsTitle?: string;
  /** 足りないときに出す案内 */
  readonly hint: (selected: number, required: number) => string | undefined;
  readonly colors: {
    readonly card: string;
    readonly line: string;
    readonly row: string;
    readonly heading: string;
    readonly strong: string;
    readonly sub: string;
    readonly note: string;
  };
}

/**
 * 書いた順に画面に並べる。上の種類を選び終わるまで、下の種類は選べない。
 * 順は、公式の始め方の順（エクストラなら、切札 → シナリオ手札 → レアカード。`tools/actionlist/original/frame.yaml`）。
 */
export const PRE_GAME_CARD_PANELS: Record<PreGameSelectionField, PreGameCardPanelStyle> = {
  trumpSelections: {
    testId: "trump",
    proceedTestId: "proceed-p2-trump-button",
    icon: "👑",
    purpose: "切札として伏せるカード",
    afterConfirmed: "2枚とも伏せて始まり、先攻が決まった後に1枚を選んで表にします",
    protectedName: "切札",
    otherCardsTitle: "ほかのカード（表にしても、能力もアクションもない「未割当の切札」になります）",
    hint: (selected, required) => (selected < required ? `（あと ${required - selected} 枚選択してください）` : undefined),
    colors: {
      card: "border-amber-300 bg-amber-50",
      line: "border-amber-200",
      row: "bg-white border border-amber-200",
      heading: "text-amber-950",
      strong: "text-amber-700",
      sub: "text-amber-700",
      note: "text-amber-900",
    },
  },
  scenarioHandSelections: {
    testId: "scenario",
    proceedTestId: "proceed-p2-scenario-button",
    icon: "📜",
    purpose: "最初の手札に入れるカード",
    afterConfirmed: "ゲーム開始時に最初の手札へ入ります",
    protectedName: "シナリオ手札",
    hint: (selected, required) => (selected < required ? `（あと ${required - selected} 枚選択してください）` : undefined),
    colors: {
      card: "border-blue-300 bg-blue-50",
      line: "border-blue-200",
      row: "bg-white border border-blue-200",
      heading: "text-blue-950",
      strong: "text-blue-700",
      sub: "text-blue-600",
      note: "text-blue-800",
    },
  },
  rareCardSelections: {
    testId: "rare",
    proceedTestId: "proceed-p2-button",
    icon: "🎴",
    purpose: "レアカードとして伏せるカード",
    afterConfirmed: "伏せられた状態でゲームが開始されます",
    protectedName: "レアカード選択",
    hint: (selected) => (selected === 0 ? "（カードをクリックして選択）" : undefined),
    colors: {
      card: "border-emerald-300 bg-emerald-50",
      line: "border-emerald-200",
      row: "bg-white border border-emerald-200",
      heading: "text-emerald-950",
      strong: "text-emerald-700",
      sub: "text-emerald-600",
      note: "text-emerald-800",
    },
  },
};

/** 種類を、画面に並べる順で返す */
export function getPanelKinds(): readonly (PreGameCardKind & { readonly field: PreGameSelectionField })[] {
  const order = Object.keys(PRE_GAME_CARD_PANELS);
  return [...getPreGameCardKinds()].sort((a, b) => order.indexOf(a.field) - order.indexOf(b.field));
}

/** 種類ごとの、選んだ札・確定・選び直しの props（`confirmedRareCardSelections` など）。名前は表の `field` から決まる */
export type PreGameSelectionProps = {
  readonly [F in PreGameSelectionField as `confirmed${Capitalize<F>}`]?: SelectionsBySeat;
} & {
  readonly [F in PreGameSelectionField as `onConfirm${Capitalize<F>}`]?: (selections: SelectionsBySeat) => void;
} & {
  readonly [F in PreGameSelectionField as `onReset${Capitalize<F>}`]?: () => void;
};

const capitalize = (field: PreGameSelectionField) => `${field[0].toUpperCase()}${field.slice(1)}`;

/** 選んだ札の値1つから、種類ごとの props を作る */
export function toPreGameSelectionProps(
  selections: PreGameSelections,
  update: (change: (current: PreGameSelections) => PreGameSelections) => void
): PreGameSelectionProps {
  return Object.assign(
    {},
    ...getPreGameCardKinds().map(({ field }) => {
      const set = (chosen: SelectionsBySeat) => update((current) => ({ ...current, [field]: chosen }));
      return {
        [`confirmed${capitalize(field)}`]: selections[field] ?? {},
        [`onConfirm${capitalize(field)}`]: set,
        [`onReset${capitalize(field)}`]: () => set({}),
      };
    })
  );
}

/** 種類1つ分の props を読む */
export function readPreGameSelectionProps(props: PreGameSelectionProps, field: PreGameSelectionField) {
  const byName = props as Record<string, unknown>;
  return {
    confirmed: byName[`confirmed${capitalize(field)}`] as SelectionsBySeat | undefined,
    onConfirm: byName[`onConfirm${capitalize(field)}`] as ((selections: SelectionsBySeat) => void) | undefined,
    onReset: byName[`onReset${capitalize(field)}`] as (() => void) | undefined,
  };
}
