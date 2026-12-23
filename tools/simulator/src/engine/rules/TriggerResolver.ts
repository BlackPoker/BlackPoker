import { CommandContext } from "./CommandRegistry";
import { PlayerKey } from "../../domain/decision/DecisionSource";
import { ActionDefinition, RequestBuffer, TriggeredActionRequest, TriggerMatch } from "../../domain/rules/RulePackage";
import { ActionActivationConditionEvaluator } from "./ActionActivationConditionEvaluator";
import { getPlayerActions } from "./playerActions";
import { getOpponentPlayerKey, getPlayerKeysInTurnOrder } from "./playerUtils";
import { findPlayerZone, getZoneEntries } from "../../domain/rules/PlayerZones";
import { resolveTrumpComponent } from "./trumpUtils";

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
   */
  resolveTriggers(event: unknown, context: CommandContext): void {
    const state = context.state;
    this.initializeBuffer(state);

    if (!isEventLike(event)) return;

    for (const controller of getPlayerKeysInTurnOrder(state)) {
      for (const action of getPlayerActions(controller, context)) {
        for (const match of this.findTriggerMatches(action, event, context, controller)) {
          this.enqueue(match, event, context, controller);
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
    const logRecorder = context.logRecorder;
    const action = match.action;

    state.nextRequestSeq = (state.nextRequestSeq || 0) + 1;
    const seq = state.nextRequestSeq;

    if (logRecorder) {
      logRecorder.record({
        type: "trigger.detected",
        stateVersion: state.stateVersion ?? state.version ?? 1,
        actionRef: action.id,
        controller,
        definitionOwner: controller,
        causedByEvent: event,
      });
    }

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
    };

    requestBuffer.requests.push(req);
    requestBuffer.history.push({
      actionId: action.id,
      status: "triggered",
      sourceEvent: event
    });

    if (logRecorder) {
      logRecorder.record({
        type: "requestBuffer.enqueued",
        stateVersion: state.stateVersion ?? state.version ?? 1,
        actionRef: action.id,
        controller,
        definitionOwner: controller,
      });
    }

    console.log(`[TRIGGER] ${action.name || action.id} が誘発しました (ID: ${req.id}, コントローラー: ${controller})`);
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

        // activeComponent 条件の評価
        if (cond.condition.activeComponent) {
          if (!this.evaluateActiveComponent(cond.condition.activeComponent, controller, context)) {
            return false;
          }
        }
      }
      return true;
    }

    if (event.type === "actionResolved") {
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

        // activeComponent 条件の評価
        if (cond.condition.activeComponent) {
          if (!this.evaluateActiveComponent(cond.condition.activeComponent, controller, context)) {
            return false;
          }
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

  private evaluateActiveComponent(
    actCond: any,
    selfPlayerKey: string,
    context: CommandContext
  ): boolean {
    const targetPlayerKey = actCond.relation === "self"
      ? selfPlayerKey
      : getOpponentPlayerKey(selfPlayerKey, context.state);
    const targetPlayer = context.state.players?.[targetPlayerKey];
    if (!targetPlayer) return false;

    const zone = findPlayerZone(actCond.zone || "trump");
    const componentList = zone ? getZoneEntries(targetPlayer, zone) : [];
    const targetCompId = actCond.component || actCond.componentId;
    const expectedFace = actCond.face || "up";

    return componentList.some((comp: any) => {
      if (comp.face !== expectedFace) return false;
      if (!targetCompId) return true;
      const actualId = zone?.key === "trumps" ? resolveTrumpComponent(comp, context.components)?.id : undefined;
      return (actualId ?? comp.componentId) === targetCompId || comp.id === targetCompId;
    });
  }
}
