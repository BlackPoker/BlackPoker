import React, { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { GameSession, GameSessionStep } from "../../engine/session/GameSession";
import { DecisionResponse } from "../../domain/decision/DecisionResponse";
import { PlayerKey } from "../../domain/decision/DecisionSource";
import { isGraveTopReselection } from "../../domain/decision/defaultPattern";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";
import { getPlaytestRulePackage } from "../../engine/rules/RulePackageSelector";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import {
  ActiveMatchContext,
  SetupNotice,
  CORE_BATTLE_ENV_ID,
  isOfficialEnvironment,
  getAvailableEnvironments,
  chooseDefaultPlaytestEnvironment,
  startMatchAttempt,
  extractRegulationId,
} from "../../engine/playtest/PlaytestEnvironmentController";
import { SimulatorDeckProfile, SimulatorDeckProfileResolver } from "../../engine/regulation/SimulatorDeckProfileResolver";
import { ComponentDefinition } from "../../domain/rules/RulePackage";
import { RegulationRulePackageSelector } from "../../engine/regulation/RegulationRulePackageSelector";
import {
  isSelectionComplete,
  pickPreGameSelections,
  pickSeatSelections,
  PreGameSelections,
} from "../../engine/regulation/PreGameCardKinds";
import { toPreGameSelectionProps } from "./preGameCardPanels";
import {
  PlaytestMatchMode,
  PlaytestPolicyId,
  PLAYTEST_POLICY_OPTIONS,
  DEFAULT_PLAYTEST_POLICY_ID,
  PlaytestSeatControllers,
  choosePolicyForRegulation,
  receivePolicy,
  createSeatControllers,
  isHumanSeat,
  normalizeHumanSeatForMode,
} from "../../engine/playtest/PlaytestSeatController";
import { PlaytestPolicyFactory } from "../../engine/playtest/PlaytestPolicyFactory";
import {
  advanceAutomatedDecisions,
} from "../../engine/playtest/HumanVsPolicyController";
import { createUnaskedAnswerer, submitWithUnaskedChoices } from "../../engine/playtest/submitWithUnaskedChoices";
import { ViewerAwareGameEventFormatter } from "../../engine/session/playtest/ViewerAwareGameEventFormatter";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { describeEmptyChoice, describeSelfDamage } from "../../engine/session/playtest/EmptyChoice";
import { stageRequestsFor, waitingRequestFor } from "../../engine/session/playtest/waitingRequest";
import { DecisionPolicy } from "../../engine/simulation/DecisionPolicy";
import { GameStatusBar } from "../game/GameStatusBar";
import { PlayerBoard } from "../game/PlayerBoard";
import { hasTrumps } from "../game/TrumpPresenter";
import { StagePanel } from "../game/StagePanel";
import { PressAnswer, PressTable } from "../press/PressTable";
import { PressedCard, pressedCardFor } from "../press/pressedCards";
import { TableBoard } from "../table/TableBoard";
import { AnimeSceneSource, composeAnimeScenes } from "../anime/animeScenes";
import { SeatText, SeatViewerProvider } from "../anime/seat";
import { useAnimeQueue } from "../anime/useAnimeQueue";
import { MatchSetupScreen } from "./MatchSetupScreen";
import { DecisionPanel, DecisionPanelDraftState } from "../decision/DecisionPanel";
import { SetupSelectionPanel } from "../decision/SetupSelectionPanel";
import { describeDecisionKind } from "../decision/decisionKinds";
import { GameLog, LogEntry } from "../game/GameLog";
import { PassAndPlayOverlay } from "../game/PassAndPlayOverlay";
import { GameOverOverlay } from "../game/GameOverOverlay";
import { DebugPanel, TraceEntry } from "../debug/DebugPanel";
import { MobileDecisionDock } from "../decision/MobileDecisionDock";
import { MobileVisibleHandStrip } from "../decision/MobileVisibleHandStrip";
import { MobileBottomSheet, SheetMode } from "../game/MobileBottomSheet";
import { MobileHeaderMenu } from "../game/MobileHeaderMenu";
import { useIsDesktop, useMediaQuery } from "../hooks/useMediaQuery";
import { usePlaytestUserPreferences } from "../preferences/PlaytestUserPreferences";
import { PlaytestSeedMode, generateAutoSeed, generateNextAutoSeed } from "./PlaytestSeed";
import { PlayerObservationPresenter } from "../game/PlayerObservationPresenter";
import { BattleRelationPresenter } from "../game/BattleRelationPresenter";
import type { PlaytestPresentationEvent } from "../../engine/session/playtest/PlaytestPresentationEvent";
import { ActionFeedbackComposer } from "../../engine/session/playtest/ActionFeedbackComposer";
import { useActionFeedbackQueue } from "../game/useActionFeedbackQueue";
import { ActionFeedbackFlash } from "../game/ActionFeedbackFlash";
import {
  parsePlaytestShareUrl,
  resolvePlaytestInitialBootstrap,
  buildPlaytestShareUrl,
  PlaytestShareConfigV1,
} from "./PlaytestShareUrl";
import {
  PlaytestDiagnosticBundleV1,
  buildPlaytestDiagnosticBundleV1,
  generateDiagnosticFilename,
  captureDiagnosticRawState,
  assemblePlaytestDiagnosticBundleParams,
  ActivePlaytestSettings,
} from "./PlaytestDiagnosticBundle";
import {
  PlaytestDecisionTranscriptEntryV1,
  createDecisionTranscriptEntry,
  createAutomatedDecisionTranscriptEntries,
  createUnaskedTranscriptEntry,
} from "./PlaytestDecisionTranscript";
import {
  selectAutoGraveTopCandidate,
  resolveCardDisplayName,
} from "../../engine/playtest/GraveTopAutoSelector";
import { formatCardDisplay, toLogSuits } from "../../engine/rules/cardUtils";
import { PlaytestFeedbackModal } from "./PlaytestFeedbackModal";
import type { PlaytestHumanFeedbackEntryV1 } from "./PlaytestFeedbackTypes";
import {
  GEN8_CHAMPION_CANDIDATE_GENOME_ID,
  GEN8_CHAMPION_CANDIDATE_EXPECTED_DIGEST,
} from "../../engine/ai/Gen8DNALoader";
import {
  EVOLUTION_G1_BEST_GENOME_ID,
  EVOLUTION_G1_BEST_FULL_DIGEST,
} from "../../engine/ai/EvolutionDNALoader";
import { downloadJsonFile } from "../utils/downloadJson";
import { copyTextToClipboard } from "../utils/clipboard";
import { ReplayVerifyModal } from "../replay/ReplayVerifyModal";
import { ReplayViewerModal, ReplayViewerSource } from "../replay/ReplayViewerModal";
import {
  reconstructMatch,
  findUndoTruncationIndex,
  type ReconstructMatchParams,
} from "../../engine/replay/ReplayReconstructionService";
import { verifyDiagnosticReplayBundleV1 } from "./ReplayVerificationService";
import { PlaytestPerspectiveResolver } from "./PlaytestPerspectiveResolver";
import { judgeKeptAutoPass, type KeptAutoPass } from "./keepAutoPass";
import { canStillAnswer } from "./canStillAnswer";
import {
  ScenarioBuilderModal,
  ScenarioStartOptions,
  ScenarioShareOptions,
} from "../scenario/ScenarioBuilderModal";
import { ScenarioDefinitionV1 } from "../../domain/scenario/ScenarioTypes";
import { ScenarioCompiler } from "../../engine/scenario/ScenarioCompiler";
import { ChallengeDefinitionV1 } from "../../domain/challenge/ChallengeDefinition";
import {
  ChallengeEvaluator,
  ChallengeRuntimeState,
} from "../../engine/challenge/ChallengeEvaluator";
import logoUrl from "../../assets/blackpoker-logo.svg";


import {
  PreparedMatch,
  prepareScenarioMatchAttempt,
} from "../../engine/playtest/ScenarioMatchCoordinator";

export type { PreparedMatch };

/**
 * In-Game Undo 用の ReconstructMatchParams を構築します。
 * 成立済み ActiveMatch の SSOT (environmentId, seed, 対戦の前に選んだ札, rulePackage) を確実に引き継ぎます。
 */
export interface BuildUndoReconstructParamsArgs {
  readonly activeMatch: ActiveMatchContext;
  readonly targetTranscript: readonly any[];
  readonly catalog: any;
  readonly fullRulePackage: any;
  readonly allowUnimplemented?: boolean;
}

export function buildUndoReconstructParams(
  args: BuildUndoReconstructParamsArgs
): ReconstructMatchParams {
  return {
    environmentId: args.activeMatch.environmentId,
    seed: args.activeMatch.seed,
    ...pickPreGameSelections(args.activeMatch),
    transcript: args.targetTranscript,
    decisionCount: args.targetTranscript.length,
    catalog: args.catalog,
    fullRulePackage: args.fullRulePackage,
    expectedRulePackage: args.activeMatch.rulePackage,
    allowUnimplemented: args.allowUnimplemented,
  };
}


export const CoreBattlePlaytest: React.FC = () => {
  const isDesktop = useIsDesktop();
  const {
    preferences: userPreferences,
    updatePreferences: updateUserPreferences,
    resetToDefault: resetUserPreferencesToDefault,
  } = usePlaytestUserPreferences();
  const [fullRulePackage] = useState(() => loadRulePackageForBrowser());
  const [catalog] = useState(() => loadRegulationCatalogForBrowser());
  const isPreviewMode = useMemo(() => {
    if (typeof window === "undefined") return false;
    const params = new URLSearchParams(window.location.search);
    return params.get("preview") === "all" || params.get("preview") === "mast";
  }, []);
  const environmentOptions = useMemo(
    () => getAvailableEnvironments(catalog, { includeUnimplemented: isPreviewMode }),
    [catalog, isPreviewMode]
  );
  const [rulePackage] = useState(() => getPlaytestRulePackage(fullRulePackage));
  const sessionRef = useRef<GameSession | null>(null);
  const seqRef = useRef<number>(1);

  // Pending 設定（UI入力中・対戦セッションには「新しい対戦」押下まで反映されない）
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<string>(() =>
    chooseDefaultPlaytestEnvironment(getAvailableEnvironments(catalog, { includeUnimplemented: isPreviewMode }))
  );
  const [seedMode, setSeedMode] = useState<PlaytestSeedMode>("auto");
  const [pendingAutoSeed, setPendingAutoSeed] = useState<number>(() => generateAutoSeed());
  const [seedInput, setSeedInput] = useState<string>("42");
  const [pendingMatchMode, setPendingMatchMode] = useState<PlaytestMatchMode>("humanVsHuman");
  const [pendingHumanSeat, setPendingHumanSeat] = useState<"p1" | "p2">("p1");
  const [pendingPolicyId, setPendingPolicyId] = useState<PlaytestPolicyId>(DEFAULT_PLAYTEST_POLICY_ID);
  const [pendingSelections, setPendingSelections] = useState<PreGameSelections>({});

  // 選択中の環境のデッキと、コンポーネント定義（対戦の前に札を選ぶ欄で使う）。始められない環境なら、そのわけ
  const { currentDeckProfile, currentComponents, environmentError } = useMemo((): {
    currentDeckProfile?: SimulatorDeckProfile;
    currentComponents?: readonly ComponentDefinition[];
    environmentError?: SetupNotice;
  } => {
    const reg = catalog.regulations.get(extractRegulationId(selectedEnvironmentId) ?? "");
    const frame = reg && catalog.frames.get(reg.frameId);
    const format = reg && catalog.formats.get(reg.formatId);
    if (!reg || !frame || !format) return {};
    try {
      return {
        currentDeckProfile: SimulatorDeckProfileResolver.resolveDeckProfile(frame, reg.id),
        currentComponents: RegulationRulePackageSelector.selectRulePackage(fullRulePackage, format, reg, frame).components,
      };
    } catch (err: any) {
      return {
        environmentError: {
          type: "TECHNICAL_ERROR",
          title: "対戦環境の準備エラー",
          message: `「${reg.name}」は、必要な定義がそろっていないため始められません。ほかの対戦環境を選んでください。`,
          details: err.message,
          environmentName: reg.name,
        },
      };
    }
  }, [catalog, fullRulePackage, selectedEnvironmentId]);

  /** 初期盤面設定を開いた回数。開くたびに、後ろの対戦設定を作り直して、選びかけの札を消す */
  const [scenarioBuilderVisits, setScenarioBuilderVisits] = useState(0);
  // 対戦設定に見せる、確定済みの札。人どうしでは、初期盤面設定の中でも画面を渡すので、閉じたときに誰が画面を持っているか
  // 分からない。まだ選ぶものがあると、先に入った札が「使用中」の印で相手に見えるので、見せずに、初めから選び直す
  const setupSelections = useMemo((): PreGameSelections => {
    if (scenarioBuilderVisits === 0 || pendingMatchMode !== "humanVsHuman") return pendingSelections;
    const requirements = environmentOptions.find((opt) => opt.id === selectedEnvironmentId)?.setupRequirements;
    return isSelectionComplete(pendingSelections, requirements) ? pendingSelections : {};
  }, [scenarioBuilderVisits, pendingMatchMode, pendingSelections, environmentOptions, selectedEnvironmentId]);

  // 初期盤面設定を開いて、選びかけの札が消えたか。もう一度選び始めるまで、対戦設定で知らせる
  const isPickingRef = useRef(false);
  const [hasLostPicks, setHasLostPicks] = useState(false);
  const handlePickingChange = useCallback((isPicking: boolean) => {
    isPickingRef.current = isPicking;
    if (isPicking) setHasLostPicks(false);
  }, []);
  const clearSelections = useCallback(() => {
    setPendingSelections({});
    setHasLostPicks(false);
  }, []);

  // Active 設定（現在進行中の対戦セッションの設定。未成立時は null）
  const [activeMatch, setActiveMatch] = useState<ActiveMatchContext | null>(null);
  const [activePlaytestSettings, setActivePlaytestSettings] = useState<ActivePlaytestSettings | null>(null);
  const [activeSeatControllers, setActiveSeatControllers] = useState<PlaytestSeatControllers>(() =>
    createSeatControllers("humanVsHuman")
  );
  const [activePolicies, setActivePolicies] = useState<Record<string, DecisionPolicy>>({});
  const [activeMatchMode, setActiveMatchMode] = useState<PlaytestMatchMode>("humanVsHuman");
  const [activeHumanSeat, setActiveHumanSeat] = useState<"p1" | "p2">("p1");

  // Challenge State (GameSessionとは別管理の局面チャレンジ実行時状態)
  const [activeChallenge, setActiveChallenge] = useState<ChallengeRuntimeState | null>(null);
  const activeChallengeRef = useRef<ChallengeRuntimeState | null>(null);
  const [pendingChallengeDefinition, setPendingChallengeDefinition] = useState<ChallengeDefinitionV1 | undefined>(
    undefined
  );

  // Decision Transcript 管理 (単調増加 seq と受理された意思決定ログ)
  const decisionSeqRef = useRef<number>(1);
  const decisionTranscriptRef = useRef<PlaytestDecisionTranscriptEntryV1[]>([]);

  // 「リクエスト＆PASS」の PASS のうち、選ぶ画面がはさまって、まだしていないもの
  const keptAutoPassRef = useRef<KeptAutoPass | null>(null);
  /** 「カードを押して遊ぶ」で、リクエストするときに押した札。解決するときに、同じ札をもう一度聞かない */
  const pressedCardsRef = useRef<readonly PressedCard[]>([]);

  // 墓地TOP自動選択の実行制御用 ref
  const autoGraveTopSubmittingRef = useRef<boolean>(false);
  const autoGraveTopConsecutiveCountRef = useRef<number>(0);
  const lastAutoGraveTopDecisionIdRef = useRef<string | null>(null);
  // 自動選択の送信が終わった回数。送信の中で AI の手まで進み、次の自動選択が先に来ていたら、終わったときに見直す
  const [autoGraveTopDoneCount, setAutoGraveTopDoneCount] = useState(0);

  // セットアップ結果通知（VALIDATION_ERROR | RULE_UNSPECIFIED | TERMINAL | TECHNICAL_ERROR）
  const [setupNotice, setSetupNotice] = useState<SetupNotice | null>(null);

  // 共有 URL 通知 (読み込み完了・コピー成功・警告など)
  const [shareNotice, setShareNotice] = useState<{
    type: "success" | "error" | "warning" | "info";
    message: string;
  } | null>(null);
  const shareUrlAppliedRef = useRef<boolean>(false);

  // 対戦中実行時エラー通知 (AI障害等)
  const [runtimeNotice, setRuntimeNotice] = useState<SetupNotice | null>(null);

  // 人の操作でエラーが起きた回数。操作パネルは同じ判断を2度送れないので、増えるたびに作り直して、選び直せるようにする
  const [submitErrorCount, setSubmitErrorCount] = useState(0);

  // AI 意思決定処理中インジケータ
  const [isAiProcessing, setIsAiProcessing] = useState<boolean>(false);

  // プリセットバリデーションエラー
  const [presetValidationErrors, setPresetValidationErrors] = useState<string[]>([]);

  // 表示用 UI スナップショット
  const [gameState, setGameState] = useState<any>(null);
  const [currentStep, setCurrentStep] = useState<GameSessionStep | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  // 1人にだけ見せる文。logs に入れると、相手の画面、デバッグ、診断データにも渡ってしまうので、分けて持つ
  const [privateLogDetails, setPrivateLogDetails] = useState<readonly { logId: string; viewer: PlayerKey; text: string }[]>([]);
  const [traces, setTraces] = useState<TraceEntry[]>([]);

  // Action Feedback Flash キュー & ハイライトターゲット状態
  const {
    currentItem: feedbackFlashItem,
    pendingCount: feedbackFlashPendingCount,
    enqueue: enqueueFeedbackFlash,
    reset: resetFlashQueue,
    skipCurrent: skipFeedbackFlash,
  } = useActionFeedbackQueue();

  /** 墓地の一番上を自動で選ぶ設定か。選び直しは、画面に出さずに、今の一番上のままにする */
  const keepsGraveTop = userPreferences.graveTopSelectionMode === "auto";

  // アニメーションモード（卓の盤面だけ）。端末の「動きを減らす」がオンなら、演出の代わりに、今までの短い知らせを出す
  const { playing: playingScene, controller: animeController } = useAnimeQueue();
  const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const usesAnime = isDesktop && userPreferences.boardStyle !== "list" && userPreferences.animeMode === true;
  const playsScenes = usesAnime && !prefersReducedMotion;

  /** 起きたことを、短い知らせか、アニメーションモードの演出で見せる */
  const showFeedback = useCallback((source: AnimeSceneSource) => {
    if (playsScenes) animeController.enqueue(composeAnimeScenes(source));
    else enqueueFeedbackFlash(ActionFeedbackComposer.compose(source.events));
  }, [playsScenes, animeController, enqueueFeedbackFlash]);

  const skipScene = useCallback(() => animeController.skip(), [animeController]);
  const skipAllScenes = useCallback(() => animeController.clear(), [animeController]);
  const handleSelectAnimeMode = useCallback((isOn: boolean) => {
    resetFlashQueue();
    animeController.clear();
    updateUserPreferences({ animeMode: isOn });
  }, [resetFlashQueue, animeController, updateUserPreferences]);

  /** 知らせと演出を全部やめる。盤面がつながらなくなるとき（1つ戻す、対戦をやり直す）に使う */
  const resetFeedbackFlash = useCallback(() => {
    resetFlashQueue();
    animeController.reset();
  }, [resetFlashQueue, animeController]);
  /** 「カードを押して遊ぶ」で、今回だけ一覧から選んでいる判断 */
  const [listedAttempt, setListedAttempt] = useState<string>();
  const [highlightedRequestId, setHighlightedRequestId] = useState<string | null>(null);
  // 描き直すたびに新しい関数を渡すと、操作パネルが強調を消してしまう
  const handleHighlightRequest = useCallback((requestId?: string) => setHighlightedRequestId(requestId || null), []);

  // 環境切替時のフラッシュキューリセット
  useEffect(() => {
    resetFeedbackFlash();
  }, [selectedEnvironmentId, resetFeedbackFlash]);
  const [latestEventMessage, setLatestEventMessage] = useState<string>("ゲーム開始準備完了");

  // ユニット選択マーカー（①, ②）および盤面クリック選択状態
  const [unitSelectionMarkers, setUnitSelectionMarkers] = useState<Map<string, { badge: string; isSelected: boolean }>>(
    new Map()
  );
  const [selectedUnitIds, setSelectedUnitIds] = useState<string[]>([]);
  const [lastBoardUnitClick, setLastBoardUnitClick] = useState<{ unitId: string; seq: number } | null>(null);
  const boardUnitClickSeqRef = useRef<number>(0);
  const decisionDraftStateRef = useRef<DecisionPanelDraftState | null>(null);

  // Pass-and-Play 制御
  const [enablePassAndPlay, setEnablePassAndPlay] = useState(true);
  const [isPassAndPlayWaiting, setIsPassAndPlayWaiting] = useState(false);
  const [pendingPlayerKey, setPendingPlayerKey] = useState<string>("p1");
  // 画面を次の人に渡している間は卓を描かないので、演出は受け取ってから見せる
  useEffect(() => animeController.setPaused(isPassAndPlayWaiting), [animeController, isPassAndPlayWaiting]);
  const lastActivePlayerRef = useRef<string>("p1");

  // デスクトップ用デバッグ表示および右ペイン下部タブ ("log" | "debug")
  const [showDebug, setShowDebug] = useState(false);
  const [rightPaneTab, setRightPaneTab] = useState<"log" | "debug">("log");

  const handleToggleDebug = useCallback((next: boolean) => {
    setShowDebug(next);
    setRightPaneTab(next ? "debug" : "log");
  }, []);

  // モバイル用 UI 状態 (collapsed / half / expanded)
  const [sheetMode, setSheetMode] = useState<SheetMode>("collapsed");
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [showReturnToSetupConfirmation, setShowReturnToSetupConfirmation] = useState(false);
  const [showMobileLogModal, setShowMobileLogModal] = useState(false);
  const [showMobileDebugModal, setShowMobileDebugModal] = useState(false);
  const [isReplayVerifyModalOpen, setIsReplayVerifyModalOpen] = useState(false);
  const [isReplayViewerOpen, setIsReplayViewerOpen] = useState(false);
  const [isScenarioBuilderOpen, setIsScenarioBuilderOpen] = useState(false);
  const openScenarioBuilder = useCallback(() => {
    setIsScenarioBuilderOpen(true);
    setScenarioBuilderVisits((n) => n + 1);
    // 印は、作り直した対戦設定がすぐ false に戻すので、更新関数の中では読まない
    if (isPickingRef.current) setHasLostPicks(true);
  }, []);
  const [scenarioLoadWarning, setScenarioLoadWarning] = useState<string | null>(null);
  const [restoredScenarioDefinition, setRestoredScenarioDefinition] = useState<ScenarioDefinitionV1 | null>(null);
  const [replayViewerInitialBundle, setReplayViewerInitialBundle] = useState<unknown | null>(null);
  const [replayViewerInitialSource, setReplayViewerInitialSource] = useState<ReplayViewerSource | null>(null);

  // 人間の違和感フィードバック状態
  const [feedbacks, setFeedbacks] = useState<PlaytestHumanFeedbackEntryV1[]>([]);
  const [isFeedbackModalOpen, setIsFeedbackModalOpen] = useState<boolean>(false);

  const handleOpenReplayViewer = useCallback((bundle?: unknown, source: ReplayViewerSource = "json") => {
    setReplayViewerInitialBundle(bundle ?? null);
    setReplayViewerInitialSource(bundle ? source : null);
    setIsReplayViewerOpen(true);
  }, []);


  // 非公式環境への切替時に SeededRandom が選択されていたら自動的に FirstLegal へフォールバック
  useEffect(() => {
    if (!isOfficialEnvironment(selectedEnvironmentId) && pendingPolicyId === "seededRandom") {
      setPendingPolicyId("firstLegal");
    }
  }, [selectedEnvironmentId, pendingPolicyId]);

  const addTrace = useCallback((
    category: string,
    message: string,
    state: any,
    extra?: Partial<TraceEntry>
  ) => {
    const seq = seqRef.current++;
    const stateVersion = state?.stateVersion ?? state?.version ?? 1;
    const entry: TraceEntry = {
      seq,
      stateVersion,
      timestamp: new Date().toLocaleTimeString(),
      category,
      turnPlayer: state?.turnPlayer,
      chancePlayer: state?.chancePlayer,
      stageDepth: state?.stage?.requests?.length || 0,
      message,
      ...extra,
    };
    setTraces((prev) => [...prev, entry]);
  }, []);

  const addLog = useCallback((message: string, level: LogEntry["level"] = "info", state?: any, privateDetail?: PlaytestPresentationEvent["privateDetail"]) => {
    const seq = seqRef.current;
    const stateVersion = state?.stateVersion ?? state?.version;
    const entry: LogEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      level,
      message,
      timestamp: new Date().toLocaleTimeString(),
      seq,
      stateVersion,
    };
    setLogs((prev) => [...prev, entry]);
    if (privateDetail) setPrivateLogDetails((prev) => [...prev, { logId: entry.id, ...privateDetail }]);
  }, []);

  // 対戦中の例外を知らせる。例外の文には、相手の札の ID が入ることがある。画面とログには message だけを書き、
  // 例外の文は、もともと全部の札があるデバッグと診断データにだけ残す
  const reportError = useCallback((err: any, category: string, title: string, message: string, match: ActiveMatchContext | null) => {
    const state = sessionRef.current?.state;
    addTrace(category, `${err}\n${err?.stack ?? ""}`, state); // Safari の stack には、例外の文が入らない
    addLog(`[${category}] ${message}`, "system", state);
    setRuntimeNotice({ type: "TECHNICAL_ERROR", title, message, environmentName: match?.environmentName ?? "", seed: match?.seed });
  }, [addTrace, addLog]);

  // 対戦環境選択ハンドラ (環境変更時は、対戦の前に選んだ札をリセットし、その形式の AI に合わせる)
  const handleSelectEnvironment = useCallback((envId: string) => {
    setSelectedEnvironmentId(envId);
    setPendingPolicyId((current) => choosePolicyForRegulation(current, extractRegulationId(envId)));
    clearSelections();
  }, [clearSelections]);

  // 対戦モード選択ハンドラ (humanVsAi への変更時は常に pendingHumanSeat を "p1" に正規化、対戦の前に選んだ札をリセット)
  const handleSelectMatchMode = useCallback((mode: PlaytestMatchMode) => {
    setPendingMatchMode(mode);
    setPendingHumanSeat((current) => normalizeHumanSeatForMode(mode, current));
    clearSelections();
  }, [clearSelections]);

  // 失敗時・開始時に直前のセッション状態を安全にリセット
  const resetMatchState = useCallback(() => {
    resetFeedbackFlash();
    setHighlightedRequestId(null);
    sessionRef.current = null;
    setGameState(null);
    setCurrentStep(null);
    setActiveMatch(null);
    setActivePlaytestSettings(null);
    setActiveChallenge(null);
    activeChallengeRef.current = null;
    decisionSeqRef.current = 1;
    decisionTranscriptRef.current = [];
    keptAutoPassRef.current = null;
    autoGraveTopSubmittingRef.current = false;
    autoGraveTopConsecutiveCountRef.current = 0;
    lastAutoGraveTopDecisionIdRef.current = null;
    setSelectedUnitIds([]);
    setLastBoardUnitClick(null);
    decisionDraftStateRef.current = null;
    setSheetMode("collapsed");
    setIsPassAndPlayWaiting(false);
    setPresetValidationErrors([]);
    setRuntimeNotice(null);
    setIsAiProcessing(false);
    setLogs([]);
    setTraces([]);
    seqRef.current = 1;
    setLatestEventMessage("");
    setUnitSelectionMarkers(new Map());
    lastActivePlayerRef.current = "p1";
  }, [resetFeedbackFlash]);

  // 対戦途中の終了は確認を経由し、次の対戦設定は必ず MatchSetupScreen で行う。
  const handleRequestReturnToSetup = useCallback(() => {
    setIsMobileMenuOpen(false);
    if (activeMatch) setShowReturnToSetupConfirmation(true);
  }, [activeMatch]);

  const handleConfirmReturnToSetup = useCallback(() => {
    setShowReturnToSetupConfirmation(false);
    setIsMobileMenuOpen(false);
    setShowMobileLogModal(false);
    setShowMobileDebugModal(false);
    setIsReplayVerifyModalOpen(false);
    setIsReplayViewerOpen(false);
    setIsScenarioBuilderOpen(false);
    setIsFeedbackModalOpen(false);
    setFeedbacks([]);
    setShareNotice(null);
    setSetupNotice(null);
    setRestoredScenarioDefinition(null);
    setPendingChallengeDefinition(undefined);
    // 現在の対戦条件を初期選択として引き継ぎ、カードの事前選択だけは必ずやり直す。
    if (activeMatch) setSelectedEnvironmentId(activeMatch.environmentId);
    if (activePlaytestSettings) {
      setPendingMatchMode(activePlaytestSettings.matchMode);
      setPendingHumanSeat(activePlaytestSettings.humanSeat);
      setPendingPolicyId(activePlaytestSettings.policyId);
    }
    clearSelections();
    resetMatchState();
  }, [activeMatch, activePlaytestSettings, clearSelections, resetMatchState]);

  // Challenge 実行中に AI 自動進行ループの各ステップ境界で停止を判定する Generic hook 生成
  const createChallengeStopHook = useCallback(() => {
    return (step: GameSessionStep, state: unknown): boolean => {
      if (activeChallengeRef.current && activeChallengeRef.current.status === "ACTIVE") {
        const updated = ChallengeEvaluator.evaluate(
          activeChallengeRef.current,
          step,
          state as any
        );
        activeChallengeRef.current = updated;
        if (updated.status !== "ACTIVE") {
          setActiveChallenge(updated);
          return true;
        }
      }
      return false;
    };
  }, []);

  // 通常対戦および Scenario 対戦で共有する READY match の原子確定 (Atomic Commit) 処理
  // 失敗し得る処理 (コンパイル、セッション生成、AIポリシー初期化等) はすべて Prepare 段階で完了させ、
  // この関数内では例外・失敗を起こさず原子的にアクティブ対戦を切り替えます。
  const commitReadyMatch = useCallback(
    async (prepared: PreparedMatch, challengeDefinition?: ChallengeDefinitionV1) => {
      const {
        session,
        activeMatch: newActiveMatch,
        mode,
        humanSeat,
        policyId,
        seatControllers,
        policies,
        initialStep,
        initialLogs = [],
        initialTraces = [],
        isAutoSeedRotate = false,
      } = prepared;

      // 遷移状態の原子的一括リセット
      resetFeedbackFlash();
      setHighlightedRequestId(null);
      setSelectedUnitIds([]);
      setSheetMode("collapsed");
      setIsPassAndPlayWaiting(false);
      setPresetValidationErrors([]);
      setRuntimeNotice(null);
      setIsAiProcessing(false);
      decisionSeqRef.current = 1;
      decisionTranscriptRef.current = [];
      keptAutoPassRef.current = null;
      pressedCardsRef.current = [];

      // READY match の確定コミット
      sessionRef.current = session;
      setGameState(JSON.parse(JSON.stringify(session.state)));
      setActiveMatch(newActiveMatch);
      setActivePlaytestSettings({
        matchMode: mode,
        humanSeat,
        policyId,
        ...pickPreGameSelections(newActiveMatch),
      });

      // Challenge の初期化 & 初期ステップ観測 (GameSession とは完全に分離)
      let initialChallengeRuntime: ChallengeRuntimeState | null = null;
      if (challengeDefinition) {
        const initRuntime = ChallengeEvaluator.initialize(challengeDefinition, session.state);
        initialChallengeRuntime = ChallengeEvaluator.evaluate(initRuntime, initialStep, session.state);
      }
      setActiveChallenge(initialChallengeRuntime);
      activeChallengeRef.current = initialChallengeRuntime;

      // Auto モードの場合は直前対戦の Seed と確実に異なる次回用 Seed を生成して rotate
      if (isAutoSeedRotate && seedMode === "auto") {
        const currentSeed = newActiveMatch.seed ?? Number(seedInput);
        setPendingAutoSeed(generateNextAutoSeed(currentSeed));
      }
      setActiveSeatControllers(seatControllers);
      setActivePolicies(policies);
      setActiveMatchMode(mode);
      setActiveHumanSeat(humanSeat);
      setSetupNotice(null);
      setPresetValidationErrors([]);
      setLogs([]);
      setTraces([]);
      seqRef.current = 1;
      setLatestEventMessage("ゲーム開始準備完了");

      for (const l of initialLogs) {
        addLog(l.message, l.level, l.state);
      }
      for (const t of initialTraces) {
        addTrace(t.category, t.message, t.state);
      }

      // 初期ステップで既に Challenge が Terminal に達している場合 (CLEARED / FAILED)
      if (initialChallengeRuntime && initialChallengeRuntime.status !== "ACTIVE") {
        if (initialChallengeRuntime.status === "CLEARED") {
          addLog(`[CHALLENGE_CLEARED] チャレンジ達成！ (${initialChallengeRuntime.reason})`, "system");
        } else {
          addLog(`[CHALLENGE_FAILED] チャレンジ失敗 (${initialChallengeRuntime.reason})`, "system");
        }
      }

      // 初期ステップの処理
      let step = initialStep;
      if (mode === "humanVsAi") {
        const isInitialChallengeTerminal = Boolean(
          initialChallengeRuntime && initialChallengeRuntime.status !== "ACTIVE"
        );
        const needsAiAdvance =
          !isInitialChallengeTerminal &&
          (step.type === "PROGRESSED" ||
            (step.type === "WAITING_FOR_DECISION" && !isHumanSeat(seatControllers, step.request.playerId)));

        if (needsAiAdvance) {
          setIsPassAndPlayWaiting(false);
          const advanceLogMsg =
            step.type === "WAITING_FOR_DECISION"
              ? `AI (${step.request.playerId}) 判断のため自動実行を開始`
              : `PROGRESSED ステップのため自動進行を開始`;
          addTrace("AI_TURN_START", advanceLogMsg, session.state);
          setIsAiProcessing(true);

          const challengeStatusBeforeAi = activeChallengeRef.current?.status;
          const aiResult = await advanceAutomatedDecisions(
            session,
            step,
            seatControllers,
            policies,
            {
              viewerPlayerId: humanSeat,
              shouldStopAfterStep: activeChallengeRef.current ? createChallengeStopHook() : undefined,
            }
          );

          // 対戦中断後、古い非同期AIの結果で画面を復活させない。
          if (sessionRef.current !== session) return;
          setIsAiProcessing(false);

          const { entries: initialAiEntries, nextSeq: afterInitialAiSeq } =
            createAutomatedDecisionTranscriptEntries(decisionSeqRef.current, aiResult.records);
          decisionTranscriptRef.current.push(...initialAiEntries);
          decisionSeqRef.current = afterInitialAiSeq;

          for (const rec of aiResult.records) {
            addTrace(
              "AI_DECISION",
              `[AI ${rec.policyDescriptor.name || rec.policyDescriptor.kind}] selected Pattern #${rec.response.selectedPatternRef}`,
              rec.prevState
            );
            for (const ev of rec.generatedEvents) {
              addLog(ev.message, ev.level, rec.nextState, ev.privateDetail);
              addTrace("STATE_TRANSITION", ev.message, rec.nextState);
            }
            if (rec.generatedEvents.length > 0) {
              setLatestEventMessage(rec.generatedEvents[rec.generatedEvents.length - 1].message);
            }
            showFeedback({ events: rec.generatedEvents, prevState: rec.prevState, nextState: rec.nextState, viewer: humanSeat, shownStates: [session.state], components: newActiveMatch.rulePackage.components });
          }

          if (aiResult.status === "TECHNICAL_ERROR") {
            reportError(aiResult.error, "AI_ERROR", "AI Policy 実行時エラー", "AI の手番でエラーが起きました。", newActiveMatch);
            setCurrentStep(aiResult.lastStep || step);
            setGameState(JSON.parse(JSON.stringify(session.state)));
            return;
          }

          step = aiResult.step;
          setCurrentStep(step);
          setGameState(JSON.parse(JSON.stringify(session.state)));

          // AI 進行後の Challenge 評価 (まだ ACTIVE の場合は最終ステップで評価)
          if (activeChallengeRef.current && activeChallengeRef.current.status === "ACTIVE") {
            const updated = ChallengeEvaluator.evaluate(
              activeChallengeRef.current,
              step,
              session.state
            );
            activeChallengeRef.current = updated;
            setActiveChallenge(updated);
          }

          // AI 進行中 (hook) または進行直後に Terminal に遷移した場合にログ出力
          if (
            challengeStatusBeforeAi === "ACTIVE" &&
            activeChallengeRef.current &&
            activeChallengeRef.current.status !== "ACTIVE"
          ) {
            const term = activeChallengeRef.current;
            if (term.status === "CLEARED") {
              addLog(`[CHALLENGE_CLEARED] チャレンジ達成！ (${term.reason})`, "system", session.state);
            } else {
              addLog(`[CHALLENGE_FAILED] チャレンジ失敗 (${term.reason})`, "system", session.state);
            }
          }

          if (step.type === "WAITING_FOR_DECISION") {
            lastActivePlayerRef.current = step.request.playerId;
            setPendingPlayerKey(step.request.playerId);
            addTrace("DECISION_REQUEST", `判断待機 (${step.request.playerId})`, session.state);
          } else if (step.type === "FINISHED") {
            const nextState = session.state;
            const winnerName =
              nextState.players?.[step.result.winner || ""]?.name ||
              (step.result.winner === "p1" ? "Player A" : "Player B");
            addLog(`[FINISH] ゲーム終了: 勝者【${winnerName}】(${step.result.reason})`, "system", nextState);
            addTrace("GAME_FINISHED", `勝者: ${winnerName} (${step.result.reason})`, nextState);
          }
          return;
        }
      }

      // Human 手番または Human vs Human または FINISHED
      if (step.type === "WAITING_FOR_DECISION") {
        const initPlayer = step.request.playerId;
        lastActivePlayerRef.current = initPlayer;
        setPendingPlayerKey(initPlayer);
        if (mode === "humanVsHuman" && enablePassAndPlay) {
          setIsPassAndPlayWaiting(true);
        }
        addTrace("DECISION_REQUEST", `判断待機 (${initPlayer})`, session.state);
        setCurrentStep(step);
      } else {
        setCurrentStep(step);
      }
    },
    [seedMode, seedInput, enablePassAndPlay, showFeedback, addLog, addTrace, reportError]
  );

  // 新しい対戦の開始 (Pending 設定を元に対戦開始を試行)
  const startNewGame = useCallback(
    async (
      overrideEnv?: string,
      overrideSeedInput?: string,
      overrideMode?: PlaytestMatchMode,
      overrideHumanSeat?: "p1" | "p2",
      overridePolicyId?: PlaytestPolicyId
    ) => {
      setRestoredScenarioDefinition(null);
      setPendingChallengeDefinition(undefined);
      setActiveChallenge(null);
      activeChallengeRef.current = null;
      setFeedbacks([]);
      const env = overrideEnv ?? selectedEnvironmentId;
      const isOfficial = isOfficialEnvironment(env);
      const seed = overrideSeedInput ?? (
        isOfficial
          ? (seedMode === "auto" ? String(pendingAutoSeed) : seedInput)
          : seedInput
      );
      const mode = overrideMode ?? pendingMatchMode;
      // Human vs AI では Human 席を常に "p1" へ正規化 (URLパラメータや復元設定の p2 も吸収)
      const humanSeat: "p1" | "p2" = normalizeHumanSeatForMode(mode, overrideHumanSeat ?? pendingHumanSeat);
      const policyId = overridePolicyId ?? pendingPolicyId;

      // 0. Policy と環境の整合性チェック (Fail-Closed: 環境切り替え後の非対応AIでの対戦開始を遮断)
      if (mode === "humanVsAi") {
        const selectedPolicyOpt = PLAYTEST_POLICY_OPTIONS.find((p) => p.id === policyId);
        const regId = extractRegulationId(env);
        if (selectedPolicyOpt?.supportedRegulationIds) {
          if (!regId || !selectedPolicyOpt.supportedRegulationIds.includes(regId)) {
            setSetupNotice({
              type: "VALIDATION_ERROR",
              title: "AI Policy 環境非対応エラー",
              message: `AIポリシー "${selectedPolicyOpt.label}" は現在の対戦環境 (${env}) に対応していません (${selectedPolicyOpt.supportedRegulationIds.join(", ")}専用)。`,
            });
            addLog(
              `[SETUP_ERROR] AIポリシー "${selectedPolicyOpt.label}" は環境 "${env}" に非対応のため対戦を開始できません。`,
              "system"
            );
            return;
          }
        }
      }

      // 1. Prepare: マッチ生成試行 (失敗時は既存アクティブ対戦を破壊しない)
      const outcome = startMatchAttempt({
        environmentId: env,
        seedInput: seed,
        catalog,
        fullRulePackage,
        matchMode: mode,
        // シナリオの共有 URL は AI の席の札も持つが、ふつうの対戦では使わず、画面の表示どおり自動で選ぶ
        ...(mode === "humanVsAi" ? pickSeatSelections(pendingSelections, "p1") : pendingSelections),
        allowUnimplemented: isPreviewMode,
      });

      if (outcome.type !== "READY") {
        setSetupNotice(outcome.setupNotice);
        if (outcome.presetValidationErrors && outcome.presetValidationErrors.length > 0) {
          setPresetValidationErrors([...outcome.presetValidationErrors]);
        }
        for (const l of outcome.logs) {
          addLog(l.message, l.level);
        }
        return;
      }

      // 2. Prepare: SeatController および AI Policy の生成・初期化
      const seatControllers = createSeatControllers(mode, humanSeat, policyId);
      let policies: Record<string, DecisionPolicy>;
      try {
        policies = PlaytestPolicyFactory.createPoliciesForMatch(
          seatControllers,
          outcome.activeMatch.seed,
          outcome.activeMatch.regulationId,
          outcome.activeMatch.rulePackage
        );
      } catch (err: any) {
        setSetupNotice({
          type: "TECHNICAL_ERROR",
          title: "AI Policy 初期化エラー",
          message: err.message,
          environmentName: outcome.activeMatch.environmentName,
          seed: outcome.activeMatch.seed,
        });
        addLog(`[AI_ERROR] ${err.message}`, "system");
        return;
      }

      // 3. Commit: Atomic commit
      await commitReadyMatch({
        session: outcome.session,
        activeMatch: outcome.activeMatch,
        mode,
        humanSeat,
        policyId,
        seatControllers,
        policies,
        initialStep: outcome.initialStep,
        initialLogs: outcome.logs,
        initialTraces: outcome.traces,
        isAutoSeedRotate: true,
      });
    },
    [
      selectedEnvironmentId,
      seedMode,
      pendingAutoSeed,
      seedInput,
      pendingMatchMode,
      pendingHumanSeat,
      pendingPolicyId,
      pendingSelections,
      catalog,
      fullRulePackage,
      isPreviewMode,
      commitReadyMatch,
      addLog,
    ]
  );

  // Scenario 開始ハンドラ (ScenarioDefinitionV1 から決定論的初期盤面を生成して対戦開始)
  const handleStartScenario = useCallback(
    async (definition: ScenarioDefinitionV1, options?: ScenarioStartOptions) => {
      const effectiveMode = options?.mode ?? pendingMatchMode;
      const effectiveHumanSeat = options?.humanSeat ?? pendingHumanSeat;
      const effectivePolicyId = options?.policyId ?? pendingPolicyId;
      const effectiveChallengeDef = options?.challengeDefinition ?? pendingChallengeDefinition;
      const effectiveSelections = { ...pendingSelections, ...pickPreGameSelections(options) };

      setRestoredScenarioDefinition(definition);
      setPendingMatchMode(effectiveMode);
      setPendingHumanSeat(effectiveHumanSeat);
      setPendingPolicyId(receivePolicy(effectivePolicyId, extractRegulationId(definition.environmentId), extractRegulationId(selectedEnvironmentId)));
      setPendingChallengeDefinition(effectiveChallengeDef);
      setPendingSelections(effectiveSelections);

      const result = prepareScenarioMatchAttempt({
        definition,
        catalog,
        fullRulePackage,
        mode: effectiveMode,
        humanSeat: effectiveHumanSeat,
        policyId: effectivePolicyId,
        ...effectiveSelections,
        allowUnimplemented: isPreviewMode,
      });

      if (result.status !== "READY") {
        console.error("handleStartScenario エラー:", result.error);
        const isAiError = result.title.includes("AI");
        setSetupNotice({
          type: "TECHNICAL_ERROR",
          title: result.title,
          // 対戦中の画面にも出る。例外の文には、見えない札の ID が入ることがあるので、書かない
          message: `${isAiError ? "この AI " : "この初期盤面"}では、対戦を始められませんでした。別のものに替えて、もう一度始めてください。`,
          environmentName: definition.environmentId,
          seed: definition.seed,
        });
        if (isAiError) {
          addLog(`[AI_ERROR] ${result.title}`, "system");
        }
        return;
      }

      // Commit: Atomic commit (ここに至るまでに失敗し得る処理はすべて検証・準備完了済み)
      await commitReadyMatch(result.prepared, effectiveChallengeDef);
    },
    [
      catalog,
      fullRulePackage,
      pendingMatchMode,
      pendingHumanSeat,
      pendingPolicyId,
      pendingSelections,
      pendingChallengeDefinition,
      selectedEnvironmentId,
      isPreviewMode,
      commitReadyMatch,
      addLog,
    ]
  );

  // ScenarioBuilderModal からの共有デリゲートハンドラ (mode/human/policy/challenge/rare を保持した共有URL生成)
  const handleShareScenarioFromModal = useCallback(
    async (options: ScenarioShareOptions) => {
      const effectiveSelections = { ...pendingSelections, ...pickPreGameSelections(options) };
      setRestoredScenarioDefinition(options.definition);
      setPendingMatchMode(options.mode);
      setPendingHumanSeat(options.humanSeat);
      // 場面の形式は、この画面の形式と違うことがある
      setPendingPolicyId(receivePolicy(options.policyId, extractRegulationId(options.definition.environmentId), extractRegulationId(selectedEnvironmentId)));
      setPendingChallengeDefinition(options.challengeDefinition);
      setPendingSelections(effectiveSelections);

      const config: PlaytestShareConfigV1 = {
        version: 1,
        environmentId: options.definition.environmentId,
        mode: options.mode,
        humanSeat: options.humanSeat,
        policyId: options.policyId,
        seedInput: String(options.definition.seed),
        ...effectiveSelections,
        scenarioDefinition: options.definition,
        challengeDefinition: options.challengeDefinition,
      };

      const url = buildPlaytestShareUrl(
        typeof window !== "undefined" ? window.location.href : "https://simulator.blackpoker.org/playtest",
        config,
        catalog
      );
      const success = await copyTextToClipboard(url);
      if (success && typeof window !== "undefined") {
        try {
          window.history.replaceState(null, "", url);
        } catch (_) {}
      }
      return success;
    },
    [catalog, pendingSelections, selectedEnvironmentId]
  );

  // Share URL 解析および初回マウント処理 (ライフサイクル中1回のみ実行)
  useEffect(() => {
    if (shareUrlAppliedRef.current) return;
    shareUrlAppliedRef.current = true;

    const search = typeof window !== "undefined" ? window.location.search : "";
    const bootstrap = resolvePlaytestInitialBootstrap(search, catalog);

    switch (bootstrap.kind) {
      case "RESTORE_SCENARIO_SETTINGS": {
        setSelectedEnvironmentId(bootstrap.config.environmentId);
        setPendingMatchMode(bootstrap.config.mode);
        // Human vs AI の場合は "p1" に正規化
        setPendingHumanSeat(normalizeHumanSeatForMode(bootstrap.config.mode, bootstrap.config.humanSeat));
        setPendingPolicyId(bootstrap.config.policyId);
        setSeedInput(bootstrap.config.seedInput);
        setSeedMode("manual");
        setRestoredScenarioDefinition(bootstrap.definition);
        setPendingChallengeDefinition(bootstrap.config.challengeDefinition);
        setPendingSelections(pickPreGameSelections(bootstrap.config));
        openScenarioBuilder();

        if (bootstrap.warnings.length > 0) {
          const message = `シナリオ共有URLの設定を読み込みました (${bootstrap.warnings.join(", ")})`;
          setShareNotice({ type: "warning", message });
          setScenarioLoadWarning(message);
        } else {
          setShareNotice({
            type: "info",
            message: "シナリオ共有URLの設定を読み込み、初期盤面設定を開きました",
          });
        }
        // Share URL の場合は自動対戦開始を行わない (Auto Start 禁止)
        break;
      }
      case "RESTORE_SHARE_SETTINGS": {
        setSelectedEnvironmentId(bootstrap.config.environmentId);
        setPendingMatchMode(bootstrap.config.mode);
        // Human vs AI の場合は "p1" に正規化
        setPendingHumanSeat(normalizeHumanSeatForMode(bootstrap.config.mode, bootstrap.config.humanSeat));
        setPendingPolicyId(bootstrap.config.policyId);
        setSeedInput(bootstrap.config.seedInput);
        setSeedMode("manual");
        setPendingSelections(pickPreGameSelections(bootstrap.config));

        if (bootstrap.warnings.length > 0) {
          setShareNotice({
            type: "warning",
            message: `共有URLの設定を読み込みました (${bootstrap.warnings.join(", ")})`,
          });
        } else {
          setShareNotice({
            type: "info",
            message: "共有URLの設定を読み込みました",
          });
        }
        // Share URL の場合は自動対戦開始を行わない (Auto Start 禁止)
        break;
      }
      case "SHOW_SHARE_WARNING": {
        setShareNotice({
          type: "warning",
          message: bootstrap.warnings.join(", "),
        });
        // 未知バージョンの場合も自動対戦開始を行わない
        break;
      }
      case "SHOW_SETUP":
      case "START_DEFAULT_MATCH": {
        // 通常アクセス時 (Share URL なし) は自動開始せず、Setup Screen を表示
        break;
      }
    }
  }, [catalog]);

  // 現在の Pending 設定または対戦中 (Active) 設定から Canonical Share URL を生成してクリップボードにコピー
  const handleCopyShareUrl = useCallback(async () => {
    if (typeof window === "undefined") return;

    let config: PlaytestShareConfigV1;
    if (activeMatch && activePlaytestSettings) {
      // 対戦中 (Active Match) の共有: activeMatch.seed のみを SSOT とする
      const isOfficial = isOfficialEnvironment(activeMatch.environmentId);
      let activeSeedStr = "";
      if (isOfficial) {
        if (typeof activeMatch.seed !== "number" || !Number.isSafeInteger(activeMatch.seed)) {
          // Fail-closed: official active match without valid seed number
          setShareNotice({
            type: "error",
            message: "対戦中Seedが未確定のため共有URLを生成できませんでした",
          });
          setTimeout(() => {
            setShareNotice((prev) => (prev?.type === "error" ? null : prev));
          }, 3000);
          return;
        }
        activeSeedStr = String(activeMatch.seed);
      }
      config = {
        version: 1,
        environmentId: activeMatch.environmentId,
        mode: activePlaytestSettings.matchMode,
        humanSeat: normalizeHumanSeatForMode(activePlaytestSettings.matchMode, activePlaytestSettings.humanSeat),
        policyId: activePlaytestSettings.policyId,
        seedInput: activeSeedStr,
        ...pickPreGameSelections(activePlaytestSettings),
        scenarioDefinition: activeMatch.isScenario ? activeMatch.scenarioDefinition : undefined,
        challengeDefinition: activeMatch.isScenario ? activeChallenge?.definition : undefined,
      };
    } else {
      // 対戦前 (Pending 設定) の共有
      const isOfficial = isOfficialEnvironment(selectedEnvironmentId);
      const seedForUrl = isOfficial
        ? (seedMode === "auto" ? String(pendingAutoSeed) : seedInput)
        : seedInput;

      let scenarioDefToShare: ScenarioDefinitionV1 | undefined = undefined;
      if (restoredScenarioDefinition && restoredScenarioDefinition.environmentId === selectedEnvironmentId) {
        scenarioDefToShare = restoredScenarioDefinition;
      }

      config = {
        version: 1,
        environmentId: selectedEnvironmentId,
        mode: pendingMatchMode,
        humanSeat: normalizeHumanSeatForMode(pendingMatchMode, pendingHumanSeat),
        policyId: pendingPolicyId,
        seedInput: seedForUrl,
        // 対戦設定に見せている札だけを入れる。初期盤面も入れるときは、その盤面のために選んだ札を入れる
        ...(scenarioDefToShare ? pendingSelections : setupSelections),
        scenarioDefinition: scenarioDefToShare,
        challengeDefinition: scenarioDefToShare ? pendingChallengeDefinition : undefined,
      };
    }

    const url = buildPlaytestShareUrl(window.location.href, config, catalog);
    const success = await copyTextToClipboard(url);
    if (success) {
      try {
        window.history.replaceState(null, "", url);
      } catch (_) {
        // history replaceState 制限環境を許容
      }
      setShareNotice({
        type: "success",
        message: "開始条件の共有URLをクリップボードにコピーしました",
      });
    } else {
      setShareNotice({
        type: "error",
        message: "URLのコピーに失敗しました",
      });
    }

    setTimeout(() => {
      setShareNotice((prev) => (prev?.type === "success" || prev?.type === "error" ? null : prev));
    }, 3000);
  }, [
    activeMatch,
    activePlaytestSettings,
    activeChallenge,
    selectedEnvironmentId,
    pendingMatchMode,
    pendingHumanSeat,
    pendingPolicyId,
    pendingSelections,
    setupSelections,
    pendingChallengeDefinition,
    seedMode,
    pendingAutoSeed,
    seedInput,
    restoredScenarioDefinition,
    catalog,
  ]);

  // 盤面ユニットクリック時のトグルハンドラ
  const handleUnitClick = useCallback(
    (unitId: string) => {
      if (!unitSelectionMarkers.has(unitId)) return;

      boardUnitClickSeqRef.current += 1;
      setLastBoardUnitClick({ unitId, seq: boardUnitClickSeqRef.current });
      setSelectedUnitIds((prev) => {
        if (prev.includes(unitId)) {
          return prev.filter((id) => id !== unitId);
        } else {
          return [...prev, unitId];
        }
      });
    },
    [unitSelectionMarkers]
  );

  // 共通 Decision 提出パイプライン (Human/AutoGraveTop提出 -> 状態反映 -> 次がAIなら自動連鎖進行)
  const handleDecisionSubmit = useCallback(
    async (
      response: DecisionResponse,
      options?: { autoPass?: boolean; actor?: "human" | "autoGraveTop"; cardName?: string }
    ) => {
      const session = sessionRef.current;
      if (!session) return;

      // チャレンジが既に終了 (CLEARED / FAILED) している場合は意思決定の提出を受け付けない
      if (activeChallengeRef.current && activeChallengeRef.current.status !== "ACTIVE") {
        return;
      }

      // 前のエラーの知らせは、次の手を出したら消す。手を出した後に消すと、その手で出たエラーの知らせまで消える
      setRuntimeNotice(null);
      setSetupNotice(null);

      // モバイル Bottom Sheet を最小化
      setSheetMode("collapsed");

      const actorType = options?.actor ?? "human";
      const keptAutoPass = keptAutoPassRef.current;
      keptAutoPassRef.current = null;

      // 1. Human / AutoGraveTop の判断を提出
      let prevState = JSON.parse(JSON.stringify(session.state));
      const shownState = prevState;
      const selectedPattern =
        currentStep?.type === "WAITING_FOR_DECISION"
          ? currentStep.request.patterns[response.selectedPatternRef]
          : undefined;
      const category =
        actorType === "autoGraveTop"
          ? "AUTO_GRAVE_TOP"
          : selectedPattern?.kind === "PASS"
          ? "PASS"
          : "DECISION_SUBMIT";
      // 次の手を決めたら、前の演出は残さない。2人で1つの画面を使うときのパスでは、まだ流していない演出を残し、渡された人に見せる
      if (actorType === "human" && !(category === "PASS" && activeMatchMode === "humanVsHuman")) animeController.clear();
      addTrace(
        category,
        actorType === "autoGraveTop"
          ? `墓地TOP自動選択送信 (Pattern #${response.selectedPatternRef}: カード ${options?.cardName || ""})`
          : `判断送信 (Pattern #${response.selectedPatternRef}: ${selectedPattern?.patternId || ""})`,
        prevState
      );

      const prevLogEventCount = session.logRecorder.getMatchLog().events.length;
      const submitted = submitWithUnaskedChoices(session, response, createUnaskedAnswerer(activeSeatControllers, activePolicies, keepsGraveTop));
      let nextStep = submitted.step;
      let nextState = JSON.parse(JSON.stringify(session.state));
      const matchEvents = session.logRecorder.getMatchLog().events;

      // 受理された意思決定を記録
      if (currentStep?.type === "WAITING_FOR_DECISION") {
        const entry = createDecisionTranscriptEntry(decisionSeqRef.current++, {
          actor: actorType,
          playerId: currentStep.request.playerId as "p1" | "p2",
          decisionId: response.decisionId,
          stateVersion: response.stateVersion,
          response,
        });
        decisionTranscriptRef.current.push(entry, ...submitted.unasked.map((u) => createUnaskedTranscriptEntry(decisionSeqRef.current++, u)));
      }

      // 選択状態をリセット
      setSelectedUnitIds([]);

      // 墓地TOP自動選択時のアクションログ出力（一番上でないカードを取り出して、そのままにしたときは出さない）
      if (actorType === "autoGraveTop" && !(currentStep?.type === "WAITING_FOR_DECISION" && isGraveTopReselection(currentStep.request))) {
        const cardDisplay = options?.cardName ? ` [${toLogSuits(options.cardName)}]` : "";
        const source = currentStep?.type === "WAITING_FOR_DECISION" ? currentStep.request.source : undefined;
        const owner = source?.type === "ZONE_TOP_SELECTION" ? `${source.playerId === "p1" ? "Player A" : "Player B"} の` : "";
        addLog(`[AUTO_GRAVE_TOP] ${owner}墓地TOPにカード${cardDisplay} を自動選択しました`, "action", nextState);
      }

      // State 遷移からイベントログを自動生成・蓄積 (Human vs AI では閲覧者視点で非公開情報秘匿)
      const viewer = activeMatchMode === "humanVsAi" ? activeHumanSeat : undefined;
      const components = activeMatch?.rulePackage.components ?? [];
      const generatedEvents = ViewerAwareGameEventFormatter.formatStateTransition(
        prevState,
        nextState,
        viewer,
        matchEvents.slice(prevLogEventCount),
        matchEvents
      );
      for (const ev of generatedEvents) {
        addLog(ev.message, ev.level, nextState, ev.privateDetail);
        addTrace("STATE_TRANSITION", ev.message, nextState);
      }
      showFeedback({ events: generatedEvents, prevState, nextState, viewer, shownStates: viewer ? [shownState] : [shownState, nextState], components });

      // Challenge 評価 (Human Decision 直後)
      let isChallengeTerminal = false;
      if (activeChallengeRef.current && activeChallengeRef.current.status === "ACTIVE") {
        const updated = ChallengeEvaluator.evaluate(activeChallengeRef.current, nextStep, nextState);
        activeChallengeRef.current = updated;
        setActiveChallenge(updated);
        if (updated.status !== "ACTIVE") {
          isChallengeTerminal = true;
          if (updated.status === "CLEARED") {
            addLog(`[CHALLENGE_CLEARED] チャレンジ達成！ (${updated.reason})`, "system", nextState);
          } else {
            addLog(`[CHALLENGE_FAILED] チャレンジ失敗 (${updated.reason})`, "system", nextState);
          }
        }
      }

      if (isChallengeTerminal) {
        setCurrentStep(nextStep);
        setGameState(nextState);
        if (nextStep.type === "FINISHED") {
          const winnerName =
            nextState.players?.[nextStep.result.winner || ""]?.name ||
            (nextStep.result.winner === "p1" ? "Player A" : "Player B");
          addLog(`[FINISH] ゲーム終了: 勝者【${winnerName}】(${nextStep.result.reason})`, "system", nextState);
          addTrace("GAME_FINISHED", `勝者: ${winnerName} (${nextStep.result.reason})`, nextState);
        }
        return;
      }

      // コストや誘発で選ぶ画面がはさまったら、選び終わるまで PASS を残しておく。相手が何かをリクエストしたら、残さない
      let isAutoPassDue = options?.autoPass ?? false;
      const kept =
        options?.autoPass && currentStep?.type === "WAITING_FOR_DECISION"
          ? { playerId: currentStep.request.playerId, eventsFrom: prevLogEventCount }
          : keptAutoPass;
      if (kept) {
        const verdict = judgeKeptAutoPass(kept, nextStep, matchEvents);
        if (verdict === "keep") keptAutoPassRef.current = kept;
        if (verdict === "pass") isAutoPassDue = true;
      }

      // 「リクエスト＆PASS」が指定されており、次のステップが同一プレイヤーの判断要求（PASS可能）なら自動PASS (Human操作補助)
      if (
        isAutoPassDue &&
        nextStep.type === "WAITING_FOR_DECISION" &&
        currentStep?.type === "WAITING_FOR_DECISION" &&
        nextStep.request.playerId === currentStep.request.playerId &&
        isHumanSeat(activeSeatControllers, nextStep.request.playerId)
      ) {
        const autoPassIndex = nextStep.request.patterns.findIndex((p) => p.kind === "PASS");
        if (autoPassIndex !== -1) {
          const autoPassPlayer = nextStep.request.playerId === "p1" ? "Player A" : "Player B";
          addLog(`[AUTO_PASS] ${autoPassPlayer} が自動 PASS しました (リクエスト＆PASS)`, "action", nextState);
          addTrace("AUTO_PASS", `${autoPassPlayer} 自動PASS`, nextState);

          prevState = JSON.parse(JSON.stringify(session.state));
          const autoPassRequest = nextStep.request;
          const autoPassResponse: DecisionResponse = {
            decisionId: autoPassRequest.decisionId,
            stateVersion: autoPassRequest.stateVersion,
            selectedPatternRef: autoPassIndex,
          };
          const autoPassPrevLogCount = session.logRecorder.getMatchLog().events.length;
          nextStep = session.submitDecision(autoPassResponse);
          nextState = JSON.parse(JSON.stringify(session.state));
          const autoPassMatchEvents = session.logRecorder.getMatchLog().events;

          // 受理された AutoPass 意思決定を記録
          const entry = createDecisionTranscriptEntry(decisionSeqRef.current++, {
            actor: "autoPass",
            playerId: autoPassRequest.playerId as "p1" | "p2",
            decisionId: autoPassResponse.decisionId,
            stateVersion: autoPassResponse.stateVersion,
            response: autoPassResponse,
          });
          decisionTranscriptRef.current.push(entry);

          // Challenge 評価 (AutoPass 直後)
          if (activeChallengeRef.current && activeChallengeRef.current.status === "ACTIVE") {
            const updated = ChallengeEvaluator.evaluate(activeChallengeRef.current, nextStep, nextState);
            activeChallengeRef.current = updated;
            setActiveChallenge(updated);
            if (updated.status !== "ACTIVE") {
              isChallengeTerminal = true;
              if (updated.status === "CLEARED") {
                addLog(`[CHALLENGE_CLEARED] チャレンジ達成！ (${updated.reason})`, "system", nextState);
              } else {
                addLog(`[CHALLENGE_FAILED] チャレンジ失敗 (${updated.reason})`, "system", nextState);
              }
            }
          }

          const autoEvents = ViewerAwareGameEventFormatter.formatStateTransition(
            prevState,
            nextState,
            viewer,
            autoPassMatchEvents.slice(autoPassPrevLogCount),
            autoPassMatchEvents
          );
          for (const ev of autoEvents) {
            addLog(ev.message, ev.level, nextState, ev.privateDetail);
            addTrace("STATE_TRANSITION", ev.message, nextState);
          }
          showFeedback({ events: autoEvents, prevState, nextState, viewer, shownStates: viewer ? [shownState] : [shownState, nextState], components });

          if (isChallengeTerminal) {
            setCurrentStep(nextStep);
            setGameState(nextState);
            if (nextStep.type === "FINISHED") {
              const winnerName =
                nextState.players?.[nextStep.result.winner || ""]?.name ||
                (nextStep.result.winner === "p1" ? "Player A" : "Player B");
              addLog(`[FINISH] ゲーム終了: 勝者【${winnerName}】(${nextStep.result.reason})`, "system", nextState);
              addTrace("GAME_FINISHED", `勝者: ${winnerName} (${nextStep.result.reason})`, nextState);
            }
            return;
          }
        }
      }

      if (generatedEvents.length > 0) {
        setLatestEventMessage(generatedEvents[generatedEvents.length - 1].message);
      }

      // 2. 次の手番が AI (POLICY) または PROGRESSED の場合、自動進行ループを実行
      const shouldAutoAdvance =
        !isChallengeTerminal &&
        activeMatchMode === "humanVsAi" &&
        (nextStep.type === "PROGRESSED" ||
          (nextStep.type === "WAITING_FOR_DECISION" &&
            !isHumanSeat(activeSeatControllers, nextStep.request.playerId)));

      if (shouldAutoAdvance) {
        setIsAiProcessing(true);

        const challengeStatusBeforeAi = activeChallengeRef.current?.status;
        const aiResult = await advanceAutomatedDecisions(
          session,
          nextStep,
          activeSeatControllers,
          activePolicies,
          {
            viewerPlayerId: activeHumanSeat,
            shouldStopAfterStep: activeChallengeRef.current ? createChallengeStopHook() : undefined,
          }
        );

        // 中断または別対戦開始後に、旧セッションの結果を描画しない。
        if (sessionRef.current !== session) return;
        setIsAiProcessing(false);

        const { entries: aiEntries, nextSeq: afterAiSeq } =
          createAutomatedDecisionTranscriptEntries(decisionSeqRef.current, aiResult.records);
        decisionTranscriptRef.current.push(...aiEntries);
        decisionSeqRef.current = afterAiSeq;

        for (const rec of aiResult.records) {
          addTrace(
            "AI_DECISION",
            `[AI ${rec.policyDescriptor.name || rec.policyDescriptor.kind}] selected Pattern #${rec.response.selectedPatternRef}`,
            rec.prevState
          );
          for (const ev of rec.generatedEvents) {
            addLog(ev.message, ev.level, rec.nextState, ev.privateDetail);
            addTrace("STATE_TRANSITION", ev.message, rec.nextState);
          }
          if (rec.generatedEvents.length > 0) {
            setLatestEventMessage(rec.generatedEvents[rec.generatedEvents.length - 1].message);
          }
          showFeedback({ events: rec.generatedEvents, prevState: rec.prevState, nextState: rec.nextState, viewer, shownStates: [shownState, session.state], components });
        }

        if (aiResult.status === "TECHNICAL_ERROR") {
          reportError(aiResult.error, "AI_ERROR", "AI Policy 実行時エラー", "AI の手番でエラーが起きました。", activeMatch);
          setCurrentStep(aiResult.lastStep || nextStep);
          setGameState(JSON.parse(JSON.stringify(session.state)));
          return;
        }

        nextStep = aiResult.step;
        nextState = JSON.parse(JSON.stringify(session.state));

        // Challenge 評価 (AI 進行後: まだ ACTIVE の場合は最終ステップで評価)
        if (activeChallengeRef.current && activeChallengeRef.current.status === "ACTIVE") {
          const updated = ChallengeEvaluator.evaluate(activeChallengeRef.current, nextStep, nextState);
          activeChallengeRef.current = updated;
          setActiveChallenge(updated);
        }

        // AI 進行中 (hook) または進行直後に Terminal に遷移した場合にログ出力
        if (
          challengeStatusBeforeAi === "ACTIVE" &&
          activeChallengeRef.current &&
          activeChallengeRef.current.status !== "ACTIVE"
        ) {
          const term = activeChallengeRef.current;
          if (term.status === "CLEARED") {
            addLog(`[CHALLENGE_CLEARED] チャレンジ達成！ (${term.reason})`, "system", nextState);
          } else {
            addLog(`[CHALLENGE_FAILED] チャレンジ失敗 (${term.reason})`, "system", nextState);
          }
        }
      }

      setCurrentStep(nextStep);
      setGameState(nextState);

      // プレイヤー交代時の Pass-and-Play オーバーレイ制御 (Human vs Human のみ)
      if (nextStep.type === "WAITING_FOR_DECISION") {
        const newPlayerId = nextStep.request.playerId;
        if (
          activeMatchMode === "humanVsHuman" &&
          enablePassAndPlay &&
          newPlayerId !== lastActivePlayerRef.current
        ) {
          setPendingPlayerKey(newPlayerId);
          setIsPassAndPlayWaiting(true);
        }
        lastActivePlayerRef.current = newPlayerId;
        addTrace("WAITING_DECISION", `判断待機 (${newPlayerId})`, nextState);
      } else if (nextStep.type === "FINISHED") {
        const winnerName =
          nextState.players?.[nextStep.result.winner || ""]?.name ||
          (nextStep.result.winner === "p1" ? "Player A" : "Player B");
        addLog(`[FINISH] ゲーム終了: 勝者【${winnerName}】(${nextStep.result.reason})`, "system", nextState);
        addTrace("GAME_FINISHED", `勝者: ${winnerName} (${nextStep.result.reason})`, nextState);
      }
    },
    [
      activeMatchMode,
      activeHumanSeat,
      activeSeatControllers,
      activePolicies,
      activeMatch,
      enablePassAndPlay,
      keepsGraveTop,
      currentStep,
      showFeedback,
      animeController,
      addLog,
      addTrace,
      reportError,
    ]
  );

  // 人が選んだ手を出す。エンジンの例外は、ここで1回だけ受けて知らせる（墓地TOPの自動選択の例外は、自動選択の側で受ける）
  const handleHumanSubmit = useCallback(
    async (response: DecisionResponse, options?: { autoPass?: boolean }) => {
      try {
        await handleDecisionSubmit(response, options);
      } catch (err: any) {
        console.error("handleDecisionSubmit エラー:", err);
        pressedCardsRef.current = []; // どこまで進んだか分からないので、押した札で決めずに、もう一度聞く
        const message = canStillAnswer(sessionRef.current, response)
          ? "エラーが起きたため、選んだ操作を受け付けませんでした。対戦は続けられます。"
          : "操作の途中でエラーが起きました。";
        reportError(err, "DECISION_ERROR", "操作エラー", message, activeMatch);
        setSubmitErrorCount((n) => n + 1);
      }
    },
    [handleDecisionSubmit, activeMatch, reportError]
  );

  // 「カードを押して遊ぶ」で選んだ手も、選ぶ欄と同じ所へ渡す
  const handlePressAnswer = useCallback(
    ({ ref, autoPass, laterToken }: PressAnswer) => {
      const session = sessionRef.current;
      if (!session || currentStep?.type !== "WAITING_FOR_DECISION") return;
      const { decisionId, stateVersion } = currentStep.request;
      if (laterToken) pressedCardsRef.current = [...pressedCardsRef.current, { token: laterToken, eventsFrom: session.logRecorder.getMatchLog().events.length }];
      handleHumanSubmit({ decisionId, stateVersion, selectedPatternRef: ref }, { autoPass });
    },
    [currentStep, handleHumanSubmit]
  );

  // 意思決定履歴から取り消し可能な Human Decision が存在するか判定 (Scenario 起点時は未対応のため不可)
  const canUndo = Boolean(
    !isAiProcessing &&
    activeMatch &&
    !activeMatch.isScenario &&
    sessionRef.current &&
    findUndoTruncationIndex(decisionTranscriptRef.current) >= 0
  );

  // In-Game Undo ハンドラ (直前の Human Decision 前まで fresh GameSession & AI Policy 状態を再構築)
  const handleUndo = useCallback(async () => {
    if (!sessionRef.current || !activeMatch) return;
    if (activeMatch.isScenario) {
      setShareNotice({
        type: "error",
        message: "Scenarioから開始した対戦のUndoは現在未対応です",
      });
      setTimeout(() => {
        setShareNotice((prev) => (prev?.type === "error" ? null : prev));
      }, 3000);
      return;
    }
    const currentTranscript = decisionTranscriptRef.current;
    const targetCount = findUndoTruncationIndex(currentTranscript);
    if (targetCount < 0) return;

    const targetTranscript = currentTranscript.slice(0, targetCount);

    // 1. fresh GameSession を決定論的に再構築 (成立済み Rare Card 選択を引き継ぐ)
    const recon = reconstructMatch(
      buildUndoReconstructParams({
        activeMatch,
        targetTranscript,
        catalog,
        fullRulePackage,
        allowUnimplemented: isPreviewMode,
      })
    );

    if (recon.status !== "SUCCESS") {
      const reason = recon.status === "DIVERGED" ? recon.message : `${recon.error}\n${recon.stack ?? ""}`;
      reportError(reason, "UNDO_ERROR", "Undo 失敗", "1つ前の判断に戻せませんでした。", activeMatch);
      return;
    }

    // 2. Human vs AI の場合、AI Policy の PRNG 状態を巻き戻し
    let newPolicies = activePolicies;
    if (activeMatchMode === "humanVsAi") {
      try {
        const freshPolicies = PlaytestPolicyFactory.createPoliciesForMatch(
          activeSeatControllers,
          activeMatch.seed,
          activeMatch.regulationId,
          activeMatch.rulePackage
        );

        for (const item of recon.replayedDecisions) {
          if (item.entry.actor === "policy") {
            const policy = freshPolicies[item.entry.playerId];
            if (policy) {
              const resp = policy.choose(item.request);
              if (resp.selectedPatternRef !== item.entry.response.selectedPatternRef) {
                throw new Error(
                  `Policy PRNG state mismatch at seq ${item.entry.seq}: expected pattern ${item.entry.response.selectedPatternRef}, got ${resp.selectedPatternRef}`
                );
              }
            }
          }
        }
        newPolicies = freshPolicies;
      } catch (err: any) {
        reportError(err, "UNDO_ERROR", "AI Policy 状態復元エラー", "AI の状態を戻せないため、1つ前の判断に戻せませんでした。", activeMatch);
        return;
      }
    }

    // 3. live session / activePolicies を安全に置換
    sessionRef.current = recon.session;
    setGameState(recon.currentGameState);
    setCurrentStep(recon.currentStep);
    setActivePolicies(newPolicies);

    // 4. Transcript と decisionSeq の巻き戻し (連続性を厳格に保証)
    decisionTranscriptRef.current = targetTranscript;
    decisionSeqRef.current =
      targetTranscript.length === 0
        ? 1
        : (targetTranscript[targetTranscript.length - 1]?.seq ?? targetTranscript.length) + 1;

    // 5. UI 状態の完全クリア & 再同期
    setSelectedUnitIds([]);
    setUnitSelectionMarkers(new Map());
    setHighlightedRequestId(null);
    keptAutoPassRef.current = null;
    pressedCardsRef.current = [];
    autoGraveTopSubmittingRef.current = false;
    autoGraveTopConsecutiveCountRef.current = 0;
    lastAutoGraveTopDecisionIdRef.current = null;
    resetFeedbackFlash();
    setIsAiProcessing(false);
    setRuntimeNotice(null);
    setSetupNotice(null);
    setSheetMode("collapsed");
    setLatestEventMessage("Undo により直前の判断へ戻りました");

    // Pass-and-Play 秘密情報漏洩防止 & 手番再同期 (Human vs Human)
    if (activeMatchMode === "humanVsHuman") {
      if (recon.currentStep.type === "WAITING_FOR_DECISION") {
        const targetPlayerId = recon.currentStep.request.playerId;
        setPendingPlayerKey(targetPlayerId);
        lastActivePlayerRef.current = targetPlayerId;
        if (enablePassAndPlay) {
          setIsPassAndPlayWaiting(true);
        } else {
          setIsPassAndPlayWaiting(false);
        }
      } else {
        setIsPassAndPlayWaiting(false);
      }
    } else {
      setIsPassAndPlayWaiting(false);
    }

    // logs / traces を安全に再同期 (未来履歴・過去履歴を完全クリア)
    setLogs([
      {
        id: "log-undo-resync",
        timestamp: new Date().toLocaleTimeString(),
        message: `[UNDO] 直前の判断を取り消し、対戦状態を Decision #${decisionSeqRef.current} 開始前へ再同期しました`,
        level: "action",
      },
    ]);

    const undoTrace: TraceEntry = {
      seq: 1,
      stateVersion: recon.currentGameState?.stateVersion ?? recon.currentGameState?.version ?? 1,
      timestamp: new Date().toLocaleTimeString(),
      category: "UNDO",
      turnPlayer: recon.currentGameState?.turnPlayer,
      chancePlayer: recon.currentGameState?.chancePlayer,
      stageDepth: recon.currentGameState?.stage?.requests?.length || 0,
      message: `Undo executed: replayed ${recon.executedDecisions} decisions`,
    };
    setTraces([undoTrace]);
    seqRef.current = 2;
  }, [
    activeMatch,
    activeMatchMode,
    activeSeatControllers,
    activePolicies,
    enablePassAndPlay,
    catalog,
    fullRulePackage,
    resetFeedbackFlash,
    reportError,
  ]);

  // Pass-and-Play 準備完了ハンドラ
  const handlePassAndPlayReady = useCallback(() => {
    setIsPassAndPlayWaiting(false);
  }, []);

  // 墓地TOPの自動選択 (userPreferences.graveTopSelectionMode === "auto")
  useEffect(() => {
    if (!activeMatch) {
      autoGraveTopConsecutiveCountRef.current = 0;
      lastAutoGraveTopDecisionIdRef.current = null;
      return;
    }
    if (userPreferences.graveTopSelectionMode !== "auto") return;
    if (currentStep?.type !== "WAITING_FOR_DECISION") {
      autoGraveTopConsecutiveCountRef.current = 0;
      return;
    }
    if (currentStep.request.source?.type !== "ZONE_TOP_SELECTION") {
      autoGraveTopConsecutiveCountRef.current = 0;
      return;
    }
    if (isAiProcessing) return;

    // Pass-and-Play 端末受け渡しオーバーレイ表示中は自動選択を保留 (受け渡し後に実行)
    if (isPassAndPlayWaiting) return;

    // 二重送信・同一リクエストの重複処理防止
    if (autoGraveTopSubmittingRef.current) return;
    if (lastAutoGraveTopDecisionIdRef.current === currentStep.request.decisionId) return;

    // 人間プレイヤーの席か確認
    const reqPlayerId = currentStep.request.playerId;
    const isHuman =
      activeMatchMode === "humanVsHuman"
        ? true
        : isHumanSeat(activeSeatControllers, reqPlayerId);

    if (!isHuman) return;

    // 連続実行回数ガード (最大10回などのフェイルセーフ)
    if (autoGraveTopConsecutiveCountRef.current >= 10) {
      lastAutoGraveTopDecisionIdRef.current = currentStep.request.decisionId; // 同じ知らせを2回出さない
      console.warn("AutoGraveTop: 連続実行回数上限(10回)に達したため自動選択を中断しました。");
      addLog(
        "[AUTO_GRAVE_TOP_LIMIT] 墓地TOP自動選択の連続実行上限(10回)に達したため、自動進行を中断しました。",
        "system"
      );
      setRuntimeNotice({
        type: "TECHNICAL_ERROR",
        title: "自動選択の上限到達",
        message:
          "墓地TOP自動選択の連続実行上限(10回)に達したため、自動進行を中断しました。手動で操作を完了してください。",
        environmentName: activeMatch?.environmentName ?? "Core Battle",
        seed: activeMatch?.seed,
      });
      return;
    }

    autoGraveTopSubmittingRef.current = true;
    lastAutoGraveTopDecisionIdRef.current = currentStep.request.decisionId;
    autoGraveTopConsecutiveCountRef.current += 1;

    try {
      const autoResult = selectAutoGraveTopCandidate({
        request: currentStep.request,
        matchSeed: activeMatch.seed,
        stateVersion: currentStep.request.stateVersion,
      });

      const response: DecisionResponse = {
        decisionId: currentStep.request.decisionId,
        stateVersion: currentStep.request.stateVersion,
        selectedPatternRef: autoResult.selectedPatternRef,
      };

      const cardName = resolveCardDisplayName(
        autoResult.selectedCardId,
        sessionRef.current?.state,
        currentStep.request
      );

      handleDecisionSubmit(response, { actor: "autoGraveTop", cardName })
        .catch((err: any) => {
          console.error("AutoGraveTop handleDecisionSubmit エラー:", err);
          const message = `墓地TOPの自動送信中にエラーが発生しました。${canStillAnswer(sessionRef.current, response) ? "手動で操作を行ってください。" : ""}`;
          reportError(err, "AUTO_GRAVE_TOP_ERROR", "墓地TOP自動送信エラー", message, activeMatch);
        })
        .finally(() => {
          autoGraveTopSubmittingRef.current = false;
          setAutoGraveTopDoneCount((n) => n + 1);
        });
    } catch (err: any) {
      autoGraveTopSubmittingRef.current = false;
      console.error("AutoGraveTop 実行エラー:", err);
      reportError(err, "AUTO_GRAVE_TOP_ERROR", "墓地TOP自動選択エラー", "墓地TOPの自動選択中にエラーが発生しました。手動で選択を行ってください。", activeMatch);
    }
  }, [
    currentStep,
    userPreferences.graveTopSelectionMode,
    activeMatch,
    activeMatchMode,
    activeSeatControllers,
    isAiProcessing,
    isPassAndPlayWaiting,
    autoGraveTopDoneCount,
    handleDecisionSubmit,
    reportError,
  ]);


  // 診断データ一括保存 (Playtest Diagnostic Bundle v1 - Scenario 起点対戦は未対応のため不可)
  const isDiagnosticAvailable = Boolean(activeMatch && !activeMatch.isScenario && activePlaytestSettings && sessionRef.current);

  // 現在の対戦状態から PlaytestDiagnosticBundleV1 を構築する共通ヘルパー
  const buildCurrentDiagnosticBundle = useCallback((): PlaytestDiagnosticBundleV1 | null => {
    const session = sessionRef.current;
    if (!session || !activeMatch || activeMatch.isScenario || !activePlaytestSettings) return null;

    // session.state を正とする (UI snapshot の gameState ではなく Session state のディープコピー)
    const generatedAt = new Date().toISOString();
    const build = {
      sha: (import.meta as any).env?.VITE_BUILD_SHA ? String((import.meta as any).env.VITE_BUILD_SHA) : "local",
      ref: (import.meta as any).env?.VITE_BUILD_REF ? String((import.meta as any).env.VITE_BUILD_REF) : "local",
    };
    const rawState = captureDiagnosticRawState(session.state);

    return buildPlaytestDiagnosticBundleV1(
      assemblePlaytestDiagnosticBundleParams({
        build,
        generatedAt,
        activeMatch,
        activePlaytestSettings,
        activeSeatControllers,
        rawState,
        logs,
        traces,
        canonicalMatchLog: session.getMatchLog(),
        currentStep,
        decisionTranscript: decisionTranscriptRef.current,
        feedbacks,
        runtimeNotice: runtimeNotice || undefined,
      })
    );
  }, [
    activeMatch,
    activePlaytestSettings,
    activeSeatControllers,
    logs,
    currentStep,
    traces,
    runtimeNotice,
    feedbacks,
  ]);

  const handleDownloadDiagnostic = useCallback(() => {
    if (activeMatch?.isScenario) {
      setShareNotice({
        type: "error",
        message: "Scenarioから開始した対戦の診断データ保存は現在未対応です",
      });
      setTimeout(() => {
        setShareNotice((prev) => (prev?.type === "error" ? null : prev));
      }, 3000);
      return;
    }

    const bundle = buildCurrentDiagnosticBundle();
    if (!bundle || !activeMatch) return;

    const filename = generateDiagnosticFilename({
      environmentName: activeMatch.environmentName,
      seed: activeMatch.seed,
      generatedAt: bundle.generatedAt,
    });

    downloadJsonFile(filename, bundle);
  }, [buildCurrentDiagnosticBundle, activeMatch]);

  // 現在の対戦を直接 Replay Viewer で開くハンドラ (未対戦時は空の JSON 読込用 Viewer を開く)
  const handleOpenCurrentReplay = useCallback(() => {
    if (activeMatch) {
      if (activeMatch.isScenario) {
        setShareNotice({
          type: "error",
          message: "Scenarioから開始した対戦のReplayは現在未対応です",
        });
        setTimeout(() => {
          setShareNotice((prev) => (prev?.type === "error" ? null : prev));
        }, 3000);
        return;
      }

      const bundle = buildCurrentDiagnosticBundle();
      if (!bundle) {
        // Fail-closed: 対戦中状態が存在するにもかかわらず Bundle 生成に失敗した場合
        setShareNotice({
          type: "error",
          message: "現在の対戦データ生成に失敗したためReplayを開けませんでした",
        });
        setTimeout(() => {
          setShareNotice((prev) => (prev?.type === "error" ? null : prev));
        }, 3000);
        return;
      }
      setReplayViewerInitialBundle(bundle);
      setReplayViewerInitialSource("live");
      setIsReplayViewerOpen(true);
    } else {
      setReplayViewerInitialBundle(null);
      setReplayViewerInitialSource(null);
      setIsReplayViewerOpen(true);
    }
  }, [activeMatch, buildCurrentDiagnosticBundle]);

  // Replay 検証サービス連携（現在進行中の対戦には一切影響を与えない）
  const currentBuildSha = (import.meta as any).env?.VITE_BUILD_SHA
    ? String((import.meta as any).env.VITE_BUILD_SHA)
    : "local";

  const handleVerifyReplayBundle = useCallback(
    (bundle: unknown) => {
      return verifyDiagnosticReplayBundleV1(bundle, {
        currentBuildSha,
        catalog,
        fullRulePackage,
        allowUnimplemented: isPreviewMode,
      });
    },
    [currentBuildSha, catalog, fullRulePackage, isPreviewMode]
  );

  // UI 閲覧者視点 ID (bottomPlayerKey & topPlayerKey):
  // PlaytestPerspectiveResolver (共通 Pure Helper) により優先度を解決
  const { bottomPlayerKey, topPlayerKey } = useMemo(() => {
    return PlaytestPerspectiveResolver.resolvePerspective({
      matchMode: activeMatchMode,
      activeHumanSeat,
      currentStep,
      gameState,
    });
  }, [activeMatchMode, activeHumanSeat, currentStep, gameState]);

  const uiViewerPlayerId: PlayerKey = bottomPlayerKey;

  // 通常盤面表示用 Observation (常に uiViewerPlayerId 視点から生成し、AI の秘密情報を完全秘匿)
  const boardObservation = useMemo(() => {
    if (!gameState) return undefined;
    return ObservationFactory.createObservation(gameState, uiViewerPlayerId, { components: activeMatch?.rulePackage.components });
  }, [gameState, uiViewerPlayerId, activeMatch]);

  const hasTrumpZone = hasTrumps(activeMatch?.rulePackage);

  // ステージのリクエスト。対象のユニットの ID を、boardObservation と同じ名前にそろえる（見えないユニットの ID は出さない）
  const stageRequests = useMemo(
    () => stageRequestsFor(gameState, uiViewerPlayerId),
    [gameState, uiViewerPlayerId]
  );

  // 全プレイヤーの Fog (boardObservation 基準)
  const allPlayersFog = useMemo(() => {
    const fogs: any[] = [];
    if (boardObservation?.players && Array.isArray(boardObservation.players)) {
      for (const p of boardObservation.players) {
        if (Array.isArray(p.fog)) {
          for (const f of p.fog) {
            fogs.push(f);
          }
        }
      }
    }
    return fogs;
  }, [boardObservation]);

  // 戦闘関係番号プレゼンテーション (①, ②, ...) の生成 (boardObservation 基準)
  const battleRelationMap = useMemo(() => {
    return BattleRelationPresenter.buildPresentationMap(gameState, boardObservation);
  }, [gameState, boardObservation]);

  // decisionId 切替時の盤面選択リセット & モバイルシート最小化
  useEffect(() => {
    setSelectedUnitIds([]);
    setSheetMode("collapsed");
  }, [currentStep?.type === "WAITING_FOR_DECISION" ? currentStep.request.decisionId : null]);

  // 人間プレイヤーの判断待機中フラグ
  const isChallengeTerminal = Boolean(
    activeChallenge && activeChallenge.status !== "ACTIVE"
  );

  const isHumanTurnWaiting =
    !isChallengeTerminal &&
    currentStep?.type === "WAITING_FOR_DECISION" &&
    (activeMatchMode === "humanVsHuman" || currentStep.request.playerId === activeHumanSeat) &&
    !isAiProcessing;

  // 画面に出ている判断に人が答えて、対戦を続けられるか。エラーの知らせに「停止しました」と書くのは、続けられないときだけ
  const canContinue = isHumanTurnWaiting && canStillAnswer(sessionRef.current, currentStep.request);

  // 選択肢から1つ選ぶ判断（効果の選択、墓地TOP、始める前の選択など）が来たら Bottom Sheet を自動展開
  const lastAutoOpenedDecisionIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (
      !isDesktop &&
      isHumanTurnWaiting &&
      currentStep?.type === "WAITING_FOR_DECISION" &&
      describeDecisionKind(currentStep.request).layout === "choice"
    ) {
      if (lastAutoOpenedDecisionIdRef.current !== currentStep.request.decisionId) {
        lastAutoOpenedDecisionIdRef.current = currentStep.request.decisionId;
        if (sheetMode === "collapsed") {
          setSheetMode("half");
        }
      }
    }
  }, [isDesktop, isHumanTurnWaiting, currentStep, sheetMode]);

  // モーダルまたは交代待機表示中フラグ
  const isModalOpen =
    isMobileMenuOpen ||
    isReplayVerifyModalOpen ||
    isReplayViewerOpen ||
    isScenarioBuilderOpen ||
    showReturnToSetupConfirmation ||
    isPassAndPlayWaiting;

  // キーボードショートカット (P: PASS)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isPassAndPlayWaiting || isAiProcessing || !isHumanTurnWaiting || isModalOpen) return;
      if (e.isComposing || (e as any).keyCode === 229 || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) {
        return;
      }

      if (currentStep?.type === "WAITING_FOR_DECISION") {
        const passIndex = currentStep.request.patterns.findIndex((p) => p.kind === "PASS");

        // P キーで PASS
        if ((e.key === "p" || e.key === "P") && !e.ctrlKey && !e.metaKey && !e.altKey) {
          if (passIndex !== -1) {
            e.preventDefault();
            handleHumanSubmit({
              decisionId: currentStep.request.decisionId,
              stateVersion: currentStep.request.stateVersion,
              selectedPatternRef: passIndex,
            });
          }
        }
      }
    };

    if (typeof window !== "undefined") {
      window.addEventListener("keydown", handleKeyDown);
      return () => {
        window.removeEventListener("keydown", handleKeyDown);
      };
    }
  }, [currentStep, isPassAndPlayWaiting, isAiProcessing, isHumanTurnWaiting, isModalOpen, handleHumanSubmit]);

  if (presetValidationErrors.length > 0) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-100 p-4 text-zinc-950 font-sans">
        <div className="max-w-lg rounded-lg border-2 border-red-600 bg-white p-6 shadow-xl">
          <div className="flex items-center gap-2 mb-2 font-mono">
            <span className="px-2 py-0.5 rounded bg-red-600 text-white text-xs font-black">[ERROR]</span>
            <h2 className="text-base font-bold text-zinc-950">プリセットバリデーションエラー</h2>
          </div>
          <p className="text-xs text-zinc-600 mb-4">
            初期盤面プリセットの整合性チェックに失敗しました。定義を確認してください。
          </p>
          <ul className="list-disc list-inside space-y-1 text-red-700 font-mono bg-red-50 p-3 rounded border border-red-200 mb-4">
            {presetValidationErrors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
          <button
            onClick={handleConfirmReturnToSetup}
            className="w-full py-2 bg-zinc-950 hover:bg-zinc-800 text-white font-bold rounded shadow transition text-xs font-mono min-h-[44px]"
          >
            対戦設定に戻る
          </button>
        </div>
      </div>
    );
  }

  // PlayerBoardViewModel の生成 (通常盤面は常に boardObservation 準拠)
  const bottomViewModel = gameState
    ? PlayerObservationPresenter.buildPlayerViewModel(
        bottomPlayerKey,
        boardObservation,
        gameState,
        uiViewerPlayerId
      )
    : null;
  const topViewModel = gameState
    ? PlayerObservationPresenter.buildPlayerViewModel(
        topPlayerKey,
        boardObservation,
        gameState,
        uiViewerPlayerId
      )
    : null;
  const p1ViewModel = bottomPlayerKey === "p1" ? bottomViewModel : topViewModel;
  const p2ViewModel = bottomPlayerKey === "p2" ? bottomViewModel : topViewModel;

  // DecisionPanel のコンテンツ生成 (人間待機中のみ表示し、AI Step の patterns は非表示)
  const attempt = currentStep?.type === "WAITING_FOR_DECISION" ? `${currentStep.request.decisionId}:${submitErrorCount}` : "";
  const decisionPanelContent = isHumanTurnWaiting && currentStep.request.source?.type === "SETUP_SELECTION" ? (
    <SetupSelectionPanel
      key={attempt}
      request={currentStep.request}
      onSubmit={handleHumanSubmit}
      onUndo={handleUndo}
      canUndo={canUndo}
      disabled={isModalOpen}
    />
  ) : isHumanTurnWaiting ? (
    <DecisionPanel
      key={attempt}
      request={currentStep.request}
      onSubmit={handleHumanSubmit}
      onSelectionMarkersChange={setUnitSelectionMarkers}
      selectedUnitIdsFromBoard={selectedUnitIds}
      lastBoardUnitClick={lastBoardUnitClick}
      draftStateRef={decisionDraftStateRef}
      onHighlightRequest={handleHighlightRequest}
      battleRelationMap={battleRelationMap}
      onUndo={handleUndo}
      canUndo={canUndo}
      disabled={isModalOpen}
      describeEmptyChoice={(actionId, payment, keyCardIds) => describeEmptyChoice(actionId, gameState, currentStep.request.playerId, payment, keyCardIds)}
      describeSelfDamage={(actionId, targetRequestId) => describeSelfDamage(actionId, targetRequestId, gameState)}
    />

  ) : isAiProcessing ? (
    <div className="p-4 bg-white rounded border border-zinc-200 text-center font-mono shadow-sm">
      <div className="text-xs font-bold text-zinc-800 animate-pulse">AI 操作中…</div>
      <div className="text-[10px] text-zinc-500 mt-1">AI が手番・効果の判断を行っています</div>
    </div>
  ) : null;

  // 画面を次の人に渡すまで、盤面・選択肢・デバッグを描かない。ぼかして重ねるだけでは、次の人の手札の色が透けて見え、DOM にも残る
  const isHandingOver = activeMatchMode === "humanVsHuman" && isPassAndPlayWaiting;
  // 今見ている人の分だけ。次の人に渡すまでは、だれの分も出さない
  const visibleLogDetails = new Map(isHandingOver ? [] : privateLogDetails.filter((d) => d.viewer === uiViewerPlayerId).map((d) => [d.logId, d.text] as const));

  const isFontEnlarged = userPreferences.fontScale === "130%" || userPreferences.fontScale === "150%";
  const lockDesktopHeight = Boolean(activeMatch) && !isFontEnlarged;
  // 卓はデスクトップだけ。狭い画面は、今までどおり一覧の盤面
  const showsTable = isDesktop && userPreferences.boardStyle !== "list";

  // カードを押して遊ぶ。始める前の選択と、「一覧から選ぶ」を押した判断だけは、選ぶ欄を出す
  const canPressCards = showsTable && activeMatchMode === "humanVsAi";
  const pressesCards = canPressCards && userPreferences.pressCards === true;
  const isSettingUp = isHumanTurnWaiting && currentStep.request.source?.type === "SETUP_SELECTION";
  const isListOpen = isHumanTurnWaiting && listedAttempt === attempt;
  const showsDecisionPanel = !pressesCards || isSettingUp || isListOpen;
  const showsRightPane = !pressesCards || !userPreferences.hidesSidePane || isSettingUp || isListOpen;
  const pressRequest = isHumanTurnWaiting && !isSettingUp && !isListOpen ? currentStep.request : undefined;

  // AI との対戦では、画面の名前を「あなた」「相手」にする
  return (
    <SeatViewerProvider value={activeMatch && activeMatchMode === "humanVsAi" ? activeHumanSeat : undefined}>
    <div
      data-testid="playtest-root-container"
      className={`flex flex-col min-h-screen ${
        lockDesktopHeight ? "lg:h-screen lg:overflow-hidden" : "min-h-[100dvh] overflow-y-auto"
      } bg-[#f7f7f8] text-zinc-950 font-sans selection:bg-zinc-950 selection:text-white`}
    >
      {/* Action Feedback Flash (トップフロート通知) */}
      <ActionFeedbackFlash
        item={feedbackFlashItem}
        pendingCount={feedbackFlashPendingCount}
        onSkip={skipFeedbackFlash}
      />

      {/* 画面ヘッダー (全解像度対応・1行スリム常設バー + 統合設定メニュー導線) */}
      <header
        data-testid="playtest-top-header"
        className="flex items-center justify-between gap-2 px-3 py-1.5 bg-white border-b border-zinc-200 shadow-sm sticky top-0 z-30 min-h-[48px]"
      >
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1">
          {/* ロゴ + ブランドタイトル */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <img
              src={logoUrl}
              alt="BlackPoker Logo"
              className="w-6 h-6 transition-transform hover:scale-105"
            />
            <div className="flex flex-col">
              <span
                style={{ fontFamily: '"Times New Roman", Times, serif', fontWeight: 700 }}
                className="text-base tracking-wide text-zinc-950 leading-none"
              >
                BlackPoker
              </span>
              <span className="text-[8px] font-mono text-zinc-500 font-bold tracking-wider leading-none mt-0.5">
                SIMULATOR PLAYTEST
              </span>
            </div>
          </div>

          <div className="h-4 w-px bg-zinc-300 mx-0.5 hidden md:block shrink-0" />

          {/* バッジ群 */}
          <div className="hidden md:flex items-center gap-1.5 font-mono shrink-0">
            <span className="px-1.5 py-0.2 text-[9px] font-black rounded bg-zinc-950 text-white uppercase tracking-wider">
              PLAYTEST
            </span>
            <span className="text-[9px] text-zinc-400 font-mono hidden xl:inline">
              {(import.meta as any).env?.VITE_BUILD_SHA ? String((import.meta as any).env.VITE_BUILD_SHA).slice(0, 7) : "local"}
              {(import.meta as any).env?.VITE_BUILD_REF ? ` (${(import.meta as any).env.VITE_BUILD_REF})` : ""}
            </span>
          </div>

          {/* 現在の環境・モード・Seed サマリピル (クリックで設定・メニューを開く) */}
          <button
            type="button"
            onClick={() => setIsMobileMenuOpen(true)}
            data-testid="header-context-summary"
            data-environment-id={activeMatch?.environmentId || selectedEnvironmentId}
            title="現在の対戦情報・表示設定・対戦ツールを開く"
            className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 font-mono text-[11px] min-w-0 max-w-[300px] lg:max-w-[420px] xl:max-w-[540px] cursor-pointer transition"
          >
            <span className="text-[9px] font-bold text-zinc-400 shrink-0">Env:</span>
            <span className="font-bold text-zinc-900 truncate">
              {activeMatch?.environmentName ||
                environmentOptions.find((opt) => opt.id === selectedEnvironmentId)?.name ||
                selectedEnvironmentId}
            </span>
            <span className="text-zinc-300 shrink-0 hidden lg:inline">|</span>
            <span className="text-[10px] font-bold text-zinc-600 shrink-0 hidden lg:inline">
              {(activeMatch ? activeMatchMode : pendingMatchMode) === "humanVsAi" ? "Human vs AI" : "Human vs Human"}
            </span>
            {activeMatch ? (
              <span className="text-[10px] font-bold text-zinc-900 bg-white px-1.5 py-0.2 rounded border border-zinc-200 shrink-0">
                {`Seed: ${activeMatch.seed}`}
              </span>
            ) : (
              isOfficialEnvironment(selectedEnvironmentId) && (
                <span className="text-[10px] font-bold text-zinc-700 bg-white px-1.5 py-0.2 rounded border border-zinc-200 shrink-0">
                  {seedMode === "auto" ? `次回Seed: ${pendingAutoSeed}` : `Seed: ${seedInput}`}
                </span>
              )
            )}
          </button>
        </div>

        {/* 右側常設アクションボタン群 (全画面サイズで横溢れしない厳選項目) */}
        <div className="flex items-center gap-1.5 sm:gap-2 font-mono shrink-0">
          <button
            type="button"
            onClick={handleCopyShareUrl}
            title="現在の盤面ではなく、この対戦を開始した設定・初期盤面を共有します"
            className="hidden md:flex px-2.5 py-1 text-[11px] font-bold rounded border border-zinc-300 bg-white text-zinc-700 hover:text-zinc-950 hover:border-zinc-500 shadow-sm transition items-center gap-1 cursor-pointer"
          >
            <span>開始条件を共有</span>
          </button>

          {activeMatch && activeMatchMode === "humanVsAi" && (
            <button
              type="button"
              onClick={() => setIsFeedbackModalOpen(true)}
              className="hidden sm:flex px-2.5 py-1 text-[11px] font-bold rounded border border-blue-300 bg-blue-50 hover:bg-blue-100 text-blue-900 shadow-sm transition items-center gap-1 cursor-pointer"
              title="AI行動の違和感を記録・共有します"
            >
              <span>🤔 違和感を記録</span>
              {feedbacks.length > 0 && (
                <span className="bg-blue-600 text-white px-1.5 py-0.2 rounded-full text-[10px]">
                  {feedbacks.length}
                </span>
              )}
            </button>
          )}

          {activeMatch && (
            <button
              type="button"
              data-testid="header-return-to-setup-button"
              onClick={handleRequestReturnToSetup}
              title="現在の対戦を中断し、対戦環境・事前カードを選ぶ画面に戻ります"
              className="hidden sm:inline-flex items-center justify-center px-2.5 py-1 text-[11px] font-bold rounded bg-zinc-950 hover:bg-zinc-800 active:scale-95 text-white border border-zinc-800 shadow-sm transition cursor-pointer"
            >
              対戦を中断
            </button>
          )}

          {/* 統合設定・メニューボタン (Desktop / Tablet / Mobile 共通常設) */}
          <button
            type="button"
            onClick={() => setIsMobileMenuOpen(true)}
            data-testid="header-settings-menu-button"
            aria-label="設定・メニューを開く"
            title={
              activeMatch?.isScenario
                ? "設定・メニューを開く (※Scenarioから開始した対戦のReplayは現在未対応です)"
                : "設定・メニューを開く"
            }
            className="min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 px-2.5 py-1 rounded-lg sm:rounded border border-zinc-300 bg-white hover:bg-zinc-100 active:bg-zinc-200 text-zinc-950 text-xs font-bold shadow-sm transition flex items-center justify-center gap-1 cursor-pointer"
          >
            <span className="sm:hidden text-base leading-none">⋯</span>
            <span className="hidden sm:inline text-[11px]">⚙️ 設定・メニュー</span>
          </button>
        </div>
      </header>

      {/* 共有URL通知バナー (デスクトップ / モバイル共通) */}
      {shareNotice && (
        <div
          className={`px-3 py-1.5 text-xs font-mono font-bold flex items-center justify-between border-b transition ${
            shareNotice.type === "error"
              ? "bg-red-50 text-red-700 border-red-200"
              : shareNotice.type === "warning"
              ? "bg-amber-50 text-amber-700 border-amber-200"
              : shareNotice.type === "info"
              ? "bg-blue-50 text-blue-700 border-blue-200"
              : "bg-emerald-50 text-emerald-700 border-emerald-200"
          }`}
        >
          <div className="flex items-center gap-2">
            <span className="text-[10px] uppercase px-1.5 py-0.2 rounded bg-white/70 border border-current">
              {shareNotice.type}
            </span>
            <span>{shareNotice.message}</span>
          </div>
          <button
            onClick={() => setShareNotice(null)}
            className="text-zinc-400 hover:text-zinc-700 text-sm font-bold px-1"
            title="閉じる"
          >
            ✕
          </button>
        </div>
      )}

      {/* 未開始時は盤面ではなく MatchSetupScreen を表示 */}
      {!activeMatch ? (
        <main className="flex-1 p-3 sm:p-6 max-w-4xl mx-auto w-full flex flex-col justify-center">
          <MatchSetupScreen
            key={scenarioBuilderVisits}
            environmentOptions={environmentOptions}
            selectedEnvironmentId={selectedEnvironmentId}
            onSelectEnvironment={handleSelectEnvironment}
            matchMode={pendingMatchMode}
            onSelectMatchMode={handleSelectMatchMode}
            policyId={pendingPolicyId}
            onSelectPolicyId={setPendingPolicyId}
            seedMode={seedMode}
            onSeedModeChange={setSeedMode}
            pendingAutoSeed={pendingAutoSeed}
            seedInput={seedInput}
            onSeedInputChange={setSeedInput}
            environmentError={environmentError}
            setupNotice={setupNotice}
            shareNotice={shareNotice}
            presetValidationErrors={presetValidationErrors}
            deckProfile={currentDeckProfile}
            components={currentComponents}
            {...toPreGameSelectionProps(setupSelections, setPendingSelections)}
            onStartMatch={() => startNewGame()}
            onOpenReplayVerify={() => setIsReplayVerifyModalOpen(true)}
            onOpenScenarioBuilder={openScenarioBuilder}
            onCopyShareUrl={handleCopyShareUrl}
            onPickingChange={handlePickingChange}
            hasLostPicks={hasLostPicks}
          />
        </main>
      ) : isHandingOver ? (
        <main data-testid="playtest-active-main" className="flex-1" />
      ) : (
        /* 2ペインメインエリア: 左 7/12 (盤面), 右 5/12 (操作/ログ) - 1920px環境を有効活用する max-w-[1840px] & 左右独立スクロール */
        <main
          data-testid="playtest-active-main"
          className="flex-1 min-h-0 p-1 lg:p-2 max-w-[1840px] mx-auto w-full grid grid-cols-1 lg:grid-cols-12 gap-1 lg:gap-2 pb-24 lg:pb-2"
        >
          {/* 左ペイン: 盤面（Player B / Stage / Player A） - デスクトップ独立スクロール */}
          <div
            data-testid="playtest-left-pane"
            className={`${showsRightPane ? "lg:col-span-7" : "lg:col-span-12"} flex flex-col gap-1 lg:gap-1.5 lg:h-full lg:min-h-0 lg:overflow-y-auto lg:pr-0.5`}
          >
            {/* セットアップ通知バナー (対戦中のみ) */}
            {setupNotice && (
              <div className={`p-3 rounded border font-mono ${
                setupNotice.type === "RULE_UNSPECIFIED"
                  ? "bg-amber-50 border-amber-300 text-amber-950"
                  : setupNotice.type === "VALIDATION_ERROR"
                  ? "bg-rose-50 border-rose-300 text-rose-950"
                  : setupNotice.type === "TERMINAL"
                  ? "bg-blue-50 border-blue-300 text-blue-950"
                  : "bg-red-50 border-red-300 text-red-950"
              }`}>
                <div className="flex items-center gap-2 font-bold text-sm">
                  <span className={`px-1.5 py-0.5 rounded text-xs text-white ${
                    setupNotice.type === "RULE_UNSPECIFIED"
                      ? "bg-amber-600"
                      : setupNotice.type === "VALIDATION_ERROR"
                      ? "bg-rose-600"
                      : setupNotice.type === "TERMINAL"
                      ? "bg-blue-600"
                      : "bg-red-600"
                  }`}>
                    {setupNotice.type}
                  </span>
                  <span>{setupNotice.title}</span>
                </div>
                <p className="text-xs mt-1">{setupNotice.message}</p>
                {setupNotice.details && (
                  <p className="text-[11px] text-zinc-600 mt-0.5">{setupNotice.details}</p>
                )}
              </div>
            )}

            {/* 対戦中実行時エラー通知バナー (AI 技術的障害等) */}
            {runtimeNotice && (
              <div className="p-3 rounded border font-mono bg-red-50 border-red-300 text-red-950">
                <div className="flex items-center gap-2 font-bold text-sm">
                  <span className="px-1.5 py-0.5 rounded text-xs text-white bg-red-600">
                    {runtimeNotice.type}
                  </span>
                  <span>{runtimeNotice.title}</span>
                </div>
                <p className="text-xs mt-1">{runtimeNotice.message}</p>
                {!canContinue && (
                  <p className="text-xs text-zinc-500 mt-2">
                    ※ 対戦が安全に停止しました。上部の
                    <span className="hidden sm:inline">「対戦を中断」</span>
                    <span className="sm:hidden">「⋯」を開き、「対戦を中断して対戦設定に戻る」</span>
                    を押すと、対戦設定に戻って始め直せます。
                  </p>
                )}
                {isDiagnosticAvailable && (
                  <div className="mt-2.5 flex items-center gap-2">
                    <button
                      onClick={handleDownloadDiagnostic}
                      title="エラー発生時点の診断データを保存します。※非公開情報を含みます（手札・Life等）"
                      className="px-2.5 py-1 text-xs font-bold rounded bg-red-700 hover:bg-red-800 text-white shadow-sm transition flex items-center gap-1 cursor-pointer"
                    >
                      📥 診断データを保存 (非公開情報を含む)
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* ゲーム進行ステータスバー */}
            {gameState && activeMatch && (
              <GameStatusBar
                environmentName={
                  activeMatchMode === "humanVsAi"
                    ? `${activeMatch.environmentName} [Human(${activeHumanSeat}) vs AI]`
                    : activeMatch.environmentName
                }
                matchSeed={activeMatch.seed}
                stateVersion={gameState.stateVersion ?? gameState.version}
                turnPlayer={gameState.turnPlayer}
                chancePlayer={gameState.chancePlayer}
                focusPlayer={gameState.focusPlayer}
                turnCount={gameState.turnCount}
                openingPlayer={gameState.pendingOpening?.remaining[0]}
                players={gameState.players}
                latestEventMessage={latestEventMessage}
              />
            )}

            {/* チャレンジ状態バナー (Generic Challenge Layer) */}
            {activeChallenge && (
              <div
                data-testid="challenge-status-banner"
                className={`p-3 rounded border font-mono ${
                  activeChallenge.status === "CLEARED"
                    ? "bg-emerald-50 border-emerald-400 text-emerald-950"
                    : activeChallenge.status === "FAILED"
                    ? "bg-rose-50 border-rose-400 text-rose-950"
                    : "bg-amber-50 border-amber-400 text-amber-950"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-1.5 py-0.5 rounded text-xs text-white font-bold ${
                        activeChallenge.status === "CLEARED"
                          ? "bg-emerald-600"
                          : activeChallenge.status === "FAILED"
                          ? "bg-rose-600"
                          : "bg-amber-600"
                      }`}
                    >
                      {activeChallenge.status === "CLEARED"
                        ? "CHALLENGE CLEARED"
                        : activeChallenge.status === "FAILED"
                        ? "CHALLENGE FAILED"
                        : "CHALLENGE ACTIVE"}
                    </span>
                    <span className="font-bold text-sm">
                      {activeChallenge.definition.kind === "WIN_CURRENT_TURN"
                        ? "このターンで勝利せよ！"
                        : activeChallenge.definition.kind}
                    </span>
                  </div>
                  <span className="text-xs text-zinc-600">
                    Challenger: <SeatText text={activeChallenge.challenger === "p1" ? "Player A (P1)" : "Player B (P2)"} />
                  </span>
                </div>
                <p className="text-xs mt-1">
                  {activeChallenge.status === "CLEARED"
                    ? "🎉 チャレンジ達成！ このターン中に勝利しました。"
                    : activeChallenge.status === "FAILED"
                    ? activeChallenge.reason === "TURN_ENDED_BEFORE_WIN"
                      ? "このターン中に勝利条件を達成できませんでした。"
                      : activeChallenge.reason === "OPPONENT_WON"
                      ? "相手プレイヤーが勝利しました。"
                      : activeChallenge.reason === "GAME_FINISHED_WITHOUT_CHALLENGER_WIN"
                      ? "勝利条件を達成できずにゲームが終了しました。"
                      : `チャレンジ失敗 (${activeChallenge.reason})`
                    : `現在のターンが終了する前に勝利してください。`}
                </p>
              </div>
            )}

            {/* デスクトップの盤面：公式の配置図どおりに並べた卓 */}
            {showsTable && topViewModel && bottomViewModel && (() => {
              const board = {
                top: topViewModel,
                bottom: bottomViewModel,
                hasTrumpZone,
                fitsPane: lockDesktopHeight,
                allPlayersFog,
                requests: stageRequests,
                waitingRequest: waitingRequestFor(sessionRef.current, bottomPlayerKey),
                highlightedRequestId,
                unitSelectionMarkers,
                battleRelationMap,
                onUnitClick: handleUnitClick,
                anime: usesAnime ? { playing: playingScene, viewer: activeMatchMode === "humanVsAi" ? activeHumanSeat : undefined, onSkip: skipScene, onSkipAll: skipAllScenes } : undefined,
              };
              if (!pressesCards) return <TableBoard {...board} />;
              return (
                <PressTable
                  board={board}
                  request={pressRequest}
                  attempt={attempt}
                  isPaused={isModalOpen}
                  isWaiting={isAiProcessing}
                  laterToken={pressRequest && pressedCardFor(pressRequest, pressedCardsRef.current, sessionRef.current?.logRecorder.getMatchLog().events ?? [])}
                  warn={({ ref, actionId, target }) => {
                    if (!pressRequest) return undefined;
                    const { patterns, catalog: choices, playerId } = pressRequest;
                    const { costPaymentRef = -1, keyCardSelectionRef = -1 } = patterns[ref];
                    return (
                      describeEmptyChoice(actionId, gameState, playerId, choices.costPayments[costPaymentRef], choices.cardSelections[keyCardSelectionRef]?.cardIds) ||
                      describeSelfDamage(actionId, target?.startsWith("req:") ? target.slice("req:".length) : undefined, gameState)
                    );
                  }}
                  onAnswer={handlePressAnswer}
                  list={isHumanTurnWaiting && !isSettingUp ? { isOpen: isListOpen, onToggle: () => setListedAttempt(isListOpen ? undefined : attempt) } : undefined}
                  onUndo={handleUndo}
                  canUndo={canUndo}
                />
              );
            })()}

            {/* 上部プレイヤー (Top Player: 対戦相手 / 非操作側) の盤面 (Observation 準拠) */}
            {!showsTable && topViewModel && gameState?.players?.[topPlayerKey] && (
              <PlayerBoard
                playerKey={topPlayerKey}
                hasTrumpZone={hasTrumpZone}
                viewModel={topViewModel}
                position="top"
                allPlayersFog={allPlayersFog}
                unitSelectionMarkers={unitSelectionMarkers}
                battleRelationMap={battleRelationMap}
                onUnitClick={handleUnitClick}
              />
            )}

            {/* 中央 STAGE パネル */}
            {!showsTable && gameState && (
              <StagePanel
                requests={stageRequests}
                highlightedRequestId={highlightedRequestId}
                battleRelationMap={battleRelationMap}
                viewerPlayerId={bottomPlayerKey}
                waitingRequest={waitingRequestFor(sessionRef.current, bottomPlayerKey)}
              />
            )}

            {/* 下部プレイヤー (Bottom Player: 操作側 / 手前) の盤面 (Observation 準拠) */}
            {!showsTable && bottomViewModel && gameState?.players?.[bottomPlayerKey] && (
              <PlayerBoard
                playerKey={bottomPlayerKey}
                hasTrumpZone={hasTrumpZone}
                viewModel={bottomViewModel}
                position="bottom"
                allPlayersFog={allPlayersFog}
                unitSelectionMarkers={unitSelectionMarkers}
                battleRelationMap={battleRelationMap}
                onUnitClick={handleUnitClick}
              />
            )}
          </div>

        {/* 右ペイン: PC用 操作パネル / 対戦ログ・デバッグ統合タブ - デスクトップ独立スクロール */}
        {showsRightPane && <div
          data-testid="playtest-right-pane"
          className="hidden lg:flex lg:col-span-5 flex-col gap-1.5 lg:h-full lg:min-h-0 lg:overflow-y-auto"
        >
          {/* AI 違和感フィードバックバー (Human vs AI 時) */}
          {activeMatchMode === "humanVsAi" && (
            <div className="flex items-center justify-between px-2.5 py-1.5 bg-blue-50 border border-blue-200 rounded text-xs font-mono shrink-0">
              <div className="flex items-center gap-1.5 font-bold text-blue-900">
                <span>🤖</span>
                <span>AI評価 (Human vs AI):</span>
              </div>
              <button
                type="button"
                onClick={() => setIsFeedbackModalOpen(true)}
                className="px-2 py-0.5 bg-blue-600 hover:bg-blue-700 text-white rounded font-bold transition flex items-center gap-1.5 shadow-sm text-[11px] cursor-pointer"
              >
                <span>🤔 違和感を記録</span>
                {feedbacks.length > 0 && (
                  <span className="bg-white text-blue-900 px-1 rounded-full text-[10px]">
                    {feedbacks.length}
                  </span>
                )}
              </button>
            </div>
          )}

          {/* 判断要求パネル (Decision Panel) */}
          {isDesktop && showsDecisionPanel && (
            isHumanTurnWaiting ? (
              <div
                data-testid="desktop-decision-panel-slot"
                className="shrink-0 min-h-0 flex flex-col"
              >
                {decisionPanelContent}
              </div>
            ) : isAiProcessing ? (
              <div className="p-2.5 bg-white rounded border border-zinc-200 text-center text-xs font-mono shadow-sm shrink-0">
                <span className="font-bold text-zinc-800 animate-pulse">AI 操作中…</span>
                <span className="text-zinc-500 ml-2">自動思考しています</span>
              </div>
            ) : (
              <div className="p-2.5 bg-white rounded border border-zinc-200 text-center text-xs text-zinc-500 font-mono shadow-sm shrink-0">
                現在待機中の判断要求はありません
              </div>
            )
          )}

          {/* 対戦ログ (Game Log) / デバッグ (DebugPanel) タブ切替コンテナ */}
          <div
            data-testid="desktop-log-debug-container"
            className="flex-1 min-h-[150px] overflow-hidden flex flex-col rounded border border-zinc-200 bg-white shadow-sm"
          >
            <div
              data-testid="desktop-log-debug-tabs"
              className="flex items-center justify-between px-2 py-1 bg-zinc-100 border-b border-zinc-200 font-mono text-[10px] shrink-0"
            >
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  data-testid="desktop-tab-log"
                  onClick={() => setRightPaneTab("log")}
                  className={`px-2 py-0.5 rounded font-bold transition cursor-pointer ${
                    rightPaneTab === "log" || !showDebug
                      ? "bg-zinc-950 text-white shadow-sm"
                      : "bg-white text-zinc-600 hover:text-zinc-950 border border-zinc-300"
                  }`}
                >
                  {`📜 対戦ログ (${logs.length})`}
                </button>
                <button
                  type="button"
                  data-testid="desktop-tab-debug"
                  onClick={() => {
                    if (!showDebug) setShowDebug(true);
                    setRightPaneTab("debug");
                  }}
                  className={`px-2 py-0.5 rounded font-bold transition cursor-pointer ${
                    showDebug && rightPaneTab === "debug"
                      ? "bg-zinc-950 text-white shadow-sm"
                      : "bg-white text-zinc-600 hover:text-zinc-950 border border-zinc-300"
                  }`}
                >
                  🛠️ デバッグ (Debug)
                </button>
              </div>
              {showDebug && (
                <span className="text-[9px] text-zinc-500 font-bold">
                  Debug Mode ON
                </span>
              )}
            </div>

            <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
              {showDebug && rightPaneTab === "debug" ? (
                activeMatch ? (
                  <DebugPanel
                    state={gameState}
                    currentDecisionRequest={currentStep?.type === "WAITING_FOR_DECISION" ? currentStep.request : undefined}
                    rulePackage={activeMatch.rulePackage}
                    logs={logs}
                    traces={traces}
                    matchLog={sessionRef.current?.getMatchLog()}
                  />
                ) : (
                  <div className="h-full flex items-center justify-center bg-zinc-100 text-xs font-mono text-zinc-500">
                    進行中の対戦はありません (Active Match なし)
                  </div>
                )
              ) : (
                <GameLog logs={logs} privateDetails={visibleLogDetails} />
              )}
            </div>
          </div>
        </div>}
      </main>
      )}

      {/* =========================================================================
          Mobile 用コンポーネント群 (画面下部固定 Dock / Bottom Sheet / 各種モーダル)
         ========================================================================= */}

      {/* 1. 画面下部固定 Mobile Decision Dock (人間待機中のみ表示) */}
      {isHumanTurnWaiting && !isHandingOver && currentStep?.type === "WAITING_FOR_DECISION" && (
        <MobileDecisionDock
          request={currentStep.request}
          onOpenSheet={() => setSheetMode("half")}
          onSubmit={handleHumanSubmit}
          sheetMode={sheetMode}
          onUndo={handleUndo}
          canUndo={canUndo}
        />
      )}

      {/* 2. Mobile Decision Bottom Sheet */}
      {!isDesktop && !isHandingOver && (
        <MobileBottomSheet
          mode={sheetMode}
          onModeChange={setSheetMode}
          onClose={() => setSheetMode("collapsed")}
          title={
            currentStep?.type === "WAITING_FOR_DECISION"
              ? `${currentStep.request.playerId === "p1" ? "Player A" : "Player B"} の${describeDecisionKind(currentStep.request).sheetTitle}`
              : "行動選択"
          }
          persistentContent={
            <MobileVisibleHandStrip
              handCards={
                currentStep?.type === "WAITING_FOR_DECISION" &&
                (currentStep.request.playerId === "p1" ? p1ViewModel : p2ViewModel)?.isViewer
                  ? (currentStep.request.playerId === "p1" ? p1ViewModel : p2ViewModel)?.handCards
                  : undefined
              }
            />
          }
        >
          {decisionPanelContent}
        </MobileBottomSheet>
      )}

      {/* 3. 統合設定・ヘッダーメニュー (Desktop / Tablet / Mobile 共通) */}
      <MobileHeaderMenu
        isOpen={isMobileMenuOpen}
        onClose={() => setIsMobileMenuOpen(false)}
        isMatchActive={Boolean(activeMatch)}
        onReturnToSetup={handleRequestReturnToSetup}
        selectedEnvironmentId={activeMatch?.environmentId || selectedEnvironmentId}
        onSelectEnvironment={handleSelectEnvironment}
        environmentOptions={environmentOptions}
        activeMatchSeed={activeMatch?.seed}
        seedMode={seedMode}
        onSeedModeChange={setSeedMode}
        pendingAutoSeed={pendingAutoSeed}
        showSeedInput={isOfficialEnvironment(selectedEnvironmentId)}
        seedInput={seedInput}
        onSeedInputChange={setSeedInput}
        matchMode={activeMatch ? activeMatchMode : pendingMatchMode}
        onSelectMatchMode={handleSelectMatchMode}
        policyId={pendingPolicyId}
        onSelectPolicyId={setPendingPolicyId}
        isOfficialEnvironment={isOfficialEnvironment(selectedEnvironmentId)}
        enablePassAndPlay={enablePassAndPlay}
        onTogglePassAndPlay={setEnablePassAndPlay}
        onOpenLogModal={() => setShowMobileLogModal(true)}
        onOpenDebugModal={() => setShowMobileDebugModal(true)}
        onResetGame={handleRequestReturnToSetup}
        onCopyShareUrl={handleCopyShareUrl}
        shareNotice={shareNotice}
        onDownloadDiagnostic={handleDownloadDiagnostic}
        isDiagnosticAvailable={isDiagnosticAvailable}
        isScenarioMatch={Boolean(activeMatch?.isScenario)}
        showDebug={showDebug}
        onToggleDebug={handleToggleDebug}
        onOpenFeedback={
          activeMatch && activeMatchMode === "humanVsAi"
            ? () => setIsFeedbackModalOpen(true)
            : undefined
        }
        feedbackCount={feedbacks.length}
        onOpenReplayVerify={() => setIsReplayVerifyModalOpen(true)}
        onOpenReplayViewer={() => handleOpenCurrentReplay()}
        onOpenScenarioBuilder={openScenarioBuilder}
        fontScale={userPreferences.fontScale}
        onSelectFontScale={(scale) => updateUserPreferences({ fontScale: scale })}
        onResetFontScale={() => updateUserPreferences({ fontScale: "100%" })}
        graveTopSelectionMode={userPreferences.graveTopSelectionMode}
        boardStyle={userPreferences.boardStyle}
        onSelectBoardStyle={isDesktop ? (style) => updateUserPreferences({ boardStyle: style }) : undefined}
        animeMode={usesAnime}
        onSelectAnimeMode={isDesktop && userPreferences.boardStyle !== "list" ? handleSelectAnimeMode : undefined}
        pressCards={userPreferences.pressCards}
        onSelectPressCards={canPressCards ? (isOn) => updateUserPreferences({ pressCards: isOn }) : undefined}
        hidesSidePane={userPreferences.hidesSidePane}
        onSelectHidesSidePane={(isHidden) => updateUserPreferences({ hidesSidePane: isHidden })}
        onSelectGraveTopSelectionMode={(mode) => updateUserPreferences({ graveTopSelectionMode: mode })}
      />


      {/* 4. 対戦ログモーダル */}
      {showMobileLogModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 animate-fade-in">
          <div className="w-full max-w-lg bg-white rounded-xl border border-zinc-300 shadow-2xl p-3 flex flex-col max-h-[85vh] min-h-0">
            <div className="flex items-center justify-between border-b border-zinc-200 pb-2 mb-2 shrink-0">
              <h3 className="text-sm font-bold text-zinc-950 font-serif">対戦ログ (Game Log)</h3>
              <button
                onClick={() => setShowMobileLogModal(false)}
                className="w-8 h-8 flex items-center justify-center rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-sm font-mono min-h-[44px] min-w-[44px]"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 overflow-hidden flex flex-col min-h-0">
              <GameLog logs={logs} privateDetails={visibleLogDetails} />
            </div>
          </div>
        </div>
      )}

      {/* 5. デバッグモーダル */}
      {showMobileDebugModal && !isHandingOver && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 animate-fade-in">
          <div className="w-full max-w-lg bg-white rounded-xl border border-zinc-300 shadow-2xl p-3 flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between border-b border-zinc-200 pb-2 mb-2">
              <h3 className="text-sm font-bold text-zinc-950 font-serif">デバッグパネル (Debug Panel)</h3>
              <button
                onClick={() => setShowMobileDebugModal(false)}
                className="w-8 h-8 flex items-center justify-center rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-sm font-mono min-h-[44px] min-w-[44px]"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 overflow-hidden flex flex-col min-h-[350px]">
              {activeMatch ? (
                <DebugPanel
                  state={gameState}
                  currentDecisionRequest={currentStep?.type === "WAITING_FOR_DECISION" ? currentStep.request : undefined}
                  rulePackage={activeMatch.rulePackage}
                  logs={logs}
                  traces={traces}
                  matchLog={sessionRef.current?.getMatchLog()}
                />
              ) : (
                <div className="flex-1 flex items-center justify-center bg-zinc-100 rounded border border-zinc-300 text-xs font-mono text-zinc-500 min-h-[350px]">
                  進行中の対戦はありません (Active Match なし)
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Pass-and-Play 交代オーバーレイ (Human vs Human のみ) */}
      {isHandingOver && !showReturnToSetupConfirmation && (
        <PassAndPlayOverlay
          targetPlayerKey={pendingPlayerKey}
          targetPlayerName={pendingPlayerKey === "p1" ? "Player A" : "Player B"}
          isBeforeStart={Boolean(gameState?.pendingOpening)}
          onReady={handlePassAndPlayReady}
          onReturnToSetup={handleRequestReturnToSetup}
        />
      )}

      {/* ゲーム終了 (FINISHED) オーバーレイ */}
      {currentStep?.type === "FINISHED" && (
        <GameOverOverlay
          winnerKey={currentStep.result.winner}
          winnerName={gameState?.players?.[currentStep.result.winner || ""]?.name || currentStep.result.winner}
          reason={currentStep.result.reason}
          logs={logs}
          onRestart={handleConfirmReturnToSetup}
          onDownloadDiagnostic={activeMatch?.isScenario ? undefined : handleDownloadDiagnostic}
          onOpenReplayViewer={activeMatch?.isScenario ? undefined : handleOpenCurrentReplay}
          onOpenFeedback={activeMatchMode === "humanVsAi" ? () => setIsFeedbackModalOpen(true) : undefined}
          feedbackCount={feedbacks.length}
        />
      )}

      {/* 対戦中断の確認：取消時は現在の GameSession に一切触れない */}
      {showReturnToSetupConfirmation && (
        <div
          data-testid="return-to-setup-confirm-modal"
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4 font-sans"
        >
          <div role="dialog" aria-modal="true" aria-labelledby="return-to-setup-title" className="w-full max-w-md rounded-xl border border-zinc-300 bg-white p-5 shadow-2xl text-zinc-950">
            <h2 id="return-to-setup-title" className="text-lg font-bold">現在の対戦を中断しますか？</h2>
            <p className="text-sm text-zinc-700 mt-2">
              中断するとこの対戦の進行状況は失われます。次の対戦環境・モード・Seed・シナリオ手札・レアカードは、対戦設定画面で選び直せます。
            </p>
            <p className="text-xs text-zinc-500 mt-2">
              対戦データが必要な場合は「対戦を続ける」で戻り、診断データを保存してください。
            </p>
            <div className="mt-5 flex flex-col sm:flex-row gap-2">
              <button type="button" data-testid="cancel-return-to-setup" onClick={() => setShowReturnToSetupConfirmation(false)}
                className="min-h-[44px] flex-1 rounded border border-zinc-300 bg-white px-3 py-2 text-sm font-bold hover:bg-zinc-100">
                対戦を続ける
              </button>
              <button type="button" data-testid="confirm-return-to-setup" onClick={handleConfirmReturnToSetup}
                className="min-h-[44px] flex-1 rounded bg-zinc-950 px-3 py-2 text-sm font-bold text-white hover:bg-zinc-800">
                中断して対戦設定に戻る
              </button>
            </div>
          </div>
        </div>
      )}

      {/* AI 違和感フィードバックモーダル */}
      <PlaytestFeedbackModal
        isOpen={isFeedbackModalOpen}
        onClose={() => setIsFeedbackModalOpen(false)}
        transcript={decisionTranscriptRef.current}
        feedbacks={feedbacks}
        onAddFeedback={(fb) => setFeedbacks((prev) => [...prev, fb])}
        onDeleteFeedback={(id) => setFeedbacks((prev) => prev.filter((f) => f.feedbackId !== id))}
        diagnosticBundle={isFeedbackModalOpen ? buildCurrentDiagnosticBundle() : null}
        matchSeed={activeMatch?.seed}
        aiGenomeId={
          activePlaytestSettings?.policyId === "gen8-champion-candidate"
            ? GEN8_CHAMPION_CANDIDATE_GENOME_ID
            : activePlaytestSettings?.policyId === "evolution-g1-best"
            ? EVOLUTION_G1_BEST_GENOME_ID
            : undefined
        }
        aiDnaDigest={
          activePlaytestSettings?.policyId === "gen8-champion-candidate"
            ? GEN8_CHAMPION_CANDIDATE_EXPECTED_DIGEST
            : activePlaytestSettings?.policyId === "evolution-g1-best"
            ? EVOLUTION_G1_BEST_FULL_DIGEST
            : undefined
        }
      />

      {/* 6. Replay 検証モーダル */}
      <ReplayVerifyModal
        isOpen={isReplayVerifyModalOpen}
        onClose={() => setIsReplayVerifyModalOpen(false)}
        onVerify={handleVerifyReplayBundle}
        currentBuildSha={currentBuildSha}
        onOpenReplayViewer={(bundle) => handleOpenReplayViewer(bundle, "json")}
      />

      {/* 7. Replay Viewer モーダル */}
      <ReplayViewerModal
        isOpen={isReplayViewerOpen}
        onClose={() => setIsReplayViewerOpen(false)}
        catalog={catalog}
        fullRulePackage={fullRulePackage}
        currentBuildSha={currentBuildSha}
        allowUnimplemented={isPreviewMode}
        initialBundle={replayViewerInitialBundle}
        initialSource={replayViewerInitialSource ?? undefined}
        showsTable={showsTable}
      />

      {/* 8. Scenario Builder モーダル */}
      <ScenarioBuilderModal
        isOpen={isScenarioBuilderOpen}
        onClose={() => {
          setIsScenarioBuilderOpen(false);
          setScenarioLoadWarning(null);
        }}
        loadWarning={scenarioLoadWarning ?? undefined}
        catalog={catalog}
        fullRulePackage={fullRulePackage}
        onStartScenario={handleStartScenario}
        onShareScenario={handleShareScenarioFromModal}
        initialDefinition={restoredScenarioDefinition ?? undefined}
        initialEnvironmentId={selectedEnvironmentId}
        initialMode={pendingMatchMode}
        initialPolicyId={pendingPolicyId}
        initialChallengeDefinition={pendingChallengeDefinition}
        initialRareCardSelections={pendingSelections.rareCardSelections}
      />
    </div>
    </SeatViewerProvider>
  );
};
