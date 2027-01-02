import type { DecisionRequest } from "../../domain/decision/DecisionRequest";
import type { PlayerKey } from "../../domain/decision/DecisionSource";
import type { TriggeredActionRequest } from "../../domain/rules/RulePackage";
import { ObservationFactory } from "../decision/ObservationFactory";
import { ExpressionEvaluator } from "./ExpressionEvaluator";

const evaluator = new ExpressionEvaluator();

/**
 * 処理したときの違いを表す文字列。同じなら、どちらを先に処理しても区別がつかない（世代交代が2つ誘発したときなど）。
 * 同じアクションでも、効果が、誘発した出来事の値（`sourceEvent.…`。暴動の、捨てた枚数）を読むなら、その値が違えば別のもの。
 */
function identityOf({ actionId, action, sourceEvent }: TriggeredActionRequest): string {
  const paths = JSON.stringify(action.effect ?? []).match(/sourceEvent\.[\w.]+/g) ?? [];
  return JSON.stringify([actionId, ...paths.map((path) => evaluator.resolveBindingValue(path, { sourceEvent } as any) ?? null)]);
}

/** 処理する順番を選ぶときの選択肢。区別がつかないものは、初めの1つだけにする */
export function distinctTriggers(requests: readonly TriggeredActionRequest[]): TriggeredActionRequest[] {
  const seen = new Set<string>();
  return requests.filter((r) => {
    const identity = identityOf(r);
    return !seen.has(identity) && seen.add(identity);
  });
}

/** 次に処理する誘発を選ぶ、判断の依頼（[5-D-2]）。選択肢の値は、誘発の id */
export function createTriggerOrderRequest(
  state: any,
  choices: readonly TriggeredActionRequest[],
  { stateVersion, matchId, components }: { stateVersion: number; matchId: string; components: readonly any[] }
): DecisionRequest {
  const playerId = choices[0].controller as PlayerKey;
  return {
    protocolVersion: "1.0.0",
    decisionId: `dec-trigger-order-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    stateVersion,
    matchId,
    playerId,
    source: { type: "TRIGGER_ORDER", playerId },
    observation: ObservationFactory.createObservation(state, playerId, { components }),
    catalog: {
      actions: [],
      cardSelections: [],
      unitSelections: [],
      costPayments: [],
      targetSelections: [],
      effectSelections: choices.map(({ id, action }) => ({ selectionType: "trigger", selectedValues: [id], summary: action.name })),
      orderSelections: [],
    },
    patterns: choices.map(({ id }, index) => ({ patternId: `trigger-order-${index}-${id}`, kind: "EFFECT_SELECTION", effectSelectionRef: index })),
  };
}
