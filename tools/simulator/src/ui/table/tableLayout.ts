/**
 * 卓の上の置き方の計算。公式の配置図（source/frame/images/extra）を、カードの幅を1とした長さに直したもの。
 * 座標は自分側（手前）で書く。相手側は、部品ごと180度回す。
 */

/** カードの高さ（ポーカーサイズ 2.5 : 3.5） */
export const CARD_HEIGHT = 1.4;
/** 卓の幅と高さ。カードの大きさは、この長さが画面に収まるように決める（table.css の --c と同じ値） */
export const TABLE_WIDTH = 10.8;
export const TABLE_HEIGHT = 8.7;

export const UNIT_GAP = 0.18;
const HAND_MIN_ROOM = 2.6;
const SIDE_MARGIN = 0.15;

/** 横向きの切札が、ライフの下から出る長さ */
export const TRUMP_PEEK = 0.55;
/** 2枚目の切札を、下へずらす長さ。1枚目はライフの上のふち、2枚目は下のふちにそろう */
export const TRUMP_STEP = CARD_HEIGHT - 1;

/** 傾けて置くパックと、その下から直角に出るレアカード。左と上は、回す前の札の場所 */
export const PACK = { left: 0.6, top: 0.12, angle: 45 };
/** レアカードは、隠れる側の端がパックの外側の端に重なるまで差し込む。見えるのは、札の高さと幅の差の分 */
const RARE_SHIFT = ((CARD_HEIGHT - 1) / 2) * Math.SQRT1_2;
export const RARE = { left: PACK.left + RARE_SHIFT, top: PACK.top + RARE_SHIFT, angle: -45 };

/** 重ねた札を、1枚ごとにずらす長さ。後ろの札の、角の数字とマークが見える */
export function stackStep(cardCount: number): number {
  return cardCount <= 1 ? 0 : Math.min(0.27, 0.54 / (cardCount - 1));
}

/** ユニットが場でとる幅。ドライブ状態は横向きなので、カードの高さの分になる */
export function unitWidth(cardCount: number, isDrive: boolean): number {
  return isDrive ? CARD_HEIGHT : 1 + stackStep(cardCount) * Math.max(0, cardCount - 1);
}

export function rowWidth(widths: readonly number[]): number {
  return widths.reduce((sum, w) => sum + w, 0) + UNIT_GAP * Math.max(0, widths.length - 1);
}

/** 場の列が収まらないとき、その列のカードだけを小さくする割合 */
export function rowScale(width: number, room: number): number {
  return width <= room ? 1 : room / width;
}

export interface SideRooms {
  /** 場の右端（卓の右のふちから）。ここから左へ並べる */
  readonly fieldRight: number;
  readonly soldiers: number;
  readonly bulwarks: number;
  readonly fogLeft: number;
}

/** 場の2列が使える幅。左はパックとフォグ（兵士の列）、手札（防壁の列）が使う */
export function sideRooms({ hasTrumpZone, hasPack, fogCount }: { hasTrumpZone: boolean; hasPack: boolean; fogCount: number }): SideRooms {
  const fieldRight = SIDE_MARGIN + 1 + (hasTrumpZone ? TRUMP_PEEK : 0) + 0.3;
  const fogLeft = hasPack ? 2.6 : 0.3;
  const fog = fogCount > 0 ? 1.3 + fogStep(fogCount) * (fogCount - 1) : 0;
  return {
    fieldRight,
    fogLeft,
    soldiers: TABLE_WIDTH - fieldRight - fogLeft - fog - 0.1,
    bulwarks: TABLE_WIDTH - fieldRight - HAND_MIN_ROOM - 0.85,
  };
}

/** フォグを2枚以上置くときに、1枚ごとにずらす長さ */
export const fogStep = (count: number): number => (count <= 1 ? 0 : Math.min(0.45, 1 / (count - 1)));

/** 手札が使える幅。防壁の列が空けた分だけ広げる */
export function handRoom(bulwarkRowWidth: number, fieldRight: number): number {
  return Math.max(HAND_MIN_ROOM, TABLE_WIDTH - fieldRight - bulwarkRowWidth - 1);
}

export interface FanCard {
  readonly x: number;
  readonly y: number;
  readonly angle: number;
}

/** 手札を扇に広げる。どの札も、左の角の数字とマークが見えるように、左から順に重ねる */
export function fanCards(count: number, room: number): FanCard[] {
  const step = count <= 1 ? 0 : Math.min(0.46, (room - 1) / (count - 1));
  const turn = count <= 1 ? 0 : Math.min(5, 30 / (count - 1));
  const middle = (count - 1) / 2;
  return Array.from({ length: count }, (_, i) => {
    const angle = (i - middle) * turn;
    return { x: i * step, y: (1 - Math.cos((angle * Math.PI) / 180)) * 3, angle };
  });
}

/** フォグの傾き。対象の方へ向ける。対象を取らないフォグ（フォースなど）は傾けない（公式ルール「フォグの置き方」） */
export function fogAngle(target: "own" | "opponent" | "none"): number {
  return target === "own" ? 58 : target === "opponent" ? 32 : 0;
}

/** 山札の厚み。知らされていない枚数（相手の10枚以上のライフ）は、いつも同じ厚みにして、枚数を伝えない */
export function pileLayers(count: number | undefined): number {
  if (count === undefined) return 5;
  return Math.min(8, Math.ceil(count / 4));
}

/** 手で置いたような、わずかな傾き（度）。同じ名前なら、いつも同じ */
export function handPlacedTilt(name: string): number {
  let hash = 7;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) % 9973;
  return ((hash % 100) / 100 - 0.5) * 2.4;
}
