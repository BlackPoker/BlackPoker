/**
 * AI が、同じターンに同じ手を繰り返して終わらなくなるのを防ぐ（#739）。
 *
 * 切札 ♣4 スイッチは、♣の兵士と♣の手札があると、同じターンに何度でも使えて、2回で同じ盤面に戻る。
 * 切札 ♠7 瞬殺は、コストもキーカードもなく、自分の場に兵士がいなければ何も起きないので、何度でも同じ盤面に戻る（#741）。
 * ♠3 ドレインも、自分の場にキャラクターがいなければ同じ（#743）。
 * ♠J・♡J・♣J の兵士は、墓地へ移っても切札が戻るので、同じターンに何度でも召喚できる。1回ごとに、コストとキーカードで手札が減る（#746）。
 * 公式の文に回数の制限はないので、人の操作は制限しない。
 */
import { describe, expect, it } from "vitest";
import { DecisionRequest } from "../../domain/decision/DecisionRequest";
import { advanceAutomatedDecisions } from "../../engine/playtest/HumanVsPolicyController";
import { PlaytestPolicyFactory } from "../../engine/playtest/PlaytestPolicyFactory";
import { PLAYTEST_POLICY_OPTIONS, PlaytestPolicyId } from "../../engine/playtest/PlaytestSeatController";
import { DecisionPolicy, FirstLegalPolicy } from "../../engine/simulation/DecisionPolicy";
import { SimulationRunner } from "../../engine/simulation/SimulationRunner";
import { act, board, canPlay, extraRules, findPattern, refresh, settle, submit, waiting } from "../rules-vnext/extraGame";

const makePolicy = (id: PlaytestPolicyId, seat: string) =>
  PlaytestPolicyFactory.createPolicy(id, 1, seat, PLAYTEST_POLICY_OPTIONS.find((o) => o.id === id)?.supportedRegulationIds?.[0] ?? "mast-extra", extraRules);

/** 人がアタックして、パスする。その後、また人の番になるまで、相手の AI が続ける */
async function aiAnswers(id: PlaytestPolicyId, field: string[], hand: string[], trumps = ["C4"]) {
  const { session, myKey, foe, foeKey } = board({ hand: ["H2"], field: ["H5"] }, { trumps, field, hand });
  foe.pack.opened = true;
  refresh(session);
  act(session, { action: "action.attack" });
  const { decisionId, stateVersion, patterns } = waiting(session);
  const step = session.submitDecision({ decisionId, stateVersion, selectedPatternRef: patterns.findIndex((p) => p.kind === "PASS") });
  const seats: any = { [myKey]: { kind: "HUMAN" }, [foeKey]: { kind: "POLICY", policyId: id } };
  const result = await advanceAutomatedDecisions(session, step, seats, { [foeKey]: makePolicy(id, foeKey) });
  return { result, seat: foeKey };
}

const actionAt = ({ patterns, catalog }: DecisionRequest, index: number) => {
  const ref = patterns[index].actionSelectionRef;
  return ref === undefined ? patterns[index].kind : catalog.actions[ref].actionId;
};
const actionsIn = (request: DecisionRequest) => [...new Set(request.patterns.map((_, i) => actionAt(request, i)))];

describe("人間対 AI：AI の番が、必ず人に戻る", () => {
  it.each(PLAYTEST_POLICY_OPTIONS.map((o) => o.id))("%s：場に♣8、手札が♣9だけ", async (id) => {
    const { result } = await aiAnswers(id, ["C8"], ["C9"]);
    expect([result.status, (result as any).reason]).toEqual(["STOPPED", "HUMAN_TURN"]);
  });

  it.each(PLAYTEST_POLICY_OPTIONS.map((o) => o.id))("%s：切札が瞬殺で、自分の兵士が0体", async (id) => {
    const { result } = await aiAnswers(id, ["-C8"], ["C9"], ["S7"]);
    expect([result.status, (result as any).reason]).toEqual(["STOPPED", "HUMAN_TURN"]);
  });

  it.each(PLAYTEST_POLICY_OPTIONS.map((o) => o.id))("%s：切札がドレインで、自分のキャラクターが0体", async (id) => {
    const { result } = await aiAnswers(id, [], ["C9"], ["S3"]);
    expect([result.status, (result as any).reason]).toEqual(["STOPPED", "HUMAN_TURN"]);
  });

  it.each(PLAYTEST_POLICY_OPTIONS.flatMap((o) => [[o.id, "SJ", "H"], [o.id, "HJ", "D"], [o.id, "CJ", "S"]] as const))("%s：切札が%sで、手札が%sだけ（再生して、何度でも召喚できる）", async (id, trump, suit) => {
    const { result } = await aiAnswers(id, ["-C8", "-C7", "CQ"], ["2", "3", "4", "6", "7", "8"].map((rank) => suit + rank), [trump]);
    expect([result.status, (result as any).reason]).toEqual(["STOPPED", "HUMAN_TURN"]);
  });

  it.each(["playtestConservative", "firstLegal"] as const)("%s：♣が場に3体、手札に5枚でも、キーユニットと札の組み合わせを全部は試さない", async (id) => {
    const { result } = await aiAnswers(id, ["C5", "C6", "C7"], ["C2", "C3", "C8", "C9", "C10"]);
    expect(result.status).toBe("STOPPED");
    expect(result.records.length).toBeLessThan(30);
  });

  it("「1つ戻る」：初めから作り直した AI に、同じ判断を順に渡すと、同じ手を選ぶ", async () => {
    const { result, seat } = await aiAnswers("playtestConservative", ["C8"], ["C9"]);
    const again = makePolicy("playtestConservative", seat);
    const chosen = result.records.map((r) => r.response.selectedPatternRef);
    expect(chosen.length).toBeGreaterThan(4);
    expect(result.records.map((r) => again.choose(r.request).selectedPatternRef)).toEqual(chosen);
    // 同じ依頼を続けて2回渡しても、戻ってきたとは数えない
    const twice = makePolicy("playtestConservative", seat);
    expect(result.records.map((r) => [1, 2].map(() => twice.choose(r.request).selectedPatternRef))).toEqual(chosen.map((c) => [c, c]));
  });
});

/** 自分の番で、場に♣8、手札に♣9。2人の AI を対戦させ、AI に見えた依頼と、本当の依頼を並べる */
function selfPlay(makeAi: () => DecisionPolicy, maxDecisions: number) {
  const { session, me, foe } = board({ trumps: ["C4"], field: ["C8"], hand: ["C9"] }, { hand: ["H2"] });
  [me, foe].forEach((p) => (p.pack.opened = true));
  refresh(session);
  const steps: { shown: DecisionRequest; legal: DecisionRequest; picked: string }[] = [];
  let shown: DecisionRequest;
  const watch = (ai: DecisionPolicy): DecisionPolicy => ({ descriptor: ai.descriptor, choose: (request) => ai.choose((shown = request)) });
  SimulationRunner.run(session, { p1: watch(makeAi()), p2: watch(makeAi()) }, {
    maxDecisions,
    onStep: ({ request, record }) => steps.push({ shown, legal: request!, picked: actionAt(request!, record.selectedPatternRef) }),
  });
  return { session, steps };
}

describe("AI どうし", () => {
  it("最初の合法手を選ぶ AI でも、次のターンに進む", () => {
    const { steps } = selfPlay(() => new FirstLegalPolicy(), 40);
    const turns = steps.map((s) => s.legal.observation.turnCount!);
    expect(Math.max(...turns)).toBeGreaterThan(turns[0]);
  });

  it("同じ盤面に戻ったら、そこでリクエストしたアクションだけを候補から外す。パスと、効果の中で選ぶことは外さない", () => {
    const { steps } = selfPlay(() => new FirstLegalPolicy(), 40);
    // アタックをリクエスト → ♣8 と ♣9 を入れ替えて、戻す → 同じ盤面なので、スイッチを外して選び直す
    expect(steps.slice(0, 6).map((s) => s.picked)).toEqual([
      "action.attack", "action.switch", "EFFECT_SELECTION", "action.switch", "EFFECT_SELECTION", "PASS",
    ]);
    const hidden = steps.map(({ shown, legal }) => actionsIn(legal).filter((id) => !actionsIn(shown).includes(id)));
    expect(hidden.slice(0, 6)).toEqual([[], [], [], [], [], ["action.switch"]]);
    expect(new Set(hidden.flat())).toEqual(new Set(["action.switch"]));
    // ステージが変われば（エンド）、また選べる
    expect(steps.slice(6).some((s) => s.picked === "action.switch")).toBe(true);
  });
});

describe("人の操作は、制限しない", () => {
  it("同じ盤面に戻っても、スイッチを何度でもリクエストできる", () => {
    const { session } = board({ trumps: ["C4"], field: ["C8"], hand: ["C9"] });
    for (let i = 0; i < 6; i++) {
      submit(session, findPattern(waiting(session), { action: "action.switch" }));
      settle(session);
    }
    expect(canPlay(session, "action.switch")).toBe(true);
  });
});
