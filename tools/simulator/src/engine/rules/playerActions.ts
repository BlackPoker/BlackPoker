import { ActionDefinition, ComponentDefinition } from "../../domain/rules/RulePackage";
import { getTrumpFaceUpComponent } from "./trumpUtils";

/**
 * プレイヤーのアクションの一覧を返す、ただ1つの入口（#722）。
 *
 * 公式ルールでは、アクションの定義はプレイヤーごとに持つ（source/core/core.rst「オーナー」）。
 * 誘発の判定と、自分から起こすアクションの候補は、必ずここから一覧を取る。
 *
 * 中身は、共通のアクションに、自分の切札のアクション（切札の定義の actions）を足したもの。
 * 裏向きの切札の分も入る（自分の切札なので、自分は知っている）。相手の一覧にあることは、相手の依頼に出さない。
 * 効果の途中など、id からアクションを探すときは、ここではなく、全員分の入った RulePackage.actions を使う。
 */
export function getPlayerActions(
  playerKey: string,
  source: { readonly state: any; readonly actions?: readonly ActionDefinition[]; readonly components?: readonly ComponentDefinition[] }
): readonly ActionDefinition[] {
  const actions = source.actions ?? [];
  const components = source.components ?? [];
  const trumpActionIds = new Set(components.flatMap((c) => (c.type === "trump" ? c.actions ?? [] : [])));
  if (trumpActionIds.size === 0) return actions;

  const trumps: any[] = source.state?.players?.[playerKey]?.trumps ?? [];
  const ownIds = new Set(trumps.flatMap((unit) => getTrumpFaceUpComponent(unit, components)?.actions ?? []));
  return actions.filter((a) => !trumpActionIds.has(a.id) || ownIds.has(a.id));
}
