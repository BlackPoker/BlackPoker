import type { UnitAssignment } from "../../domain/decision/DecisionCatalog";
import type { DecisionRequest } from "../../domain/decision/DecisionRequest";
import type { DecisionResponse } from "../../domain/decision/DecisionResponse";
import type { DecisionPolicy } from "../simulation/DecisionPolicy";

/** ブロックの組み合わせを、全部比べる数の上限。10万通りで、PC で約1.5秒（GenomePolicy の foldsContext を使ったとき） */
const MAX_COMPARED = 100_000;

/**
 * ブロックの組み合わせが多すぎて、画面が止まるのを防ぐ（#755）。アタッカー7体に、兵士6体と防壁1体で約109万通りあり、全部比べると1分より長くかかった。
 *
 * 上限を超えるときは、ブロックなしから始めて、ブロッカーを1体か2体足した組み合わせと比べることを、今のままが一番よくなるまで続ける。
 * どれがよいかは、もとの AI が決める。
 */
export function withGradualBlocks(policy: DecisionPolicy, maxCompared = MAX_COMPARED): DecisionPolicy {
  return Object.assign(Object.create(policy), {
    choose(request: Readonly<DecisionRequest>): DecisionResponse {
      const { blockAssignmentStream: stream, blockAssignmentStreamMeta: meta } = request;
      if (!stream || !meta || stream.patternCount <= maxCompared) return policy.choose(request);

      const blockerIds = meta.candidateBlockerUnitIds;
      const additions = [...blockerIds.map((id) => [id]), ...blockerIds.flatMap((id, i) => blockerIds.slice(i + 1).map((other) => [id, other]))];
      let current: readonly UnitAssignment[] = meta.attackerUnitIds.map((sourceUnitId) => ({ sourceUnitId, selectedUnitIds: [] }));
      for (;;) {
        const used = new Set(current.flatMap((a) => a.selectedUnitIds));
        const free = additions.filter((ids) => !ids.some((id) => used.has(id)));
        const next = current
          .flatMap((to) =>
            free.map((ids) => {
              const selectedUnitIds = blockerIds.filter((id) => to.selectedUnitIds.includes(id) || ids.includes(id));
              return current.map((a) => (a === to ? { ...a, selectedUnitIds } : a));
            })
          )
          .filter((assignments) => stream.indexOfAssignment(assignments) !== undefined);
        const compared = [current, ...next];
        const response = policy.choose({
          ...request,
          patterns: [],
          blockAssignmentStream: {
            ...stream,
            patternCount: compared.length,
            *iterateAssignments() {
              yield* compared as UnitAssignment[][];
            },
          },
        });
        if (response.selectedPatternRef === 0) return { ...response, selectedPatternRef: stream.indexOfAssignment(current)! };
        current = compared[response.selectedPatternRef];
      }
    },
  });
}
