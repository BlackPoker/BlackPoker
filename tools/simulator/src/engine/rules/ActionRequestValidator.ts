import { CommandContext } from "./CommandRegistry";
import { ExpressionEvaluator } from "./ExpressionEvaluator";
import { CostResolver } from "./CostResolver";
import { matchesSuit, rankToValue, matchesRank, normalizeSuit } from "./cardUtils";
import { getCharacterType } from "./characterUtils";
import {
  evaluateUnitTargetCondition,
  evaluateRequestTargetCondition,
  evaluatePlayerTargetCondition,
  resolveTargetType,
} from "./targetConditionUtils";
import { findPlacedUnit } from "./unitLookup";
import { ActionActivationConditionEvaluator } from "./ActionActivationConditionEvaluator";
import { ActionCostEvaluator, InvalidActionCostError } from "./ActionCostEvaluator";
import { resolveKeyCardSourceZone, validateKeyCardsInSource, resolveCanonicalKeyCardsInSource } from "./keyCardUtils";
import { isActiveStageRequest } from "./ActionTargetService";
import { listKeyUnits } from "./keyUnitUtils";
import { matchesKeyGroupConstraints } from "./keyCardGroupUtils";
import { listRequiredFirst } from "./requiredActions";

/**
 * バリデーションエラーを表すカスタム例外クラス
 */
export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
    // TypeScriptでの例外クラス継承のためのボイラープレート
    Object.setPrototypeOf(this, ValidationError.prototype);
  }
}

/**
 * 複数キーカード条件の重複のないマッチング (二部マッチングを全順列でシンプルに解決)
 */
function matchConditions(cards: any[], conditions: any[]): boolean {
  if (cards.length !== conditions.length) return false;
  
  const indices = Array.from({ length: cards.length }, (_, i) => i);
  const permutations = getPermutations(indices);
  
  for (const perm of permutations) {
    let allMatch = true;
    for (let i = 0; i < conditions.length; i++) {
      const card = cards[perm[i]];
      const cond = conditions[i].card;
      if (!cond) {
        allMatch = false;
        break;
      }
      
      if (!matchesSuit(card.suit, cond.suit) || !matchesRank(card.rank, card.value || 0, cond.rank)) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) return true;
  }
  
  return false;
}

/**
 * 配列の全順列を生成
 */
function getPermutations(arr: number[]): number[][] {
  if (arr.length <= 1) return [arr];
  const result: number[][] = [];
  for (let i = 0; i < arr.length; i++) {
    const rest = [...arr.slice(0, i), ...arr.slice(i + 1)];
    const subPerms = getPermutations(rest);
    for (const p of subPerms) {
      result.push([arr[i], ...p]);
    }
  }
  return result;
}

/** カードが、アクションの key の条件に合うかを確かめる。合わなければ、その理由を返す。枚数と、カードがどこにあるかは見ない */
export function findKeyConditionProblem(keyDef: any, cards: readonly any[]): string | undefined {
  if (keyDef.conditions && Array.isArray(keyDef.conditions)) {
    if (!matchConditions([...cards], keyDef.conditions)) return "キーカードが要求される複数条件を満たしていません。";
  } else if (keyDef.condition?.card) {
    const cond = keyDef.condition.card;
    if (!cards.every((card) => matchesSuit(card.suit, cond.suit) && matchesRank(card.rank, card.value || 0, cond.rank))) {
      return "キーカードが要求される条件を満たしていません。";
    }
  }

  // キーカードグループ制約 (sameSuit, sameRank 等)
  const groupCheck = matchesKeyGroupConstraints(cards, keyDef);
  return groupCheck.isValid ? undefined : groupCheck.reason || "キーカードの組み合わせ条件を満たしていません。";
}

/**
 * リクエスト時のキーカード条件・対象条件を検証するバリデータークラス。
 */
export class ActionRequestValidator {
  private expressionEvaluator = new ExpressionEvaluator();
  private costEvaluator = new ActionCostEvaluator();

  /** 今、対象もキーカードもなしで、直接リクエストできるか */
  private canRequest(actionId: string, { state, playerKey, actions, components }: CommandContext): boolean {
    try {
      this.validateActionRequest(actions?.find((a) => a.id === actionId), { state, playerKey, actions, components });
      return true;
    } catch (e) {
      if (!(e instanceof ValidationError)) throw e;
      return false;
    }
  }

  /**
   * アクションリクエストを事前検証します。不正な場合は ValidationError をスローします。
   */
  validateActionRequest(action: any, context: CommandContext): void {
    if (!action) {
      throw new ValidationError("アクションが指定されていません。");
    }

    // 0.1. アクション使用タイミング (timing) の検証（直接リクエスト時のみ）
    const isTriggered = context.triggered || action.type === "triggered" || action.request?.trigger === "triggered";
    if (!isTriggered && action.request && action.request.timing) {
      const state = context.state;
      if (state && state.turnPlayer !== undefined && state.chancePlayer !== undefined) {
        const timing = action.request.timing;
        const requester = context.playerKey;
        const stageRequests = state.stage?.requests || [];
        const isStageEmpty = stageRequests.length === 0;

        if (timing === "main") {
          if (requester !== state.turnPlayer || requester !== state.chancePlayer || !isStageEmpty) {
            throw new ValidationError(
              `メインタイミングのアクションは手番かつチャンス所持かつステージが空である必要があります。現在: turnPlayer=${state.turnPlayer}, chancePlayer=${state.chancePlayer}, requester=${requester}, stageEmpty=${isStageEmpty}`
            );
          }
        } else if (timing === "quick") {
          if (requester !== state.chancePlayer) {
            throw new ValidationError(
              `クイックタイミングのアクションはチャンスを所持している必要があります。現在: chancePlayer=${state.chancePlayer}, requester=${requester}`
            );
          }
        }
      }
    }

    // 0.1 使用回数制限 (usageLimit) の検証
    if (action.request?.usageLimit) {
      const { scope = "turn", max = 1 } = action.request.usageLimit;
      const state = context.state;
      if (scope === "turn" && state) {
        const usedCount = state.turnUsage?.[context.playerKey]?.[action.id] || 0;
        if (usedCount >= max) {
          throw new ValidationError(
            `アクション '${action.id}' はこのターンすでに上限回数 (${max}回) 使用されています。`
          );
        }
      }
    }

    // 0.1.0 起動条件 (activationCondition) の検証
    if (action.activationCondition) {
      const condResult = ActionActivationConditionEvaluator.evaluate(
        action.activationCondition,
        context
      );
      if (!condResult.isLegal) {
        throw new ValidationError(condResult.reason || "起動条件を満たしていません。");
      }
    }

    // 0.1.05 先にリクエストしなければならないアクション（巨人がいるときの、エンドの前のアタック）。それをリクエストできないときは、待たない
    if (!isTriggered) {
      const required = listRequiredFirst(context, action.id).find(({ actionId }) => this.canRequest(actionId, context));
      if (required) {
        throw new ValidationError(`'${action.id}' より先に、'${required.actionId}' をリクエストしなければなりません（ユニット: ${required.unitIds.join(", ")}）。`);
      }
    }

    // 0.1.1 ブロックアクション (action.block) の検証
    if (action.id === "action.block") {
      const state = context.state;
      const requester = context.playerKey;
      // ブロッカー指定時（targetComponent 指定時）または直接リクエスト時はアタッカー存在を厳格検証
      if (context.targetComponent || !context.triggered) {
        let hasValidOpponentAttacker = false;
        if (state && state.players) {
          for (const [pKey, p] of Object.entries<any>(state.players)) {
            if (pKey === requester) continue; // 自分のユニットは除外
            if (p.field?.some((u: any) => u.battle?.role === "attacker" && (u.battle?.targetPlayerKey === requester || !u.battle?.targetPlayerKey))) {
              hasValidOpponentAttacker = true;
              break;
            }
          }
        }
        if (!hasValidOpponentAttacker) {
          throw new ValidationError(
            `自分を攻撃している相手のアタッカーが存在しないため、ブロックできません。`
          );
        }
      }
    }



    // 0.2. リクエスト速度 (speed) の検証
    if (action.request && action.request.speed) {
      if (action.id === "action.twist" && action.request.speed !== "normal") {
        throw new ValidationError("ツイストのリクエスト速度は通常である必要があります。");
      }
    }

    // 0.5. コスト (cost) の事前検証 (Effective Cost SSOT を利用)
    let effectiveCost: string;
    try {
      effectiveCost = this.costEvaluator.resolveEffectiveCost(
        action,
        context.state,
        context.playerKey,
        context.components
      );
    } catch (err: any) {
      if (err instanceof InvalidActionCostError) {
        throw new ValidationError(
          `アクション [${action.id || "unknown"}] のコスト定義 [${action.cost}] が不正です: ${err?.message || err}`
        );
      }
      throw err;
    }
    if (effectiveCost) {
      const costResolver = new CostResolver();
      if (!costResolver.canPay(effectiveCost, context)) {
        throw new ValidationError(`コスト [${effectiveCost}] を支払うことができません。`);
      }
    }

    // 1. キーカード (key) のバリデーション
    let canonicalKeyCards: any[] = [];
    if (action.key) {
      const keyDef = action.key;
      const expectedCount = keyDef.count !== undefined ? keyDef.count : 1;
      
      // keyCards または keyCard から実際の投入カードをリスト化
      const actualCards = context.keyCards && context.keyCards.length > 0
        ? context.keyCards
        : context.keyCard ? [context.keyCard] : [];

      // 枚数の検証
      if (actualCards.length !== expectedCount) {
        throw new ValidationError(
          `キーカードの枚数が一致しません。要求: ${expectedCount}枚, 実際: ${actualCards.length}枚`
        );
      }

      // 元ゾーン (source zone) の検証 & 物理カード Identity の Canonical 解決
      const sourceZone = resolveKeyCardSourceZone(action);
      const player = context.state?.players?.[context.playerKey];
      if (!player) {
        throw new ValidationError(`プレイヤー '${context.playerKey}' が存在しません。`);
      }
      canonicalKeyCards = resolveCanonicalKeyCardsInSource(player, sourceZone, actualCards);

      // 条件の検証 (Caller 提供プロパティではなく State 上の canonicalKeyCards を使用)
      const problem = findKeyConditionProblem(keyDef, canonicalKeyCards);
      if (problem) throw new ValidationError(problem);
    }

    // 1.5. キーユニット (keyUnit) のバリデーション
    if (action.keyUnit) {
      const candidates = listKeyUnits(action, context.state, context.playerKey, context.components);
      if (!candidates.some((unit) => unit.unitId === context.keyUnit?.unitId)) {
        throw new ValidationError("キーユニットが要求される条件を満たしていません。");
      }
    }

    // 2. 対象 (targets) のバリデーション
    // context.triggered === true の場合、リクエスト時点では未確定の targets 検証をバイパスする。
    // （効果解決時に必要な盤面整合性は各 command handler で検証する）
    if (!context.triggered && action.targets && Array.isArray(action.targets)) {
      for (const targetDef of action.targets) {
        const cond = targetDef.condition;
        const targetType = resolveTargetType(targetDef);

        if (targetType === "player") {
          if (!cond) continue;
          // プレイヤーターゲットの検証
          if (!context.targetPlayerKey) {
            throw new ValidationError("ターゲットとなるプレイヤーが指定されていません。");
          }
          const res = evaluatePlayerTargetCondition(context.targetPlayerKey, cond, {
            requesterPlayerKey: context.playerKey,
          });
          if (!res.isValid) {
            throw new ValidationError(res.detail || "ターゲットプレイヤーの条件が不適合です。");
          }
        } else if (targetType === "request") {
          // リクエストターゲットの検証
          const targetReq = context.targetRequest;
          if (!targetReq) {
            throw new ValidationError("ターゲットとなるリクエストが指定されていません。");
          }
          const res = evaluateRequestTargetCondition(targetReq, cond, {
            currentRequestId: context.currentRequest?.id,
            actions: context.actions,
          });
          if (!res.isValid) {
            throw new ValidationError(res.detail || "ターゲットリクエストの条件が不適合です。");
          }
          if (context.currentRequest && targetReq.id === context.currentRequest.id) {
            throw new ValidationError("自分自身のリクエストを対象にすることはできません。");
          }
          const stageReqs = context.state.stage?.requests || [];
          const matchedStageReq = stageReqs.find((r: any) => r.id === targetReq.id);
          if (!matchedStageReq) {
            throw new ValidationError(
              `ターゲットリクエスト ${targetReq.id} はステージ上に存在しません。`
            );
          }
          if (!isActiveStageRequest(matchedStageReq)) {
            throw new ValidationError(
              `ターゲットリクエスト ${targetReq.id} はアクティブではありません (status: ${matchedStageReq.status})。`
            );
          }
        } else if (targetType === "unit") {
          // ツイストを含むユニットターゲットの検証
          if (cond) {
            if (!context.targetComponent) {
              throw new ValidationError("ターゲットとなるコンポーネントが指定されていません。");
            }

            // アタックアクション固有の検証 (アタッカーの所有とチャージ状態)
            if (action.id === "action.attack") {
              const player = context.state.players[context.playerKey];
              const exists = player?.field?.some((u: any) => u.unitId === context.targetComponent.unitId);
              if (!exists) {
                throw new ValidationError("アタッカーは自分のフィールドに存在するユニットである必要があります。");
              }

              if (context.targetComponent.state !== "charge") {
                throw new ValidationError(`ドライブ状態のキャラクターはアタッカーに指定できません。現在: ${context.targetComponent.state}`);
              }
            }

            // ブロックアクション固有の検証 (ブロッカーの条件)
            if (action.id === "action.block") {
              const player = context.state.players[context.playerKey];
              const exists = player?.field?.some((u: any) => u.unitId === context.targetComponent.unitId);
              if (!exists) {
                throw new ValidationError("ブロッカーは自分のフィールドに存在するユニットである必要があります。");
              }

              if (context.targetComponent.state !== "charge") {
                throw new ValidationError(`ドライブ状態のキャラクターはブロッカーに指定できません。現在: ${context.targetComponent.state}`);
              }

              // 防御ラベルを持っていることの検証
              const compId = context.targetComponent.componentId || "";
              const compDef = context.components?.find((c: any) => c.id === compId);
              const labels = (compDef as any)?.labels || context.targetComponent.labels || [];
              const hasDefenseLabel = labels.includes("防御") || labels.includes("defense");
              if (!hasDefenseLabel) {
                throw new ValidationError("防御ラベルを持たないキャラクターはブロッカーに指定できません。");
              }
            }

            const placed = findPlacedUnit(context.state, context.targetComponent.unitId);

            const keyCardForTarget =
              canonicalKeyCards.length > 0
                ? canonicalKeyCards[0]
                : context.keyCard || (context.keyCards && context.keyCards[0]);

            const res = evaluateUnitTargetCondition(context.targetComponent, cond, {
              components: context.components,
              keyCard: keyCardForTarget,
              playerKey: context.playerKey,
              unitOwnerKey: placed?.ownerKey,
              unitZone: placed?.zone,
              actionId: action.id,
            });
            if (!res.isValid) {
              throw new ValidationError(res.detail || "ターゲットユニットの条件が不適合です。");
            }
          }
        }
      }
    }
  }
}
