/** ブロックの割り当てが256通りを超える判断（選択肢を並べずに渡す）を含む対戦も、再生と「1つ戻す」ができること（#734） */
import { describe, it, expect } from "vitest";
import type { DecisionRequest } from "../../domain/decision/DecisionRequest";
import { startMatchAttempt } from "../../engine/playtest/PlaytestEnvironmentController";
import { createSeatControllers } from "../../engine/playtest/PlaytestSeatController";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { runDeterministicReplay } from "../../engine/replay/DeterministicReplayRunner";
import { findUndoTruncationIndex, reconstructMatch } from "../../engine/replay/ReplayReconstructionService";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";
import { createReplayPlanFromDiagnosticBundleV1 } from "../../ui/playtest/DiagnosticReplayAdapter";
import { createDecisionTranscriptEntry, type PlaytestDecisionTranscriptEntryV1 } from "../../ui/playtest/PlaytestDecisionTranscript";
import { buildPlaytestDiagnosticBundleV1 } from "../../ui/playtest/PlaytestDiagnosticBundle";
import { describeReplayedDecision } from "../../ui/replay/replayedDecisionLabel";

const catalog = loadRegulationCatalogForBrowser(), fullRulePackage = loadRulePackageForBrowser();
const environment = { environmentId: "official:light-pack", catalog, fullRulePackage };

/** 兵士をためて、2人とも4体以上そろったら、全員でアタックする */
function choose({ source, catalog: options, patterns, playerId }: DecisionRequest, players: any): number {
  if (patterns.length === 0) return 300;
  if (source.type !== "ACTION_REQUEST") {
    const sizes = patterns.map((p) => options.effectSelections[p.effectSelectionRef!]?.selectedValues?.length ?? 0);
    return sizes.indexOf(Math.max(...sizes));
  }
  const ready = (key: string) => players[key].field.filter((u: any) => u.state === "charge" && u.componentId !== "character.bulwark").length;
  const wanted = ["action.packOpen", ...(ready("p1") >= 4 && ready("p2") >= 4 ? ["action.attack"] : []), "action.summonSoldier", "action.setBulwark"];
  const find = (id: string) => patterns.findIndex((p) => p.actionSelectionRef !== undefined && options.actions[p.actionSelectionRef].actionId === id);
  const pass = patterns.findIndex((p) => p.kind === "PASS");
  return [...wanted.map(find), pass, find("action.end"), 0].find((i) => i >= 0)!;
}

/** 256通りを超えるブロックを決めて、その後に数手進めたところまで */
function playPastLargeBlock(seedInput: string) {
  const outcome = startMatchAttempt({ ...environment, seedInput });
  if (outcome.type !== "READY") throw new Error("開始できない");
  const { session, activeMatch } = outcome;
  const transcript: PlaytestDecisionTranscriptEntryV1[] = [];
  let step = session.advance(), blockAt = -1;
  while (step.type === "WAITING_FOR_DECISION" && transcript.length < 200 && (blockAt < 0 || transcript.length < blockAt + 5)) {
    const { request } = step;
    if (blockAt < 0 && request.patterns.length === 0) blockAt = transcript.length;
    const response = { decisionId: request.decisionId, stateVersion: request.stateVersion, selectedPatternRef: choose(request, session.state.players) };
    transcript.push(createDecisionTranscriptEntry(transcript.length + 1, { actor: "human", ...request, response } as any));
    step = session.submitDecision(response);
    while (step.type === "PROGRESSED") step = session.advance();
  }
  return { session, activeMatch, transcript, step, blockAt };
}

describe("256通りを超えるブロックの、再生と1つ戻す", () => {
  const { session, activeMatch, transcript, step, blockAt } = playPastLargeBlock("43");
  const again = (decisions: typeof transcript) => reconstructMatch({ ...environment, seed: 43, transcript: decisions });

  it("再生が VERIFIED になる", () => {
    expect(blockAt).toBeGreaterThan(0);
    expect(transcript[blockAt].response.selectedPatternRef).toBe(300);
    const bundle = buildPlaytestDiagnosticBundleV1({
      build: { sha: "abc", ref: "main" }, generatedAt: "2026-12-23T00:00:00.000Z", activeMatch, activePlaytestSettings: { matchMode: "humanVsHuman", humanSeat: "p1" },
      seatControllers: createSeatControllers("humanVsHuman"), currentStep: step, rawState: JSON.parse(JSON.stringify(session.state)), decisionTranscript: transcript,
    });
    const planned = createReplayPlanFromDiagnosticBundleV1(JSON.parse(JSON.stringify(bundle)), { currentBuildSha: "abc" });
    if (planned.type !== "READY") throw new Error(JSON.stringify(planned));
    expect(runDeterministicReplay(planned.plan, { catalog, fullRulePackage })).toMatchObject({ status: "VERIFIED", executedDecisions: transcript.length });
  });

  it("1つ戻すと、最後の判断の前の盤面になる", () => {
    const result = again(transcript.slice(0, findUndoTruncationIndex(transcript)));
    expect(result).toMatchObject({ status: "SUCCESS", executedDecisions: transcript.length - 1 });
    expect((result as any).currentDecisionRequest.playerId).toBe(transcript.at(-1)!.playerId);
  });

  it("数を超えた番号は、これまでどおり止める", () => {
    const tooBig = transcript.map((entry, i) => (i === blockAt ? { ...entry, response: { ...entry.response, selectedPatternRef: 9_999_999 } } : entry));
    expect(again(tooBig)).toMatchObject({ status: "DIVERGED", code: "PATTERN_REF_OUT_OF_RANGE" });
  });

  it("再生の「直前の判断」に、256通り以下のときと同じ文を出す。相手の視点では、何の選択かだけを出す", () => {
    const result = again(transcript.slice(0, blockAt + 1));
    if (result.status !== "SUCCESS") throw new Error(JSON.stringify(result));
    const last = result.replayedDecisions[blockAt], me = last.request.playerId;
    expect(describeReplayedDecision(last, me)).toMatch(/一般兵 -> \[/);
    expect(describeReplayedDecision(last, me === "p1" ? "p2" : "p1")).toBe("効果・対象選択");
  });
});
