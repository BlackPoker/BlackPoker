import type { DecisionRequest } from "../../domain/decision/DecisionRequest";
import type { DecisionResponse } from "../../domain/decision/DecisionResponse";
import type { CardView, PlayerObservation, UnitView } from "../../domain/decision/PlayerObservation";
import { paysOnlyCost } from "../session/playtest/EmptyChoice";
import type { DecisionPolicy } from "../simulation/DecisionPolicy";

const toCard = (card: CardView) =>
  card.visibility === "KNOWN" ? { id: card.cardInstanceId, suit: card.suit, rank: card.rank, value: card.value } : { id: card.opaqueCardId ?? "hidden" };
const toUnit = (unit: UnitView) => ({ ...unit, cards: unit.cards.map(toCard) });

/** AI に見えている盤面を、paysOnlyCost が読む形に直す。見えない札は、中身を書かない */
function toVisibleState({ turnPlayerId, turnCount, players }: PlayerObservation) {
  return {
    turnPlayer: turnPlayerId,
    turnCount,
    players: Object.fromEntries(
      players.map((p) => [
        p.playerId,
        {
          hand: p.handCards.map(toCard),
          field: p.field.map(toUnit),
          trumps: p.trumps.map(toUnit),
          grave: p.grave.map((entry) => ("cards" in entry ? toUnit(entry) : toCard(entry))),
          fog: p.fog,
        },
      ])
    ),
  };
}

/** 選べるものが今1つもなく、コストだけを払うことになる手の番号。AI に渡される依頼（見えるもの）だけで決める */
export function findCostOnlyPatterns({ source, playerId, observation, catalog, patterns }: Readonly<DecisionRequest>): Set<number> {
  const found = new Set<number>();
  if (source?.type !== "ACTION_REQUEST") return found;
  let state: ReturnType<typeof toVisibleState> | undefined;
  const checked = new Map<string, boolean>(); // 対象だけが違う手は、同じ答えになる
  patterns.forEach(({ actionSelectionRef, costPaymentRef, keyCardSelectionRef }, index) => {
    if (actionSelectionRef === undefined) return;
    const key = `${actionSelectionRef}:${costPaymentRef}:${keyCardSelectionRef}`;
    if (!checked.has(key)) {
      const { actionId } = catalog.actions[actionSelectionRef];
      const keyCardIds = catalog.cardSelections[keyCardSelectionRef ?? -1]?.cardIds;
      checked.set(key, paysOnlyCost(actionId, (state ??= toVisibleState(observation)), playerId, catalog.costPayments[costPaymentRef ?? -1], keyCardIds));
    }
    if (checked.get(key)) found.add(index);
  });
  return found;
}

/**
 * 選べるものが今1つもなく、コストだけを払うことになる手を、AI に見せる候補から外す（#755）。
 * 盤面と手の特徴（v6）は切札の表裏を数えないので、重みを育てても、表にできる切札がないクイックオープンを見分けられない。
 *
 * - パスと、効果の中で選ぶことは外さない。外すと何も残らないときは、外さない。
 * - withoutRepeats の内側で使う。外側で使うと、残りが繰り返しの手だけになったときに、withoutRepeats がそれを外せず、終わらなくなることがある。
 */
export function withoutCostOnlyActions(policy: DecisionPolicy): DecisionPolicy {
  // 名前・種類・設定は、もとの AI のものがそのまま見える。decide は choose を呼ぶので、choose だけを包む
  return Object.assign(Object.create(policy), {
    choose(request: Readonly<DecisionRequest>): DecisionResponse {
      const costOnly = findCostOnlyPatterns(request);
      const rest = [...request.patterns.keys()].filter((i) => !costOnly.has(i));
      if (costOnly.size === 0 || rest.length === 0) return policy.choose(request);
      const response = policy.choose({ ...request, patterns: rest.map((i) => request.patterns[i]) });
      return { ...response, selectedPatternRef: rest[response.selectedPatternRef] };
    },
  });
}
