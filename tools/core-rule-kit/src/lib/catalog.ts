import kits from "../data/kits.json";
import version from "../../../actionlist/original/version.json";
import { validate } from "./validate.mjs";
import { tableErrors } from "./table.mjs";
import guide from "../data/guide.json";
import types from "../data/kinds.json";

type Player = "A" | "B";
/** 札の置き場所。チャージとドライブは、場での状態。 */
export type Place = "ライフ" | "手札" | "ステージ" | "チャージ" | "ドライブ" | "墓地" | "これから" | "実行済み" | "打ち消し";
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
  /** 始めのやり取り（ステージと3つの札を見せない場面）だけで使うカード */
  talk?: boolean;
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
  /** 言葉の吹き出し。reply は、もう1人の言葉 */
  say?: { by: Player; text: string; reply?: string };
  instant?: string;
  /** 1件を解決した後、誘発を確かめている間。ルールシステムがチャンスを持ったままで、ステージの残りは、まだ解決しない */
  checking?: boolean;
  moves?: Record<string, Place>;
  /** 動く物に付ける吹き出しを、自動の文から変えるとき。動かない物を書くと、最後に指して説明する。2つ以上は、配列で書く。 */
  notes?: Record<string, string | string[]>;
  /** 前の手順から続けずに、盤面を並べ直して始める、新しい場面。table の at と違う場所に置く札だけを書く。 */
  scene?: Record<string, Place>;
  /** まとまりの終わりに、盤面の上に大きく出す「つまり」の手順。caption は「つまり、」で始める。 */
  sum?: boolean;
  /** 札を配る前の場面 */
  empty?: boolean;
  /** 始めのやり取り。ステージと3つの札を見せず、2人と、出し合うカードだけを大きく見せる */
  talk?: boolean;
  /** 始めのやり取りでの、2人の顔 */
  mood?: Record<Player, "普通" | "笑顔" | "驚き" | "泣き" | "得意">;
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
/** 「手札から探す」の1項目。src/lib/actions.mjs が、公式のアクションリストから作る。 */
export interface Act {
  id: string;
  name: string;
  ruby: string;
  /** キーカードに使えるカード */
  cards?: string[];
  /** 2枚使うときの、選んだマークごとの、もう1枚のマーク */
  pair?: Record<string, string>;
  /** どの組に出すか */
  group: "main" | "quick" | "pair" | "odd" | "free" | "auto";
  instant: boolean;
  cost: string;
  /** 短い説明が、今の公式の文と合っているか。合わないときは、text に公式の文を入れる。 */
  fresh: boolean;
  text: string;
  /** 公式の文。欄の名前と中身 */
  official: [string, string][];
  style: string;
  stamp: string;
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
  /** 新しい場面の始め。前の盤面から動かさない。 */
  scene?: boolean;
}
/** 「使ってみる」の、1本につながった対戦の流れと、アクションの種類ごとの短い場面。盤面の形は教材と同じ。 */
export interface Story {
  /** まとまりの名前と、再生の前に見せる、何をするかの説明。title と example は、アクションの種類の、一言の言い換えと、例にするアクション */
  chapters: { name: string; text: string; title?: string; example?: string }[];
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
/** アクションの種類（直接、誘発、通常、即時、クイック、メイン）ごとの、短い場面。 */
export const kinds = types as Story;
for (const [name, c] of [["使ってみる", story], ["アクションの種類", kinds]] as const) {
  const wrong = tableErrors(c);
  if (wrong.length) throw new Error(name + " の " + wrong.join("、"));
}
export { kits, version };
export const base = import.meta.env.BASE_URL.replace(/\/?$/, "/");
export const rules = base.slice(0, -"core-rule-kit/".length);
export const casePath = (id: string) => base + "reference/" + id + "/";
export const core = rules + "core/core.html";
/** 公式のアクションリスト。入門用のライトだけに絞って開く。 */
export const actionList = rules + "actionlist/html/all.html?format=" + encodeURIComponent("ライト");
/** 公式の配置図。盤面の置き場所は、これに合わせている。 */
export const field = rules + "common/common.html#field";
