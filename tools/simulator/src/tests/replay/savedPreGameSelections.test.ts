import { describe, expect, it } from "vitest";
import { startMatchAttempt } from "../../engine/playtest/PlaytestEnvironmentController";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";
import { reconstructMatch } from "../../engine/replay/ReplayReconstructionService";
import { createReplayPlanFromDiagnosticBundleV1 } from "../../ui/playtest/DiagnosticReplayAdapter";
import { buildPlaytestShareUrl, parsePlaytestShareUrl } from "../../ui/playtest/PlaytestShareUrl";
import { buildReplayViewerReconstructParams } from "../../ui/replay/ReplayViewerModal";
import saved from "../fixtures/preGameSelections/savedBefore734.json";

const catalog = loadRegulationCatalogForBrowser();
const fullRulePackage = loadRulePackageForBrowser();

const ids = (cards: any[] | undefined) => (cards ?? []).map((card) => card.id).join(" ");
const view = (state: any) =>
  Object.fromEntries(
    ["p1", "p2"].map((seat) => {
      const { hand, rareCards, life, pack } = state.players[seat];
      return [seat, { hand: ids(hand), rareCards: ids(rareCards), life: ids(life), pack: ids(pack?.cards) }];
    })
  );

/**
 * 選んだ札を1つの値で運ぶ前（42b92c99e）に作った共有 URL と診断データを、そのまま置いてある。
 * 保存した形と、そこから始まる対戦が変わっていないことを確かめる (#719 の To-Be 3)。
 */
describe("前に作った共有 URL と診断データが、同じ対戦になる", () => {
  for (const { url, match, decisionTranscript, start, afterDecisions } of saved) {
    const mode = match.matchMode as "humanVsHuman" | "humanVsAi";

    it(`${match.regulationId} (${mode}) の共有 URL`, () => {
      const parsed = parsePlaytestShareUrl(url, catalog);
      if (parsed.kind !== "READY") throw new Error(parsed.kind);
      const { config } = parsed;
      const outcome = startMatchAttempt({
        ...config,
        // 手札3枚は URL に入れない決まりなので、開いた側が選ぶ
        ...("scenarioHandSelections" in match ? { scenarioHandSelections: match.scenarioHandSelections as any } : {}),
        matchMode: config.mode,
        catalog,
        fullRulePackage,
      });
      if (outcome.type !== "READY") throw new Error(outcome.setupNotice.message);
      expect(view(outcome.session.state)).toEqual(start);
      expect(outcome.activeMatch.rareCardSelections).toEqual(match.rareCardSelections);
      expect(buildPlaytestShareUrl("https://example.test/playtest/", config, catalog)).toBe(url);
    });

    it(`${match.regulationId} (${mode}) の診断データ`, () => {
      const adapted = createReplayPlanFromDiagnosticBundleV1(
        { kind: "blackpoker-playtest-diagnostic", schemaVersion: 1, build: { sha: "local" }, match, decisionTranscript, snapshot: { rawState: {} } } as any,
        { currentBuildSha: "local" } as any
      );
      if (adapted.type !== "READY") throw new Error(JSON.stringify(adapted));
      const replay = (decisionCount: number) => {
        const result = reconstructMatch(
          buildReplayViewerReconstructParams({ plan: adapted.plan, decisionCount, catalog, fullRulePackage })
        );
        if (result.status !== "SUCCESS") throw new Error(result.status);
        return result.session.state;
      };
      expect(view(replay(0))).toEqual(start);
      const { stateVersion, ...cards } = afterDecisions;
      const last = replay(decisionTranscript.length);
      expect(view(last)).toEqual(cards);
      expect(last.stateVersion).toBe(stateVersion);
    });
  }
});
