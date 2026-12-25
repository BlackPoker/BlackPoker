import type { AbilityEvaluator } from "./AbilityEvaluator";
import type { CommandContext, CommandHandler } from "./CommandRegistry";
import type { EffectInterpreter } from "./EffectInterpreter";
import type { ExpressionEvaluator } from "./ExpressionEvaluator";
import { getCharacterType } from "./characterUtils";
import { transformUnit } from "./commandHandlers";
import { validateCompleteOrder } from "./OrderSelectionValidator";
import { getPlayerKeysInTurnOrder } from "./playerUtils";
import { findPlacedUnit, PlacedUnit } from "./unitLookup";
import { moveUnitsToGraveyard } from "./unitMovementUtils";

/** selectUnits・selectUnitOrder で選んだ、場のユニット。選んだ順 */
function findPlacedSelection(selection: string, evaluator: ExpressionEvaluator, context: CommandContext): PlacedUnit[] {
  const unitIds = evaluator.resolveBindingValue(selection, context);
  if (!Array.isArray(unitIds)) throw new Error(`選んだユニットがありません: ${selection} (fail-closed)`);
  return unitIds.map((unitId: string) => {
    const placed = findPlacedUnit(context.state, unitId);
    if (placed?.zone !== "field") throw new Error(`選んだユニットが、場にいません: ${unitId} (fail-closed)`);
    return placed;
  });
}

/** selectUnits・selectUnitOrder で選んだ、自分の場のユニット。選んだ順 */
export function findSelectedUnits(selection: string, evaluator: ExpressionEvaluator, context: CommandContext): any[] {
  return findPlacedSelection(selection, evaluator, context).map(({ unit, ownerKey }) => {
    if (ownerKey !== context.playerKey) throw new Error(`選んだユニットが、自分の場にいません: ${unit.unitId} (fail-closed)`);
    return unit;
  });
}

/**
 * moveSelectedUnitsToGraveyard: 選んだユニットを、同時に、持ち主の墓地へ移す。相手のユニットも移せる（破砕士召喚、騎士召喚）。
 * 移した数とサイズの合計を、続きの式（movedUnits.count・movedUnits.totalSize）のために残す。サイズは、移す直前のもの。
 */
export function moveSelectedUnitsToGraveyardHandler(
  expressionEvaluator: ExpressionEvaluator,
  abilityEvaluator: AbilityEvaluator,
  effectInterpreter: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const placed = findPlacedSelection(args.units, expressionEvaluator, context);
    const units = placed.map(({ unit }) => unit);
    const sizes = units.map((unit) => abilityEvaluator.calculateUnitSize(unit, context.state, context.components));
    (context.results ??= {}).movedUnits = { count: units.length, totalSize: sizes.reduce((sum, size) => sum + size, 0) };
    for (const ownerKey of getPlayerKeysInTurnOrder(context.state)) {
      const owned = placed.filter((p) => p.ownerKey === ownerKey).map(({ unit }) => unit);
      if (owned.length === 0) continue;
      moveUnitsToGraveyard(owned, ownerKey, context.state, effectInterpreter, context, {
        cause: { type: "effect", actionId: context.currentAction?.id, requestId: context.currentRequest?.id },
      });
    }
  };
}

/** transformSelectedUnits: 選んだ自分のユニットを、兵士か防壁にする。装備兵は、カード1枚ごとに防壁になる */
export function transformSelectedUnitsHandler(expressionEvaluator: ExpressionEvaluator, effectInterpreter: EffectInterpreter): CommandHandler {
  return (args, context) => {
    const { units, destination, state } = args;
    for (const unit of findSelectedUnits(units, expressionEvaluator, context)) {
      transformUnit(unit, { destination, state, clearReceivedEffects: true, clearBattleRole: true }, "transformSelectedUnits", context, effectInterpreter);
    }
  };
}

/**
 * reorderUnits: 自分の場で、選んだユニットがいる所だけを使って、選んだ順に並べ直す。ほかのユニットは動かない。
 * 新しい並びは、持ち主だけが知っている。記録には、並べ替えたことと数だけを残す。
 */
export function reorderUnitsHandler(expressionEvaluator: ExpressionEvaluator): CommandHandler {
  return (args, context) => {
    const units = findSelectedUnits(args.order, expressionEvaluator, context);
    if (units.length === 0) return;
    const player = context.state.players[context.playerKey];
    const slots = units.map((unit) => player.field.indexOf(unit)).sort((a, b) => a - b);
    validateCompleteOrder(units.map((unit) => unit.unitId), slots.map((slot) => player.field[slot].unitId));
    const field = [...player.field];
    slots.forEach((slot, i) => (field[slot] = units[i]));
    player.field = field;
    const characterTypes = new Set(units.map((unit) => getCharacterType(unit, context.components)));
    context.logRecorder?.record({
      type: "units.reordered",
      stateVersion: context.state.stateVersion ?? context.state.version ?? 1,
      playerId: context.playerKey,
      unitCount: units.length,
      ...(characterTypes.size === 1 && { characterType: [...characterTypes][0] }),
      cause: { actionId: context.currentAction?.id, requestId: context.currentRequest?.id },
    });
  };
}
