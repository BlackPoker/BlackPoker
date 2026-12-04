import kits from "../data/kits.json";
import version from "../../../actionlist/original/version.json";
import type sample from "../data/cases/bulwark.json";
import { validate } from "./validate.mjs";

export interface BattlePair {
  attacker: string;
  defender: string;
  wall: boolean;
  attackerSurvives: boolean;
  result: string;
}
export type Step = Omit<(typeof sample.steps)[number], "stage"> & {
  stage: string[];
  combatPhase?: "ready" | "attackers" | "blockers" | "result";
  passBy?: "A" | "B";
  stagePlayers?: string[];
};
type CaseData = Omit<typeof sample, "steps"> & { steps: Step[]; battle?: BattlePair[] };
const modules = import.meta.glob<CaseData>("../data/cases/*.json", {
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
