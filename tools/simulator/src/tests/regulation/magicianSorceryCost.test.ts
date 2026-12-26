import { describe, it, expect } from "vitest";
import { loadOfficialDefinitions } from "../../cli/support/officialYamlParity";
import type { ActionDefinition, RulePackage } from "../../domain/rules/RulePackage";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { RegulationRulePackageSelector } from "../../engine/regulation/RegulationRulePackageSelector";
import { ActionCostEvaluator } from "../../engine/rules/ActionCostEvaluator";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";

/**
 * BlackPoker/BlackPoker#711: 魔術士の能力の対象を、タイプ「魔術」だけで決める
 *
 * 公式ルール（tools/actionlist/original/act.yaml、act-frame.yaml）:
 * - 魔術士「魔力増加(このキャラクターが場にいる間、タイプが「魔術」の自分のアクションのコストDを無しとする。)」
 *   相手のアクションのコストDは、無しにならない（作者の裁定、2026-12-26）
 * - アップ・ダウン・ツイスト・カウンター・相殺の actType は「魔術」
 *
 * #711 の前は、「タイプが『魔法』かつ、タイミングが『クイック』」が対象だった。書き方が変わっただけで、対象は変わらない。
 */
const SORCERIES = ["action.counter", "action.down", "action.reckoning", "action.twist", "action.up"];

const fullRulePackage = loadRulePackageForBrowser();
const catalog = loadRegulationCatalogForBrowser();
const costEvaluator = new ActionCostEvaluator();

/** 定義を、#711 の前の書き方に戻す */
const beforeAction = (action: ActionDefinition): ActionDefinition =>
  SORCERIES.includes(action.id) ? { ...action, type: "magic" } : action;
const beforeComponents = fullRulePackage.components.map((component) =>
  component.id === "character.magician"
    ? { ...component, abilities: [{ costModifier: { filter: { actionType: "magic", timing: "quick" }, remove: { symbol: "D" } } }] }
    : component
);

/** p1 と p2 の場に、魔術士を何体ずつ置くか */
const board = (p1: number, p2: number) => {
  const player = (count: number) => ({
    field: Array.from({ length: count }, (_, i) => ({ unitId: `magician-${i}`, componentId: "character.magician", face: "up", state: "charge", cards: [] })),
  });
  return { players: { p1: player(p1), p2: player(p2) } };
};
/** p1 がリクエストするときのコスト */
const costOf = (action: ActionDefinition, components: RulePackage["components"], state: any) =>
  costEvaluator.resolveEffectiveCost(action, state, "p1", components);

describe("魔術士の能力の対象は、タイプ「魔術」の自分のアクション (#711)", () => {
  it("能力の文は公式と同じで、対象はタイプだけで決まる", () => {
    const official = loadOfficialDefinitions().act.charList.flatMap((g: any) => g.chars).find((c: any) => c.charName === "魔術士");
    const magician = fullRulePackage.components.find((c) => c.id === "character.magician")!;
    expect(`・魔力増加(${magician.text!.ability})`).toBe(official.charAbility);
    expect(magician.abilities).toEqual([{ costModifier: { filter: { actionType: "sorcery" }, remove: { symbol: "D" } } }]);
  });

  it("タイプが「魔術」なのは、アップ・ダウン・ツイスト・カウンター・相殺だけ", () => {
    expect(fullRulePackage.actions.filter((a) => a.type === "sorcery").map((a) => a.id).sort()).toEqual(SORCERIES);
  });

  describe.each([...catalog.regulations.values()].map((r) => [r.id, r] as const))("%s", (_id, regulation) => {
    const { actions } = RegulationRulePackageSelector.selectRulePackage(
      fullRulePackage,
      catalog.formats.get(regulation.formatId)!,
      regulation,
      catalog.frames.get(regulation.frameId)!
    );

    it.each([
      ["魔術士がいない", 0, 0],
      ["自分の場に1体", 1, 0],
      ["自分の場に2体", 2, 0],
      ["相手の場に1体（自分のコストは減らない）", 0, 1],
      ["両方の場に1体ずつ", 1, 1],
    ])("%s：全部のアクションのコストが、#711 の前と同じ", (_name, mine, theirs) => {
      const state = board(mine, theirs);
      const now = new Map(actions.map((a) => [a.id, costOf(a, fullRulePackage.components, state)]));
      expect(now).toEqual(new Map(actions.map((a) => [a.id, costOf(beforeAction(a), beforeComponents, state)])));

      // コストが変わるのは、自分の場に魔術士がいるときの「魔術」だけ。どれも、D が なし になる
      const changed = actions.filter((a) => now.get(a.id) !== (a.cost ?? ""));
      const expected = mine > 0 ? actions.filter((a) => SORCERIES.includes(a.id)) : [];
      expect(changed.map((a) => a.id)).toEqual(expected.map((a) => a.id));
      expect(changed.map((a) => [a.cost, now.get(a.id)])).toEqual(expected.map(() => ["D", ""]));
    });
  });

  it("相殺はエクストラだけにあり、ほかの4件はどの形式にもある", () => {
    const has = (r: { formatId: string; frameId: string }) => {
      const ids = [...catalog.formats.get(r.formatId)!.actions, ...(catalog.frames.get(r.frameId)!.actions ?? [])];
      return SORCERIES.filter((id) => ids.includes(id)).length;
    };
    expect(Object.fromEntries([...catalog.regulations.values()].map((r) => [r.id, has(r)]))).toEqual({
      "light-entry16": 4, "light-pack": 4, "standard-pack": 4, "standard-rarePack": 4,
      "pro-rarePack": 4, "pro-strategy": 4, "mast-strategy": 4, "mast-extra": 5,
    });
  });
});
