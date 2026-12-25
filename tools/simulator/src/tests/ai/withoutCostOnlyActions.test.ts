/** 選べるものが1つもなく、コストだけを払うことになる手を、AI に見せる候補から外す（#755）。重みは差し替えるので、重みによることは調べない */
import { describe, expect, it, vi } from "vitest";
import { DecisionRequest } from "../../domain/decision/DecisionRequest";
import { LegalPattern } from "../../domain/decision/LegalPattern";
import { GenomePolicy } from "../../engine/ai/GenomePolicy";
import { PlaytestPolicyFactory } from "../../engine/playtest/PlaytestPolicyFactory";
import { findCostOnlyPatterns, withoutCostOnlyActions } from "../../engine/playtest/withoutCostOnlyActions";
import { SeededRandom } from "../../engine/random/RandomSource";
import { paysOnlyCost } from "../../engine/session/playtest/EmptyChoice";
import { DecisionPolicy, RandomPolicy } from "../../engine/simulation/DecisionPolicy";
import { SimulationRunner } from "../../engine/simulation/SimulationRunner";
import { withoutRepeats } from "../../engine/simulation/withoutRepeats";
import { startExtra } from "../fixtures/extraOpening/extraMatch";
import { board, refresh, Side } from "../rules-vnext/extraGame";
import { pairBoard } from "../rules-vnext/extraPairs";

const actionOf = ({ catalog }: DecisionRequest, p: LegalPattern) => catalog.actions[p.actionSelectionRef ?? -1]?.actionId ?? p.kind;
/** 外す手のアクション */
const removed = (request: DecisionRequest) => [...new Set([...findCostOnlyPatterns(request)].map((i) => actionOf(request, request.patterns[i])))];
const actions = (request: DecisionRequest) => [...new Set(request.patterns.map((p) => actionOf(request, p)))];

/** 最後の候補を選ぶ AI。見せられた候補を seen に残す */
function lastPattern() {
  const seen: (readonly LegalPattern[])[] = [];
  const policy: DecisionPolicy = {
    descriptor: { kind: "test", policyVersion: 1, name: "最後の候補" },
    choose: ({ decisionId, stateVersion, patterns }) => {
      seen.push(patterns);
      return { decisionId, stateVersion, selectedPatternRef: patterns.length - 1 };
    },
  };
  return { policy, seen };
}

/** 表にできる切札がなく、手札は2枚。クイックオープンは、コストで手札が2枚減るだけになる */
const NO_SECRET: Side = { trumps: ["SA", "C9"], hand: ["H3", "H4"], field: ["H8"] };

describe("外す手", () => {
  it.each<[string, Side, Side, string, boolean]>([
    ["表にできる切札がない", NO_SECRET, {}, "action.quickOpen", true],
    ["裏切札がある", { ...NO_SECRET, trumps: ["SA", "-C9"] }, {}, "action.quickOpen", false],
    ["手札がない", { field: ["H8"] }, {}, "action.setBulwark", true],
    ["手札がある", NO_SECRET, {}, "action.setBulwark", false],
    ["相手のキャラクターがいない", { field: ["CJ+S5"] }, {}, "action.knightSweep", true],
    ["相手の伏せた防壁がいる", { field: ["CJ+S5"] }, { field: ["-H2"] }, "action.knightSweep", false],
    ["何も起きないが、コストもない", { trumps: ["S7"] }, { field: ["C9"] }, "action.instantKill", false],
    ["手札がないが、キーユニットが手札に戻る", { trumps: ["C4"], field: ["C5"] }, {}, "action.switch", false],
  ])("%s", (_, mine, theirs, action, expected) => {
    const request = refresh(pairBoard(mine, theirs).session);
    expect(actions(request)).toContain(action);
    expect(removed(request).includes(action)).toBe(expected);
  });

  it("同じアクションでも、コストとキーカードごとに決める", () => {
    const { session, me } = board({ trumps: ["DA"], hand: ["H3"] });
    const request = refresh(session);
    const pattern = request.patterns.find((p) => actionOf(request, p) === "action.quickSetBulwark")!;
    const { costPayments, cardSelections } = request.catalog;
    const payment = costPayments[pattern.costPaymentRef!];
    expect(payment.discardedCardIds).toEqual([me.hand[0].id]);
    // 手札の1枚を、コストで捨てる、何にも使わない、キーカードにする
    const catalog = { ...request.catalog, costPayments: [...costPayments, { ...payment, discardedCardIds: [] }], cardSelections: [...cardSelections, { cardIds: [me.hand[0].id] }] };
    const free = { ...pattern, costPaymentRef: costPayments.length };
    const patterns = [pattern, free, { ...free, keyCardSelectionRef: cardSelections.length }];
    expect([...findCostOnlyPatterns({ ...request, catalog, patterns } as DecisionRequest)]).toEqual([0, 2]);
  });

  it("効果の中で選ぶことは、外さない", () => {
    const request = refresh(board(NO_SECRET).session);
    expect(findCostOnlyPatterns(request).size).toBeGreaterThan(0);
    expect(findCostOnlyPatterns({ ...request, source: { ...request.source, type: "EFFECT_RESOLUTION" } as any }).size).toBe(0);
  });

  it("見えない札（相手の手札・ライフ・パック・伏せた防壁と切札、自分のライフ）を入れ替えても、外す手は変わらない", () => {
    for (const theirs of [{ trumps: ["-H7", "-S2"], field: ["-H2", "-D9"], hand: ["C5", "D3"] }, { trumps: ["-H7", "-S2"], hand: ["C5", "D3"] }]) {
      const { session, me, foe } = pairBoard({ ...NO_SECRET, field: ["CJ+S5"] }, theirs);
      const before = refresh(session);
      const hidden = [me.life, foe.life, foe.hand, foe.pack.cards, foe.field.flatMap((u: any) => u.cards), foe.trumps.flatMap((u: any) => u.cards)].flat();
      const faces = hidden.map(({ suit, rank, value }) => ({ suit, rank, value }));
      hidden.forEach((card, i) => Object.assign(card, faces[(i + 7) % faces.length]));
      const after = refresh(session);
      expect(removed(before)).toEqual(expect.arrayContaining(["action.quickOpen", ...(theirs.field ? [] : ["action.knightSweep"])]));
      expect([after.patterns.length, ...findCostOnlyPatterns(after)]).toEqual([before.patterns.length, ...findCostOnlyPatterns(before)]);
    }
  });
});

describe("AI に見せる候補", () => {
  it("外す手だけを見せない。返す番号は、元の一覧の番号", () => {
    const request = refresh(board(NO_SECRET).session);
    const { policy, seen } = lastPattern();
    const { selectedPatternRef, ...rest } = withoutCostOnlyActions(policy).choose(request);
    const costOnly = findCostOnlyPatterns(request);
    expect(seen[0]).toEqual(request.patterns.filter((_, i) => !costOnly.has(i)));
    expect(request.patterns[selectedPatternRef]).toBe(seen[0].at(-1));
    expect(rest).toEqual({ decisionId: request.decisionId, stateVersion: request.stateVersion });
  });

  it("外すと何も残らないときと、外すものがないときは、依頼をそのまま渡す", () => {
    const request = refresh(board(NO_SECRET).session);
    const costOnly = findCostOnlyPatterns(request);
    for (const patterns of [request.patterns.filter((_, i) => costOnly.has(i)), request.patterns.filter((_, i) => !costOnly.has(i))]) {
      const { policy, seen } = lastPattern();
      expect(withoutCostOnlyActions(policy).choose({ ...request, patterns }).selectedPatternRef).toBe(patterns.length - 1);
      expect(seen[0]).toBe(patterns);
    }
  });

  it("withoutRepeats と一緒に使っても、番号がずれない。残りがコストだけの手になっても、繰り返しは止まる", () => {
    const request = refresh(board(NO_SECRET).session);
    const { policy, seen } = lastPattern();
    const ai = withoutRepeats(withoutCostOnlyActions(policy));
    const chosen: string[] = [];
    for (let i = 0; i < actions(request).length; i++) {
      const { selectedPatternRef } = ai.choose({ ...request, decisionId: `${request.decisionId}-${i}` });
      expect(request.patterns[selectedPatternRef]).toBe(seen[i].at(-1));
      chosen.push(actionOf(request, request.patterns[selectedPatternRef]));
    }
    // 同じ盤面に戻るたびに、まだリクエストしていないアクションを選ぶ。コストだけの手は、最後に残る
    expect([...chosen].sort()).toEqual(actions(request).sort());
    expect(chosen.slice(-removed(request).length).sort()).toEqual(removed(request).sort());
  });
});

describe("マスター＋エクストラの対戦", () => {
  it("エクストラの練習相手の重みには、コストだけを払う手を見せない", () => {
    const request = refresh(board(NO_SECRET).session);
    const choose = vi.spyOn(GenomePolicy.prototype, "choose");
    PlaytestPolicyFactory.createPolicy("extra-student", 1, "p1", "mast-extra").choose(request);
    const shown = choose.mock.calls[0][0].patterns;
    choose.mockRestore();
    const costOnly = findCostOnlyPatterns(request);
    expect(costOnly.size).toBeGreaterThan(0);
    expect(shown).toEqual(request.patterns.filter((_, i) => !costOnly.has(i)));
  });

  const random = (seed: number) => new RandomPolicy(new SeededRandom(seed), "random");

  it.each<[string, (seed: number, seat: string) => DecisionPolicy, number]>([
    ["エクストラの練習相手", (seed, seat) => PlaytestPolicyFactory.createPolicy("extra-student", seed, seat, "mast-extra"), 0], // 重みによっては、コストだけの手が出る前に終わる
    ["でたらめに選ぶ AI", (seed, seat) => withoutCostOnlyActions(random(seat === "p1" ? seed : seed + 1000)), 1],
  ])("%s：コストだけを払う手を、1つも打たない", (_, create, leastAvoided) => {
    let avoided = 0;
    for (const seed of [755, 756, 757]) {
      const { session } = startExtra({ seedInput: String(seed) });
      const watch = (ai: DecisionPolicy): DecisionPolicy => ({
        descriptor: ai.descriptor,
        choose: (request) => {
          const costOnly = findCostOnlyPatterns(request);
          // 見えるものだけで決めた答えが、本当の盤面で決めた答えと同じ
          const { catalog, playerId, patterns } = request;
          const isCostOnly = (p: LegalPattern) => p.kind === "ACTION" && request.source.type === "ACTION_REQUEST" && paysOnlyCost(
            catalog.actions[p.actionSelectionRef!].actionId, session.state, playerId, catalog.costPayments[p.costPaymentRef ?? -1], catalog.cardSelections[p.keyCardSelectionRef ?? -1]?.cardIds);
          expect([...patterns.keys()].filter((i) => isCostOnly(patterns[i]))).toEqual([...costOnly]);
          const response = ai.choose(request);
          expect(costOnly.has(response.selectedPatternRef)).toBe(false);
          avoided += costOnly.size;
          return response;
        },
      });
      const result = SimulationRunner.run(session, { p1: watch(create(seed, "p1")), p2: watch(create(seed, "p2")) }, { maxDecisions: 3000 });
      expect(result.completed).toBe(true);
    }
    expect(avoided).toBeGreaterThanOrEqual(leastAvoided);
  });
});
