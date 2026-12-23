import type { CanonicalGameEvent, CardMovedEvent } from "../../../domain/log/CanonicalMatchLog";
import { actionNameOf } from "./ResolutionLog";
import { trumpActionName } from "./TrumpLog";

/**
 * 1つの理由でライフが減った分。1回の処理に、引いた分とダメージが混ざることがある（革命ドローと反撃など）。
 * damage は、効果の文が「ダメージ」と書くものだけ。効果でライフから動いた札は、行き先で分ける（世代交代は墓地、防壁補充は場）。
 */
export interface LifeLoss {
  readonly kind: "draw" | "damage" | "toGrave" | "toField";
  readonly count: number;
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

/** その記録が終わったときに、解決の途中のアクション。解決は入れ子にならない */
function resolvingAfter(event: CanonicalGameEvent, action: string | undefined): string | undefined {
  if (event.type === "request.resolve.started") return event.actionRef;
  return event.type === "request.resolved" ? undefined : action;
}

/**
 * 対戦の記録から、playerKey のライフが減った分を、起きた順に、理由ごとにまとめる。コストの分は入れない（払った文に書く）。
 * matchEvents は、対戦の初めから events の終わりまでの記録。効果の選択をまたぐと、解決の始まりは events より前にある。
 */
export function findLifeLosses(events: readonly CanonicalGameEvent[], playerKey: string, lifeAfter: number, matchEvents: readonly CanonicalGameEvent[]): LifeLoss[] {
  let action = matchEvents.slice(0, matchEvents.length - events.length).reduce<string | undefined>((now, e) => resolvingAfter(e, now), undefined);
  // 終わりの枚数から戻して数える。B・J でめくっている札は、行き先が決まるまで記録に出ないので、始めの枚数からは数えられない
  let life = lifeAfter;
  for (const e of events) if (e.type === "card.moved") life += Number(isLife(e.from, playerKey)) - Number(isLife(e.to, playerKey));
  const losses: { -readonly [K in keyof LifeLoss]: LifeLoss[K] }[] = [];

  for (const [at, e] of events.entries()) {
    action = resolvingAfter(e, action);
    if (e.type !== "card.moved") continue;
    if (isLife(e.to, playerKey)) life++;
    if (!isLife(e.from, playerKey)) continue;
    life--;
    const kind = kindOf(e);
    if (!kind) continue;
    const actionName = trumpActionName(action) ?? (action && kind.startsWith("to") ? actionNameOf(action) : undefined);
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
