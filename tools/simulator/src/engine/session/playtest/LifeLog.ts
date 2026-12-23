import type { CanonicalGameEvent, CardMovedEvent } from "../../../domain/log/CanonicalMatchLog";
import { actionNameOf } from "./ResolutionLog";
import { trumpActionName } from "./TrumpLog";

/**
 * 1つの理由でライフが減った分。1回の処理に、引いた分とダメージが混ざることがある（革命ドローと反撃など）。
 * damage は、効果の文が「ダメージ」と書くものだけ。効果でライフから動いた札は、行き先で分ける（世代交代は墓地、防壁補充は場）。
 */
export interface LifeLoss {
  readonly kind: "draw" | "damage" | "toGrave" | "toField";
  /** 動いた札。名前は、見る人に見えるときだけ書く */
  readonly cardIds: readonly string[];
  /** この分が減った直後のライフの枚数 */
  readonly remaining: number;
  /** 理由のアクションの名前。引いた分とダメージは、切札で使えるようになるアクションのときだけ */
  readonly actionName?: string;
  /** この分の1枚目が、記録の何番目か。ほかの行と、起きた順に並べるため */
  readonly at: number;
}

const isLife = (place: any, playerKey: string) => place?.kind === "zone" && place.zone === "life" && place.playerId === playerKey;

/** ライフの札が動いた記録を、減り方に分ける。ダメージには、記録に理由が付かない（GraveTopCoordinator） */
function kindOf(event: CardMovedEvent): LifeLoss["kind"] | undefined {
  const to = event.to.kind === "zone" ? event.to.zone : undefined;
  if (event.cause?.type === "cost") return undefined;
  if (to === "hand") return "draw";
  if (to === "field") return "toField";
  if (to !== "grave") return undefined;
  return event.cause?.type === "effect" ? "toGrave" : "damage";
}

interface Resolving {
  readonly action: string;
  readonly requestId: string;
}

/** その記録が終わったときに、解決の途中のリクエスト。解決は入れ子にならない */
function resolvingAfter(event: CanonicalGameEvent, now: Resolving | undefined): Resolving | undefined {
  if (event.type === "request.resolve.started") return { action: event.actionRef, requestId: event.requestId };
  return event.type === "request.resolved" ? undefined : now;
}

/**
 * matchEvents の終わりに、playerKey のライフにある枚数。life は、そのときの盤面のライフ。
 * 解決の途中でめくって、まだ行き先へ動いていない札（徴募で、下へ戻す順を選んでいる間など）は、盤面のライフから抜けているが、ライフの札として数える。
 */
function countLife(life: readonly { readonly id: string }[], playerKey: string, matchEvents: readonly CanonicalGameEvent[]): number {
  const flipped = new Set<string>();
  for (const e of matchEvents) {
    if (e.type === "card.revealed" && e.fromZone === "life" && e.revealedBy === playerKey) flipped.add(e.cardId);
    if (e.type === "card.moved") flipped.delete(e.cardId);
    if (e.type === "request.resolved") flipped.clear();
  }
  for (const card of life) flipped.delete(card.id); // めくっても、ライフから抜けない札
  return life.length + flipped.size;
}

/**
 * 対戦の記録から、playerKey のライフが減った分を、起きた順に、理由ごとにまとめる。同じアクションが続けて解決したとき（世代交代など）は、解決ごとに分ける。コストの分は入れない（払った文に書く）。
 * lifeAfter は、events が終わったときの、盤面のライフ。
 * matchEvents は、対戦の初めから events の終わりまでの記録。効果の選択をまたぐと、解決の始まりは events より前にある。
 */
export function findLifeLosses(events: readonly CanonicalGameEvent[], playerKey: string, lifeAfter: readonly { readonly id: string }[], matchEvents: readonly CanonicalGameEvent[]): LifeLoss[] {
  let resolving = matchEvents.slice(0, matchEvents.length - events.length).reduce<Resolving | undefined>((now, e) => resolvingAfter(e, now), undefined);
  // 終わりの枚数から戻して数える。B・J でめくっている札は、行き先が決まるまで記録に出ないので、始めの枚数からは数えられない
  let life = countLife(lifeAfter, playerKey, matchEvents);
  for (const e of events) if (e.type === "card.moved") life += Number(isLife(e.from, playerKey)) - Number(isLife(e.to, playerKey));
  const losses: (Omit<LifeLoss, "cardIds" | "remaining"> & { readonly cardIds: string[]; remaining: number })[] = [];
  let lastRequestId: string | undefined;

  for (const [at, e] of events.entries()) {
    resolving = resolvingAfter(e, resolving);
    if (e.type !== "card.moved") continue;
    if (isLife(e.to, playerKey)) life++;
    if (!isLife(e.from, playerKey)) continue;
    life--;
    const kind = kindOf(e);
    if (!kind) continue;
    const action = resolving?.action;
    const actionName = trumpActionName(action) ?? (action && kind.startsWith("to") ? actionNameOf(action) : undefined);
    const last = losses[losses.length - 1];
    if (last?.kind === kind && last.actionName === actionName && lastRequestId === resolving?.requestId) {
      last.cardIds.push(e.cardId);
      last.remaining = life;
    } else {
      losses.push({ kind, cardIds: [e.cardId], remaining: life, actionName, at });
      lastRequestId = resolving?.requestId;
    }
  }
  return losses;
}
