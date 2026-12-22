/**
 * カードのスート記号・表示形式を統一するユーティリティ。
 */

export function normalizeSuit(suit?: string): string {
  if (!suit) return "";
  const s = suit.toLowerCase();
  if (s === "h" || s === "heart" || s === "hearts" || s === "♡" || s === "♥") return "heart";
  if (s === "d" || s === "diamond" || s === "diamonds" || s === "♢" || s === "♦") return "diamond";
  if (s === "s" || s === "spade" || s === "spades" || s === "♠") return "spade";
  if (s === "c" || s === "club" || s === "clubs" || s === "♣") return "club";
  if (s === "j" || s === "joker" || s === "★") return "joker";
  return s;
}

export function formatSuitSymbol(suit?: string): string {
  const norm = normalizeSuit(suit);
  switch (norm) {
    case "spade":
      return "♠";
    case "heart":
      return "♡";
    case "diamond":
      return "♢";
    case "club":
      return "♣";
    case "joker":
      return "★";
    default:
      return suit || "";
  }
}

/**
 * 公式Webフォント (suit-regular.woff) 対応のスート記号を返します。
 * suit-regular.woff に含まれるグリフ (♠=0x2660, ♣=0x2663, ♥=0x2665, ♦=0x2666) へマッピングし、
 * OS依存フォントへのフォールバックや絵文字化を防ぎます。
 */
export function formatOfficialSuitSymbol(suit?: string): string {
  const norm = normalizeSuit(suit);
  switch (norm) {
    case "spade":
      return "♠";
    case "heart":
      return "♥";
    case "diamond":
      return "♦";
    case "club":
      return "♣";
    case "joker":
      return "★";
    default:
      return suit || "";
  }
}

/**
 * 赤スート (Heart, Diamond) かどうかを判定します。
 * ActionList公式カラー (#a22041) の適用判定に使用します。
 */
export function isRedSuit(suit?: string): boolean {
  const norm = normalizeSuit(suit);
  return norm === "heart" || norm === "diamond";
}


export function isJokerCard(card?: any): boolean {
  if (!card) return false;
  return (
    card.suit === "J" ||
    card.rank === "0" ||
    normalizeSuit(card.suit) === "joker" ||
    card.code?.toUpperCase().includes("JOKER") ||
    false
  );
}

export function formatCardDisplay(card?: {
  id?: string;
  suit?: string;
  rank?: string;
  value?: number;
  code?: string;
  visibility?: string;
} | string): string {
  if (!card) return "";
  if (typeof card === "string") {
    const trimmed = card.trim();
    if (trimmed.toLowerCase() === "jk" || trimmed.toLowerCase() === "joker") {
      return "Joker";
    }
    const match = trimmed.match(/^([shdcSHDC♠♡♢♣])(10|[2-9ajqkAJQK])$/);
    if (match) {
      const symbol = formatSuitSymbol(match[1]);
      const rank = match[2].toUpperCase();
      return `${symbol}${rank}`;
    }
    return card;
  }
  if (card.visibility === "HIDDEN" || (!card.suit && !card.rank)) return "🂠";
  if (isJokerCard(card)) return "Joker";

  const symbol = formatSuitSymbol(card.suit);
  const rank = card.rank !== undefined ? String(card.rank) : "";
  return `${symbol}${rank}`;
}

export function formatCardList(cards?: any[]): string {
  if (!Array.isArray(cards) || cards.length === 0) return "";
  return cards.map(formatCardDisplay).join(", ");
}

/**
 * ランク文字列を数値 (1〜13) に変換
 */
export function rankToValue(rank: string | number): number {
  if (typeof rank === "number") return rank;
  const r = rank.toUpperCase();
  if (r === "A") return 1;
  if (r === "J") return 11;
  if (r === "Q") return 12;
  if (r === "K") return 13;
  if (r === "JOKER") return 0;
  const num = parseInt(r, 10);
  if (!isNaN(num)) return num;
  return 0;
}

/**
 * スートの一致判定 (単一文字列または配列)
 */
export function matchesSuit(cardSuit?: string, expectedSuit?: string | readonly string[]): boolean {
  if (!expectedSuit) return true;
  const normCard = normalizeSuit(cardSuit);
  if (Array.isArray(expectedSuit)) {
    return expectedSuit.some((s) => normalizeSuit(s) === normCard);
  }
  return normCard === normalizeSuit(typeof expectedSuit === "string" ? expectedSuit : undefined);
}



/**
 * ランクの一致判定 (単一文字列、配列、範囲 "A..K" 等)
 */
export function matchesRank(cardRank: string, cardValue: number, expectedRank: any): boolean {
  if (!expectedRank) return true;

  if (Array.isArray(expectedRank)) {
    return expectedRank.some((r) => String(r).toLowerCase() === String(cardRank).toLowerCase());
  }

  if (typeof expectedRank === "string") {
    if (expectedRank.includes("..")) {
      const [start, end] = expectedRank.split("..");
      const startVal = rankToValue(start);
      const endVal = rankToValue(end);
      const val = cardValue || rankToValue(cardRank);
      return val >= startVal && val <= endVal;
    } else {
      return expectedRank.toLowerCase() === cardRank.toLowerCase();
    }
  }

  // YAML で引用符を忘れた数字（rank: 5）などを、「どのカードでもよい」と読まない
  throw new Error(`rank の条件が文字ではありません: ${JSON.stringify(expectedRank)} (fail-closed)`);
}

/**
 * 兵士の構成カードのいずれかの rank と 防壁カードの rank が一致するかどうか
 */
export function matchesPrintedRank(attackerCards: any[], bulwarkCard?: any): boolean {
  if (!bulwarkCard || !Array.isArray(attackerCards)) return false;
  const bulwarkRank = String(bulwarkCard.rank).toUpperCase();
  return attackerCards.some((c: any) => String(c.rank).toUpperCase() === bulwarkRank);
}

/**
 * 短縮ASCIIカードコード (スート小文字 + ランク: s2, h8, d5, cA, dK, jk 等)
 */
export function formatCardCodeShort(card: any): string {
  if (!card) return "";
  if (typeof card === "string") {
    const suit = card.charAt(0);
    const rest = card.slice(1);
    if (suit === "H" || suit === "h" || suit === "♡") return `h${rest}`;
    if (suit === "D" || suit === "d" || suit === "♢") return `d${rest}`;
    if (suit === "S" || suit === "s" || suit === "♠") return `s${rest}`;
    if (suit === "C" || suit === "c" || suit === "♣") return `c${rest}`;
    return card.toLowerCase();
  }
  const normSuit = normalizeSuit(card.suit);
  const suitPrefix =
    normSuit === "heart"
      ? "h"
      : normSuit === "diamond"
      ? "d"
      : normSuit === "spade"
      ? "s"
      : normSuit === "club"
      ? "c"
      : normSuit === "joker"
      ? "jk"
      : String(card.suit || "").toLowerCase();
  const rank = String(card.rank || "").toUpperCase();
  if (suitPrefix === "jk") return "jk";
  return `${suitPrefix}${rank}`;
}

/**
 * 指定カードがゲーム盤面の主要ゾーン（hand, field, fog, grave, life）のいずれかに存在するか判定します。
 */
export function isCardInGameZones(cardId: string, state: any): boolean {
  if (!cardId || !state?.players) return false;
  for (const player of Object.values<any>(state.players)) {
    // 1. hand
    if (Array.isArray(player.hand) && player.hand.some((c: any) => c?.id === cardId)) {
      return true;
    }
    // 2. field
    if (Array.isArray(player.field)) {
      for (const unit of player.field) {
        if (unit?.card?.id === cardId) {
          return true;
        }
        if (Array.isArray(unit.cards) && unit.cards.some((c: any) => c?.id === cardId)) {
          return true;
        }
      }
    }
    // 3. fog
    if (Array.isArray(player.fog)) {
      for (const fog of player.fog) {
        if (fog.card?.id === cardId) return true;
        if (Array.isArray(fog.cards) && fog.cards.some((c: any) => c?.id === cardId)) {
          return true;
        }
      }
    }
    // 4. grave
    if (Array.isArray(player.grave)) {
      for (const g of player.grave) {
        if (g?.id === cardId) return true;
        if (Array.isArray(g?.cards) && g.cards.some((c: any) => c?.id === cardId)) {
          return true;
        }
      }
    }
    // 5. life
    if (Array.isArray(player.life) && player.life.some((c: any) => c?.id === cardId)) {
      return true;
    }
    // 6. pack
    if (player.pack && Array.isArray(player.pack.cards) && player.pack.cards.some((c: any) => c?.id === cardId)) {
      return true;
    }
    // 7. rareCards
    if (Array.isArray(player.rareCards) && player.rareCards.some((c: any) => c?.id === cardId)) {
      return true;
    }
    // 8. trumps
    if (Array.isArray(player.trumps)) {
      for (const trump of player.trumps) {
        if (trump?.id === cardId || trump?.card?.id === cardId) {
          return true;
        }
        if (Array.isArray(trump?.cards) && trump.cards.some((c: any) => c?.id === cardId)) {
          return true;
        }
      }
    }
  }
  return false;
}

export const CANONICAL_NORMAL_SUITS = new Set([
  "spade",
  "heart",
  "diamond",
  "club",
]);

export const CANONICAL_NORMAL_RANKS = new Set([
  "A",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "10",
  "J",
  "Q",
  "K",
]);

/**
 * Canonical Joker 判定:
 * suit を normalizeSuit して "joker" かつ rank を大文字・トリムして "JOKER" であること。
 */
export function isCanonicalJokerCard(card?: any): boolean {
  if (!card || typeof card !== "object") return false;
  if (!card.suit || card.rank === undefined || card.rank === null) return false;
  const suitNorm = normalizeSuit(card.suit);
  const rankNorm = String(card.rank).trim().toUpperCase();
  return suitNorm === "joker" && rankNorm === "JOKER";
}

/**
 * Canonical Normal Card 判定:
 * suit が S/H/D/C または normalizeSuit で "spade"/"heart"/"diamond"/"club" へ正規化可能
 * かつ rank が A, 2..10, J, Q, K のいずれか（大文字・トリム後）であること。
 */
export function isCanonicalNormalCard(card?: any): boolean {
  if (!card || typeof card !== "object") return false;
  if (!card.suit || card.rank === undefined || card.rank === null) return false;
  const suitNorm = normalizeSuit(card.suit);
  const rankNorm = String(card.rank).trim().toUpperCase();
  return CANONICAL_NORMAL_SUITS.has(suitNorm) && CANONICAL_NORMAL_RANKS.has(rankNorm);
}

/**
 * Canonical Printed Card 判定:
 * Canonical Joker または Canonical Normal Card のいずれかであること。
 */
export function isCanonicalPrintedCard(card?: any): boolean {
  return isCanonicalJokerCard(card) || isCanonicalNormalCard(card);
}

/**
 * 2枚のカードが印刷上同じカード（same printed card）であるかを判定します。
 * - physical card ID や出現順 (occurrence) は比較しません。
 * - 両方が canonical printed card でなければ fail-closed で false を返します。
 * - Canonical Joker 同士は一致 (true) と判定します。
 * - Normal Card 同士は normalized suit の一致 かつ canonical rank 文字列の一致を評価します。
 *   ※ "1" と "A" の同一視は行いません（"1" は canonical rank 外）。
 */
export function isSamePrintedCard(a?: any, b?: any): boolean {
  if (!isCanonicalPrintedCard(a) || !isCanonicalPrintedCard(b)) {
    return false;
  }

  const isJokerA = isCanonicalJokerCard(a);
  const isJokerB = isCanonicalJokerCard(b);
  if (isJokerA || isJokerB) {
    return isJokerA && isJokerB;
  }

  const suitA = normalizeSuit(a.suit);
  const suitB = normalizeSuit(b.suit);
  if (suitA !== suitB) return false;

  const rankA = String(a.rank).trim().toUpperCase();
  const rankB = String(b.rank).trim().toUpperCase();
  return rankA === rankB;
}

