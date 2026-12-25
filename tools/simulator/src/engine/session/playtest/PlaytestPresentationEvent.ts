import { PlayerKey } from "../../../domain/decision/DecisionSource";
import { FormattedLogEntry } from "./GameEventFormatter";

/**
 * Presentation イベント種別
 */
export type PlaytestPresentationEventKind =
  | "ACTION_RESOLVED"
  | "REQUEST_CANCELLED"
  | "UNIT_STATE_CHANGED"
  | "DAMAGE"
  | "DRAW"
  | "LIFE_MOVED"
  | "UNIT_DEFEATED"
  | "TURN_CHANGED"
  | "COST_PAID"
  | "CHARGE_RESTORED"
  | "STAGE_REMOVED"
  | "DAMAGE_JUDGE"
  | "BULWARK_JUDGE"
  | "TRUMP_CHANGED"
  | "TRUMP_EFFECT"
  | "TARGET_CHANGED"
  | "GENERIC";

/**
 * 閲覧者視点（Human-safe）の UI Presentation 専用派生 View Model。
 * Canonical Match Log を置き換えるものではなく、UI 表示（GameLog / Action Feedback Flash）用。
 * FormattedLogEntry と後方互換性を持ちます。
 */
export interface PlaytestPresentationEvent extends FormattedLogEntry {
  /** 決定論的な Presentation ID (例: `v5-0-ACTION_RESOLVED`)。Date.now / Math.random は不使用 */
  readonly id: string;
  readonly stateVersion: number;
  readonly kind: PlaytestPresentationEventKind;
  readonly message: string;
  readonly level: "info" | "action" | "event" | "system";

  readonly actorPlayerId?: PlayerKey;
  readonly actorName?: string;
  readonly actionId?: string;
  readonly actionName?: string;
  readonly targetLabel?: string;
  readonly requestId?: string;
  readonly targetRequestId?: string;
  readonly sourceRequestId?: string;
  readonly sourceCanonicalSeq?: number;
  readonly targetUnitId?: string;

  readonly unitId?: string;
  readonly unitLabel?: string;
  readonly fromState?: string;
  readonly toState?: string;

  readonly damageAmount?: number;
  readonly calculatedDamage?: number;
  readonly remainingLifeDisplay?: string;
  readonly drawCount?: number;
  /** 画面の上に出す知らせの、右の印と文。切札の動き、対象の変更、効果を発揮しなかったことなど、記録の行だけでは気づきにくいもの */
  readonly flash?: {
    readonly badge: string;
    readonly text: string;
    /** 1つのアクションに知らせがいくつもあるとき、これを先に出す（ユニットが場に出たこと） */
    readonly isMain?: boolean;
  };
  /**
   * viewer の人だけに見せてよい文（探した領域の中身）。message には入れない。
   * 2人で1つの画面を使うときは、記録も2人で1つなので、出す側（画面）が、今見ている人と比べてから出す。
   */
  readonly privateDetail?: { readonly viewer: PlayerKey; readonly text: string };
  readonly timestamp?: string;
}

/**
 * 決定論的な Presentation Event ID を生成します。
 */
export function createDeterministicPresentationEventId(
  stateVersion: number,
  localIndex: number,
  kind: PlaytestPresentationEventKind
): string {
  return `v${stateVersion}-${localIndex}-${kind}`;
}
