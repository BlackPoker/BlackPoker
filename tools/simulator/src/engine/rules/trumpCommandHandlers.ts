import type { EffectInterpreter } from "./EffectInterpreter";
import type { CommandContext, CommandHandler } from "./CommandRegistry";
import type { AbilityEvaluator } from "./AbilityEvaluator";
import type { ExpressionEvaluator } from "./ExpressionEvaluator";
import { GraveTopCoordinator } from "./GraveTopCoordinator";
import { ActionActivationConditionEvaluator } from "./ActionActivationConditionEvaluator";
import { matchesRank, matchesSuit, rankToValue } from "./cardUtils";
import { iterateZoneCards } from "../../domain/rules/PlayerZones";
import { matchesUnitCondition } from "./characterUtils";
import { takeOwnCard } from "./cardSearchHandlers";
import { buildFieldUnitFromComponent } from "./commandHandlers";
import { enumeratePhysicalCardsInGrave } from "./graveCardUtils";
import { getRequestKeyCards } from "./keyCardUtils";
import { createUnitId } from "./unitIds";
import { findPlacedUnit, listPlacedUnits, PlacedUnit } from "./unitLookup";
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

/** 切札1枚を、表か裏にする。もうその向きのときと、表にできないとき（クローズなど）は何もしない */
function turnTrump({ unit, ownerKey }: PlacedUnit, face: "up" | "down", abilityEvaluator: AbilityEvaluator, effectInterpreter: EffectInterpreter, context: CommandContext): void {
  const { state, components = [] } = context;
  if (unit.face === face) return;
  if (face === "up" && abilityEvaluator.isFaceUpPrevented(unit, state, components)) return;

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
}

/** 切札1枚を、持ち主の墓地に移す */
function discardTrump({ unit, ownerKey }: PlacedUnit, effectInterpreter: EffectInterpreter, context: CommandContext): void {
  const player = context.state.players[ownerKey];
  player.trumps = player.trumps.filter((t: any) => t !== unit);
  GraveTopCoordinator.addUnitToGrave(player, unit, context.state, ownerKey, context.logRecorder);
  for (const card of unit.cards ?? []) {
    effectInterpreter.dispatchEvent(
      { type: "cardMoved", payload: { card, fromZone: "trump", toZone: "grave", playerKey: ownerKey, cause: { type: "action", ...causeOf(context) } } },
      context
    );
  }
}

/** setTrumpFace: 切札1枚を、表か裏にする */
export function setTrumpFaceHandler(
  expressionEvaluator: ExpressionEvaluator,
  abilityEvaluator: AbilityEvaluator,
  effectInterpreter: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const { target, face } = args;
    if (face !== "up" && face !== "down") throw new Error(`setTrumpFace: face が up でも down でもありません: ${face} (fail-closed)`);
    const trump = findTrump(target, expressionEvaluator, context);
    if (trump) turnTrump(trump, face, abilityEvaluator, effectInterpreter, context);
  };
}

/** 切札1枚が、書いてあるカード（スートと数字）か */
const isTrumpCard = (unit: any, card: any): boolean => unit.cards.some((c: any) => matchesSuit(c.suit, card.suit) && matchesRank(c.rank, rankToValue(c.rank), card.rank));

/** setMatchingTrumpFace: 自分の切札のうち、カードが当てはまるものを、表か裏にする（追撃） */
export function setMatchingTrumpFaceHandler(abilityEvaluator: AbilityEvaluator, effectInterpreter: EffectInterpreter): CommandHandler {
  return (args, context) => {
    const { card, face } = args;
    if (face !== "up" && face !== "down") throw new Error(`setMatchingTrumpFace: face が up でも down でもありません: ${face} (fail-closed)`);
    for (const placed of listPlacedUnits(context.state)) {
      if (placed.zone === "trump" && placed.ownerKey === context.playerKey && isTrumpCard(placed.unit, card)) turnTrump(placed, face, abilityEvaluator, effectInterpreter, context);
    }
  };
}

/** setAllTrumpFace: 両方のプレイヤーの切札を全部、表か裏にする */
export function setAllTrumpFaceHandler(abilityEvaluator: AbilityEvaluator, effectInterpreter: EffectInterpreter): CommandHandler {
  return (args, context) => {
    const { face } = args;
    if (face !== "up" && face !== "down") throw new Error(`setAllTrumpFace: face が up でも down でもありません: ${face} (fail-closed)`);
    for (const placed of listPlacedUnits(context.state)) {
      if (placed.zone === "trump") turnTrump(placed, face, abilityEvaluator, effectInterpreter, context);
    }
  };
}

/** moveTrumpToGrave: 切札1枚を、持ち主の墓地に移す */
export function moveTrumpToGraveHandler(expressionEvaluator: ExpressionEvaluator, effectInterpreter: EffectInterpreter): CommandHandler {
  return (args, context) => {
    const trump = findTrump(args.target, expressionEvaluator, context);
    if (trump) discardTrump(trump, effectInterpreter, context);
  };
}

/** moveMatchingTrumpsToGrave: 自分の切札のうち、表裏とカードが当てはまるものを、墓地に移す */
export function moveMatchingTrumpsToGraveHandler(effectInterpreter: EffectInterpreter): CommandHandler {
  return (args, context) => {
    const { face, card } = args;
    for (const placed of listPlacedUnits(context.state)) {
      const { unit, ownerKey, zone } = placed;
      if (zone !== "trump" || ownerKey !== context.playerKey || (face && unit.face !== face)) continue;
      if (isTrumpCard(unit, card)) discardTrump(placed, effectInterpreter, context);
    }
  };
}

/** checkActiveComponent: 決まった切札が、今、置いてあるか（「切札の♠Jが表の場合」）を、resultId に残す */
export function checkActiveComponentHandler(): CommandHandler {
  return (args, context) => {
    const { relation, component, face = "up", resultId } = args;
    const { state, playerKey, components } = context;
    const activeComponent = { relation, component, face };
    (context.results ??= {})[resultId] = ActionActivationConditionEvaluator.evaluate({ activeComponent }, { state, playerKey, components }).isLegal;
  };
}

/**
 * summonUnitWithTrump: 自分の表切札とキーカード（リアニメーターなど）か、選んだカード（card。魔王など）をあわせて、1体のユニットとして場に出す。
 * その表切札がなければ、何もしない。キーカードは、ほかのアクションと同じように墓地へ移り、選んだカードは、あった所に残る。
 */
export function summonUnitWithTrumpHandler(expressionEvaluator: ExpressionEvaluator, effectInterpreter: EffectInterpreter): CommandHandler {
  return (args, context) => {
    const { trump: trumpId, component: componentId, state: unitState = "charge", card: cardRef } = args;
    const { state, playerKey, components = [], currentRequest } = context;
    const player = state.players[playerKey];
    const placed = player.trumps.find((unit: any) => unit.face === "up" && resolveTrumpComponent(unit, components)?.id === trumpId);
    if (!placed) return;

    const chosenIds: string[] = cardRef === undefined ? [] : expressionEvaluator.resolveBindingValue(cardRef, context) ?? [];
    if (cardRef !== undefined && chosenIds.length !== 1) throw new Error(`summonUnitWithTrump: あわせるカードは1枚です: ${chosenIds.length}枚 (fail-closed)`);
    const others = cardRef === undefined ? (currentRequest ? getRequestKeyCards(currentRequest) : []) : [...iterateZoneCards(player)].filter(({ card }) => card.id === chosenIds[0]).map(({ card }) => card);
    const cards = [...placed.cards, ...others];
    const component = components.find((c) => c.id === componentId);
    if (others.length === 0 || !component || !matchesUnitCondition(component, { cards, face: "up" })) {
      throw new Error(`summonUnitWithTrump: 切札とあわせるカードが、${componentId} の条件に合いません (fail-closed)`);
    }

    const otherZone = cardRef === undefined ? "request" : takeOwnCard(chosenIds[0], context).fromZone;
    const unitId = createUnitId(state, playerKey);
    player.trumps = player.trumps.filter((unit: any) => unit !== placed);
    player.field.push({ ...buildFieldUnitFromComponent({ unitId, componentId, playerKey, face: "up", state: unitState, components, turnCount: state.turnCount ?? 1 }), cards });

    for (const card of cards) {
      const fromZone = placed.cards.includes(card) ? "trump" : otherZone;
      effectInterpreter.dispatchEvent(
        { type: "cardMoved", payload: { card, fromZone, toZone: "field", playerKey, targetUnitId: unitId, cause: { type: "effect", command: "summonUnitWithTrump", ...causeOf(context) } } },
        context
      );
    }
  };
}

/** moveCardToTrump: 自分の墓地から、当てはまるカードを1枚、自分の切札の置き場に置く（再生）。同じカードは1枚しかないので、聞かない。なければ、何もしない */
export function moveCardToTrumpHandler(effectInterpreter: EffectInterpreter): CommandHandler {
  return (args, context) => {
    const { from, card: wanted, face = "up" } = args;
    if (from !== "grave") throw new Error(`moveCardToTrump: 未対応の移動元です: ${from} (fail-closed)`);
    const { state, playerKey } = context;
    const player = state.players[playerKey];
    const found = enumeratePhysicalCardsInGrave(player.grave).find((c) => matchesSuit(c.suit, wanted.suit) && matchesRank(c.rank, rankToValue(c.rank), wanted.rank));
    if (!found) return;

    const card = GraveTopCoordinator.removeCardFromGrave(player, found.id, state, playerKey, context.logRecorder);
    player.trumps.push({ unitId: createUnitId(state, playerKey), face, cards: [card] });
    effectInterpreter.dispatchEvent(
      { type: "cardMoved", payload: { card, fromZone: "grave", toZone: "trump", playerKey, cause: { type: "effect", command: "moveCardToTrump", ...causeOf(context) } } },
      context
    );
  };
}
