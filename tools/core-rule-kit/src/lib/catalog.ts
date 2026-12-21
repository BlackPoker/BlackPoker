import kits from "../data/kits.json";
import version from "../../../actionlist/original/version.json";
import { validate } from "./validate.mjs";

type Player = "A" | "B";
/** 札の置き場所。チャージとドライブは、場での状態。 */
export type Place = "ライフ" | "手札" | "ステージ" | "チャージ" | "ドライブ" | "墓地";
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
  cards: string;
  move: string;
  reason: string;
  combatPhase?: "ready" | "attackers" | "blockers" | "result";
}
export interface Case {
  id: string;
  title: string;
  category: string;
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
type Attributes = Record<string, string>;
/** 1手順の盤面。属性と文字をそのまま持つ。 */
export interface Frame {
  board: Attributes;
  cards: Record<string, Attributes>;
  papers: Record<string, Attributes>;
  text: Record<string, string>;
}
const modules = import.meta.glob<Case>("../data/cases/*.json", {
  eager: true,
  import: "default",
});
export const cases = Object.values(modules);
validate(cases, kits);
export { kits, version };
export const base = import.meta.env.BASE_URL.replace(/\/?$/, "/");
export const rules = base.slice(0, -"core-rule-kit/".length);
export const casePath = (id: string) => base + "reference/" + id + "/";
export const core = rules + "core/core.html";
/** 公式の配置図。盤面の置き場所は、これに合わせている。 */
export const field = rules + "common/common.html#field";
