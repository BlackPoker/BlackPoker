import { describe, it, expect, beforeAll, vi } from "vitest";
import * as path from "path";
import { loadRegulationCatalog, RegulationCatalog } from "../../engine/regulation/RegulationLoader";
import { RegulationRulePackageSelector } from "../../engine/regulation/RegulationRulePackageSelector";
import {
  OfficialRegulationMatchSetup,
  OfficialRegulationSetupOptions,
} from "../../engine/regulation/OfficialRegulationMatchSetup";
import { OfficialRegulationMatchFactory } from "../../engine/regulation/OfficialRegulationMatchFactory";
import { OfficialBaselineMeasurementRunner } from "../../engine/regulation/OfficialBaselineMeasurementRunner";
import { loadRulePackageFromDirectory } from "../../engine/rules/RuleLoader";
import { AbilityEvaluator } from "../../engine/rules/AbilityEvaluator";
import { ActionCostEvaluator } from "../../engine/rules/ActionCostEvaluator";
import { isLegalAttackerCandidate } from "../../engine/rules/characterUtils";
import type { RulePackage } from "../../domain/rules/RulePackage";

/**
 * BlackPoker/BlackPoker#705: プリセットの兵士として Joker が出たときの扱い
 *
 * 公式ルール:
 * - source/common/common.rst「共通手順：プリセット配置」3.
 *   引き直すのは「使用するフォーマット、フレームで兵士として定義されていないキャラクター」の場合。
 * - tools/actionlist/original/act.yaml 魔術士 (charKey: Joker)
 *   format: std,pro,mast / charType: 兵士 / charSize: 0 / charLabel: 攻撃, 防御, 速攻
 */
describe("プリセットの兵士として Joker が出たとき (#705)", () => {
  const SEED_COUNT = 200;
  const SEATS = ["p1", "p2"] as const;

  const strategyOptions: OfficialRegulationSetupOptions = {
    rareCardSelections: {
      p1: [{ suit: "S", rank: "K" }],
      p2: [{ suit: "S", rank: "K" }],
    },
    scenarioHandSelections: {
      p1: [{ suit: "S", rank: "A" }, { suit: "H", rank: "K" }, { suit: "D", rank: "Q" }],
      p2: [{ suit: "S", rank: "A" }, { suit: "H", rank: "K" }, { suit: "D", rank: "Q" }],
    },
  };

  let catalog: RegulationCatalog;
  let fullRulePackage: RulePackage;

  beforeAll(async () => {
    catalog = await loadRegulationCatalog();
    fullRulePackage = await loadRulePackageFromDirectory(path.resolve(__dirname, "../../data/rules-vnext"));
  });

  /**
   * 防壁の次のカード (= プリセットの兵士になる1枚) が Joker になる配置を、シードを順に試して集める。
   * 期待値は、プリセット前の配分 (setupDraftZones) のライフの並びだけから決める。
   */
  function collectJokerPresets(regulationId: string, options?: OfficialRegulationSetupOptions) {
    const regulation = catalog.regulations.get(regulationId)!;
    const frame = catalog.frames.get(regulation.frameId)!;
    const format = catalog.formats.get(regulation.formatId)!;
    const rulePackage = RegulationRulePackageSelector.selectRulePackage(fullRulePackage, format, regulation, frame);

    const cases: { seed: number; seat: "p1" | "p2"; lifeBeforePreset: any[]; state: any }[] = [];
    for (let seed = 1; seed <= SEED_COUNT; seed++) {
      const draft = OfficialRegulationMatchSetup.setupDraftZones(regulation, frame, seed, options);
      const hit = SEATS.filter((seat) => draft.players[seat].life[1].rank === "Joker");
      if (hit.length === 0) continue;

      const outcome = OfficialRegulationMatchSetup.setupMatch(regulation, frame, rulePackage, seed, options);
      if (outcome.type !== "READY") throw new Error(`seed=${seed}: ${outcome.type}`);
      for (const seat of hit) {
        cases.push({ seed, seat, lifeBeforePreset: draft.players[seat].life, state: outcome.state });
      }
    }
    return { cases, rulePackage };
  }

  it.each([
    ["standard-pack", undefined],
    ["standard-rarePack", undefined],
    ["pro-rarePack", undefined],
    ["pro-strategy", strategyOptions],
    ["mast-strategy", strategyOptions],
  ] as const)("%s: 魔術士として表向きで場に出し、引き直さない", (regulationId, options) => {
    const { cases } = collectJokerPresets(regulationId, options);
    expect(cases.length).toBeGreaterThan(0);

    for (const { seed, seat, lifeBeforePreset, state } of cases) {
      const player = state.players[seat];
      const label = `seed=${seed} ${seat}`;

      const soldier = player.field.find((u: any) => u.unitId === `soldier-${seat}-preset`);
      expect(soldier, label).toMatchObject({
        componentId: "character.magician",
        kind: "魔術士",
        face: "up",
        state: "charge",
        enteredFieldBeforeGame: true,
      });
      expect(soldier.cards.map((c: any) => c.id), label).toEqual([lifeBeforePreset[1].id]);
      expect(player.field, label).toHaveLength(2);

      // 引き直しの墓地送りが起きていない (墓地にあるのは先攻決定で公開したカードだけ)
      const discarded = player.grave.filter((g: any) => g.unitId.startsWith("unit-preset-discard-"));
      expect(discarded, label).toHaveLength(0);
      expect(player.grave[0].id, label).toBe(lifeBeforePreset[2].id);
    }
  });

  it("light-pack: 今までどおり Joker を墓地に送り、兵士が出るまで引き直す", () => {
    const { cases } = collectJokerPresets("light-pack");
    expect(cases.length).toBeGreaterThan(0);

    for (const { seed, seat, lifeBeforePreset, state } of cases) {
      const player = state.players[seat];
      const label = `seed=${seed} ${seat}`;

      const rest = lifeBeforePreset.slice(1);
      const soldierIndex = rest.findIndex((c: any) => c.rank !== "Joker");
      const jokerIds = rest.slice(0, soldierIndex).map((c: any) => c.id);

      const soldier = player.field.find((u: any) => u.unitId === `soldier-${seat}-preset`);
      expect(soldier.cards.map((c: any) => c.id), label).toEqual([rest[soldierIndex].id]);
      expect(["character.soldier", "character.hero", "character.ace"], label).toContain(soldier.componentId);

      const discarded = player.grave.filter((g: any) => g.unitId.startsWith("unit-preset-discard-"));
      expect(discarded.map((g: any) => g.id), label).toEqual(jokerIds);
    }
  });

  it("プリセットの魔術士は、魔術士の能力を持ち、最初のターンから攻撃できる", () => {
    const { cases, rulePackage } = collectJokerPresets("standard-pack");
    const costEvaluator = new ActionCostEvaluator(new AbilityEvaluator());
    const up = rulePackage.actions.find((a) => a.id === "action.up")!;

    // 相手の場に魔術士がいない配置で、コントローラーだけに効くことも確かめる
    const single = cases.find(({ seat, state }) => {
      const opponent = state.players[seat === "p1" ? "p2" : "p1"];
      return !opponent.field.some((u: any) => u.componentId === "character.magician");
    });
    expect(single).toBeDefined();
    const { seat, state } = single!;
    const opponentSeat = seat === "p1" ? "p2" : "p1";

    // 魔力増加: タイプが「魔術」の自分のアクションのコスト D を無しとする (#711)
    expect(up.cost).toBe("D");
    expect(costEvaluator.resolveEffectiveCost(up, state, seat, rulePackage.components)).toBe("");
    expect(costEvaluator.resolveEffectiveCost(up, state, opponentSeat, rulePackage.components)).toBe("D");

    const magician = state.players[seat].field.find((u: any) => u.componentId === "character.magician");
    expect(isLegalAttackerCandidate(magician, rulePackage.components, state.turnCount)).toBe(true);
  });

  /**
   * 測定用のツールは、フォーマットで絞り込む前の RulePackage (fullRulePackage) を読み込む。
   * その経路でも、ライトのプリセットに魔術士が出ないことを確かめる。
   */
  describe("測定用のツールで light-pack を指定したとき", () => {
    interface PresetRecord {
      readonly seed: number;
      readonly componentId: string;
      readonly redrawnRanks: readonly string[];
    }

    /** owner.setupMatch が返した直後 (対戦で盤面が変わる前) のプリセットを記録する */
    function recordPresets(owner: { setupMatch: typeof OfficialRegulationMatchSetup.setupMatch }) {
      const records: PresetRecord[] = [];
      const original = owner.setupMatch;
      const spy = vi.spyOn(owner, "setupMatch").mockImplementation((...args) => {
        const outcome = original(...args);
        if (outcome.type === "READY") {
          for (const seat of SEATS) {
            const player = outcome.state.players[seat];
            records.push({
              seed: args[3],
              componentId: player.field.find((u: any) => u.unitId === `soldier-${seat}-preset`).componentId,
              redrawnRanks: player.grave
                .filter((g: any) => g.unitId.startsWith("unit-preset-discard-"))
                .map((g: any) => g.rank),
            });
          }
        }
        return outcome;
      });
      return { records, spy };
    }

    function expectLightPresets(records: readonly PresetRecord[]) {
      expect(records.filter((r) => r.componentId === "character.magician")).toEqual([]);
      const redrawn = records.filter((r) => r.redrawnRanks.length > 0);
      expect(redrawn.length).toBeGreaterThan(0);
      expect(redrawn.flatMap((r) => r.redrawnRanks).every((rank) => rank === "Joker")).toBe(true);
    }

    it("OfficialBaselineMeasurementRunner: Setup Audit でも Joker を引き直す", async () => {
      const setupAuditCount = 100;
      const { records, spy } = recordPresets(OfficialRegulationMatchFactory);
      try {
        await OfficialBaselineMeasurementRunner.executeSingleRun(
          {
            measurementId: "test-preset-magician-light-pack",
            workId: "ISSUE-705-TEST",
            environmentRef: "official:light-pack",
            regulationId: "light-pack",
            baseSeed: 20260906,
            setupAuditCount,
            matchesPerSeat: 1,
            maxDecisionsPerMatch: 1,
          },
          catalog,
          fullRulePackage
        );
      } finally {
        spy.mockRestore();
      }
      // 最初の setupAuditCount 回 (2人ずつ) が Setup Audit、残りが対戦
      expectLightPresets(records.slice(0, setupAuditCount * SEATS.length));
      expect(records.filter((r) => r.componentId === "character.magician")).toEqual([]);
    });

    it("genomeSensitivityRunner: 対戦と意思決定の比較のどちらでも Joker を引き直す", async () => {
      // light-pack では、シード11の Player A のプリセットが Joker になる
      const baseSeed = 11;
      const { records, spy } = recordPresets(OfficialRegulationMatchSetup);
      const logs: string[] = [];
      const logSpy = vi.spyOn(console, "log").mockImplementation((message) => void logs.push(String(message)));
      const originalArgv = process.argv;
      const originalExitCode = process.exitCode;
      process.argv = [
        "node", "genomeSensitivityRunner.ts",
        "--regulation", "light-pack",
        "--base-seed", String(baseSeed),
        "--matches-per-seat", "20",
        "--max-decisions", "1",
      ];
      try {
        // このファイルは読み込むと main() が動く CLI
        await import("../../cli/genomeSensitivityRunner");
        await vi.waitFor(() => expect(logs.some((l) => l.startsWith("OVERALL STATUS:"))).toBe(true), {
          timeout: 12000,
          interval: 50,
        });
      } finally {
        process.argv = originalArgv;
        process.exitCode = originalExitCode;
        logSpy.mockRestore();
        spy.mockRestore();
      }
      expectLightPresets(records.filter((r) => r.seed === baseSeed)); // 意思決定の比較用の1局面
      expectLightPresets(records.filter((r) => r.seed !== baseSeed)); // 対戦
    });
  });
});
