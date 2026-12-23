import type { EffectInterpreter } from "./EffectInterpreter";
import type { CommandContext, CommandHandler } from "./CommandRegistry";
import type { CardSearch } from "../../domain/decision/DecisionSource";
import { getZoneEntries, iterateZoneCards, PLAYER_ZONES, PlayerZone } from "../../domain/rules/PlayerZones";
import { buildFieldUnitFromComponent, shuffleZoneCards } from "./commandHandlers";
import { matchesRank, matchesSuit, rankToValue } from "./cardUtils";
import { getCharacterType, hasHaste, resolveComponentForUnit } from "./characterUtils";
import { GraveTopCoordinator } from "./GraveTopCoordinator";

const causeOf = (context: CommandContext) => ({
  actionId: context.currentAction?.id || context.currentRequest?.actionId,
  requestId: context.currentRequest?.id,
});

/** 持ち主にも中が見えない領域か。source/common/public-level.csv で「非公開」なのは、ライフと、開けていないパック */
const isUnseenByOwner = (player: any, zone: PlayerZone): boolean => zone.key === "life" || (zone.key === "pack" && player.pack?.opened !== true);

/**
 * searchCard: 自分の全ての領域から、決まったカードを1枚探す（魔王召喚の♣K など）。
 *
 * どの領域から見るかは、プレイヤーが選ぶ。見つけたら、残りは見ない（作者の答え Q-008、#675）。持ち主にも中が見えない領域
 * （ライフ、開けていないパック）を見たら、シャッフルする。選べるのは、まだ見ていない、中が見えない領域と、そのカードがある領域。
 * 中が見えている領域は、カードがなければ見ても何も変わらないので、出さない。選べるのが1つなら、聞かない。
 *
 * 見つけたカードは動かさない（どこにあるかは takeOwnCard が引く）。カードを `selection.<id>` に、見つかったかを resultId に残す。
 * 1つ選ぶたびにこの命令に戻ってくるので、もう見た領域は、選んだ結果の中に覚えておく。
 */
export function searchCardHandler(effectInterpreter: EffectInterpreter): CommandHandler {
  return (args, context) => {
    const { id, card: wanted, resultId } = args;
    const { state, playerKey } = context;
    const player = state.players[playerKey];
    const selections = (context.selections ??= {});
    const [chosenId, lookedId] = [`${id}Zone`, `${id}LookedZones`];
    const looked: CardSearch["lookedZones"][number][] = selections[lookedId] ?? [];
    const findIn = (zone: PlayerZone) =>
      [...iterateZoneCards(player)].find((c) => c.zone === zone && matchesSuit(c.card.suit, wanted.suit) && matchesRank(c.card.rank, rankToValue(c.card.rank), wanted.rank))?.card;

    let chosen: string | undefined = selections[chosenId]?.[0];
    delete selections[chosenId];
    for (;;) {
      const options = PLAYER_ZONES.filter((zone) => !looked.includes(zone.yaml) && (isUnseenByOwner(player, zone) ? getZoneEntries(player, zone).length > 0 : findIn(zone)));
      if (!chosen && options.length > 1) {
        selections[lookedId] = looked;
        return {
          interrupted: true,
          effectIndex: 0,
          effectStepId: "searchCard",
          selectionId: chosenId,
          selectionType: "option",
          candidates: options.map(({ yaml, label }) => ({ value: yaml, label })),
          search: { card: wanted, lookedZones: [...looked] },
          decisionPlayerKey: playerKey,
        };
      }
      const zone = chosen ? options.find(({ yaml }) => yaml === chosen) : options[0];
      if (chosen && !zone) throw new Error(`searchCard: 選べない領域です: ${chosen} (fail-closed)`);
      chosen = undefined;

      const found = zone && findIn(zone);
      if (zone) {
        looked.push(zone.yaml);
        effectInterpreter.dispatchEvent(
          { type: "zoneSearched", payload: { playerKey, zone: zone.yaml, card: wanted, found: found !== undefined, cause: causeOf(context) } },
          context
        );
        if (isUnseenByOwner(player, zone)) shuffleZoneCards(playerKey, zone.key as "life" | "pack", context, effectInterpreter);
      }
      if (found || !zone) {
        selections[id] = found ? [found.id] : [];
        (context.results ??= {})[resultId] = found !== undefined;
        return;
      }
    }
  };
}

/** 自分のどこかの領域から、カードを1枚だけ抜く。どこにあったかも返す。2枚以上のユニットの中なら、残りはその場に残る */
export function takeOwnCard(cardId: string, context: CommandContext): { card: any; fromZone: PlayerZone["yaml"] } {
  const { state, playerKey } = context;
  const player = state.players[playerKey];
  const place = [...iterateZoneCards(player)].find((c) => c.card.id === cardId);
  if (!place) throw new Error(`カードが、自分のどの領域にもありません: ${cardId} (fail-closed)`);
  const { card, zone, entry } = place;

  if (zone.key === "grave") {
    GraveTopCoordinator.removeCardFromGrave(player, cardId, state, playerKey, context.logRecorder);
  } else {
    const entries = getZoneEntries(player, zone);
    const isWhole = entry === card || (entry.cards?.length ?? 1) === 1;
    if (isWhole) {
      const rest = entries.filter((e) => e !== entry);
      if (zone.key === "pack") Object.assign(player.pack, { cards: rest, count: rest.length });
      else player[zone.key] = rest;
    } else if (zone.key === "field") {
      removeCardFromUnit(entry, card, context);
    } else {
      throw new Error(`1枚だけを抜けないものの中にあります: ${zone.label} (fail-closed)`);
    }
  }
  return { card, fromZone: zone.yaml };
}

/**
 * 場の、2枚以上のユニットから、カードを1枚抜く。残りのカードで、何の兵士になるかを決め直す（装備兵の中の♢K を抜いた残り。Q-008、#675）。
 *
 * 仮。#675 の答えで変わる（U-01）：公式の文に、残った兵士の向き・受けている効果・アタッカーなどの役割がどうなるかは、書いていない。
 * 今は、同じユニットのまま、全部そのまま残す（場に出たターンも変えない）。変えるときは、この関数だけを直す。
 */
function removeCardFromUnit(unit: any, card: any, context: CommandContext): void {
  const { state, playerKey, components = [] } = context;
  const before = { sourceUnitId: unit.unitId, sourceComponentId: unit.componentId, sourceCharacterType: getCharacterType(unit, components) };
  const cards = unit.cards.filter((c: any) => c !== card);
  const { id: componentId } = resolveComponentForUnit({ cards, face: unit.face, zone: "field", componentType: "character", components });
  const { kind, labels } = buildFieldUnitFromComponent({ unitId: unit.unitId, componentId, playerKey, components });
  // 装備したエースの速攻は、部品の定義でなくユニットに付いているので、エースが残っていれば付け直す（今抜くのは K だけなので、いつも残る）
  const keepsHaste = hasHaste(unit, components) && cards.some((c: any) => c.rank === "A");
  Object.assign(unit, { cards, componentId, kind, labels: keepsHaste && !labels.includes("haste") ? [...labels, "速攻"] : labels });

  context.logRecorder?.record({
    type: "unit.transformed",
    stateVersion: state.stateVersion ?? state.version ?? 1,
    playerId: playerKey,
    ...before,
    results: [{ unitId: unit.unitId, componentId, characterType: getCharacterType(unit, components), cardIds: cards.map((c: any) => c.id), face: unit.face, state: unit.state }],
    cause: causeOf(context),
  });
}
