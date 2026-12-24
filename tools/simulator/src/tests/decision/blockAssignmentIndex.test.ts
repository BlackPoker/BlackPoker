/** 割り当ての番号と、番号の割り当てと、全部の数を計算で求めた結果が、1つずつ数えた結果と同じこと（#734、#755） */
import { describe, it, expect } from "vitest";
import { LegalPatternGenerator } from "../../engine/decision/LegalPatternGenerator";
import { canAssignBlocker, findExactMatchPatternRef, isAssignmentExactMatch, type AttackerBlockMap } from "../../ui/decision/blockAssignmentUtils";

const units = (prefix: string, count: number, kind: string, componentId: string) => Array.from({ length: count }, (_, i) => ({ unitId: `${prefix}${i}`, kind, componentId }));
const soldiers = (count: number) => units("s", count, "一般兵", "character.soldier"), bulwarks = (count: number) => units("w", count, "防壁", "character.bulwark");
const attackers = (count: number) => units("a", count, "一般兵", "character.soldier");
const provider = (a: number, blockers: any[]) => LegalPatternGenerator.createBlockAssignmentStreamProvider(attackers(a), blockers);

/** ありうる割り当てを、合法でないものも含めて全部作る（ブロッカーごとに、どのアタッカーをブロックするか。2体をブロックするものも入る） */
function* everyMap(a: number, blockerIds: readonly string[]): Generator<AttackerBlockMap> {
  const total = 2 ** (a * blockerIds.length);
  for (let bits = 0; bits < total; bits++) {
    yield Object.fromEntries(attackers(a).map(({ unitId }, i) => [unitId, blockerIds.filter((_, j) => bits & (1 << (i * blockerIds.length + j)))]));
  }
}

describe("ブロックの割り当ての番号", () => {
  it("並んだ割り当てそれぞれの番号が、何番目かと同じ。番号から、同じ割り当てに戻る", () => {
    for (let a = 0; a <= 4; a++) for (let s = 0; s <= 4; s++) for (let w = 0; w <= 2; w++) {
      // 防壁と兵士が混ざった並びでも同じ
      for (const blockers of [[...soldiers(s), ...bulwarks(w)], [...bulwarks(w), ...soldiers(s)], [...soldiers(s).slice(0, 1), ...bulwarks(w), ...soldiers(s).slice(1)]]) {
        const stream = provider(a, blockers);
        let index = 0;
        for (const assignments of stream.iterateAssignments()) {
          if (stream.indexOfAssignment(assignments) !== index || JSON.stringify(stream.getAssignmentAt(index)) !== JSON.stringify(assignments)) throw new Error(`${a}/${s}/${w} の ${index} 番目`);
          index++;
        }
        expect(index).toBe(stream.patternCount);
        expect([-1, 0.5, index].map((i) => stream.getAssignmentAt(i))).toEqual([undefined, undefined, undefined]);
      }
    }
  });

  it("合法でない割り当ても含めて、画面で選べるかどうかと番号が、全部並べて調べた結果と同じ", () => {
    for (const [a, s, w] of [[2, 3, 1], [3, 2, 1], [2, 2, 2]]) {
      const blockers = [...soldiers(s), ...bulwarks(w)], ids = blockers.map((b) => b.unitId);
      const stream = provider(a, blockers), listed = [...stream.iterateAssignments()];
      const effects = listed.map((assignments) => ({ selectionType: "unitAssignment", assignments, summary: "" })) as any[];
      for (const map of everyMap(a, ids)) {
        const found = listed.findIndex((assignments) => isAssignmentExactMatch(map, assignments));
        expect(findExactMatchPatternRef(map, [], stream)).toBe(found < 0 ? null : found);
        if (found < 0) continue; // 画面で作れるのは、合法な割り当てから1体ずつ足したものだけ
        for (const attacker of Object.keys(map)) for (const id of ids) expect(canAssignBlocker(map, attacker, id, [], stream)).toBe(canAssignBlocker(map, attacker, id, effects));
      }
    }
  });

  it("選んだ順、知らないユニット、同じブロッカーの重なり", () => {
    const stream = provider(2, [...soldiers(3), ...bulwarks(1)]);
    const at = (map: AttackerBlockMap) => findExactMatchPatternRef(map, [], stream);
    expect(at({ a0: ["s2", "s0"], a1: [] })).toBe(at({ a0: ["s0", "s2"] }));
    expect(at({ a0: ["s2", "s0"] })).not.toBeNull();
    expect([at({ a0: ["x"] }), at({ x: ["s0"] }), at({ a0: ["s0", "s0"] }), at({ a0: ["s0"], a1: ["s0"] }), at({ a0: ["s0", "w0"] })]).toEqual([null, null, null, null, null]);
  });
});
