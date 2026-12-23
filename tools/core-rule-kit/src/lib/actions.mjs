// 公式のアクションリスト（tools/actionlist/original/act.yaml）から、手札のカードごとに、できることを引けるデータを作る。
import { createHash } from "node:crypto";
import yaml from "js-yaml";

export const SUITS = ["♠", "♥", "♦", "♣"];
export const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
/** 手札にある、全部のカード。 */
export const CARDS = [...SUITS.flatMap((suit) => RANKS.map((rank) => suit + rank)), "Joker"];
const COSTS = { B: (n) => `防壁${n}体を横向きに`, L: (n) => `${n}点ダメージを受ける`, D: (n) => `ほかの手札を${n}枚捨てる` };

/** 公式のデータの白いマークを、このサイトの赤いマークにそろえる。 */
const marks = (text = "") => text.replaceAll("♡", "♥").replaceAll("♢", "♦").trim();

/**
 * 「キーカード」の書き方（2〜10、♥A〜10、♥A〜K と ♦A〜K、Joker）を、使えるカードに変える。
 * pair は、一緒に使うもう1枚のマーク。読めない書き方なら undefined。
 * @param {string} key
 * @returns {{ cards: string[], pair?: Record<string, string> } | undefined}
 */
export function keyCards(key) {
  if (key === "Joker") return { cards: ["Joker"] };
  const parts = marks(key).split(" と ").map((part) => {
    const [, suit, first, last = first] = part.match(/^([♠♥♦♣])?(A|10|[2-9JQK])(?:〜(A|10|[2-9JQK]))?$/) ?? [];
    return first && { suit, cards: (suit ? [suit] : SUITS).flatMap((s) => RANKS.slice(RANKS.indexOf(first), RANKS.indexOf(last) + 1).map((rank) => s + rank)) };
  });
  if (parts.some((part) => !part?.cards.length) || parts.length > 2) return;
  const [one, two] = parts;
  if (!two) return { cards: one.cards };
  if (one.suit && two.suit && one.suit !== two.suit) return { cards: [...one.cards, ...two.cards], pair: { [one.suit]: two.suit, [two.suit]: one.suit } };
}

/** コストの書き方（BBL など）を、することの言葉に変える。 */
export const costText = (cost = "") => [...new Set(cost)].map((sign) => COSTS[sign]?.([...cost].filter((c) => c === sign).length) ?? sign).join("＋");

/** そのアクションの短い説明が、強さや速攻（出した番に攻撃できること）に触れているキャラクター。 */
const CHARACTERS = { summonsSoldier: ["soldier"], summonsHero: ["hero"], summonsAce: ["ace"], mountSoldier: ["armedsoldier"], attack: ["ace", "armedsoldier"] };

/** 公式の文が変わったかを見分ける印。画面に出す公式の文から作る。 */
const stamp = (...texts) => createHash("sha256").update(JSON.stringify(texts)).digest("hex").slice(0, 8);

/**
 * フォーマットのアクションを、使うカードごとの組に分ける。
 * @param {string} source act.yaml の中身
 * @param {Record<string, { text: string, for: string }>} short やさしい言い方の短い説明。for が今の公式の文と合わないときは、使わずに公式の文を出す。
 * @returns {{ list: import("./catalog").Act[], total: number }}
 */
export function actions(source, short, format = "lite") {
  const data = yaml.load(source), all = data.actList.flatMap(({ acts }) => acts ?? []), chars = data.charList.flatMap(({ chars }) => chars ?? []);
  const list = all.filter((act) => act.format.split(",").includes(format)).map((act) => {
    // 防壁設置だけは、手札のどのカードも使えるので、公式のデータにキーカードの欄がない。
    const key = act.actId === "setBulwark" ? { cards: CARDS } : act.actKey && keyCards(String(act.actKey));
    const official = [["キーカード", act.actKey], ["コスト", act.actCost && "$" + act.actCost], ["起動条件", act.actActCond], ["誘発条件", act.actTriggerCond], ["対象", act.actTarget], ["効果", act.actEffect], ["注", act.actNote],
      ...chars.filter(({ charId }) => CHARACTERS[act.actId]?.includes(charId)).map((char) => [char.charName, `サイズ：${char.charSize}\nラベル：${char.charLabel}${char.charAbility ? "\n能力：" + char.charAbility : ""}`])].flatMap(([name, text]) => text ? [[name, marks(String(text))]] : []);
    const style = `${act.actTrigger}-${act.actSpeed}-${act.actTime}`, now = stamp(style, official), fresh = short[act.actId]?.for === now;
    return {
      id: act.actId, name: act.actName, ruby: act.ruby ?? "",
      cards: key?.cards, pair: key?.pair,
      // どの組に出すか。auto は自分では起こさないもの、free はカードを使わないもの、odd はキーカードの書き方が読めないもの。
      group: act.actTrigger === "誘発" ? "auto" : !act.actKey && !key ? "free" : !key ? "odd" : act.actTime === "クイック" ? "quick" : key.pair ? "pair" : "main",
      instant: act.actSpeed === "即時", cost: costText(act.actCost), fresh,
      text: fresh ? short[act.actId].text : marks(act.actEffect),
      official, style, stamp: now,
    };
  });
  return { list, total: all.length };
}
