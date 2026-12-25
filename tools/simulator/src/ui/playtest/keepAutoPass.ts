import type { PlayerKey } from "../../domain/decision/DecisionSource";
import type { CanonicalGameEvent } from "../../domain/log/CanonicalMatchLog";
import type { GameSessionStep } from "../../engine/session/GameSession";

/** 「リクエスト＆PASS」で出した後、まだしていない PASS */
export interface KeptAutoPass {
  readonly playerId: PlayerKey;
  /** リクエストしたときの、記録の長さ。これより後の出来事を見る */
  readonly eventsFrom: number;
}

/**
 * コストや誘発で選ぶ画面がはさまったときの、残しておいた PASS をどうするか（#752）。
 * - keep：出した人の選択がまだ続く
 * - pass：選び終わり、出した人の番に戻った
 * - drop：相手が何かをリクエストした（相手の誘発も）、番が移った、出したリクエストがもうない
 */
export function judgeKeptAutoPass(kept: KeptAutoPass, step: GameSessionStep, events: readonly CanonicalGameEvent[]): "keep" | "pass" | "drop" {
  if (step.type !== "WAITING_FOR_DECISION" || step.request.playerId !== kept.playerId) return "drop";
  const since = events.slice(kept.eventsFrom);
  const created = since.flatMap((e) => (e.type === "request.created" ? [e] : []));
  if (created.some((e) => e.requester !== kept.playerId)) return "drop";
  if (step.request.source.type !== "ACTION_REQUEST") return "keep";
  const mine = created[0]?.requestId;
  const isWaiting = mine !== undefined && !since.some((e) => (e.type === "request.resolve.started" || e.type === "request.cancelled") && e.requestId === mine);
  return isWaiting ? "pass" : "drop";
}
