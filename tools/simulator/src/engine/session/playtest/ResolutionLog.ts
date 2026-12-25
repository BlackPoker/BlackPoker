import type { CanonicalGameEvent, RequestResolvedEvent, RequestTargetChangedEvent } from "../../../domain/log/CanonicalMatchLog";
import type { TargetSelection } from "../../../domain/decision/DecisionCatalog";
import type { PlayerKey } from "../../../domain/decision/DecisionSource";
import { PlaytestTargetPresenter } from "../../decision/PlaytestTargetPresenter";
import { toLogSuits } from "../../rules/cardUtils";
import { CommandRegistry } from "../../rules/CommandRegistry";
import { ExpressionEvaluator } from "../../rules/ExpressionEvaluator";
import { getTrumpFaceUpComponent } from "../../rules/trumpUtils";
import { findPlacedUnit } from "../../rules/unitLookup";
import { firstUnitChoice } from "./EmptyChoice";
import { getPresentationRules } from "./PresentationRules";

/** 記録を2人で1つ見るときの、見る人。どちらの持ち主でもないので、伏せた札はどれも見えない扱いになる */
const SHARED_VIEWER = "shared" as PlayerKey;

/** 効果があったと分かる記録。キーカードの移動は、置き場からではないので数えない */
function isTrace(event: CanonicalGameEvent): boolean {
  return ["unit.transformed", "units.reordered", "request.cancelled", "request.target.changed", "zone.searched", "zone.shuffled", "card.revealed"].includes(event.type) ||
    (event.type === "card.moved" && event.from.kind === "zone");
}

/** 条件に合ったときだけ何かが起きるアクションか。先に条件を確かめて止まるものと、else のない if だけでできているもの */
function isConditional(actionId: string): boolean {
  const effect: any[] = getPresentationRules().actions.find((a) => a.id === actionId)?.effect ?? [];
  const isCheck = (step: any) => ["matchRequestKeyCards", "checkActionTarget", "checkActiveComponent"].some((name) => name in step);
  const isIfOnly = (step: any) => { const branch = step.if ?? step.ifResult; return Boolean(branch) && !branch.else; };
  return effect.length > 0 && ("guardCondition" in effect[0] || effect.every((step) => isCheck(step) || isIfOnly(step)));
}

const expressions = new ExpressionEvaluator();
let registry: CommandRegistry | undefined;

/** 理由の分からない不発の文 */
const UNMET = "条件に合わず";

/** 効果の条件の式（&& で分けた1つずつ）と、それに合わなかったときの理由。式を足すと、ここに書くまで「条件に合わず」になる */
const UNMET_REASONS: Record<string, string> = {
  "targetRequest.keyCards.count == 2 || key.rankValue >= targetRequest.keyCards.first.rankValue": "キーカードの数字が足りず",
  "target.size != 0": "対象のサイズが0なので",
  "target.size % keyCards.diamond.rankValue == 0": "対象のサイズを♢の数字で割り切れず",
  "target.size <= keyUnit.size": "対象のサイズのほうが大きく",
  "targetPlayer.hand.count >= self.hand.count": "対戦相手の手札のほうが少なく",
  "keyCards.sameAsTarget.count >= 1": "対象と同じカードでなく",
  "movedUnits.totalSize >= target.size": "サイズの合計が足りず",
};
const clausesOf = (condition: string): string[] => condition.split("&&").map((clause) => clause.trim());

/** 「切札の♠Kが表の場合」に合わなかった理由。使った切札は、リクエストしたときは表で、2人とも見ている */
function inactiveTrumpReason({ component }: any, request: any, state: any): string {
  const { components } = getPresentationRules();
  const trump = (state.players?.[request.controller]?.trumps ?? []).find((t: any) => getTrumpFaceUpComponent(t, components)?.id === component);
  if (!trump) return "切札がなくなり";
  return trump.face === "down" ? "切札が裏になり" : UNMET;
}

/**
 * 条件に合わず、何も起きなかった理由。条件に合っても、捨てる手札がなければ、何も起きない（内乱）。
 * 何も起きなければ盤面は変わらないので、式がいくつもあるときと、続きに選ぶものがあるときは、解決した後の盤面で確かめ直して、どれだったかを決める。
 */
function conditionalReason(actionId: string, request: any, state: any): string {
  const [first]: any[] = getPresentationRules().actions.find((a) => a.id === actionId)?.effect ?? [];
  if (first?.checkActiveComponent) return inactiveTrumpReason(first.checkActiveComponent, request, state);
  if (first?.checkActionTarget) return `${actionNameOf(first.checkActionTarget.action)}の対象にできず`;
  if (first?.matchRequestKeyCards) return "同じカードがなく";

  const clauses = clausesOf(first?.guardCondition?.condition ?? first?.if?.condition ?? "");
  const chooses = (first?.if?.then ?? []).some((step: any) => "selectCards" in step);
  if (clauses.length === 1 && !chooses) return UNMET_REASONS[clauses[0]] ?? UNMET;

  registry ??= new CommandRegistry();
  const { components } = getPresentationRules();
  const targetPlayerKey = request.targets?.find((t: any) => t.type === "player")?.targetPlayerKey;
  const targetComponent = findPlacedUnit(state, request.targets?.[0]?.unitId)?.unit;
  if (!targetComponent && clauses.some((clause) => clause.includes("target."))) return UNMET; // 確かめ直せない
  const context: any = { state, components, playerKey: request.controller, targetPlayerKey, targetComponent, keyCards: request.keyCards, currentRequest: request };
  const unmet = clauses.find((clause) => !expressions.evaluateCondition(clause, context, registry!.getAbilityEvaluator()));
  if (unmet) return UNMET_REASONS[unmet] ?? UNMET;
  return chooses ? "選べるものがなく" : UNMET;
}

/** 当てはまるものを探す命令と、1つも見つからなかったときの理由。見つからなくてもリクエストでき、そのときは何も起きない */
const NOTHING_FOUND: Record<string, string> = {
  selectTrump: "選べるものがなく",
  selectCards: "選べるものがなく",
  selectUnits: "選べるものがなく",
  moveCardToTrump: "選べるものがなく",
  moveMatchingUnitsToGraveyard: "当てはまるものがなく",
  moveMatchingUnitsToLife: "当てはまるものがなく",
};

function nothingFoundReason(actionId: string): string | undefined {
  const action = getPresentationRules().actions.find((a) => a.id === actionId);
  const units = firstUnitChoice(action);
  if (units) return `${units.missing(units.owner === "self" ? "発動者" : "対戦相手")}ないため`; // 2人で1つの記録を見るので、「自分」とは書かない
  const effect = action?.effect ?? [];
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
 * 効果の最後の「〜の場合、対象の兵士を墓地に移す」に合わず、対象が場に残ったときの理由（瞬殺）。残っていなければ undefined。
 * その前の効果（自分の兵士を墓地に移す）は起きているので、「効果を発揮せずに」とは書けない。state は解決した後の盤面。
 */
export function targetSparedReason(request: any, state: any): string | undefined {
  const effect: any[] = getPresentationRules().actions.find((a) => a.id === request.actionId)?.effect ?? [];
  const last = effect.at(-1)?.if;
  const isLastMove = Boolean(last) && !last.else && last.then.some((step: any) => step.moveToGraveyard?.target === "target");
  if (!isLastMove || findPlacedUnit(state, request.targets?.[0]?.unitId) === undefined) return undefined;
  // 1体も移せなかったときは「兵士がいないため」と、もう書いてある。残るのは、合計が足りなかったときだけ
  return UNMET_REASONS[clausesOf(last.condition).at(-1)!] ?? UNMET;
}

export const actionNameOf = (actionId: string) => getPresentationRules().actions.find((a) => a.id === actionId)?.name ?? actionId;

/** 対象が変わったリクエストの文。例: "「ダウン」の対象: Player A の 英雄 ♡Q → Player A の 一般兵 ♠5" */
export function describeTargetChange(event: RequestTargetChangedEvent, state: any, viewer: PlayerKey | undefined): { actionName: string; change: string } {
  const { components } = getPresentationRules();
  const labelOf = (target: any) => {
    const selection = { targetType: target?.type, targetUnitId: target?.unitId, targetRequestId: target?.requestId, targetPlayerKey: target?.targetPlayerKey } as TargetSelection;
    return toLogSuits(PlaytestTargetPresenter.formatTarget(selection, state, viewer ?? SHARED_VIEWER, components).primaryLabel);
  };
  return {
    actionName: actionNameOf(event.actionRef),
    change: `${labelOf(event.previousTarget)} → ${labelOf(event.newTarget)}`,
  };
}
