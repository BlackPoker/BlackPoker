import { PlayerKey } from "../../domain/decision/DecisionSource";
import { PlayerObservation, PlayerObservationView, PackView, UnitView } from "../../domain/decision/PlayerObservation";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";

export interface PlayerBoardViewModel {
  readonly playerKey: string;
  readonly name: string;
  readonly isViewer: boolean;
  readonly isTurnPlayer: boolean;
  readonly isChancePlayer: boolean;
  readonly isFocusPlayer: boolean;
  /** ゲームが始まる前（エクストラの始め方）だけ。まだターンもチャンスもないので、上の3つの代わりに出す */
  readonly openingOrder?: "先攻" | "後攻";
  // Life 表示（自分: "15", 相手: 10以上なら "10以上", 9以下なら "9"）
  readonly lifeDisplay: string;
  readonly lifeCount?: number;
  // Hand
  readonly handCount: number;
  readonly handCards: readonly any[];
  // Field
  readonly fieldUnits: readonly any[];
  // 切札（相手の裏切札は、観測の時点で中身が隠してある）
  readonly trumps?: readonly UnitView[];
  // Fog
  readonly fog: readonly any[];
  // Grave（枚数は、自分の墓地か、空の墓地のときだけ。相手の墓地で見えるのは一番上の1枚だけなので、枚数は undefined）
  readonly graveCount?: number;
  readonly graveTopCard?: any;
  readonly graveCards: readonly any[];
  readonly canViewFullGrave: boolean;
  // Pack
  readonly pack?: PackView;
  // Rare
  readonly rareCount?: number;
  readonly rareCards?: readonly any[];
  readonly canViewRareCards?: boolean;
}

/**
 * Core の PlayerObservation から PlayerBoard 表示用 ViewModel を構築する Presenter。
 * UI 側で秘密情報の公開/非公開判定を独自に再実装せず、Core の Observation を唯一の正とします。
 * Debug ON/OFF に関係なく、通常盤面は常に Observation 準拠の ViewModel を生成します。
 */
export class PlayerObservationPresenter {
  static buildPlayerViewModel(
    playerKey: string,
    observation: PlayerObservation | undefined,
    state: any,
    viewerPlayerId: PlayerKey
  ): PlayerBoardViewModel {
    // Observation がない場合は Core の ObservationFactory を用いて安全に生成 (fail-closed)
    const effectiveObservation = observation || (state ? ObservationFactory.createObservation(state, viewerPlayerId) : undefined);

    const isFirstPlayer = effectiveObservation?.turnPlayerId === playerKey;
    const openingOrder = state?.pendingOpening ? (isFirstPlayer ? "先攻" : "後攻") : undefined;
    const isTurnPlayer = !openingOrder && isFirstPlayer;
    const isChancePlayer = !openingOrder && effectiveObservation?.chancePlayerId === playerKey;
    const isFocusPlayer = !openingOrder && effectiveObservation?.focusPlayerId === playerKey;

    // Observation 内のプレイヤー情報を取得
    const obsPlayer: PlayerObservationView | undefined = effectiveObservation?.players?.find(
      (p) => p.playerId === playerKey
    );

    if (!obsPlayer) {
      return {
        playerKey,
        name: playerKey === "p1" ? "Player A" : "Player B",
        isViewer: playerKey === viewerPlayerId,
        isTurnPlayer,
        isChancePlayer,
        isFocusPlayer,
        lifeDisplay: "0",
        lifeCount: undefined,
        handCount: 0,
        handCards: [],
        fieldUnits: [],
        fog: [],
        graveCount: 0,
        graveCards: [],
        canViewFullGrave: playerKey === viewerPlayerId,
        pack: undefined,
        rareCount: 0,
        rareCards: [],
        canViewRareCards: false,
      };
    }

    return {
      playerKey,
      name: obsPlayer.name,
      isViewer: obsPlayer.isViewer,
      isTurnPlayer,
      isChancePlayer,
      isFocusPlayer,
      openingOrder,
      lifeDisplay: obsPlayer.lifeDisplay,
      lifeCount: obsPlayer.lifeCount,
      handCount: obsPlayer.handCount,
      handCards: obsPlayer.handCards,
      fieldUnits: obsPlayer.field,
      trumps: obsPlayer.trumps,
      fog: obsPlayer.fog,
      graveCount: obsPlayer.canViewFullGrave || obsPlayer.graveCount === 0 ? obsPlayer.graveCount : undefined,
      graveTopCard: obsPlayer.graveTopCard,
      graveCards: obsPlayer.grave,
      canViewFullGrave: obsPlayer.canViewFullGrave,
      pack: obsPlayer.pack,
      rareCount: obsPlayer.rareCards?.count ?? 0,
      rareCards: obsPlayer.rareCards?.cards ?? [],
      canViewRareCards: obsPlayer.rareCards?.canViewCards ?? false,
    };
  }
}
