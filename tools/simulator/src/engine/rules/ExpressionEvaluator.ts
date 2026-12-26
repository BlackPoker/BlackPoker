import { CommandContext } from "./CommandRegistry";
import { AbilityEvaluator } from "./AbilityEvaluator";
import { isSamePrintedCard, normalizeSuit, rankToValue } from "./cardUtils";
import { findUnitOwnerPlayerKey, resolveEffectPlayerKey } from "./playerUtils";
import { findRequestKeyUnit } from "./keyUnitUtils";

/**
 * 指定されたスートに合致するキーカードのランク数値を解決します。
 */
export function resolveKeyCardRankValueBySuit(context: CommandContext, suit: string): number {
  if (!context.keyCards || !Array.isArray(context.keyCards)) return 0;
  const targetSuit = normalizeSuit(suit);
  const card = context.keyCards.find((c: any) => normalizeSuit(c.suit) === targetSuit);
  if (!card) return 0;
  return card.value !== undefined ? card.value : rankToValue(card.rank);
}

/** キーカードの数字の合計 */
const sumRankValues = (cards: readonly any[]): number => cards.reduce((sum, c) => sum + (c.value !== undefined ? c.value : rankToValue(c.rank)), 0);

/**
 * 条件式判定やバインディング値の評価・解決を担当します。
 */
export class ExpressionEvaluator {
  /**
   * 条件判定を評価します。
   */
  evaluateCondition(
    conditionStr: string,
    context: CommandContext,
    abilityEvaluator?: AbilityEvaluator
  ): boolean {
    if (!conditionStr || typeof conditionStr !== "string") return false;

    // || で分割
    const orParts = conditionStr.split("||").map((s) => s.trim());
    if (orParts.length > 1) {
      return orParts.some((part) => this.evaluateCondition(part, context, abilityEvaluator));
    }

    // && で分割
    const andParts = conditionStr.split("&&").map((s) => s.trim());
    if (andParts.length > 1) {
      return andParts.every((part) => this.evaluateCondition(part, context, abilityEvaluator));
    }

    // 比較演算子の検出 (>=, <=, ==, !=, >, <)
    const opMatch = conditionStr.match(/(>=|<=|==|!=|>|<)/);
    if (!opMatch) {
      const val = this.resolveNumericValue(conditionStr.trim(), context, abilityEvaluator);
      return Boolean(val);
    }

    const op = opMatch[1];
    const leftStr = conditionStr.substring(0, opMatch.index!).trim();
    const rightStr = conditionStr.substring(opMatch.index! + op.length).trim();

    const leftVal = this.evaluateArithmetic(leftStr, context, abilityEvaluator);
    const rightVal = this.evaluateArithmetic(rightStr, context, abilityEvaluator);

    switch (op) {
      case "==": return leftVal === rightVal;
      case "!=": return leftVal !== rightVal;
      case ">=": return leftVal >= rightVal;
      case "<=": return leftVal <= rightVal;
      case ">": return leftVal > rightVal;
      case "<": return leftVal < rightVal;
      default: return false;
    }
  }

  private evaluateArithmetic(
    expr: string,
    context: CommandContext,
    abilityEvaluator?: AbilityEvaluator
  ): number {
    expr = expr.trim();
    const tokens = expr.split(/\s*([+\-%])\s*/).filter(Boolean);
    if (tokens.length <= 1) {
      return this.resolveNumericValue(tokens[0] || expr, context, abilityEvaluator);
    }

    let result = this.resolveNumericValue(tokens[0], context, abilityEvaluator);
    for (let i = 1; i < tokens.length; i += 2) {
      const op = tokens[i];
      const nextVal = this.resolveNumericValue(tokens[i + 1], context, abilityEvaluator);
      if (op === "+") {
        result += nextVal;
      } else if (op === "-") {
        result -= nextVal;
      } else if (op === "%") {
        if (!Number.isFinite(nextVal) || nextVal <= 0) {
          throw new Error(`Invalid modulo divisor: ${nextVal}`);
        }
        result = result % nextVal;
      }
    }
    return result;
  }

  private resolveNumericValue(
    token: string,
    context: CommandContext,
    abilityEvaluator?: AbilityEvaluator
  ): number {
    token = token.trim();
    const num = Number(token);
    if (!isNaN(num)) return num;

    if (token === "target.size" && context.targetComponent) {
      return abilityEvaluator
        ? abilityEvaluator.calculateUnitSize(context.targetComponent, context.state, context.components)
        : 0;
    }

    if (token === "keyUnit.size") {
      const unit = findRequestKeyUnit(context);
      if (!unit) throw new Error("式の中の 'keyUnit.size' を数にできません。キーユニットが場にいません (fail-closed)");
      return abilityEvaluator ? abilityEvaluator.calculateUnitSize(unit, context.state, context.components) : 0;
    }

    if (token === "key.rankValue") {
      const card = context.keyCard || context.keyCards?.[0];
      if (!card) return 0;
      return card.value !== undefined ? card.value : rankToValue(card.rank);
    }

    if (token === "keyCards.totalRankValue" || token === "keyCards.sumRankValue") {
      return sumRankValues(context.keyCards || (context.keyCard ? [context.keyCard] : []));
    }

    if (token === "keyCards.spade.rankValue") {
      return resolveKeyCardRankValueBySuit(context, "spade");
    }

    if (token === "keyCards.diamond.rankValue") {
      return resolveKeyCardRankValueBySuit(context, "diamond");
    }

    if (token === "keyCards.sameAsTarget.count") {
      const targetCards: any[] = context.targetComponent?.cards ?? [];
      const keyCards = context.keyCards ?? (context.keyCard ? [context.keyCard] : []);
      return keyCards.filter((key) => targetCards.some((card) => isSamePrintedCard(card, key))).length;
    }

    if (token === "targetRequest.keyCards.totalRankValue") {
      return sumRankValues(context.targetRequest?.keyCards ?? []);
    }

    if (token === "targetRequest.keyCards.count") {
      return Array.isArray(context.targetRequest?.keyCards) ? context.targetRequest.keyCards.length : 0;
    }

    if (
      token === "targetRequest.keyCards.first.rankValue" ||
      token === "targetRequest.keyCard.rankValue"
    ) {
      const card = context.targetRequest?.keyCards?.[0];
      if (!card) return 0;
      return card.value !== undefined ? card.value : rankToValue(card.rank);
    }

    if (token === "self.hand.count" || token === "opponent.hand.count" || token === "targetPlayer.hand.count") {
      return context.state.players[resolveEffectPlayerKey(token.split(".")[0], context)].hand.length;
    }

    if (token === "movedUnits.count" || token === "movedUnits.totalSize") {
      const moved = context.results?.movedUnits;
      if (!moved) throw new Error(`式の中の '${token}' を数にできません。moveSelectedUnitsToGraveyard が、前にありません (fail-closed)`);
      return token === "movedUnits.count" ? moved.count : moved.totalSize;
    }

    // 書き間違えた言葉を 0 と読むと、条件が黙って違う結果になる
    throw new Error(`式の中の '${token}' を数にできません (fail-closed)`);
  }

  /**
   * バインディングされた値（文字列等）を解決します。
   */
  resolveBindingValue(value: any, context: CommandContext): any {
    if (typeof value === "string") {
      if (value === "key.rankValue" && context.keyCard) {
        return context.keyCard.value !== undefined ? context.keyCard.value : rankToValue(context.keyCard.rank);
      }
      if (value === "keyCards.totalRankValue" || value === "keyCards.sumRankValue") {
        return sumRankValues(context.keyCards || (context.keyCard ? [context.keyCard] : []));
      }
      if (value === "targetRequest.keyCards.totalRankValue" && context.targetRequest) {
        return sumRankValues(context.targetRequest.keyCards ?? []);
      }
      if (value === "-key.rankValue" && context.keyCard) {
        const val = context.keyCard.value !== undefined ? context.keyCard.value : rankToValue(context.keyCard.rank);
        return -val;
      }
      if (value === "keyCards.spade.rankValue") {
        return resolveKeyCardRankValueBySuit(context, "spade");
      }
      if (value === "keyCards.diamond.rankValue") {
        return resolveKeyCardRankValueBySuit(context, "diamond");
      }
      if (value === "targetOwner") {
        if (context.targetPlayerKey) {
          return context.targetPlayerKey;
        }
        if (context.targetComponent && context.state) {
          try {
            return findUnitOwnerPlayerKey(context.state, context.targetComponent.unitId);
          } catch {
            return undefined;
          }
        }
        return undefined;
      }
      if (value === "target" && context.targetComponent) {
        return context.targetComponent.unitId;
      }
      if (value === "keyUnit") {
        return context.currentRequest?.keyUnitId;
      }
      if (value === "targetRequest" && context.targetRequest) {
        return context.targetRequest.id;
      }
      if (value.startsWith("selection.")) {
        const selectionId = value.substring("selection.".length);
        return context.selections?.[selectionId];
      }
      if (value.startsWith("sourceEvent.")) {
        const path = value.substring("sourceEvent.".length).split(".");
        let current: any = context.sourceEvent;
        for (const segment of path) {
          if (current === undefined || current === null) return undefined;
          current = current[segment];
        }
        return current;
      }
    }
    return value;
  }

  /**
   * ユニットがターゲット条件を満たしているかを評価します。
   */
  evaluateTargetCondition(target: any, condition: Record<string, any>): boolean {
    if (!target) return false;
    if (condition.component) {
      return target.componentId === condition.component;
    }
    return true;
  }
}

