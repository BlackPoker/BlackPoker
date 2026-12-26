/** ブロックの組み合わせが多すぎるときに、全部は比べずに、少しずつ足して決める（#755） */
import { describe, expect, it, vi } from "vitest";
import { UnitAssignment } from "../../domain/decision/DecisionCatalog";
import { DecisionRequest } from "../../domain/decision/DecisionRequest";
import { DecisionFeatureEncoder } from "../../engine/ai/DecisionFeatureEncoder";
import { GenomePolicy } from "../../engine/ai/GenomePolicy";
import { GenomeScorer } from "../../engine/ai/GenomeScorer";
import { LegalPatternGenerator } from "../../engine/decision/LegalPatternGenerator";
import { PlaytestPolicyFactory } from "../../engine/playtest/PlaytestPolicyFactory";
import { withGradualBlocks } from "../../engine/playtest/withGradualBlocks";
import { DecisionPolicy } from "../../engine/simulation/DecisionPolicy";
import extraStudentJson from "../../data/ai/extra-student.json";
import { act, extraRules, unitOf, waiting } from "../rules-vnext/extraGame";
import { choose, pairBoard, passToChoice } from "../rules-vnext/extraPairs";

const units = (name: string, count: number, componentId: string) => Array.from({ length: count }, (_, i) => ({ unitId: `${name}${i}`, componentId }));

function request(attackerCount: number, soldiers: number, bulwarks: number): DecisionRequest {
  const attackers = units("a", attackerCount, "character.soldier");
  const blockers = [...units("s", soldiers, "character.soldier"), ...units("b", bulwarks, "character.bulwark")];
  const stream = LegalPatternGenerator.createBlockAssignmentStreamProvider(attackers, blockers, extraRules.components);
  return {
    decisionId: "d", stateVersion: 1, playerId: "p1", source: { type: "EFFECT_RESOLUTION" }, patterns: [],
    blockAssignmentStream: stream,
    blockAssignmentStreamMeta: { attackerUnitIds: attackers.map((u) => u.unitId), candidateBlockerUnitIds: blockers.map((u) => u.unitId), patternCount: stream.patternCount },
  } as any;
}

/** どのブロッカーをどのアタッカーに当てるとよいかを、点の合計で決める AI。比べた数を数える */
function byPoints(point: (attacker: string, blocker: string) => number) {
  const count = { compared: 0, requests: [] as DecisionRequest[] };
  const policy: DecisionPolicy = {
    descriptor: { kind: "test", policyVersion: 1 },
    choose: (q) => {
      count.requests.push(q);
      let best = -Infinity, selectedPatternRef = 0, index = 0;
      for (const list of q.blockAssignmentStream!.iterateAssignments()) {
        const total = list.reduce((sum, a) => sum + a.selectedUnitIds.reduce((s, b) => s + point(a.sourceUnitId, b), 0), 0);
        if (total > best) [best, selectedPatternRef] = [total, index];
        index++;
      }
      count.compared += index;
      return { decisionId: q.decisionId, stateVersion: q.stateVersion, selectedPatternRef };
    },
  };
  return { policy, count };
}
const blocksOf = (list: readonly UnitAssignment[]) => Object.fromEntries(list.filter((a) => a.selectedUnitIds.length > 0).map((a) => [a.sourceUnitId, a.selectedUnitIds]));

/** 兵士 a 体でアタックされて、兵士 s 体と防壁 b 体で、ブロックを決めるところ */
function attacked(a: number, s: number, b: number) {
  const SOLDIERS = ["S5", "H5", "D6", "C6", "S6", "H6", "S7"], BULWARKS = ["-C2", "-H2"];
  const board = pairBoard({ field: SOLDIERS.slice(0, a) }, { field: [...SOLDIERS.slice(0, s), ...BULWARKS.slice(0, b)] });
  act(board.session, { action: "action.attack" });
  passToChoice(board.session);
  choose(board.session, SOLDIERS.slice(0, a).join(" "));
  passToChoice(board.session);
  return { ...board, request: waiting(board.session) };
}

describe("対戦で育てた AI のブロック", () => {
  it.each([["extra-student", "mast-extra"], ["pack-student", "standard-pack"]] as const)("%s：約109万通りあっても、少しだけ比べて決め、そのとおりにブロックする", (policyId, regulationId) => {
    const { session, request, foe } = attacked(7, 6, 1);
    const stream = request.blockAssignmentStream!;
    expect(stream.patternCount).toBe(8 ** 6 + 7 * 7 ** 6);
    const encode = DecisionFeatureEncoder.encodeBlockAssignmentValues;
    let compared = 0;
    const spy = vi.spyOn(DecisionFeatureEncoder, "encodeBlockAssignmentValues").mockImplementation((...args) => {
      if (++compared > 5000) throw new Error("比べすぎ");
      return encode(...args);
    });
    const response = PlaytestPolicyFactory.createPolicy(policyId, 1, "p2", regulationId).choose(request);
    spy.mockRestore();
    expect(compared).toBeGreaterThan(0);
    const assignments = stream.getAssignmentAt(response.selectedPatternRef)!;
    expect(stream.indexOfAssignment(assignments)).toBe(response.selectedPatternRef);
    session.submitDecision(response as any);
    const blocking = assignments.flatMap((a) => a.selectedUnitIds).sort();
    expect(foe.field.filter((u: any) => u.battle?.role === "blocker").map((u: any) => u.unitId).sort()).toEqual(blocking);
  });

  it("盤面と重みの掛け算を先に済ませても、点と手は同じ", () => {
    const [once, everyTime] = [true, false].map((foldsContext) => new GenomePolicy(extraStudentJson as any, undefined, foldsContext));
    for (const [a, s, b] of [[1, 1, 1], [2, 3, 1], [3, 3, 2]]) {
      const { request } = attacked(a, s, b);
      expect(once.choose(request)).toEqual(everyTime.choose(request));
      const features = DecisionFeatureEncoder.encode(request), dna = extraStudentJson as any;
      const scores = GenomeScorer.score(features, GenomeScorer.foldContext(features.context.values, dna)).map((p) => p.score);
      GenomeScorer.score(features, dna).forEach((p, i) => expect(scores[i]).toBeCloseTo(p.score, 9));
    }
  });

  it("先に済ませるのは、そう指定したときだけ。前からある AI の点は、最後の桁まで変えない", () => {
    const { request } = attacked(2, 3, 1);
    const spy = vi.spyOn(GenomeScorer, "foldContext");
    new GenomePolicy(extraStudentJson as any).choose(request);
    expect(spy).not.toHaveBeenCalled();
    new GenomePolicy(extraStudentJson as any, undefined, true).choose(request);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("withGradualBlocks", () => {
  // s0 と s3 は a0、s1 は a5 に当てるとよい。s2 は、どこに当てても損
  const GOOD: Record<string, string> = { s0: "a0", s3: "a0", s1: "a5" };
  const point = (attacker: string, blocker: string) => (blocker === "s2" ? -1 : GOOD[blocker] === attacker ? 2 : -2);

  it("約4300万通りでも、少しだけ比べて、一番よい組み合わせの番号を返す", () => {
    const q = request(8, 8, 0);
    expect(q.blockAssignmentStream!.patternCount).toBe(9 ** 8);
    const { policy, count } = byPoints(point);
    const { selectedPatternRef, ...rest } = withGradualBlocks(policy).choose(q);
    const best = q.blockAssignmentStreamMeta!.attackerUnitIds.map((sourceUnitId) => ({ sourceUnitId, selectedUnitIds: ["s0", "s1", "s2", "s3"].filter((b) => GOOD[b] === sourceUnitId) }));
    expect(selectedPatternRef).toBe(q.blockAssignmentStream!.indexOfAssignment(best));
    expect(rest).toEqual({ decisionId: "d", stateVersion: 1 });
    expect(count.compared).toBeLessThan(2000);
  });

  it("防壁は1体でだけブロックできる。できない組み合わせは比べない", () => {
    const q = request(2, 2, 2);
    const { policy, count } = byPoints((attacker) => (attacker === "a0" ? 2 : 1));
    const { selectedPatternRef } = withGradualBlocks(policy, 1).choose(q);
    const stream = q.blockAssignmentStream!;
    for (const shown of count.requests) {
      for (const list of shown.blockAssignmentStream!.iterateAssignments()) expect(stream.indexOfAssignment(list)).toBeDefined();
    }
    expect(blocksOf(stream.getAssignmentAt(selectedPatternRef)!)).toEqual({ a0: ["s0", "s1"], a1: ["b0"] });
  });

  it("1体ずつでは損でも、2体そろえばよいブロックを見つける", () => {
    const q = request(3, 3, 0);
    const policy: DecisionPolicy = {
      descriptor: { kind: "test", policyVersion: 1 },
      choose: ({ decisionId, stateVersion, blockAssignmentStream }) => {
        const points = [...blockAssignmentStream!.iterateAssignments()].map((list) => list.reduce((sum, a) => sum + [0, -1, 5, 4][a.selectedUnitIds.length], 0));
        return { decisionId, stateVersion, selectedPatternRef: points.indexOf(Math.max(...points)) };
      },
    };
    const { selectedPatternRef } = withGradualBlocks(policy, 1).choose(q);
    expect(blocksOf(q.blockAssignmentStream!.getAssignmentAt(selectedPatternRef)!)).toEqual({ a0: ["s0", "s1"] });
  });

  it("上限までのときと、ブロックでない判断は、依頼をそのまま渡す", () => {
    const small = request(2, 2, 0);
    const other = { ...request(8, 8, 0), blockAssignmentStream: undefined, blockAssignmentStreamMeta: undefined };
    const seen: DecisionRequest[] = [];
    const policy: DecisionPolicy = { descriptor: { kind: "test", policyVersion: 1 }, choose: (q) => (seen.push(q), { decisionId: q.decisionId, stateVersion: 1, selectedPatternRef: 3 }) };
    for (const q of [small, other]) expect(withGradualBlocks(policy).choose(q).selectedPatternRef).toBe(3);
    expect(seen[0]).toBe(small);
    expect(seen[1]).toBe(other);
  });
});
