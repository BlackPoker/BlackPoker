import { PhysicalCardReservation } from "./PhysicalCardReservation";
import { enumerateCandidates, pickBySeed, PreGameCardCandidate } from "./PreGameCardSelection";
import type { CardOccurrenceSelection, SimulatorDeckProfile } from "./SimulatorDeckProfileResolver";

export type ScenarioHandCandidate = PreGameCardCandidate;
export { enumerateCandidates };

export interface ResolveAutoSelectionsArgs {
  readonly deckProfile: SimulatorDeckProfile;
  readonly scenarioHandCount: number;
  readonly excludedSelections?: readonly CardOccurrenceSelection[];
  readonly matchSeed: number;
  readonly playerKey: "p1" | "p2";
}

export const validateSelections = PhysicalCardReservation.validateScenarioHandSelections;

/** AI の席のシナリオ手札を、対戦の種から自動で選ぶ。ほかの種類で選んだ札（レアカードなど）は使わない */
export function resolveAutoSelections(args: ResolveAutoSelectionsArgs): readonly CardOccurrenceSelection[] {
  return pickBySeed({
    label: "シナリオ手札",
    seedLabel: "scenario-hand-auto",
    deckProfile: args.deckProfile,
    count: args.scenarioHandCount,
    excluded: args.excludedSelections ?? [],
    matchSeed: args.matchSeed,
    seat: args.playerKey,
  });
}

/** シナリオ手札を選ぶときの入口。中身は `PreGameCardSelection.ts` の共通の部品 */
export class ScenarioHandSelectionService {
  public static enumerateCandidates = enumerateCandidates;
  public static validateSelections = validateSelections;
  public static resolveAutoSelections = resolveAutoSelections;
}
