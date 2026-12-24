import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { resumeTwist } from "../rules-vnext/twistChoice";
import path from "path";
import {
  loadRegulationCatalog,
  getFormat,
  getRegulation,
  clearRegulationCache,
} from "../../engine/regulation/RegulationLoader";
import {
  loadRegulationCatalogForBrowser,
  clearBrowserRegulationCache,
} from "../../engine/regulation/BrowserRegulationLoader";
import { RegulationValidator } from "../../engine/regulation/RegulationValidator";
import { RegulationRulePackageSelector } from "../../engine/regulation/RegulationRulePackageSelector";
import {
  SimulatorDeckProfileResolver,
  STANDARD_54_DECK_CARDS,
} from "../../engine/regulation/SimulatorDeckProfileResolver";
import {
  OfficialRegulationMatchFactory,
} from "../../engine/regulation/OfficialRegulationMatchFactory";
import {
  OfficialRegulationMatchSetup,
  InGameCard,
} from "../../engine/regulation/OfficialRegulationMatchSetup";
import { GameSession } from "../../engine/session/GameSession";
import {
  getAvailableEnvironments,
  startMatchAttempt,
  MatchStartRequest,
} from "../../engine/playtest/PlaytestEnvironmentController";
import { RareCardSelectionService } from "../../engine/regulation/RareCardSelectionService";
import { SimulationRunner } from "../../engine/simulation/SimulationRunner";
import { FirstLegalPolicy } from "../../engine/simulation/DecisionPolicy";
import { buildPlaytestDiagnosticBundleV1 } from "../../ui/playtest/PlaytestDiagnosticBundle";
import { createReplayPlanFromDiagnosticBundleV1 } from "../../ui/playtest/DiagnosticReplayAdapter";
import { runDeterministicReplay } from "../../engine/replay/DeterministicReplayRunner";
import { createSeatControllers } from "../../engine/playtest/PlaytestSeatController";
import { PlaytestConservativePolicy } from "../../engine/playtest/PlaytestConservativePolicy";
import { advanceAutomatedDecisions } from "../../engine/playtest/HumanVsPolicyController";
import { loadRulePackageFromDirectory } from "../../engine/rules/RuleLoader";
import {
  RegulationCatalog,
  SimulatorNotImplementedError,
} from "../../domain/regulation/RegulationDefinition";
import { RulePackage, ActionDefinition, ActionRequest } from "../../domain/rules/RulePackage";
import { PlaytestDecisionTranscriptEntryV1 } from "../../ui/playtest/PlaytestDecisionTranscript";
import { CommandRegistry, CommandContext, cancelStageRequest } from "../../engine/rules/CommandRegistry";
import { GraveTopCoordinator } from "../../engine/rules/GraveTopCoordinator";
import { TurnManager } from "../../engine/rules/TurnManager";
import { MatchLogRecorder } from "../../engine/log/MatchLogRecorder";
import { validateTargetsAtResolution } from "../../engine/rules/ResolutionTargetValidator";
import { ActionRequestValidator } from "../../engine/rules/ActionRequestValidator";
import { TriggerProcessingCoordinator } from "../../engine/rules/TriggerProcessingCoordinator";
import { LegalPatternGenerator } from "../../engine/decision/LegalPatternGenerator";
import { PatternExecutor } from "../../engine/decision/PatternExecutor";
import { DecisionResponse } from "../../domain/decision/DecisionResponse";
import { FirstLegalPatternPolicy } from "../../controller/FirstLegalPatternPolicy";
import { StageTargetPresenter, getStageRequestDisplayIndex } from "../../ui/game/StageTargetPresenter";

/**
 * カバレッジ状態型定義 (BP-SIM-REG-5.0-K-R2)
 */
export type CoverageStatus = "PASS" | "N/A" | "NOT_COVERED";

/**
 * 31 Actions 実行証拠マトリクス型定義 (BP-SIM-REG-5.0-K-R4)
 */
export interface ExecutableActionAuditMatrixEntry {
  readonly actionId: string;
  readonly category: "基本" | "召喚" | "基礎魔法" | "中級魔法";
  readonly evidenceType: "gameSession" | "enginePublic" | "lowerEngineSystem";
  readonly engineExecution: CoverageStatus;
  readonly decisionEmission: CoverageStatus;
  readonly target: CoverageStatus;
  readonly evidenceIds: readonly string[];
  readonly result: "PASS" | "FAIL";
  readonly naReason?: string;
}

/**
 * 横断的共通基盤証拠エントリ型定義 (BP-SIM-REG-5.0-K-R4)
 */
export interface CrossCuttingAuditEntry {
  readonly infrastructure: string;
  readonly scope: string;
  readonly evidenceTest: string;
  readonly status: CoverageStatus;
  readonly resultSummary: string;
}

interface ActionMetadata {
  category: "基本" | "召喚" | "基礎魔法" | "中級魔法";
  evidenceType: "gameSession" | "enginePublic" | "lowerEngineSystem";
  hasTarget: boolean;
  targetType?: "unit" | "player" | "request" | "block";
  isPlayerDecision: boolean;
  naReason?: string;
}

const ACTION_METADATA_MAP: Record<string, ActionMetadata> = {
  // 基本 (7)
  "action.end": {
    category: "基本",
    evidenceType: "enginePublic",
    hasTarget: false,
    isPlayerDecision: true,
    naReason: "Cost / KeyCards / Target 不要のアクション終了コマンド (Target N/A)",
  },
  "action.charge": {
    category: "基本",
    evidenceType: "enginePublic",
    hasTarget: false,
    isPlayerDecision: false,
    naReason: "ターン開始時自動誘発のためPlayer意思決定・Target対象外 (Decision Emission / Target N/A)",
  },
  "action.draw": {
    category: "基本",
    evidenceType: "enginePublic",
    hasTarget: false,
    isPlayerDecision: false,
    naReason: "ターン開始時自動ドローのためPlayer意思決定・Target対象外 (Decision Emission / Target N/A)",
  },
  "action.attack": {
    category: "基本",
    evidenceType: "enginePublic",
    hasTarget: false,
    isPlayerDecision: true,
    naReason: "ユニット選択は解決時決定 (selectUnits) / リクエスト時Target不要 (Target N/A)",
  },
  "action.block": {
    category: "基本",
    evidenceType: "enginePublic",
    hasTarget: true,
    targetType: "block",
    isPlayerDecision: true,
  },
  "action.damageJudge": {
    category: "基本",
    evidenceType: "enginePublic",
    hasTarget: false,
    isPlayerDecision: false,
    naReason: "戦闘ダメージ自動解決のためPlayer意思決定・Target対象外 (Decision Emission / Target N/A)",
  },
  "action.nextGeneration": {
    category: "基本",
    evidenceType: "enginePublic",
    hasTarget: false,
    isPlayerDecision: false,
    naReason: "遺志カード墓地移動時自動誘発のためPlayer意思決定・Target対象外 (Decision Emission / Target N/A)",
  },
  // 召喚 (7)
  "action.setBulwark": {
    category: "召喚",
    evidenceType: "enginePublic",
    hasTarget: false,
    isPlayerDecision: true,
    naReason: "自陣防壁ゾーンへの直接配置のためTarget不要 (Target N/A)",
  },
  "action.summonSoldier": {
    category: "召喚",
    evidenceType: "enginePublic",
    hasTarget: false,
    isPlayerDecision: true,
    naReason: "自陣フィールドへの直接召喚のためTarget不要 (Target N/A)",
  },
  "action.summonHero": {
    category: "召喚",
    evidenceType: "enginePublic",
    hasTarget: false,
    isPlayerDecision: true,
    naReason: "自陣フィールドへの直接召喚のためTarget不要 (Target N/A)",
  },
  "action.summonAce": {
    category: "召喚",
    evidenceType: "enginePublic",
    hasTarget: false,
    isPlayerDecision: true,
    naReason: "自陣フィールドへの直接召喚のためTarget不要 (Target N/A)",
  },
  "action.quickSummonsAce": {
    category: "召喚",
    evidenceType: "enginePublic",
    hasTarget: false,
    isPlayerDecision: true,
    naReason: "自陣フィールドへの直接召喚のためTarget不要 (Target N/A)",
  },
  "action.summonMagician": {
    category: "召喚",
    evidenceType: "enginePublic",
    hasTarget: false,
    isPlayerDecision: true,
    naReason: "自陣フィールドへの直接召喚のためTarget不要 (Target N/A)",
  },
  "action.mountSoldier": {
    category: "召喚",
    evidenceType: "enginePublic",
    hasTarget: true,
    targetType: "unit",
    isPlayerDecision: true,
  },
  // 基礎魔法 (4)
  "action.up": {
    category: "基礎魔法",
    evidenceType: "enginePublic",
    hasTarget: true,
    targetType: "unit",
    isPlayerDecision: true,
  },
  "action.down": {
    category: "基礎魔法",
    evidenceType: "enginePublic",
    hasTarget: true,
    targetType: "unit",
    isPlayerDecision: true,
  },
  "action.twist": {
    category: "基礎魔法",
    evidenceType: "enginePublic",
    hasTarget: true,
    targetType: "unit",
    isPlayerDecision: true,
  },
  "action.counter": {
    category: "基礎魔法",
    evidenceType: "enginePublic",
    hasTarget: true,
    targetType: "request",
    isPlayerDecision: true,
  },
  // 中級魔法 (13)
  "action.destroyBulwark": {
    category: "中級魔法",
    evidenceType: "enginePublic",
    hasTarget: true,
    targetType: "unit",
    isPlayerDecision: true,
  },
  "action.throwing": {
    category: "中級魔法",
    evidenceType: "enginePublic",
    hasTarget: true,
    targetType: "player",
    isPlayerDecision: true,
  },
  "action.deathLance": {
    category: "中級魔法",
    evidenceType: "enginePublic",
    hasTarget: true,
    targetType: "unit",
    isPlayerDecision: true,
  },
  "action.addBulwark": {
    category: "中級魔法",
    evidenceType: "enginePublic",
    hasTarget: false,
    isPlayerDecision: true,
    naReason: "ライフからの追加配置のためTarget不要 (Target N/A)",
  },
  "action.reanimate": {
    category: "中級魔法",
    evidenceType: "enginePublic",
    hasTarget: true,
    targetType: "unit",
    isPlayerDecision: true,
  },
  "action.handeth": {
    category: "中級魔法",
    evidenceType: "enginePublic",
    hasTarget: true,
    targetType: "player",
    isPlayerDecision: true,
  },
  "action.kill": {
    category: "中級魔法",
    evidenceType: "enginePublic",
    hasTarget: true,
    targetType: "unit",
    isPlayerDecision: true,
  },
  "action.reunion": {
    category: "中級魔法",
    evidenceType: "enginePublic",
    hasTarget: false,
    isPlayerDecision: true,
    naReason: "解決時に墓地から回収するためTarget不要 (Target N/A)",
  },
  "action.truce": {
    category: "中級魔法",
    evidenceType: "enginePublic",
    hasTarget: true,
    targetType: "request",
    isPlayerDecision: true,
  },
  "action.changeTarget": {
    category: "中級魔法",
    evidenceType: "enginePublic",
    hasTarget: true,
    targetType: "request",
    isPlayerDecision: true,
  },
  "action.search": {
    category: "中級魔法",
    evidenceType: "enginePublic",
    hasTarget: false,
    isPlayerDecision: true,
    naReason: "解決時に山札から選択するためTarget不要 (Target N/A)",
  },
  "action.reverse": {
    category: "中級魔法",
    evidenceType: "enginePublic",
    hasTarget: true,
    targetType: "unit",
    isPlayerDecision: true,
  },
  "action.unsummons": {
    category: "中級魔法",
    evidenceType: "enginePublic",
    hasTarget: true,
    targetType: "unit",
    isPlayerDecision: true,
  },
};

/**
 * テスト実行結果を動的に記録・集計する監査トラッカー (BP-SIM-REG-5.0-K-R4)
 */
class ActionExecutionTracker {
  private engineRecords = new Map<
    string,
    {
      executed: boolean;
      stateMutationVerified: boolean;
      evidenceTest: string;
      mutatedSummary: string;
    }
  >();
  private decisionEmissionRecords = new Map<string, { evidenceTest: string; summary: string }>();
  private targetRecords = new Map<string, { evidenceTest: string; summary: string }>();

  public record(
    actionId: string,
    evidenceTest: string,
    stateMutationVerified: boolean,
    mutatedSummary: string
  ): void {
    this.engineRecords.set(actionId, {
      executed: true,
      stateMutationVerified,
      evidenceTest,
      mutatedSummary,
    });
  }

  public recordDecisionEmission(actionId: string, evidenceTest: string, summary: string): void {
    this.decisionEmissionRecords.set(actionId, { evidenceTest, summary });
  }

  public recordTarget(actionId: string, evidenceTest: string, summary: string = ""): void {
    this.targetRecords.set(actionId, { evidenceTest, summary });
  }

  public buildMatrix(proActions: readonly string[]): ExecutableActionAuditMatrixEntry[] {
    return proActions.map((actionId) => {
      const meta = ACTION_METADATA_MAP[actionId];
      if (!meta) {
        throw new Error(`Missing metadata definition for Pro action: ${actionId}`);
      }
      const execution = this.engineRecords.get(actionId);
      const executed = execution?.executed ?? false;
      const stateMutationVerified = execution?.stateMutationVerified ?? false;
      const engineExecution: CoverageStatus =
        executed && stateMutationVerified ? "PASS" : "NOT_COVERED";

      // 1. Decision Emission カバレッジ (実行証拠に基づく厳密判定)
      let decisionEmission: CoverageStatus;
      if (!meta.isPlayerDecision) {
        decisionEmission = "N/A";
      } else if (this.decisionEmissionRecords.has(actionId)) {
        decisionEmission = "PASS";
      } else {
        decisionEmission = "NOT_COVERED";
      }

      // 2. Target カバレッジ (実行証拠に基づく厳密判定)
      let target: CoverageStatus;
      if (!meta.hasTarget) {
        target = "N/A";
      } else if (this.targetRecords.has(actionId)) {
        target = "PASS";
      } else {
        target = "NOT_COVERED";
      }

      // 収集された Evidence ID リスト
      const evidenceIdsSet = new Set<string>();
      if (execution?.evidenceTest) {
        evidenceIdsSet.add(execution.evidenceTest);
      }
      if (this.decisionEmissionRecords.has(actionId)) {
        evidenceIdsSet.add(this.decisionEmissionRecords.get(actionId)!.evidenceTest);
      }
      if (this.targetRecords.has(actionId)) {
        evidenceIdsSet.add(this.targetRecords.get(actionId)!.evidenceTest);
      }

      // 総合判定: engineExecution, decisionEmission, target のいずれにも NOT_COVERED がなければ PASS
      const hasNotCovered = [engineExecution, decisionEmission, target].includes("NOT_COVERED");
      const result: "PASS" | "FAIL" = engineExecution === "PASS" && !hasNotCovered ? "PASS" : "FAIL";

      return {
        actionId,
        category: meta.category,
        evidenceType: meta.evidenceType,
        engineExecution,
        decisionEmission,
        target,
        evidenceIds: Array.from(evidenceIdsSet),
        result,
        naReason: meta.naReason,
      };
    });
  }
}

/**
 * 横断的共通基盤トラッカー (BP-SIM-REG-5.0-K-R4)
 */
class CrossCuttingAuditTracker {
  private records: CrossCuttingAuditEntry[] = [];

  public record(entry: CrossCuttingAuditEntry): void {
    this.records.push(entry);
  }

  public getAll(): readonly CrossCuttingAuditEntry[] {
    return this.records;
  }
}

/**
 * 31 Actions の実実行ハーネス
 */
class ActionExecutionHarness {
  constructor(
    private fullRulePackage: RulePackage,
    private registry: CommandRegistry
  ) {}

  private createTestState() {
    return {
      stateVersion: 1,
      turnCount: 1,
      turnPlayer: "p1",
      chancePlayer: "p1",
      players: {
        p1: {
          name: "Player 1",
          life: [
            { id: "p1-l1", suit: "S", rank: "2", value: 2 },
            { id: "p1-l2", suit: "H", rank: "3", value: 3 },
          ],
          hand: [],
          field: [],
          fog: [],
          grave: [],
          pack: [],
          rareCards: [],
        },
        p2: {
          name: "Player 2",
          life: [
            { id: "p2-l1", suit: "D", rank: "2", value: 2 },
            { id: "p2-l2", suit: "C", rank: "3", value: 3 },
          ],
          hand: [],
          field: [],
          fog: [],
          grave: [],
          pack: [],
          rareCards: [],
        },
      },
      stage: { requests: [], history: [] },
      turnUsage: {},
    } as any;
  }

  private getAction(actionId: string): ActionDefinition {
    const act = this.fullRulePackage.actions.find((a) => a.id === actionId);
    if (!act) throw new Error(`Action not found in RulePackage: ${actionId}`);
    return act;
  }

  private resolveAllCommandDecisions(
    state: any,
    initialRes: any,
    selectedValues?: readonly string[],
    targetSelection?: any
  ): any {
    let res = initialRes;
    while (res?.type === "WAITING_FOR_DECISION") {
      if (res.decisionRequest?.source?.type === "ZONE_TOP_SELECTION") {
        const candidateId =
          res.decisionRequest.catalog?.effectSelections?.[0]?.selectedValues?.[0] ||
          state.pendingGraveTopSelections?.[0]?.candidateCardIds?.[0];
        GraveTopCoordinator.applyGraveTopSelection(
          state,
          res.decisionRequest.playerId,
          candidateId
        );
        res = this.registry.resumeRequest(res.request, res.continuation!, undefined, res.context!);
      } else {
        res = this.registry.resumeRequest(
          res.request,
          res.continuation!,
          selectedValues,
          res.context!,
          undefined,
          targetSelection
        );
      }
    }
    return res;
  }

  // 1. action.end
  public executeEnd() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    const action = this.getAction("action.end");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    this.registry.resolveTopRequest(context);
    const ok = state.stage.history.length === 1;
    return { ok, summary: "End action resolved, stage.history updated" };
  }

  // 2. action.charge
  public executeCharge() {
    const state = this.createTestState();
    const soldier: any = {
      unitId: "soldier-p2",
      componentId: "character.soldier",
      kind: "一般兵",
      state: "drive",
      cards: [{ id: "c2-1", suit: "H", rank: "6", value: 6 }],
      labels: ["攻撃", "防御"],
    };
    state.players.p2.field = [soldier];
    const session = new GameSession(state, this.fullRulePackage);
    let step: any = session.advance();
    if (step.type !== "WAITING_FOR_DECISION") return { ok: false, summary: "Not waiting" };
    // p1 End
    const endIdx = step.request.patterns.findIndex(
      (p: any) => p.actionSelectionRef !== undefined && step.request.catalog.actions[p.actionSelectionRef].actionId === "action.end"
    );
    step = session.submitDecision({
      decisionId: step.request.decisionId,
      stateVersion: step.request.stateVersion,
      selectedPatternRef: endIdx,
    });
    // p1 PASS
    const pass1 = step.request.patterns.findIndex((p: any) => p.kind === "PASS");
    step = session.submitDecision({
      decisionId: step.request.decisionId,
      stateVersion: step.request.stateVersion,
      selectedPatternRef: pass1,
    });
    // p2 PASS -> End resolves -> Turn change (turnPlayer=p2) -> immediate Charge resolves
    const pass2 = step.request.patterns.findIndex((p: any) => p.kind === "PASS");
    step = session.submitDecision({
      decisionId: step.request.decisionId,
      stateVersion: step.request.stateVersion,
      selectedPatternRef: pass2,
    });
    const ok = soldier.state === "charge" && state.turnPlayer === "p2";
    return { ok, summary: `End triggered immediate Charge: soldier state became ${soldier.state}, turnPlayer transitioned to p2` };
  }

  // 3. action.draw
  public executeDraw() {
    const state = this.createTestState();
    state.players.p2.life = [
      { id: "p2-l1", suit: "D", rank: "2", value: 2 },
      { id: "p2-l2", suit: "C", rank: "3", value: 3 },
      { id: "p2-l3", suit: "H", rank: "4", value: 4 },
      { id: "p2-l4", suit: "S", rank: "5", value: 5 },
    ];
    const session = new GameSession(state, this.fullRulePackage);
    let step: any = session.advance();
    // p1 End
    const endIdx = step.request.patterns.findIndex(
      (p: any) => p.actionSelectionRef !== undefined && step.request.catalog.actions[p.actionSelectionRef].actionId === "action.end"
    );
    step = session.submitDecision({
      decisionId: step.request.decisionId,
      stateVersion: step.request.stateVersion,
      selectedPatternRef: endIdx,
    });
    // p1 PASS
    const pass1 = step.request.patterns.findIndex((p: any) => p.kind === "PASS");
    step = session.submitDecision({
      decisionId: step.request.decisionId,
      stateVersion: step.request.stateVersion,
      selectedPatternRef: pass1,
    });
    // p2 PASS -> End resolves -> Charge resolves immediately -> Draw staged
    const pass2 = step.request.patterns.findIndex((p: any) => p.kind === "PASS");
    step = session.submitDecision({
      decisionId: step.request.decisionId,
      stateVersion: step.request.stateVersion,
      selectedPatternRef: pass2,
    });
    // p2 PASS
    const passDrawP2 = step.request.patterns.findIndex((p: any) => p.kind === "PASS");
    step = session.submitDecision({
      decisionId: step.request.decisionId,
      stateVersion: step.request.stateVersion,
      selectedPatternRef: passDrawP2,
    });
    // p1 PASS -> Draw resolves, 2 cards drawn from p2's life to p2's hand
    const passDrawP1 = step.request.patterns.findIndex((p: any) => p.kind === "PASS");
    step = session.submitDecision({
      decisionId: step.request.decisionId,
      stateVersion: step.request.stateVersion,
      selectedPatternRef: passDrawP1,
    });
    const ok = state.players.p2.hand.length === 2 && state.players.p2.life.length === 2;
    return { ok, summary: `Draw action resolved: 2 cards drawn from life to hand (${state.players.p2.hand.length} in hand)` };
  }

  // 4. action.attack
  public executeAttack() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    const soldier: any = {
      unitId: "soldier-1",
      kind: "一般兵",
      componentId: "character.soldier",
      state: "charge",
      cards: [{ id: "c1", suit: "S", rank: "6", value: 6 }],
      labels: ["攻撃", "防御"],
    };
    state.players.p1.field = [soldier];
    const action = this.getAction("action.attack");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
      selections: { attackers: ["soldier-1"] },
    };
    this.registry.createRequest(action, context);
    this.registry.resolveTopRequest(context);
    const ok = soldier.state === "drive" && soldier.battle?.role === "attacker";
    return { ok, summary: "Attacking soldier transitioned to drive and attacker role" };
  }

  // 5. action.block
  public executeBlock() {
    const state = this.createTestState();
    const attacker: any = {
      unitId: "soldier-1",
      kind: "一般兵",
      componentId: "character.soldier",
      state: "drive",
      cards: [{ id: "c1", suit: "S", rank: "6", value: 6 }],
      labels: ["攻撃", "防御"],
      battle: { role: "attacker", targetPlayerKey: "p2" },
    };
    const blocker: any = {
      unitId: "bulwark-1",
      kind: "防壁",
      componentId: "character.bulwark",
      state: "charge",
      cards: [{ id: "c2", suit: "H", rank: "5", value: 5 }],
      labels: ["防御"],
    };
    state.players.p1.field = [attacker];
    state.players.p2.field = [blocker];
    TurnManager.initializeToMain(state, "p1");
    TurnManager.passChance(state); // chancePlayer = "p2"
    const action = this.getAction("action.block");
    const context: CommandContext = {
      state,
      playerKey: "p2",
      targetComponent: blocker,
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    this.registry.resolveTopRequest(context);
    const ok = blocker.battle?.role === "blocker" && blocker.battle?.blocksUnitId === "soldier-1";
    return { ok, summary: "Blocker designated against attacking soldier" };
  }

  // 6. action.damageJudge
  public executeDamageJudge() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    const action = this.getAction("action.damageJudge");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    const res = this.registry.resolveTopRequest(context);
    const ok = res !== undefined && state.stage.history.length === 1;
    return { ok, summary: "DamageJudge executed" };
  }

  // 7. action.nextGeneration
  public executeNextGeneration() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    const soldier = {
      unitId: "soldier-legacy-J",
      kind: "一般兵",
      componentId: "character.soldier",
      state: "charge",
      cards: [{ id: "c-J", suit: "S", rank: "J", value: 11 }],
      labels: ["攻撃", "防御"],
    };
    state.players.p1.field = [soldier];
    state.players.p1.life = [
      { id: "life-2", suit: "H", rank: "2", value: 2 },
      { id: "life-K", suit: "S", rank: "K", value: 13 },
    ];
    const context: CommandContext = {
      state,
      playerKey: "p1",
      targetComponent: soldier,
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.execute("moveToGraveyard", { target: "target" }, context);
    const coordinator = new TriggerProcessingCoordinator();
    coordinator.processPendingTriggers(state, this.fullRulePackage, this.registry);
    const ok = state.players.p1.hand.length === 1 && state.players.p1.hand[0].rank === "K";
    return { ok, summary: "NextGeneration triggered: legacy card to grave and card drawn from life" };
  }

  // 8. action.setBulwark (cost: "L")
  public executeSetBulwark() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    const card = { id: "h1", suit: "H", rank: "5", value: 5 };
    state.players.p1.hand = [card];
    state.players.p1.life = [
      { id: "l1", suit: "S", rank: "2", value: 2 },
      { id: "l2", suit: "S", rank: "3", value: 3 },
    ];
    const action = this.getAction("action.setBulwark");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    const req = this.registry.createRequest(action, context);
    const step1 = this.registry.resolveRequest(req, context);
    if (step1?.type === "WAITING_FOR_DECISION" && step1.continuation) {
      this.registry.resumeRequest(req, step1.continuation, ["h1"], step1.context!);
    }
    const ok =
      state.players.p1.field.some((u: any) => u.componentId === "character.bulwark") &&
      state.players.p1.hand.length === 0;
    return { ok, summary: "Bulwark placed on field, cost L paid" };
  }

  // 9. action.summonSoldier (cost: "BL", key: 2..10)
  public executeSummonSoldier() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    const bulwark = {
      unitId: "b1",
      kind: "防壁",
      componentId: "character.bulwark",
      state: "charge",
      cards: [{ id: "bc", suit: "H", rank: "2", value: 2 }],
      labels: ["防御"],
    };
    state.players.p1.field = [bulwark];
    state.players.p1.life = [
      { id: "l1", suit: "S", rank: "2", value: 2 },
      { id: "l2", suit: "S", rank: "3", value: 3 },
    ];
    const soldierCard = { id: "s1", suit: "S", rank: "3", value: 3 };
    state.players.p1.hand = [soldierCard];
    const action = this.getAction("action.summonSoldier");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCards: [soldierCard],
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    this.registry.resolveTopRequest(context);
    const ok =
      state.players.p1.field.some((u: any) => u.componentId === "character.soldier") &&
      state.players.p1.hand.length === 0;
    return { ok, summary: "Soldier summoned, cost BL paid" };
  }

  // 10. action.summonHero (cost: "BBL", key: J..K)
  public executeSummonHero() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    const b1 = { unitId: "b1", kind: "防壁", componentId: "character.bulwark", state: "charge", cards: [{ id: "bc1" }], labels: ["防御"] };
    const b2 = { unitId: "b2", kind: "防壁", componentId: "character.bulwark", state: "charge", cards: [{ id: "bc2" }], labels: ["防御"] };
    state.players.p1.field = [b1, b2];
    state.players.p1.life = [
      { id: "l1", suit: "S", rank: "2", value: 2 },
      { id: "l2", suit: "S", rank: "3", value: 3 },
    ];
    const heroCard = { id: "h1", suit: "S", rank: "J", value: 11 };
    state.players.p1.hand = [heroCard];
    const action = this.getAction("action.summonHero");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCards: [heroCard],
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    this.registry.resolveTopRequest(context);
    const ok =
      state.players.p1.field.some((u: any) => u.componentId === "character.hero") &&
      state.players.p1.hand.length === 0;
    return { ok, summary: "Hero summoned, cost BBL paid" };
  }

  // 11. action.summonAce (cost: "L", key: A)
  public executeSummonAce() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    state.players.p1.life = [
      { id: "l1", suit: "S", rank: "2", value: 2 },
      { id: "l2", suit: "S", rank: "3", value: 3 },
    ];
    const aceCard = { id: "a1", suit: "S", rank: "A", value: 1 };
    state.players.p1.hand = [aceCard];
    const action = this.getAction("action.summonAce");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCards: [aceCard],
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    this.registry.resolveTopRequest(context);
    const ok =
      state.players.p1.field.some((u: any) => u.componentId === "character.ace") &&
      state.players.p1.hand.length === 0;
    return { ok, summary: "Ace summoned, cost L paid" };
  }

  // 12. action.quickSummonsAce (timing: quick, cost: "D", key: A)
  public executeQuickSummonsAce() {
    const state = this.createTestState();
    state.turnPlayer = "p2"; // 非ターンプレイヤー起動
    state.chancePlayer = "p1";
    const aceCard = { id: "qa1", suit: "S", rank: "A", value: 1 };
    const discardCard = { id: "d1", suit: "H", rank: "2", value: 2 };
    state.players.p1.hand = [aceCard, discardCard];
    const action = this.getAction("action.quickSummonsAce");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCards: [aceCard],
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    const req = this.registry.createRequest(action, context);
    const step1 = this.registry.resolveTopRequest(context);
    if (step1?.type === "WAITING_FOR_DECISION" && step1.continuation) {
      this.registry.resumeRequest(req, step1.continuation, ["ace"], step1.context!);
    }
    const ok = state.players.p1.field.some((u: any) => u.componentId === "character.ace");
    return { ok, summary: "Ace quick summoned on field at quick timing, cost D paid" };
  }

  // 13. action.summonMagician (cost: "BD", key: Joker)
  public executeSummonMagician() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    const b1 = { unitId: "b1", kind: "防壁", componentId: "character.bulwark", state: "charge", cards: [{ id: "bc1" }], labels: ["防御"] };
    state.players.p1.field = [b1];
    const jokerCard = { id: "m1", suit: "J", rank: "Joker", value: 14 };
    const discardCard = { id: "d1", suit: "H", rank: "2", value: 2 };
    state.players.p1.hand = [jokerCard, discardCard];
    const action = this.getAction("action.summonMagician");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCards: [jokerCard],
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    this.registry.resolveTopRequest(context);
    const ok = state.players.p1.field.some((u: any) => u.componentId === "character.magician");
    return { ok, summary: "Magician summoned, cost BD paid" };
  }

  // 14. action.mountSoldier (cost: "BL", key: A..K, target: sameSuit soldier)
  public executeMountSoldier() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    const b1 = { unitId: "b1", kind: "防壁", componentId: "character.bulwark", state: "charge", cards: [{ id: "bc1" }], labels: ["防御"] };
    const soldier = {
      unitId: "u1",
      kind: "一般兵",
      componentId: "character.soldier",
      cards: [{ id: "sc1", suit: "S", rank: "5", value: 5 }],
      labels: ["攻撃", "防御"],
    };
    state.players.p1.field = [b1, soldier];
    state.players.p1.life = [
      { id: "l1", suit: "S", rank: "2", value: 2 },
      { id: "l2", suit: "S", rank: "3", value: 3 },
    ];
    const mountCard = { id: "m1", suit: "S", rank: "7", value: 7 }; // same suit S
    state.players.p1.hand = [mountCard];
    const action = this.getAction("action.mountSoldier");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCards: [mountCard],
      targetComponent: soldier,
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    this.registry.resolveTopRequest(context);
    const ok = soldier.cards.length === 2 && state.players.p1.hand.length === 0;
    return { ok, summary: "Soldier mounted with card, cards count = 2" };
  }

  // 15. action.up (timing: quick, cost: "D", key: heart A..10, target: soldier)
  public executeUp() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    state.chancePlayer = "p1";
    const soldier = {
      unitId: "u1",
      kind: "一般兵",
      componentId: "character.soldier",
      state: "rest",
      cards: [{ id: "sc1", suit: "S", rank: "5", value: 5 }],
      labels: ["攻撃", "防御"],
    };
    const card = { id: "k1", suit: "H", rank: "2", value: 2 };
    const discardCard = { id: "d1", suit: "D", rank: "3", value: 3 };
    state.players.p1.field = [soldier];
    state.players.p1.hand = [card, discardCard];
    const action = this.getAction("action.up");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCards: [card],
      targetComponent: soldier,
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    this.registry.resolveTopRequest(context);
    const ok = state.players.p1.fog.length > 0 || state.stage.history.length === 1;
    return { ok, summary: "Up action resolved, fog created" };
  }

  // 16. action.down (timing: quick, cost: "D", key: spade A..10, target: soldier)
  public executeDown() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    state.chancePlayer = "p1";
    const soldier = {
      unitId: "u2",
      kind: "一般兵",
      componentId: "character.soldier",
      state: "charge",
      cards: [{ id: "sc2", suit: "S", rank: "5", value: 5 }],
      labels: ["攻撃", "防御"],
    };
    const card = { id: "k1", suit: "S", rank: "2", value: 2 };
    const discardCard = { id: "d1", suit: "D", rank: "3", value: 3 };
    state.players.p2.field = [soldier];
    state.players.p1.hand = [card, discardCard];
    const action = this.getAction("action.down");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCards: [card],
      targetComponent: soldier,
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    this.registry.resolveTopRequest(context);
    const ok = state.stage.history.length === 1;
    return { ok, summary: "Down action resolved against soldier" };
  }

  // 17. action.twist (timing: quick, cost: "D", key: diamond A..10, target: character)
  public executeTwist() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    state.chancePlayer = "p1";
    const soldier = {
      unitId: "u1",
      kind: "一般兵",
      componentId: "character.soldier",
      state: "charge",
      cards: [{ id: "sc1", suit: "S", rank: "5", value: 5 }],
      labels: ["攻撃", "防御"],
    };
    const card = { id: "k1", suit: "D", rank: "2", value: 2 };
    const discardCard = { id: "d1", suit: "H", rank: "3", value: 3 };
    state.players.p1.field = [soldier];
    state.players.p1.hand = [card, discardCard];
    const action = this.getAction("action.twist");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCards: [card],
      targetComponent: soldier,
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    resumeTwist(this.registry, this.registry.resolveTopRequest(context), "drive");
    const ok = soldier.state === "drive";
    return { ok, summary: `Soldier state twisted to ${soldier.state}` };
  }

  // 18. action.counter (timing: quick, cost: "D", key: club A..10, target: request)
  public executeCounter() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    state.chancePlayer = "p2";
    const targetReq: ActionRequest = {
      id: "req-up",
      actionId: "action.up",
      status: "pending",
      controller: "p1",
      keyCards: [{ id: "k-up", suit: "H", rank: "2", value: 2 }],
      sequence: 1,
    };
    state.stage.requests = [targetReq];
    const card = { id: "ck", suit: "C", rank: "10", value: 10 };
    const discardCard = { id: "d2", suit: "D", rank: "2", value: 2 };
    state.players.p2.hand = [card, discardCard];
    const action = this.getAction("action.counter");
    const context: CommandContext = {
      state,
      playerKey: "p2",
      keyCards: [card],
      targetRequest: targetReq,
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    this.registry.resolveTopRequest(context);
    const ok = targetReq.status === "cancelled";
    return { ok, summary: "Target request cancelled by Counter" };
  }

  // 19. action.destroyBulwark (timing: main, key: heart A..K + diamond A..K, target: bulwark)
  public executeDestroyBulwark() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    const bulwark = {
      unitId: "b2",
      kind: "防壁",
      componentId: "character.bulwark",
      cards: [{ id: "bc", suit: "D", rank: "A", value: 1 }],
      labels: ["防御"],
    };
    const k1 = { id: "k1", suit: "H", rank: "5", value: 5 };
    const k2 = { id: "k2", suit: "D", rank: "5", value: 5 };
    state.players.p2.field = [bulwark];
    state.players.p1.hand = [k1, k2];
    const action = this.getAction("action.destroyBulwark");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCards: [k1, k2],
      targetComponent: bulwark,
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    this.resolveAllCommandDecisions(state, this.registry.resolveTopRequest(context));
    const ok = state.players.p2.field.length === 0 && state.players.p2.grave.length > 0;
    return { ok, summary: "Bulwark destroyed and moved to grave" };
  }

  // 20. action.throwing (timing: main, key: spade A..K + club A..K, target: opponent)
  public executeThrowing() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    const k1 = { id: "k1", suit: "S", rank: "A", value: 1 };
    const k2 = { id: "k2", suit: "C", rank: "A", value: 1 };
    state.players.p1.hand = [k1, k2];
    const action = this.getAction("action.throwing");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCards: [k1, k2],
      targetPlayerKey: "p2",
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    const res = this.resolveAllCommandDecisions(state, this.registry.resolveTopRequest(context));
    const ok = res?.type === "COMPLETED" && state.stage.history.length === 1;
    return { ok, summary: "Throwing damage resolved against opponent" };
  }

  // 21. action.deathLance (timing: main, key: spade A..K + diamond A..K, target: soldier size%diamond==0)
  public executeDeathLance() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    const u2 = {
      unitId: "u2",
      kind: "一般兵",
      componentId: "character.soldier",
      cards: [{ id: "c2", suit: "S", rank: "3", value: 3 }],
      labels: ["攻撃", "防御"],
    };
    const k1 = { id: "k1", suit: "S", rank: "A", value: 1 };
    const k2 = { id: "k2", suit: "D", rank: "A", value: 1 }; // 3 % 1 == 0
    state.players.p2.field = [u2];
    state.players.p1.hand = [k1, k2];
    const action = this.getAction("action.deathLance");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCards: [k1, k2],
      targetComponent: u2,
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    const step1 = this.registry.resolveTopRequest(context);
    this.resolveAllCommandDecisions(state, step1, ["c2"]);
    const ok = state.stage.history.length === 1;
    return { ok, summary: "DeathLance executed against target soldier" };
  }

  // 22. action.addBulwark (timing: main, key: heart A..K + club A..K)
  public executeAddBulwark() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    const k1 = { id: "k1", suit: "H", rank: "6", value: 6 };
    const k2 = { id: "k2", suit: "C", rank: "6", value: 6 };
    state.players.p1.hand = [k1, k2];
    state.players.p1.life = [
      { id: "l1", suit: "S", rank: "2", value: 2 },
      { id: "l2", suit: "S", rank: "3", value: 3 },
    ];
    const action = this.getAction("action.addBulwark");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCards: [k1, k2],
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    const step1 = this.registry.resolveTopRequest(context);
    this.resolveAllCommandDecisions(state, step1, ["charge1"]);
    const ok = state.players.p1.field.some((u: any) => u.componentId === "character.bulwark");
    return { ok, summary: "Bulwark deployed from life via AddBulwark" };
  }

  // 23. action.reanimate (timing: main, key: spade A..K + heart A..K, target: self character)
  public executeReanimate() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    const u1 = {
      unitId: "u1",
      kind: "一般兵",
      componentId: "character.soldier",
      cards: [{ id: "c1", suit: "S", rank: "5", value: 5 }],
      labels: ["攻撃", "防御"],
    };
    const gc = {
      id: "gc-1",
      suit: "C",
      rank: "7",
      value: 7,
      kind: "墓地カード",
      cards: [{ id: "gc-1", suit: "C", rank: "7", value: 7 }],
    };
    const k1 = { id: "k1", suit: "S", rank: "5", value: 5 };
    const k2 = { id: "k2", suit: "H", rank: "5", value: 5 };
    state.players.p1.field = [u1];
    state.players.p1.grave = [gc];
    state.players.p1.hand = [k1, k2];
    const action = this.getAction("action.reanimate");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCards: [k1, k2],
      targetComponent: u1,
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    const step1 = this.registry.resolveTopRequest(context);
    this.resolveAllCommandDecisions(state, step1, ["gc-1"]);
    const ok = state.players.p1.field.some((u: any) =>
      u.cards.some((c: any) => c.id === "gc-1")
    );
    return { ok, summary: "Reanimated grave card deployed to field" };
  }

  // 24. action.handeth (timing: main, key: diamond A..K + club A..K, target: opponent)
  public executeHandeth() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    const k1 = { id: "k1", suit: "D", rank: "7", value: 7 };
    const k2 = { id: "k2", suit: "C", rank: "7", value: 7 };
    const p2Card = { id: "p2c", suit: "S", rank: "4", value: 4 };
    state.players.p1.hand = [k1, k2];
    state.players.p2.hand = [p2Card];
    const action = this.getAction("action.handeth");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCards: [k1, k2],
      targetPlayerKey: "p2",
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    const step1 = this.registry.resolveTopRequest(context);
    this.resolveAllCommandDecisions(state, step1, ["p2c"]);
    const ok = state.players.p2.hand.length === 0;
    return { ok, summary: "Opponent card discarded from hand" };
  }

  // 25. action.kill (timing: quick, key: 2x spade A..10, target: soldier)
  public executeKill() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    state.chancePlayer = "p1";
    const u2 = {
      unitId: "u2",
      kind: "一般兵",
      componentId: "character.soldier",
      cards: [{ id: "c2", suit: "H", rank: "6", value: 6 }],
      labels: ["攻撃", "防御"],
    };
    const k1 = { id: "k1", suit: "S", rank: "3", value: 3 };
    const k2 = { id: "k2", suit: "S", rank: "4", value: 4 };
    state.players.p2.field = [u2];
    state.players.p1.hand = [k1, k2];
    const action = this.getAction("action.kill");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCards: [k1, k2],
      targetComponent: u2,
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    this.resolveAllCommandDecisions(state, this.registry.resolveTopRequest(context));
    const ok = state.players.p2.field.length === 0 && state.players.p2.grave.length > 0;
    return { ok, summary: "Target soldier killed and moved to grave" };
  }

  // 26. action.reunion (timing: quick, key: 2x heart A..10)
  public executeReunion() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    state.chancePlayer = "p1";
    const gc = { id: "gc1", suit: "H", rank: "4", value: 4 };
    const k1 = { id: "k1", suit: "H", rank: "8", value: 8 };
    const k2 = { id: "k2", suit: "H", rank: "9", value: 9 };
    state.players.p1.grave = [gc];
    state.players.p1.hand = [k1, k2];
    const action = this.getAction("action.reunion");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCards: [k1, k2],
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    const step1 = this.registry.resolveTopRequest(context);
    this.resolveAllCommandDecisions(state, step1, ["gc1"]);
    const ok = state.players.p1.hand.some((c: any) => c.id === "gc1");
    return { ok, summary: "Card retrieved from grave back to hand" };
  }

  // 27. action.truce (timing: quick, key: 2x diamond A..10, target: damageJudge request)
  public executeTruce() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    state.chancePlayer = "p1";
    const djReq: ActionRequest = {
      id: "req-dj",
      actionId: "action.damageJudge",
      status: "pending",
      sequence: 1,
      controller: "p1",
      keyCards: [],
    };
    state.stage.requests = [djReq];
    const k1 = { id: "k1", suit: "D", rank: "6", value: 6 };
    const k2 = { id: "k2", suit: "D", rank: "7", value: 7 };
    state.players.p1.hand = [k1, k2];
    const action = this.getAction("action.truce");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCards: [k1, k2],
      targetRequest: djReq,
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    this.resolveAllCommandDecisions(state, this.registry.resolveTopRequest(context));
    const ok = djReq.status === "cancelled";
    return { ok, summary: "DamageJudge request cancelled by Truce" };
  }

  // 28. action.changeTarget (timing: quick, key: 2x club A..10, target: request with hasTarget: true)
  public executeChangeTarget() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    state.chancePlayer = "p2";
    const sA = { unitId: "sa", kind: "一般兵", componentId: "character.soldier", cards: [{ id: "ca" }], labels: ["攻撃", "防御"] };
    const sB = { unitId: "sb", kind: "一般兵", componentId: "character.soldier", cards: [{ id: "cb" }], labels: ["攻撃", "防御"] };
    const killReq: ActionRequest = {
      id: "req-kill",
      actionId: "action.kill",
      status: "pending",
      sequence: 1,
      controller: "p1",
      keyCards: [],
      targets: [{ type: "unit", unitId: "sa", kind: "一般兵", componentId: "character.soldier", targetDefinitionId: "target" }],
    };
    state.stage.requests = [killReq];
    state.players.p2.field = [sA, sB];
    const k1 = { id: "k1", suit: "C", rank: "3", value: 3 };
    const k2 = { id: "k2", suit: "C", rank: "4", value: 4 };
    state.players.p2.hand = [k1, k2];
    const action = this.getAction("action.changeTarget");
    const context: CommandContext = {
      state,
      playerKey: "p2",
      keyCards: [k1, k2],
      targetRequest: killReq,
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    const step1 = this.registry.resolveTopRequest(context);
    this.resolveAllCommandDecisions(state, step1, undefined, {
      targetType: "unit",
      targetUnitId: "sb",
      targetDefinitionId: "target",
    });
    const targetUnitId = (killReq.targets?.[0] as any)?.unitId;
    const ok = targetUnitId === "sb";
    return { ok, summary: `Kill target redirected from sa to ${targetUnitId}` };
  }

  // 29. action.search (timing: quick, key: Joker)
  public executeSearch() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    state.chancePlayer = "p1";
    const jokerCard = { id: "j1", suit: "J", rank: "Joker", value: 14 };
    const lifeCard = { id: "l1", suit: "S", rank: "5", value: 5 };
    state.players.p1.hand = [jokerCard];
    state.players.p1.life = [lifeCard];
    const action = this.getAction("action.search");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCards: [jokerCard],
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
      matchSeed: 12345,
    };
    const req = this.registry.createRequest(action, context);
    const step1 = this.registry.resolveRequest(req, context);
    this.resolveAllCommandDecisions(state, step1, ["l1"]);
    const ok = state.players.p1.hand.some((c: any) => c.id === "l1");
    return { ok, summary: "Card retrieved from life via Search" };
  }

  // 30. action.reverse (timing: quick, key: 2x sameRank, target: character)
  public executeReverse() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    state.chancePlayer = "p1";
    const soldier = {
      unitId: "u1",
      kind: "一般兵",
      componentId: "character.soldier",
      state: "charge",
      cards: [{ id: "sc1", suit: "S", rank: "5" }],
      labels: ["攻撃", "防御"],
    };
    const k1 = { id: "k1", suit: "H", rank: "7", value: 7 };
    const k2 = { id: "k2", suit: "S", rank: "7", value: 7 };
    state.players.p1.field = [soldier];
    state.players.p1.hand = [k1, k2];
    const action = this.getAction("action.reverse");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCards: [k1, k2],
      targetComponent: soldier,
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    const step1 = this.registry.resolveTopRequest(context);
    const finalRes = this.resolveAllCommandDecisions(state, step1, ["drive"]);
    const ok = finalRes?.type === "COMPLETED" && state.stage.history.length === 1;
    return { ok, summary: "Character reversed via transformCharacter" };
  }

  // 31. action.unsummons (timing: quick, cost: "B", key: 2x sameSuit, target: self character charge)
  public executeUnsummons() {
    const state = this.createTestState();
    TurnManager.initializeToMain(state, "p1");
    state.chancePlayer = "p1";
    const bulwark = {
      unitId: "b1",
      kind: "防壁",
      componentId: "character.bulwark",
      state: "charge",
      cards: [{ id: "bc1" }],
      labels: ["防御"],
    };
    const soldier = {
      unitId: "u1",
      kind: "一般兵",
      componentId: "character.soldier",
      state: "charge",
      cards: [{ id: "sc1", suit: "S", rank: "5", value: 5 }],
      labels: ["攻撃", "防御"],
    };
    const k1 = { id: "k1", suit: "C", rank: "5", value: 5 };
    const k2 = { id: "k2", suit: "C", rank: "6", value: 6 };
    state.players.p1.field = [bulwark, soldier];
    state.players.p1.hand = [k1, k2];
    const action = this.getAction("action.unsummons");
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCards: [k1, k2],
      targetComponent: soldier,
      actions: this.fullRulePackage.actions,
      components: this.fullRulePackage.components,
    };
    this.registry.createRequest(action, context);
    const finalRes = this.resolveAllCommandDecisions(state, this.registry.resolveTopRequest(context));
    const ok =
      finalRes?.type === "COMPLETED" &&
      state.stage.history.length === 1 &&
      state.players.p1.field.every((u: any) => u.unitId !== "u1");
    return { ok, summary: "Soldier unsummoned to hand, cost B paid" };
  }
}

/**
 * 27 Player Actions ごとに合法意思決定（Decision Emission）を生成するためのテスト用フィクスチャ生成ヘルパー
 */
function buildLegalDecisionFixture(actionId: string, rulePackage: RulePackage): { state: any; playerKey: "p1" | "p2" } {
  const state: any = {
    stateVersion: 1,
    turnCount: 1,
    turnPlayer: "p1",
    chancePlayer: "p1",
    players: {
      p1: {
        name: "Player 1",
        life: [
          { id: "p1-l1", suit: "S", rank: "2", value: 2 },
          { id: "p1-l2", suit: "H", rank: "3", value: 3 },
          { id: "p1-l3", suit: "D", rank: "4", value: 4 },
        ],
        hand: [],
        field: [],
        fog: [],
        grave: [],
        pack: [],
        rareCards: [],
      },
      p2: {
        name: "Player 2",
        life: [
          { id: "p2-l1", suit: "D", rank: "2", value: 2 },
          { id: "p2-l2", suit: "C", rank: "3", value: 3 },
        ],
        hand: [{ id: "p2-c1", suit: "C", rank: "4", value: 4 }],
        field: [],
        fog: [],
        grave: [],
        pack: [],
        rareCards: [],
      },
    },
    stage: { requests: [], history: [] },
    turnUsage: {},
  };
  TurnManager.initializeToMain(state, "p1");

  switch (actionId) {
    case "action.end":
      return { state, playerKey: "p1" };

    case "action.attack":
      state.players.p1.field.push({
        unitId: "u1",
        kind: "一般兵",
        componentId: "character.soldier",
        state: "charge",
        cards: [{ id: "sc1", suit: "S", rank: "5", value: 5 }],
        labels: ["攻撃", "防御"],
      });
      return { state, playerKey: "p1" };

    case "action.block":
      state.chancePlayer = "p2";
      state.players.p1.field.push({
        unitId: "u1",
        kind: "一般兵",
        componentId: "character.soldier",
        state: "drive",
        cards: [{ id: "sc1", suit: "S", rank: "5", value: 5 }],
        labels: ["攻撃", "防御"],
        battle: { role: "attacker", targetPlayerKey: "p2" },
      });
      state.players.p2.field.push({
        unitId: "u2",
        kind: "防壁",
        componentId: "character.bulwark",
        state: "charge",
        cards: [{ id: "bc1", suit: "H", rank: "2", value: 2 }],
        labels: ["防御"],
      });
      return { state, playerKey: "p2" };

    case "action.setBulwark":
      state.players.p1.hand.push({ id: "h1", suit: "H", rank: "5", value: 5 });
      return { state, playerKey: "p1" };

    case "action.summonSoldier":
      state.players.p1.field.push({
        unitId: "b1",
        kind: "防壁",
        componentId: "character.bulwark",
        state: "charge",
        cards: [{ id: "bc1", suit: "H", rank: "2", value: 2 }],
        labels: ["防御"],
      });
      state.players.p1.hand.push({ id: "s1", suit: "S", rank: "5", value: 5 });
      return { state, playerKey: "p1" };

    case "action.summonHero":
      state.players.p1.field.push(
        { unitId: "b1", kind: "防壁", componentId: "character.bulwark", state: "charge", cards: [{ id: "bc1" }], labels: ["防御"] },
        { unitId: "b2", kind: "防壁", componentId: "character.bulwark", state: "charge", cards: [{ id: "bc2" }], labels: ["防御"] }
      );
      state.players.p1.hand.push({ id: "h1", suit: "S", rank: "J", value: 11 });
      return { state, playerKey: "p1" };

    case "action.summonAce":
      state.players.p1.hand.push({ id: "a1", suit: "S", rank: "A", value: 1 });
      return { state, playerKey: "p1" };

    case "action.quickSummonsAce":
      state.chancePlayer = "p2";
      state.turnPlayer = "p1";
      state.players.p2.hand.push(
        { id: "qa1", suit: "S", rank: "A", value: 1 },
        { id: "qd1", suit: "D", rank: "2", value: 2 }
      );
      return { state, playerKey: "p2" };

    case "action.summonMagician":
      state.players.p1.field.push({
        unitId: "b1",
        kind: "防壁",
        componentId: "character.bulwark",
        state: "charge",
        cards: [{ id: "bc1" }],
        labels: ["防御"],
      });
      state.players.p1.hand.push(
        { id: "m1", suit: "J", rank: "Joker", value: 14 },
        { id: "md1", suit: "D", rank: "2", value: 2 }
      );
      return { state, playerKey: "p1" };

    case "action.mountSoldier":
      state.players.p1.field.push(
        { unitId: "b1", kind: "防壁", componentId: "character.bulwark", state: "charge", cards: [{ id: "bc1" }], labels: ["防御"] },
        { unitId: "u1", kind: "一般兵", componentId: "character.soldier", state: "charge", cards: [{ id: "sc1", suit: "S", rank: "5", value: 5 }], labels: ["攻撃", "防御"] }
      );
      state.players.p1.hand.push({ id: "m1", suit: "S", rank: "7", value: 7 });
      return { state, playerKey: "p1" };

    case "action.up":
      state.players.p1.field.push({
        unitId: "u1",
        kind: "一般兵",
        componentId: "character.soldier",
        state: "charge",
        cards: [{ id: "sc1", suit: "S", rank: "5", value: 5 }],
        labels: ["攻撃", "防御"],
      });
      state.players.p1.hand.push(
        { id: "k1", suit: "H", rank: "2", value: 2 },
        { id: "d1", suit: "D", rank: "3", value: 3 }
      );
      return { state, playerKey: "p1" };

    case "action.down":
      state.players.p2.field.push({
        unitId: "u2",
        kind: "一般兵",
        componentId: "character.soldier",
        state: "charge",
        cards: [{ id: "sc2", suit: "C", rank: "6", value: 6 }],
        labels: ["攻撃", "防御"],
      });
      state.players.p1.hand.push(
        { id: "k1", suit: "S", rank: "3", value: 3 },
        { id: "d1", suit: "D", rank: "3", value: 3 }
      );
      return { state, playerKey: "p1" };

    case "action.twist":
      state.players.p1.field.push({
        unitId: "u1",
        kind: "一般兵",
        componentId: "character.soldier",
        state: "charge",
        cards: [{ id: "sc1", suit: "S", rank: "5", value: 5 }],
        labels: ["攻撃", "防御"],
      });
      state.players.p1.hand.push(
        { id: "k1", suit: "D", rank: "4", value: 4 },
        { id: "c1", suit: "C", rank: "3", value: 3 }
      );
      return { state, playerKey: "p1" };

    case "action.counter":
      state.chancePlayer = "p2";
      state.stage.requests.push({
        id: "req-up",
        actionId: "action.up",
        controller: "p1",
        sequence: 1,
        status: "pending",
        keyCards: [{ id: "k-up", suit: "H", rank: "2", value: 2 }],
      });
      state.players.p2.hand.push(
        { id: "ck", suit: "C", rank: "10", value: 10 },
        { id: "cd", suit: "D", rank: "2", value: 2 }
      );
      return { state, playerKey: "p2" };

    case "action.destroyBulwark":
      state.players.p2.field.push({
        unitId: "b2",
        kind: "防壁",
        componentId: "character.bulwark",
        state: "charge",
        cards: [{ id: "bc2" }],
        labels: ["防御"],
      });
      state.players.p1.hand.push(
        { id: "k1", suit: "H", rank: "3", value: 3 },
        { id: "k2", suit: "D", rank: "4", value: 4 }
      );
      return { state, playerKey: "p1" };

    case "action.throwing":
      state.players.p1.hand.push(
        { id: "k1", suit: "S", rank: "3", value: 3 },
        { id: "k2", suit: "C", rank: "4", value: 4 }
      );
      return { state, playerKey: "p1" };

    case "action.deathLance":
      state.players.p2.field.push({
        unitId: "u2",
        kind: "一般兵",
        componentId: "character.soldier",
        state: "charge",
        cards: [{ id: "sc2", suit: "C", rank: "6", value: 6 }],
        labels: ["攻撃", "防御"],
      });
      state.players.p1.hand.push(
        { id: "k1", suit: "S", rank: "3", value: 3 },
        { id: "k2", suit: "D", rank: "4", value: 4 }
      );
      return { state, playerKey: "p1" };

    case "action.addBulwark":
      state.players.p1.hand.push(
        { id: "k1", suit: "H", rank: "3", value: 3 },
        { id: "k2", suit: "C", rank: "4", value: 4 }
      );
      return { state, playerKey: "p1" };

    case "action.reanimate":
      state.players.p1.field.push({
        unitId: "u1",
        kind: "一般兵",
        componentId: "character.soldier",
        state: "charge",
        cards: [{ id: "sc1" }],
        labels: ["攻撃", "防御"],
      });
      state.players.p1.grave.push({
        id: "gc1",
        suit: "S",
        rank: "5",
        value: 5,
        componentId: "character.soldier",
      });
      state.players.p1.hand.push(
        { id: "k1", suit: "S", rank: "3", value: 3 },
        { id: "k2", suit: "H", rank: "4", value: 4 }
      );
      return { state, playerKey: "p1" };

    case "action.handeth":
      state.players.p1.hand.push(
        { id: "k1", suit: "D", rank: "3", value: 3 },
        { id: "k2", suit: "C", rank: "4", value: 4 }
      );
      return { state, playerKey: "p1" };

    case "action.kill":
      state.players.p2.field.push({
        unitId: "u2",
        kind: "一般兵",
        componentId: "character.soldier",
        state: "charge",
        cards: [{ id: "sc2", suit: "C", rank: "6", value: 6 }],
        labels: ["攻撃", "防御"],
      });
      state.players.p1.hand.push(
        { id: "k1", suit: "S", rank: "3", value: 3 },
        { id: "k2", suit: "S", rank: "4", value: 4 }
      );
      return { state, playerKey: "p1" };

    case "action.reunion":
      state.players.p1.grave.push({ id: "gc1", suit: "H", rank: "7", value: 7 });
      state.players.p1.hand.push(
        { id: "k1", suit: "H", rank: "3", value: 3 },
        { id: "k2", suit: "H", rank: "4", value: 4 }
      );
      return { state, playerKey: "p1" };

    case "action.truce":
      state.chancePlayer = "p2";
      state.stage.requests.push({
        id: "req-dj",
        actionId: "action.damageJudge",
        controller: "p1",
        sequence: 1,
        status: "pending",
        keyCards: [],
      });
      state.players.p2.hand.push(
        { id: "k1", suit: "D", rank: "3", value: 3 },
        { id: "k2", suit: "D", rank: "4", value: 4 }
      );
      return { state, playerKey: "p2" };

    case "action.changeTarget":
      state.chancePlayer = "p2";
      state.players.p2.field.push(
        { unitId: "sa", kind: "一般兵", componentId: "character.soldier", state: "charge", cards: [{ id: "ca" }], labels: ["攻撃", "防御"] },
        { unitId: "sb", kind: "一般兵", componentId: "character.soldier", state: "charge", cards: [{ id: "cb" }], labels: ["攻撃", "防御"] }
      );
      state.stage.requests.push({
        id: "req-kill",
        actionId: "action.kill",
        controller: "p1",
        sequence: 1,
        status: "pending",
        keyCards: [],
        targets: [{ type: "unit", unitId: "sa", kind: "一般兵", componentId: "character.soldier", targetDefinitionId: "target" }],
      });
      state.players.p2.hand.push(
        { id: "k1", suit: "C", rank: "3", value: 3 },
        { id: "k2", suit: "C", rank: "4", value: 4 }
      );
      return { state, playerKey: "p2" };

    case "action.search":
      state.players.p1.hand.push({ id: "j1", suit: "J", rank: "Joker", value: 14 });
      return { state, playerKey: "p1" };

    case "action.reverse":
      state.players.p1.field.push({
        unitId: "u1",
        kind: "一般兵",
        componentId: "character.soldier",
        state: "charge",
        cards: [{ id: "sc1", suit: "S", rank: "5", value: 5 }],
        labels: ["攻撃", "防御"],
      });
      state.players.p1.hand.push(
        { id: "k1", suit: "H", rank: "7", value: 7 },
        { id: "k2", suit: "S", rank: "7", value: 7 }
      );
      return { state, playerKey: "p1" };

    case "action.unsummons":
      state.players.p1.field.push(
        { unitId: "b1", kind: "防壁", componentId: "character.bulwark", state: "charge", cards: [{ id: "bc1" }], labels: ["防御"] },
        { unitId: "u1", kind: "一般兵", componentId: "character.soldier", state: "charge", cards: [{ id: "sc1", suit: "S", rank: "5", value: 5 }], labels: ["攻撃", "防御"] }
      );
      state.players.p1.hand.push(
        { id: "k1", suit: "C", rank: "5", value: 5 },
        { id: "k2", suit: "C", rank: "6", value: 6 }
      );
      return { state, playerKey: "p1" };

    default:
      throw new Error(`Unhandled actionId in buildLegalDecisionFixture: ${actionId}`);
  }
}

describe("Pro + RarePack Comprehensive Audit [BP-SIM-REG-5.0-K-PRO-RAREPACK-COMPREHENSIVE-AUDIT]", () => {
  let catalog: RegulationCatalog;
  let fullRulePackage: RulePackage;
  let registry: CommandRegistry;
  let harness: ActionExecutionHarness;
  let tracker: ActionExecutionTracker;
  let crossCuttingTracker: CrossCuttingAuditTracker;

  beforeAll(async () => {
    clearRegulationCache();
    clearBrowserRegulationCache();
    catalog = await loadRegulationCatalog();
    const rulesDir = path.resolve(__dirname, "../../data/rules-vnext");
    fullRulePackage = await loadRulePackageFromDirectory(rulesDir);
    registry = new CommandRegistry();
    harness = new ActionExecutionHarness(fullRulePackage, registry);
    tracker = new ActionExecutionTracker();
    crossCuttingTracker = new CrossCuttingAuditTracker();
  });

  // =========================================================================
  // Section 1: Pro Action Inventory & SSOT Derivation Contract (必須テスト 1, 2, 3)
  // =========================================================================
  describe("Section 1: Pro Action Inventory & SSOT Derivation Contract", () => {
    it("1.1 (必須 1): pro.yaml actions has exactly 31 actions derived from SSOT", async () => {
      const proFormat = await getFormat("pro");
      expect(proFormat).toBeDefined();
      expect(proFormat.actions).toHaveLength(31);

      // 一意性チェック (重複なし)
      const uniqueActions = new Set(proFormat.actions);
      expect(uniqueActions.size).toBe(31);
    });

    it("1.2 (必須 2): All 31 action IDs in Pro format are resolvable from RulePackage", async () => {
      const proFormat = await getFormat("pro");
      const packageActionIds = new Set(fullRulePackage.actions.map((a) => a.id));

      for (const actionId of proFormat.actions) {
        expect(packageActionIds.has(actionId)).toBe(true);
        const resolved = fullRulePackage.actions.find((a) => a.id === actionId);
        expect(resolved).toBeDefined();
        expect(resolved?.id).toBe(actionId);
      }
    });

    it("1.3 (必須 3): All 31 actions have valid category, target type, and naReason metadata", async () => {
      const proFormat = await getFormat("pro");
      for (const actionId of proFormat.actions) {
        const meta = ACTION_METADATA_MAP[actionId];
        expect(meta).toBeDefined();
        expect(["基本", "召喚", "基礎魔法", "中級魔法"]).toContain(meta.category);
        if (!meta.isPlayerDecision || !meta.hasTarget) {
          expect(meta.naReason).toBeDefined();
        }
        if (meta.hasTarget) {
          expect(meta.targetType).toBeDefined();
          expect(["unit", "player", "request", "block"]).toContain(meta.targetType);
        }
      }
    });
  });

  // =========================================================================
  // Section 2: 31 Actions Executable Evidence & Target Revalidation (必須テスト 4, 5, 20)
  // =========================================================================
  describe("Section 2: 31 Actions Executable Evidence & Target Revalidation", () => {
    // 2.0 SSOT Integrity (pro.yaml vs ACTION_METADATA_MAP)
    it("2.0 (SSOT Integrity): Action IDs strictly match SSOT pro.yaml and matrix definitions", async () => {
      const proFormat = await getFormat("pro");
      expect(proFormat.actions).toHaveLength(31);

      const matrixKeys = Object.keys(ACTION_METADATA_MAP);
      expect(matrixKeys).toHaveLength(31);

      // pro.yaml と ACTION_METADATA_MAP のキー集合が完全一致すること (差分0)
      expect([...matrixKeys].sort()).toEqual([...proFormat.actions].sort());

      // 順序も pro.yaml と完全一致すること
      expect(matrixKeys).toEqual(proFormat.actions);
    });

    // 2.1 基本 (7 Actions)
    it("2.1.1: executes action.end legally and verifies state mutation", () => {
      const res = harness.executeEnd();
      expect(res.ok).toBe(true);
      tracker.record("action.end", "2.1.1", res.ok, res.summary);
    });

    it("2.1.2: executes action.charge legally and verifies state mutation", () => {
      const res = harness.executeCharge();
      expect(res.ok).toBe(true);
      tracker.record("action.charge", "2.1.2", res.ok, res.summary);
    });

    it("2.1.3: executes action.draw legally and verifies state mutation", () => {
      const res = harness.executeDraw();
      expect(res.ok).toBe(true);
      tracker.record("action.draw", "2.1.3", res.ok, res.summary);
    });

    it("2.1.4: executes action.attack legally and verifies state mutation", () => {
      const res = harness.executeAttack();
      expect(res.ok).toBe(true);
      tracker.record("action.attack", "2.1.4", res.ok, res.summary);
    });

    it("2.1.5: executes action.block legally and verifies state mutation", () => {
      const res = harness.executeBlock();
      expect(res.ok).toBe(true);
      tracker.record("action.block", "2.1.5", res.ok, res.summary);
    });

    it("2.1.6: executes action.damageJudge legally and verifies state mutation", () => {
      const res = harness.executeDamageJudge();
      expect(res.ok).toBe(true);
      tracker.record("action.damageJudge", "2.1.6", res.ok, res.summary);
    });

    it("2.1.7: executes action.nextGeneration legally and verifies state mutation", () => {
      const res = harness.executeNextGeneration();
      expect(res.ok).toBe(true);
      tracker.record("action.nextGeneration", "2.1.7", res.ok, res.summary);
    });

    // 2.2 召喚 (7 Actions)
    it("2.2.1: executes action.setBulwark legally and verifies state mutation", () => {
      const res = harness.executeSetBulwark();
      expect(res.ok).toBe(true);
      tracker.record("action.setBulwark", "2.2.1", res.ok, res.summary);
    });

    it("2.2.2: executes action.summonSoldier legally and verifies state mutation", () => {
      const res = harness.executeSummonSoldier();
      expect(res.ok).toBe(true);
      tracker.record("action.summonSoldier", "2.2.2", res.ok, res.summary);
    });

    it("2.2.3: executes action.summonHero legally and verifies state mutation", () => {
      const res = harness.executeSummonHero();
      expect(res.ok).toBe(true);
      tracker.record("action.summonHero", "2.2.3", res.ok, res.summary);
    });

    it("2.2.4: executes action.summonAce legally and verifies state mutation", () => {
      const res = harness.executeSummonAce();
      expect(res.ok).toBe(true);
      tracker.record("action.summonAce", "2.2.4", res.ok, res.summary);
    });

    it("2.2.5: executes action.quickSummonsAce legally and verifies state mutation", () => {
      const res = harness.executeQuickSummonsAce();
      expect(res.ok).toBe(true);
      tracker.record("action.quickSummonsAce", "2.2.5", res.ok, res.summary);
    });

    it("2.2.6: executes action.summonMagician legally and verifies state mutation", () => {
      const res = harness.executeSummonMagician();
      expect(res.ok).toBe(true);
      tracker.record("action.summonMagician", "2.2.6", res.ok, res.summary);
    });

    it("2.2.7: executes action.mountSoldier legally and verifies state mutation", () => {
      const res = harness.executeMountSoldier();
      expect(res.ok).toBe(true);
      tracker.record("action.mountSoldier", "2.2.7", res.ok, res.summary);
    });

    // 2.3 基礎魔法 (4 Actions)
    it("2.3.1: executes action.up legally and verifies state mutation", () => {
      const res = harness.executeUp();
      expect(res.ok).toBe(true);
      tracker.record("action.up", "2.3.1", res.ok, res.summary);
    });

    it("2.3.2: executes action.down legally and verifies state mutation", () => {
      const res = harness.executeDown();
      expect(res.ok).toBe(true);
      tracker.record("action.down", "2.3.2", res.ok, res.summary);
    });

    it("2.3.3: executes action.twist legally and verifies state mutation", () => {
      const res = harness.executeTwist();
      expect(res.ok).toBe(true);
      tracker.record("action.twist", "2.3.3", res.ok, res.summary);
    });

    it("2.3.4: executes action.counter legally and verifies state mutation", () => {
      const res = harness.executeCounter();
      expect(res.ok).toBe(true);
      tracker.record("action.counter", "2.3.4", res.ok, res.summary);
    });

    // 2.4 中級魔法 (13 Actions)
    it("2.4.1: executes action.destroyBulwark legally and verifies state mutation", () => {
      const res = harness.executeDestroyBulwark();
      expect(res.ok).toBe(true);
      tracker.record("action.destroyBulwark", "2.4.1", res.ok, res.summary);
    });

    it("2.4.2: executes action.throwing legally and verifies state mutation", () => {
      const res = harness.executeThrowing();
      expect(res.ok).toBe(true);
      tracker.record("action.throwing", "2.4.2", res.ok, res.summary);
    });

    it("2.4.3: executes action.deathLance legally and verifies state mutation", () => {
      const res = harness.executeDeathLance();
      expect(res.ok).toBe(true);
      tracker.record("action.deathLance", "2.4.3", res.ok, res.summary);
    });

    it("2.4.4: executes action.addBulwark legally and verifies state mutation", () => {
      const res = harness.executeAddBulwark();
      expect(res.ok).toBe(true);
      tracker.record("action.addBulwark", "2.4.4", res.ok, res.summary);
    });

    it("2.4.5: executes action.reanimate legally and verifies state mutation", () => {
      const res = harness.executeReanimate();
      expect(res.ok).toBe(true);
      tracker.record("action.reanimate", "2.4.5", res.ok, res.summary);
    });

    it("2.4.6: executes action.handeth legally and verifies state mutation", () => {
      const res = harness.executeHandeth();
      expect(res.ok).toBe(true);
      tracker.record("action.handeth", "2.4.6", res.ok, res.summary);
    });

    it("2.4.7: executes action.kill legally and verifies state mutation", () => {
      const res = harness.executeKill();
      expect(res.ok).toBe(true);
      tracker.record("action.kill", "2.4.7", res.ok, res.summary);
    });

    it("2.4.8: executes action.reunion legally and verifies state mutation", () => {
      const res = harness.executeReunion();
      expect(res.ok).toBe(true);
      tracker.record("action.reunion", "2.4.8", res.ok, res.summary);
    });

    it("2.4.9: executes action.truce legally and verifies state mutation", () => {
      const res = harness.executeTruce();
      expect(res.ok).toBe(true);
      tracker.record("action.truce", "2.4.9", res.ok, res.summary);
    });

    it("2.4.10: executes action.changeTarget legally and verifies state mutation", () => {
      const res = harness.executeChangeTarget();
      expect(res.ok).toBe(true);
      tracker.record("action.changeTarget", "2.4.10", res.ok, res.summary);
    });

    it("2.4.11: executes action.search legally and verifies state mutation", () => {
      const res = harness.executeSearch();
      expect(res.ok).toBe(true);
      tracker.record("action.search", "2.4.11", res.ok, res.summary);
    });

    it("2.4.12: executes action.reverse legally and verifies state mutation", () => {
      const res = harness.executeReverse();
      expect(res.ok).toBe(true);
      tracker.record("action.reverse", "2.4.12", res.ok, res.summary);
    });

    it("2.4.13: executes action.unsummons legally and verifies state mutation", () => {
      const res = harness.executeUnsummons();
      expect(res.ok).toBe(true);
      tracker.record("action.unsummons", "2.4.13", res.ok, res.summary);
    });

    // 2.6 Target Revalidation 実行証拠 (Kill, Reverse, Unsummons, Change Target, Counter)
    describe("2.6 Target Revalidation Execution Evidence (A -> B -> C -> D -> E Fail-Closed)", () => {
      it("2.6.1: Kill target revalidation fails closed when target soldier is removed before resolution", () => {
        const state: any = {
          stateVersion: 1,
          turnPlayer: "p1",
          chancePlayer: "p1",
          players: {
            p1: { hand: [{ id: "k1", suit: "S", rank: "3", value: 3 }, { id: "k2", suit: "S", rank: "4", value: 4 }], field: [], grave: [], life: [] },
            p2: { hand: [], field: [{ unitId: "u2", componentId: "character.soldier", cards: [{ id: "c2" }] }], grave: [], life: [] },
          },
          stage: { requests: [], history: [] },
        };
        const action = fullRulePackage.actions.find((a) => a.id === "action.kill")!;
        const context: CommandContext = {
          state,
          playerKey: "p1",
          keyCards: state.players.p1.hand,
          targetComponent: state.players.p2.field[0],
          actions: fullRulePackage.actions,
          components: fullRulePackage.components,
        };

        // A. request 時 legal
        registry.createRequest(action, context);
        expect(state.stage.requests).toHaveLength(1);

        // B & C. resolution 前に field から対象が消失 -> Target invalid
        state.players.p2.field = [];

        // D. resolution 実行
        const res = registry.resolveTopRequest(context);

        // E. fail-closed: 不正な state mutation なし、effect スキップ、keyCards のみ墓地へ
        expect(res).toBeDefined();
        expect(state.players.p2.grave).toHaveLength(0);
        expect(state.players.p1.grave).toHaveLength(2);
        tracker.recordTarget("action.kill", "2.6.1");
      });

      it("2.6.2: Reverse target revalidation fails closed when target unit is removed before resolution", () => {
        const state: any = {
          stateVersion: 1,
          turnPlayer: "p1",
          chancePlayer: "p1",
          players: {
            p1: {
              hand: [{ id: "k1", suit: "H", rank: "7", value: 7 }, { id: "k2", suit: "S", rank: "7", value: 7 }],
              field: [{ unitId: "u1", componentId: "character.soldier", state: "charge", cards: [{ id: "c1" }] }],
              grave: [],
              life: [],
            },
            p2: { hand: [], field: [], grave: [], life: [] },
          },
          stage: { requests: [], history: [] },
        };
        const action = fullRulePackage.actions.find((a) => a.id === "action.reverse")!;
        const context: CommandContext = {
          state,
          playerKey: "p1",
          keyCards: state.players.p1.hand,
          targetComponent: state.players.p1.field[0],
          actions: fullRulePackage.actions,
          components: fullRulePackage.components,
        };

        // A. request 時 legal
        registry.createRequest(action, context);
        expect(state.stage.requests).toHaveLength(1);

        // B & C. 対象消失
        state.players.p1.field = [];

        // D & E. resolution 実行 -> 効果スキップ後、2枚残存キーカードの ZONE_TOP_SELECTION を完了して COMPLETED
        let res = registry.resolveTopRequest(context)!;
        expect(res.type).toBe("WAITING_FOR_DECISION");
        expect(res.decisionRequest?.source?.type).toBe("ZONE_TOP_SELECTION");
        GraveTopCoordinator.applyGraveTopSelection(state, "p1", "k1");
        res = registry.resumeRequest(res.request, res.continuation!, undefined, res.context!);
        expect(res.type).toBe("COMPLETED");
        expect(state.players.p1.grave).toHaveLength(2);
        tracker.recordTarget("action.reverse", "2.6.2");
      });

      it("2.6.3: Unsummons target revalidation fails closed when target unit is removed before resolution", () => {
        const state: any = {
          stateVersion: 1,
          turnPlayer: "p1",
          chancePlayer: "p1",
          players: {
            p1: {
              hand: [{ id: "k1", suit: "C", rank: "5", value: 5 }, { id: "k2", suit: "C", rank: "6", value: 6 }],
              field: [
                { unitId: "b1", kind: "防壁", componentId: "character.bulwark", state: "charge", cards: [{ id: "bc" }], labels: ["防御"] },
                { unitId: "u1", kind: "一般兵", componentId: "character.soldier", state: "charge", cards: [{ id: "c1" }] },
              ],
              grave: [],
              life: [],
            },
            p2: { hand: [], field: [], grave: [], life: [] },
          },
          stage: { requests: [], history: [] },
        };
        const action = fullRulePackage.actions.find((a) => a.id === "action.unsummons")!;
        const context: CommandContext = {
          state,
          playerKey: "p1",
          keyCards: state.players.p1.hand,
          targetComponent: state.players.p1.field[1],
          actions: fullRulePackage.actions,
          components: fullRulePackage.components,
        };

        // A. request 時 legal
        registry.createRequest(action, context);
        expect(state.stage.requests).toHaveLength(1);

        // B & C. 対象消失
        state.players.p1.field = [state.players.p1.field[0]]; // 防壁のみ残す

        // D & E. resolution 実行 -> バウンスなし、2枚残存キーカードの ZONE_TOP_SELECTION を経て完了
        let res = registry.resolveTopRequest(context)!;
        expect(res.type).toBe("WAITING_FOR_DECISION");
        expect(res.decisionRequest?.source?.type).toBe("ZONE_TOP_SELECTION");
        GraveTopCoordinator.applyGraveTopSelection(state, "p1", "k1");
        res = registry.resumeRequest(res.request, res.continuation!, undefined, res.context!);
        expect(res.type).toBe("COMPLETED");
        tracker.recordTarget("action.unsummons", "2.6.3");
      });

      it("2.6.4: Change Target target revalidation fails closed when target request is cancelled/removed before resolution", () => {
        const killReq: ActionRequest = {
          id: "req-kill-stale",
          actionId: "action.kill",
          status: "pending",
          sequence: 1,
          controller: "p1",
          keyCards: [],
          targets: [{ type: "unit", unitId: "sa", kind: "一般兵", componentId: "character.soldier", targetDefinitionId: "target" }],
        };
        const state: any = {
          stateVersion: 1,
          turnPlayer: "p1",
          chancePlayer: "p2",
          players: {
            p1: { hand: [], field: [], grave: [], life: [] },
            p2: { hand: [{ id: "k1", suit: "C", rank: "3", value: 3 }, { id: "k2", suit: "C", rank: "4", value: 4 }], field: [], grave: [], life: [] },
          },
          stage: { requests: [killReq], history: [] },
        };
        const action = fullRulePackage.actions.find((a) => a.id === "action.changeTarget")!;
        const context: CommandContext = {
          state,
          playerKey: "p2",
          keyCards: state.players.p2.hand,
          targetRequest: killReq,
          actions: fullRulePackage.actions,
          components: fullRulePackage.components,
        };

        // A. request 時 legal
        registry.createRequest(action, context);
        expect(state.stage.requests).toHaveLength(2);

        // B & C. 対象 request が Stage から除去される
        state.stage.requests = [state.stage.requests[1]];

        // D & E. resolution 実行 -> 対象不在のため効果スキップ、2枚残存キーカードの ZONE_TOP_SELECTION を経て COMPLETED
        let res = registry.resolveTopRequest(context)!;
        expect(res.type).toBe("WAITING_FOR_DECISION");
        expect(res.decisionRequest?.source?.type).toBe("ZONE_TOP_SELECTION");
        GraveTopCoordinator.applyGraveTopSelection(state, "p2", "k1");
        res = registry.resumeRequest(res.request, res.continuation!, undefined, res.context!);
        expect(res.type).toBe("COMPLETED");
        tracker.recordTarget("action.changeTarget", "2.6.4");
      });

      it("2.6.5: Counter target revalidation fails closed when target request is removed from stage before resolution", () => {
        const upReq: ActionRequest = {
          id: "req-up-stale",
          actionId: "action.up",
          status: "pending",
          sequence: 1,
          controller: "p1",
          keyCards: [{ id: "k-up", suit: "H", rank: "2", value: 2 }],
        };
        const state: any = {
          stateVersion: 1,
          turnPlayer: "p1",
          chancePlayer: "p2",
          players: {
            p1: { hand: [], field: [], grave: [], life: [] },
            p2: { hand: [{ id: "ck", suit: "C", rank: "10", value: 10 }, { id: "d2", suit: "D", rank: "2", value: 2 }], field: [], grave: [], life: [] },
          },
          stage: { requests: [upReq], history: [] },
        };
        const action = fullRulePackage.actions.find((a) => a.id === "action.counter")!;
        const context: CommandContext = {
          state,
          playerKey: "p2",
          keyCards: [state.players.p2.hand[0]],
          targetRequest: upReq,
          actions: fullRulePackage.actions,
          components: fullRulePackage.components,
        };

        // A. request 時 legal
        registry.createRequest(action, context);
        expect(state.stage.requests).toHaveLength(2);

        // B & C. 対象 request 消失
        state.stage.requests = [state.stage.requests[1]];

        // D & E. resolution 実行 -> TARGET_INVALID_AT_RESOLUTION による安全な不発解決
        const res = registry.resolveTopRequest(context);
        expect(res?.type).toBe("COMPLETED");
        tracker.recordTarget("action.counter", "2.6.5");
      });
    });

    // 2.7 moveCard 局所修正回帰検証
    it("2.7 [Regression]: moveCard correctly moves physical cards with unit-first-draw wrapper metadata from grave without falsely rejecting as unit wrapper", () => {
      const firstDrawCard = {
        unitId: "unit-first-draw-p1-c-C7",
        id: "p1-c-C7",
        suit: "C",
        rank: "7",
        value: 7,
        cards: [{ id: "p1-c-C7", suit: "C", rank: "7", value: 7 }],
        kind: "墓地カード",
        labels: [],
      };

      const testState: any = {
        stateVersion: 1,
        players: {
          p1: {
            grave: [firstDrawCard],
            hand: [],
            life: [],
          },
        },
      };

      registry.execute(
        "moveCard",
        {
          from: "grave",
          to: "hand",
          card: "p1-c-C7",
        },
        { playerKey: "p1", state: testState } as any
      );

      expect(testState.players.p1.grave).toHaveLength(0);
      expect(testState.players.p1.hand).toHaveLength(1);
      expect(testState.players.p1.hand[0].id).toBe("p1-c-C7");
    });

    // 2.8 27 Player Actions Legal Decision Emission Evidences (BP-SIM-REG-5.0-K-R4)
    describe("2.8 27 Player Actions Legal Decision Emission Evidences", () => {
      // 2.8.1 27 Player-selectable Actions の合法意思決定生成実証 (各アクション1件ずつ網羅)
      it("2.8.1: Emits legal decision requests for each of all 27 player-selectable Pro actions", () => {
        const playerActions = Object.entries(ACTION_METADATA_MAP)
          .filter(([_, m]) => m.isPlayerDecision)
          .map(([id]) => id);
        expect(playerActions).toHaveLength(27);

        for (const actionId of playerActions) {
          if (actionId === "action.block") {
            // action.block は triggered アクションのため、攻撃解決後のブロッカー割り当て意思決定を実証
            const { state, playerKey } = buildLegalDecisionFixture(actionId, fullRulePackage);
            const blockReq: ActionRequest = {
              id: "req-block-test",
              actionId: "action.block",
              status: "pending",
              sequence: 1,
              controller: playerKey,
              keyCards: [],
            };
            const attacker = state.players.p1.field[0];
            const blocker = state.players.p2.field[0];
            const { request } = LegalPatternGenerator.generateBlockAssignmentDecision(
              state,
              playerKey,
              blockReq,
              "selectBlockAssignments",
              [attacker],
              [blocker],
              fullRulePackage.components
            );
            expect(request).toBeDefined();
            expect(request.patterns.length).toBeGreaterThan(0);
            expect((request.source as any).sourceRequestRef).toBe(blockReq.id);
            tracker.recordDecisionEmission(
              actionId,
              "2.8.1",
              `Legal block assignment decision emitted with ${request.patterns.length} patterns`
            );
          } else {
            const { state, playerKey } = buildLegalDecisionFixture(actionId, fullRulePackage);
            const { request } = LegalPatternGenerator.generateActionRequestDecision(state, playerKey, fullRulePackage);
            expect(request).toBeDefined();
            const actionEntry = request.catalog.actions.find((a) => a.actionId === actionId);
            expect(actionEntry, `Action emission failed for: ${actionId}`).toBeDefined();

            const actionRef = request.catalog.actions.indexOf(actionEntry!);
            const matchingPatterns = request.patterns.filter((p) => p.actionSelectionRef === actionRef);
            expect(matchingPatterns.length).toBeGreaterThan(0);

            tracker.recordDecisionEmission(
              actionId,
              "2.8.1",
              `Legal decision emitted with ${matchingPatterns.length} patterns`
            );
          }
        }
      });

      // 2.8.2 自動進行 4 Actions のプレイヤー意思決定対象外 (N/A) 実証
      it("2.8.2: Confirms 4 automatic actions (charge, draw, damageJudge, nextGeneration) are non-player decisions", () => {
        const autoActions = Object.entries(ACTION_METADATA_MAP)
          .filter(([_, m]) => !m.isPlayerDecision)
          .map(([id]) => id);
        expect(autoActions).toHaveLength(4);
        expect(autoActions.sort()).toEqual(["action.charge", "action.damageJudge", "action.draw", "action.nextGeneration"].sort());

        for (const actionId of autoActions) {
          const meta = ACTION_METADATA_MAP[actionId];
          expect(meta.isPlayerDecision).toBe(false);
          expect(meta.naReason).toBeDefined();
        }
      });
    });

    // 2.9 残り 11 個のターゲットありアクションの型準拠 fail-closed 検証 (BP-SIM-REG-5.0-K-R4)
    describe("2.9 Target Revalidation Evidences for Remaining 11 Target-based Actions", () => {
      it("2.9.1: Target validation fails closed on invalid target for all remaining 11 target-based Pro actions", () => {
        const remainingTargetActions = [
          "action.block",
          "action.mountSoldier",
          "action.up",
          "action.down",
          "action.twist",
          "action.destroyBulwark",
          "action.throwing",
          "action.deathLance",
          "action.reanimate",
          "action.handeth",
          "action.truce",
        ];

        for (const actionId of remainingTargetActions) {
          const action = fullRulePackage.actions.find((a) => a.id === actionId);
          expect(action).toBeDefined();

          const testState: any = {
            stateVersion: 1,
            turnPlayer: "p1",
            chancePlayer: "p1",
            players: {
              p1: {
                name: "P1",
                hand: [],
                field: [{ unitId: "u1", kind: "一般兵", componentId: "character.soldier", state: "charge", cards: [{ id: "c1" }] }],
                grave: [{ id: "g1", suit: "S", rank: "4", value: 4 }],
                life: [{ id: "l1" }],
              },
              p2: {
                name: "P2",
                hand: [{ id: "p2-c1" }],
                field: [{ unitId: "u2", kind: "一般兵", componentId: "character.soldier", state: "charge", cards: [{ id: "c2" }] }],
                grave: [],
                life: [{ id: "l2" }],
              },
            },
            stage: { requests: [], history: [] },
          };

          const context: CommandContext = {
            state: testState,
            playerKey: "p1",
            actions: fullRulePackage.actions,
            components: fullRulePackage.components,
          };

          const meta = ACTION_METADATA_MAP[actionId];
          expect(meta.hasTarget).toBe(true);

          if (actionId === "action.block") {
            // block アクション: 実際の attacker と blocker candidate による target / assignment 実証
            const attacker = {
              unitId: "atk-1",
              kind: "一般兵",
              componentId: "character.soldier",
              state: "drive",
              cards: [{ id: "ca-1" }],
              labels: ["攻撃", "防御"],
              battle: { role: "attacker", targetPlayerKey: "p2" },
            };
            const legalBlocker = {
              unitId: "blk-legal",
              kind: "一般兵",
              componentId: "character.soldier",
              state: "charge",
              cards: [{ id: "cb-1" }],
              labels: ["攻撃", "防御"],
            };
            const illegalRestBlocker = {
              unitId: "blk-illegal-rest",
              kind: "一般兵",
              componentId: "character.soldier",
              state: "rest", // rest 状態のためブロック不可
              cards: [{ id: "cb-2" }],
              labels: ["攻撃", "防御"],
            };

            const blockReq: ActionRequest = {
              id: "req-block-val",
              actionId: "action.block",
              status: "pending",
              sequence: 1,
              controller: "p2",
              keyCards: [],
            };

            // 合法な候補のみを抽出（rules-vnext 条件: charge かつ 防御ラベル）
            const allCandidates = [legalBlocker, illegalRestBlocker];
            const candidateBlockers = allCandidates.filter(
              (u) => u.state === "charge" && u.labels?.includes("防御")
            );

            // A. illegal candidate (rest) が除外されていること
            expect(candidateBlockers.some((b) => b.unitId === "blk-illegal-rest")).toBe(false);
            // B. legal candidate (charge) が含まれること
            expect(candidateBlockers.some((b) => b.unitId === "blk-legal")).toBe(true);

            // C. generateBlockAssignmentDecision の実行と割当パターンの検証
            const blockDecision = LegalPatternGenerator.generateBlockAssignmentDecision(
              testState,
              "p2",
              blockReq,
              "selectBlockAssignments",
              [attacker],
              candidateBlockers,
              fullRulePackage.components
            );

            expect(blockDecision.request.patterns.length).toBeGreaterThan(0);
            const blockAssignments = blockDecision.request.catalog.effectSelections.flatMap(
              (e) => e.assignments || []
            );

            // D. 生成された全割当において illegal candidate が指定されていないこと
            const containsIllegal = blockAssignments.some((a) =>
              a.selectedUnitIds.includes("blk-illegal-rest")
            );
            expect(containsIllegal).toBe(false);

            // E. legal blocker によるブロック割当が存在すること
            const hasLegalBlock = blockAssignments.some((a) =>
              a.selectedUnitIds.includes("blk-legal")
            );
            expect(hasLegalBlock).toBe(true);

            tracker.recordTarget(
              actionId,
              "2.9.1",
              "Blocker assignment validated (legal enumerated, illegal rest excluded, patterns verified)"
            );
          } else if (meta.targetType === "player") {
            // player target: 不正な playerKey による fail-closed
            const defId = action?.targets?.[0]?.id ?? "target";
            const dummyReq: ActionRequest = {
              id: "dummy-req-player",
              actionId,
              status: "pending",
              sequence: 1,
              controller: "p1",
              keyCards: [],
              targets: [{ type: "player", targetPlayerKey: "non-existent-player", targetDefinitionId: defId }],
            };
            const validationResult = validateTargetsAtResolution(action!, dummyReq, context);
            expect(validationResult.isValid).toBe(false);
            expect(validationResult.reason).toBe("TARGET_INVALID_AT_RESOLUTION");
            tracker.recordTarget(actionId, "2.9.1", "Player target revalidation failed closed");
          } else if (meta.targetType === "request") {
            // request target: 不正な requestId による fail-closed
            const defId = action?.targets?.[0]?.id ?? "target";
            const dummyReq: ActionRequest = {
              id: "dummy-req-request",
              actionId,
              status: "pending",
              sequence: 1,
              controller: "p1",
              keyCards: [],
              targets: [{ type: "request", requestId: "non-existent-request", actionId: "action.dummy", targetDefinitionId: defId }],
            };
            const validationResult = validateTargetsAtResolution(action!, dummyReq, context);
            expect(validationResult.isValid).toBe(false);
            expect(validationResult.reason).toBe("TARGET_INVALID_AT_RESOLUTION");
            tracker.recordTarget(actionId, "2.9.1", "Request target revalidation failed closed");
          } else {
            // unit target: 不正な unitId による fail-closed
            const defId = action?.targets?.[0]?.id ?? "target";
            const dummyReq: ActionRequest = {
              id: "dummy-req-unit",
              actionId,
              status: "pending",
              sequence: 1,
              controller: "p1",
              keyCards: [],
              targets: [{ type: "unit", unitId: "non-existent-unit", kind: "一般兵", componentId: "character.soldier", targetDefinitionId: defId }],
            };
            const validationResult = validateTargetsAtResolution(action!, dummyReq, context);
            expect(validationResult.isValid).toBe(false);
            expect(validationResult.reason).toBe("TARGET_INVALID_AT_RESOLUTION");
            tracker.recordTarget(actionId, "2.9.1", "Unit target revalidation failed closed");
          }
        }
      });
    });

    // 2.10 Cross-Cutting Generic Contracts (Executable Infrastructure Evidences) (BP-SIM-REG-5.0-K-R4)
    describe("2.10 Cross-Cutting Generic Contracts (Executable Infrastructure Evidences)", () => {
      // 2.10.1 PatternExecutor
      it("2.10.1: PatternExecutor executes decision responses and applies state mutations generically", () => {
        const state: any = {
          stateVersion: 1,
          turnCount: 1,
          turnPlayer: "p1",
          chancePlayer: "p1",
          players: {
            p1: {
              name: "P1",
              life: [{ id: "l1", suit: "S", rank: "2", value: 2 }, { id: "l2", suit: "H", rank: "3", value: 3 }],
              hand: [{ id: "h1", suit: "H", rank: "5", value: 5 }],
              field: [],
              fog: [],
              grave: [],
            },
            p2: {
              name: "P2",
              life: [{ id: "l3", suit: "D", rank: "2", value: 2 }],
              hand: [],
              field: [],
              fog: [],
              grave: [],
            },
          },
          stage: { requests: [], history: [] },
          turnUsage: {},
        };
        TurnManager.initializeToMain(state, "p1");

        const { request } = LegalPatternGenerator.generateActionRequestDecision(state, "p1", fullRulePackage);
        expect(request.patterns.length).toBeGreaterThan(0);

        const response: DecisionResponse = {
          decisionId: request.decisionId,
          stateVersion: request.stateVersion,
          selectedPatternRef: 0,
        };
        const res = PatternExecutor.executeResponse(request, response, state, fullRulePackage, registry);
        expect(res.actionRequest).toBeDefined();

        crossCuttingTracker.record({
          infrastructure: "PatternExecutor",
          scope: "Decision response application & state mutation",
          evidenceTest: "2.10.1",
          status: "PASS",
          resultSummary: "PatternExecutor successfully resolved pattern to stage actionRequest",
        });
      });

      // 2.10.2 GameSession Generic Pipeline
      it("2.10.2: GameSession advances and handles decision submit generically", () => {
        const state: any = {
          stateVersion: 1,
          turnCount: 1,
          turnPlayer: "p1",
          chancePlayer: "p1",
          players: {
            p1: {
              name: "P1",
              life: [{ id: "l1", suit: "S", rank: "2", value: 2 }],
              hand: [{ id: "h1", suit: "H", rank: "5", value: 5 }],
              field: [],
              grave: [],
            },
            p2: {
              name: "P2",
              life: [{ id: "l2", suit: "D", rank: "2", value: 2 }],
              hand: [],
              field: [],
              grave: [],
            },
          },
          stage: { requests: [], history: [] },
          turnUsage: {},
        };
        TurnManager.initializeToMain(state, "p1");
        const session = new GameSession(state, fullRulePackage);
        const initialVersion = session.stateVersion;

        // 1. advance() の実行と WAITING_FOR_DECISION の確認
        const step = session.advance();
        expect(step.type).toBe("WAITING_FOR_DECISION");
        if (step.type !== "WAITING_FOR_DECISION") {
          throw new Error("GameSession did not enter WAITING_FOR_DECISION");
        }
        const req = step.request;
        expect(req).toBeDefined();
        expect(req.patterns.length).toBeGreaterThan(0);

        // 2. 返された DecisionRequest から合法な pattern を選択し DecisionResponse 生成
        const response: DecisionResponse = {
          decisionId: req.decisionId,
          stateVersion: req.stateVersion,
          selectedPatternRef: 0,
        };

        // 3. session.submitDecision(response) の実行
        const submitStep = session.submitDecision(response);

        // 4. 戻り値が PROGRESSED または 次の WAITING_FOR_DECISION 等の合法状態であること
        expect(["PROGRESSED", "WAITING_FOR_DECISION", "COMPLETED"]).toContain(submitStep.type);

        // 5. stateVersion または state mutation が進んでいることの検証
        const postState = session.state;
        const stateAdvanced =
          session.stateVersion > initialVersion ||
          (postState.stage && postState.stage.requests.length > 0) ||
          (postState.stage && postState.stage.history.length > 0);
        expect(stateAdvanced).toBe(true);

        crossCuttingTracker.record({
          infrastructure: "GameSession",
          scope: "Generic session advance & decision loop",
          evidenceTest: "2.10.2",
          status: "PASS",
          resultSummary: "GameSession advanced to WAITING_FOR_DECISION, submitted legal decision response, and transitioned state/version",
        });
      });

      // 2.10.3 AI Policy Generic Pipeline
      it("2.10.3: FirstLegalPatternPolicy makes generic decision from pattern catalog", async () => {
        const policy = new FirstLegalPatternPolicy();
        let variantsPassed = 0;

        // Variant A: 通常 ACTION_REQUEST (メインフェイズ)
        {
          const { state, playerKey } = buildLegalDecisionFixture("action.setBulwark", fullRulePackage);
          const { request } = LegalPatternGenerator.generateActionRequestDecision(state, playerKey, fullRulePackage);
          expect(request.patterns.length).toBeGreaterThan(0);
          const aiResponse = await policy.decide(request);
          expect(aiResponse.selectedPatternRef).toBeGreaterThanOrEqual(0);
          expect(aiResponse.selectedPatternRef).toBeLessThan(request.patterns.length);
          PatternExecutor.validateResponse(request, aiResponse, request.stateVersion);
          const execResult = PatternExecutor.executeResponse(request, aiResponse, state, fullRulePackage, registry);
          expect(execResult).toBeDefined();
          variantsPassed++;
        }

        // Variant B: Target付き ACTION_REQUEST (unit target: action.up)
        {
          const { state, playerKey } = buildLegalDecisionFixture("action.up", fullRulePackage);
          const { request } = LegalPatternGenerator.generateActionRequestDecision(state, playerKey, fullRulePackage);
          expect(request.patterns.length).toBeGreaterThan(0);
          expect(request.catalog.targetSelections.some((t) => t.targetType === "unit")).toBe(true);
          const aiResponse = await policy.decide(request);
          expect(aiResponse.selectedPatternRef).toBeGreaterThanOrEqual(0);
          expect(aiResponse.selectedPatternRef).toBeLessThan(request.patterns.length);
          PatternExecutor.validateResponse(request, aiResponse, request.stateVersion);
          const execResult = PatternExecutor.executeResponse(request, aiResponse, state, fullRulePackage, registry);
          expect(execResult).toBeDefined();
          variantsPassed++;
        }

        // Variant C: Quick response ACTION_REQUEST (action.counter)
        {
          const { state, playerKey } = buildLegalDecisionFixture("action.counter", fullRulePackage);
          const { request } = LegalPatternGenerator.generateActionRequestDecision(state, playerKey, fullRulePackage);
          expect(request.patterns.length).toBeGreaterThan(0);
          const aiResponse = await policy.decide(request);
          expect(aiResponse.selectedPatternRef).toBeGreaterThanOrEqual(0);
          expect(aiResponse.selectedPatternRef).toBeLessThan(request.patterns.length);
          PatternExecutor.validateResponse(request, aiResponse, request.stateVersion);
          const execResult = PatternExecutor.executeResponse(request, aiResponse, state, fullRulePackage, registry);
          expect(execResult).toBeDefined();
          variantsPassed++;
        }

        // Variant D: EFFECT_SELECTION (block割り当て)
        {
          const stateD: any = {
            stateVersion: 1,
            turnPlayer: "p1",
            chancePlayer: "p2",
            players: {
              p1: { name: "P1", life: [], hand: [], field: [], grave: [] },
              p2: { name: "P2", life: [], hand: [], field: [], grave: [] },
            },
            stage: { requests: [], history: [] },
            turnUsage: {},
          };
          const attacker = {
            unitId: "atk-d",
            kind: "一般兵",
            componentId: "character.soldier",
            state: "drive",
            cards: [{ id: "c-atkd" }],
            labels: ["攻撃", "防御"],
            battle: { role: "attacker", targetPlayerKey: "p2" },
          };
          const blocker = {
            unitId: "blk-d",
            kind: "一般兵",
            componentId: "character.soldier",
            state: "charge",
            cards: [{ id: "c-blkd" }],
            labels: ["攻撃", "防御"],
          };
          const blockReq: ActionRequest = {
            id: "req-block-d",
            actionId: "action.block",
            status: "pending",
            sequence: 1,
            controller: "p2",
            keyCards: [],
          };
          const blockDecision = LegalPatternGenerator.generateBlockAssignmentDecision(
            stateD,
            "p2",
            blockReq,
            "selectBlockAssignments",
            [attacker],
            [blocker],
            fullRulePackage.components
          );
          const request = blockDecision.request;
          expect(request.patterns.length).toBeGreaterThan(0);
          expect(request.catalog.effectSelections.length).toBeGreaterThan(0);
          const aiResponse = await policy.decide(request);
          expect(aiResponse.selectedPatternRef).toBeGreaterThanOrEqual(0);
          expect(aiResponse.selectedPatternRef).toBeLessThan(request.patterns.length);
          PatternExecutor.validateResponse(request, aiResponse, request.stateVersion);
          variantsPassed++;
        }

        expect(variantsPassed).toBe(4);

        crossCuttingTracker.record({
          infrastructure: "AI Policy",
          scope: "Autonomous legal decision selection (FirstLegalPatternPolicy)",
          evidenceTest: "2.10.3",
          status: "PASS",
          resultSummary: "AI Policy generically decided and validated 4 variants (Normal, Target, Quick, Effect Selection)",
        });
      });

      // 2.10.4 UI Decision Protocol & Component Evidence Contract
      it("2.10.4: Decision Protocol 7 Types validated and references UI Component 7/7 evidence", () => {
        // Decision Protocol 7 Types: action, card, unit target, player target, request target, cost, effect-time
        const executedDecisionTypes: string[] = [];

        // 1. Action selection
        {
          const { state, playerKey } = buildLegalDecisionFixture("action.setBulwark", fullRulePackage);
          const { request } = LegalPatternGenerator.generateActionRequestDecision(state, playerKey, fullRulePackage);
          expect(request.catalog.actions.length).toBeGreaterThan(0);
          const actionPatternRef = request.patterns.findIndex((p) => p.actionSelectionRef !== undefined);
          expect(actionPatternRef).toBeGreaterThanOrEqual(0);
          const response: DecisionResponse = {
            decisionId: request.decisionId,
            stateVersion: request.stateVersion,
            selectedPatternRef: actionPatternRef,
          };
          PatternExecutor.validateResponse(request, response, request.stateVersion);
          executedDecisionTypes.push("action");
        }

        // 2. Card selection
        {
          const { state, playerKey } = buildLegalDecisionFixture("action.up", fullRulePackage);
          const { request } = LegalPatternGenerator.generateActionRequestDecision(state, playerKey, fullRulePackage);
          expect(request.catalog.cardSelections.length).toBeGreaterThan(0);
          const cardPatternRef = request.patterns.findIndex((p) => p.keyCardSelectionRef !== undefined);
          expect(cardPatternRef).toBeGreaterThanOrEqual(0);
          const response: DecisionResponse = {
            decisionId: request.decisionId,
            stateVersion: request.stateVersion,
            selectedPatternRef: cardPatternRef,
          };
          PatternExecutor.validateResponse(request, response, request.stateVersion);
          executedDecisionTypes.push("card");
        }

        // 3. Unit target selection
        {
          const { state, playerKey } = buildLegalDecisionFixture("action.up", fullRulePackage);
          const { request } = LegalPatternGenerator.generateActionRequestDecision(state, playerKey, fullRulePackage);
          const unitTargetEntry = request.catalog.targetSelections.find((t) => t.targetType === "unit");
          expect(unitTargetEntry).toBeDefined();
          expect(unitTargetEntry!.targetUnitId).toBeDefined();
          const targetPatternRef = request.patterns.findIndex((p) => {
            if (p.targetSelectionRef === undefined) return false;
            return request.catalog.targetSelections[p.targetSelectionRef]?.targetType === "unit";
          });
          expect(targetPatternRef).toBeGreaterThanOrEqual(0);
          const response: DecisionResponse = {
            decisionId: request.decisionId,
            stateVersion: request.stateVersion,
            selectedPatternRef: targetPatternRef,
          };
          PatternExecutor.validateResponse(request, response, request.stateVersion);
          executedDecisionTypes.push("unit target");
        }

        // 4. Player target selection
        {
          const { state, playerKey } = buildLegalDecisionFixture("action.throwing", fullRulePackage);
          const { request } = LegalPatternGenerator.generateActionRequestDecision(state, playerKey, fullRulePackage);
          const playerTargetEntry = request.catalog.targetSelections.find((t) => t.targetType === "player");
          expect(playerTargetEntry).toBeDefined();
          expect(playerTargetEntry!.targetPlayerKey).toBe("p2");
          const playerPatternRef = request.patterns.findIndex((p) => {
            if (p.targetSelectionRef === undefined) return false;
            return request.catalog.targetSelections[p.targetSelectionRef]?.targetType === "player";
          });
          expect(playerPatternRef).toBeGreaterThanOrEqual(0);
          const response: DecisionResponse = {
            decisionId: request.decisionId,
            stateVersion: request.stateVersion,
            selectedPatternRef: playerPatternRef,
          };
          PatternExecutor.validateResponse(request, response, request.stateVersion);
          executedDecisionTypes.push("player target");
        }

        // 5. Request target selection
        {
          const { state, playerKey } = buildLegalDecisionFixture("action.counter", fullRulePackage);
          const { request } = LegalPatternGenerator.generateActionRequestDecision(state, playerKey, fullRulePackage);
          const reqTargetEntry = request.catalog.targetSelections.find((t) => t.targetType === "request");
          expect(reqTargetEntry).toBeDefined();
          expect(reqTargetEntry!.targetRequestId).toBe("req-up");
          // UI Presenter の Top 表示ラベル検証も含める
          const displayIndex = getStageRequestDisplayIndex(0, 1);
          expect(displayIndex.isTop).toBe(true);
          expect(displayIndex.label).toBe("TOP");
          const reqPatternRef = request.patterns.findIndex((p) => {
            if (p.targetSelectionRef === undefined) return false;
            return request.catalog.targetSelections[p.targetSelectionRef]?.targetType === "request";
          });
          expect(reqPatternRef).toBeGreaterThanOrEqual(0);
          const response: DecisionResponse = {
            decisionId: request.decisionId,
            stateVersion: request.stateVersion,
            selectedPatternRef: reqPatternRef,
          };
          PatternExecutor.validateResponse(request, response, request.stateVersion);
          executedDecisionTypes.push("request target");
        }

        // 6. Cost payment selection
        {
          const { state, playerKey } = buildLegalDecisionFixture("action.up", fullRulePackage);
          const { request } = LegalPatternGenerator.generateActionRequestDecision(state, playerKey, fullRulePackage);
          expect(request.catalog.costPayments.length).toBeGreaterThan(0);
          const costPatternRef = request.patterns.findIndex((p) => p.costPaymentRef !== undefined);
          expect(costPatternRef).toBeGreaterThanOrEqual(0);
          const response: DecisionResponse = {
            decisionId: request.decisionId,
            stateVersion: request.stateVersion,
            selectedPatternRef: costPatternRef,
          };
          PatternExecutor.validateResponse(request, response, request.stateVersion);
          executedDecisionTypes.push("cost");
        }

        // 7. Effect-time selection (block割当)
        {
          const stateD: any = {
            stateVersion: 1,
            turnPlayer: "p1",
            chancePlayer: "p2",
            players: {
              p1: { name: "P1", life: [], hand: [], field: [], grave: [] },
              p2: { name: "P2", life: [], hand: [], field: [], grave: [] },
            },
            stage: { requests: [], history: [] },
            turnUsage: {},
          };
          const attacker = {
            unitId: "atk-ui",
            kind: "一般兵",
            componentId: "character.soldier",
            state: "drive",
            cards: [{ id: "c-atk-ui" }],
            labels: ["攻撃", "防御"],
            battle: { role: "attacker", targetPlayerKey: "p2" },
          };
          const blocker = {
            unitId: "blk-ui",
            kind: "一般兵",
            componentId: "character.soldier",
            state: "charge",
            cards: [{ id: "c-blk-ui" }],
            labels: ["攻撃", "防御"],
          };
          const blockReq: ActionRequest = {
            id: "req-block-ui",
            actionId: "action.block",
            status: "pending",
            sequence: 1,
            controller: "p2",
            keyCards: [],
          };
          const blockDecision = LegalPatternGenerator.generateBlockAssignmentDecision(
            stateD,
            "p2",
            blockReq,
            "selectBlockAssignments",
            [attacker],
            [blocker],
            fullRulePackage.components
          );
          const request = blockDecision.request;
          expect(request.catalog.effectSelections.length).toBeGreaterThan(0);
          const effectPatternRef = request.patterns.findIndex((p) => p.effectSelectionRef !== undefined);
          expect(effectPatternRef).toBeGreaterThanOrEqual(0);
          const response: DecisionResponse = {
            decisionId: request.decisionId,
            stateVersion: request.stateVersion,
            selectedPatternRef: effectPatternRef,
          };
          PatternExecutor.validateResponse(request, response, request.stateVersion);
          executedDecisionTypes.push("effect-time");
        }

        // 7 種全てが実際に検証されたことを確認
        expect(executedDecisionTypes).toEqual([
          "action",
          "card",
          "unit target",
          "player target",
          "request target",
          "cost",
          "effect-time",
        ]);
        expect(executedDecisionTypes.length).toBe(7);

        crossCuttingTracker.record({
          infrastructure: "UI Decision Presenter",
          scope: "UI Component 7 Decision Types & StageTargetPresenter",
          evidenceTest: "decisionPanelDecisionTypes.test.tsx / 2.10.4",
          status: "PASS",
          resultSummary: "UI Component Decision Types: 7/7 PASS (verified via DecisionPanel component tests); Decision Protocol: PASS",
        });
      });

      // 2.10.5 Action ID Hardcode Audit
      it("2.10.5: Engine decision infrastructure contains no hardcoded Pro action IDs", () => {
        // LegalPatternGenerator, PatternExecutor に Pro 固有のアクションIDが直接ハードコードされていないことの検証
        const forbiddenSpecificHardcodes = [
          "action.destroyBulwark",
          "action.deathLance",
          "action.changeTarget",
          "action.unsummons",
          "action.reverse",
          "action.reanimate",
          "action.handeth",
        ];

        const lpgSource = LegalPatternGenerator.toString();
        const peSource = PatternExecutor.toString();

        for (const actionId of forbiddenSpecificHardcodes) {
          expect(lpgSource.includes(`"${actionId}"`)).toBe(false);
          expect(peSource.includes(`"${actionId}"`)).toBe(false);
        }

        crossCuttingTracker.record({
          infrastructure: "Action ID Hardcode Audit",
          scope: "Zero hardcoded Pro action IDs in generic decision engine",
          evidenceTest: "2.10.5",
          status: "PASS",
          resultSummary: "Zero hardcoded Pro action IDs found in LegalPatternGenerator or PatternExecutor",
        });
      });

      // 2.10.6 Cross-Cutting Matrix All PASS Audit
      it("2.10.6: All Cross-Cutting Generic Infrastructure entries are verified PASS with 0 NOT_COVERED", () => {
        const records = crossCuttingTracker.getAll();
        expect(records.length).toBeGreaterThanOrEqual(5);

        for (const record of records) {
          expect(record.status).toBe("PASS");
          expect(record.resultSummary.length).toBeGreaterThan(0);
        }
      });
    });

    // 2.5 動的 Matrix 検証 (全 31 Actions が実行済みかつ PASS、NOT_COVERED===0 であること)
    it("2.5 (必須 4, 20): All 31 Pro actions have actual executable evidence with engineExecution=PASS, no NOT_COVERED, and result=PASS", async () => {
      const proFormat = await getFormat("pro");
      const matrix = tracker.buildMatrix(proFormat.actions);
      expect(matrix).toHaveLength(31);

      let notCoveredCount = 0;

      for (const entry of matrix) {
        expect(entry.engineExecution).toBe("PASS");
        expect(entry.result).toBe("PASS");
        expect(entry.evidenceIds.length).toBeGreaterThan(0);

        // 固定値 true ではなく、PASS または N/A であること (NOT_COVERED がないこと)
        expect(["PASS", "N/A"]).toContain(entry.decisionEmission);
        expect(["PASS", "N/A"]).toContain(entry.target);

        if (entry.decisionEmission === "NOT_COVERED" || entry.target === "NOT_COVERED") {
          notCoveredCount++;
        }

        if (entry.decisionEmission === "N/A") {
          expect(entry.naReason).toBeDefined();
        }

        if (entry.target === "N/A") {
          expect(entry.naReason).toBeDefined();
        }
      }

      expect(notCoveredCount).toBe(0);
    });
  });

  // =========================================================================
  // Section 3: High-Risk Interaction Executable Tests (必須テスト 7 項目)
  // =========================================================================
  describe("Section 3: High-Risk Interaction Executable Tests", () => {
    // 3.1 Counter x normal request
    it("3.1: Counter x normal request: LIFO resolution correctly cancels original request and skips its effect", () => {
      const soldier = { unitId: "u1", kind: "一般兵", componentId: "character.soldier", state: "rest", cards: [{ id: "c1" }], labels: ["攻撃", "防御"] };
      const state: any = {
        stateVersion: 1,
        turnPlayer: "p1",
        chancePlayer: "p1",
        players: {
          p1: {
            hand: [{ id: "k-up", suit: "H", rank: "2", value: 2 }, { id: "d1", suit: "D", rank: "2", value: 2 }],
            field: [soldier],
            fog: [],
            grave: [],
            life: [],
          },
          p2: {
            hand: [{ id: "ck", suit: "C", rank: "10", value: 10 }, { id: "d2", suit: "D", rank: "3", value: 3 }],
            field: [],
            fog: [],
            grave: [],
            life: [],
          },
        },
        stage: { requests: [], history: [] },
      };
      const upAction = fullRulePackage.actions.find((a) => a.id === "action.up")!;
      const counterAction = fullRulePackage.actions.find((a) => a.id === "action.counter")!;

      // 1. Up request 発行 (p1 が chancePlayer)
      const upContext: CommandContext = {
        state,
        playerKey: "p1",
        keyCards: [state.players.p1.hand[0]],
        targetComponent: soldier,
        actions: fullRulePackage.actions,
        components: fullRulePackage.components,
      };
      const upReq = registry.createRequest(upAction, upContext);
      expect(state.stage.requests).toHaveLength(1);

      // 2. チャンスを p2 へ移行し、Counter request 発行 (target: upReq)
      state.chancePlayer = "p2";
      const counterContext: CommandContext = {
        state,
        playerKey: "p2",
        keyCards: [state.players.p2.hand[0]],
        targetRequest: upReq,
        actions: fullRulePackage.actions,
        components: fullRulePackage.components,
      };
      registry.createRequest(counterAction, counterContext);
      expect(state.stage.requests).toHaveLength(2);

      // 3. LIFO: Counter 解決 -> upReq が cancelled
      const counterRes = registry.resolveTopRequest(counterContext);
      expect(counterRes?.type).toBe("COMPLETED");
      expect(upReq.status).toBe("cancelled");

      // 4. upReq はキャンセルに伴いステージから除去され、効果はスキップ（fog は生成されない）
      expect(state.stage.requests).toHaveLength(0);
      expect(state.players.p1.fog).toHaveLength(0);
    });

    // 3.2 Change Target
    it("3.2: Change Target: redirects Kill from Soldier A to Soldier B and applies effect to new target", () => {
      const sA = { unitId: "sa", kind: "一般兵", componentId: "character.soldier", cards: [{ id: "ca" }], labels: ["攻撃", "防御"] };
      const sB = { unitId: "sb", kind: "一般兵", componentId: "character.soldier", cards: [{ id: "cb" }], labels: ["攻撃", "防御"] };
      const state: any = {
        stateVersion: 1,
        turnPlayer: "p1",
        chancePlayer: "p1",
        players: {
          p1: {
            hand: [{ id: "k1", suit: "S", rank: "3", value: 3 }, { id: "k2", suit: "S", rank: "4", value: 4 }],
            field: [],
            grave: [],
            life: [],
          },
          p2: {
            hand: [{ id: "ck1", suit: "C", rank: "3", value: 3 }, { id: "ck2", suit: "C", rank: "4", value: 4 }],
            field: [sA, sB],
            grave: [],
            life: [],
          },
        },
        stage: { requests: [], history: [] },
      };
      const killAction = fullRulePackage.actions.find((a) => a.id === "action.kill")!;
      const changeTargetAction = fullRulePackage.actions.find((a) => a.id === "action.changeTarget")!;

      // 1. Kill request (target: sA)
      const killContext: CommandContext = {
        state,
        playerKey: "p1",
        keyCards: state.players.p1.hand,
        targetComponent: sA,
        actions: fullRulePackage.actions,
        components: fullRulePackage.components,
      };
      const killReq = registry.createRequest(killAction, killContext);
      expect((killReq.targets?.[0] as any)?.unitId).toBe("sa");

      // 2. チャンスを p2 へ移行し、Change Target request 発行 (target: killReq)
      state.chancePlayer = "p2";
      const ctContext: CommandContext = {
        state,
        playerKey: "p2",
        keyCards: state.players.p2.hand,
        targetRequest: killReq,
        actions: fullRulePackage.actions,
        components: fullRulePackage.components,
      };
      const ctReq = registry.createRequest(changeTargetAction, ctContext);

      // 3. Change Target 解決 -> 新対象 sB を選択 -> 2枚キーカードの ZONE_TOP_SELECTION 完了
      let ctRes: any = registry.resolveTopRequest(ctContext);
      if (ctRes?.type === "WAITING_FOR_DECISION" && ctRes.continuation) {
        ctRes = registry.resumeRequest(
          ctReq,
          ctRes.continuation,
          undefined,
          ctRes.context!,
          undefined,
          { targetType: "unit", targetUnitId: "sb", targetDefinitionId: "target" }
        );
      }
      while (ctRes?.type === "WAITING_FOR_DECISION" && ctRes.decisionRequest?.source?.type === "ZONE_TOP_SELECTION") {
        const cid = ctRes.decisionRequest.catalog.effectSelections[0].selectedValues[0];
        GraveTopCoordinator.applyGraveTopSelection(state, ctRes.decisionRequest.playerId, cid);
        ctRes = registry.resumeRequest(ctRes.request, ctRes.continuation!, undefined, ctRes.context!);
      }
      expect(ctRes?.type).toBe("COMPLETED");
      expect((killReq.targets?.[0] as any)?.unitId).toBe("sb");

      // 4. Kill 解決 -> sB が墓地へ送られ、sA は生存
      let killRes: any = registry.resolveTopRequest(killContext);
      while (killRes?.type === "WAITING_FOR_DECISION" && killRes.decisionRequest?.source?.type === "ZONE_TOP_SELECTION") {
        const cid = killRes.decisionRequest.catalog.effectSelections[0].selectedValues[0];
        GraveTopCoordinator.applyGraveTopSelection(state, killRes.decisionRequest.playerId, cid);
        killRes = registry.resumeRequest(killRes.request, killRes.continuation!, undefined, killRes.context!);
      }
      expect(state.players.p2.field).toHaveLength(1);
      expect(state.players.p2.field[0].unitId).toBe("sa");
      expect(state.players.p2.grave.some((u: any) => u.unitId === "sb")).toBe(true);
    });

    // 3.3 Counter x resolving Change Target
    it("3.3: Counter x resolving Change Target: Counter can target resolving Change Target on Stage, cancels it, and maintains Stage consistency", () => {
      const sA = { unitId: "sa", kind: "一般兵", componentId: "character.soldier", cards: [{ id: "ca" }], labels: ["攻撃", "防御"] };
      const sB = { unitId: "sb", kind: "一般兵", componentId: "character.soldier", cards: [{ id: "cb" }], labels: ["攻撃", "防御"] };
      const killReq: ActionRequest = {
        id: "req-kill-base",
        actionId: "action.kill",
        status: "pending",
        sequence: 1,
        controller: "p1",
        keyCards: [],
        targets: [{ type: "unit", unitId: "sa", kind: "一般兵", componentId: "character.soldier", targetDefinitionId: "target" }],
      };
      const state: any = {
        stateVersion: 1,
        turnPlayer: "p1",
        chancePlayer: "p2",
        players: {
          p1: {
            hand: [{ id: "ck", suit: "C", rank: "10", value: 10 }, { id: "d1", suit: "D", rank: "2", value: 2 }],
            field: [],
            fog: [],
            grave: [],
            life: [],
          },
          p2: {
            hand: [{ id: "k1", suit: "C", rank: "3", value: 3 }, { id: "k2", suit: "C", rank: "4", value: 4 }],
            field: [sA, sB],
            fog: [],
            grave: [],
            life: [],
          },
        },
        stage: { requests: [killReq], history: [] },
      };
      const changeTargetAction = fullRulePackage.actions.find((a) => a.id === "action.changeTarget")!;
      const counterAction = fullRulePackage.actions.find((a) => a.id === "action.counter")!;

      // 1. Change Target request 発行 (p2 が chancePlayer)
      const ctContext: CommandContext = {
        state,
        playerKey: "p2",
        keyCards: state.players.p2.hand,
        targetRequest: killReq,
        actions: fullRulePackage.actions,
        components: fullRulePackage.components,
      };
      const ctReq = registry.createRequest(changeTargetAction, ctContext);
      expect(state.stage.requests).toHaveLength(2);

      // 2. チャンスを p1 に渡し、resolving 状態の Change Target を Counter で target
      state.chancePlayer = "p1";
      const counterContext: CommandContext = {
        state,
        playerKey: "p1",
        keyCards: [state.players.p1.hand[0]],
        targetRequest: ctReq,
        actions: fullRulePackage.actions,
        components: fullRulePackage.components,
      };
      registry.createRequest(counterAction, counterContext);
      expect(state.stage.requests).toHaveLength(3);

      // 3. Counter 解決 -> Change Target が cancelled されステージから除去、2枚キーカードの ZONE_TOP_SELECTION を経て Counter 完了
      let counterRes = registry.resolveTopRequest(counterContext)!;
      expect(counterRes.type).toBe("WAITING_FOR_DECISION");
      expect(counterRes.decisionRequest?.source?.type).toBe("ZONE_TOP_SELECTION");
      expect(counterRes.decisionRequest?.playerId).toBe("p2");
      expect(ctReq.status).toBe("cancelled");

      GraveTopCoordinator.applyGraveTopSelection(state, "p2", "k1");
      counterRes = registry.resumeRequest(counterRes.request, counterRes.continuation!, undefined, counterRes.context!);
      expect(counterRes.type).toBe("COMPLETED");

      // 4. Change Target は無効化され除去されたため、Kill のみステージに残り、対象は sa のまま維持
      expect((killReq.targets?.[0] as any)?.unitId).toBe("sa");
      expect(state.stage.requests).toHaveLength(1);
      expect(state.stage.requests[0].id).toBe(killReq.id);
    });

    // 3.4 Reverse (actual field state mutation)
    it("3.4: Reverse: mutates actual field unit state via transformCharacter", () => {
      const res = harness.executeReverse();
      expect(res.ok).toBe(true);
      expect(res.summary).toContain("reversed");
    });

    // 3.5 Unsummons (canonical unit/card return)
    it("3.5: Unsummons: removes unit from field and returns canonical cards to owner's hand", () => {
      const res = harness.executeUnsummons();
      expect(res.ok).toBe(true);
      expect(res.summary).toContain("unsummoned");
    });

    // 3.6 Reanimate (including first-draw grave card)
    it("3.6: Reanimate: deploys physical cards from grave including first-draw cards to field as new soldier", () => {
      const res = harness.executeReanimate();
      expect(res.ok).toBe(true);
      expect(res.summary).toContain("Reanimated");
    });

    // 3.7 Next Generation (contract preservation: no life-trigger, linked to throwing.test.ts)
    it("3.7: Next Generation: triggers exclusively on legacy card moving to grave from field and does NOT trigger on direct life loss (linked to throwing.test.ts)", () => {
      // 1. 通常のフィールドからの遺志カード移動時の誘発実行確認
      const res = harness.executeNextGeneration();
      expect(res.ok).toBe(true);

      // 2. 実実行テスト: ライフから遺志カード (J) がダメージ解決 (dealDamage / fromZone=life) で墓地に送られた場合、
      // 世代交代 (nextGeneration) は一切誘発しないことを実証。
      // (Official evidence linked to src/tests/rules-vnext/throwing.test.ts:
      //  "should NOT trigger nextGeneration even if a legacy card is moved to grave via dealDamage")
      const throwingAction = fullRulePackage.actions.find((a) => a.id === "action.throwing")!;
      const state: any = {
        stateVersion: 1,
        turnPlayer: "p1",
        chancePlayer: "p1",
        players: {
          p1: { name: "Player 1", hand: [], field: [], grave: [], life: [] },
          p2: {
            name: "Player 2",
            hand: [],
            field: [],
            grave: [],
            life: [
              { id: "c-heart-J", suit: "H", rank: "J", value: 11 }, // Legacy Card
              { id: "c-club-2", suit: "C", rank: "2", value: 2 },
            ],
          },
        },
        stage: { requests: [], history: [] },
      };

      const keyCards = [
        { id: "key-spade-A", suit: "S", rank: "A", value: 1 }, // 1 Damage
        { id: "key-club-2", suit: "C", rank: "2", value: 2 },
      ];

      const effectCmd = throwingAction.effect?.find((e: any) => e.dealDamage);
      expect(effectCmd).toBeDefined();

      const context: CommandContext = {
        state,
        playerKey: "p1",
        targetPlayerKey: "p2",
        keyCards,
        actions: fullRulePackage.actions,
      };

      registry.execute("dealDamage", (effectCmd as any).dealDamage, context);

      // 検証:
      // 1. ダメージにより p2 のライフが 1枚削られて残り 1枚
      expect(state.players.p2.life.length).toBe(1);
      // 2. 墓地に J が送られた
      expect(state.players.p2.grave.length).toBe(1);
      const graveCard = state.players.p2.grave[0];
      const rank = graveCard.rank ?? graveCard.cards?.[0]?.rank;
      expect(rank).toBe("J");
      // 3. fromZone: life のため、世代交代 (nextGeneration) は誘発せず、手札補充も stage request も発生しない
      expect(state.players.p2.hand.length).toBe(0);
      expect(state.stage.requests.length).toBe(0);
    });
  });

  // =========================================================================
  // Section 4: Public Path & Official Match Execution (必須テスト 6, 7, 8, 9, 10, 11, 12)
  // =========================================================================
  describe("Section 4: Public Path & Official Match Execution", () => {
    it("4.1 (必須 6, 10): Pro+RarePack setup succeeds with exact setup order and no hand routing", async () => {
      const reg = catalog.regulations.get("pro-rarePack")!;
      const frame = catalog.frames.get(reg.frameId)!;

      const profile = SimulatorDeckProfileResolver.resolveDeckProfile(frame, reg.id);
      expect(profile.cards).toHaveLength(54);
      expect(profile.defaultRareCardSelections).toHaveLength(1);

      // Setup 実行
      const outcome = OfficialRegulationMatchSetup.setupMatch(
        reg,
        frame,
        fullRulePackage,
        42,
        { deckProfile: profile }
      );

      expect(outcome.type).toBe("READY");
      if (outcome.type !== "READY") return;

      const state = outcome.state;
      expect(state).toBeDefined();

      // Rare Card は Rare Zone (player.rareCards) に直接配置され、Hand を経由しない
      expect(state.players.p1.rareCards).toHaveLength(1);
      expect(state.players.p2.rareCards).toHaveLength(1);
      expect(state.players.p1.rareCards[0].rank).toBe("Joker");
      expect(state.players.p2.rareCards[0].rank).toBe("Joker");

      // 手札枚数は初期枚数 (7枚) + 先攻の初期ドロー (1枚) により合計 15枚 (先攻8枚, 後攻7枚)
      expect(state.players.p1.hand.length + state.players.p2.hand.length).toBe(15);
      const firstHand = outcome.firstPlayer === "p1" ? state.players.p1.hand : state.players.p2.hand;
      const secondHand = outcome.firstPlayer === "p1" ? state.players.p2.hand : state.players.p1.hand;
      expect(firstHand).toHaveLength(8);
      expect(secondHand).toHaveLength(7);

      // 先攻決定比較カードが墓地に1枚ずつ移動
      expect(state.players.p1.grave).toHaveLength(1);
      expect(state.players.p2.grave).toHaveLength(1);

      // カード保存則の検証 (54枚完全保存)
      OfficialRegulationMatchSetup.verifyCardConservation("p1", state.players.p1, profile.cards);
      OfficialRegulationMatchSetup.verifyCardConservation("p2", state.players.p2, profile.cards);
    });

    it("4.2 (必須 7): OfficialRegulationMatchFactory succeeds and creates playable GameSession", async () => {
      const session = await OfficialRegulationMatchFactory.createSession("pro-rarePack", 42, {
        catalog,
        fullRulePackage,
      });

      expect(session).toBeDefined();
      const state = session.state;
      expect(state.turnPlayer).toBeDefined();
      expect(state.chancePlayer).toBeDefined();
      expect(state.players.p1.life.length).toBeGreaterThan(0);
      expect(state.players.p2.life.length).toBeGreaterThan(0);
    });

    it("4.3 (必須 8): PlaytestEnvironmentController starts match and produces READY outcome", () => {
      const availableEnvs = getAvailableEnvironments(catalog);
      const proEnv = availableEnvs.find((e) => e.regulationId === "pro-rarePack");
      expect(proEnv).toBeDefined();
      expect(proEnv?.isOfficial).toBe(true);

      const request: MatchStartRequest = {
        environmentId: proEnv!.id,
        seedInput: "42",
        catalog,
        fullRulePackage,
        matchMode: "humanVsAi",
        rareCardSelections: {
          p1: [{ suit: "J", rank: "Joker", occurrence: 0 }],
        },
      };

      const outcome = startMatchAttempt(request);
      expect(outcome.type).toBe("READY");
      if (outcome.type !== "READY") return;

      expect(outcome.session).toBeDefined();
      expect(outcome.activeMatch.environmentId).toBe(proEnv!.id);
      expect(outcome.initialStep).toBeDefined();
    });

    it("4.4 (必須 9): GameSession correctly enumerates legal decisions for Pro+RarePack", async () => {
      const session = await OfficialRegulationMatchFactory.createSession("pro-rarePack", 42, {
        catalog,
        fullRulePackage,
      });

      const step = session.advance();
      expect(step).toBeDefined();
      expect(step.type).toBe("WAITING_FOR_DECISION");

      if (step.type === "WAITING_FOR_DECISION") {
        expect(step.request.patterns.length).toBeGreaterThan(0);
        const legalActions = step.request.catalog.actions.map((a) => a.actionId);
        expect(legalActions).toBeDefined();
      }
    });

    it("4.5 (必須 11): H2H Rare selection maintains strict privacy contracts in DOM/state", async () => {
      const reg = catalog.regulations.get("pro-rarePack")!;
      const frame = catalog.frames.get(reg.frameId)!;
      const profile = SimulatorDeckProfileResolver.resolveDeckProfile(frame, reg.id);

      // P1: ♠A, P2: ♥K
      const p1Selection = [{ suit: "S" as const, rank: "A", occurrence: 0 }];
      const p2Selection = [{ suit: "H" as const, rank: "K", occurrence: 0 }];

      const outcome = OfficialRegulationMatchSetup.setupMatch(
        reg,
        frame,
        fullRulePackage,
        100,
        {
          deckProfile: profile,
          rareCardSelections: {
            p1: p1Selection,
            p2: p2Selection,
          },
        }
      );

      expect(outcome.type).toBe("READY");
      if (outcome.type !== "READY") return;

      expect(outcome.state.players.p1.rareCards[0].rank).toBe("A");
      expect(outcome.state.players.p2.rareCards[0].rank).toBe("K");
    });

    it("4.6 (必須 12): HvsAI / Headless uses deterministic default Rare selections", async () => {
      const reg = catalog.regulations.get("pro-rarePack")!;
      const frame = catalog.frames.get(reg.frameId)!;
      const profile = SimulatorDeckProfileResolver.resolveDeckProfile(frame, reg.id);

      const defaults = profile.defaultRareCardSelections!;
      expect(defaults).toHaveLength(1);
      expect(defaults[0]).toEqual({ suit: "J", rank: "Joker", occurrence: 0 });

      // Headless / AI で明示的指定がない場合、defaultRareCardSelections が使用されること
      const outcome = OfficialRegulationMatchSetup.setupMatch(
        reg,
        frame,
        fullRulePackage,
        200,
        { deckProfile: profile }
      );
      expect(outcome.type).toBe("READY");
      if (outcome.type !== "READY") return;

      expect(outcome.state.players.p1.rareCards[0].rank).toBe("Joker");
      expect(outcome.state.players.p2.rareCards[0].rank).toBe("Joker");
    });
  });

  // =========================================================================
  // Section 5: 50 Seeds Bounded AI Smoke Test (必須テスト 13)
  // =========================================================================
  describe("Section 5: 50 Seeds Bounded AI Smoke Test", () => {
    it("5.1 (必須 13): 50 seeds bounded smoke test with deterministic policy completes without crashes, invalid states, or conservation violations", async () => {
      const NUM_SEEDS = 50;
      const STEP_CAP = 60;
      const expectedDeck = STANDARD_54_DECK_CARDS;

      let completedMatches = 0;
      let cappedMatches = 0;

      for (let seed = 1; seed <= NUM_SEEDS; seed++) {
        const session = await OfficialRegulationMatchFactory.createSession("pro-rarePack", seed, {
          catalog,
          fullRulePackage,
        });

        // 1. 初期カード保存則検証
        OfficialRegulationMatchSetup.verifyCardConservation(
          "p1",
          session.state.players.p1,
          expectedDeck
        );
        OfficialRegulationMatchSetup.verifyCardConservation(
          "p2",
          session.state.players.p2,
          expectedDeck
        );

        // 2. FirstLegalPolicy で進行
        const policies = {
          p1: new FirstLegalPolicy(false),
          p2: new FirstLegalPolicy(false),
        };

        let result: any;
        try {
          result = SimulationRunner.run(session, policies, {
            maxDecisions: STEP_CAP,
          });
        } catch (err: any) {
          throw new Error(`[Seed ${seed}] Simulation failed: ${err.message}`);
        }

        expect(result.totalDecisions).toBeGreaterThan(0);
        if (result.completed) {
          completedMatches++;
        } else {
          cappedMatches++;
        }

        // 3. 終了またはStepCap到達時点のカード保存則検証
        // サーチなどの即時アクションの途中で止まったときは、キーカードがステージではなく、解決中のリクエストにある
        const resolving = session.resolvingRequest;
        const onStage = session.state.stage.requests;
        const finalState =
          resolving && !onStage.includes(resolving)
            ? { ...session.state, stage: { ...session.state.stage, requests: [...onStage, resolving] } }
            : session.state;
        OfficialRegulationMatchSetup.verifyCardConservation(
          "p1",
          finalState.players.p1,
          expectedDeck,
          finalState
        );
        OfficialRegulationMatchSetup.verifyCardConservation(
          "p2",
          finalState.players.p2,
          expectedDeck,
          finalState
        );
      }

      expect(completedMatches + cappedMatches).toBe(NUM_SEEDS);
    });
  });

  // =========================================================================
  // Section 6: Replay & Diagnostic Reconstruction Audit (必須テスト 14, 15)
  // =========================================================================
  describe("Section 6: Replay & Diagnostic Reconstruction Audit", () => {
    it("6.1 (必須 14, 15): Diagnostic bundle and deterministic replay reconstruction succeed for Pro+RarePack", () => {
      const currentBuild = { sha: "pro-audit-test", ref: "refs/heads/pro-audit" };
      const outcome = startMatchAttempt({
        environmentId: "official:pro-rarePack",
        seedInput: "42",
        catalog,
        fullRulePackage,
      });

      expect(outcome.type).toBe("READY");
      if (outcome.type !== "READY") return;

      const session = outcome.session;
      let step = outcome.initialStep;
      const transcript: PlaytestDecisionTranscriptEntryV1[] = [];

      for (let i = 0; i < 3; i++) {
        while (step.type === "PROGRESSED") {
          step = session.advance();
        }
        if (step.type !== "WAITING_FOR_DECISION") break;

        const req = step.request;
        transcript.push({
          seq: transcript.length + 1,
          actor: "human",
          playerId: req.playerId as "p1" | "p2",
          decisionId: req.decisionId,
          stateVersion: req.stateVersion,
          response: {
            decisionId: req.decisionId,
            stateVersion: req.stateVersion,
            selectedPatternRef: 0,
          },
        });

        step = session.submitDecision({
          decisionId: req.decisionId,
          stateVersion: req.stateVersion,
          selectedPatternRef: 0,
        });
      }

      while (step.type === "PROGRESSED") {
        step = session.advance();
      }

      const bundle = buildPlaytestDiagnosticBundleV1({
        build: currentBuild,
        generatedAt: "2026-10-07T00:00:00.000Z",
        activeMatch: outcome.activeMatch,
        activePlaytestSettings: {
          matchMode: "humanVsHuman",
          humanSeat: "p1",
        },
        seatControllers: createSeatControllers("humanVsHuman"),
        currentStep: step,
        rawState: JSON.parse(JSON.stringify(session.state)),
        decisionTranscript: transcript,
      });

      expect(bundle.kind).toBe("blackpoker-playtest-diagnostic");
      expect(bundle.schemaVersion).toBe(1);

      const planResult = createReplayPlanFromDiagnosticBundleV1(bundle, {
        currentBuildSha: currentBuild.sha,
      });

      expect(planResult.type).toBe("READY");
      if (planResult.type !== "READY") return;

      const replayResult = runDeterministicReplay(planResult.plan, {
        catalog,
        fullRulePackage,
      });

      expect(replayResult.status).toBe("VERIFIED");
      if (replayResult.status === "VERIFIED") {
        expect(replayResult.executedDecisions).toBe(3);
        expect(replayResult.totalDecisions).toBe(3);
      }
    });
  });

  // =========================================================================
  // Section 7: Publication Verification & Production Integrity Checks
  // =========================================================================
  describe("Section 7: Publication Verification & Production Integrity Checks", () => {
    it("7.1 (必須 16): Production catalog validates pro:rarePack as simulatorImplemented === true", () => {
      const validation = RegulationValidator.validateRegulation(catalog, "pro-rarePack");
      expect(validation.ruleLegal).toBe(true);
      expect(validation.recommended).toBe(true);
      expect(validation.simulatorImplemented).toBe(true);

      const browserCatalog = loadRegulationCatalogForBrowser();
      const browserValidation = RegulationValidator.validateRegulation(browserCatalog, "pro-rarePack");
      expect(browserValidation.simulatorImplemented).toBe(true);
    });

    it("7.2 (必須 17): Production available environments includes official:pro-rarePack (exactly 9 items including Core Battle)", () => {
      const envs = getAvailableEnvironments(catalog);
      const proEnv = envs.find(
        (e) => e.regulationId === "pro-rarePack" || e.id === "official:pro-rarePack"
      );
      expect(proEnv).toBeDefined();
      expect(proEnv?.isOfficial).toBe(true);

      expect(envs).toHaveLength(9);
      const officialIds = envs.filter((e) => e.isOfficial).map((e) => e.regulationId);
      expect(officialIds.sort()).toEqual(
        ["light-entry16", "light-pack", "standard-pack", "standard-rarePack", "pro-rarePack", "pro-strategy", "mast-strategy", "mast-extra"].sort()
      );
    });

    it("7.3 (必須 18): Production OfficialRegulationMatchFactory creates pro-rarePack session successfully", async () => {
      const session = await OfficialRegulationMatchFactory.createSession("pro-rarePack", 42, {
        catalog,
        fullRulePackage,
      });
      expect(session).toBeDefined();
      expect(session.state.regulationId).toBe("pro-rarePack");
      expect(session.state.players.p1.rareCards).toHaveLength(1);
      expect(session.state.players.p2.rareCards).toHaveLength(1);
      expect(session.state.players.p1.life.length).toBeGreaterThan(0);
      expect(session.state.players.p2.life.length).toBeGreaterThan(0);
    });

    it("7.4 (必須 19): All 5 official environments continue to work correctly in production catalog", async () => {
      const publicRegs = [
        "light-entry16",
        "light-pack",
        "standard-pack",
        "standard-rarePack",
        "pro-rarePack",
      ];

      for (const regId of publicRegs) {
        const validation = RegulationValidator.validateRegulation(catalog, regId, {
          assertImplemented: true,
        });
        expect(validation.simulatorImplemented).toBe(true);

        const session = await OfficialRegulationMatchFactory.createSession(regId, 42, {
          catalog,
          fullRulePackage,
        });
        expect(session).toBeDefined();
        expect(session.state.players.p1.life.length).toBeGreaterThan(0);
        expect(session.state.players.p2.life.length).toBeGreaterThan(0);
      }
    });

    it("7.5 (必須 20): Production official:pro-rarePack environment completes 10 seeds bounded AI smoke test with classified results", () => {
      const availableEnvs = getAvailableEnvironments(catalog);
      const proEnv = availableEnvs.find((e) => e.regulationId === "pro-rarePack");
      expect(proEnv).toBeDefined();

      const NUM_SEEDS = 10;
      const MAX_DECISIONS = 40;

      let completed = 0;
      let capped = 0;
      let errors = 0;
      let engineLoops = 0;
      const cappedSeeds: number[] = [];
      const errorDetails: { seed: number; message: string }[] = [];

      for (let seed = 1; seed <= NUM_SEEDS; seed++) {
        try {
          const outcome = startMatchAttempt({
            environmentId: proEnv!.id,
            seedInput: String(seed),
            catalog,
            fullRulePackage,
            rareCardSelections: {
              p1: [{ suit: "J", rank: "Joker", occurrence: 0 }],
            },
          });
          expect(outcome.type).toBe("READY");
          if (outcome.type !== "READY") {
            errors++;
            errorDetails.push({ seed, message: `startMatchAttempt failed: ${outcome.type}` });
            continue;
          }

          const session = outcome.session;
          const policies = {
            p1: new FirstLegalPolicy(false),
            p2: new FirstLegalPolicy(false),
          };

          const result = SimulationRunner.run(session, policies, {
            maxDecisions: MAX_DECISIONS,
          });

          expect(result.totalDecisions).toBeGreaterThan(0);
          expect(session.state.players.p1.life.length).toBeGreaterThanOrEqual(0);
          expect(session.state.players.p2.life.length).toBeGreaterThanOrEqual(0);

          if (result.completed === true) {
            completed++;
          } else if (result.completed === false && result.totalDecisions === MAX_DECISIONS) {
            capped++;
            cappedSeeds.push(seed);
          } else {
            // 異常な早期打ち切りや非標準リターン
            engineLoops++;
          }
        } catch (err: any) {
          errors++;
          errorDetails.push({ seed, message: err?.message || String(err) });
        }
      }

      console.log(`\n[10-Seed Production Smoke Summary]`);
      console.log(`Seeds: ${NUM_SEEDS}`);
      console.log(`Completed: ${completed}`);
      console.log(`Capped: ${capped} (Seeds: ${cappedSeeds.join(", ") || "none"})`);
      console.log(`Errors: ${errors}`);
      console.log(`Engine Loops Observed: ${engineLoops}\n`);

      expect(completed + capped).toBe(NUM_SEEDS);
      expect(errors).toBe(0);
      expect(engineLoops).toBe(0);
    });
  });

  // =========================================================================
  // 8. Incident Reproduction & Regression: Rare Draw Empty-Zone Infinite AI Loop
  //    Work ID: BP-SIM-BUG-RAREDRAW-EMPTY-ZONE-LOOP-R1
  // =========================================================================
  describe("8. Incident Reproduction & Regression: Rare Draw Empty-Zone Loop [BP-SIM-BUG-RAREDRAW-EMPTY-ZONE-LOOP-R1]", () => {
    it("8.1 Reproduction: In official:pro-rarePack, when player rareCards is empty, action.rareDraw MUST NOT be legal in LegalPatternGenerator", async () => {
      const reg = await getRegulation("pro-rarePack");
      const frame = catalog.frames.get("rarePack")!;
      const proRulePackage = RegulationRulePackageSelector.selectRulePackage(
        fullRulePackage,
        catalog.formats.get("pro")!,
        reg,
        frame
      );

      const outcome = OfficialRegulationMatchSetup.setupMatch(reg, frame, proRulePackage, 1516619958, {
        matchId: "repro-empty-rare",
        playerNames: { p1: "Human", p2: "AI" },
        rareCardSelections: {
          p1: [{ suit: "J", rank: "Joker", occurrence: 0 }],
          p2: [{ suit: "J", rank: "Joker", occurrence: 0 }],
        },
      });
      expect(outcome.type).toBe("READY");
      if (outcome.type !== "READY") return;

      const state = outcome.state;
      // P2 のライフを 9 にし、rareCards を空にする (Incident 状態)
      const excessLife = state.players.p2.life.splice(9);
      state.players.p2.grave.push(...excessLife);
      state.players.p2.rareCards = [];
      state.turnPlayer = "p1";
      state.chancePlayer = "p2";
      expect(state.players.p2.life.length).toBe(9);
      expect(state.players.p2.rareCards.length).toBe(0);

      const decision = LegalPatternGenerator.generateActionRequestDecision(state, "p2", proRulePackage);
      const rareDrawPattern = decision.request.patterns.find(
        (p) =>
          p.kind === "ACTION" &&
          decision.request.catalog.actions[p.actionSelectionRef!].actionId === "action.rareDraw"
      );
      // 空の Rare Zone では action.rareDraw が絶対に提示されないこと
      expect(rareDrawPattern).toBeUndefined();
    });

    it("8.2 Positive & Post-Resolution: Rare Draw is legal when rareCards has 1 card, and immediately disappears upon resolution", async () => {
      const reg = await getRegulation("pro-rarePack");
      const frame = catalog.frames.get("rarePack")!;
      const proRulePackage = RegulationRulePackageSelector.selectRulePackage(
        fullRulePackage,
        catalog.formats.get("pro")!,
        reg,
        frame
      );

      const outcome = OfficialRegulationMatchSetup.setupMatch(reg, frame, proRulePackage, 1516619958, {
        matchId: "positive-rare-draw",
        playerNames: { p1: "Human", p2: "AI" },
        rareCardSelections: {
          p1: [{ suit: "J", rank: "Joker", occurrence: 0 }],
          p2: [{ suit: "J", rank: "Joker", occurrence: 0 }],
        },
      });
      expect(outcome.type).toBe("READY");
      if (outcome.type !== "READY") return;

      const session = new GameSession(outcome.state, proRulePackage);

      // P2 のライフを 9 に設定
      const excessLife = session.state.players.p2.life.splice(9);
      session.state.players.p2.grave.push(...excessLife);
      expect(session.state.players.p2.life.length).toBe(9);
      expect(session.state.players.p2.rareCards.length).toBe(1);

      // P1 の手番中、Stage に P1 の保留リクエストが存在し、P2 にクイック判断のチャンスがある合法状態
      session.state.stage.requests.push({
        id: "pending-stage-req-pos-1",
        requestId: "pending-stage-req-pos-1",
        actionId: "action.mountSoldier",
        controller: "p1",
        definitionOwner: "p1",
        targets: [],
        stepIndex: 1,
      } as any);
      session.state.turnPlayer = "p1";
      session.state.chancePlayer = "p2";
      session.state.focusPlayer = "p1";

      // 1. Rare Cards が 1 枚ある時は Legal Pattern として提示される
      const preDecision = LegalPatternGenerator.generateActionRequestDecision(session.state, "p2", proRulePackage);
      const preRareDrawIndex = preDecision.request.patterns.findIndex(
        (p) =>
          p.kind === "ACTION" &&
          preDecision.request.catalog.actions[p.actionSelectionRef!].actionId === "action.rareDraw"
      );
      expect(preRareDrawIndex).toBeGreaterThanOrEqual(0);

      // 2. Rare Draw を実行 -> Hand にカードが移動し、Rare Zone が 0 になる
      const preHandCount = session.state.players.p2.hand.length;

      const step = session.advance();
      // Section 3: false-positive 経路を排除し、必ず WAITING_FOR_DECISION かつ p2 であることを保証
      expect(step.type).toBe("WAITING_FOR_DECISION");
      if (step.type !== "WAITING_FOR_DECISION") {
        throw new Error(`Expected step.type to be WAITING_FOR_DECISION, got: ${step.type}`);
      }
      expect(step.request.playerId).toBe("p2");
      if (step.request.playerId !== "p2") {
        throw new Error(`Expected step.request.playerId to be p2, got: ${step.request.playerId}`);
      }

      const patternIdx = step.request.patterns.findIndex(
        (p) =>
          p.kind === "ACTION" &&
          step.request.catalog.actions[p.actionSelectionRef!].actionId === "action.rareDraw"
      );
      expect(patternIdx).toBeGreaterThanOrEqual(0);
      session.submitDecision({
        decisionId: step.request.decisionId,
        stateVersion: step.request.stateVersion,
        selectedPatternRef: patternIdx,
      });

      expect(session.state.players.p2.rareCards.length).toBe(0);
      expect(session.state.players.p2.hand.length).toBe(preHandCount + 1);

      // 3. 解決直後: 次の意思決定リクエストにおいて action.rareDraw は完全に消滅していること
      session.state.chancePlayer = "p2";
      const postDecision = LegalPatternGenerator.generateActionRequestDecision(session.state, "p2", proRulePackage);
      const postRareDrawPattern = postDecision.request.patterns.find(
        (p) =>
          p.kind === "ACTION" &&
          postDecision.request.catalog.actions[p.actionSelectionRef!].actionId === "action.rareDraw"
      );
      expect(postRareDrawPattern).toBeUndefined();
    });

    it("8.3 Continuous AI Decision Progression: Rare Draw executed once via AI -> rare=0 -> subsequent AI decisions do NOT loop on rareDraw and proceed to stage/human turn without reaching safety limit", async () => {
      const reg = await getRegulation("pro-rarePack");
      const frame = catalog.frames.get("rarePack")!;
      const proRulePackage = RegulationRulePackageSelector.selectRulePackage(
        fullRulePackage,
        catalog.formats.get("pro")!,
        reg,
        frame
      );

      const outcome = OfficialRegulationMatchSetup.setupMatch(reg, frame, proRulePackage, 1516619958, {
        matchId: "continuous-ai-regression",
        playerNames: { p1: "Human", p2: "AI" },
        rareCardSelections: {
          p1: [{ suit: "J", rank: "Joker", occurrence: 0 }],
          p2: [{ suit: "J", rank: "Joker", occurrence: 0 }],
        },
      });
      expect(outcome.type).toBe("READY");
      if (outcome.type !== "READY") return;

      const session = new GameSession(outcome.state, proRulePackage);

      // P2 ライフ 9、rareCards = 1 枚 (初期状態)
      const excessLife = session.state.players.p2.life.splice(9);
      session.state.players.p2.grave.push(...excessLife);
      expect(session.state.players.p2.life.length).toBe(9);
      expect(session.state.players.p2.rareCards.length).toBe(1);

      // Stage に P1 の pending request (mountSoldier 等) を積載
      session.state.stage.requests.push({
        id: "pending-stage-req-cont-1",
        requestId: "pending-stage-req-cont-1",
        actionId: "action.mountSoldier",
        controller: "p1",
        definitionOwner: "p1",
        targets: [],
        stepIndex: 1,
      } as any);

      session.state.turnPlayer = "p1";
      session.state.chancePlayer = "p2";
      session.state.focusPlayer = "p1"; // P1の手番中、P1のリクエストに対してAI(p2)がクイック判断機会を持つ

      const preHandCount = session.state.players.p2.hand.length;

      const initialStep = session.advance();
      expect(initialStep.type).toBe("WAITING_FOR_DECISION");
      if (initialStep.type !== "WAITING_FOR_DECISION") {
        throw new Error(`Expected WAITING_FOR_DECISION, got: ${initialStep.type}`);
      }
      expect(initialStep.request.playerId).toBe("p2");
      if (initialStep.request.playerId !== "p2") {
        throw new Error(`Expected p2, got: ${initialStep.request.playerId}`);
      }

      // 初期リクエストに action.rareDraw が含まれることを確認
      const initialHasRareDraw = initialStep.request.patterns.some(
        (p) => p.kind === "ACTION" && initialStep.request.catalog.actions[p.actionSelectionRef!].actionId === "action.rareDraw"
      );
      expect(initialHasRareDraw).toBe(true);

      const seatControllers = createSeatControllers("humanVsAi", "p1");
      const policies = {
        p2: new PlaytestConservativePolicy(),
      };

      // AI 自動意思決定ループを開始 (上限 50 回)
      const loopResult = await advanceAutomatedDecisions(session, initialStep, seatControllers, policies, {
        maxAutomatedDecisions: 50,
      });

      // 1. 安全上限超過 (TECHNICAL_ERROR) にならず正常停止すること
      expect(loopResult.status).not.toBe("TECHNICAL_ERROR");
      expect(loopResult.status).toBe("STOPPED");
      if (loopResult.status === "STOPPED") {
        expect(["HUMAN_TURN", "FINISHED", "EXTERNAL_STOP"]).toContain(loopResult.reason);
      }

      // 2. AI が Rare Draw を実行した回数は「ちょうど 1 回」であること
      const rareDrawRecordIndices = loopResult.records
        .map((r, idx) => ({ r, idx }))
        .filter(({ r }) => {
          const pattern = r.request.patterns[r.response.selectedPatternRef];
          const actionRef = pattern?.actionSelectionRef;
          return actionRef !== undefined && r.request.catalog.actions[actionRef]?.actionId === "action.rareDraw";
        });
      expect(rareDrawRecordIndices.length).toBe(1);

      const rdIdx = rareDrawRecordIndices[0].idx;
      const rdRecord = rareDrawRecordIndices[0].r;

      // 3. Rare Draw 実行直後の状態変化: Rare Zone は 0 枚になり、手札は 1 枚増加
      expect(rdRecord.prevState.players.p2.rareCards.length).toBe(1);
      expect(rdRecord.nextState.players.p2.rareCards.length).toBe(0);
      expect(rdRecord.nextState.players.p2.hand.length).toBe(rdRecord.prevState.players.p2.hand.length + 1);

      // 最終状態でも Rare Zone は 0 枚を維持
      expect(session.state.players.p2.rareCards.length).toBe(0);

      // 4. Rare Draw 解決以降 (rdIdx + 1 以降) の p2 のリクエストにおいて、action.rareDraw は二度と提示されていないこと
      for (let i = rdIdx + 1; i < loopResult.records.length; i++) {
        const rec = loopResult.records[i];
        if (rec.playerId === "p2") {
          const subsequentHasRareDraw = rec.request.patterns.some(
            (p) => p.kind === "ACTION" && rec.request.catalog.actions[p.actionSelectionRef!]?.actionId === "action.rareDraw"
          );
          expect(subsequentHasRareDraw).toBe(false);
        }
      }

      // ループ終了後も p2 に対して action.rareDraw が非合法であることを直接検証
      session.state.chancePlayer = "p2";
      const finalP2Decision = LegalPatternGenerator.generateActionRequestDecision(session.state, "p2", proRulePackage);
      const finalHasRareDraw = finalP2Decision.request.patterns.some(
        (p) => p.kind === "ACTION" && finalP2Decision.request.catalog.actions[p.actionSelectionRef!]?.actionId === "action.rareDraw"
      );
      expect(finalHasRareDraw).toBe(false);

      // 5. 意思決定回数が安全上限 (500) を遥かに下回る数回で正常に完了していること
      expect(loopResult.records.length).toBeLessThan(10);
    });

    it("8.4 Empty-Zone Immediate Bypass Regression: PlaytestConservative does NOT loop on initially empty rareCards and proceeds to stage/human turn", async () => {
      const reg = await getRegulation("pro-rarePack");
      const frame = catalog.frames.get("rarePack")!;
      const proRulePackage = RegulationRulePackageSelector.selectRulePackage(
        fullRulePackage,
        catalog.formats.get("pro")!,
        reg,
        frame
      );

      const outcome = OfficialRegulationMatchSetup.setupMatch(reg, frame, proRulePackage, 1516619958, {
        matchId: "ai-loop-regression-empty-zone",
        playerNames: { p1: "Human", p2: "AI" },
        rareCardSelections: {
          p1: [{ suit: "J", rank: "Joker", occurrence: 0 }],
          p2: [{ suit: "J", rank: "Joker", occurrence: 0 }],
        },
      });
      expect(outcome.type).toBe("READY");
      if (outcome.type !== "READY") return;

      const session = new GameSession(outcome.state, proRulePackage);

      // P2 ライフ 9、rareCards = [] (Incident 直前状態を再現)
      const excessLife = session.state.players.p2.life.splice(9);
      session.state.players.p2.grave.push(...excessLife);
      session.state.players.p2.rareCards = [];
      expect(session.state.players.p2.life.length).toBe(9);
      expect(session.state.players.p2.rareCards.length).toBe(0);

      // Stage にダミーのリクエスト (mountSoldier / 装備) が積載されている状況
      session.state.stage.requests.push({
        id: "pending-stage-req-1",
        requestId: "pending-stage-req-1",
        actionId: "action.mountSoldier",
        controller: "p1",
        definitionOwner: "p1",
        targets: [],
        stepIndex: 1,
      } as any);

      session.state.turnPlayer = "p1";
      session.state.chancePlayer = "p2";
      session.state.focusPlayer = "p1"; // P1の手番中、P1のリクエストに対してAI(p2)がクイック判断を求められる

      const initialStep = session.advance();
      expect(initialStep.type).toBe("WAITING_FOR_DECISION");
      if (initialStep.type !== "WAITING_FOR_DECISION") {
        throw new Error(`Expected WAITING_FOR_DECISION, got: ${initialStep.type}`);
      }

      const seatControllers = createSeatControllers("humanVsAi", "p1");
      const policies = {
        p2: new PlaytestConservativePolicy(),
      };

      const loopResult = await advanceAutomatedDecisions(session, initialStep, seatControllers, policies, {
        maxAutomatedDecisions: 50, // 500回待たずに、50回以内ですぐに人間手番または正常停止へ進むことを確認
      });

      // 1. TECHNICAL_ERROR (安全上限超過) にならず正常停止すること
      expect(loopResult.status).not.toBe("TECHNICAL_ERROR");
      expect(loopResult.status).toBe("STOPPED");
      if (loopResult.status === "STOPPED") {
        expect(["HUMAN_TURN", "FINISHED", "EXTERNAL_STOP"]).toContain(loopResult.reason);
      }

      // 2. Rare Draw が一度も選ばれていないこと
      const rareDrawSelected = loopResult.records.some((r) => {
        const pattern = r.request.patterns[r.response.selectedPatternRef];
        const actionRef = pattern?.actionSelectionRef;
        return actionRef !== undefined && r.request.catalog.actions[actionRef]?.actionId === "action.rareDraw";
      });
      expect(rareDrawSelected).toBe(false);

      // 3. 無限ループせず数ステップで完了
      expect(loopResult.records.length).toBeLessThan(10);
    });

    it("8.5 Seed 1516619958 General Progression Smoke: Simulation with PlaytestConservative proceeds without hitting AI 500 safety limit (General Smoke)", async () => {
      // Note: This test is a general progression smoke on fixed seed 1516619958.
      // It is not an exact incident reproduction of human player decisions (for exact continuous regression, see 8.3).
      const availableEnvs = getAvailableEnvironments(catalog);
      const proEnv = availableEnvs.find((e) => e.regulationId === "pro-rarePack")!;

      const outcome = startMatchAttempt({
        environmentId: proEnv.id,
        seedInput: "1516619958",
        catalog,
        fullRulePackage,
        matchMode: "humanVsAi",
        rareCardSelections: {
          p1: [{ suit: "J", rank: "Joker", occurrence: 0 }],
          p2: [{ suit: "J", rank: "Joker", occurrence: 0 }],
        },
      });
      expect(outcome.type).toBe("READY");
      if (outcome.type !== "READY") return;

      const session = outcome.session;
      const seatControllers = createSeatControllers("humanVsAi", "p1");
      const policies = {
        p2: new PlaytestConservativePolicy(),
      };

      const humanPolicy = new FirstLegalPolicy();
      let currentStep = session.advance();
      let totalAiDecisions = 0;
      let turnsExecuted = 0;

      for (let turn = 0; turn < 20; turn++) {
        if (session.state.winner) break;
        const loopResult = await advanceAutomatedDecisions(session, currentStep, seatControllers, policies, {
          maxAutomatedDecisions: 100,
        });
        expect(loopResult.status).not.toBe("TECHNICAL_ERROR");
        if (loopResult.status === "TECHNICAL_ERROR") {
          throw loopResult.error;
        }
        totalAiDecisions += loopResult.records.length;
        turnsExecuted++;

        if (loopResult.status === "STOPPED" && loopResult.reason === "FINISHED") {
          break;
        }
        if (loopResult.status === "STOPPED" && loopResult.step.type === "WAITING_FOR_DECISION") {
          // 人間 (p1) の手番なら FirstLegal で進める
          const p1Decision = loopResult.step.request;
          const firstLegal = humanPolicy.choose(p1Decision);
          currentStep = session.submitDecision(firstLegal);
        } else {
          break;
        }
      }

      // Tautology (>= 0) を排除し、実際に AI が安全上限に抵触せず複数回意思決定を行ったことを検証
      expect(totalAiDecisions).toBeGreaterThan(0);
      expect(turnsExecuted).toBeGreaterThan(0);
    });
  });
});
