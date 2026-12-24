/** マスター＋エクストラの練習相手（#755）。重みは差し替えるので、重みの値や、どちらが勝つかは調べない */
import { afterEach, describe, expect, it, vi } from "vitest";
import extraStudentJson from "../../data/ai/extra-student.json";
import { PlaytestPolicyFactory } from "../../engine/playtest/PlaytestPolicyFactory";
import { choosePolicyForRegulation, PLAYTEST_POLICY_OPTIONS, PlaytestPolicyId } from "../../engine/playtest/PlaytestSeatController";
import { GameSession } from "../../engine/session/GameSession";
import { SimulationRunner } from "../../engine/simulation/SimulationRunner";
import { MatchSetupScreen } from "../../ui/playtest/MatchSetupScreen";
import { buildPlaytestShareUrl, parsePlaytestShareUrl } from "../../ui/playtest/PlaytestShareUrl";
import { ScenarioBuilderModal } from "../../ui/scenario/ScenarioBuilderModal";
import { attempt, card, catalog, chooseCards } from "../fixtures/extraOpening/extraMatch";
import { idsIn, shownByEffect, visibleCardIds } from "../decision/hiddenIdLeak";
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
    const { descriptor } = PlaytestPolicyFactory.createPolicy(ID, 1, "p2", "mast-extra");
    expect(descriptor.kind).toBe("genome");
    expect(descriptor.metadata!.dnaId).toBe(extraStudentJson.metadata.id); // 置いてある重みを使っている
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

  type Screen = Awaited<ReturnType<typeof openPlaytest>>;
  /** 対戦設定と初期盤面設定。初期盤面設定で選んだ AI は、欄の値で見る */
  const parts = ({ root, call }: Screen) => {
    const setup = () => root.findByType(MatchSetupScreen);
    const modal = () => root.findByType(ScenarioBuilderModal);
    const select = (node: any, option: string) => node.findAll((n: any) => n.type === "select" && n.findAll((o: any) => o.type === "option" && o.props.value === option).length > 0)[0];
    return {
      setup, modal,
      outside: () => [(setup().props as any).selectedEnvironmentId, (setup().props as any).policyId],
      inside: () => [select(modal(), "official:standard-pack").props.value, select(modal(), "firstLegal").props.value],
      policiesIn: (node: any) => select(node, "firstLegal").findAll((o: any) => o.type === "option").map((o: any) => o.props.value),
      open: () => call(() => (setup().props as any).onOpenScenarioBuilder()),
      close: () => call(() => modal().props.onClose()),
      choosePolicyInside: (policyId: string) => call(() => select(modal(), "firstLegal").props.onChange({ target: { value: policyId } })),
      chooseInside: (environmentId: string) => call(() => select(modal(), "official:standard-pack").props.onChange({ target: { value: environmentId } })),
      share: () => call(() => modal().findAll((n) => n.type === "button" && /この初期盤面を共有/.test(textOf(n)))[0].props.onClick()),
      canStart: () => !setup().findAll((n) => n.props["data-testid"] === "start-match-button")[0].props.disabled,
    };
  };
  const LIGHT = "official:light-entry16", STANDARD = "official:standard-pack", EXTRA = "official:mast-extra", USUAL = "playtestConservative";

  it("初期盤面設定の中だけで形式を替えても、この AI になる。共有 URL にも、この AI が入る。外の形式と AI は食い違わない", async () => {
    const screen = await openPlaytest("?preview=mast");
    const { setup, modal, outside, inside, open, close, chooseInside, share, canStart } = parts(screen);
    await screen.call(() => (setup().props as any).onSelectMatchMode("humanVsAi"));
    await screen.call(() => (setup().props as any).onSelectEnvironment(LIGHT));
    await open();
    await chooseInside(EXTRA);
    expect(inside()).toEqual([EXTRA, ID]);
    await share();
    expect(parsePlaytestShareUrl(new URL(screen.lastUrl()!).search, catalog)).toMatchObject({ kind: "READY", config: { environmentId: EXTRA, policyId: ID } });
    expect(inside()).toEqual([EXTRA, ID]);
    await close();
    expect([...outside(), canStart()]).toEqual([LIGHT, USUAL, true]);
    await open();
    expect(inside()).toEqual([EXTRA, ID]);
    // 始められない場面を渡しても、同じ
    const { onStartScenario, initialDefinition } = modal().props;
    await screen.call(() => onStartScenario({ ...initialDefinition!, players: { p1: { hand: [{ suit: "S", rank: "99" }] } } } as any, { mode: "humanVsAi", humanSeat: "p1", policyId: ID }));
    await close();
    expect([...outside(), canStart()]).toEqual([LIGHT, USUAL, true]);
    await open();
    await chooseInside(STANDARD);
    expect(inside()).toEqual([STANDARD, USUAL]);
  });

  it("初期盤面設定でほかの AI を選んで共有しても、その AI のまま", async () => {
    const screen = await openPlaytest("?preview=mast");
    const { setup, outside, inside, open, close, chooseInside, choosePolicyInside, share } = parts(screen);
    await screen.call(() => (setup().props as any).onSelectMatchMode("humanVsAi"));
    await screen.call(() => (setup().props as any).onSelectEnvironment(LIGHT));
    await open();
    await chooseInside(EXTRA);
    await choosePolicyInside("firstLegal");
    await share();
    expect(inside()).toEqual([EXTRA, "firstLegal"]);
    await close();
    await open();
    expect([outside(), inside()]).toEqual([[LIGHT, "firstLegal"], [EXTRA, "firstLegal"]]);
  });

  it("共有したあとに外の形式を替えて、場面を開き直しても、場面の形式の AI になる", async () => {
    const screen = await openPlaytest("?preview=mast");
    const { setup, outside, inside, open, close, chooseInside, share } = parts(screen);
    await screen.call(() => (setup().props as any).onSelectMatchMode("humanVsAi"));
    await open();
    await chooseInside(STANDARD);
    await share();
    await close();
    await screen.call(() => (setup().props as any).onSelectEnvironment(EXTRA));
    expect(outside()).toEqual([EXTRA, ID]);
    await open();
    expect(inside()).toEqual([STANDARD, USUAL]);
    // 逆：マスター＋エクストラの場面を共有して、外をスタンダード＋パックに替える
    await chooseInside(EXTRA);
    await share();
    await close();
    await screen.call(() => (setup().props as any).onSelectEnvironment(STANDARD));
    expect(outside()).toEqual([STANDARD, USUAL]);
    await open();
    expect(inside()).toEqual([EXTRA, ID]);
  });

  it("初期盤面設定で形式を替えて、何もせずに閉じて開き直すと、外の形式で使える AI に戻る", async () => {
    const screen = await openPlaytest("?preview=mast");
    const { setup, inside, open, close, chooseInside } = parts(screen);
    await screen.call(() => (setup().props as any).onSelectMatchMode("humanVsAi"));
    await screen.call(() => (setup().props as any).onSelectEnvironment(LIGHT));
    await open();
    await chooseInside(EXTRA);
    await close();
    await open();
    expect(inside()).toEqual([LIGHT, USUAL]);
  });

  it.each([ID, "firstLegal"])("マスター＋エクストラの場面の共有 URL を開くと、共有した AI（%s）のままになる", async (policyId) => {
    const first = await openPlaytest("?preview=mast");
    const { setup, open, share } = parts(first);
    for (const change of [() => (setup().props as any).onSelectEnvironment(EXTRA), () => (setup().props as any).onSelectMatchMode("humanVsAi"), () => (setup().props as any).onSelectPolicyId(policyId)]) await first.call(change);
    await open();
    await share();
    const second = await openPlaytest(new URL(first.lastUrl()!).search);
    expect([parts(second).outside(), parts(second).inside()]).toEqual([[EXTRA, policyId], [EXTRA, policyId]]);
    expect(second.screen()).not.toMatch(/FirstLegal\) を設定しました/);
  });

  it("マスター＋エクストラを選べない人（preview なし）には、AI の一覧に出さない", async () => {
    for (const search of ["", "?preview=mast"]) {
      const screen = await openPlaytest(search);
      const { setup, modal, open, policiesIn } = parts(screen);
      await screen.call(() => (setup().props as any).onSelectMatchMode("humanVsAi"));
      const outside = policiesIn(setup());
      await open();
      const all = PLAYTEST_POLICY_OPTIONS.map((o) => o.id).filter((id) => search !== "" || id !== ID);
      expect([outside, policiesIn(modal())]).toEqual([all, all]);
    }
  });

  it("人対 AI で30回選ぶまで（または決着まで）止まらない。AI の手札と、伏せた切札は、ID でも名前でも、画面に出ない", async () => {
    // 1度でも人に見えた札の名前（自分の札も。2人の山札は別なので、同じ名前の札が1枚ずつある）。AI の手番の途中も見る
    const known = new Set<string>();
    const name = ({ suit, rank }: any) => `${({ S: "[♠♤]", H: "[♥♡]", D: "[♦♢]", C: "[♣♧]" } as any)[suit] ?? "★"}${rank}`;
    const look = (players: any, visible: Set<string>) =>
      JSON.stringify(players, (_, value) => {
        if (value?.suit && visible.has(value.id)) known.add(name(value));
        return value;
      });
    const submitDecision = GameSession.prototype.submitDecision;
    vi.spyOn(GameSession.prototype, "submitDecision").mockImplementation(function (this: GameSession, ...args) {
      const step = submitDecision.apply(this, args);
      look(this.state.players, new Set([...visibleCardIds(this.state, "p1", this.resolvingRequest), ...shownByEffect(this)]));
      return step;
    });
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
    let count = 0, namesChecked = 0;
    for (; panel() && count < 30; count++) {
      const { request, onSubmit } = panel()!;
      expect(request.playerId).toBe("p1");
      const { players } = root.findAll((n) => n.props.players?.p2?.life)[0].props;
      look(players, visibleCardIds({ players }, "p1"));
      const { hand, trumps } = players.p2;
      const hidden = [...hand, ...trumps.filter((u: any) => u.face === "down").flatMap((u: any) => u.cards)];
      const text = screen();
      expect(idsIn(text, hidden.map((c: any) => c.id))).toEqual([]);
      const unknown = hidden.map(name).filter((n) => !known.has(n));
      expect(unknown.filter((n) => new RegExp(`${n}(?![0-9])`).test(text))).toEqual([]);
      namesChecked += unknown.length;
      await call(() => onSubmit(human.choose(request)));
    }
    if (count < 30) expect(textOf(root)).toMatch(/ゲーム終了/);
    expect(namesChecked).toBeGreaterThan(0);
  });
});
