import type { CanonicalGameEvent, RequestTargetChangedEvent } from "../../../domain/log/CanonicalMatchLog";
import type { TargetSelection } from "../../../domain/decision/DecisionCatalog";
import type { PlayerKey } from "../../../domain/decision/DecisionSource";
import { PlaytestTargetPresenter } from "../../decision/PlaytestTargetPresenter";
import { getPresentationRules } from "./PresentationRules";

/** 記録を2人で1つ見るときの、見る人。どちらの持ち主でもないので、伏せた札はどれも見えない扱いになる */
const SHARED_VIEWER = "shared" as PlayerKey;

/** 効果があったと分かる記録。キーカードの移動は、置き場からではないので数えない */
function isTrace(event: CanonicalGameEvent): boolean {
  return ["unit.transformed", "request.cancelled", "request.target.changed", "zone.shuffled", "card.revealed"].includes(event.type) ||
    (event.type === "card.moved" && event.from.kind === "zone");
}

/** 条件に合ったときだけ何かが起きるアクションか。先に条件を確かめて止まるものと、else のない if だけでできているもの */
function isConditional(actionId: string): boolean {
  const effect: any[] = getPresentationRules().actions.find((a) => a.id === actionId)?.effect ?? [];
  const isCheck = (step: any) => "matchRequestKeyCards" in step;
  const isIfOnly = (step: any) => { const branch = step.if ?? step.ifResult; return Boolean(branch) && !branch.else; };
  return effect.length > 0 && ("guardCondition" in effect[0] || effect.every((step) => isCheck(step) || isIfOnly(step)));
}

export interface NoEffect {
  readonly requestId: string;
  readonly controller: string;
  readonly actionName: string;
  readonly reason: string;
  /** 解決が終わったか。キーカードが2枚のときは、墓地の一番上を選ぶまで終わらないので、効果の後で記録が分かれる */
  readonly isResolved: boolean;
}

const actionNameOf = (actionId: string) => getPresentationRules().actions.find((a) => a.id === actionId)?.name ?? actionId;

/** 効果を発揮しなかったリクエストを、記録から拾う。対象を失ったもの（common-action.rst「対象条件を確認」）と、効果の条件に合わなかったもの */
export function findNoEffects(events: readonly CanonicalGameEvent[]): NoEffect[] {
  const found: NoEffect[] = [];
  events.forEach((e, start) => {
    if (e.type === "request.resolved" && e.effectSkipped) {
      found.push({ requestId: e.requestId, controller: e.controller, actionName: actionNameOf(e.actionRef), reason: "対象を失い", isResolved: true });
    }
    if (e.type !== "request.resolve.started" || !isConditional(e.actionRef)) return;
    const { requestId, controller, actionRef } = e;
    const after = events.slice(start);
    const resolved = after.find((x) => x.type === "request.resolved" && x.requestId === requestId);
    const end = after.findIndex((x) => x === resolved || (x.type === "stage.popped" && x.requestId === requestId));
    if (end < 0 || after.slice(0, end).some(isTrace) || (resolved?.type === "request.resolved" && resolved.effectSkipped)) return;
    found.push({ requestId, controller, actionName: actionNameOf(actionRef), reason: "条件に合わず", isResolved: resolved !== undefined });
  });
  return found;
}

/** 対象が変わったリクエストの文。例: "「ダウン」の対象: Player A の 英雄 ♥Q → Player A の 一般兵 ♠5" */
export function describeTargetChange(event: RequestTargetChangedEvent, state: any, viewer: PlayerKey | undefined): { actionName: string; change: string } {
  const { components } = getPresentationRules();
  const labelOf = (target: any) => {
    const selection = { targetType: target?.type, targetUnitId: target?.unitId, targetRequestId: target?.requestId, targetPlayerKey: target?.targetPlayerKey } as TargetSelection;
    return PlaytestTargetPresenter.formatTarget(selection, state, viewer ?? SHARED_VIEWER, components).primaryLabel;
  };
  return {
    actionName: actionNameOf(event.actionRef),
    change: `${labelOf(event.previousTarget)} → ${labelOf(event.newTarget)}`,
  };
}
