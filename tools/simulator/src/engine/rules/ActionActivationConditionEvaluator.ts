import { findPlayerZone, getZoneEntries } from "../../domain/rules/PlayerZones";
import { ActionActivationCondition, ActiveComponentCondition, ComponentDefinition } from "../../domain/rules/RulePackage";
import { PlayerKey } from "../../domain/decision/DecisionSource";
import { getOpponentPlayerKey } from "./playerUtils";
import { resolveTrumpComponent } from "./trumpUtils";

const OPERATORS: readonly string[] = ["all", "any", "turnRelation", "zoneState", "zoneCount", "activeComponent"];

export interface EvaluationResult {
  readonly isLegal: boolean;
  readonly reason?: string;
}

/**
 * アクションの起動条件 (activationCondition) を汎用評価する単一評価器 (SSOT)。
 * LegalPatternGenerator および ActionRequestValidator の双方が本評価器を使用します。
 * fail-closed 原則に基づき、評価不能またはプロパティ欠落時は false を返します。
 */
export class ActionActivationConditionEvaluator {
  public static evaluate(
    condition: ActionActivationCondition | undefined,
    context: {
      readonly state: any;
      readonly playerKey: PlayerKey;
      /** activeComponent だけが使う。渡さなければ、どの切札にも当てはまらない */
      readonly components?: readonly ComponentDefinition[];
    }
  ): EvaluationResult {
    if (!condition) {
      return { isLegal: true };
    }

    const conditionKeys = Object.keys(condition);
    if (conditionKeys.length === 0) {
      return { isLegal: false, reason: "起動条件オペレータが指定されていません" };
    }

    const unsupportedKeys = conditionKeys.filter((k) => !OPERATORS.includes(k));
    if (unsupportedKeys.length > 0) {
      return {
        isLegal: false,
        reason: `未対応の起動条件オペレータが含まれています: ${unsupportedKeys.join(", ")}`,
      };
    }

    if (Object.values(condition).every((value) => !value)) {
      return { isLegal: false, reason: "対応可能な起動条件オペレータが存在しません" };
    }

    if (condition.all) {
      if (!Array.isArray(condition.all) || condition.all.length === 0) {
        return { isLegal: false, reason: "all オペレータには非空の配列を指定してください" };
      }
      for (const subCondition of condition.all) {
        const subResult = this.evaluate(subCondition, context);
        if (!subResult.isLegal) {
          return subResult;
        }
      }
    }

    if (condition.any) {
      if (!Array.isArray(condition.any) || condition.any.length === 0) {
        return { isLegal: false, reason: "any オペレータには非空の配列を指定してください" };
      }
      let anyLegal = false;
      let lastReason = "any オペレータのいずれの条件も満たしていません";
      for (const subCondition of condition.any) {
        const subResult = this.evaluate(subCondition, context);
        if (subResult.isLegal) {
          anyLegal = true;
          break;
        } else if (subResult.reason) {
          lastReason = subResult.reason;
        }
      }
      if (!anyLegal) {
        return { isLegal: false, reason: lastReason };
      }
    }

    if (condition.turnRelation) {
      const turnResult = this.evaluateTurnRelation(condition.turnRelation, context);
      if (!turnResult.isLegal) {
        return turnResult;
      }
    }

    if (condition.zoneState) {
      const stateResult = this.evaluateZoneState(condition.zoneState, context);
      if (!stateResult.isLegal) {
        return stateResult;
      }
    }

    if (condition.zoneCount) {
      const countResult = this.evaluateZoneCount(condition.zoneCount, context);
      if (!countResult.isLegal) {
        return countResult;
      }
    }

    if (condition.activeComponent && !this.hasActiveComponent(condition.activeComponent, context)) {
      return { isLegal: false, reason: `起動条件不適合: 条件の切札などがありません (${condition.activeComponent.component})` };
    }

    return { isLegal: true };
  }

  private static hasActiveComponent(
    active: ActiveComponentCondition,
    { state, playerKey, components }: { readonly state: any; readonly playerKey: PlayerKey; readonly components?: readonly ComponentDefinition[] }
  ): boolean {
    const owner = state.players?.[active.relation === "self" ? playerKey : getOpponentPlayerKey(playerKey, state)];
    const zone = findPlayerZone(active.zone ?? "trump");
    if (!owner || !zone) return false;

    const wanted = active.component ?? active.componentId;
    return getZoneEntries(owner, zone).some((unit: any) => {
      if (unit.face !== (active.face ?? "up")) return false;
      if (!wanted) return true;
      const id = zone.key === "trumps" ? resolveTrumpComponent(unit, components)?.id : undefined;
      return (id ?? unit.componentId) === wanted || unit.id === wanted;
    });
  }

  private static evaluateTurnRelation(
    turnRelation: NonNullable<ActionActivationCondition["turnRelation"]>,
    context: {
      readonly state: any;
      readonly playerKey: PlayerKey;
    }
  ): EvaluationResult {
    if (!turnRelation || typeof turnRelation !== "object" || Array.isArray(turnRelation)) {
      return { isLegal: false, reason: "turnRelation が無効なオブジェクトです" };
    }

    const { player: playerSpec = "controller", relation } = turnRelation;

    if (playerSpec !== "controller" && playerSpec !== "self") {
      return { isLegal: false, reason: `未対応のプレイヤースペックです: ${playerSpec}` };
    }

    const targetPlayerKey = context.playerKey;
    if (!targetPlayerKey || typeof targetPlayerKey !== "string") {
      return { isLegal: false, reason: "対象プレイヤーを解決できません" };
    }

    const player = context.state?.players?.[targetPlayerKey];
    if (!player) {
      return { isLegal: false, reason: `プレイヤー状態が存在しません: ${targetPlayerKey}` };
    }

    if (relation !== "turnPlayer" && relation !== "nonTurnPlayer") {
      return { isLegal: false, reason: `未対応または未定義の relation です: ${relation}` };
    }

    const turnPlayer = context.state?.turnPlayer;
    if (!turnPlayer || typeof turnPlayer !== "string") {
      return { isLegal: false, reason: "ターンプレイヤーが未定義または無効です" };
    }
    if (!context.state?.players?.[turnPlayer]) {
      return { isLegal: false, reason: `ターンプレイヤー '${turnPlayer}' が state.players に存在しません` };
    }

    const nonTurnPlayer = context.state?.nonTurnPlayer;
    if (nonTurnPlayer !== undefined) {
      if (typeof nonTurnPlayer !== "string" || !context.state?.players?.[nonTurnPlayer]) {
        return { isLegal: false, reason: `非ターンプレイヤー '${nonTurnPlayer}' が無効または state.players に存在しません` };
      }
      if (nonTurnPlayer === turnPlayer) {
        return { isLegal: false, reason: "turnPlayer と nonTurnPlayer が同一プレイヤーに設定されています (状態不整合)" };
      }
    }

    if (relation === "turnPlayer") {
      if (targetPlayerKey !== turnPlayer) {
        return {
          isLegal: false,
          reason: `起動条件不適合: プレイヤー '${targetPlayerKey}' はターンプレイヤー (${turnPlayer}) ではありません`,
        };
      }
    } else if (relation === "nonTurnPlayer") {
      if (targetPlayerKey === turnPlayer) {
        return {
          isLegal: false,
          reason: `起動条件不適合: プレイヤー '${targetPlayerKey}' は非ターンプレイヤーではありません (現在ターンプレイヤーです)`,
        };
      }
      if (nonTurnPlayer !== undefined && targetPlayerKey !== nonTurnPlayer) {
        return {
          isLegal: false,
          reason: `起動条件不適合: プレイヤー '${targetPlayerKey}' は指定された非ターンプレイヤー (${nonTurnPlayer}) と一致しません`,
        };
      }
    }

    return { isLegal: true };
  }

  private static evaluateZoneState(
    zoneState: NonNullable<ActionActivationCondition["zoneState"]>,
    context: {
      readonly state: any;
      readonly playerKey: PlayerKey;
    }
  ): EvaluationResult {
    const { player: playerSpec = "controller", zone, property, equals, notEquals } = zoneState;

    if (equals === undefined && notEquals === undefined) {
      return {
        isLegal: false,
        reason: "zoneState に比較条件 (equals または notEquals) が指定されていません",
      };
    }

    let targetPlayerKey: PlayerKey | undefined;
    if (playerSpec === "controller" || playerSpec === "self") {
      targetPlayerKey = context.playerKey;
    } else if (playerSpec === "opponent") {
      targetPlayerKey = getOpponentPlayerKey(context.playerKey, context.state);
    } else if (playerSpec === "turnPlayer") {
      targetPlayerKey = context.state.turnPlayer;
    } else {
      return { isLegal: false, reason: `未対応のプレイヤースペックです: ${playerSpec}` };
    }

    if (!targetPlayerKey) {
      return { isLegal: false, reason: "対象プレイヤーを解決できません" };
    }

    const player = context.state.players?.[targetPlayerKey];
    if (!player) {
      return { isLegal: false, reason: `プレイヤー状態が存在しません: ${targetPlayerKey}` };
    }

    if (!zone || typeof zone !== "string") {
      return { isLegal: false, reason: "無効なゾーン指定です" };
    }

    const zoneObj = player[zone];
    if (zoneObj === undefined || zoneObj === null) {
      return { isLegal: false, reason: `プレイヤー '${targetPlayerKey}' にゾーン '${zone}' が存在しません` };
    }

    if (typeof property !== "string" || property === "" || property.includes(".")) {
      return { isLegal: false, reason: `無効なプロパティ指定です: ${property}` };
    }

    const actualValue = zoneObj[property];
    if (actualValue === undefined) {
      return { isLegal: false, reason: `ゾーン '${zone}' にプロパティ '${property}' が存在しません` };
    }

    if (equals !== undefined) {
      if (actualValue !== equals) {
        return {
          isLegal: false,
          reason: `起動条件不適合: ${zone}.${property} (${actualValue}) !== ${equals}`,
        };
      }
    }

    if (notEquals !== undefined) {
      if (actualValue === notEquals) {
        return {
          isLegal: false,
          reason: `起動条件不適合: ${zone}.${property} (${actualValue}) === ${notEquals}`,
        };
      }
    }

    return { isLegal: true };
  }

  private static evaluateZoneCount(
    zoneCount: NonNullable<ActionActivationCondition["zoneCount"]>,
    context: {
      readonly state: any;
      readonly playerKey: PlayerKey;
    }
  ): EvaluationResult {
    const { player: playerSpec = "controller", zone, atMost, atLeast, equals, notEquals } = zoneCount;

    if (atMost === undefined && atLeast === undefined && equals === undefined && notEquals === undefined) {
      return {
        isLegal: false,
        reason: "zoneCount に比較条件 (atMost, atLeast, equals, notEquals) が指定されていません",
      };
    }

    if (atMost !== undefined && typeof atMost !== "number") {
      return { isLegal: false, reason: "zoneCount の atMost に数値以外の値が指定されています" };
    }
    if (atLeast !== undefined && typeof atLeast !== "number") {
      return { isLegal: false, reason: "zoneCount の atLeast に数値以外の値が指定されています" };
    }
    if (equals !== undefined && typeof equals !== "number") {
      return { isLegal: false, reason: "zoneCount の equals に数値以外の値が指定されています" };
    }
    if (notEquals !== undefined && typeof notEquals !== "number") {
      return { isLegal: false, reason: "zoneCount の notEquals に数値以外の値が指定されています" };
    }

    let targetPlayerKey: PlayerKey | undefined;
    if (playerSpec === "controller" || playerSpec === "self") {
      targetPlayerKey = context.playerKey;
    } else if (playerSpec === "opponent") {
      targetPlayerKey = getOpponentPlayerKey(context.playerKey, context.state);
    } else if (playerSpec === "turnPlayer") {
      targetPlayerKey = context.state.turnPlayer;
    } else {
      return { isLegal: false, reason: `未対応のプレイヤースペックです: ${playerSpec}` };
    }

    if (!targetPlayerKey) {
      return { isLegal: false, reason: "対象プレイヤーを解決できません" };
    }

    const player = context.state.players?.[targetPlayerKey];
    if (!player) {
      return { isLegal: false, reason: `プレイヤー状態が存在しません: ${targetPlayerKey}` };
    }

    if (!zone || typeof zone !== "string" || zone === "" || zone.includes(".")) {
      return { isLegal: false, reason: "無効なゾーン指定です" };
    }

    let cardCount: number | undefined;
    if (zone === "life") {
      if (Array.isArray(player.life)) {
        cardCount = player.life.length;
      } else if (typeof player.life === "number") {
        cardCount = player.life;
      }
    } else if (zone === "hand") {
      if (Array.isArray(player.hand)) {
        cardCount = player.hand.length;
      }
    } else if (zone === "grave") {
      if (Array.isArray(player.grave)) {
        cardCount = player.grave.length;
      }
    } else if (zone === "rare" || zone === "rareCards") {
      const rareArr = Array.isArray(player.rareCards) ? player.rareCards : (Array.isArray(player.rare) ? player.rare : undefined);
      if (Array.isArray(rareArr)) {
        cardCount = rareArr.length;
      }
    } else if (zone === "pack") {
      if (Array.isArray(player.pack?.cards)) {
        cardCount = player.pack.cards.length;
      } else if (typeof player.pack?.count === "number") {
        cardCount = player.pack.count;
      }
    } else if (zone === "field") {
      if (Array.isArray(player.field)) {
        cardCount = player.field.length;
      }
    } else if (zone === "fog") {
      if (Array.isArray(player.fog)) {
        cardCount = player.fog.length;
      }
    } else {
      const entries = player[findPlayerZone(zone)?.key ?? zone];
      if (Array.isArray(entries)) {
        cardCount = entries.length;
      }
    }

    if (cardCount === undefined) {
      return { isLegal: false, reason: `プレイヤー '${targetPlayerKey}' にゾーン '${zone}' が存在しません` };
    }

    if (atMost !== undefined && cardCount > atMost) {
      return {
        isLegal: false,
        reason: `起動条件不適合: ${zone} のカード枚数 (${cardCount}) が上限 (${atMost}) を超えています`,
      };
    }

    if (atLeast !== undefined && cardCount < atLeast) {
      return {
        isLegal: false,
        reason: `起動条件不適合: ${zone} のカード枚数 (${cardCount}) が下限 (${atLeast}) 未満です`,
      };
    }

    if (equals !== undefined && cardCount !== equals) {
      return {
        isLegal: false,
        reason: `起動条件不適合: ${zone} のカード枚数 (${cardCount}) !== ${equals}`,
      };
    }

    if (notEquals !== undefined && cardCount === notEquals) {
      return {
        isLegal: false,
        reason: `起動条件不適合: ${zone} のカード枚数 (${cardCount}) === ${notEquals}`,
      };
    }

    return { isLegal: true };
  }
}
