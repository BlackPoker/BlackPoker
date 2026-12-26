/**
 * エクストラの、能力やアクションのある切札の一覧。試験だけの部品。
 *
 * 公式の一覧（act-frame.yaml の切札）から、まだ足していないもの（PARITY_UNSUPPORTED）を除いて作る。
 * 切札を足すと、ここも増える。枚数や名前を、試験に書き並べなくてよい。
 */
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { PARITY_UNSUPPORTED } from "../../../cli/support/officialYamlParity";

export interface TrumpCard {
  /** 例: "S10" */
  readonly code: string;
  /** 画面での札の名前。例: "♠10" */
  readonly label: string;
  /** 公式の切札の名前。例: "革命" */
  readonly name: string;
}

const SUITS: Record<string, string> = { s: "♠", h: "♥", d: "♦", c: "♣" };
const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const CARDS = Object.keys(SUITS).flatMap((suit) => RANKS.map((rank) => ({ code: `${suit.toUpperCase()}${rank}`, label: `${SUITS[suit]}${rank}`, key: `${suit}${rank}` })));

const official = parse(readFileSync(new URL("../../../../../actionlist/original/act-frame.yaml", import.meta.url), "utf8"));
const trumps: any[] = official.trumpList.flatMap((entry: any) => entry.trumps ?? []);
/** 公式の一覧の切札のカード（例: 「♡2」）を、"h2" の形にする */
const keyOf = (trump: any): string => String(trump.trumpKey ?? "").trim().replace(/^[♠♤]/, "s").replace(/^[♥♡]/, "h").replace(/^[♦♢]/, "d").replace(/^[♣♧]/, "c");

/** ♠A から ♣K の順（デッキの順） */
export const TRUMP_CARDS: readonly TrumpCard[] = CARDS.flatMap(({ code, label, key }) => {
  const trump = trumps.find((t) => keyOf(t) === key);
  return trump && !PARITY_UNSUPPORTED.trumps.includes(trump.trumpId) ? [{ code, label, name: String(trump.trumpName).trim() }] : [];
});

/** 能力もアクションもない札（表にすると「未割当の切札」）。Joker のほか */
export const OTHER_CARDS = CARDS.filter(({ code }) => !TRUMP_CARDS.some((t) => t.code === code)).map(({ code, label }) => ({ code, label }));
