import type { AbilityEvaluator } from "./AbilityEvaluator";
import type { CommandContext, CommandHandler } from "./CommandRegistry";
import type { EffectInterpreter, EffectInterruption } from "./EffectInterpreter";
import type { ExpressionEvaluator } from "./ExpressionEvaluator";
import type { LifePosition } from "../../domain/decision/DecisionSource";
import { getCharacterType, isCharacterComponent } from "./characterUtils";
import { validatePartialOrder } from "./OrderSelectionValidator";
import { getPlayerKeysInTurnOrder } from "./playerUtils";
import { findSelectedUnits } from "./unitSelectionHandlers";

/** 並べる順の答えを置いておく名前。オーナーごとに分ける */
const orderIdOf = (ownerKey: string) => `lifeOrder.${ownerKey}`;

/**
 * 場のユニットのカードを、全部、オーナーのライフの一番上か一番下に、同時に移す。
 *
 * 2枚以上のオーナーには、自分のカードを並べる順を聞く。聞くのは、ターンプレイヤーが先（design-notes.rst の BDR-7）。
 * 全員の順が決まるまでは、1枚も動かさない。順を知っているのは本人だけなので、記録には、並べた順でなく、場にいた順で書く。
 */
function moveUnitsToLife(
  units: readonly any[],
  command: string,
  position: LifePosition,
  context: CommandContext,
  effectInterpreter: EffectInterpreter
): EffectInterruption | undefined {
  const moves: { ownerKey: string; units: any[]; order: string[] }[] = [];

  for (const ownerKey of getPlayerKeysInTurnOrder(context.state)) {
    const owned = context.state.players[ownerKey].field.filter((unit: any) => units.includes(unit));
    const cards: any[] = owned.flatMap((unit: any) => unit.cards);
    const cardIds: string[] = cards.map((card) => card.id);
    const order: string[] = context.selections?.[orderIdOf(ownerKey)] ?? [];
    validatePartialOrder(order, cardIds);
    const rest = cardIds.filter((id) => !order.includes(id));
    if (rest.length > 1) {
      return {
        interrupted: true,
        effectIndex: 0,
        effectStepId: command,
        selectionId: orderIdOf(ownerKey),
        selectionType: "order",
        candidates: cards,
        lifePosition: position,
        decisionPlayerKey: ownerKey,
      };
    }
    moves.push({ ownerKey, units: owned, order: [...order, ...rest] });
  }

  const cause = { type: "effect", command, actionId: context.currentAction?.id, requestId: context.currentRequest?.id };
  const events: any[] = [];
  for (const { ownerKey, units: owned, order } of moves) {
    const player = context.state.players[ownerKey];
    const cards: any[] = owned.flatMap((unit) => unit.cards);
    const ordered = order.map((id) => cards.find((card) => card.id === id));
    player.field = player.field.filter((unit: any) => !owned.includes(unit));
    player.life = position === "top" ? [...ordered, ...player.life] : [...player.life, ...ordered];
    for (const unit of owned) {
      const characterType = getCharacterType(unit, context.components);
      for (const card of unit.cards) events.push({ type: "cardMoved", payload: { card, fromZone: "field", toZone: "life", lifePosition: position, playerKey: ownerKey, cause, characterType } });
    }
  }
  for (const event of events) effectInterpreter.dispatchEvent(event, context);
  return undefined;
}

/** moveSelectedUnitsToLife: 選んだ自分のユニットを、ライフの一番上か一番下へ移す（ドレイン）。1体でも移せたかを resultId に残す */
export function moveSelectedUnitsToLifeHandler(expressionEvaluator: ExpressionEvaluator, effectInterpreter: EffectInterpreter): CommandHandler {
  return (args, context) => {
    const { units, position, resultId } = args;
    const selected = findSelectedUnits(units, expressionEvaluator, context);
    const interruption = moveUnitsToLife(selected, "moveSelectedUnitsToLife", position, context, effectInterpreter);
    if (interruption) return interruption;
    if (resultId) (context.results ??= {})[resultId] = selected.length > 0;
  };
}

/** moveMatchingUnitsToLife: 両方の場から、当てはまるユニットを全部、オーナーのライフの一番上か一番下へ移す（救済）。サイズは、移す直前のもの */
export function moveMatchingUnitsToLifeHandler(
  expressionEvaluator: ExpressionEvaluator,
  abilityEvaluator: AbilityEvaluator,
  effectInterpreter: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const { componentType, minSize, position } = args;
    const { state, components } = context;
    const least = minSize === undefined ? undefined : expressionEvaluator.resolveBindingValue(minSize, context);
    if (least !== undefined && typeof least !== "number") throw new Error(`moveMatchingUnitsToLife: サイズの下限が数になりません: ${minSize} (fail-closed)`);
    const units = Object.values<any>(state.players).flatMap((player) => player.field).filter((unit) => {
      const matches = componentType === "character" ? isCharacterComponent(unit, components) : getCharacterType(unit, components) === componentType;
      return matches && (least === undefined || abilityEvaluator.calculateUnitSize(unit, state, components) >= least);
    });
    return moveUnitsToLife(units, "moveMatchingUnitsToLife", position, context, effectInterpreter);
  };
}
