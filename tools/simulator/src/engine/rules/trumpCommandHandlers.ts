import type { EffectInterpreter } from "./EffectInterpreter";
import type { CommandContext, CommandHandler } from "./CommandRegistry";
import type { AbilityEvaluator } from "./AbilityEvaluator";
import type { ExpressionEvaluator } from "./ExpressionEvaluator";
import { GraveTopCoordinator } from "./GraveTopCoordinator";
import { findPlacedUnit, PlacedUnit } from "./unitLookup";
import { resolveTrumpComponent } from "./trumpUtils";

/** 命令の target（対象、または selectTrump で選んだもの）の切札を探す。選んだものがないか、もう切札の置き場になければ undefined */
function findTrump(target: string, evaluator: ExpressionEvaluator, context: CommandContext): PlacedUnit | undefined {
  const value = evaluator.resolveBindingValue(target, context);
  const placed = findPlacedUnit(context.state, typeof value === "string" ? value : value?.targetUnitId);
  return placed?.zone === "trump" ? placed : undefined;
}

const causeOf = (context: CommandContext) => ({
  actionId: context.currentAction?.id || context.currentRequest?.actionId,
  requestId: context.currentRequest?.id,
});

/** setTrumpFace: 切札1枚を、表か裏にする。表にできないとき（クローズなど）は何もしない */
export function setTrumpFaceHandler(
  expressionEvaluator: ExpressionEvaluator,
  abilityEvaluator: AbilityEvaluator,
  effectInterpreter: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const { target, face } = args;
    if (face !== "up" && face !== "down") throw new Error(`setTrumpFace: face が up でも down でもありません: ${face} (fail-closed)`);
    const { state, components = [] } = context;
    const trump = findTrump(target, expressionEvaluator, context);
    if (!trump || trump.unit.face === face) return;
    if (face === "up" && abilityEvaluator.isFaceUpPrevented(trump.unit, state, components)) return;

    const { unit, ownerKey } = trump;
    const before = resolveTrumpComponent(unit, components);
    const after = resolveTrumpComponent({ ...unit, face }, components); // 表にできない札なら、変える前にここで止まる
    unit.face = face;

    context.logRecorder?.record({
      type: "unit.transformed",
      stateVersion: state.stateVersion ?? state.version ?? 1,
      playerId: ownerKey,
      sourceUnitId: unit.unitId,
      sourceComponentId: before?.id ?? "",
      sourceCharacterType: "",
      results: [
        { unitId: unit.unitId, componentId: after?.id ?? "", characterType: "", cardIds: (unit.cards ?? []).map((c: any) => c.id), face, state: unit.state ?? "charge" },
      ],
      cause: causeOf(context),
    });
    if (face === "down") return;
    for (const card of unit.cards ?? []) {
      effectInterpreter.dispatchEvent({ type: "cardRevealed", payload: { card, playerKey: ownerKey, target: "all", sourceZone: "trump" } }, context);
    }
  };
}

/** moveTrumpToGrave: 切札1枚を、持ち主の墓地に移す */
export function moveTrumpToGraveHandler(expressionEvaluator: ExpressionEvaluator, effectInterpreter: EffectInterpreter): CommandHandler {
  return (args, context) => {
    const trump = findTrump(args.target, expressionEvaluator, context);
    if (!trump) return;
    const { unit, ownerKey } = trump;
    const player = context.state.players[ownerKey];
    player.trumps = player.trumps.filter((t: any) => t !== unit);
    GraveTopCoordinator.addUnitToGrave(player, unit, context.state, ownerKey, context.logRecorder);
    for (const card of unit.cards ?? []) {
      effectInterpreter.dispatchEvent(
        { type: "cardMoved", payload: { card, fromZone: "trump", toZone: "grave", playerKey: ownerKey, cause: { type: "action", ...causeOf(context) } } },
        context
      );
    }
  };
}
