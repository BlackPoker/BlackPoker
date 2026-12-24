import type { ActionDefinition } from "../../domain/rules/RulePackage";
import { findKeyConditionProblem } from "./ActionRequestValidator";
import { rankToValue } from "./cardUtils";
import type { CommandContext, CommandHandler, CommandRegistry } from "./CommandRegistry";
import type { ExpressionEvaluator } from "./ExpressionEvaluator";
import { findPhysicalCardInGrave } from "./graveCardUtils";
import { evaluateUnitTargetCondition, findTargetType } from "./targetConditionUtils";
import { findPlacedUnit } from "./unitLookup";

/** 印刷されているカード1種類ずつ。どれかのカードをキーカードにできるかを調べるために使う */
export const PRINTED_CARDS: readonly any[] = [
  ...["S", "H", "D", "C"].flatMap((suit) => ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"].map((rank) => ({ suit, rank, value: rankToValue(rank) }))),
  { suit: "J", rank: "Joker", value: 0 },
];

/** 対象もキーカードもないアクションか（アタック） */
const needsNothing = (action: any): boolean => !action.key && !action.targets?.length;

/**
 * 効果の中でリクエストできるアクションか。今は、直接・通常で、キーユニットのないもののうち、次のどちらか。
 * ・ユニットを対象に取り、キーカードが1枚のもの（修繕の「装備」）
 * ・対象もキーカードもないもの（追撃の「アタック」）
 * 使える回数が決まっているものは、直接のリクエストだけを数えると書いてあるとき（counts: direct。#671）だけ。ほかの回数の制限は、免除しない。
 */
export function isRequestableFromEffect(action: any): boolean {
  const { trigger, speed, usageLimit } = action?.request ?? {};
  if (trigger !== "direct" || speed !== "normal" || action.keyUnit) return false;
  if (usageLimit && usageLimit.counts !== "direct") return false;
  const hasOneKeyCard = action.key !== undefined && (action.key.count ?? 1) === 1;
  return needsNothing(action) || (findTargetType(action.targets?.[0]) === "unit" && hasOneKeyCard);
}

function findRequestableAction(actionId: string, { actions }: CommandContext): ActionDefinition {
  const action = actions?.find((a) => a.id === actionId);
  if (!action) throw new Error(`効果の中でリクエストするアクションの定義がありません: ${actionId} (fail-closed)`);
  if (!isRequestableFromEffect(action)) throw new Error(`効果の中でリクエストできないアクションです: ${actionId} (fail-closed)`);
  return action;
}

/** キーカードを keyCard にしたとき、そのユニットを、アクションの対象にできるか */
function canTargetUnit(action: ActionDefinition, unitId: string | undefined, keyCard: any, { state, components, playerKey }: CommandContext): boolean {
  const [target] = action.targets ?? [];
  const placed = findPlacedUnit(state, unitId);
  if (!target || !placed) return false;
  return evaluateUnitTargetCondition(placed.unit, target.condition, { components, keyCard, playerKey, unitOwnerKey: placed.ownerKey, unitZone: placed.zone, actionId: action.id }).isValid;
}

/**
 * checkActionTarget: 対象のユニットを、ほかのアクションの対象にできるか（修繕の「装備アクションの対象にできる場合」）を、resultId に残す。
 * 対象の条件がキーカードで変わるアクション（装備の「スートが等しい」）は、キーカードにできるカードのどれか1枚で、対象にできればよい。
 */
export function checkActionTargetHandler(): CommandHandler {
  return (args, context) => {
    const { action: actionId, target, resultId } = args;
    if (target !== "target") throw new Error(`checkActionTarget: 未対応の target です: ${JSON.stringify(target)} (fail-closed)`);
    const action = findRequestableAction(actionId, context);
    if (needsNothing(action)) throw new Error(`checkActionTarget: 対象のないアクションです: ${actionId} (fail-closed)`);
    const keyCards = PRINTED_CARDS.filter((card) => !findKeyConditionProblem(action.key, [card]));
    (context.results ??= {})[resultId] = keyCards.some((card) => canTargetUnit(action, context.targetComponent?.unitId, card, context));
  };
}

/**
 * requestAction: 効果の中で、ほかのアクションをリクエストする（修繕の「装備」、追撃の「アタック」）。
 * キーカードは、前の命令で選んだ、自分の墓地のカード。選んだカードがなければ、リクエストしない。リクエストしたかを、resultId に残す。
 * 対象もキーカードもないアクションは、いつもリクエストする。
 */
export function requestActionHandler(registry: CommandRegistry, expressionEvaluator: ExpressionEvaluator): CommandHandler {
  return (args, context) => {
    const { action: actionId, key, target, resultId } = args;
    const action = findRequestableAction(actionId, context);
    if (needsNothing(action)) {
      if (target !== undefined || key !== undefined) throw new Error(`requestAction: ${actionId} に、対象とキーカードはありません (fail-closed)`);
      if (resultId) (context.results ??= {})[resultId] = true;
      registry.requestFromEffect(action, undefined, context);
      return;
    }
    if (target !== "target") throw new Error(`requestAction: 未対応の target です: ${JSON.stringify(target)} (fail-closed)`);
    const [cardId]: string[] = expressionEvaluator.resolveBindingValue(key, context) ?? [];
    if (resultId) (context.results ??= {})[resultId] = cardId !== undefined;
    if (cardId === undefined) return;

    const keyCard = findPhysicalCardInGrave(context.state.players[context.playerKey].grave, cardId)?.card;
    if (!keyCard) throw new Error(`requestAction: 選んだカードが、自分の墓地にありません: ${cardId} (fail-closed)`);
    const problem = findKeyConditionProblem(action.key, [keyCard]);
    if (problem) throw new Error(`requestAction: ${actionId}: ${problem} (fail-closed)`);
    if (!canTargetUnit(action, context.targetComponent?.unitId, keyCard, context)) throw new Error(`requestAction: ${actionId} の対象にできないユニットです (fail-closed)`);
    registry.requestFromEffect(action, keyCard, context);
  };
}
