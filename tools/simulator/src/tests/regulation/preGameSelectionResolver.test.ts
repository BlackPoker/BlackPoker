import { describe, expect, it } from "vitest";
import { startMatchAttempt } from "../../engine/playtest/PlaytestEnvironmentController";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";

const catalog = loadRegulationCatalogForBrowser();
const fullRulePackage = loadRulePackageForBrowser();
const card = (suit: string, rank: string) => ({ suit, rank, occurrence: 0 });

describe("画面のない始め方（matchMode なし）で、選んだ札の形がおかしいとき", () => {
  for (const environmentId of ["official:pro-rarePack", "official:mast-strategy"]) {
    for (const broken of ["", 0, false, "SA", {}]) {
      it(`${environmentId} のレアカードが ${JSON.stringify(broken)} なら、分かる文で断る`, () => {
        const outcome = startMatchAttempt({
          environmentId,
          seedInput: "734",
          catalog,
          fullRulePackage,
          rareCardSelections: { p1: broken as any, p2: [card("S", "K")] } as any,
          ...(environmentId.includes("strategy")
            ? {
                scenarioHandSelections: {
                  p1: [card("H", "2"), card("H", "3"), card("H", "4")],
                  p2: [card("D", "2"), card("D", "3"), card("D", "4")],
                } as any,
              }
            : {}),
        });
        expect(outcome.type).toBe("VALIDATION_ERROR");
        expect(outcome.setupNotice).toMatchObject({
          title: "レアカード選択エラー",
          message: "レアカードが選択されていません。",
        });
      });
    }

  }

  it("レアカードを片方の席だけ書かなければ、前と同じく既定の札で補う", () => {
    const outcome = startMatchAttempt({
      environmentId: "official:pro-rarePack",
      seedInput: "734",
      catalog,
      fullRulePackage,
      rareCardSelections: { p1: undefined, p2: [card("S", "K")] } as any,
    });
    if (outcome.type !== "READY") throw new Error(outcome.setupNotice.message);
    const { p1, p2 } = outcome.session.state.players;
    expect([p1.rareCards[0].rank, p2.rareCards[0].rank]).toEqual(["Joker", "K"]);
  });
});
