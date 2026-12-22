import kits from "../data/kits.json";
import version from "../../../actionlist/original/version.json";
import { validate } from "./validate.mjs";
import { tableErrors } from "./table.mjs";
import guide from "../data/guide.json";

type Player = "A" | "B";
/** 札の置き場所。チャージとドライブは、場での状態。 */
export type Place = "ライフ" | "手札" | "ステージ" | "チャージ" | "ドライブ" | "墓地" | "これから" | "実行済み";
export interface TableCard {
  owner: Player;
  /** 最初の手順での場所 */
  at: Place;
  /** 場に出る札だけ */
  kind?: "兵士" | "防壁";
  slot?: number;
  /** 表が見える手順がある札だけ */
  face?: string;
  /** キーカードになる札だけ。ステージでのアクション名 */
  request?: string;
  /** カードを配る前の場面で、リクエストを表す、仮想の札 */
  virtual?: boolean;
}
export interface BattlePair {
  attacker: string;
  blocker: string;
  verdict: string;
  result: string;
}
export interface Step {
  heading: string;
  turn: string;
  chance: string;
  focus: string;
  stage: string[];
  stagePlayers?: string[];
  passBy?: Player;
  say?: { by: Player; text: string };
  instant?: string;
  moves?: Record<string, Place>;
  /** 動く物に付ける吹き出しを、自動の文から変えるとき。動かない物を書くと、最後に指して説明する。2つ以上は、配列で書く。 */
  notes?: Record<string, string | string[]>;
  /** 札を配る前の場面 */
  empty?: boolean;
  cards: string;
  move: string;
  reason: string;
  combatPhase?: "ready" | "attackers" | "blockers" | "result";
}
export interface Case {
  id: string;
  title: string;
  category: string;
  /** 何を見る例か。一覧と、再生の前に出す。 */
  goal: string;
  setup: string;
  note: string;
  related: string[];
  actions: string[];
  verifiedRule: string;
  formats: string[];
  frame: string;
  kit: string;
  table: { life: Record<Player, number>; cards: Record<string, TableCard> };
  steps: Step[];
  battle?: BattlePair[];
}
export type Attributes = Record<string, string>;
/** 手順の中の1つの動き。set は変える物と属性（空なら全部）、text は変える文字、note は at に付ける吹き出し。 */
export interface Beat {
  set: Record<string, string[]>;
  text: Record<string, string>;
  at?: string;
  note?: string;
}
/** 1手順の盤面。属性と文字をそのまま持つ。 */
export interface Frame {
  board: Attributes;
  cards: Record<string, Attributes>;
  papers: Record<string, Attributes>;
  text: Record<string, string>;
  beats: Beat[];
}
/** 「使ってみる」の、1本につながった対戦の流れ。盤面の形は教材と同じ。 */
export interface Story {
  /** まとまりの名前と、再生の前に見せる、何をするかの説明 */
  chapters: { name: string; text: string }[];
  actions: string[];
  table: Case["table"];
  battle?: BattlePair[];
  steps: (Omit<Step, "heading" | "cards" | "move" | "reason"> & { chapter: number; caption: string })[];
}
const modules = import.meta.glob<Case>("../data/cases/*.json", {
  eager: true,
  import: "default",
});
export const cases = Object.values(modules);
validate(cases, kits);
export const story = guide as Story;
const wrong = tableErrors(story);
if (wrong.length) throw new Error("使ってみる の " + wrong.join("、"));
export { kits, version };
export const base = import.meta.env.BASE_URL.replace(/\/?$/, "/");
export const rules = base.slice(0, -"core-rule-kit/".length);
export const casePath = (id: string) => base + "reference/" + id + "/";
export const core = rules + "core/core.html";
/** 公式の配置図。盤面の置き場所は、これに合わせている。 */
export const field = rules + "common/common.html#field";
