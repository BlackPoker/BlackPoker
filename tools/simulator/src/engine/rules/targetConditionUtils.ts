import type { ComponentDefinition } from "../../domain/rules/RulePackage";
import { isCharacterComponent, getCharacterType } from "./characterUtils";
import { normalizeSuit } from "./cardUtils";
import { resolveTrumpComponent } from "./trumpUtils";
import type { PlacedUnit } from "./unitLookup";

export type TargetConditionEvaluationResult = {
  readonly isValid: boolean;
  readonly reason?: string;
  readonly detail?: string;
};

type TargetType = "unit" | "request" | "player";

/** 対象の定義（targets の中の1つ）が、ユニット・リクエスト・プレイヤーのどれを選ばせるか。決まらなければ undefined */
export function findTargetType(targetDef: any): TargetType | undefined {
  const cond = targetDef?.condition;
  const type = targetDef?.type || targetDef?.targetType || cond?.type;
  if (type === "unit" || type === "request" || type === "player") return type;
  const looksLikeUnit =
    cond?.component || cond?.componentType || cond?.characterType || targetDef?.id === "target" || targetDef?.id === "targetUnit";
  return !type && looksLikeUnit ? "unit" : undefined;
}

/** findTargetType と同じ。知らない種類は、確かめずに通してしまわないように、エラーで止めます (fail-closed)。 */
export function resolveTargetType(targetDef: any): TargetType {
  const type = findTargetType(targetDef);
  if (!type) throw new Error(`対象の種類が決まりません: ${JSON.stringify(targetDef)} (fail-closed)`);
  return type;
}

/**
 * ActionDefinition.targets[].condition に記述されたユニット対象条件を評価します。
 * unitZone は、ユニットの置き場（省くと場）。切札は、条件に componentType: trump と書いたときだけ対象になります。
 * actionId は、対象を取るアクション。ユニット自身の能力（preventTargeting）で、そのアクションの対象にできないことがあります。
 * キーユニットを選ぶときは、対象ではないので渡しません。
 */
export function evaluateUnitTargetCondition(
  unit: any,
  condition: Record<string, any> | undefined,
  context: {
    components?: readonly ComponentDefinition[];
    keyCard?: any;
    keyCards?: readonly any[];
    playerKey?: string;
    unitOwnerKey?: string;
    unitZone?: PlacedUnit["zone"];
    actionId?: string;
  } = {}
): TargetConditionEvaluationResult {
  if (!unit) {
    return { isValid: false, reason: "TARGET_MISSING", detail: "対象ユニットが存在しません。" };
  }

  // 0. 置き場：切札を選ぶ対象か、場のユニットを選ぶ対象か
  const isTrump = context.unitZone === "trump";
  if (isTrump !== (condition?.componentType === "trump")) {
    return {
      isValid: false,
      reason: "TARGET_CONDITION_UNMET",
      detail: isTrump ? "切札は、このアクションの対象にできません。" : "ターゲットが切札ではありません。",
    };
  }

  const abilities: readonly any[] = context.components?.find((c) => c.id === unit.componentId)?.abilities ?? [];
  if (context.actionId && abilities.some(({ preventTargeting: p }) => p && (p.actionId === undefined || p.actionId === context.actionId))) {
    return { isValid: false, reason: "TARGET_CONDITION_UNMET", detail: "このアクションの対象にできないユニットです。" };
  }

  if (!condition) {
    return { isValid: true };
  }

  if (condition.face && (unit.face ?? "up") !== condition.face) {
    return {
      isValid: false,
      reason: "TARGET_CONDITION_UNMET",
      detail: `ターゲットの表裏が不適合です。要求: ${condition.face}, 実際: ${unit.face}`,
    };
  }

  // 1. component: 特定のコンポーネントID一致 (例: character.soldier, character.bulwark)
  if (condition.component) {
    const componentId = isTrump ? resolveTrumpComponent(unit, context.components)?.id : unit.componentId;
    if (componentId !== condition.component) {
      return {
        isValid: false,
        reason: "TARGET_CONDITION_UNMET",
        detail: `ターゲットコンポーネントが条件を満たしていません。要求: ${condition.component}, 実際: ${componentId}`,
      };
    }
  }

  // 2. componentType: "character" 等の一致
  if (condition.componentType === "character") {
    if (!isCharacterComponent(unit, context.components)) {
      return {
        isValid: false,
        reason: "TARGET_CONDITION_UNMET",
        detail: "ターゲットがキャラクターではありません。",
      };
    }
  }

  // 3. characterType: "soldier", "bulwark" 等の一致
  if (condition.characterType) {
    const charType = getCharacterType(unit, context.components);
    if (charType !== condition.characterType) {
      return {
        isValid: false,
        reason: "TARGET_CONDITION_UNMET",
        detail: `ターゲットのキャラクタータイプが不適合です。要求: ${condition.characterType}, 実際: ${charType}`,
      };
    }
  }

  // 4. state: YAMLで明示的に状態条件（例: charge / drive）が指定されている場合のみ検証
  if (condition.state) {
    const expectedStates = Array.isArray(condition.state) ? condition.state : [condition.state];
    if (!expectedStates.includes(unit.state)) {
      return {
        isValid: false,
        reason: "TARGET_CONDITION_UNMET",
        detail: `ターゲットユニットの状態が不適合です。期待: ${expectedStates.join(", ")}, 実際: ${unit.state}`,
      };
    }
  }

  // 5. relation: "self" (自軍) / "opponent" (敵軍)
  const targetRelation = condition.relation || condition.owner;
  if (targetRelation && context.playerKey && context.unitOwnerKey) {
    if (targetRelation === "self" && context.unitOwnerKey !== context.playerKey) {
      return {
        isValid: false,
        reason: "TARGET_CONDITION_UNMET",
        detail: "ターゲットユニットは自分のフィールドに存在する必要があります。",
      };
    }
    if (targetRelation === "opponent" && context.unitOwnerKey === context.playerKey) {
      return {
        isValid: false,
        reason: "TARGET_CONDITION_UNMET",
        detail: "ターゲットユニットは対戦相手のフィールドに存在する必要があります。",
      };
    }
  }

  // 6. matchSuitWithKey: キーカードとのスート一致 (例: 装備)
  if (condition.matchSuitWithKey) {
    const keyCard = context.keyCard || (context.keyCards && context.keyCards[0]);
    const targetCard = unit.cards?.[0];
    const targetSuit = unit.suit || targetCard?.suit;
    if (keyCard && targetSuit) {
      if (normalizeSuit(keyCard.suit) !== normalizeSuit(targetSuit)) {
        return {
          isValid: false,
          reason: "TARGET_CONDITION_UNMET",
          detail: `キーカードとターゲットのスートが一致しません。キー: ${keyCard.suit}, ターゲット: ${targetSuit}`,
        };
      }
    }
  }

  return { isValid: true };
}

/**
 * ActionDefinition.targets[].condition に記述されたリクエスト対象条件を評価します。
 */
export function evaluateRequestTargetCondition(
  targetRequest: any,
  condition: Record<string, any> | undefined,
  context: {
    currentRequestId?: string;
    actions?: readonly any[];
  } = {}
): TargetConditionEvaluationResult {
  if (!targetRequest) {
    return { isValid: false, reason: "TARGET_MISSING", detail: "ターゲットとなるリクエストが指定されていません。" };
  }

  // 自分自身のリクエストは対象不可
  if (context.currentRequestId && targetRequest.id === context.currentRequestId) {
    return { isValid: false, reason: "TARGET_INVALID", detail: "自分自身のリクエストを対象にすることはできません。" };
  }

  // counterableOnly 指定時: 対象リクエストが uncounterable (カウンター不可) の場合は対象外
  if (condition?.counterableOnly === true) {
    const targetActionDef =
      targetRequest.action ||
      (context.actions && context.actions.find((a: any) => a.id === targetRequest.actionId));
    const isUncounterable =
      targetRequest.uncounterable === true ||
      targetRequest.properties?.uncounterable === true ||
      targetActionDef?.uncounterable === true ||
      targetActionDef?.properties?.uncounterable === true;
    if (isUncounterable) {
      return {
        isValid: false,
        reason: "TARGET_UNCOUNTERABLE",
        detail: `ターゲットリクエスト ${targetRequest.id} (${targetRequest.actionId}) はカウンターの対象にできません。`,
      };
    }
  }

  if (!condition) {
    return { isValid: true };
  }

  // 1. status: ステータス完全一致
  if (condition.status !== undefined && targetRequest.status !== condition.status) {
    return {
      isValid: false,
      reason: "TARGET_CONDITION_UNMET",
      detail: `ターゲットリクエストのステータスが不適合です。期待: ${condition.status}, 実際: ${targetRequest.status}`,
    };
  }

  // 2. keyCards: キーカード枚数条件 (例: count: [1, 2]、min: 1)
  if (condition.keyCards) {
    const reqKeyCards = Array.isArray(targetRequest.keyCards)
      ? targetRequest.keyCards
      : ((targetRequest as any).keyCard ? [(targetRequest as any).keyCard] : []);
    const { count, min } = condition.keyCards;
    const expectedCounts = Array.isArray(count) ? count : [count];
    if ((count !== undefined && !expectedCounts.includes(reqKeyCards.length)) || (min !== undefined && reqKeyCards.length < min)) {
      const expected = [...(count !== undefined ? [expectedCounts.join(", ")] : []), ...(min !== undefined ? [`${min}以上`] : [])].join("、");
      return {
        isValid: false,
        reason: "TARGET_CONDITION_UNMET",
        detail: `ターゲットリクエストのキーカード枚数が不適合です。期待: ${expected}, 実際: ${reqKeyCards.length}`,
      };
    }
  }

  // 3. hasTarget: 対象リクエストが変更可能なターゲットを持っているか
  if (condition.hasTarget) {
    if (!targetRequest.targets || targetRequest.targets.length === 0) {
      return {
        isValid: false,
        reason: "TARGET_CONDITION_UNMET",
        detail: `ターゲットリクエスト ${targetRequest.id} は変更可能なターゲットを持っていません。`,
      };
    }
  }

  // 4. actionId: 対象リクエストのアクションID完全一致
  if (condition.actionId !== undefined && targetRequest.actionId !== condition.actionId) {
    return {
      isValid: false,
      reason: "TARGET_CONDITION_UNMET",
      detail: `ターゲットリクエストのアクションIDが不適合です。期待: ${condition.actionId}, 実際: ${targetRequest.actionId}`,
    };
  }

  return { isValid: true };
}

/**
 * ActionDefinition.targets[].condition に記述されたプレイヤー対象条件を評価します。
 */
export function evaluatePlayerTargetCondition(
  targetPlayerKey: string | undefined,
  condition: Record<string, any> | undefined,
  context: {
    requesterPlayerKey?: string;
  } = {}
): TargetConditionEvaluationResult {
  if (!targetPlayerKey) {
    return { isValid: false, reason: "TARGET_MISSING", detail: "ターゲットとなるプレイヤーが指定されていません。" };
  }

  if (!condition) {
    return { isValid: true };
  }

  // 1. relation: "opponent" / "self"
  if (condition.relation === "opponent" && context.requesterPlayerKey) {
    if (context.requesterPlayerKey === targetPlayerKey) {
      return {
        isValid: false,
        reason: "TARGET_CONDITION_UNMET",
        detail: "ターゲットプレイヤーは対戦相手である必要があります。",
      };
    }
  }
  if (condition.relation === "self" && context.requesterPlayerKey) {
    if (context.requesterPlayerKey !== targetPlayerKey) {
      return {
        isValid: false,
        reason: "TARGET_CONDITION_UNMET",
        detail: "ターゲットプレイヤーは自分自身である必要があります。",
      };
    }
  }

  return { isValid: true };
}
