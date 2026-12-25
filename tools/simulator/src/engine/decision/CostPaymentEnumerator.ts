import { CostPayment } from "../../domain/decision/DecisionCatalog";
import { parseCost, CostSymbol } from "../rules/CostParser";
import { formatSuitSymbol } from "../rules/cardUtils";
import { ComponentDefinition } from "../../domain/rules/RulePackage";
import { getUnitDisplayName, isCharacterComponent, isBulwarkType } from "../rules/characterUtils";
import { nameKeyUnit } from "../rules/keyUnitUtils";

/**
 * コスト支払い候補の全列挙を行うクラス。
 */
export class CostPaymentEnumerator {
  /**
   * コスト文字列とコンテキストから、可能なすべての具体的な支払い方法を列挙します。
   * 並びは、手札と場の並びの順です（ID では並べません。#718）。
   * keyUnit は、コスト C でドライブするキーユニットです。
   */
  static enumeratePayments(
    costStr: string | undefined,
    player: any,
    excludedCardIds: ReadonlySet<string> = new Set(),
    components: readonly ComponentDefinition[] = [],
    keyUnit?: any
  ): CostPayment[] {
    if (!costStr || costStr.trim() === "") {
      return [
        {
          discardedCardIds: [],
          drivenBulwarkUnitIds: [],
          sacrificedUnitIds: [],
          lifeCount: 0,
          summary: "コストなし",
        },
      ];
    }

    let symbols: CostSymbol[];
    try {
      symbols = parseCost(costStr);
    } catch {
      return [];
    }

    let requiredD = 0;
    let requiredL = 0;
    let requiredB = 0;
    let requiredS = 0;
    let requiredC = 0;

    for (const sym of symbols) {
      if (sym === "D") requiredD++;
      else if (sym === "L") requiredL++;
      else if (sym === "B") requiredB++;
      else if (sym === "S") requiredS++;
      else if (sym === "C") requiredC++;
    }
    if (requiredC > (keyUnit?.state === "charge" ? 1 : 0)) {
      return []; // チャージ状態のキーユニットがない
    }

    // 1. D (Discard) 候補の列挙
    const availableHand = player?.hand
      ? player.hand.filter((c: any) => !excludedCardIds.has(c.id))
      : [];
    if (availableHand.length < requiredD) {
      return []; // 手札不足
    }
    const discardCombinations: string[][] = this.getCombinations<string>(
      availableHand.map((c: any) => c.id as string),
      requiredD
    );

    // 2. B (Bulwark) 候補の列挙
    const availableBulwarks = player?.field
      ? player.field.filter(
          (u: any) =>
            isBulwarkType(u, components) &&
            u.state === "charge"
        )
      : [];
    if (availableBulwarks.length < requiredB) {
      return []; // チャージ防壁不足
    }
    const bulwarkCombinations: string[][] = this.getCombinations<string>(
      availableBulwarks.map((u: any) => u.unitId as string),
      requiredB
    );

    // 3. S (Sacrifice) 候補の列挙
    const availableCharacters = player?.field
      ? player.field.filter((u: any) => isCharacterComponent(u, components))
      : [];
    if (availableCharacters.length < requiredS) {
      return []; // キャラクター不足
    }
    const sacrificeCombinations: string[][] = this.getCombinations<string>(
      availableCharacters.map((u: any) => u.unitId as string),
      requiredS
    );

    // 4. L (Life) 候補
    const actualLife = player?.life
      ? (Array.isArray(player.life) ? player.life.length : Number(player.life))
      : 0;
    if (actualLife < requiredL) {
      return []; // ライフ不足
    }

    // カードマップ作成
    const handCardMap = new Map<string, any>();
    if (player?.hand && Array.isArray(player.hand)) {
      for (const c of player.hand) {
        handCardMap.set(c.id, c);
      }
    }

    // 5. 直積の生成
    const results: CostPayment[] = [];
    for (const discarded of discardCombinations) {
      for (const driven of bulwarkCombinations) {
        for (const sacrificed of sacrificeCombinations) {
          const parts: string[] = [];
          if (discarded.length > 0) {
            const cardLabels = discarded.map((id) => {
              const card = handCardMap.get(id);
              return card ? `${formatSuitSymbol(card.suit)}${card.rank}` : id;
            });
            parts.push(`$D (${cardLabels.join(", ")} 破棄)`);
          }
          if (driven.length > 0) {
            const bulwarkLabels = driven.map((id) => {
              // 払った後はステージの欄で相手にも見えるので、ID ではなく、盤面と同じ番号（防壁② など）で書く
              const u = availableBulwarks.find((b: any) => b.unitId === id);
              return getUnitDisplayName(u, player.field);
            });
            parts.push(`$B (${bulwarkLabels.join(", ")} ドライブ)`);
          }
          if (sacrificed.length > 0) {
            const charLabels = sacrificed.map((id) => {
              const u = availableCharacters.find((c: any) => c.unitId === id);
              return u?.name || getUnitDisplayName(u, player.field);
            });
            parts.push(`$S (${charLabels.join(", ")} 墓地)`);
          }
          if (requiredC > 0) parts.push(`$C (${nameKeyUnit(keyUnit, player.field)} ドライブ)`);
          if (requiredL > 0) {
            parts.push(`$L (${requiredL}点 ライフ消費)`);
          }

          results.push({
            discardedCardIds: Object.freeze<string[]>([...discarded]),
            drivenBulwarkUnitIds: Object.freeze<string[]>([...driven]),
            sacrificedUnitIds: Object.freeze<string[]>([...sacrificed]),
            lifeCount: requiredL,
            ...(requiredC > 0 && { drivenKeyUnitId: keyUnit.unitId }),
            summary: parts.length > 0 ? parts.join(", ") : "コストなし",
          });
        }
      }
    }

    return results;
  }

  /**
   * 配列から k 個選ぶすべての組み合わせ（順序考慮なし、もとの配列の並びの順）を生成
   */
  private static getCombinations<T>(array: readonly T[], k: number): T[][] {
    if (k === 0) return [[]];
    if (array.length < k) return [];

    const result: T[][] = [];
    const helper = (start: number, current: T[]) => {
      if (current.length === k) {
        result.push([...current]);
        return;
      }
      for (let i = start; i < array.length; i++) {
        current.push(array[i]);
        helper(i + 1, current);
        current.pop();
      }
    };
    helper(0, []);
    return result;
  }
}
