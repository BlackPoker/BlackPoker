/** マスター＋エクストラの練習相手（#755）。重みは差し替えるので、重みの値や、どちらが勝つかは調べない */
import { afterEach, describe, expect, it, vi } from "vitest";
import { PlaytestPolicyFactory } from "../../engine/playtest/PlaytestPolicyFactory";
import { choosePolicyForRegulation, PLAYTEST_POLICY_OPTIONS, PlaytestPolicyId } from "../../engine/playtest/PlaytestSeatController";
import { SimulationRunner } from "../../engine/simulation/SimulationRunner";
import { MatchSetupScreen } from "../../ui/playtest/MatchSetupScreen";
import { buildPlaytestShareUrl, parsePlaytestShareUrl } from "../../ui/playtest/PlaytestShareUrl";
import { ScenarioBuilderModal } from "../../ui/scenario/ScenarioBuilderModal";
import { attempt, card, catalog, chooseCards } from "../fixtures/extraOpening/extraMatch";
import { idsIn } from "../decision/hiddenIdLeak";
import { openPlaytest, textOf, useStoppedClock } from "../fixtures/extraOpening/playtestScreen";

const ID = "extra-student";
const others = [...catalog.regulations.keys()].filter((id) => id !== "mast-extra");

/** p1 の札は選び、p2（AI の席）の札は自動。画面の「人対 AI」と同じ始め方 */
function start(seed: number, trumps: readonly any[]) {
  const { trumpSelections, scenarioHandSelections, rareCardSelections } = chooseCards(trumps, []);
  const outcome = attempt({
    seedInput: String(seed), matchMode: "humanVsAi",
    trumpSelections: { p1: trumpSelections.p1 }, scenarioHandSelections: { p1: scenarioHandSelections.p1 }, rareCardSelections: { p1: rareCardSelections.p1 },
  });
  if (outcome.type !== "READY") throw new Error(outcome.setupNotice.message);
  return outcome.session;
}

function play(seed: number, trumps: readonly any[], p1: PlaytestPolicyId, p2: PlaytestPolicyId) {
  const session = start(seed, trumps);
  const seats = { p1: { kind: "POLICY", policyId: p1 }, p2: { kind: "POLICY", policyId: p2 } } as const;
  return SimulationRunner.run(session, PlaytestPolicyFactory.createPoliciesForMatch(seats, seed, "mast-extra", session.rulePackage), { maxDecisions: 3000 });
}

describe("選べる形式", () => {
  it("マスター＋エクストラだけで作れる", () => {
    expect(PLAYTEST_POLICY_OPTIONS.find((o) => o.id === ID)!.supportedRegulationIds).toEqual(["mast-extra"]);
    expect(PlaytestPolicyFactory.createPolicy(ID, 1, "p2", "mast-extra").descriptor.kind).toBe("genome");
    for (const regulationId of [...others, undefined]) {
      expect(() => PlaytestPolicyFactory.createPolicy(ID, 1, "p2", regulationId)).toThrow(/mast-extra 専用/);
    }
  });

  it("マスター＋エクストラを選ぶと、この AI になる。ほかの形式では、選んでいた AI のまま", () => {
    for (const { id } of PLAYTEST_POLICY_OPTIONS) {
      expect(choosePolicyForRegulation(id, "mast-extra")).toBe(ID);
      for (const regulationId of [...others, null]) {
        expect(choosePolicyForRegulation(id, regulationId)).toBe(id === ID ? "playtestConservative" : id);
      }
    }
  });

  it("共有 URL で、この AI のまま渡せる", () => {
    const config = { version: 1, environmentId: "official:mast-extra", mode: "humanVsAi", humanSeat: "p1", policyId: ID, seedInput: "7" } as const;
    const url = new URL(buildPlaytestShareUrl("https://example.test/playtest/?preview=mast", config, catalog));
    const result = parsePlaytestShareUrl(url.search, catalog) as any;
    expect(result).toMatchObject({ kind: "READY", config });
    expect(result.warnings.join()).not.toMatch(/AI|FirstLegal/);
  });
});

describe("対戦", () => {
  // 切札の組。相手（自動で選ぶ席）の組は、種で替わる
  const TRUMPS = [[card("S", "A"), card("C", "9")], [card("H", "J"), card("D", "5")], [card("S", "K"), card("C", "4")]];

  it("どちらの席でも、決着まで進む", () => {
    TRUMPS.forEach((trumps, i) => {
      for (const [p1, p2] of [[ID, "firstLegal"], ["seededRandom", ID], [ID, ID]] as const) {
        expect(play(755 + i, trumps, p1, p2), `${i} ${p1} ${p2}`).toMatchObject({ completed: true });
      }
    });
  });

  it("同じ種なら、同じ手になる", () => {
    const moves = () => play(760, TRUMPS[0], "seededRandom", ID).decisionTrace.map((r) => [r.playerId, r.selectedPatternRef]);
    expect(moves()).toEqual(moves());
  });

  it("AI の席の切札は、種が替われば替わる", () => {
    const trumpsOf = (seed: number) => start(seed, TRUMPS[0]).state.players.p2.trumps.map((u: any) => u.cards[0].id).sort().join();
    expect(trumpsOf(1)).toBe(trumpsOf(1));
    expect(new Set([1, 2, 3, 4, 5, 6].map(trumpsOf)).size).toBeGreaterThan(1);
  });
});

describe("画面", () => {
  useStoppedClock();
  afterEach(() => void vi.unstubAllGlobals());

  it("形式を選ぶだけで、対戦設定も初期盤面設定も、この AI になる。形式を戻せば、いつもの AI に戻る", async () => {
    const { root, call } = await openPlaytest("?preview=mast");
    const setup = () => root.findByType(MatchSetupScreen).props as any;
    expect(setup().policyId).toBe("playtestConservative");
    await call(() => setup().onSelectEnvironment("official:mast-extra"));
    await call(() => setup().onSelectMatchMode("humanVsAi"));
    expect([setup().policyId, root.findByType(ScenarioBuilderModal).props.initialPolicyId]).toEqual([ID, ID]);
    await call(() => setup().onSelectEnvironment("official:standard-pack"));
    expect(setup().policyId).toBe("playtestConservative");
  });

  it("人対 AI で30回選ぶまで（または決着まで）止まらない。AI の手札と、伏せた切札は、画面に出ない", async () => {
    const { root, call, press, buttons, screen } = await openPlaytest("?preview=mast");
    const setup = () => root.findByType(MatchSetupScreen).props as any;
    for (const change of [
      () => setup().onSelectEnvironment("official:mast-extra"), () => setup().onSelectMatchMode("humanVsAi"),
      () => setup().onSeedModeChange("manual"), () => setup().onSeedInputChange("755"),
    ]) await call(change);
    for (const [kind, count] of [["trump", 2], ["scenario", 3], ["rare", 1]] as const) {
      for (let i = 0; i < count; i++) await press(buttons((id, n) => id === `${kind}-candidate-card` && !n.props.disabled)[i], kind);
      await press(buttons((id) => id === `confirm-${kind}-button`)[0], `${kind} の決定`);
    }
    await press(buttons((id) => id === "start-match-button")[0], "対戦開始");

    const human = PlaytestPolicyFactory.createPolicy("seededRandom", 755, "p1", "mast-extra");
    const panel = () => root.findAll((n) => n.props.request?.patterns && n.props.onSubmit)[0]?.props;
    let count = 0;
    for (; panel() && count < 30; count++) {
      const { request, onSubmit } = panel()!;
      expect(request.playerId).toBe("p1");
      const { hand, trumps } = root.findAll((n) => n.props.players?.p2?.life)[0].props.players.p2;
      const hidden = [...hand, ...trumps.filter((u: any) => u.face === "down").flatMap((u: any) => u.cards)].map((c: any) => c.id);
      expect(idsIn(screen(), hidden)).toEqual([]);
      await call(() => onSubmit(human.choose(request)));
    }
    if (count < 30) expect(textOf(root)).toMatch(/ゲーム終了/);
  });
});
