import { TargetSelection } from "../../domain/decision/DecisionCatalog";
import { PlayerKey } from "../../domain/decision/DecisionSource";
import { getUnitDisplayName } from "../rules/characterUtils";
import { formatOfficialSuitSymbol, formatSuitSymbol, formatCardDisplay } from "../rules/cardUtils";
import { resolveTrumpComponent } from "../rules/trumpUtils";
import { findPlacedUnit, PlacedUnit } from "../rules/unitLookup";
import { ComponentDefinition } from "../../domain/rules/RulePackage";

export interface FormattedTargetLabels {
  readonly primaryLabel: string;
  readonly secondaryLabel?: string;
  readonly displayName: string;
}

/**
 * 合法な TargetSelection に対して、人間向けの意味表示（Primary）および補助表示（Secondary）を
 * 閲覧者（viewerPlayerId）の秘密情報境界を保ちながら生成します。
 */
export class PlaytestTargetPresenter {
  /**
   * Requestターゲット（カウンター等）の2段表示ラベルを生成します。
   */
  static formatRequestTarget(
    req: any,
    isTop?: boolean
  ): FormattedTargetLabels {
    const cKey = req?.controller;
    const cName = cKey === "p1" ? "Player A" : cKey === "p2" ? "Player B" : "プレイヤー";
    const actName = req?.action?.name || req?.actionId || "アクション";
    const primaryLabel = `${cName}: ${actName}`;
    const reqId = req?.id || "";
    const isStageTop = isTop ?? true;

    // keyCards の抽出とカード表示の生成
    const rawKeyCards = Array.isArray(req?.keyCards)
      ? req.keyCards
      : req?.keyCard
      ? [req.keyCard]
      : [];

    const validKeyCards = rawKeyCards.filter((c: any) => c && (c.suit || c.rank || c.code));
    let keyStr = "";
    if (validKeyCards.length > 0) {
      keyStr = validKeyCards
        .map((c: any) => formatCardDisplay(c))
        .filter((str: string) => str.length > 0)
        .join(" + ");
    }

    const stagePart = `Stage ${isStageTop ? "TOP " : ""}[${reqId}]`;
    const secondaryLabel = keyStr ? `Key: ${keyStr} ・ ${stagePart}` : stagePart;
    const displayName = `${primaryLabel} (${secondaryLabel})`;

    return {
      primaryLabel,
      secondaryLabel,
      displayName,
    };
  }

  /**
   * ユニットターゲット（ツイスト等）の2段表示ラベルを生成します。
   * 相手の伏せ防壁のカードコードは非公開情報として隠蔽します。
   */
  static formatUnitTarget(
    unit: any,
    ownerPlayerKey: PlayerKey,
    field: readonly any[] = [],
    viewerPlayerId?: PlayerKey
  ): FormattedTargetLabels {
    const pName = ownerPlayerKey === "p1" ? "Player A" : "Player B";
    const unitLabel = unit ? getUnitDisplayName(unit, field) : "ユニット";

    const isBulwark = unit?.componentId === "character.bulwark" || unit?.kind === "防壁";
    const isFaceDown = unit?.face === "down";
    const isOpponent = viewerPlayerId && ownerPlayerKey !== viewerPlayerId;

    let displayUnitName = unitLabel;
    if (!isBulwark && unit) {
      const firstCard = unit.cards?.[0];
      const isHidden = (isOpponent && isFaceDown) || firstCard?.visibility === "HIDDEN";
      if (firstCard && !isHidden && (firstCard.suit || firstCard.code)) {
        let formattedCard = "";
        if (firstCard.code) {
          formattedCard = firstCard.code
            .replace(/S/g, "♠")
            .replace(/H/g, "♥")
            .replace(/D/g, "♦")
            .replace(/C/g, "♣")
            .replace(/♡/g, "♥")
            .replace(/♢/g, "♦");
        } else if (firstCard.suit) {
          const sym = formatOfficialSuitSymbol(firstCard.suit);
          const rank = firstCard.rank !== undefined ? String(firstCard.rank) : "";
          formattedCard = `${sym}${rank}`;
        }
        if (formattedCard) {
          displayUnitName = `${unitLabel} ${formattedCard}`.trim();
        }
      }
    }

    const primaryLabel = `${pName} の ${displayUnitName}`;
    const stateLabel = (unit?.state ? unit.state : "charge").toLowerCase();
    const secondaryParts: string[] = [];

    // 防壁かつ自プレイヤー視点（非相手）でカードが存在する場合のみカードを表示可能
    if (isBulwark && !isOpponent && unit?.cards && unit.cards.length > 0) {
      const firstCard = unit.cards[0];
      if (firstCard && firstCard.visibility !== "HIDDEN") {
        const cardDisplay = formatCardDisplay(firstCard);
        if (cardDisplay && cardDisplay !== "🂠") {
          secondaryParts.push(`[${cardDisplay}]`);
        }
      }
    }

    secondaryParts.push(`(${stateLabel})`);
    const secondaryLabel = secondaryParts.join(" ");
    const displayName = `${primaryLabel} ${secondaryLabel}`;

    return {
      primaryLabel,
      secondaryLabel,
      displayName,
    };
  }

  /**
   * プレイヤーターゲットの表示ラベルを生成します。
   */
  static formatPlayerTarget(playerKey: PlayerKey, state?: any): FormattedTargetLabels {
    const pName = state?.players?.[playerKey]?.name || (playerKey === "p1" ? "Player A" : "Player B");
    return {
      primaryLabel: pName,
      secondaryLabel: "プレイヤー",
      displayName: `プレイヤー: ${pName} (${playerKey})`,
    };
  }

  /** 切札の表示。何の切札かは、表裏とカードから決める。相手の裏切札は、カードを書かない */
  static formatTrumpTarget({ unit, ownerKey }: PlacedUnit, viewerPlayerId?: PlayerKey, components?: readonly ComponentDefinition[]): FormattedTargetLabels {
    const owner = ownerKey === "p1" ? "Player A" : "Player B";
    const name = resolveTrumpComponent(unit, components)?.name ?? "切札";
    const isVisible = unit.face === "up" || ownerKey === viewerPlayerId;
    const cards = isVisible ? (unit.cards ?? []).map(formatCardDisplay).join(" ") : "";
    const primaryLabel = `${owner} の ${name} ${cards}`.trim();
    return { primaryLabel, secondaryLabel: "(切札)", displayName: `${primaryLabel} (切札)` };
  }

  static formatTarget(
    target: TargetSelection,
    state?: any,
    viewerPlayerId?: PlayerKey,
    components?: readonly ComponentDefinition[]
  ): FormattedTargetLabels {
    if (!target || target.targetType === "none") {
      return {
        primaryLabel: "対象なし",
        displayName: "対象なし",
      };
    }

    // 1. リクエストターゲット (カウンター等)
    if (target.targetType === "request") {
      let matchedReq: any = undefined;
      let isTop = false;
      if (state?.stage?.requests) {
        const reqs = state.stage.requests;
        const idx = reqs.findIndex((r: any) => r.id === target.targetRequestId);
        if (idx !== -1) {
          matchedReq = reqs[idx];
          isTop = idx === reqs.length - 1;
        }
      }
      if (!matchedReq && state?.stage?.history) {
        matchedReq = state.stage.history.find((r: any) => r.id === target.targetRequestId);
      }

      if (matchedReq) {
        return this.formatRequestTarget(matchedReq, isTop);
      }

      return this.formatRequestTarget(
        {
          id: target.targetRequestId,
          controller: target.targetPlayerKey,
          action: { name: "リクエスト" },
        },
        false
      );
    }

    // 2. ユニットターゲット (ツイスト、アップ、ダウン、防壁破壊等)
    if (target.targetType === "unit") {
      const placed = findPlacedUnit(state, target.targetUnitId);
      if (placed?.zone === "trump") return this.formatTrumpTarget(placed, viewerPlayerId, components);

      let matchedUnit: any = undefined;
      let unitPlayerKey = target.targetPlayerKey as PlayerKey | undefined;

      if (state?.players) {
        if (unitPlayerKey && state.players[unitPlayerKey]?.field) {
          matchedUnit = state.players[unitPlayerKey].field.find((u: any) => u.unitId === target.targetUnitId);
        }
        if (!matchedUnit) {
          for (const pKey of ["p1", "p2"] as const) {
            const u = state.players[pKey]?.field?.find((unit: any) => unit.unitId === target.targetUnitId);
            if (u) {
              matchedUnit = u;
              unitPlayerKey = pKey;
              break;
            }
          }
        }
      }

      const playerUnits = unitPlayerKey && state?.players?.[unitPlayerKey]?.field ? state.players[unitPlayerKey].field : [];
      return this.formatUnitTarget(matchedUnit, (unitPlayerKey || "p1") as PlayerKey, playerUnits, viewerPlayerId);
    }

    // 3. プレイヤーターゲット
    if (target.targetType === "player") {
      return this.formatPlayerTarget(target.targetPlayerKey as PlayerKey, state);
    }

    return {
      primaryLabel: target.displayName || "対象",
      secondaryLabel: target.targetRequestId || target.targetUnitId,
      displayName: target.displayName || "対象",
    };
  }
}
