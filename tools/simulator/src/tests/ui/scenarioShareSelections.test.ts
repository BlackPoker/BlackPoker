import { describe, expect, it } from "vitest";
import { ScenarioDefinitionV1 } from "../../domain/scenario/ScenarioTypes";
import { prepareScenarioMatchAttempt } from "../../engine/playtest/ScenarioMatchCoordinator";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";
import {
  buildPlaytestShareUrl,
  parsePlaytestShareUrl,
  resolvePlaytestInitialBootstrap,
  serializePlaytestShareUrl,
} from "../../ui/playtest/PlaytestShareUrl";

const catalog = loadRegulationCatalogForBrowser();
const fullRulePackage = loadRulePackageForBrowser();

const player = { hand: [{ suit: "S", rank: "2" }] as any, field: [], grave: [], life: { count: 38 }, pack: { count: 14, opened: false } };
const scenario: ScenarioDefinitionV1 = {
  version: 1,
  environmentId: "official:pro-rarePack",
  seed: 716,
  turnPlayer: "p1",
  chancePlayer: "p1",
  turnCount: 1,
  players: { p1: player, p2: player },
};
const rareCardSelections = {
  p1: [{ suit: "S", rank: "A", occurrence: 0 }],
  p2: [{ suit: "J", rank: "Joker", occurrence: 1 }],
} as const;

const start = (selections: any, mode: "humanVsHuman" | "humanVsAi") => {
  const result = prepareScenarioMatchAttempt({
    definition: scenario,
    catalog,
    fullRulePackage,
    mode,
    humanSeat: "p1",
    policyId: "firstLegal",
    rareCardSelections: selections,
  });
  if (result.status !== "READY") throw new Error(result.error);
  return result.prepared.session.state;
};

/** 公式 Issue #716 の1番：カスタムシナリオの共有で、選んだレアカードが落ちない */
describe("カスタムシナリオの共有 URL と、対戦前に選んだ札 (#716-1)", () => {
  for (const mode of ["humanVsHuman", "humanVsAi"] as const) {
    it(`選んだレアカードが URL に入り、開いた側が同じ盤面で始まる (${mode})`, () => {
      const url = buildPlaytestShareUrl(
        "https://example.test/playtest/",
        { environmentId: scenario.environmentId, mode, scenarioDefinition: scenario, rareCardSelections },
        catalog
      );
      const params = new URL(url).searchParams;
      expect(params.get("rc1")).toBe("S.A.0");
      expect(params.get("rc2")).toBe("J.Joker.1");

      const parsed = parsePlaytestShareUrl(url, catalog);
      if (parsed.kind !== "READY") throw new Error(parsed.kind);
      expect(parsed.config.rareCardSelections).toEqual(rareCardSelections);
      expect(start(parsed.config.rareCardSelections, mode).players).toEqual(start(rareCardSelections, mode).players);
      expect(start(parsed.config.rareCardSelections, mode).players.p1.rareCards[0].rank).toBe("A");
      expect(resolvePlaytestInitialBootstrap(url, catalog)).toMatchObject({
        kind: "RESTORE_SCENARIO_SETTINGS",
        config: { rareCardSelections },
      });
    });
  }

  it("選んだ札が入っていない、前に作った URL は、前と同じ読み方になる", () => {
    const old = serializePlaytestShareUrl(
      { environmentId: scenario.environmentId, mode: "humanVsHuman", scenarioDefinition: scenario },
      catalog
    );
    expect(old).not.toContain("rc1");
    const parsed = parsePlaytestShareUrl(old, catalog);
    if (parsed.kind !== "READY") throw new Error(parsed.kind);
    expect(parsed.config).not.toHaveProperty("rareCardSelections");
    expect(parsed.warnings).toEqual([]);
  });

  it("読めない選択は、警告して使わない", () => {
    const url = serializePlaytestShareUrl(
      { environmentId: scenario.environmentId, mode: "humanVsHuman", scenarioDefinition: scenario, rareCardSelections },
      catalog
    ).replace("rc1=S.A.0", "rc1=X.A.0");
    const parsed = parsePlaytestShareUrl(url, catalog);
    if (parsed.kind !== "READY") throw new Error(parsed.kind);
    expect(parsed.config.rareCardSelections).toEqual({ p2: rareCardSelections.p2 });
    expect(parsed.warnings[0]).toContain("Player A のレアカード設定が無効です");
  });

  it("読めるが、その形式で使えない選択は、わけを警告して使わない", () => {
    const url = serializePlaytestShareUrl(
      { environmentId: scenario.environmentId, mode: "humanVsHuman", scenarioDefinition: scenario, rareCardSelections },
      catalog
    );
    for (const [value, reason] of [
      ["S.A.5", "指定されたレアカード (♠A (#6)) はデッキ内に存在しません。"],
      ["S.A.0,H.3.0", "レアカードの指定件数 (2) が必要件数 (1) と一致しません。"],
      ["S.99.0", "指定されたレアカード (♠99) はデッキ内に存在しません。"],
    ]) {
      const parsed = parsePlaytestShareUrl(url.replace("rc1=S.A.0", `rc1=${value}`), catalog);
      if (parsed.kind !== "READY") throw new Error(parsed.kind);
      expect(parsed.config.rareCardSelections).toEqual({ p2: rareCardSelections.p2 });
      expect(parsed.warnings).toEqual([
        `Player A のレアカード設定は使えないため、既定の札にしました: "${value}" (${reason})`,
      ]);
    }
  });

  it("レアカードを使わない形式のシナリオには入らず、付いていても警告して使わない", () => {
    const other = { ...scenario, environmentId: "official:standard-pack" };
    const url = serializePlaytestShareUrl(
      { environmentId: other.environmentId, mode: "humanVsHuman", scenarioDefinition: other, rareCardSelections },
      catalog
    );
    expect(url).not.toContain("rc1");
    const parsed = parsePlaytestShareUrl(`${url}&rc1=S.A.0`, catalog);
    if (parsed.kind !== "READY") throw new Error(parsed.kind);
    expect(parsed.config).not.toHaveProperty("rareCardSelections");
    expect(parsed.warnings).toEqual([
      "レアカードを使用しない環境 (official:standard-pack) ではレアカード設定は不要なため無視されました。",
    ]);
  });
});
