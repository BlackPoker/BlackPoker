/**
 * 決定論的 Logical State Hash 生成ユーティリティ (State Hash v3)。
 * ゲームの進行に影響する論理状態のみを抽出し、オブジェクトキーの順序や実行時タイムスタンプ・ランタイムIDに依存しない
 * 安定した fingerprint (State Hash) を算出します。
 *
 * v3 で足したもの (#718):
 * 1. パック・レアカード置き場・フォグの2枚目のカード
 * 2. nextUnitSeq (ユニットとフォグの発番シーケンス)
 *
 * v2.2 補修点:
 * 1. ActionRequestTarget 正式構造 (unit / request / player) への完全適合
 * 2. player target (targetPlayerKey: "p1" vs "p2") の厳格な Hash 反映
 * 3. CostPayment 内部 ID の canonicalize (discardedCardIds, drivenBulwarkUnitIds, sacrificedUnitIds)
 * 4. 再帰的 canonicalizeRuntimeReferences による triggerBindings および sourceEvent.payload の安定化
 * 5. turnUsage (プレイヤーごとのアクション使用回数制限状態) を Hash へ反映
 * 6. nextRequestSeq (リクエスト発番シーケンス) を Hash へ反映
 * 7. player.name (表示用文字列) を Hash から完全に除外
 * 8. 非論理的/デバッグ用の sourcePatternId を Hash から除外
 * 9. 標準 FNV-1a 64-bit ハッシュ (BigInt 実装)
 */

export interface StateHashResult {
  readonly stateHashVersion: number;
  readonly stateHash: string;
}

export class StateHasher {
  public static readonly VERSION = 3;

  /**
   * 与えられた GameState から論理状態のハッシュ文字列 (例: "sh3-0123456789abcdef") を算出
   */
  static hash(state: any): string {
    return this.computeHash(state).stateHash;
  }

  /**
   * 与えられた GameState から StateHashResult を算出
   */
  static computeHash(state: any): StateHashResult {
    if (!state) {
      return {
        stateHashVersion: this.VERSION,
        stateHash: `sh${this.VERSION}-null`,
      };
    }

    const logical = this.extractLogicalState(state);
    const canonicalJson = this.canonicalStringify(logical);
    const hashHex = this.fnv1a64(canonicalJson);

    return {
      stateHashVersion: this.VERSION,
      stateHash: `sh${this.VERSION}-${hashHex}`,
    };
  }

  /**
   * 与えられた文字列 ID がランタイム動的生成 ID かどうか判定
   */
  private static isDynamicId(id: any): boolean {
    if (!id || typeof id !== "string") return false;
    return /\d{10,}/.test(id) || id.includes("runtime-") || (id.startsWith("dec-") && /\d+/.test(id));
  }

  /**
   * 動的 ID のプレフィックスを抽出 (例: "unit-cost-1788..." -> "unit-cost", "req-trg-1788..." -> "req-trg")
   */
  private static extractPrefix(id: string, defaultPrefix = "entity"): string {
    const match = id.match(/^([a-zA-Z_-]+?)(?:-\d{10,}|-\d{5,}|$)/);
    return match ? match[1] : defaultPrefix;
  }

  /**
   * GameState からゲーム結果・進行に影響する論理状態のみを抽出。
   * ※ タイムスタンプ、UI状態、React状態、MatchLog内部状態、表示名(player.name)は除外します。
   */
  static extractLogicalState(state: any): any {
    if (!state || typeof state !== "object") return state;

    // 決定論的 ID マッピングテーブル
    const idMap = new Map<string, string>();
    const prefixCounters = new Map<string, number>();

    const registerId = (rawId: any, defaultPrefix = "entity") => {
      if (!rawId || typeof rawId !== "string") return;
      if (this.isDynamicId(rawId) && !idMap.has(rawId)) {
        const prefix = this.extractPrefix(rawId, defaultPrefix);
        const count = (prefixCounters.get(prefix) || 0) + 1;
        prefixCounters.set(prefix, count);
        idMap.set(rawId, `${prefix}#${count}`);
      }
    };

    const registerDynamicIdsRecursively = (value: any, defaultPrefix = "entity") => {
      if (value === null || value === undefined) return;
      if (typeof value === "string") {
        registerId(value, defaultPrefix);
      } else if (Array.isArray(value)) {
        value.forEach((item) => registerDynamicIdsRecursively(item, defaultPrefix));
      } else if (typeof value === "object") {
        for (const key of Object.keys(value).sort()) {
          registerDynamicIdsRecursively(value[key], defaultPrefix);
        }
      }
    };

    const resolveId = (rawId: any): string | undefined => {
      if (!rawId || typeof rawId !== "string") return undefined;
      return idMap.get(rawId) || rawId;
    };

    // ------------------------------------------------------------------------
    // Pass 1: 決定論的 Traversal 順序で全エンティティの ID を登録
    // ------------------------------------------------------------------------
    // 1. Players
    if (state.players && typeof state.players === "object") {
      const pKeys = Object.keys(state.players).sort();
      for (const pKey of pKeys) {
        const p = state.players[pKey];
        if (!p) continue;

        // Cards (Hand / Life)
        if (Array.isArray(p.hand)) {
          p.hand.forEach((c: any) => registerId(c?.id, "card"));
        }
        if (Array.isArray(p.life)) {
          p.life.forEach((c: any) => registerId(c?.id, "card"));
        }

        // Units (Field)
        if (Array.isArray(p.field)) {
          p.field.forEach((u: any) => {
            registerId(u?.unitId, "unit");
            if (Array.isArray(u?.cards)) {
              u.cards.forEach((c: any) => registerId(c?.id, "card"));
            }
          });
        }

        // Fog
        if (Array.isArray(p.fog)) {
          p.fog.forEach((f: any) => {
            registerId(f?.fogId, "fog");
            registerId(f?.card?.id, "card");
            if (Array.isArray(f?.cards)) f.cards.forEach((c: any) => registerId(c?.id, "card"));
            if (f?.bindings) {
              registerDynamicIdsRecursively(f.bindings);
            }
          });
        }

        // Grave
        if (p.graveTopCardId) {
          registerId(p.graveTopCardId, "card");
        }
        if (Array.isArray(p.grave)) {
          p.grave.forEach((item: any) => {

            if (item?.unitId) {
              registerId(item.unitId, "unit");
              if (Array.isArray(item.cards)) {
                item.cards.forEach((c: any) => registerId(c?.id, "card"));
              }
            } else {
              registerId(item?.id, "card");
            }
          });
        }

        // Trumps
        if (Array.isArray(p.trumps)) {
          p.trumps.forEach((t: any) => {
            registerId(t?.unitId, "unit");
            if (Array.isArray(t?.cards)) {
              t.cards.forEach((c: any) => registerId(c?.id, "card"));
            }
          });
        }

        // Pack / Rare Cards
        if (Array.isArray(p.pack?.cards)) {
          p.pack.cards.forEach((c: any) => registerId(c?.id, "card"));
        }
        if (Array.isArray(p.rareCards)) {
          p.rareCards.forEach((c: any) => registerId(c?.id, "card"));
        }
      }
    }

    // 2. Stage Requests (LIFO 配列順を維持)
    if (state.stage?.requests && Array.isArray(state.stage.requests)) {
      state.stage.requests.forEach((r: any) => {
        registerId(r?.id, "req");
        if (Array.isArray(r?.keyCards)) {
          r.keyCards.forEach((c: any) => registerId(c?.id, "card"));
        } else if (r?.keyCard) {
          registerId(r.keyCard.id, "card");
        }
        if (r?.selectedCostPayment) {
          if (Array.isArray(r.selectedCostPayment.discardedCardIds)) {
            r.selectedCostPayment.discardedCardIds.forEach((id: string) => registerId(id, "card"));
          }
          if (Array.isArray(r.selectedCostPayment.drivenBulwarkUnitIds)) {
            r.selectedCostPayment.drivenBulwarkUnitIds.forEach((id: string) => registerId(id, "unit"));
          }
          if (Array.isArray(r.selectedCostPayment.sacrificedUnitIds)) {
            r.selectedCostPayment.sacrificedUnitIds.forEach((id: string) => registerId(id, "unit"));
          }
        }
      });
    }

    // 3. Request Buffer Requests
    if (state.requestBuffer?.requests && Array.isArray(state.requestBuffer.requests)) {
      state.requestBuffer.requests.forEach((r: any) => {
        registerId(r?.id, "buf-req");
        if (Array.isArray(r?.keyCards)) {
          r.keyCards.forEach((c: any) => registerId(c?.id, "card"));
        } else if (r?.keyCard) {
          registerId(r.keyCard.id, "card");
        }
        if (r?.triggerBindings) {
          registerDynamicIdsRecursively(r.triggerBindings);
        }
        if (r?.sourceEvent?.payload) {
          registerDynamicIdsRecursively(r.sourceEvent.payload);
        }
      });
    }

    // Pending Grave TOP Selections
    if (Array.isArray(state.pendingGraveTopSelections)) {
      state.pendingGraveTopSelections.forEach((p: any) => {
        if (Array.isArray(p?.candidateCardIds)) {
          p.candidateCardIds.forEach((cId: string) => registerId(cId, "card"));
        }
        if (p?.previousTopCardId) {
          registerId(p.previousTopCardId, "card");
        }
      });
    }

    // ------------------------------------------------------------------------

    // Pass 2: 論理構造の抽出 & Canonical ID / 参照の置換 (Lookup のみ)
    // ------------------------------------------------------------------------
    const normalizeCard = (card: any): any => {
      if (!card) return undefined;
      if (typeof card === "string" || typeof card === "number") return card;
      return {
        id: resolveId(card.id),
        suit: card.suit,
        rank: card.rank,
        value: card.value ?? 0,
        code: card.code,
      };
    };

    const normalizeCardList = (list: any): any => {
      if (!list) return [];
      if (typeof list === "number") return list;
      if (!Array.isArray(list)) return [];
      return list.map((c) => normalizeCard(c));
    };

    const normalizeUnit = (unit: any): any => {
      if (!unit) return undefined;
      return {
        unitId: resolveId(unit.unitId),
        componentId: unit.componentId,
        kind: unit.kind,
        state: unit.state,
        face: unit.face,
        cards: normalizeCardList(unit.cards),
        labels: Array.isArray(unit.labels) ? [...unit.labels].sort() : [],
        battle: unit.battle
          ? {
              role: unit.battle.role,
              targetPlayerKey: unit.battle.targetPlayerKey,
              blocksUnitId: resolveId(unit.battle.blocksUnitId),
            }
          : undefined,
      };
    };

    const normalizeUnitList = (list: any): any => {
      if (!Array.isArray(list)) return [];
      return list.map((u) => normalizeUnit(u));
    };

    const normalizeFogList = (list: any): any => {
      if (!Array.isArray(list)) return [];
      return list.map((f) => ({
        fogId: resolveId(f.fogId),
        componentId: f.componentId,
        card: normalizeCard(f.card),
        cards: Array.isArray(f.cards) ? normalizeCardList(f.cards) : undefined,
        bindings: f.bindings ? this.canonicalizeRuntimeReferences(f.bindings, resolveId) : undefined,
      }));
    };

    const normalizePack = (pack: any): any =>
      pack
        ? {
            count: pack.count ?? (Array.isArray(pack.cards) ? pack.cards.length : 0),
            opened: Boolean(pack.opened),
            cards: normalizeCardList(pack.cards),
          }
        : undefined;

    const normalizeCardOrUnitList = (list: any): any => {
      if (!Array.isArray(list)) return [];
      return list.map((item) => {
        if (item?.unitId) {
          return normalizeUnit(item);
        }
        return normalizeCard(item);
      });
    };

    const normalizeTarget = (target: any): any => {
      if (!target || typeof target !== "object") return target;

      if (target.type === "player") {
        return {
          type: "player",
          targetPlayerKey: target.targetPlayerKey,
        };
      } else if (target.type === "request") {
        return {
          type: "request",
          requestId: resolveId(target.requestId),
          actionId: target.actionId,
        };
      } else if (target.type === "unit" || target.unitId) {
        return {
          type: "unit",
          unitId: resolveId(target.unitId),
          kind: target.kind,
          componentId: target.componentId,
        };
      }
      return this.canonicalizeRuntimeReferences(target, resolveId);
    };

    const normalizeCostPayment = (costPayment: any): any => {
      if (!costPayment || typeof costPayment !== "object") return undefined;
      return {
        lifeCount: costPayment.lifeCount ?? 0,
        discardedCardIds: Array.isArray(costPayment.discardedCardIds)
          ? costPayment.discardedCardIds.map((id: string) => resolveId(id)).sort()
          : [],
        drivenBulwarkUnitIds: Array.isArray(costPayment.drivenBulwarkUnitIds)
          ? costPayment.drivenBulwarkUnitIds.map((id: string) => resolveId(id)).sort()
          : [],
        sacrificedUnitIds: Array.isArray(costPayment.sacrificedUnitIds)
          ? costPayment.sacrificedUnitIds.map((id: string) => resolveId(id)).sort()
          : [],
      };
    };

    const normalizeTurnUsage = (turnUsage: any): any => {
      if (!turnUsage || typeof turnUsage !== "object") return undefined;
      const normalized: Record<string, any> = {};
      for (const pKey of Object.keys(turnUsage).sort()) {
        const userUsage = turnUsage[pKey];
        if (userUsage && typeof userUsage === "object") {
          const actionUsage: Record<string, number> = {};
          for (const actId of Object.keys(userUsage).sort()) {
            if (typeof userUsage[actId] === "number") {
              actionUsage[actId] = userUsage[actId];
            }
          }
          normalized[pKey] = actionUsage;
        }
      }
      return normalized;
    };

    const logical: Record<string, any> = {
      presetId: state.presetId,
      turnCount: state.turnCount ?? 1,
      turnPlayer: state.turnPlayer,
      chancePlayer: state.chancePlayer,
      focusPlayer: state.focusPlayer,
      stateVersion: state.stateVersion ?? 0,
      nextRequestSeq: state.nextRequestSeq !== undefined ? Number(state.nextRequestSeq) : undefined,
      nextUnitSeq: state.nextUnitSeq !== undefined ? Number(state.nextUnitSeq) : undefined,
      turnUsage: normalizeTurnUsage(state.turnUsage),
    };

    // 始まる前の、表にする順。始まった後はないので、始まった後の Hash は変わらない
    if (state.pendingOpening) logical.pendingOpening = state.pendingOpening;

    // 1. Players (※ player.name は表示用のため Hash から除外)
    if (state.players && typeof state.players === "object") {
      const players: Record<string, any> = {};
      const pKeys = Object.keys(state.players).sort();

      for (const pKey of pKeys) {
        const p = state.players[pKey];
        if (!p) continue;

        players[pKey] = {
          life: normalizeCardList(p.life),
          hand: normalizeCardList(p.hand),
          field: normalizeUnitList(p.field),
          fog: normalizeFogList(p.fog),
          grave: normalizeCardOrUnitList(p.grave),
          graveTopCardId: p.graveTopCardId ? resolveId(p.graveTopCardId) : undefined,
          trumps: normalizeUnitList(p.trumps),
          pack: normalizePack(p.pack),
          rareCards: p.rareCards ? normalizeCardList(p.rareCards) : undefined,
        };

      }
      logical.players = players;
    }

    // 2. Stage Requests (Action processing structure として LIFO 配列順を厳格保持)
    if (state.stage?.requests && Array.isArray(state.stage.requests)) {
      logical.stageRequests = state.stage.requests.map((r: any) => {
        const keyCards = Array.isArray(r.keyCards)
          ? r.keyCards.map((c: any) => normalizeCard(c))
          : r.keyCard
          ? [normalizeCard(r.keyCard)]
          : [];

        const targets = Array.isArray(r.targets)
          ? r.targets.map((t: any) => normalizeTarget(t))
          : r.targetComponent
          ? [normalizeTarget({ type: "unit", unitId: r.targetComponent.unitId, kind: r.targetComponent.kind, componentId: r.targetComponent.componentId })]
          : r.targetRequest
          ? [normalizeTarget({ type: "request", requestId: r.targetRequest.id, actionId: r.targetRequest.actionId })]
          : undefined;

        return {
          id: resolveId(r.id),
          actionId: r.actionId,
          controller: r.controller,
          status: r.status,
          sequence: r.sequence,
          definitionOwner: r.definitionOwner,
          keyCards,
          ...(r.keyUnitId && { keyUnitId: resolveId(r.keyUnitId) }),
          targets,
          cost: r.cost,
          selectedCostPayment: normalizeCostPayment(r.selectedCostPayment),
        };
      });
    }

    // 3. Request Buffer (Stage とは明確に分離された保留中誘発キュー)
    if (state.requestBuffer?.requests && Array.isArray(state.requestBuffer.requests)) {
      logical.bufferRequests = state.requestBuffer.requests.map((r: any) => {
        const keyCards = Array.isArray(r.keyCards)
          ? r.keyCards.map((c: any) => normalizeCard(c))
          : r.keyCard
          ? [normalizeCard(r.keyCard)]
          : [];

        return {
          id: resolveId(r.id),
          actionId: r.actionId,
          controller: r.controller,
          sequence: r.sequence,
          definitionOwner: r.definitionOwner,
          keyCards,
          triggerBindings: r.triggerBindings
            ? this.canonicalizeRuntimeReferences(r.triggerBindings, resolveId)
            : undefined,
          sourceEvent: r.sourceEvent
            ? {
                type: r.sourceEvent.type,
                name: r.sourceEvent.name,
                payload: r.sourceEvent.payload
                  ? this.canonicalizeRuntimeReferences(r.sourceEvent.payload, resolveId)
                  : undefined,
              }
            : undefined,
        };
      });
    }

    // Pending Grave TOP Selections
    if (Array.isArray(state.pendingGraveTopSelections) && state.pendingGraveTopSelections.length > 0) {
      logical.pendingGraveTopSelections = state.pendingGraveTopSelections.map((p: any) => ({
        playerId: p.playerId,
        candidateCardIds: Array.isArray(p.candidateCardIds)
          ? p.candidateCardIds.map((cId: string) => resolveId(cId) || cId)
          : [],
        previousTopCardId: p.previousTopCardId ? resolveId(p.previousTopCardId) || p.previousTopCardId : undefined,
        reason: p.reason,
      }));
    }

    return logical;

  }

  /**
   * オブジェクト/配列内の登録済み動的 ID 参照を再帰的に canonical ID へ置換
   */
  public static canonicalizeRuntimeReferences(
    value: any,
    resolveId: (id: any) => string | undefined
  ): any {
    if (value === null || value === undefined) return value;
    if (typeof value === "string") {
      return resolveId(value) || value;
    }
    if (typeof value !== "object") return value;

    if (Array.isArray(value)) {
      return value.map((item) => this.canonicalizeRuntimeReferences(item, resolveId));
    }

    const sorted: Record<string, any> = {};
    for (const key of Object.keys(value).sort()) {
      // timestamp や非論理プロパティを除外
      if (key === "timestamp" || key === "createdAt") continue;
      sorted[key] = this.canonicalizeRuntimeReferences(value[key], resolveId);
    }
    return sorted;
  }

  /**
   * オブジェクトのキーを再帰的にアルファベット順にソートして canonical な JSON 文字列を生成
   */
  static canonicalStringify(obj: any): string {
    if (obj === null || obj === undefined) {
      return "null";
    }
    if (typeof obj !== "object") {
      return JSON.stringify(obj);
    }
    if (Array.isArray(obj)) {
      return `[${obj.map((item) => this.canonicalStringify(item)).join(",")}]`;
    }

    const sortedKeys = Object.keys(obj).sort();
    const entries = sortedKeys
      .filter((k) => obj[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${this.canonicalStringify(obj[k])}`);

    return `{${entries.join(",")}}`;
  }

  /**
   * 標準 64-bit FNV-1a ハッシュ (BigInt による正確な実装、16進数文字列を返却)
   * Offset Basis: 0xcbf29ce484222325n
   * Prime: 0x100000001b3n
   * 64-bit マスク
   */
  private static fnv1a64(str: string): string {
    const FNV_OFFSET_BASIS_64 = 0xcbf29ce484222325n;
    const FNV_PRIME_64 = 0x100000001b3n;
    const MASK_64 = 0xffffffffffffffffn;

    let hash = FNV_OFFSET_BASIS_64;

    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (code < 128) {
        hash ^= BigInt(code);
        hash = (hash * FNV_PRIME_64) & MASK_64;
      } else {
        const bytes = new TextEncoder().encode(str[i]);
        for (let b = 0; b < bytes.length; b++) {
          hash ^= BigInt(bytes[b]);
          hash = (hash * FNV_PRIME_64) & MASK_64;
        }
      }
    }

    return hash.toString(16).padStart(16, "0");
  }
}
