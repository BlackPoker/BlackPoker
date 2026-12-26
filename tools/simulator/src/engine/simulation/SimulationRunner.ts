import { GameSession, PatternInstantiationError } from "../session/GameSession";
import { PlayerKey } from "../../domain/decision/DecisionSource";
import { DecisionPolicy, PolicyDescriptor } from "./DecisionPolicy";
import { DecisionRequest } from "../../domain/decision/DecisionRequest";
import { CanonicalMatchLog } from "../../domain/log/CanonicalMatchLog";
import { StateHasher } from "./StateHasher";
import { withoutRepeats } from "./withoutRepeats";
import {
  SemanticDiagnosticOptions,
  SemanticDiagnosticResult,
  GameSessionSideState,
} from "../../domain/ai/SemanticDiagnosticTypes";
import { SemanticStallCycleDetector } from "../ai/SemanticStallCycleDetector";

import { generateLogicalPatternKey } from "../../domain/decision/LogicalPatternKey";
export { generateLogicalPatternKey };

/**
 * 各 DecisionRequest 時点で選択可能だった合法パターンの公開サマリー (Decision Trace v2)
 * ※ 生の秘密情報は含めず、カタログ参照 (refs) および決定論的 logicalPatternKey を保持します。
 */
export interface DecisionLegalPatternSummary {
  readonly patternRef: number;
  readonly logicalPatternKey: string;
  readonly kind: string;
  readonly actionId?: string;
  readonly actionSelectionRef?: number;
  readonly keyCardSelectionRef?: number;
  readonly keyUnitSelectionRef?: number;
  readonly costPaymentRef?: number;
  readonly targetSelectionRef?: number;
  readonly effectSelectionRef?: number;
  readonly orderSelectionRef?: number;
}

/**
 * シミュレーション中の意思決定ステップの Decision Trace v2 レコード
 */
export interface DecisionTraceRecord {
  readonly stepCount: number;
  /** 決定論的 Logical Decision ID (同一seed再実行で100%一致) */
  readonly logicalDecisionId: string;
  /** 実行時動的 Decision ID (GameSession / Canonical Match Log 照合用) */
  readonly runtimeDecisionId: string;
  readonly playerId: PlayerKey;
  readonly stateVersion: number;
  /** この意思決定直前の論理ゲーム状態のハッシュ値 (State Hash v3: "sh3-...") */
  readonly stateHash: string;
  /** 選択可能だった合法パターン一覧 (logicalPatternKey 付き) */
  readonly legalPatterns: readonly DecisionLegalPatternSummary[];
  /** 選択されたパターン番号 (インデックス) */
  readonly selectedPatternRef: number;
  /** 選択されたパターンの決定論的 Logical Key */
  readonly selectedLogicalPatternKey: string;
  /** 選択されたパターンの種別 ("ACTION", "PASS", "EFFECT_SELECTION" 等) */
  readonly selectedPatternKind: string;
  /** アクション種別 (該当する場合) */
  readonly actionId?: string;
  /** 意思決定を行った Policy のバージョン付き記述子 */
  readonly policyDescriptor: PolicyDescriptor;
  /** ストリーミング評価による意思決定かどうか */
  readonly isStreaming?: boolean;
  /** 合法パターンの論理総数 (ストリーミング時も正確な総数を保持) */
  readonly totalLegalPatternCount?: number;
  /** ストリーミング割り当て等のサマリー文字列 */
  readonly assignmentsSummary?: string;
}

/**
 * 意思決定トレースのコンテナ構造 (Decision Trace v2)
 */
export interface DecisionTrace {
  readonly decisionTraceVersion: number;
  readonly records: readonly DecisionTraceRecord[];
}

export interface SimulationResult {
  readonly completed: boolean;
  readonly totalDecisions: number;
  readonly turnCount: number;
  readonly winner?: string;
  readonly reason?: string;
  readonly finalState: any;
  /** Decision Trace フォーマットバージョン (常に 2) */
  readonly decisionTraceVersion: number;
  /** 各 Decision の決定履歴 (再現性・検証用) */
  readonly decisionTrace: readonly DecisionTraceRecord[];
  /** 終了時論理状態のハッシュ値 (State Hash v3: "sh3-...") */
  readonly finalStateHash?: string;
  /** ゲームセッションの公式ログ */
  readonly matchLog?: CanonicalMatchLog;
  /** 受動的診断集計結果 (enableSemanticDiagnostics 有効時のみ付与) */
  readonly semanticDiagnostics?: SemanticDiagnosticResult;
  /** ストリーミング合法手実体化失敗の発生回数 (テレメトリー実測値) */
  readonly instantiationFailures?: number;
}

export interface SimulationOptions {
  readonly maxDecisions?: number;
  /** 受動的 Semantic Stall / Cycle 診断を有効化するか (デフォルト: false) */
  readonly enableSemanticDiagnostics?: boolean;
  /** 受動的診断の詳細オプション */
  readonly semanticDiagnosticOptions?: SemanticDiagnosticOptions;
  readonly onStep?: (info: {
    stepCount: number;
    decisionPlayer: PlayerKey;
    actionSummary: string;
    record: DecisionTraceRecord;
    request?: Readonly<DecisionRequest>;
  }) => void;
}

/**
 * UIなしでゲームセッションを自動進行・対戦させるシミュレーション実行エンジン。
 * AI Policy には合法的観測情報 (DecisionRequest) のみを渡し、生 GameState は遮断します。
 */
export class SimulationRunner {
  public static readonly DECISION_TRACE_VERSION = 2;

  /**
   * 決定論的 Logical Decision ID を生成
   */
  private static generateLogicalDecisionId(
    stepCount: number,
    playerId: PlayerKey,
    stateVersion: number,
    stateHash: string
  ): string {
    const stepPad = String(stepCount).padStart(6, "0");
    const hashShort = stateHash.replace(/^sh\d+-/, "").slice(0, 8);
    return `d2-${stepPad}-${playerId}-v${stateVersion}-${hashShort}`;
  }

  static run(
    session: GameSession,
    policies: Record<string, DecisionPolicy>,
    options?: SimulationOptions
  ): SimulationResult {
    const maxDecisions = options?.maxDecisions ?? 500;
    let totalDecisions = 0;
    const decisionTrace: DecisionTraceRecord[] = [];
    const players: Record<string, DecisionPolicy> = {};

    // 受動的診断検出器 (options?.enableSemanticDiagnostics === true の場合のみインスタンス化)
    const detector = options?.enableSemanticDiagnostics
      ? new SemanticStallCycleDetector(options.semanticDiagnosticOptions)
      : undefined;

    while (totalDecisions < maxDecisions) {
      const step = session.advance();

      if (step.type === "FINISHED") {
        const finalStateHash = StateHasher.hash(session.state);
        return {
          completed: true,
          totalDecisions,
          turnCount: session.state.turnCount || 1,
          winner: step.result.winner,
          reason: step.result.reason,
          finalState: session.state,
          decisionTraceVersion: this.DECISION_TRACE_VERSION,
          decisionTrace,
          finalStateHash,
          matchLog: session.getMatchLog ? session.getMatchLog() : undefined,
          semanticDiagnostics: detector?.getResult(),
          instantiationFailures: session.instantiationFailuresCount ?? 0,
        };
      }

      if (step.type === "WAITING_FOR_DECISION") {
        const playerId = step.request.playerId as PlayerKey;
        if (!policies[playerId]) {
          throw new Error(`プレイヤー '${playerId}' に対する DecisionPolicy が設定されていません。`);
        }
        const policy = (players[playerId] ??= withoutRepeats(policies[playerId]));

        // =======================================================================
        // ★ CANONICAL DECISION SNAPSHOT (PRE_DECISION / DECISION_BOUNDARY) ★
        // WAITING_FOR_DECISION 到達直後、policy.choose 呼び出し前の単一時点で一括採取
        // =======================================================================
        if (detector) {
          const sideState: GameSessionSideState = {
            consecutivePassCount: session.passTracker.consecutivePassCount,
            continuation: session.continuation,
            resolvingRequest: session.resolvingRequest,
            resolvingContext: session.resolvingContext,
          };
          detector.preDecision(totalDecisions, session.state, sideState, step.request);
        }

        // 1. Decision 直前の Logical State Hash を算出 (State Hash v2)
        const currentStateHash = StateHasher.hash(session.state);

        const isStreaming = Boolean(
          step.request.blockAssignmentStream &&
          (!step.request.patterns || step.request.patterns.length === 0)
        );
        const totalLegalPatternCount = isStreaming
          ? step.request.blockAssignmentStream!.patternCount
          : (step.request.patterns || []).length;

        // 2. 選択可能な合法パターンサマリーを生成 (ストリーミング時は巨大展開を抑止し総数を記録)
        const legalPatterns: DecisionLegalPatternSummary[] = isStreaming ? [] : (step.request.patterns || []).map((p, idx) => {
          let actId: string | undefined;
          if (p.actionSelectionRef !== undefined) {
            actId = step.request.catalog?.actions?.[p.actionSelectionRef]?.actionId;
          }

          const logicalKey = generateLogicalPatternKey({
            kind: p.kind || "UNKNOWN",
            actionSelectionRef: p.actionSelectionRef,
            keyCardSelectionRef: p.keyCardSelectionRef,
            keyUnitSelectionRef: p.keyUnitSelectionRef,
            costPaymentRef: p.costPaymentRef,
            targetSelectionRef: p.targetSelectionRef,
            effectSelectionRef: p.effectSelectionRef,
            orderSelectionRef: p.orderSelectionRef,
          });

          return {
            patternRef: idx,
            logicalPatternKey: logicalKey,
            kind: p.kind || "UNKNOWN",
            actionId: actId,
            actionSelectionRef: p.actionSelectionRef,
            keyCardSelectionRef: p.keyCardSelectionRef,
            keyUnitSelectionRef: p.keyUnitSelectionRef,
            costPaymentRef: p.costPaymentRef,
            targetSelectionRef: p.targetSelectionRef,
            effectSelectionRef: p.effectSelectionRef,
            orderSelectionRef: p.orderSelectionRef,
          };
        });

        // 3. AI Policy には合法的観測情報 (step.request) のみを渡す (生 GameState は渡さない)
        const response = policy.choose(step.request);
        totalDecisions++;

        // 意思決定結果メタデータを直前の PRE_DECISION スナップショットに関連付け
        if (detector) {
          detector.recordDecision(response, step.request);
        }

        let selectedPatternKind = "UNKNOWN";
        let actionId: string | undefined;
        let selectedLogicalPatternKey = "streaming-block-assignment";
        let assignmentsSummary: string | undefined;

        if (isStreaming) {
          const stream = step.request.blockAssignmentStream!;
          selectedPatternKind = "EFFECT_SELECTION";
          actionId = "action.block";
          const assignments = stream.getAssignmentAt(response.selectedPatternRef);
          if (assignments) {
            assignmentsSummary = stream.createSummary(assignments);
            selectedLogicalPatternKey = `block-stream-${response.selectedPatternRef}-${assignmentsSummary}`;
          }
        } else {
          const selectedPat = step.request.patterns[response.selectedPatternRef];
          selectedPatternKind = selectedPat?.kind || "UNKNOWN";
          if (selectedPat?.actionSelectionRef !== undefined) {
            actionId = step.request.catalog?.actions?.[selectedPat.actionSelectionRef]?.actionId;
          }
          selectedLogicalPatternKey = generateLogicalPatternKey({
            kind: selectedPatternKind,
            actionSelectionRef: selectedPat?.actionSelectionRef,
            keyCardSelectionRef: selectedPat?.keyCardSelectionRef,
            keyUnitSelectionRef: selectedPat?.keyUnitSelectionRef,
            costPaymentRef: selectedPat?.costPaymentRef,
            targetSelectionRef: selectedPat?.targetSelectionRef,
            effectSelectionRef: selectedPat?.effectSelectionRef,
            orderSelectionRef: selectedPat?.orderSelectionRef,
          });
        }

        const logicalDecisionId = this.generateLogicalDecisionId(
          totalDecisions,
          playerId,
          response.stateVersion,
          currentStateHash
        );

        const stepRecord: DecisionTraceRecord = {
          stepCount: totalDecisions,
          logicalDecisionId,
          runtimeDecisionId: response.decisionId,
          playerId,
          stateVersion: response.stateVersion,
          stateHash: currentStateHash,
          legalPatterns,
          selectedPatternRef: response.selectedPatternRef,
          selectedLogicalPatternKey,
          selectedPatternKind,
          actionId,
          policyDescriptor: policy.descriptor,
          isStreaming,
          totalLegalPatternCount,
          assignmentsSummary,
        };

        decisionTrace.push(stepRecord);

        if (options?.onStep) {
          let summary = "PASS";
          if (isStreaming) {
            summary = assignmentsSummary ? `action.block (${assignmentsSummary})` : "action.block (streaming)";
          } else if (actionId) {
            summary = actionId;
          } else if (selectedPatternKind === "EFFECT_SELECTION") {
            summary = "EFFECT_SELECTION";
          } else if (selectedPatternKind === "ORDER_SELECTION") {
            summary = "ORDER_SELECTION";
          }
          options.onStep({
            stepCount: totalDecisions,
            decisionPlayer: playerId,
            actionSummary: summary,
            record: stepRecord,
            request: step.request,
          });
        }

        session.submitDecision(response);
      }
    }

    const finalStateHash = StateHasher.hash(session.state);
    return {
      completed: false,
      totalDecisions,
      turnCount: session.state.turnCount || 1,
      reason: `最大判断回数 (${maxDecisions}) に到達しました。`,
      finalState: session.state,
      decisionTraceVersion: this.DECISION_TRACE_VERSION,
      decisionTrace,
      finalStateHash,
      matchLog: session.getMatchLog ? session.getMatchLog() : undefined,
      semanticDiagnostics: detector?.getResult(),
      instantiationFailures: session.instantiationFailuresCount ?? 0,
    };
  }
}
