import { ComponentDefinition } from "../../domain/rules/RulePackage";
import { findMatchingComponents, resolveComponentForUnit } from "./characterUtils";
import type { PlacedUnit } from "./unitLookup";

/**
 * 切札の置き場のユニットが、今どの切札か（コンポーネント定義）を返す。
 *
 * 公式ルールのとおり、表裏とカードから毎回決める（source/common/common-component.rst「ユニットとコンポーネントスクリプトの対応」）。
 * ユニットには書き残さない。表裏が変わったときに、直し忘れるため。能力・ラベル・名前も、ここから引く。
 *
 * 表向きなのに当てはまる切札がないときと、2つ以上当てはまるときは、エラーで止める。
 * 部品の一覧に切札がなければ（切札のないフレーム、一覧を渡していない呼び出し）undefined。
 */
export function resolveTrumpComponent(
  unit: any,
  components: readonly ComponentDefinition[] = []
): ComponentDefinition | undefined {
  if (!unit || !components.some((c) => c.type === "trump")) return undefined;
  if (Array.isArray(unit.cards) && unit.cards.length > 0) {
    return resolveComponentForUnit({ cards: unit.cards, face: unit.face, zone: "trump", componentType: "trump", components });
  }
  // カードのない切札は、対戦では起きない。試験の盤面が、名前だけで置いたもの
  return components.find((c) => c.id === (unit.componentId ?? unit.id));
}

/** 対象として選んだユニットの、リクエストに書き残す種類と部品の名前。切札は、選んだときの表裏とカードから決める */
export function describeTargetUnit({ unit, zone }: PlacedUnit, components: readonly ComponentDefinition[] = []): { kind?: string; componentId?: string } {
  if (zone === "field") return { kind: unit.kind, componentId: unit.componentId };
  const component = resolveTrumpComponent(unit, components);
  return { kind: component?.name, componentId: component?.id };
}

/**
 * 切札の置き場のユニットを表にしたら、どの切札になるか。個別の切札がない札は「未割当の切札」。それもフレームになければ undefined。
 * 裏向きの切札の中身なので、持ち主のほかには見せない。
 */
export function getTrumpFaceUpComponent(
  unit: any,
  components: readonly ComponentDefinition[] = []
): ComponentDefinition | undefined {
  if (!Array.isArray(unit?.cards) || unit.cards.length === 0) return resolveTrumpComponent(unit, components);
  return findMatchingComponents(components, { cards: unit.cards, face: "up", zone: "trump", componentType: "trump" })[0];
}

/** 表にすると、能力やアクションのある個別の切札になる札か（どれでもない札は「未割当の切札」になる） */
export function isNamedTrumpCard(card: unknown, components: readonly ComponentDefinition[]): boolean {
  const component = getTrumpFaceUpComponent({ cards: [card] }, components);
  return component !== undefined && !component.unitCondition?.otherwise;
}
