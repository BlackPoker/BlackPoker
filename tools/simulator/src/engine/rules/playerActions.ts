import { ActionDefinition, ComponentDefinition } from "../../domain/rules/RulePackage";
import { enumeratePhysicalCardsInGrave } from "./graveCardUtils";
import { getTrumpFaceUpComponent } from "./trumpUtils";

type Components = readonly ComponentDefinition[];

/** カード1枚が切札だったときの、その切札のアクション。誘発の判定のたびに引くので、カードの種類ごとに1回だけ調べる */
const trumpActionsByCard = new WeakMap<Components, Map<string, readonly string[]>>();
function findTrumpActionIds(card: any, components: Components): readonly string[] {
  let known = trumpActionsByCard.get(components);
  if (!known) trumpActionsByCard.set(components, (known = new Map()));
  const kind = `${card.suit}:${card.rank}`;
  let ids = known.get(kind);
  if (!ids) known.set(kind, (ids = getTrumpFaceUpComponent({ cards: [card] }, components)?.actions ?? []));
  return ids;
}

/**
 * プレイヤーのアクションの一覧を返す、ただ1つの入口（#722）。
 *
 * 公式ルールでは、アクションの定義はプレイヤーごとに持つ（source/core/core.rst「オーナー」）。
 * 誘発の判定と、自分から起こすアクションの候補は、必ずここから一覧を取る。
 *
 * 中身は、共通のアクションに、自分の切札のアクション（切札の定義の actions）を足したもの。
 * 裏向きの切札の分も入る（自分の切札なので、自分は知っている）。相手の一覧にあることは、相手の依頼に出さない。
 *
 * 切札のカードは、2枚組の兵士（リアニメーターなど）になって場に出て、墓地へも移る。その兵士の能力（転生召喚）と、
 * 墓地へ移った時の誘発（再生）は切札のアクションなので、自分の場の表向きのカードと、墓地のカードの分も入れる。
 * どのアクションも、起動条件・誘発条件・キーユニットで、使えるときが決まっている。一覧に入るだけでは使えない。
 *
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

  const player = source.state?.players?.[playerKey];
  const ownIds = new Set((player?.trumps ?? []).flatMap((unit: any) => getTrumpFaceUpComponent(unit, components)?.actions ?? []));
  const openCards = [
    ...(player?.field ?? []).flatMap((unit: any) => (unit.face === "down" ? [] : unit.cards ?? [])),
    ...enumeratePhysicalCardsInGrave(player?.grave ?? []),
  ];
  for (const card of openCards) for (const id of findTrumpActionIds(card, components)) ownIds.add(id);
  return actions.filter((a) => !trumpActionIds.has(a.id) || ownIds.has(a.id));
}
