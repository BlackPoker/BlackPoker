// ダメージ判定の結果。公式のアクションリスト（act.yaml）の「ダメージ判定」のとおり。

const rank = (card) => card.slice(1);
/** 兵士1枚分の数字。Jokerの兵士（魔術士）は、まだ扱わない。 */
export const size = (card) => ({ A: 1, J: 11, Q: 12, K: 13 })[rank(card)] ?? Number(rank(card));
/** 兵士の数字。重ねたカード（装備）や、一緒にブロックする兵士は、合計する。 */
export const total = (cards) => cards.reduce((sum, card) => sum + size(card), 0);

/**
 * @param {string[]} attack アタッカーのカード。2枚以上なら、装備した兵士
 * @param {string[]} block ブロッカーのカード。兵士なら、1枚が1体。いなければ空
 * @param {boolean} [wall] ブロッカーが防壁か
 * @returns {{ attack: boolean, block: boolean, damage: number }} 墓地へ行くか。damage は、守る人が受けるダメージ
 */
export function judge(attack, block, wall = false) {
  if (!block.length) return { attack: false, block: false, damage: total(attack) };
  // 防壁は、大きさを比べない。書いてある数字が同じかだけを見て、最後に必ず墓地へ移す。
  if (wall) return { attack: block[0] === "Joker" || attack.some((card) => rank(card) === rank(block[0])), block: true, damage: 0 };
  return { attack: total(attack) <= total(block), block: total(block) <= total(attack), damage: 0 };
}
