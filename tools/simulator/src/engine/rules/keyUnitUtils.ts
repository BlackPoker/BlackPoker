import type { ActionDefinition, ComponentDefinition } from "../../domain/rules/RulePackage";
import { AbilityEvaluator } from "./AbilityEvaluator";
import { getUnitDisplayName } from "./characterUtils";
import type { CommandContext } from "./CommandRegistry";
import { formatCardDisplay } from "./cardUtils";
import { evaluateUnitTargetCondition } from "./targetConditionUtils";
import { findPlacedUnit } from "./unitLookup";

const abilityEvaluator = new AbilityEvaluator();

/**
 * キーユニットにできる、自分の場のユニット（並んでいる順）。source/common/common-action.rst「キーユニット条件」。
 * 向きは見ない。ドライブ状態だと使えないのは、コスト C を払えないからで、コストの側で決まる。
 */
export function listKeyUnits(action: ActionDefinition, state: any, playerKey: string, components: readonly ComponentDefinition[] = []): any[] {
  if (!action.keyUnit) return [];
  const { label, ...condition } = action.keyUnit;
  return (state?.players?.[playerKey]?.field ?? []).filter(
    (unit: any) =>
      evaluateUnitTargetCondition(unit, condition, { components }).isValid &&
      (!label || abilityEvaluator.findGrantedLabels(unit, state, components).includes(label))
  );
}

/** 解決しているリクエストのキーユニット。今の盤面から引く。場にいなければ undefined */
export function findRequestKeyUnit({ state, currentRequest }: Pick<CommandContext, "state" | "currentRequest">): any {
  return findPlacedUnit(state, currentRequest?.keyUnitId)?.unit;
}

/** キーユニットの名前。例: "一般兵 ♠5"。伏せたユニットは、盤面の番号だけ（例: "防壁②"） */
export function nameKeyUnit(unit: any, field: readonly any[]): string {
  const cards = unit.face === "down" ? "" : (unit.cards ?? []).map(formatCardDisplay).join("+");
  return [getUnitDisplayName(unit, field), cards].filter(Boolean).join(" ");
}
