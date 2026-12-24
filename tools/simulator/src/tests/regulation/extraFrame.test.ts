/**
 * エクストラフレームの定義（#734 段2の順1）。公式は frame.yaml のエクストラの「始め方」。
 */
import * as path from "path";
import { beforeAll, describe, expect, it } from "vitest";
import { RulePackage } from "../../domain/rules/RulePackage";
import { RegulationCatalog } from "../../domain/regulation/RegulationDefinition";
import { loadRulePackageFromDirectory } from "../../engine/rules/RuleLoader";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";
import { loadRegulationCatalog } from "../../engine/regulation/RegulationLoader";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { RegulationRulePackageSelector } from "../../engine/regulation/RegulationRulePackageSelector";
import { RegulationValidator } from "../../engine/regulation/RegulationValidator";
import { getAvailableEnvironments } from "../../engine/playtest/PlaytestEnvironmentController";

describe("エクストラフレーム", () => {
  let catalog: RegulationCatalog;
  let full: RulePackage;
  const select = (frame = catalog.frames.get("extra")!) =>
    RegulationRulePackageSelector.selectRulePackage(full, catalog.formats.get("mast")!, catalog.regulations.get("mast-extra")!, frame);

  beforeAll(async () => {
    catalog = await loadRegulationCatalog();
    full = await loadRulePackageFromDirectory(path.resolve(__dirname, "../../data/rules-vnext"));
  });

  it("始め方：切札2枚を伏せて置き、1枚を表にする。兵士は裏向きで出す", () => {
    expect(catalog.frames.get("extra")!.setup).toEqual({
      initialHandCount: 7,
      scenarioHandCount: 3,
      rareCardCount: 1,
      packCount: 14,
      trumpCount: 2,
      openTrumpCount: 1,
      preset: { bulwarkCount: 1, soldierCount: 1, soldierFace: "down" },
    });
    expect(catalog.frames.get("extra")!.deck).toEqual({ type: "constructed", minCards: 40 });
  });

  it("元のフレーム（ストラテジー）のアクションを、全部書いてある", () => {
    // 読み込みは inherits を見ないので、書き漏らすと黙ってなくなる
    expect(catalog.frames.get("extra")!.actions).toEqual(expect.arrayContaining([...catalog.frames.get("strategy")!.actions!]));
  });

  it("フレームの部品を、フォーマットの部品と合わせる", () => {
    const ids = select().components.map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining([...catalog.formats.get("mast")!.components, "trump.revolution", "trump.fortress"]));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("定義のない部品をフレームに書いたら、エラーで止まる", () => {
    expect(() => select({ ...catalog.frames.get("extra")!, components: ["trump.none"] })).toThrow(/trump\.none/);
  });

  it("切札のないフレームの部品は、変わらない", () => {
    const pkg = RegulationRulePackageSelector.selectRulePackage(
      full, catalog.formats.get("mast")!, catalog.regulations.get("mast-strategy")!, catalog.frames.get("strategy")!
    );
    expect(pkg.components.map((c) => c.id)).toEqual(catalog.formats.get("mast")!.components);
  });

  it("公開している。ふつうの一覧に「公式」と出る。プレビューの一覧でも同じ（#757）", () => {
    expect(RegulationValidator.validateRegulation(catalog, "mast-extra")).toMatchObject({ recommended: true, simulatorImplemented: true });
    for (const includeUnimplemented of [false, true]) {
      const found = getAvailableEnvironments(catalog, { includeUnimplemented }).filter((e) => e.regulationId === "mast-extra");
      expect(found.map((e) => [e.id, e.name])).toEqual([["official:mast-extra", "マスター + エクストラ (公式)"]]);
    }
  });

  it("画面の読み込みでも、同じ中身になる", () => {
    const browser = loadRegulationCatalogForBrowser();
    expect(browser.frames.get("extra")).toEqual(catalog.frames.get("extra"));
    const pkg = RegulationRulePackageSelector.selectRulePackage(
      loadRulePackageForBrowser(), browser.formats.get("mast")!, browser.regulations.get("mast-extra")!, browser.frames.get("extra")!
    );
    expect(pkg.components.map((c) => c.id).sort()).toEqual(select().components.map((c) => c.id).sort());
  });
});
