import { CommandContext } from "./CommandRegistry";
import { CostSymbol, parseCost } from "./CostParser";
import { CostPayment } from "../../domain/decision/DecisionCatalog";
import { GraveTopCoordinator } from "./GraveTopCoordinator";
import { isCharacterComponent, isBulwarkType } from "./characterUtils";
import { moveUnitsToGraveyard } from "./unitMovementUtils";
import { createUnitId } from "./unitIds";
import { announceHandDiscard } from "./handDiscard";

/** コスト C を払うキーユニット。自分の場にいて、チャージ状態のものだけ */
function findPayableKeyUnit(context: CommandContext): any {
  const unitId = context.keyUnit?.unitId;
  return context.state?.players?.[context.playerKey]?.field?.find((u: any) => unitId && u.unitId === unitId && u.state === "charge");
}

/**
 * 新YAML DSLにおけるアクションコスト（D, L, Bなど）の判定・支払いを担当するクラス。
 * コスト文字列を正規化された CostSymbol[] にパースしてから処理します。
 */
export class CostResolver {
  /**
   * 指定された CostPayment の形状（D, B, Lの要求数、ID重複なし、キーカード重複なし、余計な支払いなし）
   * が要求コストと厳密に一致するかを検証します。
   */
  matchesCost(
    costPayment: CostPayment,
    requiredCost: string | readonly CostSymbol[],
    context?: CommandContext
  ): boolean {
    if (!costPayment) return false;

    // 1. ID 重複検証（discardedCardIds, drivenBulwarkUnitIds, sacrificedUnitIds に重複がないこと）
    const discarded = costPayment.discardedCardIds || [];
    if (new Set(discarded).size !== discarded.length) {
      return false;
    }

    const driven = costPayment.drivenBulwarkUnitIds || [];
    if (new Set(driven).size !== driven.length) {
      return false;
    }

    const sacrificed = costPayment.sacrificedUnitIds || [];
    if (new Set(sacrificed).size !== sacrificed.length) {
      return false;
    }

    // 2. Key Card との重複検証 (context が渡されている場合)
    if (context) {
      const keyCardIds = new Set<string>();
      if (context.keyCard?.id) keyCardIds.add(context.keyCard.id);
      if (context.keyCards) {
        for (const k of context.keyCards) {
          if (k?.id) keyCardIds.add(k.id);
        }
      }
      for (const cardId of discarded) {
        if (keyCardIds.has(cardId)) {
          return false;
        }
      }
    }

    // 3. 要求シンボルの集計
    let symbols: readonly CostSymbol[];
    if (typeof requiredCost === "string") {
      if (!requiredCost || requiredCost.trim() === "") {
        symbols = [];
      } else {
        try {
          symbols = parseCost(requiredCost);
        } catch {
          return false;
        }
      }
    } else {
      symbols = requiredCost;
    }

    let requiredD = 0;
    let requiredB = 0;
    let requiredL = 0;
    let requiredS = 0;
    let requiredC = 0;

    for (const sym of symbols) {
      if (sym === "D") requiredD++;
      else if (sym === "B") requiredB++;
      else if (sym === "L") requiredL++;
      else if (sym === "S") requiredS++;
      else if (sym === "C") requiredC++;
    }

    const actualD = discarded.length;
    const actualB = driven.length;
    const actualL = costPayment.lifeCount || 0;
    const actualS = sacrificed.length;

    return (
      actualD === requiredD &&
      actualB === requiredB &&
      actualL === requiredL &&
      actualS === requiredS &&
      (costPayment.drivenKeyUnitId ? 1 : 0) === requiredC
    );
  }

  /**
   * 選択済みの具体的な CostPayment が支払えるか検証します。
   */
  canPaySelection(
    costPayment: CostPayment,
    context: CommandContext,
    requiredCost?: string | readonly CostSymbol[]
  ): boolean {
    if (!costPayment) return false;

    // requiredCost が指定されている場合は形状一致を先行検証
    if (requiredCost !== undefined) {
      if (!this.matchesCost(costPayment, requiredCost, context)) {
        return false;
      }
    } else {
      // requiredCost が直接渡されなくても、重複・Keyカード重複は常時検証
      const discarded = costPayment.discardedCardIds || [];
      if (new Set(discarded).size !== discarded.length) return false;

      const driven = costPayment.drivenBulwarkUnitIds || [];
      if (new Set(driven).size !== driven.length) return false;

      const sacrificed = costPayment.sacrificedUnitIds || [];
      if (new Set(sacrificed).size !== sacrificed.length) return false;

      if (context) {
        const keyCardIds = new Set<string>();
        if (context.keyCard?.id) keyCardIds.add(context.keyCard.id);
        if (context.keyCards) {
          for (const k of context.keyCards) {
            if (k?.id) keyCardIds.add(k.id);
          }
        }
        for (const cardId of discarded) {
          if (keyCardIds.has(cardId)) return false;
        }
      }
    }

    const player = context.state?.players?.[context.playerKey];
    if (!player) return false;

    // 1. 手札カードの存在確認
    if (costPayment.discardedCardIds && costPayment.discardedCardIds.length > 0) {
      if (!player.hand) return false;
      const handIds = new Set(player.hand.map((c: any) => c.id));
      for (const cardId of costPayment.discardedCardIds) {
        if (!handIds.has(cardId)) return false;
      }
    }

    // 2. 防壁ユニットの存在とチャージ状態確認
    if (costPayment.drivenBulwarkUnitIds && costPayment.drivenBulwarkUnitIds.length > 0) {
      if (!player.field) return false;
      for (const unitId of costPayment.drivenBulwarkUnitIds) {
        const bulwark = player.field.find((u: any) => u.unitId === unitId);
        if (!bulwark || !isBulwarkType(bulwark, context?.components) || bulwark.state !== "charge") return false;
      }
    }

    // 3. ライフ残数確認
    if (costPayment.lifeCount > 0) {
      const actualLife = player.life
        ? (Array.isArray(player.life) ? player.life.length : Number(player.life))
        : 0;
      if (actualLife < costPayment.lifeCount) return false;
    }

    // 4. 生贄キャラクターの存在とキャラクター種別確認
    if (costPayment.sacrificedUnitIds && costPayment.sacrificedUnitIds.length > 0) {
      if (!player.field) return false;
      for (const unitId of costPayment.sacrificedUnitIds) {
        const unit = player.field.find((u: any) => u.unitId === unitId);
        if (!unit) return false;
        if (!isCharacterComponent(unit, context.components)) return false;
      }
    }

    // 5. キーユニットのチャージ状態確認
    if (costPayment.drivenKeyUnitId && findPayableKeyUnit(context)?.unitId !== costPayment.drivenKeyUnitId) return false;

    return true;
  }

  /**
   * 選択済みの具体的な CostPayment を支払います。
   */
  paySelection(costPayment: CostPayment, context: CommandContext, effectInterpreter: any): void {
    const player = context.state.players[context.playerKey];
    if (!player) throw new Error(`プレイヤーが見つかりません: ${context.playerKey}`);

    // 1. 指定された手札カードを捨てる（2枚以上なら同時に墓地へ移り、一番上を選ぶ）
    const discardedIds = costPayment.discardedCardIds ?? [];
    if (discardedIds.length > 0) {
      const costCards = discardedIds.map((cardId) => {
        const index = player.hand.findIndex((c: any) => c.id === cardId);
        if (index === -1) {
          throw new Error(`コストとして指定された手札カードが見つかりません: ${cardId}`);
        }
        return player.hand.splice(index, 1)[0];
      });
      GraveTopCoordinator.addUnitsBatchToGrave(
        player,
        costCards.map((card) => ({
          unitId: createUnitId(context.state, context.playerKey),
          kind: "コスト",
          cards: [card],
          labels: [],
        })),
        context.state,
        context.playerKey,
        context.logRecorder
      );
      for (const card of costCards) {
        effectInterpreter.dispatchEvent(
          {
            type: "cardMoved",
            payload: {
              card,
              fromZone: "hand",
              toZone: "grave",
              playerKey: context.playerKey,
              cause: { type: "cost", symbol: "D" },
            },
          },
          context
        );
      }
      // コスト DD の2枚は、同時に捨てた1回として数える。1枚ずつの2回とみるなら、ここで1枚ずつ起こす（#741 で確認中）
      announceHandDiscard(effectInterpreter, context, context.playerKey, costCards.length, { type: "cost" });
    }

    // 2. 指定された防壁をドライブする
    if (costPayment.drivenBulwarkUnitIds && costPayment.drivenBulwarkUnitIds.length > 0) {
      for (const unitId of costPayment.drivenBulwarkUnitIds) {
        const bulwark = player.field?.find((u: any) => u.unitId === unitId);
        if (!bulwark) {
          throw new Error(`コストとして指定された防壁が見つかりません: ${unitId}`);
        }
        if (!isBulwarkType(bulwark, context.components)) {
          throw new Error(`コストとして指定されたユニットは防壁ではありません: ${unitId}`);
        }
        if (bulwark.state !== "charge") {
          throw new Error(`コストとして指定された防壁がチャージ状態ではありません: ${unitId}`);
        }

        const oldState = bulwark.state;
        bulwark.state = "drive";

        const event = {
          type: "unitStateChanged",
          payload: {
            unitId: bulwark.unitId,
            fromState: oldState,
            toState: "drive",
            playerKey: context.playerKey,
            cause: { type: "cost", symbol: "B" },
          },
        };
        effectInterpreter.dispatchEvent(event, context);
      }
    }

    // 3. ライフを消費する
    if (costPayment.lifeCount > 0) {
      for (let i = 0; i < costPayment.lifeCount; i++) {
        if (!player.life || player.life.length === 0) {
          throw new Error("コストLを支払うためのライフが不足しています。");
        }
        const costCard = player.life.shift();
        const graveUnit = {
          unitId: createUnitId(context.state, context.playerKey),
          kind: "コスト",
          cards: [costCard],
          labels: [],
        };
        GraveTopCoordinator.addUnitToGrave(
          player,
          graveUnit,
          context.state,
          context.playerKey,
          context.logRecorder
        );

        const event = {
          type: "cardMoved",
          payload: {
            card: costCard,
            fromZone: "life",
            toZone: "grave",
            playerKey: context.playerKey,
            cause: { type: "cost", symbol: "L" },
          },
        };
        effectInterpreter.dispatchEvent(event, context);
      }
    }

    // 4. 指定されたキャラクターを生贄に捧げる（2体以上なら同時に墓地へ移り、一番上を選ぶ）
    const sacrificedIds = costPayment.sacrificedUnitIds ?? [];
    if (sacrificedIds.length > 0) {
      const units = sacrificedIds.map((unitId) => {
        const unit = player.field?.find((u: any) => u.unitId === unitId);
        if (!unit) {
          throw new Error(`コストとして指定されたキャラクターが見つかりません: ${unitId}`);
        }
        if (!isCharacterComponent(unit, context.components)) {
          throw new Error(`コストとして指定されたユニットはキャラクターではありません: ${unitId}`);
        }
        return unit;
      });
      moveUnitsToGraveyard(units, context.playerKey, context.state, effectInterpreter, context, {
        cause: { type: "cost", symbol: "S" },
      });
    }

    // 5. キーユニットをドライブする
    if (costPayment.drivenKeyUnitId) {
      const keyUnit = findPayableKeyUnit(context);
      if (keyUnit?.unitId !== costPayment.drivenKeyUnitId) {
        throw new Error(`コストCを支払うキーユニットが、場にチャージ状態でいません: ${costPayment.drivenKeyUnitId}`);
      }
      keyUnit.state = "drive";
      effectInterpreter.dispatchEvent(
        {
          type: "unitStateChanged",
          payload: {
            unitId: keyUnit.unitId,
            fromState: "charge",
            toState: "drive",
            playerKey: context.playerKey,
            cause: { type: "cost", symbol: "C" },
          },
        },
        context
      );
    }
  }

  /**
   * プレイヤーが指定されたコスト文字列を支払うことが可能か判定します。
   */
  canPay(cost: string, context: CommandContext): boolean {
    try {
      const symbols = parseCost(cost);
      return this.canPaySymbols(symbols, context);
    } catch {
      return false;
    }
  }

  /**
   * 正規化されたコストシンボル配列が支払えるか一括で事前検証します。
   * 途中まで支払ってリソース不足で失敗するのを防ぐため、要求される総リソース数を集計してアサートします。
   */
  canPaySymbols(symbols: CostSymbol[], context: CommandContext): boolean {
    const player = context.state.players[context.playerKey];
    if (!player) return false;

    // 必要リソースの要求数を集計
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

    // 1. D (Discard) 手札リソース検証
    const keyCardIds = new Set<string>();
    if (context.keyCard) keyCardIds.add(context.keyCard.id);
    if (context.keyCards) {
      context.keyCards.forEach((card) => keyCardIds.add(card.id));
    }
    const remainingHand = player.hand ? player.hand.filter((card: any) => !keyCardIds.has(card.id)) : [];
    if (remainingHand.length < requiredD) return false;

    // 2. L (Life) ライフリソース検証
    const actualLife = player.life ? player.life.length : 0;
    if (actualLife < requiredL) return false;

    // 3. B (Bulwark) チャージ防壁リソース検証
    const bulwarks = player.field ? player.field.filter(
      (u: any) =>
        isBulwarkType(u, context.components) &&
        u.state === "charge"
    ) : [];
    if (bulwarks.length < requiredB) return false;

    // 4. S (Sacrifice) キャラクターリソース検証
    const characters = player.field ? player.field.filter(
      (u: any) => isCharacterComponent(u, context.components)
    ) : [];
    if (characters.length < requiredS) return false;

    // 5. C (CharacterDrive) キーユニットの検証。キーユニットは1体なので、2つは払えない
    if (requiredC > (findPayableKeyUnit(context) ? 1 : 0)) return false;

    return true;
  }

  /**
   * 支払い方を選ばずに、指定されたコストを支払います（手札・防壁・キャラクターは、並びの前から使う）。
   */
  pay(cost: string, context: CommandContext, effectInterpreter: any): void {
    const player = context.state.players[context.playerKey];
    if (!player) throw new Error(`プレイヤーが見つかりません: ${context.playerKey}`);

    const symbols = parseCost(cost);
    const count = (sym: CostSymbol) => symbols.filter((s) => s === sym).length;
    const take = (sym: CostSymbol, from: any[], name: string): any[] => {
      if (from.length < count(sym)) throw new Error(`コスト${sym}を支払うための${name}が不足しています。`);
      return from.slice(0, count(sym));
    };
    const keyCardIds = new Set([context.keyCard, ...(context.keyCards ?? [])].map((card) => card?.id));
    const field: any[] = player.field ?? [];

    this.paySelection(
      {
        discardedCardIds: take("D", (player.hand ?? []).filter((c: any) => !keyCardIds.has(c.id)), "手札").map((c) => c.id),
        drivenBulwarkUnitIds: take(
          "B",
          field.filter((u) => isBulwarkType(u, context.components) && u.state === "charge"),
          "チャージ状態の防壁"
        ).map((u) => u.unitId),
        lifeCount: count("L"),
        sacrificedUnitIds: take("S", field.filter((u) => isCharacterComponent(u, context.components)), "キャラクター").map(
          (u) => u.unitId
        ),
        ...(count("C") > 0 && { drivenKeyUnitId: context.keyUnit?.unitId }),
      },
      context,
      effectInterpreter
    );
  }
}
