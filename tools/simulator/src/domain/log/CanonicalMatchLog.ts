/**
 * BlackPoker Canonical Match Log Domain Types
 * Schema Version: 0.1
 * 
 * 公式ルール3.10および5.4.5〜5.4.7に完全準拠し、
 * アクション処理系（Stage, Request, Request Buffer, Chance, Decision）と
 * 盤面系（Zone, Unit, Card, Component）を明確に分離した設計。
 */

import type { DecisionSource, LifePosition } from "../decision/DecisionSource";
import type { PlayerZone } from "../rules/PlayerZones";

export type CanonicalGameEventType =
  | "match.started"
  | "match.finished"
  | "decision.requested"
  | "decision.responded"
  | "request.created"
  | "request.resolve.started"
  | "request.resolved"
  | "request.cancelled"
  | "trigger.detected"
  | "requestBuffer.enqueued"
  | "requestBuffer.dequeued"
  | "requestBuffer.discarded"
  | "stage.pushed"
  | "stage.popped"
  | "turn.changed"
  | "chance.changed"
  | "focus.changed"
  | "player.passed"
  | "card.moved"
  | "card.revealed"
  | "zone.searched"
  | "zone.shuffled"
  | "zone.top.changed"
  | "request.target.changed"
  | "unit.transformed"
  | "units.reordered";


export type CardZoneName = PlayerZone["yaml"];

export type CardLocation =
  | {
      readonly kind: "zone";
      readonly playerId: string;
      readonly zone: CardZoneName;
    }
  | {
      readonly kind: "request";
      readonly requestId: string;
    }
  | {
      readonly kind: "deck";
      readonly playerId: string;
    }
  | {
      readonly kind: "unknown";
      readonly rawLocation?: string;
      readonly playerId?: string;
    };



export interface CanonicalGameEventBase {
  readonly seq: number;
  readonly stateVersion: number;
  readonly type: CanonicalGameEventType;
  readonly timestamp?: string;
}

export interface MatchStartedEvent extends CanonicalGameEventBase {
  readonly type: "match.started";
  readonly matchId: string;
  readonly turnPlayer: string;
  readonly chancePlayer: string;
  readonly focusPlayer: string;
  readonly initialPlayers: readonly string[];
}

export interface MatchFinishedEvent extends CanonicalGameEventBase {
  readonly type: "match.finished";
  readonly winner?: string;
  readonly reason: string;
}

export interface DecisionRequestedEvent extends CanonicalGameEventBase {
  readonly type: "decision.requested";
  readonly decisionId: string;
  readonly playerId: string;
  readonly source: DecisionSource["type"];
  readonly requestId?: string;
  readonly legalPatternCount: number;
  readonly legalPatternRefs?: readonly number[];
  readonly isStreaming?: boolean;
}

export interface DecisionRespondedEvent extends CanonicalGameEventBase {
  readonly type: "decision.responded";
  readonly decisionId: string;
  readonly playerId: string;
  readonly source: DecisionSource["type"];
  readonly selectedPatternRef: number;
  /**
   * 答える直前の盤面での、解決を待つリクエストの対象のユニット（キーはリクエストの ID）。もう場にないものは書かない。
   * 途中で表になる、番号が詰まるなどで名前が変わるので、対象を失う直前の名前は、これの最後のものになる
   */
  readonly targetUnits?: Readonly<Record<string, LoggedTargetUnit>>;
}

/**
 * リクエストの対象のユニット。場を離れた後でも、記録に名前を書くために残す。
 * name は「一般兵」「防壁②」「要塞」「裏切札」など。cardCode（例: "S5+S9"）は、表の兵士と表切札だけ。伏せた札は書かない
 */
export interface LoggedTargetUnit {
  readonly playerId: string;
  readonly name: string;
  readonly cardCode?: string;
}

export interface RequestCreatedEvent extends CanonicalGameEventBase {
  readonly type: "request.created";
  readonly requestId: string;
  readonly actionRef: string;
  readonly requester: string;
  readonly controller: string;
  readonly definitionOwner?: string;
  readonly speed?: "immediate" | "normal";
  readonly timing?: string;
  readonly decisionId?: string;
  readonly sourcePatternId?: string;
  readonly keyCardIds?: readonly string[];
  readonly keyUnitId?: string;
  readonly targetRefs?: readonly any[];
  /** リクエストしたときの、対象のユニット */
  readonly targetUnit?: LoggedTargetUnit;
  /** ほかのアクションの効果の中でリクエストされたときの、そのアクションとリクエスト。コストは払っていない */
  readonly requestedBy?: { readonly actionId: string; readonly requestId: string };
}

export interface RequestResolveStartedEvent extends CanonicalGameEventBase {
  readonly type: "request.resolve.started";
  readonly requestId: string;
  readonly actionRef: string;
  readonly controller: string;
}

export interface RequestResolvedEvent extends CanonicalGameEventBase {
  readonly type: "request.resolved";
  readonly requestId: string;
  readonly actionRef: string;
  readonly controller: string;
  readonly result?: any;
  readonly effectSkipped?: boolean;
  readonly reason?: string;
  readonly detail?: string;
}

export interface RequestCancelledEvent extends CanonicalGameEventBase {
  readonly type: "request.cancelled";
  readonly requestId: string;
  readonly actionRef: string;
  readonly controller: string;
  readonly reason?: string;
}

export interface RequestTargetChangedEvent extends CanonicalGameEventBase {
  readonly type: "request.target.changed";
  readonly requestId: string;
  readonly actionRef: string;
  readonly controller: string;
  readonly targetDefinitionId?: string;
  readonly previousTarget?: any;
  readonly newTarget?: any;
  readonly cause?: {
    readonly actionId?: string;
    readonly requestId?: string;
  };
}

export interface TriggerDetectedEvent extends CanonicalGameEventBase {
  readonly type: "trigger.detected";
  readonly actionRef: string;
  readonly controller: string;
  readonly definitionOwner?: string;
  readonly causedByEvent?: any;
}

export interface RequestBufferEnqueuedEvent extends CanonicalGameEventBase {
  readonly type: "requestBuffer.enqueued";
  readonly actionRef: string;
  readonly controller: string;
  readonly definitionOwner?: string;
}

export interface RequestBufferDequeuedEvent extends CanonicalGameEventBase {
  readonly type: "requestBuffer.dequeued";
  readonly actionRef: string;
  readonly controller: string;
  readonly requestId: string;
  readonly speed?: "immediate" | "normal";
}

export interface RequestBufferDiscardedEvent extends CanonicalGameEventBase {
  readonly type: "requestBuffer.discarded";
  readonly actionRef: string;
  readonly controller: string;
  readonly reason: string;
}

export interface StagePushedEvent extends CanonicalGameEventBase {
  readonly type: "stage.pushed";
  readonly requestId: string;
  readonly actionRef: string;
  readonly depthBefore: number;
  readonly depthAfter: number;
  readonly topRequestId: string;
}

export interface StagePoppedEvent extends CanonicalGameEventBase {
  readonly type: "stage.popped";
  readonly requestId: string;
  readonly actionRef: string;
  readonly depthBefore: number;
  readonly depthAfter: number;
}

export interface TurnChangedEvent extends CanonicalGameEventBase {
  readonly type: "turn.changed";
  readonly fromTurnPlayer: string;
  readonly toTurnPlayer: string;
  readonly turnCount: number;
}

export interface ChanceChangedEvent extends CanonicalGameEventBase {
  readonly type: "chance.changed";
  readonly fromChancePlayer?: string;
  readonly toChancePlayer: string;
  readonly reason?: string;
}

export interface FocusChangedEvent extends CanonicalGameEventBase {
  readonly type: "focus.changed";
  readonly fromFocusPlayer?: string;
  readonly toFocusPlayer: string;
  readonly reason: string;
}

export interface PlayerPassedEvent extends CanonicalGameEventBase {
  readonly type: "player.passed";
  readonly playerId: string;
  readonly passCount: number;
}

export interface CardMovedEvent extends CanonicalGameEventBase {
  readonly type: "card.moved";
  readonly cardId: string;
  readonly from: CardLocation;
  readonly to: CardLocation;
  /** 場のユニットか、手札のカード（先読み）をライフに移したときの、置いた所。並べた順は、本人だけが知っているので書かない */
  readonly lifePosition?: LifePosition;
  readonly cause?: {
    readonly type: "cost" | "damage" | "keyCard" | "requestFinalize" | "effect" | "setup" | "rule";
    readonly requestId?: string;
    readonly details?: string;
  };
}

export interface CardRevealedEvent extends CanonicalGameEventBase {
  readonly type: "card.revealed";
  readonly cardId: string;
  readonly suit: string;
  readonly rank: string;
  readonly value?: number;
  readonly revealedBy: string;
  readonly revealedTo: "all" | string;
  readonly fromZone: "pack" | CardZoneName;
}

/** カードを1枚探して、領域を1つ見た（魔王召喚・巨人召喚）。見た領域のほかのカードは、書かない */
export interface ZoneSearchedEvent extends CanonicalGameEventBase {
  readonly type: "zone.searched";
  readonly playerId: string;
  readonly zone: CardZoneName;
  /** 探しているカード。アクションの文に書いてあるので、だれに見えてもよい */
  readonly card: { readonly suit: string; readonly rank: string };
  readonly found: boolean;
  readonly cause?: { readonly actionId?: string; readonly requestId?: string };
}

export interface ZoneShuffledEvent extends CanonicalGameEventBase {
  readonly type: "zone.shuffled";
  readonly playerId: string;
  readonly zone: CardZoneName;
  readonly cardCount: number;
  readonly cause?: {
    readonly type: "effect" | "setup" | string;
    readonly actionId?: string;
    readonly requestId?: string;
  };
}

export interface ZoneTopChangedEvent extends CanonicalGameEventBase {
  readonly type: "zone.top.changed";
  readonly playerId: string;
  readonly zone: CardZoneName;
  readonly previousCardId?: string;
  readonly cardId?: string;
}

export interface TransformedUnitResult {
  readonly unitId: string;
  readonly componentId: string;
  readonly characterType: string;
  readonly cardIds: readonly string[];
  readonly face: "up" | "down" | string;
  readonly state: "charge" | "drive" | string;
}

export interface UnitTransformedEvent extends CanonicalGameEventBase {
  readonly type: "unit.transformed";
  readonly playerId: string;
  readonly sourceUnitId: string;
  readonly sourceComponentId: string;
  readonly sourceCharacterType: string;
  readonly results: readonly TransformedUnitResult[];
  readonly cause?: {
    readonly actionId?: string;
    readonly requestId?: string;
  };
}

/** 場のユニットを並べ替えた。新しい並びは持ち主だけが知っているので、書かない */
export interface UnitsReorderedEvent extends CanonicalGameEventBase {
  readonly type: "units.reordered";
  readonly playerId: string;
  readonly unitCount: number;
  /** 並べ替えたものが、全部同じ種類（兵士か防壁）なら、それ */
  readonly characterType?: string;
  readonly cause?: { readonly actionId?: string; readonly requestId?: string };
}

export type CanonicalGameEvent =
  | MatchStartedEvent
  | MatchFinishedEvent
  | DecisionRequestedEvent
  | DecisionRespondedEvent
  | RequestCreatedEvent
  | RequestResolveStartedEvent
  | RequestResolvedEvent
  | RequestCancelledEvent
  | TriggerDetectedEvent
  | RequestBufferEnqueuedEvent
  | RequestBufferDequeuedEvent
  | RequestBufferDiscardedEvent
  | StagePushedEvent
  | StagePoppedEvent
  | TurnChangedEvent
  | ChanceChangedEvent
  | FocusChangedEvent
  | PlayerPassedEvent
  | CardMovedEvent
  | CardRevealedEvent
  | ZoneSearchedEvent
  | ZoneShuffledEvent
  | ZoneTopChangedEvent
  | RequestTargetChangedEvent
  | UnitTransformedEvent
  | UnitsReorderedEvent;


export interface CanonicalMatchLogMeta {
  readonly matchId: string;
  readonly rulesVersion?: string;
  readonly rulePackageRef?: string;
  readonly buildSha?: string;
  readonly buildRef?: string;
  readonly simulatorCommit?: string;
  readonly startedAt: string;
  readonly finishedAt?: string;
}

export interface CanonicalMatchLog {
  readonly schemaVersion: "0.1";
  readonly meta: CanonicalMatchLogMeta;
  readonly events: readonly CanonicalGameEvent[];
}
