import { describe, it, expect } from "vitest";
import * as path from "path";
import { loadRulePackageFromDirectory } from "../../engine/rules/RuleLoader";
import { loadRulePackageForBrowser, getPlaytestRulePackage } from "../../engine/rules/BrowserRuleLoader";

describe("RuleLoader Node & Browser Consistency Tests (Phase 21B)", () => {
  it("should match action IDs and component IDs between Node loader and Browser loader", async () => {
    const rulesDir = path.resolve(__dirname, "../../data/rules-vnext");
    const nodePackage = await loadRulePackageFromDirectory(rulesDir);
    const browserPackage = loadRulePackageForBrowser();

    expect(browserPackage.id).toBe(nodePackage.id);
    expect(browserPackage.version).toBe(nodePackage.version);

    // action ID 集合の一致
    const nodeActionIds = nodePackage.actions.map((a) => a.id).sort();
    const browserActionIds = browserPackage.actions.map((a) => a.id).sort();
    expect(browserActionIds).toEqual(nodeActionIds);

    // component ID 集合の一致
    const nodeCompIds = nodePackage.components.map((c) => c.id).sort();
    const browserCompIds = browserPackage.components.map((c) => c.id).sort();
    expect(browserCompIds).toEqual(nodeCompIds);

    // 重要コンポーネントの存在確認
    expect(browserCompIds).toContain("character.soldier");
    expect(browserCompIds).toContain("character.bulwark");
    expect(browserCompIds).toContain("trump.fortress");
    expect(browserCompIds).toContain("trump.revolution");
    expect(browserCompIds).toContain("character.giant");
    expect(browserCompIds).toContain("fog.up");
    expect(browserCompIds).toContain("fog.down");
    expect(browserCompIds).toContain("character.magician");

    // 重要アクションの存在確認
    expect(nodeActionIds).toContain("action.addBulwark");
    expect(browserActionIds).toContain("action.addBulwark");
    expect(nodeActionIds).toContain("action.deathLance");
    expect(browserActionIds).toContain("action.deathLance");
    expect(nodeActionIds).toContain("action.reanimate");
    expect(browserActionIds).toContain("action.reanimate");
    expect(nodeActionIds).toContain("action.handeth");
    expect(browserActionIds).toContain("action.handeth");
    expect(nodeActionIds).toContain("action.unsummons");
    expect(browserActionIds).toContain("action.unsummons");
    expect(nodeActionIds).toContain("action.rareDraw");
    expect(browserActionIds).toContain("action.rareDraw");
    expect(nodeActionIds).toContain("action.rareSummon");
    expect(browserActionIds).toContain("action.rareSummon");
    expect(nodeActionIds).toContain("action.trapCounter");
    expect(browserActionIds).toContain("action.trapCounter");
    expect(nodeActionIds).toContain("action.quickSummonsAce");
    expect(browserActionIds).toContain("action.quickSummonsAce");
    expect(nodeActionIds).toContain("action.kill");
    expect(browserActionIds).toContain("action.kill");
    expect(nodeActionIds).toContain("action.reunion");
    expect(browserActionIds).toContain("action.reunion");
    expect(nodeActionIds).toContain("action.truce");
    expect(browserActionIds).toContain("action.truce");
    expect(nodeActionIds).toContain("action.changeTarget");
    expect(browserActionIds).toContain("action.changeTarget");
    expect(nodeActionIds).toContain("action.reverse");
    expect(browserActionIds).toContain("action.reverse");

    // 実総数の確認 (全98アクション、全48コンポーネント)
    // エクストラ（#734）で、act-frame.yaml の「切札操作」の4つと、裏切札、フォグのクローズを足した。
    // 段3（#736）で、切札 ♠4 威圧・♠5 蘇生・♢A 防壁追加・♢5 喪失と、そのアクション6つを足した。
    // 段4（#739）で、切札 ♠2 スラッシュ・♡3 誘惑・♢3 交渉・♣4 スイッチと、そのアクション8つを足した。
    // 段5（#741）で、切札 ♠7 瞬殺・♡7 ファントム・♢9 充足・♣5 内乱・♣7 手札補充・♣8 リセットと、そのアクション9つを足した。
    // 段6（#743）で、切札 ♠3 ドレイン・♡8 救済・♢8 修繕と、そのアクション3つを足した。
    // 段7（#746）で、2枚組の兵士 ♠J リアニメーター・♡J 破砕士・♢J 策士・♣J 騎士の、切札とキャラクターと、そのアクション4つずつを足した
    // 段8（#748）で、♠K 魔王・♡K 巨人の、切札とキャラクターと、そのアクション3つを足した（巨人のキャラクターは、前からあった）
    // #757 で、リクエストを無効にする切札 ♢4 相殺・♡4 休戦・♣10 悪あがきと、そのアクション3つ、♢J のカウンター策士召喚、切札 ♡2 援軍・♡5 追撃と、そのアクション2つ、「未割当の切札」を足した
    expect(browserActionIds.length).toBe(98);
    expect(browserCompIds.length).toBe(48);
  });

  it("should extract valid Playtest RulePackage with supported action list", () => {
    const browserPackage = loadRulePackageForBrowser();
    const playtestPackage = getPlaytestRulePackage(browserPackage);

    expect(playtestPackage.actions.length).toBeGreaterThan(0);
    const actionIds = playtestPackage.actions.map((a) => a.id);

    // 必須アクションが含まれていること
    expect(actionIds).toContain("action.attack");
    expect(actionIds).toContain("action.block");
    expect(actionIds).toContain("action.damageJudge");
    expect(actionIds).toContain("action.end");
    expect(actionIds).toContain("action.charge");
    expect(actionIds).toContain("action.draw");
    expect(actionIds).toContain("action.twist");

    // 全コンポーネント定義が維持されていること
    expect(playtestPackage.components.length).toBe(browserPackage.components.length);
    expect(playtestPackage.components.length).toBe(48);
  });

  it("should return deepFrozen RulePackage that strictly prevents runtime mutation", async () => {
    const rulesDir = path.resolve(__dirname, "../../data/rules-vnext");
    const pkg = await loadRulePackageFromDirectory(rulesDir);

    // ルートオブジェクトの凍結確認
    expect(Object.isFrozen(pkg)).toBe(true);
    expect(Object.isFrozen(pkg.actions)).toBe(true);
    expect(Object.isFrozen(pkg.components)).toBe(true);

    // 子要素（ActionDefinition等）の凍結確認
    if (pkg.actions.length > 0) {
      expect(Object.isFrozen(pkg.actions[0])).toBe(true);
    }
    if (pkg.components.length > 0) {
      expect(Object.isFrozen(pkg.components[0])).toBe(true);
    }

    // mutation を試みた場合にエラーになること（Strict mode）
    expect(() => {
      (pkg as any).id = "mutated-id";
    }).toThrow();

    expect(() => {
      (pkg.actions as any).push({ id: "action.invalid" });
    }).toThrow();
  });
});

