import { DecisionRequest } from "../../domain/decision/DecisionRequest";
import { DecisionResponse } from "../../domain/decision/DecisionResponse";
import { TargetSelection, EffectSelection } from "../../domain/decision/DecisionCatalog";
import { LegalPattern } from "../../domain/decision/LegalPattern";
import { PlayerKey, RequestRef, RULE_SYSTEM_CHANCE } from "../../domain/decision/DecisionSource";
import { ActionRequest, RulePackage } from "../../domain/rules/RulePackage";
import { CommandRegistry } from "../rules/CommandRegistry";
import { LegalPatternGenerator } from "../decision/LegalPatternGenerator";
import { PatternExecutor } from "../decision/PatternExecutor";
import { CoreFlowCoordinator, CoreFlowEvent } from "./CoreFlowCoordinator";
import { PassTracker } from "./PassTracker";
import { TriggerProcessingCoordinator } from "../rules/TriggerProcessingCoordinator";
import { createTriggerOrderRequest } from "../rules/triggerOrder";
import { MatchLogRecorder, MatchLogRecorderOptions } from "../log/MatchLogRecorder";
import { describePendingTargets } from "../log/targetUnitLog";
import { CanonicalMatchLog } from "../../domain/log/CanonicalMatchLog";
import {
  GameSessionSnapshot,
  GameSessionSnapshotSessionData,
} from "../../domain/session/GameSessionSnapshot";
import { GameSessionSnapshotCodec } from "./GameSessionSnapshotCodec";
import { GraveTopCoordinator } from "../rules/GraveTopCoordinator";
import { advanceOpening, applyOpeningSelection } from "./setup/OpeningCoordinator";
import { findPlacedUnit } from "../rules/unitLookup";
import { hasUnitLabel, isLegalBlockerCandidate } from "../rules/characterUtils";
import { PatternInstantiationError } from "../../domain/decision/PatternInstantiationError";

export { PatternInstantiationError };

/**
 * 通常/即時リクエストの効果実行完了後、残存キーカード同時墓地移動に伴う墓地TOP選択待ちを表すステップID
 */
export const REQUEST_KEY_CARD_FINALIZATION_STEP_ID = "requestKeyCardFinalization";

/**
 * キャンセル済みリクエストの残存キーカード同時墓地移動に伴う墓地TOP選択待ちを表すステップID
 */
export const CANCELLED_REQUEST_KEY_CARD_FINALIZATION_STEP_ID = "cancelledRequestKeyCardFinalization";

/**
 * 将来の効果解決中断・再開用コンティニュエーション型
 */
export interface EffectContinuation {
  readonly sourceRequestId: RequestRef;
  readonly effectPath: readonly number[];
  readonly effectStepId: string;
  readonly selectionId: string;
  readonly finalizationOptions?: {
    readonly effectExecuted: boolean;
    readonly reason?: string;
    readonly detail?: string;
  };
}

/**
 * 将来の効果解決結果型
 */
export type EffectExecutionResult =
  | {
      readonly type: "COMPLETED";
    }
  | {
      readonly type: "WAITING_FOR_DECISION";
      readonly request: DecisionRequest;
      readonly continuation: EffectContinuation;
    };

export interface GameResult {
  readonly winner?: PlayerKey;
  readonly reason: string;
}

export type GameSessionStep =
  | {
      readonly type: "PROGRESSED";
      readonly events?: readonly CoreFlowEvent[];
    }
  | {
      readonly type: "WAITING_FOR_DECISION";
      readonly request: DecisionRequest;
      readonly lastEvent?: CoreFlowEvent;
    }
  | {
      readonly type: "FINISHED";
      readonly result: GameResult;
    };

/**
 * ゲームの進行と判断の待機・適用を管理するセッションマネージャー。
 */
export class GameSession {
  public state: any;
  public rulePackage: RulePackage;
  public registry: CommandRegistry;
  public matchId: string;
  public readonly matchSeed?: number;
  public pendingDecision?: DecisionRequest;
  public continuation?: EffectContinuation;
  public resolvingRequest?: any;
  public resolvingContext?: any;
  public passTracker: PassTracker;
  public logRecorder: MatchLogRecorder;
  /** ストリーミング合法手の実体化失敗回数（テレメトリー実測用） */
  public instantiationFailuresCount = 0;
  private triggerCoordinator: TriggerProcessingCoordinator;
  private matchStartedRecorded = false;
  private lastRecordedTurnPlayer?: string;
  /**
   * コアフロー[12]〜[13]において、全員パス成立後にステージ最上段を1件解決すべき状態かどうかを表す内部フラグ。
   * 1件の解決が開始された時点で false になり、その解決および誘発チェック[5]が完了するまで
   * state.chancePlayer === "system" は維持されますが、2件目以降のステージリクエストは自動解決されません。
   */
  private stageTopResolutionPending = false;
  /**
   * コアフロー[4]〜[10]において、直接リクエストされたアクションの解決および誘発チェック[5]が完了した直後に
   * フォーカスを設定すべきリクエスト実行プレイヤー。
   */
  private pendingDirectFocusPlayer?: PlayerKey;
  /**
   * コアフロー[4]の後、コストで誘発したものの処理[5]が終わるのを待っている、直接リクエスト。
   * 終わったら、解決[7]か、ステージへの追加[9]をする。
   */
  private heldRequest?: ActionRequest;
  /**
   * アクションの解決が終わり、勝敗判定[8]がまだかどうか。解決[7][13]が終わった所で立て、判定したら下ろす。
   * コストの支払い[4]では立てないので、最後のライフを払っても、解決が終わるまで負けにならない。
   * 始めは立てておく（ライフが0枚の盤面から始めたら、すぐに決着する）。
   */
  private winLoseCheckDue = true;

  /** 誘発したものの処理を待っている直接リクエスト。画面に出すために読むだけで、ここからは変えない */
  public get waitingRequest(): Readonly<ActionRequest> | undefined {
    return this.heldRequest;
  }

  public get stateVersion(): number {
    return this.state.stateVersion ?? this.state.version ?? 1;
  }

  public set stateVersion(v: number) {
    this.state.stateVersion = v;
    this.state.version = v;
  }

  constructor(
    state: any,
    rulePackage: RulePackage,
    options?: {
      matchId?: string;
      matchSeed?: number;
      registry?: CommandRegistry;
      passTracker?: PassTracker;
      logRecorder?: MatchLogRecorder;
      logOptions?: MatchLogRecorderOptions;
    }
  ) {
    this.state = state;
    if (this.state.stateVersion === undefined) {
      this.state.stateVersion = this.state.version || 1;
    }
    // ゲーム開始時の3要素（手番・チャンス・フォーカス）整合化（コアフロー[1]）
    if (this.state.turnPlayer && !this.state.focusPlayer) {
      this.state.focusPlayer =
        this.state.chancePlayer && this.state.chancePlayer !== RULE_SYSTEM_CHANCE
          ? this.state.chancePlayer
          : this.state.turnPlayer;
    }
    this.rulePackage = rulePackage;
    this.registry = options?.registry || new CommandRegistry();
    this.matchSeed = options?.matchSeed ?? (this.state as any)?.matchSeed;
    this.registry.setMatchSeed(this.matchSeed);
    this.matchId = options?.matchId || `match-${Date.now()}`;
    this.passTracker = options?.passTracker || new PassTracker();
    this.triggerCoordinator = new TriggerProcessingCoordinator();

    this.logRecorder =
      options?.logRecorder ||
      new MatchLogRecorder({
        matchId: this.matchId,
        rulesVersion: this.rulePackage?.version,
        rulePackageRef: this.rulePackage?.id,
        ...(options?.logOptions || {}),
      });

    this.registry.logRecorder = this.logRecorder;
  }

  /**
   * 現在の CanonicalMatchLog を取得
   */
  getMatchLog(): CanonicalMatchLog {
    return this.logRecorder.getMatchLog();
  }

  /**
   * Snapshot コーデック用の内部セッション状態 DTO をエクスポート (Encapsulation 準拠)
   */
  exportSnapshotSessionData(): GameSessionSnapshotSessionData {
    let resolvingContextData = undefined;
    if (this.resolvingContext) {
      resolvingContextData = {
        playerKey: this.resolvingContext.playerKey,
        keyCardIds: this.resolvingContext.keyCards?.map((c: any) => c.id),
        keyCards: this.resolvingContext.keyCards
          ? JSON.parse(JSON.stringify(this.resolvingContext.keyCards))
          : undefined,
        targetComponent: this.resolvingContext.targetComponent
          ? JSON.parse(JSON.stringify(this.resolvingContext.targetComponent))
          : undefined,
        targetRequest: this.resolvingContext.targetRequest
          ? JSON.parse(JSON.stringify(this.resolvingContext.targetRequest))
          : undefined,
        targetPlayerKey: this.resolvingContext.targetPlayerKey,
        selections: this.resolvingContext.selections
          ? JSON.parse(JSON.stringify(this.resolvingContext.selections))
          : undefined,
        results: this.resolvingContext.results ? JSON.parse(JSON.stringify(this.resolvingContext.results)) : undefined,
        sourceEvent: this.resolvingContext.sourceEvent
          ? JSON.parse(JSON.stringify(this.resolvingContext.sourceEvent))
          : undefined,
        currentActionId: this.resolvingContext.currentAction?.id,
        currentRequestId: this.resolvingContext.currentRequest?.id,
      };
    }

    let resolvingRequestCopy = undefined;
    if (this.resolvingRequest) {
      resolvingRequestCopy = JSON.parse(JSON.stringify(this.resolvingRequest));
      if (resolvingRequestCopy.action) {
        delete resolvingRequestCopy.action;
      }
    }

    return {
      matchSeed: this.matchSeed,
      consecutivePassCount: this.passTracker.consecutivePassCount,
      pendingDecision: this.pendingDecision
        ? JSON.parse(JSON.stringify(this.pendingDecision))
        : undefined,
      continuation: this.continuation
        ? JSON.parse(JSON.stringify(this.continuation))
        : undefined,
      resolvingRequest: resolvingRequestCopy,
      resolvingContext: resolvingContextData,
      matchStartedRecorded: this.matchStartedRecorded,
      lastRecordedTurnPlayer: this.lastRecordedTurnPlayer,
      pendingDirectFocusPlayer: this.pendingDirectFocusPlayer,
      heldRequest: this.heldRequest ? JSON.parse(JSON.stringify({ ...this.heldRequest, action: undefined })) : undefined,
      winLoseCheckDue: this.winLoseCheckDue,
    };
  }

  /**
   * Snapshot コーデック用の内部セッション状態 DTO をインポート (Encapsulation 準拠)
   */
  importSnapshotSessionData(data: GameSessionSnapshotSessionData): void {
    this.matchStartedRecorded = data.matchStartedRecorded;
    this.lastRecordedTurnPlayer = data.lastRecordedTurnPlayer;
    this.pendingDirectFocusPlayer = data.pendingDirectFocusPlayer as PlayerKey | undefined;
    const { heldRequest } = data;
    this.heldRequest = heldRequest && {
      ...JSON.parse(JSON.stringify(heldRequest)),
      action: this.rulePackage.actions.find((a) => a.id === heldRequest.actionId),
    };
    // この項目のない前の版の保存では、いつでも判定していた
    this.winLoseCheckDue = data.winLoseCheckDue ?? true;

    if (data.pendingDecision) {
      this.pendingDecision = JSON.parse(JSON.stringify(data.pendingDecision));
    }

    if (data.continuation) {
      this.continuation = JSON.parse(JSON.stringify(data.continuation));
    }

    // resolvingRequest の復元 (GameState 内の Request と同一参照を優先)
    if (data.resolvingRequest) {
      const reqData = data.resolvingRequest;
      let matchedReq: any = undefined;

      if (this.state.stage?.requests) {
        matchedReq = this.state.stage.requests.find((r: any) => r.id === reqData.id);
      }
      if (!matchedReq && this.state.requestBuffer?.requests) {
        matchedReq = this.state.requestBuffer.requests.find((r: any) => r.id === reqData.id);
      }

      if (matchedReq) {
        if (reqData.actionId && !matchedReq.action) {
          matchedReq.action = this.rulePackage.actions.find((a) => a.id === reqData.actionId);
        }
        this.resolvingRequest = matchedReq;
      } else {
        const reqCopy = JSON.parse(JSON.stringify(reqData));
        if (reqCopy.actionId) {
          reqCopy.action = this.rulePackage.actions.find((a) => a.id === reqCopy.actionId);
        }
        this.resolvingRequest = reqCopy;
      }
    }

    // resolvingContext の再構築
    if (data.resolvingContext) {
      const ctxData = data.resolvingContext;
      const currentAction = ctxData.currentActionId
        ? this.rulePackage.actions.find((a) => a.id === ctxData.currentActionId)
        : this.resolvingRequest?.action;

      // 対象は、保存した写しではなく、復元した盤面にある実物を指す。写しのままだと、続きの効果（対象変更など）が写しだけを変えてしまう。
      // もう盤面にない対象だけは、写しを使う
      const { targetRequest, targetComponent } = ctxData;
      const liveTargetRequest = targetRequest && this.state.stage?.requests?.find((r: any) => r.id === targetRequest.id);
      const liveTargetUnit = findPlacedUnit(this.state, targetComponent?.unitId)?.unit;

      this.resolvingContext = {
        state: this.state,
        actions: this.rulePackage.actions,
        components: this.rulePackage.components,
        playerKey: ctxData.playerKey,
        keyCards: ctxData.keyCards ? JSON.parse(JSON.stringify(ctxData.keyCards)) : undefined,
        keyCard: ctxData.keyCards && ctxData.keyCards.length > 0 ? ctxData.keyCards[0] : undefined,
        targetComponent: liveTargetUnit ?? (targetComponent ? JSON.parse(JSON.stringify(targetComponent)) : undefined),
        targetRequest: liveTargetRequest ?? (targetRequest ? JSON.parse(JSON.stringify(targetRequest)) : undefined),
        targetPlayerKey: ctxData.targetPlayerKey,
        selections: ctxData.selections ? JSON.parse(JSON.stringify(ctxData.selections)) : undefined,
        results: ctxData.results ? JSON.parse(JSON.stringify(ctxData.results)) : undefined,
        sourceEvent: ctxData.sourceEvent ? JSON.parse(JSON.stringify(ctxData.sourceEvent)) : undefined,
        currentAction,
        currentRequest: this.resolvingRequest,
        logRecorder: this.logRecorder,
        matchSeed: this.matchSeed,
      };
    }

    this.rehydratePendingDecisionStream();
  }

  /**
   * 判断要求イベント (decision.requested) を CanonicalMatchLog へ一元記録
   */
  private recordDecisionRequested(decision: DecisionRequest): void {
    const isStreaming = !!(
      decision.blockAssignmentStream &&
      (!decision.patterns || decision.patterns.length === 0)
    );
    const legalPatternCount = isStreaming
      ? decision.blockAssignmentStream!.patternCount
      : (decision.patterns?.length ?? 0);

    this.logRecorder.record({
      type: "decision.requested",
      stateVersion: this.stateVersion,
      decisionId: decision.decisionId,
      playerId: decision.playerId,
      source: decision.source.type,
      requestId: (decision.source as any).requestId,
      legalPatternCount,
      legalPatternRefs: isStreaming ? undefined : decision.patterns.map((_, i) => i),
      isStreaming: isStreaming ? true : undefined,
    });
  }

  /**
   * Snapshot 復元後に、JSONシリアライズできないストリーミングプロバイダを盤面状態と識別情報から再構築
   */
  public rehydratePendingDecisionStream(): void {
    if (!this.pendingDecision) return;

    const isBlockAssignmentResolution =
      this.pendingDecision.source.type === "EFFECT_RESOLUTION" &&
      (this.pendingDecision.source as any).sourceActionId === "action.block";

    const isStreamingRequest =
      !!this.pendingDecision.blockAssignmentStreamMeta ||
      (isBlockAssignmentResolution && (!this.pendingDecision.patterns || this.pendingDecision.patterns.length === 0));

    if (!isStreamingRequest) {
      return;
    }

    const meta = this.pendingDecision.blockAssignmentStreamMeta;
    // メタデータ欠落時の自動推測復元は原則禁止 (Fail-Closed)
    if (!meta) {
      throw new Error(
        "rehydratePendingDecisionStream: ストリーミング判断要求に blockAssignmentStreamMeta が存在しません。自動推測による復元は禁止されています。"
      );
    }

    // patternCount の厳格なバリデーション (必須化: 欠落・null・NaN・非安全整数・負数はFAIL)
    if (
      meta.patternCount === undefined ||
      meta.patternCount === null ||
      typeof meta.patternCount !== "number" ||
      Number.isNaN(meta.patternCount) ||
      !Number.isSafeInteger(meta.patternCount) ||
      meta.patternCount < 0
    ) {
      throw new Error(
        `rehydratePendingDecisionStream: blockAssignmentStreamMeta.patternCount が不正または欠落しています: ${String(meta.patternCount)}`
      );
    }

    // 重複IDや不正なIDの検証
    if (!Array.isArray(meta.attackerUnitIds) || !Array.isArray(meta.candidateBlockerUnitIds)) {
      throw new Error("rehydratePendingDecisionStream: attackerUnitIds または candidateBlockerUnitIds が配列ではありません。");
    }
    if (meta.attackerUnitIds.length === 0) {
      throw new Error("rehydratePendingDecisionStream: attackerUnitIds が空です。");
    }
    for (const id of meta.attackerUnitIds) {
      if (!id || typeof id !== "string") {
        throw new Error(`rehydratePendingDecisionStream: 不正な attackerUnitId: ${String(id)}`);
      }
    }
    for (const id of meta.candidateBlockerUnitIds) {
      if (!id || typeof id !== "string") {
        throw new Error(`rehydratePendingDecisionStream: 不正な candidateBlockerUnitId: ${String(id)}`);
      }
    }

    if (new Set(meta.attackerUnitIds).size !== meta.attackerUnitIds.length) {
      throw new Error("rehydratePendingDecisionStream: attackerUnitIds に重複が含まれています。");
    }
    if (new Set(meta.candidateBlockerUnitIds).size !== meta.candidateBlockerUnitIds.length) {
      throw new Error("rehydratePendingDecisionStream: candidateBlockerUnitIds に重複が含まれています。");
    }
    for (const id of meta.attackerUnitIds) {
      if (meta.candidateBlockerUnitIds.includes(id)) {
        throw new Error(`rehydratePendingDecisionStream: 攻撃ユニットとブロッカー候補に同一ユニットID (${id}) が含まれています。`);
      }
    }

    // ユニットの存在・所属プレイヤー・配置領域・資格の検証
    const defenderPlayerKey = this.pendingDecision.playerId;
    const attackerPlayerKey = defenderPlayerKey === "p1" ? "p2" : "p1";

    const attackerField = this.state.players?.[attackerPlayerKey]?.field || [];
    const defenderField = this.state.players?.[defenderPlayerKey]?.field || [];

    // === 正規のブロック候補生成契約に基づく期待リストの盤面導出と順序照合 ===
    // 1. 正規の攻撃ユニット導出 (attackerField 内の role: attacker かつ targetDefender を配列順序で抽出)
    const canonicalAttackers = attackerField.filter((u: any) => {
      const isAttackerRole = u.battle?.role === "attacker";
      const isTargetDefender = !u.battle?.targetPlayerKey || u.battle.targetPlayerKey === defenderPlayerKey;
      return isAttackerRole && isTargetDefender;
    });
    const canonicalAttackerIds = canonicalAttackers.map((u: any) => u.unitId ?? u.id);

    if (canonicalAttackerIds.length !== meta.attackerUnitIds.length) {
      throw new Error(
        `rehydratePendingDecisionStream: 攻撃ユニット数が盤面導出結果と一致しません。保存値=${meta.attackerUnitIds.length}, 期待値=${canonicalAttackerIds.length}`
      );
    }
    for (let i = 0; i < canonicalAttackerIds.length; i++) {
      if (meta.attackerUnitIds[i] !== canonicalAttackerIds[i]) {
        throw new Error(
          `rehydratePendingDecisionStream: 攻撃ユニットの順序またはIDが盤面導出結果と一致しません。index ${i}: 保存値='${meta.attackerUnitIds[i]}', 期待値='${canonicalAttackerIds[i]}'`
        );
      }
    }

    // 2. 正規のブロッカー候補導出 (defenderField 内の charge状態・character・防御ラベル適格ユニットを配列順序で抽出)
    const canonicalBlockers = defenderField.filter((u: any) =>
      isLegalBlockerCandidate(u, this.rulePackage.components)
    );
    const canonicalBlockerIds = canonicalBlockers.map((u: any) => u.unitId ?? u.id);

    if (canonicalBlockerIds.length !== meta.candidateBlockerUnitIds.length) {
      throw new Error(
        `rehydratePendingDecisionStream: ブロッカー候補数が盤面導出結果と一致しません。保存値=${meta.candidateBlockerUnitIds.length}, 期待値=${canonicalBlockerIds.length}`
      );
    }
    for (let i = 0; i < canonicalBlockerIds.length; i++) {
      if (meta.candidateBlockerUnitIds[i] !== canonicalBlockerIds[i]) {
        throw new Error(
          `rehydratePendingDecisionStream: ブロッカー候補の順序またはIDが盤面導出結果と一致しません。index ${i}: 保存値='${meta.candidateBlockerUnitIds[i]}', 期待値='${canonicalBlockerIds[i]}'`
        );
      }
    }

    const attackers = canonicalAttackers;
    const candidates = canonicalBlockers;

    // ストリーミングプロバイダの再構築
    const provider = LegalPatternGenerator.createBlockAssignmentStreamProvider(
      attackers,
      candidates,
      this.rulePackage.components
    );

    // 合法手総数の一致検証 (不一致時は Fail-Closed)
    if (provider.patternCount !== meta.patternCount) {
      throw new Error(
        `rehydratePendingDecisionStream: 合法手総数の不一致を検出しました。保存値: ${meta.patternCount}, 再構築値: ${provider.patternCount}`
      );
    }

    (this.pendingDecision as any).blockAssignmentStream = provider;
  }

  /**
   * 現在のセッションから JSON-safe な Snapshot DTO を生成
   */
  createSnapshot(): GameSessionSnapshot {
    return GameSessionSnapshotCodec.capture(this);
  }

  /**
   * Snapshot DTO と RulePackage から GameSession を復元 (Resume)
   */
  static fromSnapshot(snapshot: GameSessionSnapshot, rulePackage: RulePackage): GameSession {
    return GameSessionSnapshotCodec.restore(snapshot, rulePackage);
  }

  /**
   * ゲームを自動的に進め、プレイヤーの判断が必要な場合は WAITING_FOR_DECISION を返します。
   */
  advance(): GameSessionStep {
    return this.advanceFrom();
  }

  /** chosenTriggerId は、誘発を処理する順番を聞かれて（TRIGGER_ORDER）選んだもの */
  private advanceFrom(chosenTriggerId?: string): GameSessionStep {
    // 0. マッチ開始イベント（初回のみ・コアフロー[1]）
    if (!this.matchStartedRecorded) {
      this.matchStartedRecorded = true;
      const initialTurnPlayer: PlayerKey = this.state.turnPlayer || "p1";
      const initialChancePlayer: PlayerKey =
        this.state.chancePlayer && this.state.chancePlayer !== RULE_SYSTEM_CHANCE
          ? this.state.chancePlayer
          : initialTurnPlayer;
      if (!this.state.focusPlayer) {
        this.state.focusPlayer = initialChancePlayer;
      }
      const initialFocusPlayer: PlayerKey = this.state.focusPlayer;
      this.lastRecordedTurnPlayer = initialTurnPlayer;
      this.logRecorder.record({
        type: "match.started",
        stateVersion: this.stateVersion,
        matchId: this.matchId,
        turnPlayer: initialTurnPlayer,
        chancePlayer: initialChancePlayer,
        focusPlayer: initialFocusPlayer,
        initialPlayers: Object.keys(this.state.players || {}),
      });
    }

    // 0.5. すでに待機中の判断がある場合はそれを返す（勝敗判定より優先）
    if (this.pendingDecision) {
      return {
        type: "WAITING_FOR_DECISION",
        request: this.pendingDecision,
      };
    }

    // 0.55. まだ始まっていない（エクストラで、先攻から順に兵士と切札を表にしている途中）。全員が終わると、ゲームが始まる
    if (this.state.pendingOpening) {
      const request = advanceOpening(this.state, this.openingContext());
      if (request) {
        this.pendingDecision = request;
        this.recordDecisionRequested(request);
        return { type: "WAITING_FOR_DECISION", request };
      }
    }

    // 0.6. 保留中のGrave TOP選択がある場合はそれを要求（勝敗判定より優先）
    if (this.state.pendingGraveTopSelections && this.state.pendingGraveTopSelections.length > 0) {
      const nextPending = this.state.pendingGraveTopSelections[0];
      this.pendingDecision = GraveTopCoordinator.createDecisionRequest(
        this.state,
        nextPending,
        {
          stateVersion: this.stateVersion,
          matchId: this.matchId,
          components: this.rulePackage.components,
        }
      );
      this.recordDecisionRequested(this.pendingDecision);
      return {
        type: "WAITING_FOR_DECISION",
        request: this.pendingDecision,
      };
    }

    // 1. [8] 勝敗判定（即時アクションか、判断で止まっていたアクションの解決が終わっているとき）
    const finished = this.judgeWinLose();
    if (finished) return finished;

    // 2. 全員パス成立時（[12]〜[13]）の自動処理（ステージ最上段を1件だけ解決）
    let stageResolveEvent: CoreFlowEvent | null = null;
    if (this.stageTopResolutionPending) {
      this.stageTopResolutionPending = false;
      stageResolveEvent = CoreFlowCoordinator.tryResolveStageTop(
        this.state,
        this.rulePackage,
        this.registry,
        this.passTracker,
        2,
        { deferChanceReturnToStep2: true }
      );
    }

    if (stageResolveEvent) {
      if (stageResolveEvent.type === "STAGE_RESOLUTION_INTERRUPTED") {
        // 効果解決途中で判断が必要になったため待機（state.chancePlayer === "system" を維持）
        this.pendingDecision = stageResolveEvent.decisionRequest;
        this.continuation = stageResolveEvent.continuation;
        this.resolvingRequest = stageResolveEvent.actionRequest;
        this.resolvingContext = stageResolveEvent.context;

        this.recordDecisionRequested(this.pendingDecision);

        return {
          type: "WAITING_FOR_DECISION",
          request: this.pendingDecision,
        };
      }
      this.winLoseCheckDue = true;

      // 解決後のGrave TOP選択Pendingが存在する場合はそちらを要求（勝敗判定・後続行動より優先）
      if (this.state.pendingGraveTopSelections && this.state.pendingGraveTopSelections.length > 0) {
        const nextPending = this.state.pendingGraveTopSelections[0];
        this.pendingDecision = GraveTopCoordinator.createDecisionRequest(
          this.state,
          nextPending,
          {
            stateVersion: this.stateVersion,
            matchId: this.matchId,
            components: this.rulePackage.components,
          }
        );
        this.recordDecisionRequested(this.pendingDecision);
        return {
          type: "WAITING_FOR_DECISION",
          request: this.pendingDecision,
        };
      }

      // [8] 解決後の勝敗判定
      const finishedAfterStage = this.judgeWinLose();
      if (finishedAfterStage) return finishedAfterStage;
    }

    // 3. 誘発リクエストバッファの処理（コアフロー[5]：公式ルール第9.2版 誘発チェックフロー）
    // ※ 誘発チェックの内部ではチャンス・フォーカスを変更しない（initialChance による上書きは廃止）
    // ※ 即時誘発は1件解決するごとに勝敗を判定し、決着したら残りの誘発は処理しない（[5-D-5]）
    const triggerResult = this.triggerCoordinator.processPendingTriggers(
      this.state,
      this.rulePackage,
      this.registry,
      { isGameFinished: () => this.checkGameFinished() !== null, asksOrder: true, chosenTriggerId }
    );

    // 3.1. 即時誘発の解決が、効果の途中の選択や墓地TOP選択で止まった場合（最優先で意思決定待機へ遷移）
    // 続きは、ほかのアクションと同じく submitDecision の resumeRequest で進める
    if (triggerResult.interruptedImmediateResolution) {
      const interrupted = triggerResult.interruptedImmediateResolution;
      this.resolvingRequest = interrupted.request;
      this.resolvingContext = interrupted.context;
      this.continuation = interrupted.continuation;
      this.pendingDecision = interrupted.decisionRequest;
      this.recordDecisionRequested(this.pendingDecision);
      return {
        type: "WAITING_FOR_DECISION",
        request: this.pendingDecision,
      };
    }

    if (triggerResult.immediateResolvedCount > 0) {
      this.winLoseCheckDue = true;
      const finishedAfterTrigger = this.judgeWinLose();
      if (finishedAfterTrigger) return finishedAfterTrigger;
    }

    // 3.12. コアフロー[5-D-2]: 同じ人の、同じスピードとタイミングの誘発が2つ以上あれば、次に処理するものを選んでもらう
    if (triggerResult.orderChoices) {
      this.pendingDecision = createTriggerOrderRequest(this.state, triggerResult.orderChoices, {
        stateVersion: this.stateVersion,
        matchId: this.matchId,
        components: this.rulePackage.components,
      });
      this.recordDecisionRequested(this.pendingDecision);
      return { type: "WAITING_FOR_DECISION", request: this.pendingDecision };
    }

    // 3.15. コアフロー[6]・[7]・[9]: コストで誘発したものの処理を待っていた直接リクエストを進め、もう一度[8]・[5]へ
    if (this.heldRequest) {
      const held = this.heldRequest;
      this.heldRequest = undefined;
      return this.applyFlowEvent(CoreFlowCoordinator.performRequest(held, this.state, this.rulePackage, this.registry), held.controller as PlayerKey);
    }

    // 3.2. コアフロー[10]: 直接リクエストおよびその誘発チェック[5]が完了した時点で、
    // フォーカスをリクエスト実行プレイヤーに設定する
    if (this.pendingDirectFocusPlayer) {
      const prevFocus = this.state.focusPlayer;
      const nextFocus = this.pendingDirectFocusPlayer;
      this.state.focusPlayer = nextFocus;
      this.pendingDirectFocusPlayer = undefined;
      if (prevFocus && prevFocus !== nextFocus) {
        this.logRecorder.record({
          type: "focus.changed",
          stateVersion: this.stateVersion,
          fromFocusPlayer: prevFocus,
          toFocusPlayer: nextFocus,
          reason: "directRequest",
        });
      }
    }

    // 3.3. コアフロー[2] チャンスの確認と移動:
    // 「プレイヤーにチャンスがない（ルールシステム "system" 等）」または「ステージが空」の場合、
    // チャンスとフォーカスをターンプレイヤーに移動する。それ以外の場合は維持する。
    const isSystemOrNoPlayerChance =
      !this.state.chancePlayer || this.state.chancePlayer === RULE_SYSTEM_CHANCE;
    const isStageEmpty =
      !this.state.stage?.requests || this.state.stage.requests.length === 0;

    if (isSystemOrNoPlayerChance || isStageEmpty) {
      const prevChance = this.state.chancePlayer;
      const prevFocus = this.state.focusPlayer;
      const turnPlayer: PlayerKey = this.state.turnPlayer || "p1";
      const transitionReason =
        prevChance === RULE_SYSTEM_CHANCE ? "stageTopResolved" : "stageEmpty";
      this.state.chancePlayer = turnPlayer;
      this.state.focusPlayer = turnPlayer;

      if (prevChance && prevChance !== turnPlayer) {
        this.logRecorder.record({
          type: "chance.changed",
          stateVersion: this.stateVersion,
          fromChancePlayer: prevChance,
          toChancePlayer: turnPlayer,
          reason: transitionReason,
        });
      }
      if (prevFocus && prevFocus !== turnPlayer) {
        this.logRecorder.record({
          type: "focus.changed",
          stateVersion: this.stateVersion,
          fromFocusPlayer: prevFocus,
          toFocusPlayer: turnPlayer,
          reason: transitionReason,
        });
      }
    } else if (!this.state.focusPlayer) {
      this.state.focusPlayer = this.state.turnPlayer || "p1";
    }

    // 4. 現在のチャンスプレイヤーの判断要求を生成（コアフロー[3]）
    const chancePlayer: PlayerKey =
      this.state.chancePlayer && this.state.chancePlayer !== RULE_SYSTEM_CHANCE
        ? this.state.chancePlayer
        : this.state.turnPlayer || "p1";
    const { request } = LegalPatternGenerator.generateActionRequestDecision(
      this.state,
      chancePlayer,
      this.rulePackage,
      {
        stateVersion: this.stateVersion,
        matchId: this.matchId,
        includePass: true,
      }
    );

    if (request.patterns.length > 0) {
      this.pendingDecision = request;
      this.recordDecisionRequested(request);

      return {
        type: "WAITING_FOR_DECISION",
        request,
        lastEvent: stageResolveEvent || undefined,
      };
    }

    return {
      type: "PROGRESSED",
      events: stageResolveEvent ? [stageResolveEvent] : [],
    };
  }

  /**
   * プレイヤー（人間またはAI）からの判断回答を受け付け、適用します。
   */
  submitDecision(response: DecisionResponse): GameSessionStep {
    if (!this.pendingDecision) {
      throw new Error("現在待機中の判断要求が存在しません。");
    }

    PatternExecutor.validateResponse(this.pendingDecision, response, this.stateVersion);

    // === 事前実体化・合法性検証 (StateVersion更新および受理ログ記録より前に実行) ===
    let preInstantiated: { pattern: LegalPattern; effectSelection: EffectSelection } | undefined = undefined;
    const isStreaming = !!(
      this.pendingDecision.blockAssignmentStream &&
      (!this.pendingDecision.patterns || this.pendingDecision.patterns.length === 0)
    );

    if (isStreaming) {
      preInstantiated = this.pendingDecision.blockAssignmentStream!.instantiatePatternAt(
        response.selectedPatternRef
      );
      if (!preInstantiated) {
        this.instantiationFailuresCount++;
        throw new PatternInstantiationError(
          response.selectedPatternRef,
          this.pendingDecision.blockAssignmentStream!.patternCount,
          `ストリーミングインデックス ${response.selectedPatternRef} の事前実体化に失敗しました。`
        );
      }
    } else {
      if (!this.pendingDecision.patterns || !this.pendingDecision.patterns[response.selectedPatternRef]) {
        throw new Error(
          `選択されたインデックス ${response.selectedPatternRef} のパターンが存在しません。`
        );
      }
    }

    const pendingRequests = [...(this.state.stage?.requests ?? []), ...(this.heldRequest ? [this.heldRequest] : [])];
    // 事前検証通過後に初めて受理ログを記録し、StateVersion をインクリメント (Fail-Closed 保証)
    this.logRecorder.record({
      type: "decision.responded",
      stateVersion: this.stateVersion,
      decisionId: response.decisionId,
      playerId: this.pendingDecision.playerId,
      source: this.pendingDecision.source.type,
      selectedPatternRef: response.selectedPatternRef,
      targetUnits: describePendingTargets(pendingRequests, this.state, this.rulePackage.components),
    });

    // 判断回答が受理されたため、盤面バージョンを進める
    this.stateVersion++;

    // 始まる前の選択 (SETUP_SELECTION) の場合
    if (this.pendingDecision.source.type === "SETUP_SELECTION") {
      const { playerId, catalog, patterns } = this.pendingDecision;
      const { effectSelectionRef } = patterns[response.selectedPatternRef];
      applyOpeningSelection(this.state, playerId, catalog.effectSelections[effectSelectionRef!].selectedValues!, this.openingContext());
      this.pendingDecision = undefined;
      return this.advance();
    }

    // 誘発を処理する順番の選択 (TRIGGER_ORDER) の場合
    if (this.pendingDecision.source.type === "TRIGGER_ORDER") {
      const { catalog, patterns } = this.pendingDecision;
      const { effectSelectionRef } = patterns[response.selectedPatternRef];
      const [chosenTriggerId] = catalog.effectSelections[effectSelectionRef!].selectedValues!;
      this.pendingDecision = undefined;
      return this.advanceFrom(chosenTriggerId);
    }

    // 0. 墓地TOP選択 (ZONE_TOP_SELECTION) の場合
    if (this.pendingDecision.source.type === "ZONE_TOP_SELECTION") {
      const pattern = this.pendingDecision.patterns[response.selectedPatternRef];
      let selectedCardId: string | undefined = undefined;
      if (pattern && pattern.effectSelectionRef !== undefined) {
        const effSel = this.pendingDecision.catalog.effectSelections[pattern.effectSelectionRef];
        if (effSel?.selectedValues && effSel.selectedValues.length > 0) {
          selectedCardId = effSel.selectedValues[0];
        }
      }
      if (!selectedCardId) {
        throw new Error("ZONE_TOP_SELECTION: 選択されたカードIDが見つかりません。");
      }

      GraveTopCoordinator.applyGraveTopSelection(
        this.state,
        this.pendingDecision.playerId,
        selectedCardId,
        this.logRecorder,
        this.stateVersion
      );

      // 他のプレイヤーまたは追加の墓地TOP選択がPendingに残っているか確認
      if (this.state.pendingGraveTopSelections && this.state.pendingGraveTopSelections.length > 0) {
        const nextPending = this.state.pendingGraveTopSelections[0];
        this.pendingDecision = GraveTopCoordinator.createDecisionRequest(
          this.state,
          nextPending,
          {
            stateVersion: this.stateVersion,
            matchId: this.matchId,
            components: this.rulePackage.components,
          }
        );
        this.recordDecisionRequested(this.pendingDecision);
        return {
          type: "WAITING_FOR_DECISION",
          request: this.pendingDecision,
        };
      }

      // 中断されたリクエストの効果解決中だった場合は再開
      if (this.resolvingRequest && this.continuation) {
        const resumeResult = this.registry.resumeRequest(
          this.resolvingRequest,
          this.continuation,
          undefined,
          this.resolvingContext!
        );

        if (resumeResult.type === "WAITING_FOR_DECISION") {
          this.pendingDecision = resumeResult.decisionRequest;
          this.continuation = resumeResult.continuation;
          this.resolvingRequest = resumeResult.request;
          this.resolvingContext = resumeResult.context;
          this.recordDecisionRequested(this.pendingDecision!);

          return {
            type: "WAITING_FOR_DECISION",
            request: this.pendingDecision!,
          };
        }

        // 解決完了: ステージ解決中の場合は chancePlayer === "system" のまま advance() へ進み、
        // 勝敗判定[8] -> 誘発チェック[5] -> チャンス確認と移動[2] で手番プレイヤーへ戻す。
        // 直接即時リクエストの場合は pendingDirectFocusPlayer により[10]でフォーカスが設定される。
        this.winLoseCheckDue = true;
        this.pendingDecision = undefined;
        this.continuation = undefined;
        this.resolvingRequest = undefined;
        this.resolvingContext = undefined;

        return this.advance();
      }

      this.pendingDecision = undefined;
      return this.advance();
    }

    // 1. 効果解決時の判断 (EFFECT_RESOLUTION) の場合
    if (this.pendingDecision.source.type === "EFFECT_RESOLUTION") {
      let pattern: LegalPattern | undefined;
      let selectedValues: readonly string[] | undefined = undefined;
      let assignments: readonly any[] | undefined = undefined;
      let targetSelection: TargetSelection | undefined = undefined;

      if (isStreaming && preInstantiated) {
        pattern = preInstantiated.pattern;
        assignments = preInstantiated.effectSelection.assignments;
        selectedValues = preInstantiated.effectSelection.selectedValues;
        targetSelection = preInstantiated.effectSelection.targetSelection;
      } else {
        pattern = this.pendingDecision.patterns[response.selectedPatternRef];
      }

      if (pattern && pattern.effectSelectionRef !== undefined && !assignments) {
        const effSel = this.pendingDecision.catalog.effectSelections[pattern.effectSelectionRef];
        if (effSel) {
          selectedValues = effSel.selectedValues;
          assignments = effSel.assignments;
          targetSelection = effSel.targetSelection;
        }
      } else if (pattern.orderSelectionRef !== undefined) {
        const ordSel = this.pendingDecision.catalog.orderSelections[pattern.orderSelectionRef];
        if (ordSel) {
          selectedValues = ordSel.orderedIds;
        }
      }

      const resumeResult = this.registry.resumeRequest(
        this.resolvingRequest!,
        this.continuation!,
        selectedValues,
        this.resolvingContext!,
        assignments,
        targetSelection
      );

      if (resumeResult.type === "WAITING_FOR_DECISION") {
        this.pendingDecision = resumeResult.decisionRequest;
        this.continuation = resumeResult.continuation;
        this.resolvingRequest = resumeResult.request;
        this.resolvingContext = resumeResult.context;
        this.recordDecisionRequested(this.pendingDecision!);

        return {
          type: "WAITING_FOR_DECISION",
          request: this.pendingDecision!,
        };
      }

      // 解決完了:
      // - ステージ解決中のリクエストだった場合は state.chancePlayer === "system" のまま advance() へ進み、
      //   勝敗判定[8] -> 誘発チェック[5] -> チャンス確認と移動[2] にて TP へチャンス・フォーカスが移動する。
      // - 直接即時リクエストだった場合は pendingDirectFocusPlayer により誘発チェック[5]後に[10]でフォーカスが設定される。
      this.winLoseCheckDue = true;
      this.pendingDecision = undefined;
      this.continuation = undefined;
      this.resolvingRequest = undefined;
      this.resolvingContext = undefined;

      return this.advance();
    }

    // 2. 通常の行動要求 (ACTION_REQUEST) の場合
    const requestingPlayerId = this.pendingDecision.playerId;
    const flowEvent = CoreFlowCoordinator.applyDecision(
      this.pendingDecision,
      response,
      this.state,
      this.rulePackage,
      this.registry,
      this.passTracker
    );
    return this.applyFlowEvent(flowEvent, requestingPlayerId);
  }

  private openingContext() {
    return { components: this.rulePackage.components, logRecorder: this.logRecorder, matchId: this.matchId };
  }

  /** 行動の結果を受けて、次に何をするかを決め、進める */
  private applyFlowEvent(flowEvent: CoreFlowEvent, requestingPlayerId: PlayerKey): GameSessionStep {
    if (flowEvent.type === "ALL_PASSED") {
      // [11] 全員パス成立 -> [12] チャンスは "system" へ移動済み -> [13] ステージ最上段1件解決を予約
      this.stageTopResolutionPending = true;
    } else if (flowEvent.type === "REQUEST_HELD") {
      // [5] コストで誘発したものを先に処理する。リクエストは advance() が続ける
      this.heldRequest = flowEvent.actionRequest;
    } else if (
      flowEvent.type === "NORMAL_ACTION_QUEUED" ||
      flowEvent.type === "IMMEDIATE_ACTION_RESOLVED"
    ) {
      // [4]〜[10] 直接リクエスト完了後の誘発チェック[5]完了時にフォーカスをリクエスト実行プレイヤーへ設定
      this.pendingDirectFocusPlayer = requestingPlayerId;
      if (flowEvent.type === "IMMEDIATE_ACTION_RESOLVED") this.winLoseCheckDue = true;
    } else if (flowEvent.type === "STAGE_RESOLUTION_INTERRUPTED") {
      // 直接即時アクション（サーチ等）が解決途中で効果選択を要求した場合:
      // 解決・誘発チェック完了後（[10]）にフォーカスをリクエスト実行プレイヤーへ設定するため予約し、
      // 中断中は現在の focusPlayer を維持する
      this.pendingDirectFocusPlayer = requestingPlayerId;
      this.pendingDecision = flowEvent.decisionRequest;
      this.continuation = flowEvent.continuation;
      this.resolvingRequest = flowEvent.actionRequest;
      this.resolvingContext = flowEvent.context;

      this.recordDecisionRequested(this.pendingDecision);

      return {
        type: "WAITING_FOR_DECISION",
        request: this.pendingDecision,
      };
    }

    // 適用成功後、判断をクリアして次のステップへ自動進行
    this.pendingDecision = undefined;
    return this.advance();
  }

  /** [8] 勝敗判定。解決が終わっていて、決着していれば、記録して終了の結果を返す */
  private judgeWinLose(): GameSessionStep | null {
    const result = this.winLoseCheckDue ? this.checkGameFinished() : null;
    this.winLoseCheckDue = result !== null; // 決着した後に advance() を呼んでも、対戦は続かない
    if (!result) return null;

    this.pendingDecision = undefined;
    this.logRecorder.record({
      type: "match.finished",
      stateVersion: this.stateVersion,
      winner: result.winner,
      reason: result.reason,
    });
    this.logRecorder.finishMatch();
    return { type: "FINISHED", result };
  }

  /**
   * 勝敗チェック（公式ルール 勝敗判定）
   * ライフが0枚のプレイヤーの負け。両プレイヤーのライフが0枚の場合は、ターンプレイヤーの負け（引き分けはない）。
   */
  private checkGameFinished(): GameResult | null {
    if (!this.state.players) return null;

    const p1 = this.state.players.p1;
    const p2 = this.state.players.p2;

    const p1Life = Array.isArray(p1?.life) ? p1.life.length : Number(p1?.life ?? 0);
    const p2Life = Array.isArray(p2?.life) ? p2.life.length : Number(p2?.life ?? 0);

    if (p1 && p1Life <= 0 && p2 && p2Life <= 0) {
      const turnPlayer: PlayerKey = this.state.turnPlayer || "p1";
      return {
        winner: turnPlayer === "p1" ? "p2" : "p1",
        reason: `双方のライフが0になりました（ターンプレイヤー ${turnPlayer === "p1" ? "Player A" : "Player B"} の負け）`,
      };
    }
    if (p1 && p1Life <= 0) {
      return { winner: "p2", reason: "Player A のライフが0になりました" };
    }
    if (p2 && p2Life <= 0) {
      return { winner: "p1", reason: "Player B のライフが0になりました" };
    }

    return null;
  }
}
