import type { PlayerZone } from "../rules/PlayerZones";

export type PlayerKey = "p1" | "p2" | string;
export type ChanceHolder = PlayerKey | "system";
export const RULE_SYSTEM_CHANCE = "system" as const;
export type RequestRef = string;

/** ユニットを好きな数だけ選ぶときの、数の決まり。多いときは、前から順に分けて聞く */
export interface UnitChoice {
  /** 全部で、少なくともいくつ選ぶか */
  readonly min: number;
  /** 全部で、多くてもいくつ選ぶか。なければ、何体でもよい */
  readonly max?: number;
  /** 前の回までに選んだもの */
  readonly chosenUnitIds: readonly string[];
  /** この後の回で聞く数。0なら、これで決まる */
  readonly laterCount: number;
}

/** カードを1枚探していて、次に見る領域を選ぶとき（魔王召喚・巨人召喚） */
export interface CardSearch {
  /** 探しているカード */
  readonly card: { readonly suit: string; readonly rank: string };
  /** もう見て、なかった領域。見た順 */
  readonly lookedZones: readonly PlayerZone["yaml"][];
}

/** ほかのアクションを先にリクエストしなければならないので、今は選べないアクション（巨人がいるときのエンド） */
export interface RequiredFirst {
  /** 先にリクエストするアクション */
  readonly actionId: string;
  /** それまで選べないアクション */
  readonly before: string;
  /** 自分の場の、そのもとになっているユニット */
  readonly unitIds: readonly string[];
}

/** ライフのどこか。一番上か、一番下 */
export type LifePosition = "top" | "bottom";

/**
 * 墓地の一番上を選ぶわけ。
 * - MULTI_CARD_GRAVE_MOVE：2枚以上が同時に墓地へ移った（移ったカードから選ぶ）
 * - TOP_REMOVED：一番上のカードを取り出した（残り全部から選ぶ）
 * - CARD_REMOVED：一番上でないカードを取り出した（残り全部から選ぶ。今の一番上のままでもよい）
 */
export type GraveTopReason = "MULTI_CARD_GRAVE_MOVE" | "TOP_REMOVED" | "CARD_REMOVED";

/**
 * 判断要求の発生元を識別する型。
 */
export type DecisionSource =
  | {
      readonly type: "ACTION_REQUEST";
      readonly playerId: PlayerKey;
      readonly requiredFirst?: readonly RequiredFirst[];
    }
  | {
      readonly type: "EFFECT_RESOLUTION";
      readonly sourceRequestRef: RequestRef;
      readonly effectStepId: string;
      readonly playerId?: PlayerKey;
      readonly sourceActionId?: string;
      readonly unitChoice?: UnitChoice;
      /** カードを並べる順を選ぶときの、並べたカードを置く所 */
      readonly lifePosition?: LifePosition;
      readonly search?: CardSearch;
      /** ユニットを選ぶときに、必ず選ぶもの（巨人をアタッカーにするとき）。これを選ばない組み合わせは、選択肢にない */
      readonly requiredUnitIds?: readonly string[];
    }
  | {
      readonly type: "ZONE_TOP_SELECTION";
      readonly zone: "grave";
      readonly playerId: PlayerKey;
      readonly reason?: GraveTopReason;
    }
  | {
      /** 誘発チェックの [5-D-2]：自分の、同じスピードとタイミングの誘発から、次に処理するものを選ぶとき */
      readonly type: "TRIGGER_ORDER";
      readonly playerId: PlayerKey;
    }
  | {
      /** ゲームが始まる前の準備で、選ぶことがあるとき。何を選ぶかは stepId（エクストラで表にする切札は "openTrump"） */
      readonly type: "SETUP_SELECTION";
      readonly playerId: PlayerKey;
      readonly stepId: string;
    };
