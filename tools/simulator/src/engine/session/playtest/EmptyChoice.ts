import type { PlayerKey } from "../../../domain/decision/DecisionSource";
import { ActionTargetService } from "../../rules/ActionTargetService";
import { CommandRegistry } from "../../rules/CommandRegistry";
import { getPresentationRules } from "./PresentationRules";

/** 払うコスト（依頼の catalog.costPayments の1つ） */
interface Payment {
  readonly discardedCardIds?: readonly string[];
  readonly sacrificedUnitIds?: readonly string[];
  readonly lifeCount?: number;
}

let registry: CommandRegistry | undefined;

const ZONE_NAMES: Record<string, string> = { hand: "手札", grave: "墓地" };

/**
 * 効果の初めに選ぶものが、今1つもないときの知らせ。リクエストはできて、コストだけを払うことになる（表にできる切札がないオープンなど）。
 * アクションの名前では分けず、効果の命令と、解決するときと同じ探し方で決める。見るのは、playerKey の切札・手札・墓地だけ。
 * 墓地から選ぶものは、コストで墓地が増えるなら、何が入るか分からないので知らせない。
 */
export function describeEmptyChoice(
  actionId: string,
  state: any,
  playerKey: string,
  payment?: Payment,
  keyCardIds: readonly string[] = []
): string | undefined {
  const { actions, components } = getPresentationRules();
  const action = actions.find((a) => a.id === actionId);
  const [first, ...rest] = (action?.effect ?? []) as readonly Record<string, any>[];
  const { selectTrump, selectCards } = first ?? {};
  registry ??= new CommandRegistry();

  let missing: string | undefined;
  if (selectTrump) {
    const { turnTo } = selectTrump;
    const found = ActionTargetService.enumerateTrumpsToTurn(turnTo, state, playerKey as PlayerKey, registry.getAbilityEvaluator(), components);
    if (found.length === 0) missing = `${turnTo === "up" ? "表" : "裏"}にできる切札がありません。`;
  } else if (selectCards && ["self", "controller"].includes(selectCards.player ?? "self") && ZONE_NAMES[selectCards.zone]) {
    const { zone } = selectCards;
    if (zone === "grave" && (payment ? payment.lifeCount || payment.discardedCardIds?.length || payment.sacrificedUnitIds?.length : action?.cost)) return undefined;
    const spent = new Set([...keyCardIds, ...(payment?.discardedCardIds ?? [])]);
    const found = registry.getEffectInterpreter().findSelectableCards(selectCards, { state, components } as any, playerKey as PlayerKey);
    if (found.every((card) => spent.has(card.id))) missing = `${ZONE_NAMES[zone]}に、選べるカードがありません。`;
  }
  if (!missing) return undefined;

  // 選んだものを使わない続きがあれば、それは起きる（リアニメイトは、対象のキャラクターを墓地に移す）
  const { id } = selectTrump ?? selectCards;
  const isAllSkipped = rest.every((step) => JSON.stringify(step).includes(id));
  if (!isAllSkipped) return missing;
  return `${missing}${action?.cost ? "コストだけを払います。" : "このままでは、何も起きません。"}`;
}
