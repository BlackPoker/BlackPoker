import { describe, expect, it } from "vitest";
import { PlayerKey } from "../../domain/decision/DecisionSource";
import { startMatchAttempt } from "../../engine/playtest/PlaytestEnvironmentController";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { OfficialRegulationMatchFactory } from "../../engine/regulation/OfficialRegulationMatchFactory";
import { selectPreGameCardsAutomatically } from "../../engine/regulation/PreGameMatchSelections";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";
import { FirstLegalPolicy } from "../../engine/simulation/DecisionPolicy";
import { BatchSimulationRunner } from "../../engine/simulation/BatchSimulationRunner";
import { StateHasher } from "../../engine/simulation/StateHasher";

const catalog = loadRegulationCatalogForBrowser();
const fullRulePackage = loadRulePackageForBrowser();

const preGameSelections = {
  rareCardSelections: {
    p1: [{ suit: "D", rank: "A", occurrence: 0 }],
    p2: [{ suit: "C", rank: "10", occurrence: 0 }],
  },
  scenarioHandSelections: {
    p1: [{ suit: "S", rank: "A" }, { suit: "H", rank: "2" }, { suit: "J", rank: "Joker", occurrence: 1 }],
    p2: [{ suit: "S", rank: "3" }, { suit: "D", rank: "J" }, { suit: "C", rank: "K" }],
  },
} as const;
const context = (matchSeed: number) => ({ matchIndex: 0, matchId: `match-official-${matchSeed}`, baseSeed: 1, matchSeed, playerSeeds: {} });
const cards = (state: any, seat: PlayerKey, zone: string) => state.players[seat][zone].map((c: any) => c.id);

/** 公式 Issue #721 の4番：大量対戦の入口が、対戦前に選んだ札を渡す */
describe("大量対戦の入口と、対戦前に選んだ札 (#721-4)", () => {
  for (const regulationId of ["pro-strategy", "mast-strategy"]) {
    it(`${regulationId}：渡した札で始まり、画面から始めた対戦と同じ盤面になる`, async () => {
      const options = { catalog, fullRulePackage, playerNames: { p1: "Player A", p2: "Player B" }, preGameSelections };
      const created = await OfficialRegulationMatchFactory.createSession(regulationId, 20261223, options);
      const batch = OfficialRegulationMatchFactory.createSessionFactory(regulationId, options)(context(20261223));
      const fromScreen = startMatchAttempt({
        environmentId: `official:${regulationId}`,
        seedInput: "20261223",
        matchMode: "humanVsHuman",
        catalog,
        fullRulePackage,
        ...preGameSelections,
      });
      if (fromScreen.type !== "READY") throw new Error(fromScreen.type);
      for (const session of [created, batch]) {
        expect(cards(session.state, "p1", "rareCards")).toEqual(["p1-c-DA"]);
        expect(cards(session.state, "p2", "rareCards")).toEqual(["p2-c-C10"]);
        expect(cards(session.state, "p1", "hand")).toEqual(expect.arrayContaining(["p1-c-SA", "p1-c-H2", "p1-c-JJoker#1"]));
        session.advance();
        expect(StateHasher.hash(session.state)).toBe(StateHasher.hash(fromScreen.session.state));
      }
    });

    it(`${regulationId}：渡さなければ、勝手に選ばず、理由を書いて止まる`, async () => {
      const options = { catalog, fullRulePackage };
      await expect(OfficialRegulationMatchFactory.createSession(regulationId, 1, options)).rejects.toThrow(
        "Player A のシナリオ手札選択エラー: シナリオ手札が選択されていません。"
      );
      expect(() => OfficialRegulationMatchFactory.createSessionFactory(regulationId, options)(context(1))).toThrow(
        "Player A のシナリオ手札選択エラー: シナリオ手札が選択されていません。"
      );
    });

    it(`${regulationId}：試合ごとに選び方を決めて、続けて対戦できる`, () => {
      const result = BatchSimulationRunner.run({
        matchCount: 2,
        baseSeed: 721,
        maxDecisionsPerMatch: 30,
        sessionFactory: OfficialRegulationMatchFactory.createSessionFactory(regulationId, {
          catalog,
          fullRulePackage,
          preGameSelections: selectPreGameCardsAutomatically,
        }),
        policyFactory: () => ({ p1: new FirstLegalPolicy(), p2: new FirstLegalPolicy() }),
      } as any);
      expect((result as any).failures).toEqual([]);
    });
  }
});
