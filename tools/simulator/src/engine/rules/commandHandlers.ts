import type { EffectInterpreter } from "./EffectInterpreter";
import { ActionDefinition } from "../../domain/rules/RulePackage";
import { getOpponentPlayerKey, findUnitOwnerPlayerKey, resolveEffectPlayerKey } from "./playerUtils";
import {
  isSoldierType,
  isBulwarkType,
  isLegalBlockerCandidate,
  isCharacterComponent,
  hasUnitLabel,
  getCharacterType,
  matchesUnitCondition,
  resolveComponentForUnit,
} from "./characterUtils";
import { CommandHandler, finalizeRequestKeyCards, cancelStageRequest } from "./CommandRegistry";
import { validateCompleteOrder, validatePartialOrder } from "./OrderSelectionValidator";
import { findPhysicalCardInGrave, removePhysicalCardFromGrave, isCardLike, isDirectCard, hasUnitWrapperProperty } from "./graveCardUtils";
import { moveUnitToGraveyard, moveUnitToHand, resolveUniqueFieldUnitById } from "./unitMovementUtils";
import { GraveTopCoordinator } from "./GraveTopCoordinator";
import { TargetSelection } from "../../domain/decision/DecisionCatalog";
import { ActionTargetService } from "./ActionTargetService";
import { CharacterTransformService } from "./CharacterTransformService";
import { ZoneCardResolver } from "./ZoneCardResolver";


import { ExpressionEvaluator } from "./ExpressionEvaluator";
import { AbilityEvaluator } from "./AbilityEvaluator";
import { TurnManager } from "./TurnManager";
import { calculateDamageJudge, applyDamageJudgeResult, cleanupTransientBattleState } from "./damageJudgeUtils";
import { isCardInGameZones, isSamePrintedCard, isCanonicalPrintedCard, isJokerCard, rankToValue } from "./cardUtils";
import { deriveRuntimeShuffleSeed, shuffleDeterministic } from "../random/DeterministicShuffle";
import { SeededRandom } from "../random/RandomSource";


/**
 * createFog: フォグの生成と配置
 */
export function createFogHandler(
  expressionEvaluator: ExpressionEvaluator,
  effectInterpreter?: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const { component, bindings } = args;
    const player = context.state.players[context.playerKey];
    if (!player) throw new Error(`プレイヤーが見つかりません: ${context.playerKey}`);

    // バインディング値の解決
    const resolvedBindings: Record<string, any> = {};
    if (bindings) {
      for (const [key, value] of Object.entries(bindings)) {
        resolvedBindings[key] = expressionEvaluator.resolveBindingValue(value, context);
      }
    }

    const keyCards: any[] = Array.isArray(context.keyCards) && context.keyCards.length > 0
      ? [...context.keyCards]
      : (context.keyCard ? [context.keyCard] : []);

    // 手札からキーカードを取り除き（残っていれば）、fog 領域へ移動
    for (const keyCard of keyCards) {
      let fromZone = "request";
      if (Array.isArray(player.hand)) {
        const idx = player.hand.findIndex((c: any) => c.id === keyCard.id);
        if (idx !== -1) {
          player.hand.splice(idx, 1);
          fromZone = "hand";
        }
      }
      if (effectInterpreter) {
        effectInterpreter.dispatchEvent(
          {
            type: "cardMoved",
            payload: {
              card: keyCard,
              fromZone,
              toZone: "fog",
              playerKey: context.playerKey,
            },
          },
          context
        );
      }
    }

    const cardIdPart = keyCards.length > 0 ? `-${keyCards.map((c) => c.id).join("_")}` : "";
    const newFog = {
      fogId: `fog-${context.playerKey}-${component}${cardIdPart}-${context.state.stateVersion || 1}`,
      componentId: component,
      card: keyCards[0], // 互換性のため代表カード
      cards: keyCards,   // 複数キーカード
      bindings: resolvedBindings,
    };

    if (!Array.isArray(player.fog)) {
      player.fog = [];
    }
    player.fog.push(newFog);
  };
}
/**
 * コンポーネント定義およびカード情報からフィールド配置用ユニットオブジェクトを構築します。
 * SSOT: labels / kind はコンポーネント定義（ComponentDefinition）を正とします。
 */
export function buildFieldUnitFromComponent(params: {
  componentId: string;
  playerKey: string;
  card?: any;
  face?: "up" | "down" | string;
  state?: "charge" | "drive" | string;
  components?: readonly any[];
  stateVersion?: number;
  turnCount?: number;
  disambiguator?: string | number;
}): any {
  const {
    componentId,
    playerKey,
    card,
    face = "up",
    state = "charge",
    components,
    stateVersion = 1,
    turnCount = 1,
    disambiguator,
  } = params;

  // コンポーネント定義から kind, labels を動的に解決
  const compDef = components?.find((c: any) => c.id === componentId);
  const kind = compDef?.display?.kind || compDef?.properties?.kind || compDef?.name || "ユニット";
  // labels は Component Definition を SSOT とする
  const rawLabels = compDef?.properties?.labels || compDef?.display?.labels;
  const labels = Array.isArray(rawLabels) ? [...rawLabels] : ["攻撃", "防御"];

  const cardIdPart = card?.id ? `-${card.id}` : "";
  const disamPart = disambiguator !== undefined ? `-${disambiguator}` : "";
  const unitId = `unit-${playerKey}-${componentId}${cardIdPart}${disamPart}-${stateVersion}`;

  return {
    unitId,
    kind,
    componentId,
    state,
    face,
    cards: card ? [card] : [],
    labels: [...labels],
    enteredTurn: turnCount,
    enteredFieldTurn: turnCount,
    enteredFieldBeforeGame: false,
  };
}

/**
 * summonUnit: ユニットの召喚
 */
export function summonUnitHandler(effectInterpreter?: EffectInterpreter): CommandHandler {
  return (args, context) => {
    const { component, face, state, card } = args;
    const player = context.state.players[context.playerKey];
    if (!player) throw new Error(`プレイヤーが見つかりません: ${context.playerKey}`);

    // 召喚に使用するカードの解決 (keyCard または selection.<id> または card オブジェクト)
    let unitCard: any = undefined;
    if (typeof card === "string" && card.startsWith("selection.")) {
      const selId = card.replace("selection.", "");
      const selected = context.selections?.[selId];
      if (Array.isArray(selected) && selected.length > 0) {
        const val = selected[0];
        if (typeof val === "string") {
          unitCard = player.hand?.find((c: any) => c.id === val);
        } else {
          unitCard = val;
        }
      }
    } else if (typeof card === "object" && card !== null) {
      unitCard = card;
    } else if (context.keyCard) {
      unitCard = context.keyCard;
    } else if (context.keyCards && context.keyCards.length > 0) {
      unitCard = context.keyCards[0];
    } else if (context.currentRequest?.keyCards && context.currentRequest.keyCards.length > 0) {
      unitCard = context.currentRequest.keyCards[0];
    }

    // card が指定されているにもかかわらずカードが解決できない場合は、cards: [] の空ユニット生成を阻止
    if (card && !unitCard) {
      return;
    }

    let targetComponent = component;
    if (!targetComponent && unitCard) {
      const resolvedComp = resolveComponentForUnit({
        cards: [unitCard],
        face: face || "up",
        zone: "field",
        components: context.components || [],
        componentType: "character",
      });
      if (getCharacterType(resolvedComp, context.components || []) !== "soldier") {
        throw new Error(
          `summonUnit: 解決されたコンポーネント '${resolvedComp.id}' の characterType が 'soldier' ではありません (fail-closed)`
        );
      }
      targetComponent = resolvedComp.id;
    }

    const newUnit = buildFieldUnitFromComponent({
      componentId: targetComponent,
      playerKey: context.playerKey,
      card: unitCard,
      face: face || "up",
      state: state || "charge",
      components: context.components,
      stateVersion: context.state.stateVersion || 1,
      turnCount: context.state.turnCount ?? 1,
    });

    // 召喚元ゾーンの特定 (canonical fromZone: currentRequest.keyCards に存在する場合のみ "request"、それ以外は "hand")
    let fromZone: string = "hand";
    if (context.currentRequest?.keyCards?.some((c: any) => c.id === unitCard?.id)) {
      fromZone = "request";
    }

    // 手札から召喚カードを消費（手札にある場合のみ）
    if (unitCard && Array.isArray(player.hand)) {
      player.hand = player.hand.filter((c: any) => c.id !== unitCard.id);
    }

    if (!Array.isArray(player.field)) {
      player.field = [];
    }
    player.field.push(newUnit);

    if (effectInterpreter && unitCard) {
      effectInterpreter.dispatchEvent(
        {
          type: "cardMoved",
          payload: {
            card: unitCard,
            fromZone,
            toZone: "field",
            playerKey: context.playerKey,
            targetUnitId: newUnit.unitId,
            cause: {
              type: "effect",
              command: "summonUnit",
              actionId: context.currentAction?.id || context.currentRequest?.actionId,
              requestId: context.currentRequest?.id,
            },
          },
        },
        context
      );
    }
  };
}

/**
 * deployTopCardsAsUnits: デッキやライフ等のトップから指定枚数のカードをユニットとして場に配置する汎用プリミティブ。
 * 公式ルール5.4.4に基づく部分解決（要求枚数 > 残存枚数 の場合でも残存分を配置して正常完了）を保証します。
 */
export function deployTopCardsAsUnitsHandler(effectInterpreter: EffectInterpreter): CommandHandler {
  return (args, context) => {
    const { sourceZone, player: playerSpec, count, component, face, state } = args;

    // 1. sourceZone の厳密バリデーション (必須・空文字不可・対応ゾーン)
    if (typeof sourceZone !== "string" || sourceZone.trim().length === 0) {
      throw new Error("deployTopCardsAsUnits: sourceZone は必須です");
    }
    if (sourceZone !== "life") {
      throw new Error(`deployTopCardsAsUnits: 未対応の sourceZone です: '${sourceZone}'`);
    }

    // 2. player の厳密バリデーション (必須・空文字不可・有効値)
    if (typeof playerSpec !== "string" || playerSpec.trim().length === 0) {
      throw new Error("deployTopCardsAsUnits: player は必須です");
    }
    let targetPlayerKey: string;
    if (playerSpec === "self" || playerSpec === "controller") {
      targetPlayerKey = context.playerKey;
    } else if (playerSpec === "opponent") {
      targetPlayerKey = getOpponentPlayerKey(context.playerKey, context.state);
    } else {
      throw new Error(`deployTopCardsAsUnits: 未知の player 指定です: '${playerSpec}'`);
    }

    // 3. count の厳密バリデーション (非負整数・有限値)
    if (typeof count !== "number" || !Number.isFinite(count) || count < 0 || !Number.isInteger(count)) {
      throw new Error(`deployTopCardsAsUnits: count には0以上の整数を指定してください (指定値: ${count})`);
    }

    // 4. component の厳密バリデーション (必須・空文字不可・実在・type === 'character')
    if (typeof component !== "string" || component.trim().length === 0) {
      throw new Error("deployTopCardsAsUnits: component は必須です");
    }
    const compDef = context.components?.find((c: any) => c.id === component);
    if (!compDef) {
      throw new Error(`deployTopCardsAsUnits: コンポーネントが見つかりません: '${component}'`);
    }
    if (compDef.type !== "character") {
      throw new Error(`deployTopCardsAsUnits: ユニット生成可能なコンポーネントではありません (type: '${compDef.type}'): '${component}'`);
    }

    // 5. face の厳密バリデーション (必須・'up' または 'down')
    if (typeof face !== "string" || (face !== "up" && face !== "down")) {
      throw new Error(`deployTopCardsAsUnits: face は 'up' または 'down' である必要があります (指定値: ${JSON.stringify(face)})`);
    }

    // 6. state の厳密バリデーション (必須・'charge' または 'drive')
    if (typeof state !== "string" || (state !== "charge" && state !== "drive")) {
      throw new Error(`deployTopCardsAsUnits: state は 'charge' または 'drive' である必要があります (指定値: ${JSON.stringify(state)})`);
    }

    // 7. 対象プレイヤーおよび領域 state invariants の厳密検証 (malformed state の fail-closed)
    const targetPlayer = context.state.players?.[targetPlayerKey];
    if (!targetPlayer) {
      throw new Error(`deployTopCardsAsUnits: 対象プレイヤーが見つかりません: ${targetPlayerKey}`);
    }
    if (!Array.isArray(targetPlayer.life)) {
      throw new Error("deployTopCardsAsUnits: 対象プレイヤーのライフ領域が不正です (life missing or not array)");
    }
    if (!Array.isArray(targetPlayer.field)) {
      throw new Error("deployTopCardsAsUnits: 対象プレイヤーのフィールド領域が不正です (field missing or not array)");
    }

    if (count === 0) {
      return; // 正常 no-op
    }

    // 8. 公式ルール5.4.4 部分解決 (availableCount との min)
    const availableCount = targetPlayer.life.length;
    const actualCount = Math.min(count, availableCount);

    if (actualCount === 0) {
      // ライフ0枚などの正当な0枚配置: 正常終了
      return;
    }

    for (let i = 0; i < actualCount; i++) {
      const card = targetPlayer.life.shift();
      if (!card) break;

      const newUnit = buildFieldUnitFromComponent({
        componentId: component,
        playerKey: targetPlayerKey,
        card,
        face,
        state,
        components: context.components,
        stateVersion: context.state.stateVersion || 1,
        turnCount: context.state.turnCount ?? 1,
        disambiguator: i,
      });

      targetPlayer.field.push(newUnit);

      // 各カードについて cardMoved イベントを発行 (revealCard は発行しない)
      const event = {
        type: "cardMoved",
        payload: {
          card: card,
          fromZone: sourceZone,
          toZone: "field",
          playerKey: targetPlayerKey,
          targetUnitId: newUnit.unitId,
          cause: {
            type: "effect",
            command: "deployTopCardsAsUnits",
            actionId: context.currentAction?.id,
            requestId: context.currentRequest?.id,
          },
        },
      };
      effectInterpreter.dispatchEvent(event, context);
    }
  };
}

/**
 * deploySelectedCardsAsUnits: 効果で選択されたカード（例: 墓地物理カード）を
 * 指定コンポーネント（character.soldier 等）のユニットとしてフィールドへ配置する。
 */
export function deploySelectedCardsAsUnitsHandler(effectInterpreter: EffectInterpreter): CommandHandler {
  return (args, context) => {
    const selectionId = args.selection || args.selectionId;
    if (!selectionId || typeof selectionId !== "string" || selectionId.trim().length === 0) {
      throw new Error(`deploySelectedCardsAsUnits: selection は空でない文字列である必要があります (指定値: ${JSON.stringify(selectionId)})`);
    }

    const playerSpec = args.player || "self";
    let targetPlayerKey: string;
    if (playerSpec === "self" || playerSpec === "controller") {
      targetPlayerKey = context.playerKey;
    } else if (playerSpec === "opponent") {
      targetPlayerKey = getOpponentPlayerKey(context.playerKey, context.state);
    } else {
      throw new Error(`deploySelectedCardsAsUnits: 未知の player 指定です: '${playerSpec}'`);
    }

    const explicitComponent = args.component;
    let explicitCompDef: any = undefined;
    if (explicitComponent !== undefined) {
      explicitCompDef = context.components?.find((c: any) => c.id === explicitComponent);
      if (!explicitCompDef) {
        throw new Error(`deploySelectedCardsAsUnits: コンポーネントが見つかりません: '${explicitComponent}'`);
      }
      if (explicitCompDef.type !== "character") {
        throw new Error(`deploySelectedCardsAsUnits: ユニット生成可能なコンポーネントではありません (type: '${explicitCompDef.type}'): '${explicitComponent}'`);
      }
    }

    const face = args.face || "up";
    if (face !== "up" && face !== "down") {
      throw new Error(`deploySelectedCardsAsUnits: face は 'up' または 'down' である必要があります (指定値: ${JSON.stringify(face)})`);
    }

    const state = args.state || "charge";
    if (state !== "charge" && state !== "drive") {
      throw new Error(`deploySelectedCardsAsUnits: state は 'charge' または 'drive' である必要があります (指定値: ${JSON.stringify(state)})`);
    }

    const fromZone = args.fromZone || "grave";
    if (fromZone !== "grave") {
      throw new Error(`deploySelectedCardsAsUnits: 未対応の fromZone です: '${fromZone}'`);
    }

    const targetPlayer = context.state.players?.[targetPlayerKey];
    if (!targetPlayer) {
      throw new Error(`deploySelectedCardsAsUnits: 対象プレイヤーが見つかりません: ${targetPlayerKey}`);
    }
    if (!Array.isArray(targetPlayer.field)) {
      throw new Error("deploySelectedCardsAsUnits: 対象プレイヤーのフィールド領域が不正です (field missing or not array)");
    }
    if (!Array.isArray(targetPlayer.grave)) {
      throw new Error("deploySelectedCardsAsUnits: 対象プレイヤーの墓地領域が不正です (grave missing or not array)");
    }

    const rawSelection = context.selections?.[selectionId];
    if (rawSelection === undefined) {
      throw new Error(`deploySelectedCardsAsUnits: selection '${selectionId}' の選択結果が存在しません (fail-closed)`);
    }
    const selectedCardIds: string[] = Array.isArray(rawSelection) ? rawSelection : [rawSelection];

    // 重複 ID の拒否 (Section 28)
    const seenIds = new Set<string>();
    for (const cId of selectedCardIds) {
      if (seenIds.has(cId)) {
        throw new Error(`deploySelectedCardsAsUnits: selection に重複したカードIDが含まれています: '${cId}' (fail-closed)`);
      }
      seenIds.add(cId);
    }

    // expectedCount / maxCount の検証 (Section 29)
    const maxCount = args.expectedCount ?? args.maxCount ?? 1;
    if (selectedCardIds.length > maxCount) {
      throw new Error(`deploySelectedCardsAsUnits: 選択枚数 (${selectedCardIds.length}) が上限 (${maxCount}) を超過しています (fail-closed)`);
    }

    // 0枚の場合は合法な no-op (Section 30, Rule 5.4.4)
    if (selectedCardIds.length === 0) {
      return;
    }

    // 存在確認およびコンポーネント解決・事前検証 (全カードが墓地に実在し、Unit Condition を満たすことを確認)
    // 墓地操作（removeCardFromGrave）前に全件検証し、失敗時は墓地を一切変更しない (all-or-nothing fail-closed)
    const deploymentPlans: { card: any; compDef: any }[] = [];
    for (const cardId of selectedCardIds) {
      const location = findPhysicalCardInGrave(targetPlayer.grave, cardId);
      if (!location) {
        throw new Error(`deploySelectedCardsAsUnits: 選択されたカード (${cardId}) が墓地に存在しません (stale selection fail-closed)`);
      }
      const card = location.card;
      let targetCompDef: any;
      if (explicitCompDef !== undefined) {
        targetCompDef = explicitCompDef;
        // 明示指定されたコンポーネントの unitCondition をカードが満たしているか検証 (fail-closed)
        if (
          !matchesUnitCondition(targetCompDef, {
            cards: [card],
            face,
            zone: "field",
            componentType: "character",
          })
        ) {
          throw new Error(
            `deploySelectedCardsAsUnits: 指定コンポーネント '${explicitComponent}' のユニット条件をカード (${card.id || card.rank}) が満たしていません (fail-closed)`
          );
        }
      } else {
        // コンポーネント未指定: Unit Condition から auto-resolve
        targetCompDef = resolveComponentForUnit({
          cards: [card],
          face,
          zone: "field",
          components: context.components || [],
          componentType: "character",
        });
      }
      deploymentPlans.push({ card, compDef: targetCompDef });
    }

    // 全事前検証完了後の物理カード除去およびフィールドへのユニット配置
    for (let i = 0; i < deploymentPlans.length; i++) {
      const { card, compDef: unitCompDef } = deploymentPlans[i];
      const cardId = card.id;
      const removedCard = GraveTopCoordinator.removeCardFromGrave(
        targetPlayer,
        cardId,
        context.state,
        targetPlayerKey,
        context.logRecorder
      );

      const newUnit = buildFieldUnitFromComponent({
        componentId: unitCompDef.id,
        playerKey: targetPlayerKey,
        card: removedCard,
        face,
        state,
        components: context.components,
        stateVersion: context.state.stateVersion || 1,
        turnCount: context.state.turnCount ?? 1,
        disambiguator: i,
      });

      targetPlayer.field.push(newUnit);

      // cardMoved イベントを発行 (from: grave, to: field)
      const event = {
        type: "cardMoved",
        payload: {
          card: removedCard,
          fromZone: "grave",
          toZone: "field",
          playerKey: targetPlayerKey,
          targetUnitId: newUnit.unitId,
          cause: {
            type: "effect",
            command: "deploySelectedCardsAsUnits",
            actionId: context.currentAction?.id || context.currentRequest?.actionId,
            requestId: context.currentRequest?.id,
          },
        },
      };
      effectInterpreter.dispatchEvent(event, context);
    }
  };
}

/**
 * mountUnit: ユニットの上にカードを重ねて装備する（装備兵化）
 */
export function mountUnitHandler(effectInterpreter: EffectInterpreter): CommandHandler {
  return (args, context) => {
    const { target, card } = args;
    const player = context.state.players[context.playerKey];
    if (!player) throw new Error(`プレイヤーが見つかりません: ${context.playerKey}`);

    let targetUnit: any = undefined;
    let targetUnitId: string | undefined = undefined;

    if (typeof target === "string" && target.startsWith("selection.")) {
      const selId = target.replace("selection.", "");
      const selected = context.selections?.[selId];
      if (Array.isArray(selected) && selected.length > 0) {
        targetUnitId = typeof selected[0] === "string" ? selected[0] : selected[0]?.unitId;
      }
    }
    if (!targetUnitId && context.targetComponent) {
      targetUnit = context.targetComponent;
      targetUnitId = targetUnit.unitId;
    }
    if (!targetUnitId && context.targetUnitId) {
      targetUnitId = context.targetUnitId;
    }

    if (!targetUnit && targetUnitId) {
      targetUnit = player.field?.find((u: any) => u.unitId === targetUnitId);
    }

    if (!targetUnit) return;

    let mountCard: any = undefined;
    if (typeof card === "string" && card.startsWith("selection.")) {
      const selId = card.replace("selection.", "");
      const selected = context.selections?.[selId];
      if (Array.isArray(selected) && selected.length > 0) {
        const val = selected[0];
        mountCard = typeof val === "string" ? player.hand?.find((c: any) => c.id === val) : val;
      }
    }
    if (!mountCard && (card === "key" || card === "keyCard" || context.keyCard)) {
      mountCard = context.keyCard;
    }

    if (!mountCard) return;

    if (Array.isArray(player.hand)) {
      player.hand = player.hand.filter((c: any) => c.id !== mountCard.id);
    }

    if (!Array.isArray(targetUnit.cards)) {
      targetUnit.cards = [];
    }
    targetUnit.cards.push(mountCard);

    const armedDef = context.components?.find((c: any) => c.id === "character.armedSoldier");
    targetUnit.kind = armedDef?.display?.kind || armedDef?.name || "装備兵";
    targetUnit.componentId = "character.armedSoldier";

    if (mountCard.rank === "A" || String(mountCard.rank).toUpperCase() === "A") {
      if (!targetUnit.labels) targetUnit.labels = [];
      if (!targetUnit.labels.includes("速攻") && !targetUnit.labels.includes("haste")) {
        targetUnit.labels.push("速攻");
      }
    }

    const event = {
      type: "cardMoved",
      payload: {
        card: mountCard,
        fromZone: "hand",
        toZone: "field",
        playerKey: context.playerKey,
        targetUnitId: targetUnit.unitId,
        cause: { type: "effect", command: "mountUnit" },
      },
    };
    effectInterpreter.dispatchEvent(event, context);
  };
}


/**
 * removeFog: フォグの削除
 */
export function removeFogHandler(): CommandHandler {
  return (args, context) => {
    const { component, target } = args;
    const player = context.state.players[context.playerKey];
    if (!player) throw new Error(`プレイヤーが見つかりません: ${context.playerKey}`);

    const targetUnitId = target === "target" && context.targetComponent
      ? context.targetComponent.unitId
      : target;

    player.fog = player.fog.filter((f: any) => {
      const matchComponent = f.componentId === component;
      const matchTarget = targetUnitId ? f.bindings.target === targetUnitId : true;
      return !(matchComponent && matchTarget);
    });
  };
}

/**
 * moveToGraveyard: ユニットを墓地へ移動 (cardMoved イベントを発行)
 */
export function moveToGraveyardHandler(effectInterpreter: EffectInterpreter): CommandHandler {
  return (args, context) => {
    const { target, resultId } = args;
    if (target !== "target") {
      throw new Error(`moveToGraveyard: 未対応の target です: ${JSON.stringify(target)} (fail-closed)`);
    }
    const targetUnit = context.targetComponent;
    if (!targetUnit) {
      if (resultId && typeof resultId === "string") {
        if (!context.results) context.results = {};
        context.results[resultId] = false;
      }
      return;
    }

    // targetUnit が存在するプレイヤーを特定
    let ownerPlayerKey: string | null = null;
    let foundCount = 0;
    for (const [pKey, p] of Object.entries<any>(context.state.players || {})) {
      if (p.field && Array.isArray(p.field)) {
        const matches = p.field.filter((u: any) => u.unitId === targetUnit.unitId);
        foundCount += matches.length;
        if (matches.length > 0) {
          ownerPlayerKey = pKey;
        }
      }
    }

    if (foundCount > 1) {
      throw new Error(`重複するunitIdがフィールド上で検出されました: ${targetUnit.unitId} (count: ${foundCount})`);
    }

    if (foundCount === 0 || !ownerPlayerKey) {
      if (resultId && typeof resultId === "string") {
        if (!context.results) context.results = {};
        context.results[resultId] = false;
      }
      return;
    }

    const player = context.state.players[ownerPlayerKey];
    if (!player) throw new Error(`プレイヤーが見つかりません: ${ownerPlayerKey}`);

    // フィールドから除外
    if (player.field) {
      player.field = player.field.filter((u: any) => u.unitId !== targetUnit.unitId);
    }

    // 墓地へ追加 (GraveTopCoordinator経由でTOP状態およびPending選択を管理)
    GraveTopCoordinator.addUnitToGrave(
      player,
      targetUnit,
      context.state,
      ownerPlayerKey,
      context.logRecorder
    );

    if (resultId && typeof resultId === "string") {
      if (!context.results) context.results = {};
      context.results[resultId] = true;
    }

    // 各カードについて cardMoved イベントを発行
    if (targetUnit.cards && Array.isArray(targetUnit.cards)) {
      const charType = getCharacterType(targetUnit, context?.components);
      for (const card of targetUnit.cards) {
        const event = {
          type: "cardMoved",
          payload: {
            card: card,
            fromZone: "field",
            toZone: "grave",
            playerKey: ownerPlayerKey,
            cause: { type: "action", actionId: context.currentAction?.id || context.currentRequest?.actionId },
            characterType: charType || undefined,
          }
        };
        effectInterpreter.dispatchEvent(event, context);
      }
    }
  };
}

/**
 * drawFromLife: ライフの上からカードを指定枚数手札へ引く (汎用ドロー)
 */
export function drawFromLifeHandler(
  expressionEvaluator: ExpressionEvaluator,
  effectInterpreter: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    let targetPlayerKey = context.playerKey;
    if (args.target) {
      const resolvedTarget = expressionEvaluator.resolveBindingValue(args.target, context);
      if (typeof resolvedTarget === "string" && context.state.players?.[resolvedTarget]) {
        targetPlayerKey = resolvedTarget;
      }
    }

    const player = context.state.players[targetPlayerKey];
    if (!player) return;

    if (!player.life) player.life = [];
    if (!player.hand) player.hand = [];

    const currentLifeCount = player.life.length;
    let baseAmount = args.amount !== undefined ? args.amount : 1;
    let resolvedAmount = expressionEvaluator.resolveBindingValue(baseAmount, context);
    if (typeof resolvedAmount !== "number" || resolvedAmount <= 0) return;

    // 条件付き枚数判定 (解決時のライフ枚数を基準)
    if (args.whenLifeAtMost && typeof args.whenLifeAtMost.count === "number") {
      if (currentLifeCount <= args.whenLifeAtMost.count) {
        resolvedAmount = args.whenLifeAtMost.amount;
      }
    }

    const drawCount = Math.min(resolvedAmount, currentLifeCount);
    for (let i = 0; i < drawCount; i++) {
      const card = player.life.shift();
      if (!card) break;

      player.hand.push(card);

      const event = {
        type: "cardMoved",
        payload: {
          card,
          fromZone: "life",
          toZone: "hand",
          playerKey: targetPlayerKey,
          cause: {
            type: "action",
            actionId: context.currentAction?.id || context.currentRequest?.actionId,
          },
        },
      };
      effectInterpreter.dispatchEvent(event, context);
    }
  };
}

/**
 * discardCards: 指定されたカード群（手札等）を墓地へ送る
 */
export function discardCardsHandler(
  expressionEvaluator: ExpressionEvaluator,
  effectInterpreter: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const { player: targetPlayer = "self", cards, cause = "action" } = args;
    const playerKey = resolveEffectPlayerKey(targetPlayer, context);
    const player = context.state.players[playerKey];
    if (!player || !Array.isArray(player.hand)) return;

    const resolvedCardIds: string[] = expressionEvaluator.resolveBindingValue(cards, context) || [];
    // Rule 5.4.4: 選択結果が空配列 [] (例: 空手札での選択スキップ) の場合は正常 No-op
    if (Array.isArray(resolvedCardIds) && resolvedCardIds.length === 0) {
      return;
    }
    if (!Array.isArray(resolvedCardIds) || resolvedCardIds.length === 0) {
      return;
    }

    // 対象手札カードの存在および重複の厳格な fail-closed 検証
    const handCardIds = player.hand.map((c: any) => c?.id);
    for (const cardId of resolvedCardIds) {
      const matchCount = handCardIds.filter((id: string) => id === cardId).length;
      if (matchCount === 0) {
        throw new Error(`discardCards: 指定されたカード (${cardId}) が手札に見つかりません (fail-closed)`);
      }
      if (matchCount > 1) {
        throw new Error(`discardCards: 手札に重複するカードIDが存在します: ${cardId} (fail-closed)`);
      }
    }

    if (!Array.isArray(player.grave)) player.grave = [];

    const discarded: any[] = [];
    player.hand = player.hand.filter((c: any) => {
      if (resolvedCardIds.includes(c.id)) {
        if (!c || typeof c !== "object" || c.unitId || Array.isArray(c.cards) || c.kind) {
          throw new Error("discardCards: 破棄対象カードが不正なエントリまたはUnit wrapperです (fail-closed)");
        }
        discarded.push(c);
        return false;
      }
      return true;
    });

    if (discarded.length !== resolvedCardIds.length) {
      throw new Error("discardCards: 破棄対象カードの件数が一致しません (fail-closed)");
    }

    for (const card of discarded) {
      effectInterpreter.dispatchEvent(
        {
          type: "cardMoved",
          payload: {
            card,
            fromZone: "hand",
            toZone: "grave",
            playerKey,
            cause: typeof cause === "string" ? cause : { type: "action", actionId: context.currentAction?.id },
          },
        },
        context
      );
      GraveTopCoordinator.addCardToGrave(
        player,
        card,
        context.state,
        playerKey,
        context.logRecorder
      );
    }
  };
}

/**
 * setAllUnitState: 指定領域のすべてのユニットの状態 (state: charge / drive) を一括更新
 */
export function setAllUnitStateHandler(
  expressionEvaluator: ExpressionEvaluator,
  effectInterpreter: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const { relation = "self", zone = "field", componentType = "character", state: targetState } = args;
    if (!targetState) return;

    let targetPlayerKey = context.playerKey;
    if (relation === "opponent") {
      targetPlayerKey = getOpponentPlayerKey(context.playerKey, context.state);
    }

    const player = context.state.players[targetPlayerKey];
    if (!player) return;

    const units = player[zone];
    if (!Array.isArray(units)) return;

    const components = context.components || [];

    for (const unit of units) {
      if (componentType === "character") {
        const isChar = isCharacterComponent(unit, components);
        if (!isChar) continue;
      } else if (componentType === "soldier" || componentType === "character.soldier") {
        if (!isSoldierType(unit, components)) continue;
      } else if (componentType === "bulwark" || componentType === "character.bulwark") {
        if (!isBulwarkType(unit, components)) continue;
      } else if (unit.componentId !== componentType) {
        continue;
      }

      if (unit.state !== targetState) {
        const prevState = unit.state;
        unit.state = targetState;
        const event = {
          type: "unitStateChanged",
          payload: {
            unitId: unit.unitId,
            fromState: prevState,
            toState: targetState,
            playerKey: targetPlayerKey,
          },
        };
        effectInterpreter.dispatchEvent(event, context);
      }
    }
  };
}

/**
 * takeUntilLegacyCard: Joker,A,J,Q,Kが出るまでライフをめくる
 */
export function takeUntilLegacyCardHandler(): CommandHandler {
  return (args, context) => {
    const player = context.state.players[context.playerKey];
    if (!player) throw new Error(`プレイヤーが見つかりません: ${context.playerKey}`);

    const legacyRanks = ["Joker", "A", "J", "Q", "K"];

    if (!player.life) {
      player.life = [];
    }
    if (!player.hand) {
      player.hand = [];
    }
    if (!player.grave) {
      player.grave = [];
    }

    // ライフの上から1枚ずつめくる
    while (player.life.length > 0) {
      const card = player.life.shift();
      if (!card) break;

      if (legacyRanks.includes(card.rank)) {
        // Joker,A,J,Q,K が出たら手札に加えて終了
        player.hand.push(card);
        break;
      } else {
        // 違えば墓地に送る
        const unit = {
          unitId: (() => {
            const existing = new Set<string>();
            const players = context.state?.players || {};
            for (const pKey of Object.keys(players)) {
              const p = players[pKey];
              if (!p) continue;
              for (const u of p.field || []) {
                if (u && typeof u.unitId === "string") existing.add(u.unitId);
              }
              for (const u of p.grave || []) {
                if (u && typeof u.unitId === "string") existing.add(u.unitId);
              }
              for (const u of p.trumps || []) {
                if (u && typeof u.unitId === "string") existing.add(u.unitId);
              }
            }
            const requestId =
              context.currentRequest?.id ||
              (context.currentRequest as any)?.requestId ||
              `seq-${context.state?.nextRequestSeq ?? 0}`;
            const stateVer = context.state?.stateVersion ?? context.state?.version ?? 1;
            const baseId = `unit-grave-${context.playerKey}-${requestId}-v${stateVer}-${card.id}`;
            let candidate = baseId;
            let dup = 2;
            while (existing.has(candidate)) {
              candidate = `${baseId}#${dup}`;
              dup++;
            }
            return candidate;
          })(),
          kind: "一般兵",
          cards: [card],
          labels: []
        };
        GraveTopCoordinator.addUnitToGrave(
          player,
          unit,
          context.state,
          context.playerKey,
          context.logRecorder
        );
      }
    }
  };
}

/**
 * dealDamage: プレイヤーへダメージを与える (cardMoved イベントを発行)
 */
export function dealDamageHandler(
  expressionEvaluator: ExpressionEvaluator,
  abilityEvaluator: AbilityEvaluator,
  effectInterpreter: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const { target, amount } = args;
    const player = context.state.players[context.playerKey];
    if (!player) throw new Error(`プレイヤーが見つかりません: ${context.playerKey}`);

    // 対象プレイヤーのキーを解決（知らない言葉や書き忘れを、対戦相手と読まない）
    const resolvedTarget = expressionEvaluator.resolveBindingValue(target, context);
    if (typeof resolvedTarget !== "string" || resolvedTarget === "") {
      throw new Error(`dealDamage: target のプレイヤーが決まりません: ${JSON.stringify(target)} (fail-closed)`);
    }
    const targetPlayerKey = resolveEffectPlayerKey(resolvedTarget, context);

    const damageContext = { ...context, targetPlayerKey };

    // 要塞などのダメージ無効化常在能力の適用チェック
    if (abilityEvaluator.shouldPreventDamage(damageContext)) {
      return;
    }

    const resolvedAmount = expressionEvaluator.resolveBindingValue(amount, damageContext);
    if (typeof resolvedAmount !== "number" || Number.isNaN(resolvedAmount)) {
      throw new Error(`dealDamage: amount が数ではありません: ${JSON.stringify(amount)} (fail-closed)`);
    }
    if (resolvedAmount <= 0) {
      return;
    }

    const targetPlayer = context.state.players[targetPlayerKey];
    if (!targetPlayer) throw new Error(`対象プレイヤーが見つかりません: ${targetPlayerKey}`);

    if (!targetPlayer.life) {
      targetPlayer.life = [];
    }
    if (!targetPlayer.grave) {
      targetPlayer.grave = [];
    }

    // ライフの上から resolvedAmount 枚数を墓地へ移動
    const damageAmount = Math.min(resolvedAmount, targetPlayer.life.length);
    const damageCards: any[] = [];
    for (let i = 0; i < damageAmount; i++) {
      const card = targetPlayer.life.shift();
      if (!card) break;
      damageCards.push(card);
    }

    if (damageCards.length > 0) {
      GraveTopCoordinator.addDamageBatchToGrave(
        targetPlayer,
        damageCards,
        context.state,
        targetPlayerKey,
        context.currentRequest?.id,
        context.logRecorder,
        effectInterpreter,
        damageContext
      );
    }
  };
}

/**
 * cancelRequest: 指定されたリクエストをキャンセルし、ステージから即座に取り除く
 */
export function cancelRequestHandler(
  expressionEvaluator: ExpressionEvaluator,
  effectInterpreter?: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const { target } = args;
    const requestId = expressionEvaluator.resolveBindingValue(target, context);
    if (!requestId) {
      throw new Error("キャンセル対象のリクエストIDが解決できません。");
    }

    cancelStageRequest(requestId, context, effectInterpreter);
  };
}

/**
 * cleanupBattleState: 戦闘キャンセル時などにフィールド上のユニットに残存する一時的な battle 状態をクリーンアップする
 */
export function cleanupBattleStateHandler(): CommandHandler {
  return (_args, context) => {
    cleanupTransientBattleState(context.state);
  };
}

/**
 * replaceRequestTarget: 対象リクエストのターゲットを差し替える
 */
export function replaceRequestTargetHandler(
  expressionEvaluator: ExpressionEvaluator,
  effectInterpreter?: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const { request, selection } = args;

    let targetReq = context.targetRequest;
    if (!targetReq && request) {
      const reqId = expressionEvaluator.resolveBindingValue(request, context);
      targetReq = (context.state.stage?.requests || []).find(
        (r: any) => r.id === reqId || r.id === request
      );
    }

    if (!targetReq) {
      throw new Error("replaceRequestTarget: 変更対象のリクエストが見つかりません。");
    }

    const hasSelection = context.selections && selection in context.selections;
    const rawSelection = hasSelection
      ? context.selections[selection]
      : expressionEvaluator.resolveBindingValue(selection, context);

    // 候補0件等の場合、selectionはnull/undefined -> no-op
    if (rawSelection === null || rawSelection === undefined) {
      return;
    }

    const targetSelection: TargetSelection = Array.isArray(rawSelection)
      ? rawSelection[0]
      : rawSelection;

    const replaceResult = ActionTargetService.replaceTarget(
      targetReq,
      targetSelection,
      context.state,
      context.components || [],
      args.targetDefinitionId,
      context.actions || []
    );

    if (replaceResult.changed) {
      const logRecorder =
        context.logRecorder || (effectInterpreter as any)?.registry?.logRecorder;
      if (logRecorder) {
        logRecorder.record({
          type: "request.target.changed",
          stateVersion: context.state.stateVersion ?? context.state.version ?? 1,
          requestId: targetReq.id,
          actionRef: targetReq.actionId,
          controller: targetReq.controller,
          targetDefinitionId: replaceResult.targetDefinitionId,
          previousTarget: replaceResult.previousTarget,
          newTarget: replaceResult.newTarget,
          cause: {
            actionId: context.currentAction?.id,
            requestId: context.currentRequest?.id,
          },
        });
      }
    }
  };
}




/**
 * toggleUnitState: 対象ユニットのチャージ/ドライブ状態をトグルする
 */
export function toggleUnitStateHandler(
  expressionEvaluator: ExpressionEvaluator,
  effectInterpreter: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const { target } = args;
    let targetUnit = context.targetComponent;

    if (!targetUnit && target) {
      const resolvedTargetId = expressionEvaluator.resolveBindingValue(target, context);
      if (resolvedTargetId) {
        for (const pKey of Object.keys(context.state.players)) {
          const player = context.state.players[pKey];
          if (player.field) {
            const u = player.field.find((unit: any) => unit.unitId === resolvedTargetId);
            if (u) {
              targetUnit = u;
              break;
            }
          }
        }
      }
    }

    if (!targetUnit) {
      throw new Error("トグル対象のユニットが見つかりません。");
    }

    const oldState = targetUnit.state;
    if (oldState !== "charge" && oldState !== "drive") {
      throw new Error(`トグルできない状態です。期待: charge または drive, 実際: ${oldState}`);
    }

    const newState = oldState === "charge" ? "drive" : "charge";
    targetUnit.state = newState;

    // イベント発行 (unitStateChanged)
    const event = {
      type: "unitStateChanged",
      payload: {
        unitId: targetUnit.unitId,
        fromState: oldState,
        toState: newState,
        playerKey: context.playerKey,
        cause: { type: "effect", command: "toggleUnitState" },
      },
    };
    effectInterpreter.dispatchEvent(event, context);
  };
}

/**
 * cleanupFogs: 全プレイヤーのフォグ領域を走査し、フォグコンポーネントに該当するフォグをすべて各々の墓地へ移動する
 */
export function cleanupFogsHandler(effectInterpreter: EffectInterpreter): CommandHandler {
  return (args, context) => {
    const state = context.state;
    if (!state || !state.players) return;

    const turnPlayer = (state.turnPlayer && state.players[state.turnPlayer])
      ? state.turnPlayer
      : Object.keys(state.players)[0];
    const orderedPlayerKeys = [
      turnPlayer,
      ...Object.keys(state.players).filter((k) => k !== turnPlayer),
    ];

    // 1. 全プレイヤーの移動対象カードを確定・事前検証する
    interface FogPlayerPlan {
      playerKey: string;
      removedFogs: any[];
      fogUnits: any[];
    }
    const plans: FogPlayerPlan[] = [];

    for (const playerKey of orderedPlayerKeys) {
      const player = state.players[playerKey];
      if (!player) continue;

      if (!player.fog) {
        player.fog = [];
        continue;
      }

      const removedFogs: any[] = [];
      player.fog = player.fog.filter((f: any) => {
        const compId = f.componentId;
        const compDef = context.components?.find((c: any) => c.id === compId);

        const isFog = compDef
          ? compDef.type === "fog"
          : compId?.startsWith("fog.");

        if (isFog) {
          removedFogs.push(f);
        }
        return !isFog;
      });

      if (removedFogs.length > 0) {
        const fogUnits = removedFogs.map((fog: any) => {
          const fogCards = Array.isArray(fog.cards) && fog.cards.length > 0
            ? fog.cards
            : (fog.card ? [fog.card] : []);

          return {
            unitId: fog.fogId,
            kind: "フォグ",
            componentId: fog.componentId,
            cards: fogCards,
            labels: [],
          };
        });

        plans.push({
          playerKey,
          removedFogs,
          fogUnits,
        });
      }
    }

    if (plans.length === 0) {
      return;
    }

    // 2. 全Fogを除去し、全対象カードを各プレイヤーの墓地へ移動する。
    // 3. 墓地TOPおよび選択Pendingを整合させる。
    // ※ GraveTopCoordinator.addUnitsBatchToGrave に skipCardMoved: true を指定することで、
    //    全プレイヤーの墓地追加とPending整合が完了するまでイベント発行を保留し、中間状態でのイベント発火を防止する。
    for (const plan of plans) {
      const player = state.players[plan.playerKey];
      if (!player.grave) {
        player.grave = [];
      }

      GraveTopCoordinator.addUnitsBatchToGrave(
        player,
        plan.fogUnits,
        context.state,
        plan.playerKey,
        context.logRecorder,
        effectInterpreter,
        context,
        {
          fromZone: "fog",
          skipCardMoved: true, // 全プレイヤーの移動完了後に一括イベント発行
        }
      );
    }

    // 4. 全移動完了後にカード移動・Fog除去イベントを発行する
    // この時点で、全プレイヤーのFog領域は空であり、かつ全対象カードが各自の墓地に格納されているため、
    // いかなるイベントリスナーや誘発条件も完全な同時移動後の状態を参照できる。
    for (const plan of plans) {
      // (a) 各カードについて cardMoved イベントを発行
      for (const unit of plan.fogUnits) {
        if (Array.isArray(unit.cards)) {
          for (const card of unit.cards) {
            effectInterpreter.dispatchEvent(
              {
                type: "cardMoved",
                payload: {
                  card,
                  fromZone: "fog",
                  toZone: "grave",
                  playerKey: plan.playerKey,
                  cause: {
                    type: "action",
                    actionId: context.currentAction?.id || context.currentRequest?.actionId,
                  },
                  characterType: unit.componentId,
                },
              },
              context
            );
          }
        }
      }

      // (b) 各除去されたフォグについて fogRemoved イベントを発行
      for (const fog of plan.removedFogs) {
        const fogCards = Array.isArray(fog.cards) && fog.cards.length > 0
          ? fog.cards
          : (fog.card ? [fog.card] : []);

        const fogEvent = {
          type: "fogRemoved",
          payload: {
            fogId: fog.fogId,
            componentId: fog.componentId,
            card: fog.card || (fogCards.length === 1 ? fogCards[0] : undefined),
            cards: fog.cards || fogCards,
            fromZone: "fog",
            toZone: "grave",
            playerKey: plan.playerKey, // owner
          },
        };
        effectInterpreter.dispatchEvent(fogEvent, context);
      }
    }
  };
}

/**
 * endTurn: ターン交代とチャンス移行を行う
 */
export function endTurnHandler(): CommandHandler {
  return (args, context) => {
    TurnManager.endTurn(context.state, context);
  };
}


/**
 * startAttack: アタックを宣言し、戦闘状態 (state.combat) を作成する
 */
export function startAttackHandler(
  expressionEvaluator: ExpressionEvaluator,
  effectInterpreter: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const { target, attackers, defender } = args;
    const state = context.state;

    // ディフェンダープレイヤーの解決（指定がない場合や "opponent" の場合は対戦相手を自動解決）
    let defenderPlayerKey: string | undefined = undefined;
    if (defender === "opponent" || !defender) {
      defenderPlayerKey = getOpponentPlayerKey(context.playerKey, state);
    } else if (defender === "targetPlayer" && context.targetPlayerKey) {
      defenderPlayerKey = context.targetPlayerKey;
    } else {
      defenderPlayerKey = expressionEvaluator.resolveBindingValue(defender, context) || getOpponentPlayerKey(context.playerKey, state);
    }

    if (!defenderPlayerKey || !state.players[defenderPlayerKey]) {
      throw new Error(`ディフェンダーとなるプレイヤーが見つかりません: ${defenderPlayerKey}`);
    }

    // アタッカーユニット群の解決
    let attackerUnits: any[] = [];
    if (attackers !== undefined) {
      const resolved = expressionEvaluator.resolveBindingValue(attackers, context);
      if (Array.isArray(resolved)) {
        const player = state.players[context.playerKey];
        for (const val of resolved) {
          const unitId = typeof val === "string" ? val : val?.unitId;
          const u = player?.field?.find((unit: any) => unit.unitId === unitId);
          if (u) attackerUnits.push(u);
        }
      }
    } else if (context.targetComponent) {
      attackerUnits.push(context.targetComponent);
    } else if (target) {
      const resolvedTargetId = expressionEvaluator.resolveBindingValue(target, context);
      if (resolvedTargetId) {
        const player = state.players[context.playerKey];
        if (player && player.field) {
          const u = player.field.find((unit: any) => unit.unitId === resolvedTargetId);
          if (u) attackerUnits.push(u);
        }
      }
    }

    // 0体アタックの場合は何もせず正常終了（戦闘状態をセットしない）
    if (attackerUnits.length === 0) {
      return;
    }

    const player = state.players[context.playerKey];

    for (const attackerUnit of attackerUnits) {
      // 1. アタッカーが実行プレイヤーの field に存在することの確認
      const exists = player?.field?.some((u: any) => u.unitId === attackerUnit.unitId);
      if (!exists) {
        throw new Error(`アタッカー (${attackerUnit.unitId}) は自分のフィールドに存在するユニットである必要があります。`);
      }

      // 2. アタッカーが character component であることの確認
      if (!isCharacterComponent(attackerUnit, context.components)) {
        throw new Error(`アタッカー (${attackerUnit.unitId}) はキャラクターである必要があります。`);
      }

      // 3. アタッカーが攻撃可能状態であることの確認 (チャージ状態)
      if (attackerUnit.state !== "charge") {
        throw new Error(`ドライブ状態のキャラクターはアタッカーに指定できません。現在: ${attackerUnit.state}`);
      }

      // 4. アタッカーが「攻撃」ラベルを保持していることの確認
      if (!hasUnitLabel(attackerUnit, "攻撃", context.components)) {
        throw new Error(`攻撃ラベルを持たないキャラクターはアタッカーに指定できません。 (${attackerUnit.unitId})`);
      }

      // アタッカーユニットに戦闘一時情報を記録
      attackerUnit.battle = {
        role: "attacker",
        targetPlayerKey: defenderPlayerKey,
      };

      // アタッカーをドライブ状態に移行する
      const oldState = attackerUnit.state;
      attackerUnit.state = "drive";

      // イベント発行 (unitStateChanged)
      const event = {
        type: "unitStateChanged",
        payload: {
          unitId: attackerUnit.unitId,
          fromState: oldState,
          toState: "drive",
          playerKey: context.playerKey,
          cause: { type: "effect", command: "startAttack" },
        },
      };
      effectInterpreter.dispatchEvent(event, context);
    }
  };
}

/**
 * declareBlock: ブロックを宣言し、ブロッカーに戦闘一時情報を記録する
 */
export function declareBlockHandler(
  expressionEvaluator: ExpressionEvaluator,
  effectInterpreter: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const state = context.state;
    const { assignments: rawAssignments, blocker } = args;

    let assignments: any[] = [];
    if (rawAssignments !== undefined) {
      const resolved = expressionEvaluator.resolveBindingValue(rawAssignments, context);
      if (Array.isArray(resolved)) {
        assignments = resolved;
      }
    } else if (context.selections?.blocks) {
      assignments = context.selections.blocks;
    }

    // 防御側プレイヤー (defender) と攻撃側プレイヤー (attacker) の特定
    const defenderPlayerKey = state.nonTurnPlayer || (state.turnPlayer ? getOpponentPlayerKey(state.turnPlayer, state) : (context.playerKey === "p1" ? "p2" : "p1"));
    const defenderPlayer = state.players[defenderPlayerKey];
    const attackerPlayerKey = getOpponentPlayerKey(defenderPlayerKey, state);
    const attackerPlayer = state.players[attackerPlayerKey];

    const singleBlocker = context.targetComponent || (typeof blocker === "string" ? expressionEvaluator.resolveBindingValue(blocker, context) : blocker);
    if (singleBlocker) {
      const singleId = singleBlocker.unitId || singleBlocker;
      const attacker = attackerPlayer?.field?.find((u: any) => u.battle?.role === "attacker");
      if (attacker) {
        assignments = [{ sourceUnitId: attacker.unitId, selectedUnitIds: [singleId] }];
      }
    }

    const usedBlockerIds = new Set<string>();

    for (const assignment of assignments) {
      const { sourceUnitId, selectedUnitIds } = assignment;
      if (!selectedUnitIds || selectedUnitIds.length === 0) {
        continue;
      }

      // 相手アタッカーの存在確認
      const attackerUnit = attackerPlayer?.field?.find((u: any) => u.unitId === sourceUnitId);
      if (!attackerUnit || attackerUnit.battle?.role !== "attacker") {
        throw new Error(`ブロック対象のアタッカーが見つかりません: ${sourceUnitId}`);
      }

      const blockerUnits: any[] = [];
      for (const blockerId of selectedUnitIds) {
        if (usedBlockerIds.has(blockerId)) {
          throw new Error(`同一ブロッカーが重複して割り当てられています: ${blockerId}`);
        }
        usedBlockerIds.add(blockerId);

        const unit = defenderPlayer?.field?.find((u: any) => u.unitId === blockerId);
        if (!unit) {
          throw new Error(`ブロッカーは自分のフィールドに存在するユニットである必要があります。 (${blockerId})`);
        }

        if (unit.state !== "charge") {
          throw new Error(`ドライブ状態のキャラクターはブロッカーに指定できません。現在: ${unit.state}`);
        }

        if (!isLegalBlockerCandidate(unit, context.components)) {
          throw new Error(`防御ラベルを持たないキャラクターはブロッカーに指定できません。`);
        }

        blockerUnits.push(unit);
      }

      // 複数ブロッカーの場合、全員が soldier タイプであることを検証
      if (blockerUnits.length >= 2) {
        const allSoldiers = blockerUnits.every((u) => isSoldierType(u, context.components));
        if (!allSoldiers) {
          throw new Error(`1アタッカーに対する複数ブロックは全員兵士タイプである必要があります。`);
        }
      }

      // 各ブロッカーに戦闘情報を設定（※ブロッカーはdrive化せずcharge状態を維持）
      for (const blockerUnit of blockerUnits) {
        blockerUnit.battle = {
          role: "blocker",
          blocksUnitId: sourceUnitId,
        };
      }
    }
  };
}

export type { MoveUnitMetadata } from "./unitMovementUtils";
export { moveUnitToGraveyard, moveUnitToHand, resolveUniqueFieldUnitById } from "./unitMovementUtils";

/**
 * judgeDamage: 全アタッカーおよびブロッカーの戦闘を判定し、直接ダメージおよび敗北ユニットの墓地移動を行う
 * （アタッカー0体の場合は no-op で正常終了）
 */
export function judgeDamageHandler(
  abilityEvaluator: AbilityEvaluator,
  effectInterpreter: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    // 1. Calculate Phase: effect-time 盤面を基準に全戦闘結果を確定
    const damageJudgeResult = calculateDamageJudge(context, abilityEvaluator);

    // 2. ActionRequest に解決結果 (DamageJudgeResult) を保持
    if (context.currentRequest) {
      context.currentRequest.result = {
        ...context.currentRequest.result,
        damageJudge: damageJudgeResult,
      };
    }

    // 3. Apply Phase: 確定結果を盤面に適用（直接ダメージ、墓地移動、battle cleanup）
    applyDamageJudgeResult(damageJudgeResult, context, effectInterpreter);
  };
}

function resolveSelectionCard(cardRef: any, selections?: Record<string, any>): any {
  if (typeof cardRef !== "string" || !selections) return cardRef;
  let key = cardRef;
  if (key.startsWith("$selections.")) {
    key = key.replace("$selections.", "");
  } else if (key.startsWith("selection.")) {
    key = key.replace("selection.", "");
  } else if (key.startsWith("$")) {
    key = key.slice(1);
  }
  if (key.endsWith("[0]")) {
    key = key.slice(0, -3);
  }
  if (selections[key] !== undefined) {
    const sel = selections[key];
    return Array.isArray(sel) ? sel[0] : sel;
  }
  return cardRef;
}

/**
 * moveCard の移動元ゾーンのカード配列を返します。未対応のゾーンは例外とします (fail-closed)。
 */
function getMoveSourceCards(player: any, zone: string): any[] | undefined {
  if (zone === "pack") return player.pack?.cards;
  if (zone === "hand") return player.hand;
  if (zone === "grave") return player.grave;
  if (zone === "life") return player.life;
  if (zone === "rare" || zone === "rareCards") return player.rareCards || [];
  throw new Error(`moveCard: 未対応の移動元ゾーンです (${zone})`);
}

/**
 * from に複数のゾーンが指定された moveCard で、対象カードがあるゾーンを1つに決めます。
 * どのゾーンにもない場合と、2つ以上のゾーンにある場合は例外とします (fail-closed)。
 */
function resolveMoveSourceZone(player: any, zones: readonly string[], cardRef: any): string {
  const cardId = typeof cardRef === "object" && cardRef !== null ? cardRef.id : cardRef;
  const matched = zones.filter((zone) => {
    const cards = getMoveSourceCards(player, zone);
    if (!Array.isArray(cards)) return false;
    return zone === "grave"
      ? findPhysicalCardInGrave(cards, cardId) !== undefined
      : cards.some((c: any) => c?.id === cardId);
  });
  if (matched.length === 0) {
    throw new Error(`moveCard: 移動元ゾーン '${zones.join(", ")}' に対象カードが見つかりません: ${cardId} (fail-closed)`);
  }
  if (matched.length > 1) {
    throw new Error(`moveCard: 対象カードが複数の移動元ゾーン '${matched.join(", ")}' に存在します: ${cardId} (fail-closed)`);
  }
  return matched[0];
}

/**
 * moveCard: カードのゾーン間移動
 * from に配列を指定すると、選択したカードがあるゾーンから移動します (例: パック開封の [pack, rare])。
 */
export function moveCardHandler(effectInterpreter?: EffectInterpreter): CommandHandler {
  return (args, context) => {
    const toZone = args.to;
    const playerKey = args.player === "opponent"
      ? getOpponentPlayerKey(context.playerKey, context.state)
      : context.playerKey;
    const player = context.state.players?.[playerKey];
    if (!player) throw new Error(`プレイヤーが見つかりません: ${playerKey}`);

    let cardToMove = resolveSelectionCard(args.card ?? args.target, context.selections);

    let fromZone = args.from;
    if (Array.isArray(fromZone)) {
      if (args.card === undefined && args.target === undefined) {
        throw new Error("moveCard: 複数の移動元ゾーンを指定する場合は、カード指定 (card/target) が必須です (fail-closed)");
      }
      if (!cardToMove) return;
      fromZone = resolveMoveSourceZone(player, fromZone, cardToMove);
    }

    const sourceCards = getMoveSourceCards(player, fromZone);
    if (!Array.isArray(sourceCards)) {
      throw new Error(`moveCard: 移動元ゾーン '${fromZone}' にカード配列が存在しません`);
    }

    if (!cardToMove) {
      if (args.card === undefined && args.target === undefined) {
        if (sourceCards.length === 0) {
          return;
        }
        if (sourceCards.length === 1) {
          cardToMove = sourceCards[0];
        } else {
          throw new Error(
            `moveCard: 移動元ゾーン '${fromZone}' に複数のカードが存在するため、明示的なカード指定 (card/target) なしに移動できません (fail-closed, 件数: ${sourceCards.length})`
          );
        }
      } else {
        return;
      }
    }

    let actualCard: any;
    if (fromZone === "grave") {
      let cardId: string;
      if (typeof cardToMove === "object" && cardToMove !== null) {
        // Unit wrapper オブジェクト自体の直接指定は拒絶 (fail-closed, 暗黙変換禁止)
        if (hasUnitWrapperProperty(cardToMove)) {
          throw new Error(
            `moveCard: 墓地内のUnit wrapperオブジェクト自身を直接移動対象に指定することはできません (fail-closed): ${JSON.stringify(cardToMove)}`
          );
        }
        if (typeof cardToMove.id !== "string" || !cardToMove.id.trim()) {
          throw new Error(`moveCard: 移動対象カードオブジェクトのIDが不正です (fail-closed)`);
        }
        cardId = cardToMove.id;
      } else if (typeof cardToMove === "string" && cardToMove.trim().length > 0) {
        cardId = cardToMove;
      } else {
        throw new Error(`moveCard: 移動対象のカード指定が不正です: ${JSON.stringify(cardToMove)} (fail-closed)`);
      }

      // Unit wrapper自体が直接移動対象として指定された場合は拒絶 (fail-closed, lightPack Test Y Contract)
      // 1) wrapper の unitId が直接 cardId として指定された場合は拒絶
      // 2) cards 配列を持たない未対応・不正形式のエントリで id が一致する場合も拒絶
      // ※ wrapper の id と内包カードの id が同一である場合 (先攻決定カード等) は、内包物理カードの正当な移動として許可
      const matchedWrapper = sourceCards.find(
        (c: any) => {
          if (!c || typeof c !== "object") return false;
          if (typeof c.unitId === "string" && c.unitId === cardId) {
            return true;
          }
          if (!isDirectCard(c) && !Array.isArray(c.cards) && c.id === cardId) {
            return true;
          }
          return false;
        }
      );
      if (matchedWrapper) {
        throw new Error(`moveCard: 墓地内のUnit wrapperまたは未対応形式のエントリは移動できません: ${cardId}`);
      }

      // 墓地内の物理カード（直接CardおよびUnit wrapper内包カード）を検索 (重複時fail-closed)
      const location = findPhysicalCardInGrave(sourceCards, cardId);
      if (!location) {
        throw new Error(`moveCard: 移動元ゾーン 'grave' に対象カードが見つかりません: ${cardId}`);
      }
      const canonicalCard = location.card;
      if (!canonicalCard || !canonicalCard.suit || !canonicalCard.rank) {
        throw new Error(`moveCard: 墓地内の対象カード形式が不正です: ${cardId}`);
      }

      // GraveTopCoordinator を通じて墓地からカードを除去し、Grave TOP 不変条件を更新
      actualCard = GraveTopCoordinator.removeCardFromGrave(
        player,
        cardId,
        context.state,
        playerKey,
        context.logRecorder
      );
    } else if (fromZone === "life") {
      const cardId = typeof cardToMove === "object" && cardToMove !== null ? (cardToMove.id ?? cardToMove.unitId) : cardToMove;
      if (typeof cardId !== "string" || !cardId.trim()) {
        throw new Error(`moveCard: 移動対象のカードIDが不正です (fail-closed)`);
      }
      actualCard = ZoneCardResolver.removeCanonicalCardById(sourceCards, cardId, "life");
    } else {
      const cardId = typeof cardToMove === "object" && cardToMove !== null ? (cardToMove.id ?? cardToMove.unitId) : cardToMove;
      const cardIdx = sourceCards.findIndex((c: any) => c && (c.id === cardId || c.unitId === cardId || c === cardToMove));
      if (cardIdx === -1) {
        throw new Error(`moveCard: 移動元ゾーン '${fromZone}' に対象カードが見つかりません: ${cardId}`);
      }
      actualCard = sourceCards.splice(cardIdx, 1)[0];
      if (fromZone === "pack" && player.pack) {
        player.pack.count = player.pack.cards?.length ?? 0;
      }
    }

    let destCards: any[] | undefined;
    if (toZone === "hand") {
      if (!Array.isArray(player.hand)) player.hand = [];
      destCards = player.hand;
    } else if (toZone === "grave") {
      if (!Array.isArray(player.grave)) player.grave = [];
      destCards = player.grave;
    } else if (toZone === "pack") {
      if (!player.pack) player.pack = { count: 0, opened: false, cards: [] };
      if (!Array.isArray(player.pack.cards)) player.pack.cards = [];
      destCards = player.pack.cards;
    } else if (toZone === "life") {
      if (!Array.isArray(player.life)) player.life = [];
      destCards = player.life;
    } else if (toZone === "rare" || toZone === "rareCards") {
      if (!Array.isArray(player.rareCards)) player.rareCards = [];
      destCards = player.rareCards;
    } else {
      throw new Error(`moveCard: 未対応の移動先ゾーンです (${toZone})`);
    }

    destCards.push(actualCard);
    if (toZone === "pack" && player.pack) {
      player.pack.count = player.pack.cards?.length ?? 0;
    }

    if (effectInterpreter) {
      effectInterpreter.dispatchEvent(
        {
          type: "cardMoved",
          payload: {
            card: actualCard,
            fromZone,
            toZone,
            playerKey,
            cause: {
              type: "effect",
              actionId: context.currentAction?.id || context.currentRequest?.actionId,
              requestId: context.currentRequest?.id,
            },
          },
        },
        context
      );
    }
  };
}

/**
 * setZoneState: ゾーンの状態プロパティを更新
 */
export function setZoneStateHandler(): CommandHandler {
  return (args, context) => {
    const { player: playerSpec = "controller", zone, property, value } = args;
    const playerKey = playerSpec === "opponent"
      ? getOpponentPlayerKey(context.playerKey, context.state)
      : context.playerKey;
    const player = context.state.players?.[playerKey];
    if (!player) throw new Error(`プレイヤーが見つかりません: ${playerKey}`);

    const targetZone = player[zone];
    if (targetZone === undefined || targetZone === null) {
      throw new Error(`setZoneState: ゾーン '${zone}' が見つかりません`);
    }

    if (typeof property !== "string" || property.includes(".")) {
      throw new Error(`setZoneState: 不正なプロパティ名です: ${property}`);
    }

    targetZone[property] = value;
  };
}

/**
 * revealCard: カードの一過性公開イベントを発行
 */
export function revealCardHandler(effectInterpreter?: EffectInterpreter): CommandHandler {
  return (args, context) => {
    let cardToReveal = resolveSelectionCard(args.card ?? args.selection ?? args.target, context.selections);
    if (!cardToReveal) {
      return;
    }

    let actualCard = cardToReveal;
    let detectedSourceZone = args.sourceZone || args.from;
    const player = context.state.players?.[context.playerKey];
    const cardId = typeof cardToReveal === "object" && cardToReveal !== null ? cardToReveal.id : cardToReveal;

    if (detectedSourceZone === "grave") {
      if (!player || !Array.isArray(player.grave)) {
        throw new Error(`revealCard: 移動元ゾーン 'grave' にカード配列が存在しません`);
      }
      if (typeof cardId !== "string" || !cardId) {
        throw new Error(`revealCard: 公開対象のカードIDが不正です`);
      }
      const location = findPhysicalCardInGrave(player.grave, cardId);
      if (!location) {
        throw new Error(`revealCard: 移動元ゾーン 'grave' に対象カードが見つかりません: ${cardId}`);
      }
      if (!location.card || !location.card.suit || !location.card.rank) {
        throw new Error(`revealCard: 墓地内の対象カード形式が不正です: ${cardId}`);
      }
      actualCard = location.card;
    } else if (detectedSourceZone === "life") {
      if (!player || !Array.isArray(player.life)) {
        throw new Error(`revealCard: 移動元ゾーン 'life' にカード配列が存在しません (fail-closed)`);
      }
      if (typeof cardId !== "string" || !cardId.trim()) {
        throw new Error(`revealCard: 公開対象のカードIDが不正です (fail-closed)`);
      }
      actualCard = ZoneCardResolver.resolveCanonicalCardById(player.life, cardId, "life");
    } else if (typeof cardToReveal === "string") {
      if (player) {
        // Generic zone resolver for known zones (life, pack, rare, hand, grave)
        const inPack = Array.isArray(player.pack?.cards) ? player.pack.cards.find((c: any) => c?.id === cardToReveal) : undefined;
        const inRare = Array.isArray(player.rareCards) ? player.rareCards.find((c: any) => c?.id === cardToReveal) : undefined;
        const inHand = Array.isArray(player.hand) ? player.hand.find((c: any) => c?.id === cardToReveal) : undefined;
        const inLife = Array.isArray(player.life) ? player.life.find((c: any) => c?.id === cardToReveal) : undefined;
        let inGraveLoc: any = undefined;
        if (!inPack && !inRare && !inHand && !inLife && Array.isArray(player.grave) && typeof cardId === "string" && cardId) {
          inGraveLoc = findPhysicalCardInGrave(player.grave, cardId);
        }

        actualCard = inPack || inRare || inHand || inLife || inGraveLoc?.card || { id: cardToReveal };
        if (!detectedSourceZone) {
          if (inLife) detectedSourceZone = "life";
          else if (inPack) detectedSourceZone = "pack";
          else if (inRare) detectedSourceZone = "rare";
          else if (inHand) detectedSourceZone = "hand";
          else if (inGraveLoc) detectedSourceZone = "grave";
        }
      }
    } else if (typeof cardToReveal === "object" && cardToReveal !== null) {
      if (!detectedSourceZone && player) {
        if (Array.isArray(player.life) && player.life.some((c: any) => c?.id === cardToReveal.id)) {
          detectedSourceZone = "life";
        } else if (Array.isArray(player.pack?.cards) && player.pack.cards.some((c: any) => c?.id === cardToReveal.id)) {
          detectedSourceZone = "pack";
        } else if (Array.isArray(player.rareCards) && player.rareCards.some((c: any) => c?.id === cardToReveal.id)) {
          detectedSourceZone = "rare";
        } else if (Array.isArray(player.hand) && player.hand.some((c: any) => c?.id === cardToReveal.id)) {
          detectedSourceZone = "hand";
        } else if (Array.isArray(player.grave) && typeof cardId === "string" && cardId) {
          const inGraveLoc = findPhysicalCardInGrave(player.grave, cardId);
          if (inGraveLoc) {
            detectedSourceZone = "grave";
            actualCard = inGraveLoc.card;
          }
        }
      }
    }

    const target = args.target || "all";
    const event = {
      type: "cardRevealed",
      payload: {
        playerKey: context.playerKey,
        target,
        card: actualCard,
        sourceZone: detectedSourceZone || "pack",
      },
    };

    if (effectInterpreter) {
      effectInterpreter.dispatchEvent(event, context);
    }
  };
}

/**
 * shuffleZone: ゾーンカードの決定論的シャッフル
 */
export function shuffleZoneHandler(effectInterpreter?: EffectInterpreter): CommandHandler {
  return (args, context) => {
    const { player: playerSpec, zone } = args;
    if (zone !== "life") {
      throw new Error(`shuffleZone: 未対応のシャッフル対象ゾーンです (${zone})。Phase 1.0 では 'life' のみサポートしています。`);
    }

    const playerKey = playerSpec === "opponent"
      ? getOpponentPlayerKey(context.playerKey, context.state)
      : (playerSpec === "controller" || playerSpec === "self" || !playerSpec ? context.playerKey : playerSpec);
    const player = context.state.players?.[playerKey];
    if (!player) throw new Error(`shuffleZone: プレイヤーが見つかりません: ${playerKey}`);

    if (!Array.isArray(player.life)) {
      throw new Error(`shuffleZone: プレイヤー '${playerKey}' のライフ配列が存在しません`);
    }

    const matchSeed = context.matchSeed;
    if (matchSeed === undefined || typeof matchSeed !== "number" || isNaN(matchSeed)) {
      throw new Error("shuffleZone: matchSeed is required for deterministic shuffle but was undefined. Fallback is prohibited.");
    }

    // 決定論的シャッフルカウンタの更新
    const counter = (context.state.runtimeShuffleCount = (context.state.runtimeShuffleCount || 0) + 1);
    const shuffleSeed = deriveRuntimeShuffleSeed(matchSeed, counter);
    const rng = new SeededRandom(shuffleSeed);

    player.life = shuffleDeterministic(player.life, rng);

    if (effectInterpreter) {
      effectInterpreter.dispatchEvent(
        {
          type: "zoneShuffled",
          payload: {
            playerKey,
            zone: "life",
            cardCount: player.life.length,
            cause: {
              type: "effect",
              actionId: context.currentAction?.id || context.currentRequest?.actionId,
              requestId: context.currentRequest?.id,
            },
          },
        },
        context
      );
    }
  };
}

/**
 * moveUnitCardsToZoneTop: ユニットの構成カードを解除し、指定ゾーン（life等）の一番上へ指定順序で移動
 */
export function moveUnitCardsToZoneTopHandler(
  expressionEvaluator: ExpressionEvaluator,
  effectInterpreter: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const { target, player, zone = "life", order } = args;

    // 1. ターゲットユニットの解決
    let targetUnit: any = context.targetComponent;
    if (target) {
      const resolvedTarget = expressionEvaluator.resolveBindingValue(target, context);
      if (typeof resolvedTarget === "string") {
        for (const p of Object.values<any>(context.state.players || {})) {
          const u = p.field?.find((unit: any) => unit.unitId === resolvedTarget);
          if (u) {
            targetUnit = u;
            break;
          }
        }
      }
    }

    if (!targetUnit) {
      throw new Error(`moveUnitCardsToZoneTop: 対象ユニットが見つかりません (target: ${JSON.stringify(target)})`);
    }

    // 2. オーナーの特定
    let ownerPlayerKey = "";
    if (player) {
      const resolvedPlayer = expressionEvaluator.resolveBindingValue(player, context);
      if (typeof resolvedPlayer === "string" && context.state.players?.[resolvedPlayer]) {
        ownerPlayerKey = resolvedPlayer;
      }
    }
    if (!ownerPlayerKey) {
      ownerPlayerKey = findUnitOwnerPlayerKey(context.state, targetUnit.unitId);
    }
    context.targetPlayerKey = ownerPlayerKey;

    const owner = context.state.players?.[ownerPlayerKey];
    if (!owner) {
      throw new Error(`moveUnitCardsToZoneTop: オーナープレイヤーが見つかりません: ${ownerPlayerKey}`);
    }

    // ユニットがオーナーの field に存在するか検証
    if (!Array.isArray(owner.field)) {
      throw new Error(`moveUnitCardsToZoneTop: オーナー (${ownerPlayerKey}) の field が配列ではありません (fail-closed)`);
    }
    const unitIndex = owner.field.findIndex((u: any) => u.unitId === targetUnit.unitId);
    if (unitIndex === -1) {
      throw new Error(`moveUnitCardsToZoneTop: ユニット (${targetUnit.unitId}) がプレイヤー (${ownerPlayerKey}) のフィールドに存在しません`);
    }

    const cards: any[] = Array.isArray(targetUnit.cards) ? targetUnit.cards : [];
    if (cards.length === 0) {
      throw new Error(`moveUnitCardsToZoneTop: ユニット (${targetUnit.unitId}) の構成カードが0枚です`);
    }

    // 3. 順序の解決と完全検証
    const resolvedOrder = expressionEvaluator.resolveBindingValue(order, context);
    if (!Array.isArray(resolvedOrder)) {
      throw new Error(`moveUnitCardsToZoneTop: 順序指定 (order) が解決できないか配列ではありません: ${JSON.stringify(order)} -> ${JSON.stringify(resolvedOrder)}`);
    }

    const candidateIds = cards.map((c) => c.id);
    validateCompleteOrder(resolvedOrder, candidateIds);

    // 4. ユニットをフィールドから除去
    owner.field.splice(unitIndex, 1);

    // 5. 順序に従ってカードを並べ替え
    const orderedCards = resolvedOrder.map((id) => {
      const c = cards.find((card) => card.id === id);
      if (!c) throw new Error(`moveUnitCardsToZoneTop: カードIDが見つかりません: ${id}`);
      return c;
    });

    // 6. 指定ゾーン（life）への挿入
    if (zone === "life") {
      if (!Array.isArray(owner.life)) {
        throw new Error(`moveUnitCardsToZoneTop: オーナー (${ownerPlayerKey}) の life が配列ではありません (fail-closed)`);
      }

      // 各カードについて cardMoved イベントを発行 (fromZone: "field", toZone: "life")
      // 裏向きで移すため cardRevealed イベントは発行しない
      for (const card of orderedCards) {
        const event = {
          type: "cardMoved",
          payload: {
            card,
            fromZone: "field",
            toZone: "life",
            playerKey: ownerPlayerKey,
          },
        };
        effectInterpreter.dispatchEvent(event, context);
      }

      // ライフのTOP (インデックス0) へ一括挿入
      // orderedCards = [A, B] -> owner.life.unshift(A, B) -> owner.life[0] は A (TOP)
      owner.life.unshift(...orderedCards);
    } else {
      throw new Error(`moveUnitCardsToZoneTop: 未対応の移動先ゾーンです: ${zone}`);
    }
  };
}

/**
 * moveUnitToHand: 対象ユニットをフィールドから手札へ移動 (Phase 3.0-G generic command handler)
 * - requiredState 指定時、unit.state が一致しない場合は Rule 5.4.4 に従い安全に no-op で終了
 * - ユニットラッパーは手札へ入れず、構成 physical cards のみをオーナー手札へ移動
 */
export function moveUnitToHandHandler(
  expressionEvaluator: ExpressionEvaluator,
  effectInterpreter: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const { target, requiredState } = args;

    // 1. ターゲットユニットIDの解決
    let targetUnitId: string | undefined;
    if (target !== undefined) {
      let resolvedTarget: any;
      if (target === "targetComponent" && context.targetComponent) {
        resolvedTarget = context.targetComponent;
      } else {
        resolvedTarget = expressionEvaluator.resolveBindingValue(target, context);
      }

      if (typeof resolvedTarget === "string" && resolvedTarget.trim().length > 0) {
        targetUnitId = resolvedTarget;
      } else if (
        resolvedTarget &&
        typeof resolvedTarget === "object" &&
        typeof resolvedTarget.unitId === "string" &&
        resolvedTarget.unitId.trim().length > 0
      ) {
        targetUnitId = resolvedTarget.unitId;
      } else {
        throw new Error(
          `moveUnitToHand: 明示的に指定された target の解決結果が不正です: target=${JSON.stringify(target)}, resolved=${JSON.stringify(resolvedTarget)} (fail-closed)`
        );
      }
    } else {
      // args.target === undefined: 既存の互換性のため context.targetComponent?.unitId を暗黙使用
      if (
        context.targetComponent?.unitId &&
        typeof context.targetComponent.unitId === "string" &&
        context.targetComponent.unitId.trim().length > 0
      ) {
        targetUnitId = context.targetComponent.unitId;
      } else {
        throw new Error("moveUnitToHand: target が未指定かつ context.targetComponent が存在しません (fail-closed)");
      }
    }

    // Canonical なユニットと所有者を state から直接解決 (クライアント渡しの target オブジェクトの state を信用しない)
    const { unit: canonicalUnit, ownerKey: ownerPlayerKey } = resolveUniqueFieldUnitById(context.state, targetUnitId);

    // 2. requiredState の検証 (Rule 5.4.4 準拠の正常 no-op)
    if (requiredState !== undefined && canonicalUnit.state !== requiredState) {
      return; // 条件不一致時は何もしない (アクション全体は失敗させない)
    }

    // 3. generic moveUnitToHand primitive の呼び出し
    moveUnitToHand(
      canonicalUnit,
      ownerPlayerKey,
      context.state,
      effectInterpreter,
      context,
      {
        cause: {
          type: "action",
          actionId: context.currentAction?.id ?? context.currentRequest?.actionId,
          requestId: context.currentRequest?.id,
        },
      }
    );
  };
}

/**
 * moveRequestKeyCardsToHand: リクエストに付属するキーカードを手札へ返却 (Phase 3.0-G generic command handler)
 * - SSOT: context.currentRequest.keyCards
 * - 事前バリデーション後にコントローラーの手札末尾へ追加
 * - cardMoved イベント (fromZone: "request", toZone: "hand") を発行
 */
export function moveRequestKeyCardsToHandHandler(
  effectInterpreter: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const request = context.currentRequest;
    if (!request) {
      throw new Error("moveRequestKeyCardsToHand: currentRequest が存在しません (fail-closed)");
    }

    if (!request.controller || typeof request.controller !== "string" || request.controller.trim().length === 0) {
      throw new Error(
        `moveRequestKeyCardsToHand: request.controller が無効または未指定です: ${JSON.stringify(request.controller)} (fail-closed)`
      );
    }

    const controllerKey = request.controller;
    const player = context.state?.players?.[controllerKey];
    if (!player) {
      throw new Error(`moveRequestKeyCardsToHand: コントローラーが見つかりません: ${controllerKey} (fail-closed)`);
    }

    if (request.keyCards === undefined) {
      throw new Error("moveRequestKeyCardsToHand: request.keyCards が未定義です (fail-closed)");
    }

    const keyCards: any[] = request.keyCards;
    if (!Array.isArray(keyCards)) {
      throw new Error("moveRequestKeyCardsToHand: request.keyCards が配列ではありません (fail-closed)");
    }

    if (keyCards.length === 0) {
      return;
    }

    // --- 事前バリデーション (all-or-nothing: 変更前に全件検証) ---
    const cardIds = new Set<string>();
    for (const card of keyCards) {
      if (!card || !card.id || typeof card.id !== "string") {
        throw new Error("moveRequestKeyCardsToHand: キーカードに有効なIDが存在しません (fail-closed)");
      }
      if (cardIds.has(card.id)) {
        throw new Error(`moveRequestKeyCardsToHand: 重複キーカードIDが存在します: ${card.id} (fail-closed)`);
      }
      cardIds.add(card.id);

      // Canonical Printed Card 検証 (fail-closed)
      if (!isCanonicalPrintedCard(card)) {
        throw new Error(`moveRequestKeyCardsToHand: キーカード (${card.id}) が Canonical Printed Card ではありません (fail-closed)`);
      }

      // 既存通常ゲームゾーンに存在していないか検証 (手札、フィールド、ライフ、墓地等に既に存在してはいけない)
      if (isCardInGameZones(card.id, context.state)) {
        throw new Error(`moveRequestKeyCardsToHand: キーカード (${card.id}) は既にゲームゾーンに存在します (fail-closed)`);
      }
    }

    if (!Array.isArray(player.hand)) {
      player.hand = [];
    }

    // キーカードを順序維持で手札末尾へ追加
    for (const card of keyCards) {
      player.hand.push(card);
    }

    // 各カードについて cardMoved イベントを発行 (fromZone: "request", toZone: "hand")
    for (const card of keyCards) {
      const event = {
        type: "cardMoved",
        payload: {
          card,
          fromZone: "request",
          toZone: "hand",
          playerKey: controllerKey,
          cause: {
            type: "action",
            actionId: request.actionId,
            requestId: request.id,
          },
        },
      };
      effectInterpreter.dispatchEvent(event, context);
    }
  };
}

/**
 * matchRequestKeyCards: 対象リクエストのキーカードと指定カードの一致判定（印刷同一カード等）を行い、
 * 結果真偽値を context.results[resultId] に格納する。
 *
 * 【Fail-Closed 契約 (Amendment 1 & 2)】
 * - resultId 欠落・不正、未知の predicate、未解決 binding、malformed な request / keyCards / card は
 *   すべて例外を throw します (false への丸め込み禁止)。
 * - 合法なカード同士を評価した結果、samePrintedCard に合致しない場合のみ context.results[resultId] = false とします。
 */
export function matchRequestKeyCardsHandler(
  expressionEvaluator: ExpressionEvaluator,
  effectInterpreter?: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    if (!args || typeof args !== "object") {
      throw new Error("matchRequestKeyCards: 引数がオブジェクトではありません");
    }

    const { request, card, predicate, resultId } = args;

    // 1. resultId の検証
    if (typeof resultId !== "string" || resultId.trim().length === 0) {
      throw new Error(
        `matchRequestKeyCards: resultId は空でない文字列である必要があります (指定値: ${JSON.stringify(resultId)})`
      );
    }

    // 2. predicate の検証
    if (predicate !== "samePrintedCard") {
      throw new Error(
        `matchRequestKeyCards: 未知またはサポートされていない predicate です: ${JSON.stringify(predicate)}`
      );
    }

    // 3. Request binding の解決 (Generic Binding Resolution)
    let targetReq: any = undefined;
    if (request === "targetRequest") {
      targetReq = context.targetRequest;
      if (!targetReq && context.currentRequest?.targets) {
        const reqTarget = context.currentRequest.targets.find((t) => t.type === "request");
        if (reqTarget && "requestId" in reqTarget && reqTarget.requestId && context.state.stage?.requests) {
          targetReq = context.state.stage.requests.find((r: any) => r.id === reqTarget.requestId);
        }
      }
    } else {
      throw new Error(
        `matchRequestKeyCards: 未知または解決できない request binding です: ${JSON.stringify(request)}`
      );
    }

    if (!targetReq || typeof targetReq !== "object") {
      throw new Error(
        `matchRequestKeyCards: targetRequest が解決できないか、不正なリクエストオブジェクトです: ${JSON.stringify(targetReq)}`
      );
    }

    // 4. targetRequest.keyCards の検証 (malformed fail-closed)
    const targetKeyCards = Array.isArray(targetReq.keyCards)
      ? targetReq.keyCards
      : ((targetReq as any).keyCard ? [(targetReq as any).keyCard] : undefined);

    if (!Array.isArray(targetKeyCards) || targetKeyCards.length === 0) {
      throw new Error(
        `matchRequestKeyCards: targetRequest に有効なキーカードが存在しません (requestId: ${targetReq.id})`
      );
    }

    for (const tkc of targetKeyCards) {
      if (!isCanonicalPrintedCard(tkc)) {
        throw new Error(
          `matchRequestKeyCards: targetRequest のキーカードが不正なカード表現です (requestId: ${targetReq.id}, card: ${JSON.stringify(tkc)})`
        );
      }
    }

    // 5. Card binding の解決 (Generic Binding Resolution)
    let sourceCard: any = undefined;
    if (card === "key") {
      sourceCard =
        context.keyCard ||
        (Array.isArray(context.keyCards) && context.keyCards.length > 0 ? context.keyCards[0] : undefined) ||
        (Array.isArray(context.currentRequest?.keyCards) && context.currentRequest.keyCards.length > 0
          ? context.currentRequest.keyCards[0]
          : undefined);
    } else {
      throw new Error(
        `matchRequestKeyCards: 未知または解決できない card binding です: ${JSON.stringify(card)}`
      );
    }

    if (!sourceCard || typeof sourceCard !== "object") {
      throw new Error(
        `matchRequestKeyCards: source card が解決できないか、不正なカードオブジェクトです: ${JSON.stringify(sourceCard)}`
      );
    }

    if (!isCanonicalPrintedCard(sourceCard)) {
      throw new Error(
        `matchRequestKeyCards: source card が不正なカード表現です: ${JSON.stringify(sourceCard)}`
      );
    }

    // 7. 合法カード同士の比較評価
    if (!context.results) {
      context.results = {};
    }

    const isMatch = targetKeyCards.some((tc: any) => isSamePrintedCard(sourceCard, tc));
    context.results[resultId] = isMatch;
  };
}

/**
 * setUnitState: 対象ユニットのチャージ/ドライブ状態を指定された状態に設定する
 */
export function setUnitStateHandler(
  expressionEvaluator: ExpressionEvaluator,
  effectInterpreter?: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const { target, state } = args;

    // Section 4: target unitId を取得
    let targetUnitId: string | undefined;
    if (context.targetComponent) {
      targetUnitId =
        typeof context.targetComponent === "string"
          ? context.targetComponent
          : context.targetComponent.unitId;
    }
    if (!targetUnitId && target) {
      const resolved = expressionEvaluator.resolveBindingValue(target, context);
      if (typeof resolved === "string") {
        targetUnitId = resolved;
      } else if (resolved && typeof resolved === "object" && resolved.unitId) {
        targetUnitId = resolved.unitId;
      }
    }

    if (!targetUnitId) {
      throw new Error("状態変更対象のユニットIDが特定できません (fail-closed)。");
    }

    // Section 4: CURRENT state.players[*].field を全走査
    const matches: Array<{ unit: any; ownerKey: string }> = [];
    for (const [pKey, player] of Object.entries<any>(context.state?.players || {})) {
      if (Array.isArray(player?.field)) {
        for (const u of player.field) {
          if (u && u.unitId === targetUnitId) {
            matches.push({ unit: u, ownerKey: pKey });
          }
        }
      }
    }

    if (matches.length === 0) {
      throw new Error(`状態変更対象のユニット '${targetUnitId}' がフィールド上に存在しません (fail-closed)。`);
    }
    if (matches.length > 1) {
      throw new Error(`重複するユニットID '${targetUnitId}' がフィールド上で検出されました (fail-closed)。`);
    }

    const { unit: canonicalUnit, ownerKey: targetOwnerKey } = matches[0];

    // Section 4: isCharacterComponent(...) を要求
    if (!isCharacterComponent(canonicalUnit, context.components || [])) {
      throw new Error(`ユニット '${targetUnitId}' はキャラクターではありません (fail-closed)。`);
    }

    let desiredState = expressionEvaluator.resolveBindingValue(state, context);
    if (!desiredState && context.selections && typeof state === "string" && state.startsWith("selection.")) {
      const selKey = state.slice("selection.".length);
      desiredState = context.selections[selKey];
    }
    if (Array.isArray(desiredState)) {
      desiredState = desiredState[0];
    }

    if (desiredState !== "charge" && desiredState !== "drive") {
      throw new Error(`設定できない状態です。期待: charge または drive, 実際: ${desiredState} (fail-closed)`);
    }

    const oldState = canonicalUnit.state;
    if (oldState === desiredState) {
      // no-op, false unitStateChanged event は発行しない
      return;
    }

    canonicalUnit.state = desiredState;

    if (effectInterpreter) {
      // Section 5: playerKey は Canonical target Unit の実際の ownerKey
      const event = {
        type: "unitStateChanged",
        payload: {
          unitId: canonicalUnit.unitId,
          fromState: oldState,
          toState: desiredState,
          playerKey: targetOwnerKey,
          cause: {
            type: "effect",
            command: "setUnitState",
            actionId: context.currentAction?.id || context.currentRequest?.actionId,
            requestId: context.currentRequest?.id,
          },
        },
      };
      effectInterpreter.dispatchEvent(event, context);
    }
  };
}

/**
 * transformCharacter: 対象キャラクターの形態を変形する
 */
export function transformCharacterHandler(
  expressionEvaluator: ExpressionEvaluator,
  effectInterpreter?: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const { target, destination, state, clearReceivedEffects, clearBattleRole } = args;

    let targetUnit = context.targetComponent;
    if (!targetUnit && target) {
      const resolvedTargetId = expressionEvaluator.resolveBindingValue(target, context);
      if (resolvedTargetId) {
        for (const pKey of Object.keys(context.state.players || {})) {
          const player = context.state.players[pKey];
          if (player.field) {
            const u = player.field.find((unit: any) => unit.unitId === resolvedTargetId);
            if (u) {
              targetUnit = u;
              break;
            }
          }
        }
      }
    }

    if (!targetUnit) {
      throw new Error("変形対象のユニットが見つかりません。");
    }

    // Section 6: requested state の解決
    let requestedState: string | undefined;
    if (state !== undefined) {
      requestedState = expressionEvaluator.resolveBindingValue(state, context);
      if (!requestedState && context.selections && typeof state === "string" && state.startsWith("selection.")) {
        const selKey = state.slice("selection.".length);
        requestedState = context.selections[selKey];
      }
      if (Array.isArray(requestedState)) {
        requestedState = requestedState[0];
      }
    }

    const transformResult = CharacterTransformService.transformCharacter({
      targetUnit,
      state: context.state,
      components: context.components || [],
      options: {
        destination: destination ? expressionEvaluator.resolveBindingValue(destination, context) : "opposite",
        state: requestedState,
        clearReceivedEffects: clearReceivedEffects !== undefined ? Boolean(clearReceivedEffects) : true,
        clearBattleRole: clearBattleRole !== undefined ? Boolean(clearBattleRole) : true,
      },
    });

    // Section 10: oldState != selectedState の場合だけ unitStateChanged を 1 回発行
    if (transformResult.stateChanged && effectInterpreter) {
      const stateEvent = {
        type: "unitStateChanged",
        payload: {
          unitId: transformResult.sourceUnitId,
          fromState: transformResult.oldState,
          toState: transformResult.selectedState,
          playerKey: transformResult.ownerKey, // actual owner
          cause: {
            type: "effect",
            command: "transformCharacter",
            actionId: context.currentAction?.id || context.currentRequest?.actionId,
            requestId: context.currentRequest?.id,
          },
        },
      };
      effectInterpreter.dispatchEvent(stateEvent, context);
    }

    const logRecorder =
      context.logRecorder || (effectInterpreter as any)?.registry?.logRecorder;
    if (logRecorder) {
      logRecorder.record({
        type: "unit.transformed",
        stateVersion: context.state.stateVersion ?? context.state.version ?? 1,
        playerId: transformResult.ownerKey,
        sourceUnitId: transformResult.sourceUnitId,
        sourceComponentId: transformResult.sourceComponentId,
        sourceCharacterType: transformResult.sourceCharacterType,
        results: transformResult.results.map((r) => ({
          unitId: r.unitId,
          componentId: r.componentId,
          characterType: r.characterType,
          cardIds: r.cardIds,
          face: r.face,
          state: r.state,
        })),
        cause: {
          actionId: context.currentAction?.id || context.currentRequest?.actionId,
          requestId: context.currentRequest?.id,
        },
      });
    }
  };
}

/**
 * moveMatchingUnitsToGraveyard: 条件に合致する複数ユニットを一括で墓地へ送る（剣の雨等の全体除去用）
 */
export function moveMatchingUnitsToGraveyardHandler(
  expressionEvaluator: ExpressionEvaluator,
  abilityEvaluator: AbilityEvaluator,
  effectInterpreter: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const { componentType, maxSize } = args;
    const resolvedMaxSize =
      typeof maxSize === "number"
        ? maxSize
        : expressionEvaluator.resolveBindingValue(maxSize, context);

    const state = context.state;
    if (!state || !state.players) return;

    const components = context.components || [];

    // === Stage 1: 事前検証 (All-or-Nothing) ===
    // 全プレイヤーのフィールドを走査し、除去対象ユニットを特定・事前検証する
    const targetsByPlayer = new Map<
      string,
      { player: any; unitsToRemove: any[]; remainingUnits: any[] }
    >();
    const seenCardIds = new Set<string>();

    for (const [pKey, player] of Object.entries<any>(state.players)) {
      if (!Array.isArray(player.field)) continue;

      const unitsToRemove: any[] = [];
      const remainingUnits: any[] = [];

      for (const unit of player.field) {
        let matches = true;
        if (componentType === "soldier" || componentType === "character.soldier") {
          matches = isSoldierType(unit, components);
        } else if (componentType === "bulwark" || componentType === "character.bulwark") {
          matches = isBulwarkType(unit, components);
        } else if (componentType) {
          matches = unit.componentId === componentType;
        }

        if (matches && resolvedMaxSize !== undefined) {
          const unitSize = abilityEvaluator.calculateUnitSize(unit, state, components);
          matches = unitSize <= resolvedMaxSize;
        }

        if (matches) {
          // 事前検証: ユニット構造とカードの完全性チェック
          if (!Array.isArray(unit.cards) || unit.cards.length === 0) {
            throw new Error(
              `moveMatchingUnits: 不正なユニット構造です (unitId: ${unit.unitId}, cards が存在しないか空です)`
            );
          }
          for (const card of unit.cards) {
            if (!card || !card.id) {
              throw new Error(
                `moveMatchingUnits: ユニット (unitId: ${unit.unitId}) に ID のない不正なカードが含まれています`
              );
            }
            if (seenCardIds.has(card.id)) {
              throw new Error(
                `moveMatchingUnits: 重複するカードIDが検出されました (cardId: ${card.id})`
              );
            }
            seenCardIds.add(card.id);
          }
          unitsToRemove.push(unit);
        } else {
          remainingUnits.push(unit);
        }
      }

      targetsByPlayer.set(pKey, { player, unitsToRemove, remainingUnits });
    }

    // === Stage 2: アトミックコミット ===
    // すべての検証をパスした後にのみ、盤面状態（field）を更新し墓地へ一括移動する
    for (const [pKey, { player, unitsToRemove, remainingUnits }] of targetsByPlayer.entries()) {
      if (unitsToRemove.length === 0) continue;

      player.field = remainingUnits;
      GraveTopCoordinator.addUnitsBatchToGrave(
        player,
        unitsToRemove,
        state,
        pKey,
        context.logRecorder,
        effectInterpreter,
        context
      );
    }
  };
}

/**
 * transformMatchingUnits: 条件に合致する全ユニットを一括で変形する（奇襲等の全体変形用）
 */
export function transformMatchingUnitsHandler(
  expressionEvaluator: ExpressionEvaluator,
  effectInterpreter?: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const { relation = "self", componentType = "bulwark", destination = "soldier", state: targetState } = args;

    let targetPlayerKey = context.playerKey;
    if (relation === "opponent") {
      targetPlayerKey = getOpponentPlayerKey(context.playerKey, context.state);
    }

    let requestedState: string | undefined;
    if (targetState !== undefined) {
      requestedState = expressionEvaluator.resolveBindingValue(targetState, context);
    }

    const transformResults = CharacterTransformService.transformMatchingCharacters({
      playerKey: targetPlayerKey,
      state: context.state,
      components: context.components || [],
      condition: {
        characterType: componentType,
      },
      options: {
        destination,
        state: requestedState,
        clearReceivedEffects: true,
        clearBattleRole: true,
      },
    });

    for (const res of transformResults) {
      if (res.stateChanged && effectInterpreter) {
        effectInterpreter.dispatchEvent(
          {
            type: "unitStateChanged",
            payload: {
              unitId: res.sourceUnitId,
              fromState: res.oldState,
              toState: res.selectedState,
              playerKey: res.ownerKey,
              cause: {
                type: "effect",
                command: "transformMatchingUnits",
                actionId: context.currentAction?.id || context.currentRequest?.actionId,
              },
            },
          },
          context
        );
      }

      const logRecorder =
        context.logRecorder || (effectInterpreter as any)?.registry?.logRecorder;
      if (logRecorder) {
        logRecorder.record({
          type: "unit.transformed",
          stateVersion: context.state.stateVersion ?? context.state.version ?? 1,
          playerId: res.ownerKey,
          sourceUnitId: res.sourceUnitId,
          sourceComponentId: res.sourceComponentId,
          sourceCharacterType: res.sourceCharacterType,
          results: res.results.map((r) => ({
            unitId: r.unitId,
            componentId: r.componentId,
            characterType: r.characterType,
            cardIds: r.cardIds,
            face: r.face,
            state: r.state,
          })),
          cause: {
            actionId: context.currentAction?.id || context.currentRequest?.actionId,
            requestId: context.currentRequest?.id,
          },
        });
      }
    }
  };
}

/**
 * ブラックジャックの点数計算ルールに基づきカード群の合計スコアを算出します。
 * - A: 基本 11 点。ただし合計が 22 点以上になる場合は 1 点として扱う。
 * - J, Q, K: 10 点。
 * - Joker: 0 点。
 * - 2〜10: 数字どおり。
 */
export function calculateBlackjackScore(cards: any[]): number {
  if (!Array.isArray(cards) || cards.length === 0) return 0;

  let aces = 0;
  let nonAceTotal = 0;

  for (const card of cards) {
    if (!card) continue;
    const rankStr = String(card.rank ?? "").trim().toUpperCase();
    const isJoker = isJokerCard(card) || rankStr === "JOKER" || rankStr === "0";
    if (isJoker) {
      continue;
    }
    if (rankStr === "A" || card.value === 1) {
      aces++;
    } else if (
      rankStr === "J" ||
      rankStr === "Q" ||
      rankStr === "K" ||
      card.value === 11 ||
      card.value === 12 ||
      card.value === 13
    ) {
      nonAceTotal += 10;
    } else {
      const val =
        typeof card.value === "number" && card.value >= 2 && card.value <= 10
          ? card.value
          : parseInt(rankStr, 10);
      nonAceTotal += isNaN(val) ? 0 : val;
    }
  }

  if (aces === 0) {
    return nonAceTotal;
  }

  let bestScore = nonAceTotal + aces * 11;
  let remainingAcesToDowngrade = aces;

  while (bestScore >= 22 && remainingAcesToDowngrade > 0) {
    bestScore -= 10;
    remainingAcesToDowngrade--;
  }

  return bestScore;
}

/**
 * recruitUnitsFromLife: ライフの一番上から最大4枚めくり、
 * キーカード合計値以下のカードを兵士としてドライブ状態で場に出す。
 * 残りのカードをライフの一番下に好きな順で戻す。
 */
export function recruitUnitsFromLifeHandler(
  expressionEvaluator: ExpressionEvaluator,
  effectInterpreter?: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const player = context.state.players?.[context.playerKey];
    if (!player) {
      throw new Error(`recruitUnitsFromLife: プレイヤーが見つかりません (${context.playerKey})`);
    }
    if (!Array.isArray(player.life)) {
      player.life = [];
    }
    if (!Array.isArray(player.field)) {
      player.field = [];
    }

    const selectionKey = "recruitOrder";
    if (!context.selections) {
      context.selections = {};
    }

    const storedExcessCards: any[] | undefined = context.selections["_recruitExcessCards"];

    // 1. 初回実行（まだ超過カードが保持されていない場合）
    if (!storedExcessCards) {
      let maxSize: number;
      if (typeof args.maxSize === "number") {
        maxSize = args.maxSize;
      } else if (typeof args.maxSize === "string" && args.maxSize.trim().length > 0) {
        maxSize = Number(expressionEvaluator.resolveBindingValue(args.maxSize, context));
      } else {
        const keyCards = Array.isArray(context.keyCards) && context.keyCards.length > 0
          ? context.keyCards
          : (context.keyCard ? [context.keyCard] : []);
        maxSize = keyCards.reduce((acc: number, c: any) => acc + (c.value ?? rankToValue(c.rank)), 0);
      }

      const maxCards = typeof args.maxCards === "number" ? args.maxCards : 4;
      const revealCount = Math.min(maxCards, player.life.length);
      const revealedCards: any[] = [];

      for (let i = 0; i < revealCount; i++) {
        const card = player.life.shift();
        if (card) {
          revealedCards.push(card);
          if (effectInterpreter) {
            effectInterpreter.dispatchEvent(
              {
                type: "cardRevealed",
                payload: {
                  playerKey: context.playerKey,
                  target: "all",
                  card,
                  sourceZone: "life",
                },
              },
              context
            );
          }
        }
      }

      const eligibleCards: any[] = [];
      const excessCards: any[] = [];
      for (const card of revealedCards) {
        const val = card.value ?? rankToValue(card.rank);
        if (val <= maxSize) {
          eligibleCards.push(card);
        } else {
          excessCards.push(card);
        }
      }

      for (let i = 0; i < eligibleCards.length; i++) {
        const card = eligibleCards[i];
        let targetCompDef: any;
        if (context.components && context.components.length > 0) {
          targetCompDef = resolveComponentForUnit({
            cards: [card],
            face: "up",
            zone: "field",
            components: context.components,
            componentType: "character",
          });
        }
        const componentId = targetCompDef?.id || "character.soldier";

        const soldierUnit = buildFieldUnitFromComponent({
          componentId,
          playerKey: context.playerKey,
          card,
          face: "up",
          state: "drive",
          components: context.components,
          stateVersion: context.state.stateVersion || 1,
          turnCount: context.state.turnCount ?? 1,
          disambiguator: i,
        });
        player.field.push(soldierUnit);
        if (effectInterpreter) {
          effectInterpreter.dispatchEvent(
            {
              type: "cardMoved",
              payload: {
                card,
                fromZone: "life",
                toZone: "field",
                playerKey: context.playerKey,
                targetUnitId: soldierUnit.unitId,
                cause: {
                  type: "effect",
                  command: "recruitUnitsFromLife",
                  actionId: context.currentAction?.id || context.currentRequest?.actionId,
                  requestId: context.currentRequest?.id,
                },
              },
            },
            context
          );
        }
      }

      if (excessCards.length === 0) {
        return;
      }

      if (excessCards.length === 1) {
        player.life.push(excessCards[0]);
        if (effectInterpreter) {
          effectInterpreter.dispatchEvent(
            {
              type: "cardMoved",
              payload: {
                card: excessCards[0],
                fromZone: "life",
                toZone: "life",
                playerKey: context.playerKey,
                cause: {
                  type: "effect",
                  command: "recruitUnitsFromLife",
                  actionId: context.currentAction?.id || context.currentRequest?.actionId,
                  requestId: context.currentRequest?.id,
                },
              },
            },
            context
          );
        }
        return;
      }

      context.selections["_recruitExcessCards"] = excessCards;
      return {
        interrupted: true,
        effectIndex: 0,
        effectStepId: "recruitUnitsFromLife",
        selectionId: selectionKey,
        selectionType: "order",
        candidates: excessCards,
        decisionPlayerKey: context.playerKey,
      };
    }

    // 2. 再開実行（超過カードの順序選択）
    const excessCards: any[] = storedExcessCards;
    const candidateCardIds = excessCards.map((c) => c.id);
    const currentSelection = context.selections[selectionKey];

    let partialOrder: string[] = [];
    if (Array.isArray(currentSelection)) {
      validatePartialOrder(currentSelection, candidateCardIds);
      partialOrder = currentSelection;
    }

    if (partialOrder.length === excessCards.length) {
      validateCompleteOrder(partialOrder, candidateCardIds);
      for (const cardId of partialOrder) {
        const card = excessCards.find((c) => c.id === cardId);
        if (card) {
          player.life.push(card);
          if (effectInterpreter) {
            effectInterpreter.dispatchEvent(
              {
                type: "cardMoved",
                payload: {
                  card,
                  fromZone: "life",
                  toZone: "life",
                  playerKey: context.playerKey,
                  cause: {
                    type: "effect",
                    command: "recruitUnitsFromLife",
                    actionId: context.currentAction?.id || context.currentRequest?.actionId,
                    requestId: context.currentRequest?.id,
                  },
                },
              },
              context
            );
          }
        }
      }
      delete context.selections["_recruitExcessCards"];
      return;
    }

    const remainingCardIds = candidateCardIds.filter((id) => !partialOrder.includes(id));

    if (remainingCardIds.length === 1) {
      const finalOrder = [...partialOrder, remainingCardIds[0]];
      validateCompleteOrder(finalOrder, candidateCardIds);
      context.selections[selectionKey] = finalOrder;
      for (const cardId of finalOrder) {
        const card = excessCards.find((c) => c.id === cardId);
        if (card) {
          player.life.push(card);
          if (effectInterpreter) {
            effectInterpreter.dispatchEvent(
              {
                type: "cardMoved",
                payload: {
                  card,
                  fromZone: "life",
                  toZone: "life",
                  playerKey: context.playerKey,
                  cause: {
                    type: "effect",
                    command: "recruitUnitsFromLife",
                    actionId: context.currentAction?.id || context.currentRequest?.actionId,
                    requestId: context.currentRequest?.id,
                  },
                },
              },
              context
            );
          }
        }
      }
      delete context.selections["_recruitExcessCards"];
      return;
    }

    return {
      interrupted: true,
      effectIndex: 0,
      effectStepId: "recruitUnitsFromLife",
      selectionId: selectionKey,
      selectionType: "order",
      candidates: excessCards,
      decisionPlayerKey: context.playerKey,
    };
  };
}

/**
 * playBlackjack: ライフからカードを1枚めくり、点数を計算する。
 * - 22以上: バースト（全公開カードを墓地へ送る）
 * - 21以下: ヒットまたはスタンドを選択
 *   - ヒット: もう1枚めくる
 *   - スタンド: 全公開カードを手札に加える
 * - ライフ切れ: 自動的にスタンド
 */
export function playBlackjackHandler(
  expressionEvaluator: ExpressionEvaluator,
  effectInterpreter?: EffectInterpreter
): CommandHandler {
  return (args, context) => {
    const player = context.state.players?.[context.playerKey];
    if (!player) {
      throw new Error(`playBlackjack: プレイヤーが見つかりません (${context.playerKey})`);
    }
    if (!Array.isArray(player.life)) {
      player.life = [];
    }
    if (!Array.isArray(player.hand)) {
      player.hand = [];
    }
    if (!Array.isArray(player.grave)) {
      player.grave = [];
    }

    const selectionKey = "bjAction";
    if (!context.selections) {
      context.selections = {};
    }

    let bjCards: any[] = context.selections["_bjCards"];
    const rawAction = context.selections[selectionKey];
    const currentAction = Array.isArray(rawAction) ? rawAction[0] : rawAction;

    // 1. 初回実行（まだカードをめくっていない場合）
    if (!bjCards) {
      bjCards = [];
      context.selections["_bjCards"] = bjCards;

      if (player.life.length === 0) {
        delete context.selections["_bjCards"];
        return;
      }

      const card = player.life.shift();
      if (card) {
        bjCards.push(card);
        if (effectInterpreter) {
          effectInterpreter.dispatchEvent(
            {
              type: "cardRevealed",
              payload: {
                playerKey: context.playerKey,
                target: "all",
                card,
                sourceZone: "life",
              },
            },
            context
          );
        }
      }
    } else if (currentAction === "hit") {
      // 2. ヒット選択後の再開（もう1枚めくる）
      context.selections[selectionKey] = undefined;
      if (player.life.length > 0) {
        const card = player.life.shift();
        if (card) {
          bjCards.push(card);
          if (effectInterpreter) {
            effectInterpreter.dispatchEvent(
              {
                type: "cardRevealed",
                payload: {
                  playerKey: context.playerKey,
                  target: "all",
                  card,
                  sourceZone: "life",
                },
              },
              context
            );
          }
        }
      }
    } else if (currentAction === "stand") {
      // 3. スタンド選択後の再開（全公開カードを手札に加えて完了）
      for (const card of bjCards) {
        player.hand.push(card);
        if (effectInterpreter) {
          effectInterpreter.dispatchEvent(
            {
              type: "cardMoved",
              payload: {
                card,
                fromZone: "life",
                toZone: "hand",
                playerKey: context.playerKey,
                cause: {
                  type: "effect",
                  command: "playBlackjack",
                  actionId: context.currentAction?.id || context.currentRequest?.actionId,
                  requestId: context.currentRequest?.id,
                },
              },
            },
            context
          );
        }
      }
      delete context.selections["_bjCards"];
      delete context.selections[selectionKey];
      return;
    }

    // 4. 点数計算および分岐判定
    const score = calculateBlackjackScore(bjCards);

    // 22点以上: バースト（全公開カードを墓地へ送る）
    if (score >= 22) {
      GraveTopCoordinator.addCardsBatchToGrave(
        player,
        bjCards,
        context.state,
        context.playerKey,
        context.logRecorder,
        effectInterpreter,
        context,
        {
          fromZone: "life",
          command: "playBlackjack",
        }
      );
      delete context.selections["_bjCards"];
      delete context.selections[selectionKey];
      return;
    }

    // 21点以下でライフが0枚: 自動スタンド（これ以上引けない）
    if (player.life.length === 0) {
      for (const card of bjCards) {
        player.hand.push(card);
        if (effectInterpreter) {
          effectInterpreter.dispatchEvent(
            {
              type: "cardMoved",
              payload: {
                card,
                fromZone: "life",
                toZone: "hand",
                playerKey: context.playerKey,
                cause: {
                  type: "effect",
                  command: "playBlackjack",
                  actionId: context.currentAction?.id || context.currentRequest?.actionId,
                  requestId: context.currentRequest?.id,
                },
              },
            },
            context
          );
        }
      }
      delete context.selections["_bjCards"];
      delete context.selections[selectionKey];
      return;
    }

    // 21点以下でライフが残っている: ヒット／スタンド選択を要求
    const options = [
      { value: "hit", label: `ヒット（もう1枚引く / 現在${score}点）` },
      { value: "stand", label: `スタンド（手札に加える / 現在${score}点）` },
    ];

    return {
      interrupted: true,
      effectIndex: 0,
      effectStepId: "playBlackjack",
      selectionId: selectionKey,
      selectionType: "option",
      candidates: options,
      decisionPlayerKey: context.playerKey,
    };
  };
}
