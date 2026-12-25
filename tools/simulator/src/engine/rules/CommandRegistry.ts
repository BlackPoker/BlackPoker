import { ExpressionEvaluator } from "./ExpressionEvaluator";
import { AbilityEvaluator } from "./AbilityEvaluator";
import { EffectInterpreter, EffectInterruption } from "./EffectInterpreter";
import { ActionRequestValidator } from "./ActionRequestValidator";
import { ActionCostEvaluator } from "./ActionCostEvaluator";
import {
  createFogHandler,
  summonUnitHandler,
  removeFogHandler,
  moveToGraveyardHandler,
  takeUntilLegacyCardHandler,
  dealDamageHandler,
  cancelRequestHandler,
  cleanupBattleStateHandler,
  toggleUnitStateHandler,
  cleanupFogsHandler,
  endTurnHandler,
  startAttackHandler,
  declareBlockHandler,
  judgeDamageHandler,
  drawFromLifeHandler,
  setAllUnitStateHandler,
  discardCardsHandler,
  mountUnitHandler,
  moveCardHandler,
  setZoneStateHandler,
  revealCardHandler,
  shuffleZoneHandler,
  deployTopCardsAsUnitsHandler,
  moveUnitCardsToZoneTopHandler,
  deploySelectedCardsAsUnitsHandler,
  moveUnitToHandHandler,
  moveRequestKeyCardsToHandHandler,
  matchRequestKeyCardsHandler,
  replaceRequestTargetHandler,
  setUnitStateHandler,
  transformCharacterHandler,
  moveMatchingUnitsToGraveyardHandler,
  transformMatchingUnitsHandler,
  recruitUnitsFromLifeHandler,
  playBlackjackHandler,
} from "./commandHandlers";
import {
  moveMatchingTrumpsToGraveHandler,
  moveTrumpToGraveHandler,
  setAllTrumpFaceHandler,
  setMatchingTrumpFaceHandler,
  setTrumpFaceHandler,
  checkActiveComponentHandler,
  moveCardToTrumpHandler,
  summonUnitWithTrumpHandler,
} from "./trumpCommandHandlers";
import { searchCardHandler } from "./cardSearchHandlers";
import { checkActionTargetHandler, requestActionHandler } from "./effectRequestHandlers";
import { moveMatchingUnitsToLifeHandler, moveSelectedUnitsToLifeHandler } from "./lifeReturnHandlers";
import { moveSelectedUnitsToGraveyardHandler, reorderUnitsHandler, transformSelectedUnitsHandler } from "./unitSelectionHandlers";
import { describeTargetUnit } from "./trumpUtils";
import { findPlacedUnit } from "./unitLookup";
import { describeTargetForLog } from "../log/targetUnitLog";
import { pushRequestToStage } from "./requestBufferUtils";
import { resolveTargetType } from "./targetConditionUtils";
import { ComponentDefinition, ActionDefinition, EffectCommand, ActionRequest, ActionRequestTarget } from "../../domain/rules/RulePackage";
import { CostResolver } from "./CostResolver";
import { TriggerResolver } from "./TriggerResolver";
import { RequestBufferProcessor } from "./RequestBufferProcessor";
import { PlayerKey } from "../../domain/decision/DecisionSource";
import { CostPayment, TargetSelection } from "../../domain/decision/DecisionCatalog";
import {
  EffectContinuation,
  REQUEST_KEY_CARD_FINALIZATION_STEP_ID,
  CANCELLED_REQUEST_KEY_CARD_FINALIZATION_STEP_ID,
} from "../session/GameSession";
import { LegalPatternGenerator } from "../decision/LegalPatternGenerator";
import { revealUnitIds } from "../decision/hiddenNames";
import { isCardInGameZones } from "./cardUtils";
import { MatchLogRecorder, normalizeCardLocation } from "../log/MatchLogRecorder";
import { validateTargetsAtResolution } from "./ResolutionTargetValidator";
import { GraveTopCoordinator } from "./GraveTopCoordinator";
import { isDirectCard } from "./graveCardUtils";
import { EffectPathCodec } from "./EffectPathCodec";
import {
  getRequestKeyCards,
  resolveKeyCardSourceZone,
  removeKeyCardsFromSource,
  resolveKeyCardVisibilityOnRequest,
  resolveCanonicalKeyCardsInSource,
  KeyCardSourceZone,
} from "./keyCardUtils";

/**
 * 払ったコストの、ステージの欄に出す文。相手にも見えるので、手札を2枚以上捨てたときと、ライフも一緒に払ったときは、捨てた札の名前を書かない
 * （墓地で相手に見えるのは、払った人が選ぶ一番上の1枚だけ。source/common/public-level.csv。この文を作るときは、まだ選んでいない）。
 */
function toPublicCostSummary(payment?: CostPayment): string | undefined {
  const discarded = payment?.discardedCardIds?.length ?? 0;
  const isPublic = discarded === 0 || (discarded === 1 && !payment?.lifeCount);
  return isPublic ? payment?.summary : payment?.summary?.replace(/\$D \([^)]*\)/, () => `$D (手札${discarded}枚 破棄)`);
}

export interface CreateRequestOptions {
  readonly selectedCostPayment?: CostPayment;
  readonly sourcePatternId?: string;
  readonly placement?: "stage" | "none";
  readonly decisionId?: string;
}


/**
 * リクエストに付属していたキーカードのうち、効果によって他のゾーン（field, fog, hand, grave, life 等）
 * へ移動しなかった未配置カードをコントローラーの墓地へ移動します。
 */
export function finalizeRequestKeyCards(
  request: ActionRequest,
  context: CommandContext,
  effectInterpreter?: EffectInterpreter
): { requiresDecision: boolean; movedCount: number } {
  const requestKeyCards = getRequestKeyCards(request);
  if (requestKeyCards.length === 0) {
    return { requiresDecision: false, movedCount: 0 };
  }
  const player = context.state.players?.[request.controller];
  if (!player) {
    return { requiresDecision: false, movedCount: 0 };
  }

  // 1. 残存キーカードの特定と重複・妥当性検証（状態変更前に全件検証し部分移動を防止）
  const seenIds = new Set<string>();
  const remainingKeyCards: any[] = [];
  for (const keyCard of requestKeyCards) {
    if (!isDirectCard(keyCard)) {
      throw new Error(`finalizeRequestKeyCards: 不正なキーカードが含まれています (requestId=${request.id})`);
    }
    if (seenIds.has(keyCard.id)) {
      throw new Error(`finalizeRequestKeyCards: 重複した物理カードIDが含まれています: ${keyCard.id}`);
    }
    seenIds.add(keyCard.id);
    if (!isCardInGameZones(keyCard.id, context.state)) {
      remainingKeyCards.push(keyCard);
    }
  }

  if (remainingKeyCards.length === 0) {
    return { requiresDecision: false, movedCount: 0 };
  }

  if (!Array.isArray(player.grave)) {
    player.grave = [];
  }

  const logRecorder = context.logRecorder || (effectInterpreter as any)?.registry?.logRecorder;

  // 2. 同一の墓地移動処理単位として一括同時移動（skipCardMoved: true で中間状態露出を防止）
  const batchResult = GraveTopCoordinator.addCardsBatchToGrave(
    player,
    remainingKeyCards,
    context.state,
    request.controller,
    logRecorder,
    effectInterpreter,
    context,
    {
      fromZone: "request",
      skipCardMoved: true,
      command: "finalizeRequestKeyCards",
    }
  );

  // 3. 全対象カードの移動・Pending整合後に cardMoved イベントを一括発行
  if (effectInterpreter) {
    for (const keyCard of remainingKeyCards) {
      effectInterpreter.dispatchEvent(
        {
          type: "cardMoved",
          payload: {
            card: keyCard,
            fromZone: "request",
            toZone: "grave",
            playerKey: request.controller,
            cause: { type: "action", actionId: request.actionId, requestId: request.id },
          },
        },
        context
      );
    }
  }

  return {
    requiresDecision: batchResult.requiresDecision,
    movedCount: remainingKeyCards.length,
  };
}

/**
 * ステージ上に存在する特定のリクエストを無効化（キャンセル）し、ステージから即座に取り除きます。
 * - 対象リクエストの status を "cancelled" に設定
 * - state.stage.requests から即座に除去（他のリクエストの相対順序・LIFO順は維持）
 * - キーカードをコントローラーの墓地へ移動し、cardMoved (from: request, to: grave) イベントを発行
 * - state.stage.history に 1 回だけ記録
 * - actionResolved イベントは発行しない
 */
export function cancelStageRequest(
  requestId: string,
  context: CommandContext,
  effectInterpreter?: EffectInterpreter
): ActionRequest {
  if (!context.state.stage || !Array.isArray(context.state.stage.requests)) {
    throw new Error("ステージまたはリクエストリストが存在しません。");
  }

  const index = context.state.stage.requests.findIndex((r: any) => r.id === requestId);
  if (index === -1) {
    throw new Error(`キャンセル対象のリクエストが見つかりません: ${requestId}`);
  }

  const depthBefore = context.state.stage.requests.length;
  const [request] = context.state.stage.requests.splice(index, 1);
  const depthAfter = context.state.stage.requests.length;
  request.status = "cancelled";

  const logRecorder = context.logRecorder || (effectInterpreter as any)?.registry?.logRecorder;
  if (logRecorder) {

    logRecorder.record({
      type: "stage.popped",
      stateVersion: context.state.stateVersion ?? context.state.version ?? 1,
      requestId: request.id,
      actionRef: request.actionId,
      depthBefore,
      depthAfter,
    });
    logRecorder.record({
      type: "request.cancelled",
      stateVersion: context.state.stateVersion ?? context.state.version ?? 1,
      requestId: request.id,
      actionRef: request.actionId,
      controller: request.controller,
      reason: "countered",
    });
  }

  // キャンセルされたリクエストのキーカードを墓地へ移動し、cardMoved (from: request, to: grave) イベントを発行
  finalizeRequestKeyCards(request, context, effectInterpreter);

  // stage.history に記録（重複防止）
  if (!context.state.stage.history) {
    context.state.stage.history = [];
  }
  if (!context.state.stage.history.some((r: any) => r.id === request.id)) {
    context.state.stage.history.push(request);
  }

  return request;
}

export interface CommandContext {

  state: any; // シミュレーターのゲーム状態
  playerKey: string; // 実行するプレイヤー ("p1" | "p2")
  keyCard?: any; // キーカード情報
  keyCards?: any[]; // 複数キーカード情報
  keyUnit?: any; // リクエストするときに選んだキーユニット（解決するときは currentRequest.keyUnitId から引く）
  targetComponent?: any; // 対象となったコンポーネント/ユニット
  targetUnitId?: string; // 対象となったユニットID
  targetPlayerKey?: string; // 対象となったプレイヤー情報
  targetRequest?: ActionRequest; // 対象となったリクエスト情報
  actions?: ActionDefinition[]; // アクションの全定義（誘発アクションの検索用）
  components?: ComponentDefinition[]; // コンポーネントの全定義（常在能力の検索用）
  currentAction?: ActionDefinition; // 現在実行中のアクション定義
  currentRequest?: ActionRequest; // 現在解決中のリクエスト情報
  triggered?: boolean; // 新規追加：誘発リクエスト判定
  source?: string; // 新規追加：移送ソース
  sourceEvent?: any; // 誘発元イベント
  selections?: Record<string, any>; // 効果解決時の選択結果マップ
  results?: Record<string, any>; // コマンド実行結果マップ (moveToGraveyard の resultId 等)
  logRecorder?: MatchLogRecorder; // Canonical Match Log レコーダー
  matchSeed?: number; // 決定論的シャッフル用の対戦シード値
}


export type CommandHandler = (args: Record<string, any>, context: CommandContext) => void | EffectInterruption;

/**
 * 高レベル命令（createFog, summonUnit 等）を登録・解釈・実行するレジストリ。
 * 将来的に低レベルIRへ展開する入口となる。
 */
export class CommandRegistry {
  private handlers = new Map<string, CommandHandler>();
  private expressionEvaluator = new ExpressionEvaluator();
  private abilityEvaluator = new AbilityEvaluator();
  private costEvaluator = new ActionCostEvaluator(this.abilityEvaluator);
  private actionRequestValidator = new ActionRequestValidator();
  private effectInterpreter: EffectInterpreter;
  public triggerResolver = new TriggerResolver();
  public requestBufferProcessor = new RequestBufferProcessor();
  public logRecorder?: MatchLogRecorder;
  private matchSeed?: number;

  public setMatchSeed(matchSeed?: number): void {
    this.matchSeed = matchSeed;
  }

  public getMatchSeed(): number | undefined {
    return this.matchSeed;
  }

  constructor() {
    this.effectInterpreter = new EffectInterpreter(
      this,
      this.expressionEvaluator,
      this.abilityEvaluator
    );
    this.registerDefaults();
  }


  getEffectInterpreter(): EffectInterpreter {
    return this.effectInterpreter;
  }

  getAbilityEvaluator(): AbilityEvaluator {
    return this.abilityEvaluator;
  }

  /**
   * 新しい高レベル命令ハンドラーを登録する
   */
  register(name: string, handler: CommandHandler) {
    this.handlers.set(name, handler);
  }

  /**
   * 登録されている命令の名前（BP言語の仕様書とのずれを調べる試験で使う）
   */
  getCommandNames(): string[] {
    return [...this.handlers.keys()];
  }

  /**
   * 命令を実行する
   */
  execute(name: string, args: Record<string, any>, context: CommandContext): void | EffectInterruption {
    const handler = this.handlers.get(name);
    if (!handler) {
      throw new Error(`未定義の高レベル命令です: ${name}`);
    }
    context.matchSeed = context.matchSeed ?? this.matchSeed;
    return handler(args, context);
  }

  /**
   * アクションのリクエスト妥当性を検証します。
   */
  validateAction(action: ActionDefinition, context: CommandContext) {
    this.actionRequestValidator.validateActionRequest(action, context);
  }

  /**
   * アクションの事前検証を行い、コストを支払った上でリクエストオブジェクトを作成します。
   * 通常アクションはステージ（LIFO）に積まれ、即時アクション（placement === "none"）はステージに積まれません。
   */
  createRequest(
    action: ActionDefinition,
    context: CommandContext,
    options?: CreateRequestOptions
  ): ActionRequest {
    // 1. 事前検証 (Key Card の Canonical 物理 Identity 解決・存在・一意性・条件検証を含む)
    this.validateAction(action, context);

    // 1.5. キーカードの物理IdentityをState上のCanonical Cardへ解決 (Cost消費やState変更の前)
    const player = context.state.players?.[context.playerKey];
    let canonicalKeyCards: any[] = [];
    let sourceZone: KeyCardSourceZone = "hand";
    if (action.key && player) {
      sourceZone = resolveKeyCardSourceZone(action);
      const submittedCards =
        context.keyCards && context.keyCards.length > 0
          ? context.keyCards
          : context.keyCard
          ? [context.keyCard]
          : [];
      canonicalKeyCards = resolveCanonicalKeyCardsInSource(player, sourceZone, submittedCards);
    }

    // 2. コスト支払い（リクエスト成立時に即時消費）
    const effectiveCost = this.costEvaluator.resolveEffectiveCost(
      action,
      context.state,
      context.playerKey,
      context.components
    );
    const costResolver = new CostResolver();
    if (options?.selectedCostPayment) {
      if (!costResolver.canPaySelection(options.selectedCostPayment, context, effectiveCost)) {
        throw new Error(
          `選択されたコスト [${options.selectedCostPayment.summary || "payment"}] を支払うことができません。`
        );
      }
      costResolver.paySelection(options.selectedCostPayment, context, this.effectInterpreter);
    } else if (effectiveCost) {
      if (!costResolver.canPay(effectiveCost, context)) {
        throw new Error(`コスト [${effectiveCost}] を支払うことができません。`);
      }
      costResolver.pay(effectiveCost, context, this.effectInterpreter);
    }

    // 3. Stageおよび連番Seqの初期化・インクリメント
    if (!context.state.stage) {
      context.state.stage = { requests: [], history: [] };
    }
    if (!context.state.turnUsage) {
      context.state.turnUsage = {};
    }
    if (!context.state.turnUsage[context.playerKey]) {
      context.state.turnUsage[context.playerKey] = {};
    }
    context.state.turnUsage[context.playerKey][action.id] =
      (context.state.turnUsage[context.playerKey][action.id] || 0) + 1;

    const seq = this.takeNextSequence(context.state);

    // 4. Canonical キーカードの元ゾーンからの取り除き & イベント発行（Requestに付属）
    if (player && canonicalKeyCards.length > 0) {
      removeKeyCardsFromSource(player, sourceZone, canonicalKeyCards);
      for (const card of canonicalKeyCards) {
        this.effectInterpreter.dispatchEvent(
          {
            type: "cardMoved",
            payload: {
              card,
              fromZone: sourceZone,
              toZone: "request",
              playerKey: context.playerKey,
              requestId: `req-${seq}`,
            },
          },
          context
        );
      }

      const visibilityOnRequest = resolveKeyCardVisibilityOnRequest(action);
      if (visibilityOnRequest === "public") {
        for (const card of canonicalKeyCards) {
          this.effectInterpreter.dispatchEvent(
            {
              type: "cardRevealed",
              payload: {
                card,
                playerKey: context.playerKey,
                target: "all",
                sourceZone,
              },
            },
            context
          );
        }
      }
    }

    return this.issueRequest(action, context, seq, canonicalKeyCards, options);
  }

  private takeNextSequence(state: any): number {
    return (state.nextRequestSeq = (state.nextRequestSeq || 0) + 1);
  }

  /**
   * 効果の中で、別のアクションをリクエストする（修繕の「装備」、追撃の「アタック」）。
   * コストを払わず、手番・チャンス・起動条件も見ない。使った回数にも数えない（回数は、直接のリクエストを受ける createRequest だけが数える）。
   * リクエストした後は、直接リクエストしたものと同じ（ステージに積まれ、無効にもされる）。
   * キーカードは、コントローラーの墓地から出す。キーカードのないアクションなら undefined。アクションとキーカードと対象（context.targetComponent）が合うことは、呼ぶ側で確かめておく。
   */
  requestFromEffect(action: ActionDefinition, keyCard: any | undefined, context: CommandContext): ActionRequest {
    const { state, playerKey, targetComponent, currentAction, currentRequest } = context;
    const seq = this.takeNextSequence(state);
    const card = keyCard && GraveTopCoordinator.removeCardFromGrave(state.players[playerKey], keyCard.id, state, playerKey, context.logRecorder || this.logRecorder);
    if (card) this.dispatchEvent({ type: "cardMoved", payload: { card, fromZone: "grave", toZone: "request", playerKey, requestId: `req-${seq}` } }, context);
    const keyCards = card ? [card] : [];
    return this.issueRequest(
      action,
      { ...context, targetComponent: action.targets?.length ? targetComponent : undefined, targetRequest: undefined, targetPlayerKey: undefined, keyCard: card, keyCards, keyUnit: undefined },
      seq,
      keyCards,
      { requestedBy: { actionId: currentAction!.id, requestId: currentRequest!.id } }
    );
  }

  /** リクエストを作り、記録し、通常ならステージに積む。コストとキーカードの移動は、もう済んでいる */
  private issueRequest(
    action: ActionDefinition,
    context: CommandContext,
    seq: number,
    canonicalKeyCards: any[],
    options?: CreateRequestOptions & Pick<ActionRequest, "requestedBy">
  ): ActionRequest {
    // 5. 型安全なターゲット情報の構築
    // 【補足: 複数Target対応範囲】
    // 現在完成しているのは「targetDefinitionId付きActionRequestのResolution-time validation」です。
    // createRequest() における context.targetComponent / context.targetRequest / context.targetPlayerKey は単数であり、
    // 異なる複数Targetに対するGenericなRequest-time selection/binding（例: 2体以上の異なるユニットの個別指定）は
    // 現時点では未完成であり将来課題として扱います。
    // なお、現在の公式レギュレーション（Official Light + Entry16）に含まれる全ActionDefinitionにおいて
    // targets が複数定義（length > 1）のActionは存在しない（最大1件）ため、現Official baselineには影響しません。
    let targets: ActionRequestTarget[] | undefined = undefined;
    if (context.targetRequest || context.targetComponent || context.targetPlayerKey) {
      targets = [];
      const placedTarget = findPlacedUnit(context.state, context.targetComponent?.unitId);
      const unitNames = placedTarget ? describeTargetUnit(placedTarget, context.components) : context.targetComponent;
      if (action.targets && Array.isArray(action.targets)) {
        for (const tDef of action.targets) {
          const tType = resolveTargetType(tDef);
          if (tType === "request" && context.targetRequest) {
            targets.push({
              type: "request",
              requestId: context.targetRequest.id,
              actionId: context.targetRequest.actionId,
              targetDefinitionId: tDef.id,
              id: tDef.id,
            });
          } else if (tType === "player" && context.targetPlayerKey) {
            targets.push({
              type: "player",
              targetPlayerKey: context.targetPlayerKey,
              name: context.state.players?.[context.targetPlayerKey]?.name || context.targetPlayerKey,
              targetDefinitionId: tDef.id,
              id: tDef.id,
            } as any);
          } else if (tType === "unit" && context.targetComponent) {
            targets.push({
              type: "unit",
              unitId: context.targetComponent.unitId,
              kind: unitNames.kind || "ユニット",
              componentId: unitNames.componentId,
              targetDefinitionId: tDef.id,
              id: tDef.id,
            });
          }
        }
      } else {
        if (context.targetComponent) {
          targets.push({
            type: "unit",
            unitId: context.targetComponent.unitId,
            kind: unitNames.kind || "ユニット",
            componentId: unitNames.componentId,
          });
        } else if (context.targetPlayerKey) {
          targets.push({
            type: "player",
            targetPlayerKey: context.targetPlayerKey,
            name: context.state.players?.[context.targetPlayerKey]?.name || context.targetPlayerKey,
          } as any);
        } else if (context.targetRequest) {
          targets.push({
            type: "request",
            requestId: context.targetRequest.id,
            actionId: context.targetRequest.actionId,
          });
        }
      }
      if (targets.length === 0) {
        targets = undefined;
      }
    }

    // 6. リクエストの構築
    const isImmediate = action.request?.speed === "immediate";
    const request: ActionRequest = {
      id: `req-${seq}`,
      actionId: action.id,
      controller: context.playerKey,
      keyCards: canonicalKeyCards,
      ...(action.keyUnit && { keyUnitId: context.keyUnit.unitId }),
      targets,
      cost: options?.requestedBy ? undefined : action.cost,
      selectedCostPayment: options?.selectedCostPayment,
      paidCostSummary: toPublicCostSummary(options?.selectedCostPayment),
      sourcePatternId: options?.sourcePatternId,
      status: "pending",
      sequence: seq,
      action,
      ...(options?.requestedBy && { requestedBy: options.requestedBy }),
      uncounterable: action.uncounterable === true ? true : undefined,
    };

    const logRecorder = context.logRecorder || this.logRecorder;
    if (logRecorder) {
      logRecorder.record({
        type: "request.created",
        stateVersion: context.state.stateVersion ?? context.state.version ?? 1,
        requestId: request.id,
        actionRef: action.id,
        requester: context.playerKey,
        controller: context.playerKey,
        speed: isImmediate ? "immediate" : "normal",
        timing: action.request?.timing,
        decisionId: options?.decisionId,
        sourcePatternId: options?.sourcePatternId,
        keyCardIds: canonicalKeyCards.map((c: any) => c.id).filter(Boolean),
        ...(request.keyUnitId && { keyUnitId: request.keyUnitId }),
        targetRefs: targets,
        targetUnit: describeTargetForLog(targets, context.state, context.components),
        ...(request.requestedBy && { requestedBy: request.requestedBy }),
      });
    }

    // 6.5. 「自分がエンドアクションをリクエストした時」などの誘発。即時の誘発は、このリクエストがステージに乗るより先に解決する
    this.dispatchEvent(
      { type: "actionRequested", payload: { actionId: action.id, playerKey: context.playerKey, requestId: request.id } },
      context
    );

    // 7. ステージに積載（即時アクションまたは明示的 none の場合は積載しない）
    const shouldPlaceOnStage = options?.placement !== "none" && !isImmediate;
    if (shouldPlaceOnStage) {
      pushRequestToStage(context.state, request, logRecorder);
    }

    return request;
  }


  /**
   * アクションリクエストの解決完了契約（Canonical Resolution Order）を一元処理します。
   * 1. Stage からリクエストを除去（stage.popped ログ記録）
   * 2. キーカード後処理（finalizeRequestKeyCards: 未配置キーカードを墓地へ）
   * 2.5. 2枚以上の残存キーカード移動に伴う墓地TOP選択が必要な場合は WAITING_FOR_DECISION を返却
   *      （選択完了まで status="resolved" / stage.history 追加 / request.resolved / actionResolved / COMPLETED は保留）
   * 3. request.status = "resolved"
   * 4. Stage 履歴（context.state.stage.history）へ push
   * 5. request.resolved ログ記録（Stage除去・キーカード処理・墓地TOP選択完了後に記録）
   * 6. actionResolved イベント発行
   * 7. { type: "COMPLETED", request } を返却
   */
  finalizeRequestResolution(
    request: ActionRequest,
    context: CommandContext,
    options: {
      effectExecuted: boolean;
      reason?: string;
      detail?: string;
    }
  ):
    | {
        type: "COMPLETED";
        request: ActionRequest;
      }
    | {
        type: "WAITING_FOR_DECISION";
        request: ActionRequest;
        decisionRequest: any;
        continuation: EffectContinuation;
        context: CommandContext;
      } {
    if (context.state.pendingGraveTopSelections && context.state.pendingGraveTopSelections.length > 0) {
      throw new Error(`finalizeRequestResolution: 未解決の pendingGraveTopSelections が存在します。`);
    }

    if (!context.state.stage) {
      context.state.stage = { requests: [], history: [] };
    }
    if (!context.state.stage.history) {
      context.state.stage.history = [];
    }

    const logRecorder = context.logRecorder || this.logRecorder;

    // 1. Stage からリクエストを除去（2重除去しない）
    if (context.state.stage.requests && context.state.stage.requests.length > 0) {
      let idx = context.state.stage.requests.lastIndexOf(request);
      if (idx === -1) {
        idx = context.state.stage.requests.findIndex((r: any) => r.id === request.id);
      }
      if (idx !== -1) {
        const depthBefore = context.state.stage.requests.length;
        context.state.stage.requests.splice(idx, 1);
        const depthAfter = context.state.stage.requests.length;
        if (logRecorder) {
          logRecorder.record({
            type: "stage.popped",
            stateVersion: context.state.stateVersion ?? context.state.version ?? 1,
            requestId: request.id,
            actionRef: request.actionId,
            depthBefore,
            depthAfter,
          });
        }
      }
    }

    // 2. キーカード後処理（未配置カードを墓地へ同時移動）
    const keyCardResult = finalizeRequestKeyCards(request, context, this.effectInterpreter);

    // 2.5. キーカード墓地移動に伴う墓地TOP選択が発生した場合、WAITING_FOR_DECISION を返却
    if (
      keyCardResult.requiresDecision ||
      (context.state.pendingGraveTopSelections && context.state.pendingGraveTopSelections.length > 0)
    ) {
      const nextPending = context.state.pendingGraveTopSelections[0];
      const actionDef = request.action || context.currentAction || context.actions?.find((a) => a.id === request.actionId);
      const continuation: EffectContinuation = {
        sourceRequestId: request.id,
        effectPath: [actionDef?.effect?.length ?? 0],
        effectStepId: REQUEST_KEY_CARD_FINALIZATION_STEP_ID,
        selectionId: "graveTopCard",
        finalizationOptions: {
          effectExecuted: options.effectExecuted,
          reason: options.reason,
          detail: options.detail,
        },
      };
      const decisionRequest = GraveTopCoordinator.createDecisionRequest(
        context.state,
        nextPending,
        {
          stateVersion: context.state.stateVersion ?? context.state.version ?? 1,
          matchId: context.state.matchId,
          components: context.components,
        }
      );
      return {
        type: "WAITING_FOR_DECISION",
        request,
        decisionRequest,
        continuation,
        context: {
          ...context,
          playerKey: context.playerKey || request.controller,
          currentAction: actionDef,
          currentRequest: request,
          logRecorder,
        },
      };
    }

    return this.completeRequestResolutionBody(request, context, options);
  }

  private completeRequestResolutionBody(
    request: ActionRequest,
    context: CommandContext,
    options: {
      effectExecuted: boolean;
      reason?: string;
      detail?: string;
    }
  ): {
    type: "COMPLETED";
    request: ActionRequest;
  } {
    if (request.status === "resolved") {
      throw new Error(`completeRequestResolutionBody: リクエスト [${request.id}] は既に解決完了しています。`);
    }
    if (context.state.pendingGraveTopSelections && context.state.pendingGraveTopSelections.length > 0) {
      throw new Error(`completeRequestResolutionBody: 未解決の pendingGraveTopSelections が存在します。`);
    }

    const logRecorder = context.logRecorder || this.logRecorder;

    // 3. ステータス更新
    request.status = "resolved";

    // 4. Stage 履歴への追加（重複防止）
    if (!context.state.stage.history.some((r: any) => r.id === request.id)) {
      context.state.stage.history.push(request);
    }

    // 5. 解決ログ記録（必ずStage除去・キーカード後処理・墓地TOP選択完了後に記録）
    if (logRecorder) {
      logRecorder.record({
        type: "request.resolved",
        stateVersion: context.state.stateVersion ?? context.state.version ?? 1,
        requestId: request.id,
        actionRef: request.actionId,
        controller: request.controller,
        result: request.result,
        effectSkipped: !options.effectExecuted,
        reason: options.reason,
        detail: options.detail,
      });
    }

    // 即時の誘発は stage を通らないので、requestBuffer の履歴にも解決したことを残す
    if (request.source === "requestBuffer" && request.action?.request?.speed === "immediate") {
      context.state.requestBuffer?.history?.push({
        actionId: request.actionId,
        status: "resolvedImmediately",
        reason: `immediate triggered action resolved directly as ${request.id}`,
        sourceEvent: request.sourceEvent,
      });
    }

    // 6. アクション解決イベントの発行
    const resolveEvent = {
      type: "actionResolved",
      payload: {
        actionId: request.actionId,
        playerKey: request.controller,
        requestId: request.id,
        result: request.result,
        effectExecuted: options.effectExecuted,
        effectSkipped: !options.effectExecuted,
        reason: options.reason,
      },
    };
    this.dispatchEvent(resolveEvent, context);

    // 7. COMPLETED 返却
    return {
      type: "COMPLETED",
      request,
    };
  }

  /**
   * 単一のアクションリクエストを解決する共通プリミティブ。
   * stage 上の通常アクション・直接即時アクション・即時の誘発のすべてから共通利用されます。
   */
  resolveRequest(
    request: ActionRequest,
    context: CommandContext
  ): {
    type: "COMPLETED" | "WAITING_FOR_DECISION";
    request: ActionRequest;
    decisionRequest?: any;
    continuation?: EffectContinuation;
    context?: CommandContext;
  } {
    if (!context.state.stage) {
      context.state.stage = { requests: [], history: [] };
    }
    if (!context.state.stage.history) {
      context.state.stage.history = [];
    }

    // キャンセル済みリクエストのスキップ
    if (request.status === "cancelled") {
      const keyCardResult = finalizeRequestKeyCards(request, context, this.effectInterpreter);
      if (!context.state.stage.history.some((r: any) => r.id === request.id)) {
        context.state.stage.history.push(request);
      }
      if (
        keyCardResult.requiresDecision ||
        (context.state.pendingGraveTopSelections && context.state.pendingGraveTopSelections.length > 0)
      ) {
        const nextPending = context.state.pendingGraveTopSelections[0];
        const logRecorder = context.logRecorder || this.logRecorder;
        const continuation: EffectContinuation = {
          sourceRequestId: request.id,
          effectPath: [request.action?.effect?.length ?? 0],
          effectStepId: CANCELLED_REQUEST_KEY_CARD_FINALIZATION_STEP_ID,
          selectionId: "graveTopCard",
        };
        const decisionRequest = GraveTopCoordinator.createDecisionRequest(
          context.state,
          nextPending,
          {
            stateVersion: context.state.stateVersion ?? context.state.version ?? 1,
            matchId: context.state.matchId,
            components: context.components,
          }
        );
        return {
          type: "WAITING_FOR_DECISION",
          request,
          decisionRequest,
          continuation,
          context: {
            ...context,
            playerKey: context.playerKey || request.controller,
            currentRequest: request,
            logRecorder,
          },
        };
      }
      return {
        type: "COMPLETED",
        request,
      };
    }

    request.status = "resolving";

    // アクション定義の逆引き
    let action = context.actions?.find((a) => a.id === request.actionId) || request.action;
    if (!action) {
      throw new Error(`アクションIDに対する定義が見つかりません: ${request.actionId}`);
    }

    const logRecorder = context.logRecorder || this.logRecorder;
    if (logRecorder) {
      logRecorder.record({
        type: "request.resolve.started",
        stateVersion: context.state.stateVersion ?? context.state.version ?? 1,
        requestId: request.id,
        actionRef: request.actionId,
        controller: request.controller,
      });
    }

    // 解決時ターゲット妥当性検証 (Resolution-time Target Validation)
    // 対象が存在しない・無効化済みの場合は効果を実行せず、対象不正として解決完了契約を進める
    const targetValidation = validateTargetsAtResolution(action, request, context);

    // 対象妥当かつ効果定義がある場合は実行
    if (targetValidation.isValid) {
      if (!context.results) {
        context.results = {};
      }
      let resolveContext: CommandContext = context;
      if (action.effect) {
        const requestKeyCards = getRequestKeyCards(request, action);
        // 誘発のリクエストは、呼び出し元の context のキーカードを引き継がない
        const useContextKeyCards = requestKeyCards.length === 0 && !request.triggered;
        resolveContext = {
          ...context,
          results: context.results,
          playerKey: request.controller,
          keyCards: useContextKeyCards ? context.keyCards : requestKeyCards,
          keyCard: useContextKeyCards ? context.keyCard : requestKeyCards[0],
          targetComponent: targetValidation.targetComponent,
          targetRequest: targetValidation.targetRequest,
          targetPlayerKey: targetValidation.targetPlayerKey,
          currentAction: action,
          currentRequest: request,
          sourceEvent: request.sourceEvent,
          logRecorder,
        };

        const damagePreventedFor = this.abilityEvaluator.findDamagePreventedPlayers(resolveContext);
        if (damagePreventedFor.length > 0) request.damagePreventedFor = damagePreventedFor;

        const execResult = this.effectInterpreter.executeEffectsWithInterruption(
          action.effect,
          resolveContext,
          0
        );

        if ("interrupted" in execResult && execResult.interrupted) {
          if (execResult.selectionType === "zoneTop") {
            const nextPending = context.state.pendingGraveTopSelections?.[0];
            const continuation: EffectContinuation = {
              sourceRequestId: request.id,
              effectPath: execResult.effectPath ?? [execResult.resumeNextIndex ?? execResult.effectIndex + 1],
              effectStepId: "zoneTopSelection",
              selectionId: "graveTopCard",
            };

            const decisionRequest = GraveTopCoordinator.createDecisionRequest(
              context.state,
              nextPending,
              {
                stateVersion: context.state.stateVersion,
                matchId: context.state.matchId,
                components: context.components,
              }
            );

            return {
              type: "WAITING_FOR_DECISION",
              request,
              decisionRequest,
              continuation,
              context: resolveContext,
            };
          }

          const continuation: EffectContinuation = {
            sourceRequestId: request.id,
            effectPath: execResult.effectPath ?? [execResult.effectIndex],
            effectStepId: execResult.effectStepId,
            selectionId: execResult.selectionId,
          };

          const decisionRequest = this.createEffectDecisionRequest(
            execResult,
            request,
            resolveContext
          );

          return {
            type: "WAITING_FOR_DECISION",
            request,
            decisionRequest,
            continuation,
            context: resolveContext,
          };
        }
      }

      // 効果完了（または効果定義なし）の解決完了契約
      return this.finalizeRequestResolution(request, resolveContext, {
        effectExecuted: true,
      });
    }

    // 対象不正のため効果を発揮せず解決
    return this.finalizeRequestResolution(request, context, {
      effectExecuted: false,
      reason: targetValidation.reason,
      detail: targetValidation.detail,
    });
  }

  /**
   * ステージの一番上（最新）のリクエストを取り出さず参照し、効果を解決します。
   * ※公式ルール5.4.5〜5.4.7に基づき、効果処理中もRequestはStage上に残り、効果完了時にStageから除去されます。
   */
  resolveTopRequest(
    context: CommandContext
  ): {
    type: "COMPLETED" | "WAITING_FOR_DECISION";
    request: ActionRequest;
    decisionRequest?: any;
    continuation?: EffectContinuation;
    context?: CommandContext;
  } | undefined {
    if (!context.state.stage || !context.state.stage.requests || context.state.stage.requests.length === 0) {
      return undefined;
    }

    // Stage TOP（配列末尾）のRequestを参照（popせず効果解決へ）
    const request = context.state.stage.requests[context.state.stage.requests.length - 1];

    return this.resolveRequest(request, context);
  }



  /**
   * 中断されたアクションリクエストの効果解決を再開します。
   */
  resumeRequest(
    request: ActionRequest,
    continuation: EffectContinuation,
    selectedValues: readonly string[] | undefined,
    context: CommandContext,
    assignments?: readonly any[],
    targetSelection?: TargetSelection
  ): {
    type: "COMPLETED" | "WAITING_FOR_DECISION";
    request: ActionRequest;
    decisionRequest?: any;
    continuation?: EffectContinuation;
    context?: CommandContext;
  } {
    if (continuation.effectStepId === REQUEST_KEY_CARD_FINALIZATION_STEP_ID) {
      if (context.state.pendingGraveTopSelections && context.state.pendingGraveTopSelections.length > 0) {
        const nextPending = context.state.pendingGraveTopSelections[0];
        const decisionRequest = GraveTopCoordinator.createDecisionRequest(
          context.state,
          nextPending,
          {
            stateVersion: context.state.stateVersion ?? context.state.version ?? 1,
            matchId: context.state.matchId,
            components: context.components,
          }
        );
        return {
          type: "WAITING_FOR_DECISION",
          request,
          decisionRequest,
          continuation,
          context,
        };
      }

      if (!context.state.stage) {
        context.state.stage = { requests: [], history: [] };
      }
      if (!context.state.stage.history) {
        context.state.stage.history = [];
      }

      return this.completeRequestResolutionBody(
        request,
        context,
        continuation.finalizationOptions ?? { effectExecuted: true }
      );
    }

    if (continuation.effectStepId === CANCELLED_REQUEST_KEY_CARD_FINALIZATION_STEP_ID) {
      if (context.state.pendingGraveTopSelections && context.state.pendingGraveTopSelections.length > 0) {
        const nextPending = context.state.pendingGraveTopSelections[0];
        const decisionRequest = GraveTopCoordinator.createDecisionRequest(
          context.state,
          nextPending,
          {
            stateVersion: context.state.stateVersion ?? context.state.version ?? 1,
            matchId: context.state.matchId,
            components: context.components,
          }
        );
        return {
          type: "WAITING_FOR_DECISION",
          request,
          decisionRequest,
          continuation,
          context,
        };
      }
      return {
        type: "COMPLETED",
        request,
      };
    }

    const action = request.action || context.actions?.find((a) => a.id === request.actionId);
    if (!action || !action.effect) {
      throw new Error(
        `中断されたリクエスト [${request.id}] のアクション定義または効果定義が存在しません (actionId: ${request.actionId})。`
      );
    }

    // 選んだものに見えないユニットの名前があれば、盤面が変わる前に元の ID に戻す
    ({ selectedValues, assignments, targetSelection } = revealUnitIds(
      { selectedValues, assignments, targetSelection },
      context.state
    ));

    // continuation.selectionId を正として汎用バインド (zoneTopSelectionはselectionsを汚染しない)
    let selections = context.selections;
    if (continuation.effectStepId !== "zoneTopSelection") {
      const selectionKey = continuation.selectionId || continuation.effectStepId;
      let valueToStore: any = assignments !== undefined ? assignments : selectedValues;
      if (targetSelection !== undefined) {
        valueToStore = targetSelection;
      }

      if (!context.selections) {
        context.selections = {};
      }
      context.selections[selectionKey] = valueToStore;

      selections = {
        ...context.selections,
        [selectionKey]: valueToStore,
      };
    }

    let targetComponent = context.targetComponent;
    let targetRequest = context.targetRequest;
    let targetPlayerKey = context.targetPlayerKey;

    if (request.targets && request.targets.length > 0) {
      for (const t of request.targets) {
        if (t.type === "unit") {
          targetComponent ??= findPlacedUnit(context.state, t.unitId)?.unit ?? t;
        } else if (t.type === "player") {
          if (!targetPlayerKey) {
            targetPlayerKey = (t as any).targetPlayerKey || (t as any).playerId || (t as any).playerKey;
          }
        } else if (t.type === "request") {
          if (!targetRequest) {
            const allReqs = [
              ...(context.state.stage?.requests || []),
              ...(context.state.stage?.history || []),
            ];
            targetRequest = allReqs.find((r: any) => r.id === t.requestId);
          }
        }
      }
    }

    if (!context.results) {
      context.results = {};
    }

    const requestKeyCards = getRequestKeyCards(request, action);
    const resolveContext: CommandContext = {
      ...context,
      results: context.results,
      playerKey: request.controller,
      keyCards: requestKeyCards,
      keyCard: requestKeyCards.length === 1 ? requestKeyCards[0] : undefined,
      targetComponent,
      targetRequest,
      targetPlayerKey,
      currentAction: action,
      currentRequest: request,
      sourceEvent: request.sourceEvent,
      selections,
    };

    const isResumingSameStep =
      continuation.effectStepId === "zoneTopSelection" ||
      continuation.effectStepId === "selectUnitCardOrder" ||
      continuation.effectStepId === "selectUnits" ||
      continuation.effectStepId === "selectUnitOrder" ||
      continuation.effectStepId === "moveSelectedUnitsToLife" ||
      continuation.effectStepId === "moveMatchingUnitsToLife" ||
      continuation.effectStepId === "recruitUnitsFromLife" ||
      continuation.effectStepId === "searchCard" ||
      continuation.effectStepId === "playBlackjack";
    const startPath: readonly number[] = isResumingSameStep
      ? (continuation.effectPath ?? [0])
      : EffectPathCodec.advanceLastIndex(continuation.effectPath ?? [0]);
    const execResult = this.effectInterpreter.executeEffectsWithInterruption(
      action.effect,
      resolveContext,
      startPath
    );

    if ("interrupted" in execResult && execResult.interrupted) {
      if (execResult.selectionType === "zoneTop") {
        const nextPending = context.state.pendingGraveTopSelections?.[0];
        const nextContinuation: EffectContinuation = {
          sourceRequestId: request.id,
          effectPath: execResult.effectPath ?? [execResult.resumeNextIndex ?? execResult.effectIndex + 1],
          effectStepId: "zoneTopSelection",
          selectionId: "graveTopCard",
        };

        const decisionRequest = GraveTopCoordinator.createDecisionRequest(
          context.state,
          nextPending,
          {
            stateVersion: context.state.stateVersion,
            matchId: context.state.matchId,
            components: context.components,
          }
        );

        return {
          type: "WAITING_FOR_DECISION",
          request,
          decisionRequest,
          continuation: nextContinuation,
          context: resolveContext,
        };
      }

      const nextContinuation: EffectContinuation = {
        sourceRequestId: request.id,
        effectPath: execResult.effectPath ?? [execResult.effectIndex],
        effectStepId: execResult.effectStepId,
        selectionId: execResult.selectionId,
      };

      const decisionRequest = this.createEffectDecisionRequest(
        execResult,
        request,
        context
      );

      return {
        type: "WAITING_FOR_DECISION",
        request,
        decisionRequest,
        continuation: nextContinuation,
        context: resolveContext,
      };
    }

    // 効果完了後のステージ除去・キーカード後処理・解決完了（一元化契約を呼び出し）
    return this.finalizeRequestResolution(request, resolveContext, {
      effectExecuted: true,
    });
  }

  /**
   * リクエストバッファから次のリクエストを1件取り出し、ステージ（state.stage.requests）へ移送します。
   */
  moveNextBufferedRequestToStage(context: CommandContext): ActionRequest | undefined {
    this.triggerResolver.confirmHeld(context);
    return this.requestBufferProcessor.moveNextToStage(context);
  }

  /**
   * アクションを検証した上で、効果を実行します。
   * 後方互換ブリッジとして、事前検証・リクエスト作成 -> 解決を連続して実行します。
   */
  executeAction(action: ActionDefinition, context: CommandContext) {
    const isImmediate = action.request?.speed === "immediate";
    const req = this.createRequest(action, context);
    if (isImmediate) {
      return this.resolveRequest(req, context);
    } else {
      return this.resolveTopRequest(context);
    }
  }

  /**
   * 中断（EffectInterruption）から種別に応じたDecisionRequestを生成する共通関数
   */
  private createEffectDecisionRequest(
    execResult: EffectInterruption,
    request: ActionRequest,
    context: CommandContext
  ): any {
    const decisionPlayerId: PlayerKey = execResult.decisionPlayerKey || request.controller;

    if (execResult.selectionType === "unitAssignment") {
      const res = LegalPatternGenerator.generateBlockAssignmentDecision(
        context.state,
        decisionPlayerId,
        request,
        execResult.effectStepId,
        execResult.attackers || [],
        execResult.candidates || [],
        context.components || []
      );
      return res.request;
    } else if (execResult.selectionType === "card") {
      return LegalPatternGenerator.generateCardSelectionDecision(
        context.state,
        decisionPlayerId,
        request,
        execResult.effectStepId,
        execResult.candidates || [],
        execResult.requiredCount ?? 1,
        {
          optional: execResult.optional,
          selectionId: execResult.selectionId,
          stateVersion: context.state.stateVersion ?? context.state.version ?? 1,
          matchId: context.state.matchId,
          components: context.components,
        }
      );
    } else if (execResult.selectionType === "option") {
      return LegalPatternGenerator.generateOptionSelectionDecision(
        context.state,
        decisionPlayerId,
        request,
        execResult.effectStepId,
        execResult.candidates,
        {
          selectionId: execResult.selectionId,
          stateVersion: context.state.stateVersion ?? context.state.version ?? 1,
          matchId: context.state.matchId,
          search: execResult.search,
          components: context.components,
        }
      );
    } else if (execResult.selectionType === "order") {
      return LegalPatternGenerator.generateOrderSelectionDecision(
        context.state,
        decisionPlayerId,
        request,
        execResult.effectStepId,
        execResult.candidates,
        {
          selectionId: execResult.selectionId,
          stateVersion: context.state.stateVersion ?? context.state.version ?? 1,
          matchId: context.state.matchId,
          currentSelections: context.selections,
          lifePosition: execResult.lifePosition,
          components: context.components,
        }
      );
    } else if (execResult.selectionType === "unitOrder") {
      return LegalPatternGenerator.generateUnitOrderDecision(
        context.state,
        decisionPlayerId,
        request,
        execResult.effectStepId,
        execResult.candidates,
        {
          stateVersion: context.state.stateVersion ?? context.state.version ?? 1,
          matchId: context.state.matchId,
          partialOrder: context.selections?.[execResult.selectionId] ?? [],
          components: context.components,
        }
      );
    } else if (execResult.selectionType === "target") {
      return LegalPatternGenerator.generateTargetSelectionDecision(
        context.state,
        decisionPlayerId,
        request,
        execResult.effectStepId,
        execResult.candidates,
        {
          selectionId: execResult.selectionId,
          stateVersion: context.state.stateVersion ?? context.state.version ?? 1,
          matchId: context.state.matchId,
          components: context.components,
        }
      );
    } else if (execResult.selectionType !== undefined && execResult.selectionType !== "unit") {
      throw new Error(`未対応の選択の種類です: ${execResult.selectionType} (fail-closed)`);
    } else {
      return LegalPatternGenerator.generateEffectSelectionDecision(
        context.state,
        decisionPlayerId,
        request,
        execResult.effectStepId,
        execResult.candidates,
        {
          unitChoice: execResult.unitChoice,
          requiredUnitIds: execResult.requiredUnitIds,
          selectionId: execResult.selectionId,
          stateVersion: context.state.stateVersion ?? context.state.version ?? 1,
          matchId: context.state.matchId,
          components: context.components,
        }
      );
    }
  }

  /**
   * [後方互換ブリッジ] ユニットに適用されているすべてのフォグの amount 累積値を反映したサイズ計算を行います。
   */
  calculateUnitSize(unit: any, player: any, components?: readonly any[]): number {
    return this.abilityEvaluator.calculateUnitSize(unit, player, components);
  }

  /**
   * [後方互換ブリッジ] 単一の効果コマンドを実行します（if分岐対応）。
   */
  executeEffect(effect: EffectCommand, context: CommandContext) {
    this.effectInterpreter.executeEffect(effect, context);
  }

  /**
   * [後方互換ブリッジ] 効果コマンドのリストを順次実行します。
   */
  executeEffects(effects: EffectCommand[], context: CommandContext) {
    this.effectInterpreter.executeEffects(effects, context);
  }

  private eventListeners: ((event: any) => void)[] = [];

  /**
   * イベントリスナーを登録します。
   */
  onEvent(listener: (event: any) => void) {
    this.eventListeners.push(listener);
  }

  /**
   * 登録されたリスナーへイベントを通知します。
   */
  emitEvent(event: any, context?: CommandContext) {
    const logRecorder = context?.logRecorder || this.logRecorder;
    if (logRecorder && event?.type === "cardMoved" && event.payload?.card?.id) {
      const p = event.payload;
      const stateVersion =
        p.stateVersion ??
        context?.state?.stateVersion ??
        context?.state?.version ??
        1;
      logRecorder.record({
        type: "card.moved",
        stateVersion,
        cardId: p.card.id,
        from: normalizeCardLocation(p.fromZone, p.playerKey, p.requestId),
        to: normalizeCardLocation(p.toZone, p.playerKey, p.requestId),
        cause: p.cause
          ? {
              type: p.cause.type === "action" ? "effect" : p.cause.type || "rule",
              requestId: p.cause.requestId || p.requestId,
              details: p.cause.details,
            }
          : undefined,
        ...(p.lifePosition && { lifePosition: p.lifePosition }),
      });
    }
    if (logRecorder && event?.type === "cardRevealed" && event.payload?.card?.id) {
      const p = event.payload;
      const stateVersion =
        p.stateVersion ??
        context?.state?.stateVersion ??
        context?.state?.version ??
        1;
      logRecorder.record({
        type: "card.revealed",
        stateVersion,
        cardId: p.card.id,
        suit: p.card.suit,
        rank: p.card.rank,
        value: p.card.value,
        revealedBy: p.playerKey,
        revealedTo: p.target || "opponent",
        fromZone: p.sourceZone || "pack",
      });
    }
    if (logRecorder && event?.type === "zoneShuffled") {
      const p = event.payload;
      const stateVersion =
        p.stateVersion ??
        context?.state?.stateVersion ??
        context?.state?.version ??
        1;
      logRecorder.record({
        type: "zone.shuffled",
        stateVersion,
        playerId: p.playerKey,
        zone: p.zone || "life",
        cardCount: p.cardCount,
        cause: p.cause,
      });
    }
    if (logRecorder && event?.type === "zoneSearched") {
      const { playerKey, zone, card, found, cause } = event.payload;
      logRecorder.record({
        type: "zone.searched",
        stateVersion: context?.state?.stateVersion ?? context?.state?.version ?? 1,
        playerId: playerKey,
        zone,
        card,
        found,
        cause,
      });
    }
    for (const l of this.eventListeners) {
      l(event);
    }
  }

  /**
   * [イベント配信ブリッジ] ゲームイベントを発行し、誘発アクションをチェック・実行します。
   */
  dispatchEvent(event: any, context: CommandContext) {
    // 既存のイベント解決を優先して走らせる（EffectInterpreter.dispatchEvent 内で emitEvent(event, context) が1回呼ばれる）
    this.effectInterpreter.dispatchEvent(event, context);
  }




  /**
   * デフォルトの検証用命令ハンドラーを登録
   */
  private registerDefaults() {
    this.register("createFog", createFogHandler(this.expressionEvaluator, this.effectInterpreter));
    this.register("setTrumpFace", setTrumpFaceHandler(this.expressionEvaluator, this.abilityEvaluator, this.effectInterpreter));
    this.register("setAllTrumpFace", setAllTrumpFaceHandler(this.abilityEvaluator, this.effectInterpreter));
    this.register("setMatchingTrumpFace", setMatchingTrumpFaceHandler(this.abilityEvaluator, this.effectInterpreter));
    this.register("moveTrumpToGrave", moveTrumpToGraveHandler(this.expressionEvaluator, this.effectInterpreter));
    this.register("moveMatchingTrumpsToGrave", moveMatchingTrumpsToGraveHandler(this.effectInterpreter));
    this.register("checkActiveComponent", checkActiveComponentHandler());
    this.register("moveCardToTrump", moveCardToTrumpHandler(this.effectInterpreter));
    this.register("searchCard", searchCardHandler(this.effectInterpreter));
    this.register("summonUnitWithTrump", summonUnitWithTrumpHandler(this.expressionEvaluator, this.effectInterpreter));
    this.register("summonUnit", summonUnitHandler(this.effectInterpreter));
    this.register("removeFog", removeFogHandler());
    this.register("moveToGraveyard", moveToGraveyardHandler(this.effectInterpreter));
    this.register("takeUntilLegacyCard", takeUntilLegacyCardHandler(this.effectInterpreter));
    this.register("dealDamage", dealDamageHandler(this.expressionEvaluator, this.abilityEvaluator, this.effectInterpreter));
    this.register("cancelRequest", cancelRequestHandler(this.expressionEvaluator, this.effectInterpreter));
    this.register("cleanupBattleState", cleanupBattleStateHandler());

    this.register("toggleUnitState", toggleUnitStateHandler(this.expressionEvaluator, this.effectInterpreter));
    this.register("cleanupFogs", cleanupFogsHandler(this.effectInterpreter));
    this.register("endTurn", endTurnHandler());
    this.register("startAttack", startAttackHandler(this.expressionEvaluator, this.effectInterpreter));
    this.register("declareBlock", declareBlockHandler(this.expressionEvaluator, this.effectInterpreter));
    this.register("judgeDamage", judgeDamageHandler(this.abilityEvaluator, this.effectInterpreter));
    this.register("drawFromLife", drawFromLifeHandler(this.expressionEvaluator, this.effectInterpreter));
    this.register("drawCards", drawFromLifeHandler(this.expressionEvaluator, this.effectInterpreter));
    this.register("setAllUnitState", setAllUnitStateHandler(this.abilityEvaluator, this.effectInterpreter));
    this.register("discardCards", discardCardsHandler(this.expressionEvaluator, this.effectInterpreter));
    this.register("mountUnit", mountUnitHandler(this.effectInterpreter));
    this.register("moveCard", moveCardHandler(this.effectInterpreter));
    this.register("setZoneState", setZoneStateHandler());
    this.register("revealCard", revealCardHandler(this.effectInterpreter));
    this.register("shuffleZone", shuffleZoneHandler(this.effectInterpreter));
    this.register("deployTopCardsAsUnits", deployTopCardsAsUnitsHandler(this.effectInterpreter));
    this.register("moveUnitCardsToZoneTop", moveUnitCardsToZoneTopHandler(this.expressionEvaluator, this.effectInterpreter));
    this.register("deploySelectedCardsAsUnits", deploySelectedCardsAsUnitsHandler(this.effectInterpreter));
    this.register("moveUnitToHand", moveUnitToHandHandler(this.expressionEvaluator, this.effectInterpreter));
    this.register("moveRequestKeyCardsToHand", moveRequestKeyCardsToHandHandler(this.effectInterpreter));
    this.register("matchRequestKeyCards", matchRequestKeyCardsHandler(this.expressionEvaluator, this.effectInterpreter));
    this.register("replaceRequestTarget", replaceRequestTargetHandler(this.expressionEvaluator, this.effectInterpreter));
    this.register("setUnitState", setUnitStateHandler(this.expressionEvaluator, this.effectInterpreter));
    this.register("transformCharacter", transformCharacterHandler(this.expressionEvaluator, this.effectInterpreter));
    this.register("transformSelectedUnits", transformSelectedUnitsHandler(this.expressionEvaluator, this.effectInterpreter));
    this.register("reorderUnits", reorderUnitsHandler(this.expressionEvaluator));
    this.register("moveSelectedUnitsToLife", moveSelectedUnitsToLifeHandler(this.expressionEvaluator, this.effectInterpreter));
    this.register(
      "moveMatchingUnitsToLife",
      moveMatchingUnitsToLifeHandler(this.expressionEvaluator, this.abilityEvaluator, this.effectInterpreter)
    );
    this.register("checkActionTarget", checkActionTargetHandler());
    this.register("requestAction", requestActionHandler(this, this.expressionEvaluator));
    this.register(
      "moveSelectedUnitsToGraveyard",
      moveSelectedUnitsToGraveyardHandler(this.expressionEvaluator, this.abilityEvaluator, this.effectInterpreter)
    );
    this.register(
      "moveMatchingUnitsToGraveyard",
      moveMatchingUnitsToGraveyardHandler(this.expressionEvaluator, this.abilityEvaluator, this.effectInterpreter)
    );
    this.register(
      "transformMatchingUnits",
      transformMatchingUnitsHandler(this.expressionEvaluator, this.effectInterpreter)
    );
    this.register(
      "recruitUnitsFromLife",
      recruitUnitsFromLifeHandler(this.expressionEvaluator, this.effectInterpreter)
    );
    this.register(
      "playBlackjack",
      playBlackjackHandler(this.expressionEvaluator, this.effectInterpreter)
    );
  }
}
