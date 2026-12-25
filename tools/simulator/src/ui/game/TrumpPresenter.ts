import type { FogView, UnitView } from "../../domain/decision/PlayerObservation";
import type { ComponentDefinition, RulePackage } from "../../domain/rules/RulePackage";
import { getPresentationRules } from "../../engine/session/playtest/PresentationRules";
import { formatCardDisplay, formatOfficialSuitSymbol, isJokerCard } from "../../engine/rules/cardUtils";
import { getTrumpFaceUpComponent, resolveTrumpComponent } from "../../engine/rules/trumpUtils";

/** 名前と効果の文の組。どちらもルールの定義から引いたもの */
export interface RuleText {
  readonly name: string;
  readonly text?: string;
  /** 誘発するものだけ：いつ誘発するか */
  readonly trigger?: string;
}

export interface TrumpDescription {
  /** 今の名前。表なら切札の名前、裏なら「裏切札」 */
  readonly name: string;
  readonly isFaceUp: boolean;
  /** 見る人に見える札。相手の裏切札にはない */
  readonly cards: readonly any[];
  /** 見える札の文（例: "♠A"）。見えなければ空 */
  readonly cardText: string;
  /** 自分の裏切札だけ：表にすると、どの切札になるか */
  readonly faceUpName?: string;
  /** この切札の能力と、この切札で使えるアクションの文。相手の裏切札にはない */
  readonly rules: readonly RuleText[];
}

const isKnown = (card: any) => card && card.visibility !== "HIDDEN" && Boolean(card.suit || card.code);

/** 札の文。見えない札は出さない。Joker は ★J と書く（画面のほかの所と同じ） */
export function cardsText(cards: readonly any[] | undefined, separator = "+"): string {
  return (cards ?? [])
    .filter(isKnown)
    .map((c) => (isJokerCard(c) ? "★J" : c.suit ? `${formatOfficialSuitSymbol(c.suit)}${c.rank ?? ""}` : formatCardDisplay(c.code)))
    .join(separator);
}

/** 切札の置き場にあるユニットか。何の切札かは見ない */
export function isTrumpUnit(unit: Pick<UnitView, "componentId"> | undefined): boolean {
  return getPresentationRules().components.some((c) => c.type === "trump" && c.id === unit?.componentId);
}

/** 能力のない切札の、能力の文（公式の一覧の書き方） */
const NO_ABILITY = "なし";

function rulesOf(component: ComponentDefinition | undefined): RuleText[] {
  if (!component) return [];
  const { actions } = getPresentationRules();
  const ability = component.text?.ability;
  // 切札とアクションは同じ名前のことがあるので（蘇生など）、「蘇生：なし」と並べない
  const own = ability && ability !== NO_ABILITY ? [{ name: component.name, text: ability }] : [];
  const used = (component.actions ?? []).map((id) => actions.find((a) => a.id === id)).filter((a) => a !== undefined);
  const rules = [...own, ...used.map((a) => ({ name: a.name, text: a.text?.effect, trigger: a.text?.trigger }))];
  // 未割当の切札。何も出ないと、中身が分からないのか、何もないのかが見分けられない
  return rules.length > 0 ? rules : [{ name: component.name, text: "能力も、使えるアクションもありません。" }];
}

/** この種類の兵士をキーユニットにして使うアクション（転生召喚など）。「♠の兵士」のように、種類で決まらないものは、切札からの能力（grantedLabels）で分かる */
const findUnitActions = (unit: Pick<UnitView, "componentId">) => getPresentationRules().actions.filter((a) => a.keyUnit?.component !== undefined && a.keyUnit.component === unit.componentId);

/** 切札のある形式（エクストラ）か。切札が0枚になっても、切札の欄を残すのに使う */
export const hasTrumps = (rulePackage: Pick<RulePackage, "components"> | undefined): boolean => rulePackage?.components.some((c) => c.type === "trump") ?? false;

/** 盤面のユニットに付ける印：どのアクションの対象にもできない兵士（魔王、巨人）と、この兵士だけのアクションの名前 */
export function unitMarks(unit: Pick<UnitView, "componentId">): string[] {
  const { abilities } = getPresentationRules().components.find((c) => c.type === "character" && c.id === unit.componentId) ?? {};
  const isUntargetable = abilities?.some(({ preventTargeting: p }) => p && p.actionId === undefined);
  return [...(isUntargetable ? ["対象にできない"] : []), ...findUnitActions(unit).map((a) => a.name)];
}

/** この種類の兵士が自分の場にいると誘発するアクション（魔王の囁き）。もとの切札は場に出ていて、切札の詳細では読めない */
const findTriggeredActions = (unit: Pick<UnitView, "componentId">) =>
  getPresentationRules().actions.filter((a) => unit.componentId !== undefined && a.triggerCondition?.condition?.activeComponent?.component === unit.componentId);

/** 兵士の能力の文と、この兵士だけのアクション・誘発の文 */
export function unitRules(unit: Pick<UnitView, "componentId">): RuleText[] {
  const component = getPresentationRules().components.find((c) => c.type === "character" && c.id === unit.componentId);
  const own = [
    ...(component?.text?.ability ? [{ name: component.name, text: component.text.ability }] : []),
    ...findTriggeredActions(unit).map((a) => ({ name: `${a.name}（誘発）`, text: a.text?.effect, trigger: a.text?.trigger })),
  ];
  return [...own, ...findUnitActions(unit).map((a) => ({ name: `${a.name}（コスト: ${a.cost ?? "なし"}。この兵士をドライブして使う）`, text: a.text?.effect }))];
}

/**
 * 観測の切札を、画面に出す文にする。名前も効果も、ルールの定義から引く。切札の種類が増えても、ここは変わらない。
 * 観測では、相手の裏切札の札は隠してあるので、ここから中身が出ることはない。
 */
export function describeTrump(unit: UnitView): TrumpDescription {
  const { components } = getPresentationRules();
  const isFaceUp = unit.face !== "down";
  const cards = unit.cards.filter(isKnown);
  // 観測を作るときに部品の一覧が渡されていれば、もう名前が決まっている。渡されていなければ、ここで表裏とカードから決める
  const component = components.find((c) => c.id === unit.componentId) ?? resolveTrumpComponent(unit, components);
  const faceUp = !isFaceUp && cards.length > 0 ? getTrumpFaceUpComponent({ cards }, components) : undefined;
  return {
    name: component?.name ?? unit.kind,
    isFaceUp,
    cards,
    cardText: cardsText(cards),
    faceUpName: faceUp?.name,
    rules: rulesOf(isFaceUp ? component : faceUp),
  };
}

/** フォグの名前と効果の文。知らないフォグなら undefined */
export function describeFog(fog: Pick<FogView, "componentId">): RuleText | undefined {
  const component = getPresentationRules().components.find((c) => c.type === "fog" && c.id === fog.componentId);
  return component && { name: component.name, text: component.text?.ability };
}

/** フォグの札（印として置いたカード）。まとめて置いたときは全部 */
export function fogCards(fog: Pick<FogView, "card" | "cards">): readonly any[] {
  return fog.cards && fog.cards.length > 0 ? fog.cards : fog.card ? [fog.card] : [];
}
