import { DecisionCatalog } from "../../../domain/decision/DecisionCatalog";
import { DecisionRequest } from "../../../domain/decision/DecisionRequest";
import { PlayerKey } from "../../../domain/decision/DecisionSource";
import { FrameSetupDefinition } from "../../../domain/regulation/RegulationDefinition";
import { ComponentDefinition } from "../../../domain/rules/RulePackage";
import { ObservationFactory } from "../../decision/ObservationFactory";
import type { MatchLogRecorder } from "../../log/MatchLogRecorder";
import { formatCardLabel } from "../../regulation/PreGameCardSelection";
import { getOpponentPlayerKey } from "../../rules/playerUtils";
import { getTrumpFaceUpComponent } from "../../rules/trumpUtils";
import { applyGameStart, isGameStartDrawLifeExhausted } from "./commonSetupProcedures";

/**
 * 先攻が決まってから、ゲームが始まるまでにすること。
 *
 * 公式の始め方（エクストラ。`frame.yaml`）：先攻が、裏向きの兵士と切札1枚を表にする → 後攻が、それを見てから同じことをする → 始める。
 * 兵士は選ぶ余地がないので自動で表にし、切札は、ふつうの判断（`SETUP_SELECTION`）として選ばせる。
 * 判断にしてあるので、1つ戻す・再生・AI・画面のない対戦が、ほかの判断と同じように動く。
 *
 * まだゲームの中ではないので、表にしても何も誘発しない。記録だけを残す。
 */
export interface PendingOpening {
  /** まだ表にしていない人。先攻が先 */
  readonly remaining: readonly PlayerKey[];
  /** 1人が表にする切札の枚数 */
  readonly openTrumpCount: number;
}

/** 切札を選ぶ判断の `stepId` */
export const OPEN_TRUMP_STEP_ID = "openTrump";

/** 準備で置く兵士のユニットの ID */
export const presetSoldierUnitId = (seat: PlayerKey): string => `soldier-${seat}-preset`;

/** 先攻が決まった後に、表にするものがあるフレームか */
export function hasOpening(setup: FrameSetupDefinition): boolean {
  return (setup.openTrumpCount ?? 0) > 0 || setup.preset?.soldierFace === "down";
}

/** 先攻が決まった所で止め、あとは `GameSession` に任せる。ターンとチャンスの持ち主は先攻で、まだ何ターン目でもない（0） */
export function prepareOpening(state: any, firstPlayer: PlayerKey, setup: FrameSetupDefinition): void {
  const second = getOpponentPlayerKey(firstPlayer, state);
  state.turnPlayer = firstPlayer;
  state.chancePlayer = firstPlayer;
  state.focusPlayer = firstPlayer;
  state.nonTurnPlayer = second;
  state.pendingOpening = { remaining: [firstPlayer, second], openTrumpCount: setup.openTrumpCount ?? 0 } satisfies PendingOpening;
}

interface OpeningContext {
  readonly components: readonly ComponentDefinition[];
  readonly logRecorder?: MatchLogRecorder;
  readonly matchId: string;
}

/** 次に選ぶ人の判断を返す。全員が終わっていれば、ゲームを始めて undefined を返す */
export function advanceOpening(state: any, context: OpeningContext): DecisionRequest | undefined {
  const { remaining, openTrumpCount }: PendingOpening = state.pendingOpening;
  for (const seat of remaining) {
    const soldier = state.players[seat].field.find((u: any) => u.unitId === presetSoldierUnitId(seat));
    if (soldier?.face === "down") turnUp(state, seat, soldier, soldier.componentId, "field", context);
    if (openTrumpCount > 0) return createOpenTrumpRequest(state, seat, openTrumpCount, context);
    finishSeat(state, seat);
  }

  const firstPlayer: PlayerKey = state.turnPlayer;
  delete state.pendingOpening;
  const started = applyGameStart(state, firstPlayer);
  // 先攻のライフがあることは、準備のときに確かめてある。表にするだけでは減らない
  if (isGameStartDrawLifeExhausted(started)) throw new Error(started.reason);
  return undefined;
}

/** 選んだ切札を表にして、次の人に進める */
export function applyOpeningSelection(state: any, seat: PlayerKey, unitIds: readonly string[], context: OpeningContext): void {
  for (const unitId of unitIds) {
    const trump = state.players[seat].trumps.find((u: any) => u.unitId === unitId && u.face === "down");
    const component = trump && getTrumpFaceUpComponent(trump, context.components);
    if (!component) throw new Error("始め方の選択: 表にできる切札が見つかりません (fail-closed)");
    turnUp(state, seat, trump, component.id, "trump", context);
  }
  finishSeat(state, seat);
}

function finishSeat(state: any, seat: PlayerKey): void {
  const pending: PendingOpening = state.pendingOpening;
  state.pendingOpening = { ...pending, remaining: pending.remaining.filter((s) => s !== seat) };
}

function turnUp(state: any, seat: PlayerKey, unit: any, componentId: string, zone: "field" | "trump", { logRecorder }: OpeningContext): void {
  unit.face = "up";
  const stateVersion = state.stateVersion ?? 1;
  logRecorder?.record({
    type: "unit.transformed",
    stateVersion,
    playerId: seat,
    sourceUnitId: unit.unitId,
    sourceComponentId: "",
    sourceCharacterType: "",
    results: [
      { unitId: unit.unitId, componentId, characterType: "", cardIds: unit.cards.map((c: any) => c.id), face: "up", state: unit.state ?? "charge" },
    ],
  });
  for (const card of unit.cards) {
    logRecorder?.record({
      type: "card.revealed",
      stateVersion,
      cardId: card.id,
      suit: card.suit,
      rank: card.rank,
      value: card.value,
      revealedBy: seat,
      revealedTo: "all",
      fromZone: zone,
    });
  }
}

/** items から count 個を選ぶ組を、並びの順に全部返す */
function combinations<T>(items: readonly T[], count: number): T[][] {
  if (count === 0) return [[]];
  return items.flatMap((item, i) => combinations(items.slice(i + 1), count - 1).map((rest) => [item, ...rest]));
}

/** 表にする切札を選ぶ判断。文には選ぶ人の伏せた切札の中身が入るので、選ぶ人にだけ渡す。ID と手の名前には、中身を入れない */
function createOpenTrumpRequest(state: any, seat: PlayerKey, count: number, context: OpeningContext): DecisionRequest {
  const { components, matchId } = context;
  const stateVersion = state.stateVersion ?? 1;
  const nameOf = (trump: any) => {
    const component = getTrumpFaceUpComponent(trump, components);
    if (!component) throw new Error("始め方の選択: 表にできない切札があります (fail-closed)");
    return `${component.name}（${trump.cards.map((c: any) => formatCardLabel(c.suit, c.rank)).join("・")}）`;
  };
  const choices = combinations<any>(state.players[seat].trumps.filter((u: any) => u.face === "down"), count);
  if (choices.length === 0) throw new Error(`始め方の選択: 表にする切札が ${count} 枚ありません (fail-closed)`);

  const catalog: DecisionCatalog = {
    actions: [],
    cardSelections: [],
    unitSelections: [],
    costPayments: [],
    targetSelections: [],
    effectSelections: choices.map((trumps) => ({
      selectionType: "unit",
      selectedValues: trumps.map((u) => u.unitId),
      summary: trumps.map(nameOf).join("、"),
    })),
    orderSelections: [],
  };
  return {
    protocolVersion: "1.0.0",
    decisionId: `dec-setup-${matchId}-${stateVersion}-${seat}`, // 始め方は、いつも同じ結果になるように、時刻や乱数を使わない
    stateVersion,
    matchId,
    playerId: seat,
    source: { type: "SETUP_SELECTION", playerId: seat, stepId: OPEN_TRUMP_STEP_ID },
    observation: ObservationFactory.createObservation(state, seat, { components }),
    catalog,
    patterns: choices.map((trumps, index) => ({
      patternId: `setup-${OPEN_TRUMP_STEP_ID}-${trumps.map((u) => u.unitId).join("+")}`,
      kind: "EFFECT_SELECTION",
      effectSelectionRef: index,
    })),
  };
}
