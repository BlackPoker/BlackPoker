import type { PlayerKey, RequiredFirst } from "../../domain/decision/DecisionSource";
import type { ActionDefinition, ComponentDefinition } from "../../domain/rules/RulePackage";
import { findSelectableUnits } from "./selectableUnits";

/**
 * 能力 `requireAction`：「自分のターンに可能な限りアタックアクションをリクエストし、巨人がチャージ状態の場合、アタッカーに指定する。」
 *
 * 作者の答え（docs/work7a_extra_frame_rule_questions.md の Q-013）：ドライブ状態のときと、召喚したターンは、アタックしなくてよい。
 * ターンの最初でなくてよい。エンドが永久にできなくなる作りにはしない。
 * → 今リクエストすれば、このユニットを必ず選ぶことになる間だけ、`before` のアクション（エンド）を選べなくする。
 *   リクエストできるかは、ActionRequestValidator が、ふつうのリクエストと同じ決まりで確かめる。できなければ、エンドは選べる。
 *
 * アタックの後で、もう一度チャージ状態になったとき（U-02）
 * ・直接のアタックは1ターンに1回（act.yaml）なので、もう一度はしない。
 * ・追撃（♡5）のアタックは、その1回に数えない（#671）。追撃のアタックが止められるなどして、チャージ状態で残り、直接のアタックが残っていれば、
 *   直接のアタックもする。アタックするまで、エンドは選べない（もりくまの回答、2026-12-24）。
 * ・追撃を使うことまでは求めない（Q-013）。使ったときは、追撃のアタックでも、このユニットを必ず選ぶ（pickRequiredUnits は、アクションの id だけを見る）。
 */
interface RequireAction {
  readonly actionId: string;
  readonly selection: string;
  readonly before: string;
}

interface RequirementContext {
  readonly state: any;
  readonly playerKey: string;
  readonly actions?: readonly ActionDefinition[];
  readonly components?: readonly ComponentDefinition[];
}

const requirementsOf = (unit: any, components: readonly ComponentDefinition[] = []): RequireAction[] =>
  (components.find((c) => c.id === unit.componentId)?.abilities ?? []).flatMap((a) => a.requireAction ?? []);

/** 候補のうち、アクション actionId の選択 selection で、必ず選ぶユニット */
export function pickRequiredUnits(candidates: readonly any[], actionId: string | undefined, selection: string, components?: readonly ComponentDefinition[]): any[] {
  return candidates.filter((unit) => requirementsOf(unit, components).some((r) => r.actionId === actionId && r.selection === selection));
}

/** 自分の場のユニットのために、先にリクエストしなければならないアクション。before を渡すと、そのアクションの前に要るものだけ */
export function listRequiredFirst({ state, playerKey, actions = [], components }: RequirementContext, before?: string): RequiredFirst[] {
  const found = new Map<string, { actionId: string; before: string; unitIds: string[] }>();
  for (const unit of state?.players?.[playerKey as PlayerKey]?.field ?? []) {
    for (const required of requirementsOf(unit, components)) {
      if (before !== undefined && required.before !== before) continue;
      const selectUnits = (actions.find((a) => a.id === required.actionId)?.effect as any[] | undefined)?.find((step) => step.selectUnits?.id === required.selection)?.selectUnits;
      // 今リクエストしても選べないユニット（ドライブ状態、召喚したターン）のためには、リクエストしなくてよい（Q-013）
      if (!selectUnits || !findSelectableUnits(selectUnits, { state, playerKey, components: components as any }).includes(unit)) continue;
      const key = `${required.actionId} ${required.before}`;
      const entry = found.get(key) ?? { actionId: required.actionId, before: required.before, unitIds: [] };
      entry.unitIds.push(unit.unitId);
      found.set(key, entry);
    }
  }
  return [...found.values()];
}
