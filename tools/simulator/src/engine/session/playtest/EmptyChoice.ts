import type { PlayerKey } from "../../../domain/decision/DecisionSource";
import type { ActionDefinition } from "../../../domain/rules/RulePackage";
import { ActionTargetService } from "../../rules/ActionTargetService";
import { CommandRegistry } from "../../rules/CommandRegistry";
import { ExpressionEvaluator } from "../../rules/ExpressionEvaluator";
import { findSelectableUnits } from "../../rules/selectableUnits";
import { effectStepsOf, getPresentationRules } from "./PresentationRules";

/** 払うコスト（依頼の catalog.costPayments の1つ） */
interface Payment {
  readonly discardedCardIds?: readonly string[];
  readonly sacrificedUnitIds?: readonly string[];
  readonly lifeCount?: number;
}

let registry: CommandRegistry | undefined;

const ZONE_NAMES: Record<string, string> = { hand: "手札", grave: "墓地" };

const UNIT_NAMES: Record<string, string> = { soldier: "兵士", bulwark: "防壁" };

/**
 * 効果の初めの selectUnits が、だれの場の、何を探すか。効果の命令から作る。初めの命令が違うか、だれの場かが決まらなければ undefined。
 * missing(だれ) は、1体もいないことを書く文の初め（「〜がい」）。どの場にユニットが何体いるかは、2人とも見えている。
 */
export function firstUnitChoice(action: any): { args: any; owner: "self" | "opponent"; missing: (who: string) => string } | undefined {
  const args = action?.effect?.[0]?.selectUnits;
  if (!args) return undefined;
  const { relation = "self", decisionPlayer = "self", condition = {} } = args;
  const isOpponentTarget = (action.targets ?? []).some((t: any) => t.type === "player" && t.condition?.relation === "opponent");
  const spec = relation === "decisionPlayer" ? decisionPlayer : relation;
  const owner = ["self", "controller"].includes(spec) ? "self" : spec === "opponent" || (spec === "targetPlayer" && isOpponentTarget) ? "opponent" : undefined;
  if (!owner) return undefined;
  const { characterType, componentType: _, ...others } = condition;
  const name = UNIT_NAMES[characterType] ?? "キャラクター";
  return { args, owner, missing: (who) => (Object.keys(others).length > 0 ? `${who}の場に選べる${name}がい` : `${who}の${name}がい`) };
}

/** 選んだもの（id）がなければ、続き（steps）がどれも起きないか。選んだものを動かした結果を見る命令も、起きないほうに数える */
function areAllSkipped(id: string, steps: readonly Record<string, any>[]): boolean {
  const lost = [id];
  return steps.every((step) => {
    const text = JSON.stringify(step);
    if (!lost.some((name) => text.includes(name))) return false;
    lost.push("movedUnits", ...Object.values(step).flatMap((args) => args?.resultId ?? []));
    return true;
  });
}

interface EmptyChoice {
  readonly action: ActionDefinition;
  /** 何がないか */
  readonly missing: string;
  /** 選ぶものが、場のユニットか。解決までに増えることもある */
  readonly isUnit: boolean;
  /** 続きも、どれも起きないか */
  readonly hasNoEffect: boolean;
}

/**
 * 効果の初めに選ぶものが、今1つもないアクションか。リクエストはできて、コストだけを払うことになる（表にできる切札がないオープンなど）。
 * アクションの名前では分けず、効果の命令と、解決するときと同じ探し方で決める。見るのは、playerKey の切札・手札・墓地と、2人とも見えている場だけ。
 * 墓地から選ぶものは、コストで墓地が増えるなら、何が入るか分からないので、ないとは言わない。
 */
function findEmptyChoice(
  actionId: string,
  state: any,
  playerKey: string,
  payment?: Payment,
  keyCardIds: readonly string[] = []
): EmptyChoice | undefined {
  const { actions, components } = getPresentationRules();
  const action = actions.find((a) => a.id === actionId);
  const [first, ...rest] = (action?.effect ?? []) as readonly Record<string, any>[];
  const { selectTrump, selectCards } = first ?? {};
  const units = firstUnitChoice(action);
  registry ??= new CommandRegistry();

  let missing: string | undefined;
  if (selectTrump) {
    const { turnTo } = selectTrump;
    const found = ActionTargetService.enumerateTrumpsToTurn(turnTo, state, playerKey as PlayerKey, registry.getAbilityEvaluator(), components);
    if (found.length === 0) missing = `${turnTo === "up" ? "表" : "裏"}にできる切札がありません。`;
  } else if (selectCards && ["self", "controller"].includes(selectCards.player ?? "self") && ZONE_NAMES[selectCards.zone]) {
    const { zone } = selectCards;
    if (zone === "grave" && (payment ? payment.lifeCount || payment.discardedCardIds?.length || payment.sacrificedUnitIds?.length : action?.cost)) return undefined;
    const spent = new Set([...keyCardIds, ...(payment?.discardedCardIds ?? [])]);
    const found = registry.getEffectInterpreter().findSelectableCards(selectCards, { state, components } as any, playerKey as PlayerKey);
    if (found.every((card) => spent.has(card.id))) missing = `${ZONE_NAMES[zone]}に、選べるカードがありません。`;
  } else if (units) {
    const found = findSelectableUnits({ ...units.args, relation: units.owner }, { state, playerKey: playerKey as PlayerKey, components });
    if (found.every((unit) => payment?.sacrificedUnitIds?.includes(unit.unitId))) missing = `${units.missing(units.owner === "self" ? "自分" : "対戦相手")}ません。`;
  }
  if (!action || !missing) return undefined;

  // 選んだものを使わない続きがあれば、それは起きる（リアニメイトは、対象のキャラクターを墓地に移す）
  const { id } = selectTrump ?? selectCards ?? units?.args;
  return { action, missing, isUnit: units !== undefined, hasNoEffect: areAllSkipped(id, rest) };
}

/** 選べるものが今1つもなく、続きも起きず、コストだけを払うことになるか */
export function paysOnlyCost(...args: Parameters<typeof findEmptyChoice>): boolean {
  const empty = findEmptyChoice(...args);
  return Boolean(empty?.hasNoEffect && empty.action.cost);
}

/** 自分が受けるダメージが、対象にするリクエストで決まるアクションの、その点数の知らせ（相殺）。キーカードは、2人とも見えている */
export function describeSelfDamage(actionId: string, targetRequestId: string | undefined, state: any): string | undefined {
  const damage = effectStepsOf(actionId).find(([name, args]) => name === "dealDamage" && args.target === "self" && `${args.amount}`.startsWith("targetRequest."))?.[1];
  const targetRequest = state.stage?.requests?.find((r: any) => r.id === targetRequestId);
  if (!damage || !targetRequest) return undefined;
  return `自分が ${new ExpressionEvaluator().resolveBindingValue(damage.amount, { state, targetRequest } as any)} ダメージを受けます`;
}

/** 効果の初めに選ぶものが、今1つもないときの知らせ */
export function describeEmptyChoice(...args: Parameters<typeof findEmptyChoice>): string | undefined {
  const empty = findEmptyChoice(...args);
  if (!empty) return undefined;
  const { action, missing, isUnit, hasNoEffect } = empty;
  if (!hasNoEffect) return missing;
  const costOnly = isUnit ? "このままでは、コストだけを払います。" : "コストだけを払います。";
  // 1ターンの回数が決まっているアクション（アタック）は、選ぶものがなくても、その1回を使う
  const nothing = action.request?.usageLimit ? `このままでは、このターンの${action.name}を使うだけになります。` : "このままでは、何も起きません。";
  return `${missing}${action.cost ? costOnly : nothing}`;
}
