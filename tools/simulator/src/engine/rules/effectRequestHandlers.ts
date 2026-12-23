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

/**
 * 効果の中でリクエストできるアクションか。今は、直接・通常で、ユニットを対象に取り、キーカードが1枚の、キーユニットも回数の制限もないものだけ。
 * 回数の制限があるもの（追撃のアタック）は、直接のリクエストだけを数えるかが、公式の文に入ってから足す（#671）。
 */
export function isRequestableFromEffect(action: any): boolean {
  const { trigger, speed, usageLimit } = action?.request ?? {};
  const hasOneKeyCard = action?.key !== undefined && (action.key.count ?? 1) === 1;
  return trigger === "direct" && speed === "normal" && findTargetType(action.targets?.[0]) === "unit" && hasOneKeyCard && !usageLimit && !action.keyUnit;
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
    const keyCards = PRINTED_CARDS.filter((card) => !findKeyConditionProblem(action.key, [card]));
    (context.results ??= {})[resultId] = keyCards.some((card) => canTargetUnit(action, context.targetComponent?.unitId, card, context));
  };
}

/**
 * requestAction: 効果の中で、ほかのアクションをリクエストする（修繕の「装備」）。
 * キーカードは、前の命令で選んだ、自分の墓地のカード。選んだカードがなければ、リクエストしない。リクエストしたかを、resultId に残す。
 */
export function requestActionHandler(registry: CommandRegistry, expressionEvaluator: ExpressionEvaluator): CommandHandler {
  return (args, context) => {
    const { action: actionId, key, target, resultId } = args;
    if (target !== "target") throw new Error(`requestAction: 未対応の target です: ${JSON.stringify(target)} (fail-closed)`);
    const action = findRequestableAction(actionId, context);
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
