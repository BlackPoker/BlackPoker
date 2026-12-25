import { describe, it, expect } from "vitest";
import { upgradeDiagnosticData } from "../../engine/replay/legacyDiagnosticData";
import { runDeterministicReplay } from "../../engine/replay/DeterministicReplayRunner";
import type { ReplayDecisionEntryV1, ReplayPlanV1 } from "../../engine/replay/ReplayTypes";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";
import { startMatchAttempt } from "../../engine/playtest/PlaytestEnvironmentController";

/** #719 より前のシミュレーターが保存していた形に戻す */
function toOldForm(data: any): any {
  if (Array.isArray(data)) return data.map(toOldForm);
  if (!data || typeof data !== "object") return data;
  const { trumps, ...rest } = Object.fromEntries(Object.entries(data).map(([key, value]) => [key, toOldForm(value)]));
  const old: any = trumps === undefined ? rest : { ...rest, trump: trumps };
  // 即時の誘発（チャージ、世代交代）の解決
  if (old.type === "actionResolved" && ["action.charge", "action.nextGeneration"].includes(old.payload.actionId)) {
    delete old.payload.effectExecuted;
    delete old.payload.effectSkipped;
  }
  return old;
}

describe("#719 より前に保存した診断データ", () => {
  const catalog = loadRegulationCatalogForBrowser();
  const fullRulePackage = loadRulePackageForBrowser();
  const environmentId = "official:light-entry16";

  /** p1 がエンドし、即時の誘発（チャージ）が解決した所までの記録 */
  function createPlan(): ReplayPlanV1 {
    const outcome = startMatchAttempt({ environmentId, seedInput: "42", catalog, fullRulePackage });
    if (outcome.type !== "READY") throw new Error(outcome.type);
    let step = outcome.initialStep;
    const decisions: ReplayDecisionEntryV1[] = [];
    for (const wanted of ["action.end", "PASS", "PASS"]) {
      if (step.type !== "WAITING_FOR_DECISION") throw new Error(step.type);
      const { patterns, catalog: choices, stateVersion, playerId, decisionId } = step.request;
      const selectedPatternRef = patterns.findIndex(
        (p) =>
          p.kind === wanted ||
          (p.actionSelectionRef !== undefined && choices.actions[p.actionSelectionRef].actionId === wanted)
      );
      const response = { decisionId, stateVersion, selectedPatternRef };
      decisions.push({ seq: decisions.length + 1, actor: "human", playerId: playerId as "p1" | "p2", response });
      step = outcome.session.submitDecision(response);
    }
    return {
      environmentId,
      seed: 42,
      sourceBuild: { sha: "local" },
      decisions,
      expected: { status: "WAITING_FOR_DECISION", rawState: JSON.parse(JSON.stringify(outcome.session.state)) },
    };
  }

  it("前の形で保存した盤面でも、再生した盤面と同じだと分かる", () => {
    const plan = createPlan();
    const rawState = toOldForm(plan.expected.rawState);
    expect(rawState.players.p1.trump).toEqual([]);
    expect(JSON.stringify(rawState)).not.toBe(JSON.stringify(plan.expected.rawState));
    const result = runDeterministicReplay({ ...plan, expected: { ...plan.expected, rawState } }, { catalog, fullRulePackage });
    expect(result.status).toBe("VERIFIED");
  });

  it("本当に違う盤面は、違うと分かる", () => {
    const plan = createPlan();
    const rawState = toOldForm(plan.expected.rawState);
    rawState.players.p1.life.reverse();
    const result = runDeterministicReplay({ ...plan, expected: { ...plan.expected, rawState } }, { catalog, fullRulePackage });
    expect(result.status).toBe("DIVERGED");
  });

  it("今の形のデータは変えず、もとのデータも書き換えない", () => {
    const { rawState } = createPlan().expected;
    expect(upgradeDiagnosticData(rawState)).toEqual(rawState);
    const old = { players: { p1: { trump: [{ unitId: "t" }] } }, type: "request.resolved" };
    expect(upgradeDiagnosticData(old)).toEqual({
      players: { p1: { trumps: [{ unitId: "t" }] } },
      type: "request.resolved",
      effectSkipped: false,
    });
    expect(old.players.p1.trump).toHaveLength(1);
  });
});
