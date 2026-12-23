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

/** ライフのどこか。一番上か、一番下 */
export type LifePosition = "top" | "bottom";

/**
 * 判断要求の発生元を識別する型。
 */
export type DecisionSource =
  | {
      readonly type: "ACTION_REQUEST";
      readonly playerId: PlayerKey;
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
    }
  | {
      readonly type: "ZONE_TOP_SELECTION";
      readonly zone: "grave";
      readonly playerId: PlayerKey;
      readonly reason?: "MULTI_CARD_GRAVE_MOVE" | "TOP_REMOVED";
    }
  | {
      /** ゲームが始まる前の準備で、選ぶことがあるとき。何を選ぶかは stepId（エクストラで表にする切札は "openTrump"） */
      readonly type: "SETUP_SELECTION";
      readonly playerId: PlayerKey;
      readonly stepId: string;
    };
