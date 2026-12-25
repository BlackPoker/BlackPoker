// 公式のアクションリスト（tools/actionlist/original/ の act.yaml と frame.yaml）を、画面で使う形にする。
import yaml from "js-yaml";

/** 公式のデータの白いマークを、このサイトの赤いマークにそろえる。 */
const marks = (text = "") => String(text).replaceAll("♡", "♥").replaceAll("♢", "♦").trim();

/**
 * フォーマットのアクション。順番は、公式のまま。
 * @param {string} source act.yaml の中身
 * @returns {{ id: string, name: string, ruby: string, type: string, style: string, cost: string, key: string, target: string, effect: string }[]}
 */
export const actions = (source, format = "lite") => yaml.load(source).actList.flatMap(({ acts }) => acts ?? [])
  .filter((act) => act.format.split(",").includes(format))
  .map((act) => ({
    id: act.actId, name: act.actName, ruby: act.ruby ?? "", type: act.actType, style: `${act.actTrigger}-${act.actSpeed}-${act.actTime}`,
    cost: act.actCost ?? "", key: marks(act.actKey), target: marks(act.actTarget), effect: marks(act.actEffect),
  }));

/** 2枚使うときは、「♥A〜K と ♦A〜K」を「♥＋♦」に縮める。数字が限られているときは、落とさずに出す。 */
export const shortKey = (key) => key.replace(" と ", "＋").replace(/^(.)A〜K＋(.)A〜K$/, "$1＋$2");

/**
 * 入門向けのフレーム（エントリー16）で使うカードを、マークごとに分ける。
 * @param {string} source frame.yaml の中身
 */
export const entryDeck = (source) => [...marks(yaml.load(source).frames.find(({ frameId }) => frameId === "entry16").deck).matchAll(/([♠♥♦♣])(.+)/g)]
  .map(([, suit, ranks]) => ({ suit, ranks: ranks.split(",").map((rank) => rank.trim()) }));
