import type { CanonicalGameEvent } from "../../../domain/log/CanonicalMatchLog";
import { trumpActionName } from "./TrumpLog";

/** 1つの理由でライフが減った分。1回の処理に、引いた分とダメージが混ざることがある（革命ドローと反撃など） */
export interface LifeLoss {
  readonly kind: "draw" | "damage";
  readonly count: number;
  /** この分が減った直後のライフの枚数 */
  readonly remaining: number;
  /** 切札で使えるようになるアクションが理由なら、その名前 */
  readonly actionName?: string;
  /** この分の1枚目が、記録の何番目か。ほかの行と、起きた順に並べるため */
  readonly at: number;
}

const isLife = (place: any, playerKey: string) => place?.kind === "zone" && place.zone === "life" && place.playerId === playerKey;

/** 対戦の記録から、playerKey のライフが減った分を、起きた順に、理由ごとにまとめる。コストの分は入れない */
export function findLifeLosses(events: readonly CanonicalGameEvent[], playerKey: string, lifeBefore: number): LifeLoss[] {
  // 前の判断から続いている処理の名前は、終わりの記録から分かる
  const first = events.find((e) => e.type === "request.resolve.started" || e.type === "request.resolved");
  let action = first?.type === "request.resolved" ? first.actionRef : undefined;
  let life = lifeBefore;
  const losses: { -readonly [K in keyof LifeLoss]: LifeLoss[K] }[] = [];

  for (const [at, e] of events.entries()) {
    if (e.type === "request.resolve.started") action = e.actionRef;
    if (e.type === "request.resolved") action = undefined;
    if (e.type !== "card.moved") continue;
    if (isLife(e.to, playerKey)) life++;
    if (!isLife(e.from, playerKey)) continue;
    life--;
    const to = e.to.kind === "zone" ? e.to.zone : undefined;
    const kind = to === "hand" ? "draw" : to === "grave" && e.cause?.type !== "cost" && e.cause?.type !== "effect" ? "damage" : undefined;
    if (!kind) continue;
    const actionName = trumpActionName(action);
    const last = losses[losses.length - 1];
    if (last?.kind === kind && last.actionName === actionName) {
      last.count++;
      last.remaining = life;
    } else {
      losses.push({ kind, count: 1, remaining: life, actionName, at });
    }
  }
  return losses;
}
