import type { CanonicalGameEvent, RequestResolvedEvent, RequestTargetChangedEvent } from "../../../domain/log/CanonicalMatchLog";
import type { TargetSelection } from "../../../domain/decision/DecisionCatalog";
import type { PlayerKey } from "../../../domain/decision/DecisionSource";
import { PlaytestTargetPresenter } from "../../decision/PlaytestTargetPresenter";
import { ExpressionEvaluator } from "../../rules/ExpressionEvaluator";
import { findPlacedUnit } from "../../rules/unitLookup";
import { getPresentationRules } from "./PresentationRules";

/** 記録を2人で1つ見るときの、見る人。どちらの持ち主でもないので、伏せた札はどれも見えない扱いになる */
const SHARED_VIEWER = "shared" as PlayerKey;

/** 効果があったと分かる記録。キーカードの移動は、置き場からではないので数えない */
function isTrace(event: CanonicalGameEvent): boolean {
  return ["unit.transformed", "units.reordered", "request.cancelled", "request.target.changed", "zone.shuffled", "card.revealed"].includes(event.type) ||
    (event.type === "card.moved" && event.from.kind === "zone");
}

/** 条件に合ったときだけ何かが起きるアクションか。先に条件を確かめて止まるものと、else のない if だけでできているもの */
function isConditional(actionId: string): boolean {
  const effect: any[] = getPresentationRules().actions.find((a) => a.id === actionId)?.effect ?? [];
  const isCheck = (step: any) => "matchRequestKeyCards" in step || "checkActionTarget" in step;
  const isIfOnly = (step: any) => { const branch = step.if ?? step.ifResult; return Boolean(branch) && !branch.else; };
  return effect.length > 0 && ("guardCondition" in effect[0] || effect.every((step) => isCheck(step) || isIfOnly(step)));
}

const expressions = new ExpressionEvaluator();

/**
 * 条件に合っても、捨てる手札がなければ、何も起きない（内乱）。
 * 何も起きなければ盤面は変わらないので、解決した後の盤面で条件を確かめ直して、どちらだったかを決める。
 */
function conditionalReason(actionId: string, request: any, state: any): string {
  const [first]: any[] = getPresentationRules().actions.find((a) => a.id === actionId)?.effect ?? [];
  const chooses = (first?.if?.then ?? []).some((step: any) => "selectCards" in step);
  if (!chooses) return "条件に合わず";
  const targetPlayerKey = request.targets?.find((t: any) => t.type === "player")?.targetPlayerKey;
  return expressions.evaluateCondition(first.if.condition, { state, playerKey: request.controller, targetPlayerKey }) ? "選べるものがなく" : "条件に合わず";
}

/** 当てはまるものを探す命令と、1つも見つからなかったときの理由。見つからなくてもリクエストでき、そのときは何も起きない */
const NOTHING_FOUND: Record<string, string> = {
  selectTrump: "選べるものがなく",
  selectCards: "選べるものがなく",
  selectUnits: "選べるものがなく",
  moveMatchingUnitsToGraveyard: "当てはまるものがなく",
  moveMatchingUnitsToLife: "当てはまるものがなく",
};

function nothingFoundReason(actionId: string): string | undefined {
  const effect = getPresentationRules().actions.find((a) => a.id === actionId)?.effect ?? [];
  return effect.flatMap((step) => Object.keys(step)).map((name) => NOTHING_FOUND[name]).find((reason) => reason !== undefined);
}

/**
 * リクエストの効果の記録。解決の始まりから、ステージを離れる（即時なら解決が終わる）まで。
 * 途中に選択が入ると、1つの解決がいくつもの判断にまたがるので、matchEvents には対戦の初めからの記録を渡す。
 * 始まりが見つからなければ undefined。
 */
export function effectEvents(matchEvents: readonly CanonicalGameEvent[], requestId: string): readonly CanonicalGameEvent[] | undefined {
  const start = matchEvents.findIndex((e) => e.type === "request.resolve.started" && e.requestId === requestId);
  if (start < 0) return undefined;
  const after = matchEvents.slice(start);
  const end = after.findIndex((e) => (e.type === "stage.popped" || e.type === "request.resolved") && e.requestId === requestId);
  return end < 0 ? after : after.slice(0, end);
}

/**
 * 解決が終わったリクエストが、効果を発揮しなかった理由。発揮したときと、記録からは分からないときは undefined。
 * 対象を失ったこと（common-action.rst「対象条件を確認」）は、解決が終わった記録に書いてある。ほかは、効果の跡がないことから決める。
 * request は解決が終わったリクエスト、state は解決した後の盤面。
 */
export function noEffectReason(resolved: RequestResolvedEvent, matchEvents: readonly CanonicalGameEvent[], request: any, state: any): string | undefined {
  if (resolved.effectSkipped) return "対象を失い";
  const effect = effectEvents(matchEvents, resolved.requestId);
  if (!effect || effect.some(isTrace)) return undefined;
  if (isConditional(resolved.actionRef)) return conditionalReason(resolved.actionRef, request, state);
  // 選べるものはあって、選ばなかった（幻影で0体を選んだ）
  if (effect.some((e) => e.type === "decision.requested" && e.source === "EFFECT_RESOLUTION")) return undefined;
  return nothingFoundReason(resolved.actionRef);
}

/**
 * 効果の最後の「〜の場合、対象の兵士を墓地に移す」に合わず、対象が場に残ったか（瞬殺）。
 * その前の効果（自分の兵士を墓地に移す）は起きているので、「効果を発揮せずに」とは書けない。state は解決した後の盤面。
 */
export function isTargetSpared(request: any, state: any): boolean {
  const effect: any[] = getPresentationRules().actions.find((a) => a.id === request.actionId)?.effect ?? [];
  const last = effect.at(-1)?.if;
  const isLastMove = Boolean(last) && !last.else && last.then.some((step: any) => step.moveToGraveyard?.target === "target");
  return isLastMove && findPlacedUnit(state, request.targets?.[0]?.unitId) !== undefined;
}

export const actionNameOf = (actionId: string) => getPresentationRules().actions.find((a) => a.id === actionId)?.name ?? actionId;

export const componentNameOf = (componentId: string) => getPresentationRules().components.find((c) => c.id === componentId)?.name ?? componentId;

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
