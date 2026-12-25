/** スタンダード＋パックの、対戦で育てた AI（#760）。重みは差し替えることがあるので、重みの値や、どちらが勝つかは調べない */
import { describe, expect, it } from "vitest";
import packStudentJson from "../../data/ai/pack-student.json";
import { OFFICIAL_ENV_PREFIX, startMatchAttempt } from "../../engine/playtest/PlaytestEnvironmentController";
import { PlaytestPolicyFactory } from "../../engine/playtest/PlaytestPolicyFactory";
import { choosePolicyForRegulation, PLAYTEST_POLICY_OPTIONS, PlaytestPolicyId } from "../../engine/playtest/PlaytestSeatController";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";
import { SimulationRunner } from "../../engine/simulation/SimulationRunner";
import { buildPlaytestShareUrl, parsePlaytestShareUrl } from "../../ui/playtest/PlaytestShareUrl";

const ID = "pack-student", PACK = "standard-pack";
const catalog = loadRegulationCatalogForBrowser();
const fullRulePackage = loadRulePackageForBrowser();

/** 画面の「人対 AI」と同じ始め方で始めて、両方の席を AI が打つ */
function play(seed: number, p1: PlaytestPolicyId, p2: PlaytestPolicyId) {
  const outcome = startMatchAttempt({ environmentId: OFFICIAL_ENV_PREFIX + PACK, seedInput: String(seed), catalog, fullRulePackage, matchMode: "humanVsAi" });
  if (outcome.type !== "READY") throw new Error(outcome.setupNotice.message);
  const seats = { p1: { kind: "POLICY", policyId: p1 }, p2: { kind: "POLICY", policyId: p2 } } as const;
  return SimulationRunner.run(outcome.session, PlaytestPolicyFactory.createPoliciesForMatch(seats, seed, PACK, outcome.session.rulePackage), { maxDecisions: 3000 });
}

describe("選べる形式", () => {
  it("スタンダード＋パックだけで作れる", () => {
    expect(PLAYTEST_POLICY_OPTIONS.find((o) => o.id === ID)!.supportedRegulationIds).toEqual([PACK]);
    const { descriptor } = PlaytestPolicyFactory.createPolicy(ID, 1, "p2", PACK);
    expect(descriptor.kind).toBe("genome");
    expect(descriptor.metadata!.dnaId).toBe(packStudentJson.metadata.id); // 置いてある重みを使っている
    for (const regulationId of [...[...catalog.regulations.keys()].filter((id) => id !== PACK), undefined]) {
      expect(() => PlaytestPolicyFactory.createPolicy(ID, 1, "p2", regulationId)).toThrow(/standard-pack 専用/);
    }
  });

  it("スタンダード＋パックを選んでも、選んでいた AI は替わらない", () => {
    for (const id of ["playtestConservative", "gen9-cost-v73c", ID] as const) expect(choosePolicyForRegulation(id, PACK)).toBe(id);
  });

  it("共有 URL で、この AI のまま渡せる", () => {
    const config = { version: 1, environmentId: "official:standard-pack", mode: "humanVsAi", humanSeat: "p1", policyId: ID, seedInput: "7" } as const;
    const url = new URL(buildPlaytestShareUrl("https://example.test/playtest/", config, catalog));
    expect(parsePlaytestShareUrl(url.search, catalog)).toMatchObject({ kind: "READY", config, warnings: [] });
  });
});

describe("対戦", () => {
  it.each<[PlaytestPolicyId, PlaytestPolicyId]>([
    [ID, "gen9-cost-v73c"],
    ["gen9-cost-v73c", ID],
    ["seededRandom", ID],
    [ID, ID],
  ])("%s と %s で、決着まで進む", (p1, p2) => {
    for (const seed of [760, 761, 762]) expect(play(seed, p1, p2), `${seed}`).toMatchObject({ completed: true });
  });

  it("同じ種なら、同じ手になる", () => {
    const moves = () => play(760, "seededRandom", ID).decisionTrace.map((r) => [r.playerId, r.selectedPatternRef]);
    expect(moves()).toEqual(moves());
  });
});
