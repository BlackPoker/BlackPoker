/**
 * 対戦の前に、デッキから選んで取り分ける札の種類の一覧。
 *
 * 【種類を1つ足すとき（例：切札2枚）】
 * 1. フレームの定義（`RegulationDefinition.ts` の `FrameSetupDefinition` と、フレームの YAML の `setup`）に、枚数の項目を足す。
 * 2. 下の表 `PRE_GAME_CARD_KINDS` に、1行足す。
 *    - 並び順は、自動で選ぶ順。後の種類は、前の種類で選んだ札を使わない。使ってよい札が少ない種類ほど、上に置く。
 *    - 使ってよい札が決まっていれば `isSelectable`、カードのままでない形（ユニットなど）で置くなら `toZoneEntry` を書く。
 * 3. 画面の文と色の表（`src/ui/playtest/preGameCardPanels.ts`）に、1行足す。書き忘れると型エラーになる。
 *
 * 調べ方、同じ札を2回選べない決まり、取り分け、対戦の始まり、再生、1つ戻す、診断データ、共有 URL、
 * 大量対戦の入口は、この表を見て動くので、直さなくてよい。
 *
 * 【途中の盤面から始めるシナリオでも選ぶ種類（`usedInScenario: true`）のとき】
 * シナリオの組み立て（`ScenarioCompiler.ts`、`ScenarioAuthoringResolver.ts`）と共有 URL は、この表を見て動く。
 * 初期盤面設定の画面（`src/ui/scenario/ScenarioBuilderModal.tsx`）だけは、レアカードの名前で書いてあるので、次の5か所を直す。
 * 1. 初期値：props の `initialRareCardSelections` と、画面の状態 `rareCardSelections`（`CoreBattlePlaytest.tsx` から渡す所も）
 * 2. 下書き：`authoringDraft` に入れる札
 * 3. 検証：`ScenarioCompiler` に渡す札と、選び終わったかの判定（`isP1RareReady`・`isP2RareReady`）
 * 4. 共有：`onShareScenario` に渡す札
 * 5. 開始：`onStartScenario` に渡す札
 * 画面の欄と、上の帯に出す札の一覧も要る。
 */
import type { FrameSetupDefinition } from "../../domain/regulation/RegulationDefinition";
import type { ComponentDefinition } from "../../domain/rules/RulePackage";
import type { InGameCard } from "./OfficialRegulationMatchSetup";
import { getTrumpFaceUpComponent, isNamedTrumpCard } from "../rules/trumpUtils";
import { SCENARIO_HAND_ERROR_TEXTS } from "./PhysicalCardReservation";
import { AutomaticPickArgs, pickBySeed, PreGameCardCandidate, SelectionErrorTexts } from "./PreGameCardSelection";
import { RareCardSelectionService } from "./RareCardSelectionService";
import { ScenarioHandSelectionService } from "./ScenarioHandSelectionService";
import type { CardOccurrenceSelection, SimulatorDeckProfile } from "./SimulatorDeckProfileResolver";

export interface PreGameCardKind {
  /** 選んだ札を運ぶ値と、保存した形（再生の材料、診断データ）での項目名。後から変えない */
  readonly field: string;
  /** 画面とエラーの文に出す名前 */
  readonly label: string;
  readonly englishLabel: string;
  /** 枚数：フレームの定義（`setup`）の項目名。0 か、項目がなければ、そのフレームでは選ばない */
  readonly countField: keyof FrameSetupDefinition;
  /** 置き場 */
  readonly zone: "hand" | "rareCards" | "trumps";
  /** 置き場に並べる形。書かなければ、カードのまま。index は、その種類の何枚目か（0から） */
  readonly toZoneEntry?: (card: InGameCard, seat: PreGameSeat, index?: number) => unknown;
  /** 使ってよい札。書かなければ、デッキのどの札でもよい */
  readonly isSelectable?: (candidate: PreGameCardCandidate, components: readonly ComponentDefinition[]) => boolean;
  /**
   * 使ってよい札のうち、勧める札。画面では先に並べ、残りは分けて並べる。自動で選ぶときは、この中からだけ選ぶ。
   * 書かなければ、使ってよい札を分けない
   */
  readonly isPreferred?: (candidate: PreGameCardCandidate, components: readonly ComponentDefinition[]) => boolean;
  /** 選ばずに始めたときに使う札。書かなければ、選ばずに始めると止まる */
  readonly defaultSelections?: (deckProfile: SimulatorDeckProfile) => readonly CardOccurrenceSelection[] | undefined;
  /** AI の席や、自動で選ぶ対戦での選び方。いつも同じ札になるようにする（`pickBySeed` が使える） */
  readonly pickAutomatically: (args: AutomaticPickArgs) => readonly CardOccurrenceSelection[];
  /** 途中の盤面から始めるシナリオでも選ぶか */
  readonly usedInScenario: boolean;
  /** 共有 URL での名前。書かなければ URL に入れない。後から変えない */
  readonly shareUrlKeys?: Readonly<Record<PreGameSeat, string>>;
  /** 選んだ札が正しくないときの文。書かなければ、共通の文 */
  readonly errorTexts?: SelectionErrorTexts;
}

export const PRE_GAME_CARD_KINDS = [
  {
    field: "trumpSelections",
    label: "切札",
    englishLabel: "Trump",
    countField: "trumpCount",
    zone: "trumps",
    // 2枚とも伏せて置く。ID は相手に渡ることもあるので、札の名前を入れない
    toZoneEntry: (card, seat, index = 0) => ({ unitId: `trump-${seat}-${index + 1}`, face: "down", cards: [card] }),
    // 表にしたときに、フレームに入っている切札になる札だけ。未割当の切札があるフレームなら、どの札でもよい（#672）。札の一覧は、ここに書かない
    isSelectable: (candidate, components) => getTrumpFaceUpComponent({ cards: [candidate] }, components) !== undefined,
    // 能力もアクションもない未割当の切札は、選べるが、勧めない
    isPreferred: isNamedTrumpCard,
    pickAutomatically: (args) => pickBySeed({ ...args, label: "切札", seedLabel: "trump-auto" }),
    usedInScenario: false,
    shareUrlKeys: { p1: "tr1", p2: "tr2" },
  },
  {
    field: "rareCardSelections",
    label: "レアカード",
    englishLabel: "Rare Card",
    countField: "rareCardCount",
    zone: "rareCards",
    defaultSelections: (deckProfile) => deckProfile.defaultRareCardSelections,
    pickAutomatically: ({ deckProfile, count, excluded }) =>
      RareCardSelectionService.resolveDefaultRareCardSelections(deckProfile, count, excluded),
    usedInScenario: true,
    shareUrlKeys: { p1: "rc1", p2: "rc2" },
  },
  {
    field: "scenarioHandSelections",
    label: "シナリオ手札",
    englishLabel: "Scenario Hand",
    countField: "scenarioHandCount",
    zone: "hand",
    pickAutomatically: ({ deckProfile, count, excluded, matchSeed, seat }) =>
      ScenarioHandSelectionService.resolveAutoSelections({
        deckProfile,
        scenarioHandCount: count,
        excludedSelections: excluded,
        matchSeed,
        playerKey: seat,
      }),
    usedInScenario: false,
    errorTexts: SCENARIO_HAND_ERROR_TEXTS,
  },
] as const satisfies readonly PreGameCardKind[];

export type PreGameSeat = "p1" | "p2";
export const PRE_GAME_SEATS: readonly PreGameSeat[] = ["p1", "p2"];

/** 1つの種類について、それぞれの席が選んだ札 */
export type SelectionsBySeat = { readonly [S in PreGameSeat]?: readonly CardOccurrenceSelection[] };

export type PreGameSelectionField = (typeof PRE_GAME_CARD_KINDS)[number]["field"];

/**
 * 対戦の前に選んだ札の全部。画面、対戦の始まり、再生、共有 URL、診断データ、大量対戦の入口まで、この1つの値で運ぶ。
 * ほかの値から写すときは、種類の名前を書かずに `pickPreGameSelections` を使う。
 */
export type PreGameSelections = { readonly [F in PreGameSelectionField]?: SelectionsBySeat };

/** 種類を1つずつ見るときに使う。表の行を、どの種類にも共通の形で返す */
export function getPreGameCardKinds(): readonly (PreGameCardKind & { readonly field: PreGameSelectionField })[] {
  return PRE_GAME_CARD_KINDS;
}

/** 選んだ札だけを写す。選んでいない種類の項目は作らない */
export function pickPreGameSelections(
  source: PreGameSelections | null | undefined,
  isPicked: (kind: PreGameCardKind) => boolean = () => true
): PreGameSelections {
  return Object.fromEntries(
    getPreGameCardKinds()
      .filter((kind) => isPicked(kind) && source?.[kind.field])
      .map(({ field }) => [field, source![field]])
  );
}

/** 1つの席が選んだ札だけを写す */
export function pickSeatSelections(source: PreGameSelections, seat: PreGameSeat): PreGameSelections {
  return Object.fromEntries(
    Object.entries(pickPreGameSelections(source)).map(([field, bySeat]) => [field, { [seat]: bySeat[seat] }])
  );
}

/** シナリオに渡す札だけを写す（最初の手札のように、シナリオの盤面が決めるものは入れない） */
export function pickScenarioSelections(source: PreGameSelections | null | undefined): PreGameSelections {
  return pickPreGameSelections(source, (kind) => kind.usedInScenario);
}

export type PreGameCardCounts = { readonly [C in (typeof PRE_GAME_CARD_KINDS)[number]["countField"]]?: number };

/** フレームが決める、種類ごとの枚数 */
export function getPreGameCardCounts(setup: FrameSetupDefinition | undefined): PreGameCardCounts {
  return Object.fromEntries(getPreGameCardKinds().map(({ countField }) => [countField, setup?.[countField] ?? 0]));
}

/** その種類を何枚選ぶか */
export function getRequiredCount(kind: PreGameCardKind, setup: PreGameCardCounts | undefined): number {
  return (setup as Record<string, number> | undefined)?.[kind.countField] ?? 0;
}

/** 2人とも、選ぶ種類の全部を選び終わっているか。そのフレームで選ばない種類（0枚）は見ない */
export function isSelectionComplete(selections: PreGameSelections, setup: PreGameCardCounts | undefined): boolean {
  return getPreGameCardKinds().every((kind) => {
    const count = getRequiredCount(kind, setup);
    return count === 0 || PRE_GAME_SEATS.every((seat) => (selections[kind.field]?.[seat]?.length ?? 0) === count);
  });
}
