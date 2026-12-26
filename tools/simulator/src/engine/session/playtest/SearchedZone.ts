import type { CanonicalGameEvent } from "../../../domain/log/CanonicalMatchLog";
import { findPlayerZone, iterateZoneCards } from "../../../domain/rules/PlayerZones";
import { formatSuitSymbol, isJokerCard } from "../../rules/cardUtils";

const SUITS = "SHDC";
const suitOrder = (card: any): number => (SUITS.includes(card.suit) ? SUITS.indexOf(card.suit) : SUITS.length);
const nameCard = (card: any): string => (isJokerCard(card) ? "★Joker" : `${formatSuitSymbol(card.suit)}${card.rank}`);

/**
 * 探した札がなかった領域の、見たときの中身の文（例: "見た札（3枚）：♠2 ♡5 ♣9"）。見た本人だけに見せる。
 * 対戦の記録には、見た領域のほかの札を書かないので、見る前の盤面（prevState）から、その間に動いた札を足し引きして出す。
 * 並びは、見た後のシャッフルで変わるので、マークと数字の順にする。シャッフルした枚数と合わなければ、何も出さない。
 *
 * events の at 番目が、領域を見た記録（zone.searched）。
 */
export function describeSearchedZone(events: readonly CanonicalGameEvent[], at: number, prevState: any): string | undefined {
  const searched = events[at];
  const zone = searched?.type === "zone.searched" && !searched.found ? findPlayerZone(searched.zone) : undefined;
  if (searched?.type !== "zone.searched" || !zone) return undefined;
  const all = new Map(Object.values<any>(prevState?.players ?? {}).flatMap((player) => [...iterateZoneCards(player)].map(({ card }) => [card.id, card] as const)));
  const seen = new Set([...iterateZoneCards(prevState?.players?.[searched.playerId])].filter((c) => c.zone === zone).map(({ card }) => card.id));
  const isThisZone = (place: any) => place?.kind === "zone" && place.playerId === searched.playerId && findPlayerZone(place.zone) === zone;
  for (const e of events.slice(0, at)) {
    if (e.type !== "card.moved") continue;
    if (isThisZone(e.from)) seen.delete(e.cardId);
    if (isThisZone(e.to)) seen.add(e.cardId);
  }
  const shuffled = events[at + 1];
  const cards = [...seen].map((id) => all.get(id));
  if (shuffled?.type !== "zone.shuffled" || shuffled.cardCount !== cards.length || cards.includes(undefined)) return undefined;
  const sorted = cards.sort((a, b) => suitOrder(a) - suitOrder(b) || (a.value ?? 0) - (b.value ?? 0));
  return `見た札（${sorted.length}枚）：${sorted.map(nameCard).join(" ")}`;
}
