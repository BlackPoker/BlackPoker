import { CommandContext } from "./CommandRegistry";
import { PlayerKey } from "../../domain/decision/DecisionSource";
import { ActionDefinition, RequestBuffer, TriggeredActionRequest, TriggerMatch } from "../../domain/rules/RulePackage";
import { ActionActivationConditionEvaluator } from "./ActionActivationConditionEvaluator";
import { getPlayerActions } from "./playerActions";
import { getOpponentPlayerKey, getPlayerKeysInTurnOrder } from "./playerUtils";

function isEventLike(event: unknown): event is { type: string; payload?: any } {
  return (
    typeof event === "object" &&
    event !== null &&
    "type" in event &&
    typeof (event as any).type === "string"
  );
}

export class TriggerResolver {
  /**
   * ゲーム状態にリクエストバッファを初期化します。
   */
  private initializeBuffer(state: any): void {
    if (!state.requestBuffer) {
      state.requestBuffer = {
        requests: [],
        history: []
      };
    }
  }

  /**
   * イベント（またはアクション解決）を検知し、誘発条件に合うアクションをリクエストバッファに積みます。
   *
   * 公式ルール（source/core/core.rst「誘発チェック」）:
   * 「誘発条件に該当した場合、そのアクションのオーナーをコントローラーとして、リクエストが誘発されます。」
   * ターンプレイヤーから順に、その人のアクションの一覧を見る。条件に合えば、その人がコントローラーになる。
   *
   * 出来事が起きたときに見るのは、だれが・何を・どこからどこへ、のような、その出来事のことだけ。
   * 今の置き場の条件（activeComponent）があるアクションは、保留（held）で積み、誘発チェックの始めに confirmHeld でもう一度見る。
   * 効果の途中で、切札が裏になることがあるため（リセットで捨てた手札では、裏になった「内乱」の「暴動」は誘発しない）。
   *
   * 出来事が起きたときに条件に合わないもの（伏せた「内乱」など）は、保留にもしない。リクエストの番号を使うと、番号の飛び方から、
   * 伏せた切札が何かが相手に分かるため。出来事の後、同じ効果の中で切札が表になるアクションは、公式にはない。
   */
  resolveTriggers(event: unknown, context: CommandContext): void {
    const state = context.state;
    this.initializeBuffer(state);

    if (!isEventLike(event)) return;

    for (const controller of getPlayerKeysInTurnOrder(state)) {
      for (const action of getPlayerActions(controller, context)) {
        for (const match of this.findTriggerMatches(action, event, context, controller)) {
          if (this.isActive(action, controller, context)) this.enqueue(match, event, context, controller);
        }
      }
    }
  }

  /**
   * 誘発したリクエストを1件、リクエストバッファへ積みます。
   * definitionOwner（どのプレイヤーの一覧から誘発したか）は、誘発したときは、いつも controller と同じです。
   */
  private enqueue(
    match: TriggerMatch,
    event: { type: string; payload?: any },
    context: CommandContext,
    controller: string
  ): void {
    const state = context.state;
    const requestBuffer = state.requestBuffer as RequestBuffer;
    const action = match.action;

    state.nextRequestSeq = (state.nextRequestSeq || 0) + 1;
    const seq = state.nextRequestSeq;

    const req: TriggeredActionRequest = {
      id: `req-trg-${seq}`,
      actionId: action.id,
      controller,
      keyCards: event.payload?.card ? [event.payload.card] : [],
      status: "pending",
      sequence: seq,
      action,
      sourceEvent: event,
      definitionOwner: controller,
      triggerBindings: match.bindings,
      ...(action.triggerCondition?.condition?.activeComponent && { held: true as const }),
    };

    requestBuffer.requests.push(req);
    if (!req.held) this.recordTriggered(req, context);
  }

  /**
   * 誘発チェックの始め（[5-1]）に、保留の誘発を決めます。今の置き場の条件に合えば誘発したものとして残し、合わなければ取り除きます。
   * 決まった後で切札が裏になっても、取り除きません。
   */
  confirmHeld(context: CommandContext): void {
    const requests = (context.state.requestBuffer as RequestBuffer | undefined)?.requests ?? [];
    for (const req of requests.filter((r) => r.held)) {
      if (this.isActive(req.action, req.controller, context)) {
        delete req.held;
        this.recordTriggered(req, context);
      } else {
        requests.splice(requests.indexOf(req), 1);
      }
    }
  }

  /** 誘発したことを、記録と履歴に残します */
  private recordTriggered({ id, action, controller, sourceEvent }: TriggeredActionRequest, { state, logRecorder }: CommandContext): void {
    const common = { stateVersion: state.stateVersion ?? state.version ?? 1, actionRef: action.id, controller, definitionOwner: controller };
    logRecorder?.record({ type: "trigger.detected", ...common, causedByEvent: sourceEvent });
    (state.requestBuffer as RequestBuffer).history.push({ actionId: action.id, status: "triggered", sourceEvent });
    logRecorder?.record({ type: "requestBuffer.enqueued", ...common });
    console.log(`[TRIGGER] ${action.name || action.id} が誘発しました (ID: ${id}, コントローラー: ${controller})`);
  }

  /**
   * controller が持つアクション1つに対する、イベントの一致結果を検索します（0〜N件）。
   * forEach が設定されている場合は、配列要素ごとに条件一致した match を生成します。
   */
  findTriggerMatches(
    action: ActionDefinition,
    event: { type: string; payload?: any },
    context: CommandContext,
    controller: string
  ): TriggerMatch[] {
    const cond = action.triggerCondition;
    if (!cond || cond.event !== event.type) return [];

    if (!this.evaluateBaseCondition(cond, event, context, controller)) {
      return [];
    }

    if (cond.condition?.forEach) {
      const forEachDef = cond.condition.forEach;
      const path = forEachDef.path;
      const asKey = forEachDef.as || "item";
      const whereCond = forEachDef.where || {};

      const items = this.resolvePathValue(path, event);
      if (!Array.isArray(items) || items.length === 0) {
        return [];
      }

      const matches: TriggerMatch[] = [];

      for (const item of items) {
        let isMatch = true;
        for (const [key, expectedVal] of Object.entries(whereCond)) {
          const actualVal = item[key];
          const resolvedExpected = expectedVal === "self" ? controller : expectedVal;
          if (actualVal !== resolvedExpected) {
            isMatch = false;
            break;
          }
        }

        if (isMatch) {
          matches.push({
            action,
            bindings: { [asKey]: item },
          });
        }
      }

      return matches;
    }

    return [{ action }];
  }

  private resolvePathValue(pathStr: string, rootObj: any): any {
    const path = pathStr.startsWith("payload.")
      ? pathStr.substring("payload.".length)
      : pathStr;
    const segments = path.split(".");

    let current = pathStr.startsWith("payload.") ? rootObj.payload : rootObj;
    for (const seg of segments) {
      if (current === undefined || current === null) return undefined;
      current = current[seg];
    }
    return current;
  }

  /**
   * 基本的な誘発条件の評価
   */
  private evaluateBaseCondition(
    cond: { event: string; condition?: any },
    event: { type: string; payload?: any },
    context: CommandContext,
    controller: string
  ): boolean {
    const payload = event.payload || {};
    const state = context.state;

    // 「ターンプレイヤーであり」「非ターンプレイヤーであり」
    if (
      cond.condition?.turnRelation &&
      !ActionActivationConditionEvaluator.evaluate(
        { turnRelation: cond.condition.turnRelation },
        { state, playerKey: controller as PlayerKey }
      ).isLegal
    ) {
      return false;
    }

    if (event.type === "cardMoved") {
      if (cond.condition) {
        if (cond.condition.fromZone && cond.condition.fromZone !== payload.fromZone) return false;
        if (cond.condition.toZone && cond.condition.toZone !== payload.toZone) return false;
        if (cond.condition.characterType && cond.condition.characterType !== payload.characterType) return false;

        // cause 条件の評価
        if (cond.condition.cause) {
          if (cond.condition.cause.actionId && cond.condition.cause.actionId !== payload.cause?.actionId) return false;
          if (cond.condition.cause.command && cond.condition.cause.command !== payload.cause?.command) return false;
        }

        // combat 条件の評価
        if (cond.condition.combat) {
          if (cond.condition.combat.role && cond.condition.combat.role !== payload.combat?.role) return false;
        }

        // card 条件の評価
        if (cond.condition.card) {
          const cardCond = cond.condition.card;
          if (cardCond.rank && payload.card) {
            const ranks = Array.isArray(cardCond.rank) ? cardCond.rank : [cardCond.rank];
            if (!ranks.includes(payload.card.rank)) return false;
          }
          if (cardCond.owner) {
            const cardOwner = payload.card?.owner || payload.playerKey;
            const expectedOwner = cardCond.owner === "opponent" ? getOpponentPlayerKey(controller, state) : controller;
            if (cardOwner !== expectedOwner) return false;
          }
        }
      }
      return true;
    }

    // ユニットが場から墓地へ移った。カードが何枚でも、1体で1回
    if (event.type === "unitMoved") {
      const { component, fromZone, toZone, owner } = cond.condition ?? {};
      if (component && component !== payload.componentId) return false;
      if (fromZone && fromZone !== payload.fromZone) return false;
      if (toZone && toZone !== payload.toZone) return false;
      return !owner || payload.playerKey === (owner === "opponent" ? getOpponentPlayerKey(controller, state) : controller);
    }

    // どれも、payload の actionId（あれば）と playerKey を持つ。playerKey は、解決・リクエストしたプレイヤーか、手札を捨てたプレイヤー
    if (event.type === "actionResolved" || event.type === "actionRequested" || event.type === "handDiscarded") {
      const targetActionId = payload.actionId;

      if (cond.condition) {
        if (cond.condition.actionId && cond.condition.actionId !== targetActionId) return false;

        // sourceController (generic relation) の評価
        if (cond.condition.sourceController) {
          const sourcePlayerKey = payload.playerKey ?? payload.controller ?? context.playerKey;
          const expectedRelation = cond.condition.sourceController;
          let isSourceMatch = false;

          if (expectedRelation === "opponent") {
            isSourceMatch = sourcePlayerKey === getOpponentPlayerKey(controller, state);
          } else if (expectedRelation === "self") {
            isSourceMatch = sourcePlayerKey === controller;
          } else if (expectedRelation === "turnPlayer") {
            isSourceMatch = sourcePlayerKey === state.turnPlayer;
          } else if (expectedRelation === "nonTurnPlayer") {
            const ntp = state.nonTurnPlayer || getOpponentPlayerKey(state.turnPlayer, state);
            isSourceMatch = sourcePlayerKey === ntp;
          } else {
            isSourceMatch = sourcePlayerKey === expectedRelation;
          }

          if (!isSourceMatch) return false;
        }

        // hasAttacker の検証
        if (cond.condition.hasAttacker) {
          let hasAttacker = false;
          for (const player of Object.values<any>(state.players)) {
            if (player.field?.some((u: any) => u.battle?.role === "attacker")) {
              hasAttacker = true;
              break;
            }
          }
          if (!hasAttacker) return false;
        }

        // hasAttackerAndBlocker の検証
        if (cond.condition.hasAttackerAndBlocker) {
          let hasAttacker = false;
          let attackerUnitId = "";
          for (const player of Object.values<any>(state.players)) {
            const attacker = player.field?.find((u: any) => u.battle?.role === "attacker");
            if (attacker) {
              hasAttacker = true;
              attackerUnitId = attacker.unitId;
              break;
            }
          }

          if (!hasAttacker || !attackerUnitId) return false;

          let hasBlocker = false;
          for (const player of Object.values<any>(state.players)) {
            const blocker = player.field?.find(
              (u: any) => u.battle?.role === "blocker" && u.battle?.blocksUnitId === attackerUnitId
            );
            if (blocker) {
              hasBlocker = true;
              break;
            }
          }
          if (!hasBlocker) return false;
        }
      }
      return true;
    }

    // その他の未知のイベントやテスト用イベントに対するデフォルト評価
    if (cond.condition) {
      return Object.keys(cond.condition).length === 0;
    }
    return true;
  }

  /** 今の置き場の条件（activeComponent）に合うか。条件がなければ、合う */
  private isActive(action: ActionDefinition, controller: string, { state, components }: CommandContext): boolean {
    const activeComponent = action.triggerCondition?.condition?.activeComponent;
    return !activeComponent || ActionActivationConditionEvaluator.evaluate({ activeComponent }, { state, playerKey: controller as PlayerKey, components }).isLegal;
  }
}
