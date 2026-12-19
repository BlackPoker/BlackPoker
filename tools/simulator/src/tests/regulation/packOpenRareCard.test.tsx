import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { describe, it, expect, beforeAll, vi } from "vitest";
import path from "path";
import { loadRegulationCatalog, clearRegulationCache } from "../../engine/regulation/RegulationLoader";
import { loadRulePackageFromDirectory } from "../../engine/rules/RuleLoader";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";
import { CommandRegistry } from "../../engine/rules/CommandRegistry";
import { startMatchAttempt } from "../../engine/playtest/PlaytestEnvironmentController";
import { OfficialRegulationMatchSetup } from "../../engine/regulation/OfficialRegulationMatchSetup";
import { STANDARD_54_DECK_CARDS, type CardOccurrenceSelection } from "../../engine/regulation/SimulatorDeckProfileResolver";
import { ViewerAwareGameEventFormatter } from "../../engine/session/playtest/ViewerAwareGameEventFormatter";
import { reconstructMatch } from "../../engine/replay/ReplayReconstructionService";
import { LegalPatternGenerator } from "../../engine/decision/LegalPatternGenerator";
import { PlaytestPolicyFactory } from "../../engine/playtest/PlaytestPolicyFactory";
import { DecisionFeatureEncoder } from "../../engine/ai/DecisionFeatureEncoder";
import { PATTERN_FEATURE_NAMES } from "../../domain/ai/DecisionFeatureTypes";
import { GameSession, GameSessionStep } from "../../engine/session/GameSession";
import { DecisionRequest } from "../../domain/decision/DecisionRequest";
import { RulePackage } from "../../domain/rules/RulePackage";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";

/**
 * パック開封のレアカード選択 (BlackPoker/BlackPoker#706)
 *
 * 公式ルール: tools/actionlist/original/act-frame.yaml パック開封
 *   1. パックの中から好きなカードを1枚選び対戦相手に見せ、手札に加える。
 *      レアカードがある場合、代わりにそれを対戦相手に見せ手札に加えてもよい。
 *   2. パックを表向きにし、開封済みとする。
 */

type Seat = "p1" | "p2";
type WaitingStep = Extract<GameSessionStep, { type: "WAITING_FOR_DECISION" }>;

const occ = (suit: CardOccurrenceSelection["suit"], rank: CardOccurrenceSelection["rank"]): CardOccurrenceSelection => ({
  suit,
  rank,
  occurrence: 0,
});

const RARE_SELECTIONS = { p1: [occ("H", "A")], p2: [occ("S", "K")] };
const SCENARIO_HANDS = {
  p1: [occ("S", "A"), occ("H", "10"), occ("C", "9")],
  p2: [occ("D", "A"), occ("S", "10"), occ("C", "8")],
};

function actionIndex(request: DecisionRequest, actionId: string): number {
  return request.patterns.findIndex(
    (p) => p.actionSelectionRef !== undefined && request.catalog.actions[p.actionSelectionRef].actionId === actionId
  );
}

/** 選択肢の並び順どおりに、選べるカードのIDを返す */
function selectableCardIds(request: DecisionRequest): string[] {
  return request.patterns.map((p) => {
    const values = request.catalog.effectSelections[p.effectSelectionRef!].selectedValues ?? [];
    expect(values).toHaveLength(1);
    return values[0];
  });
}

function submit(session: GameSession, step: WaitingStep, selectedPatternRef: number): GameSessionStep {
  return session.submitDecision({
    decisionId: step.request.decisionId,
    stateVersion: step.request.stateVersion,
    selectedPatternRef,
  });
}

function asWaiting(step: GameSessionStep): WaitingStep {
  expect(step.type).toBe("WAITING_FOR_DECISION");
  return step as WaitingStep;
}

function extractText(instance: TestRenderer.ReactTestInstance): string {
  return instance.children.map((c) => (typeof c === "string" ? c : extractText(c))).join("");
}

describe("パック開封: レアカードがある場合、代わりにレアカードを手札に加えられる (#706)", () => {
  let catalog: any;
  let fullRulePackage: RulePackage;

  beforeAll(async () => {
    clearRegulationCache();
    catalog = await loadRegulationCatalog();
    fullRulePackage = await loadRulePackageFromDirectory(path.resolve(__dirname, "../../data/rules-vnext"));
  });

  function start(
    regulationId: string,
    options: { seed?: number; useDefaultRare?: boolean } = {}
  ) {
    const usesRare = !regulationId.endsWith("-pack") && !options.useDefaultRare;
    const outcome = startMatchAttempt({
      environmentId: `official:${regulationId}`,
      seedInput: String(options.seed ?? 42),
      rareCardSelections: usesRare ? RARE_SELECTIONS : undefined,
      scenarioHandSelections: regulationId.endsWith("-strategy") ? SCENARIO_HANDS : undefined,
      catalog,
      fullRulePackage,
    });
    if (outcome.type !== "READY") throw new Error(`READY になりません: ${JSON.stringify(outcome.setupNotice)}`);
    let step: GameSessionStep = outcome.initialStep;
    while (step.type === "PROGRESSED") step = outcome.session.advance();
    return { session: outcome.session, activeMatch: outcome.activeMatch, step: asWaiting(step) };
  }

  /** パック開封をリクエストし、カードを選ぶ判断まで進める */
  function openPack(regulationId: string, options: Parameters<typeof start>[1] = {}) {
    const started = start(regulationId, options);
    const actor = started.step.request.playerId as Seat;
    const openIndex = actionIndex(started.step.request, "action.packOpen");
    expect(openIndex).toBeGreaterThanOrEqual(0);
    const choice = asWaiting(submit(started.session, started.step, openIndex));
    expect(choice.request.source.type).toBe("EFFECT_RESOLUTION");
    expect(choice.request.playerId).toBe(actor);
    return { ...started, actor, opponent: (actor === "p1" ? "p2" : "p1") as Seat, openIndex, choice };
  }

  describe.each(["standard-rarePack", "pro-rarePack", "pro-strategy", "mast-strategy"])("%s", (regulationId) => {
    it("候補は、パックの14枚の後ろに自分のレアカード1枚を加えた15枚", () => {
      const { session, actor, opponent, choice } = openPack(regulationId);
      const player = session.state.players[actor];
      const packIds = player.pack.cards.map((c: any) => c.id);
      expect(packIds).toHaveLength(14);
      expect(player.rareCards).toHaveLength(1);

      expect(selectableCardIds(choice.request)).toEqual([...packIds, player.rareCards[0].id]);
      // 対戦相手のレアカードは候補に出ない
      expect(selectableCardIds(choice.request)).not.toContain(session.state.players[opponent].rareCards[0].id);
    });

    it("レアカードを選ぶと、対戦相手に見せて手札に加わり、パックは14枚のまま開封済みになる", () => {
      const { session, actor, opponent, choice } = openPack(regulationId);
      const player = session.state.players[actor];
      const rareCard = player.rareCards[0];
      const packIds = player.pack.cards.map((c: any) => c.id);
      const handIds = player.hand.map((c: any) => c.id);
      const opponentBefore = JSON.stringify(session.state.players[opponent]);
      const logCount = session.logRecorder.getMatchLog().events.length;

      submit(session, choice, selectableCardIds(choice.request).indexOf(rareCard.id));

      const after = session.state.players[actor];
      expect(after.hand.map((c: any) => c.id)).toEqual([...handIds, rareCard.id]);
      expect(after.rareCards).toEqual([]);
      expect(after.pack.cards.map((c: any) => c.id)).toEqual(packIds);
      expect(after.pack.count).toBe(14);
      expect(after.pack.opened).toBe(true);
      expect(JSON.stringify(session.state.players[opponent])).toBe(opponentBefore);
      OfficialRegulationMatchSetup.verifyCardConservation(actor, after, STANDARD_54_DECK_CARDS);

      const events = session.logRecorder.getMatchLog().events.slice(logCount) as any[];
      const reveals = events.filter((e) => e.type === "card.revealed");
      expect(reveals).toHaveLength(1);
      expect(reveals[0]).toMatchObject({
        cardId: rareCard.id,
        suit: rareCard.suit,
        rank: rareCard.rank,
        revealedBy: actor,
        revealedTo: "opponent",
        fromZone: "rare",
      });
      const moves = events.filter((e) => e.type === "card.moved" && e.cardId === rareCard.id);
      expect(moves).toHaveLength(1);
      expect(moves[0].from).toMatchObject({ zone: "rare", playerId: actor });
      expect(moves[0].to).toMatchObject({ zone: "hand", playerId: actor });
    });

    it("パックのカードを選んだときは今までどおりで、レアカードは残る", () => {
      const { session, actor, choice } = openPack(regulationId);
      const player = session.state.players[actor];
      const rareId = player.rareCards[0].id;
      const packIds = player.pack.cards.map((c: any) => c.id);
      const handIds = player.hand.map((c: any) => c.id);
      const logCount = session.logRecorder.getMatchLog().events.length;

      submit(session, choice, 5);

      const after = session.state.players[actor];
      expect(after.hand.map((c: any) => c.id)).toEqual([...handIds, packIds[5]]);
      expect(after.pack.cards.map((c: any) => c.id)).toEqual(packIds.filter((_: string, i: number) => i !== 5));
      expect(after.pack.count).toBe(13);
      expect(after.pack.opened).toBe(true);
      expect(after.rareCards.map((c: any) => c.id)).toEqual([rareId]);

      const events = session.logRecorder.getMatchLog().events.slice(logCount) as any[];
      const reveals = events.filter((e) => e.type === "card.revealed");
      expect(reveals).toHaveLength(1);
      expect(reveals[0]).toMatchObject({ cardId: packIds[5], fromZone: "pack" });
    });
  });

  it.each(["light-pack", "standard-pack"])("%s: レアカードがないフレームでは、候補はパックの14枚だけ", (regulationId) => {
    const { session, actor, choice } = openPack(regulationId);
    const packIds = session.state.players[actor].pack.cards.map((c: any) => c.id);
    expect(selectableCardIds(choice.request)).toEqual(packIds);
    expect(choice.request.catalog.effectSelections.some((e) => e.summary?.includes("レアカード"))).toBe(false);
  });

  it("レアカードを使い終わった後の開封では、候補はパックの14枚だけ", () => {
    const { session, step } = start("standard-rarePack");
    const actor = step.request.playerId as Seat;
    const player = session.state.players[actor];
    player.hand.push(...player.rareCards.splice(0));

    const choice = asWaiting(submit(session, step, actionIndex(step.request, "action.packOpen")));
    expect(selectableCardIds(choice.request)).toEqual(player.pack.cards.map((c: any) => c.id));
  });

  it("レアカードを手札に加えた後は、レアドローを選べない", () => {
    const { session, activeMatch, actor, choice } = openPack("standard-rarePack");
    submit(session, choice, choice.request.patterns.length - 1);

    const player = session.state.players[actor];
    player.grave.push(...player.life.splice(9));
    const { request } = LegalPatternGenerator.generateActionRequestDecision(session.state, actor, activeMatch.rulePackage);
    expect(actionIndex(request, "action.rareDraw")).toBe(-1);
    expect(actionIndex(request, "action.packOpen")).toBe(-1);
  });

  describe("人が遊ぶ画面", () => {
    it("レアカードの候補に「レアカード」と表示され、選んで決定するとその番号が送られる", () => {
      const { session, actor, choice } = openPack("standard-rarePack");
      const onSubmit = vi.fn();
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = TestRenderer.create(<DecisionPanel request={choice.request} onSubmit={onSubmit} />);
      });
      const buttons = () => renderer.root.findAllByType("button");
      const candidates = buttons().filter((b) => extractText(b).includes("カード選択"));
      expect(candidates).toHaveLength(15);

      const rareButtons = candidates.filter((b) => extractText(b).includes("レアカード"));
      expect(rareButtons).toHaveLength(1);
      expect(candidates.indexOf(rareButtons[0])).toBe(14);
      expect(extractText(rareButtons[0])).toMatch(actor === "p1" ? /[♡♥]A/ : /♠K/);

      act(() => rareButtons[0].props.onClick());
      const decide = buttons().find((b) => extractText(b).includes("決定して解決する"))!;
      act(() => decide.props.onClick());
      expect(onSubmit).toHaveBeenCalledTimes(1);
      expect(onSubmit.mock.calls[0][0].selectedPatternRef).toBe(14);

      session.submitDecision(onSubmit.mock.calls[0][0]);
      expect(session.state.players[actor].rareCards).toEqual([]);
      act(() => renderer.unmount());
    });

    it("レアカードとパックの両方に Joker があっても、表示で区別できる", () => {
      // 既定のレアカードは Joker。もう1枚の Joker がパックに入るシードを探す
      let found = false;
      for (let seed = 1; seed <= 60 && !found; seed++) {
        const { session, step } = start("standard-rarePack", { seed, useDefaultRare: true });
        const player = session.state.players[step.request.playerId as Seat];
        if (!player.pack.cards.some((c: any) => c.rank === "Joker")) continue;
        found = true;
        expect(player.rareCards[0].rank).toBe("Joker");
        const choice = asWaiting(submit(session, step, actionIndex(step.request, "action.packOpen")));
        const jokers = choice.request.catalog.effectSelections.filter((e) => e.summary?.includes("Joker"));
        expect(jokers.map((e) => e.summary?.includes("レアカード"))).toEqual([false, true]);
      }
      expect(found).toBe(true);
    });

    it("公開の記録に「レアカード置き場から」と表示される", () => {
      const { session, actor, opponent, choice } = openPack("standard-rarePack");
      const rareCard = session.state.players[actor].rareCards[0];
      const prevState = JSON.parse(JSON.stringify(session.state));
      const logCount = session.logRecorder.getMatchLog().events.length;
      submit(session, choice, 14);

      const presentation = ViewerAwareGameEventFormatter.formatStateTransition(
        prevState,
        JSON.parse(JSON.stringify(session.state)),
        opponent,
        session.logRecorder.getMatchLog().events.slice(logCount)
      );
      const reveal = presentation.find((e) => e.message.includes("[カード公開]"));
      const suitSymbol = rareCard.suit === "H" ? "♡" : "♠";
      expect(reveal?.message).toContain(`レアカード置き場から ${suitSymbol}${rareCard.rank} を公開しました`);
    });

    it("ブラウザ用のルール読み込みでも、パック開封の定義が同じ", () => {
      const pick = (pkg: RulePackage) => pkg.actions.find((a) => a.id === "action.packOpen");
      expect(pick(loadRulePackageForBrowser())).toEqual(pick(fullRulePackage));
    });
  });

  describe("対戦 AI", () => {
    it("レアカードの候補も特徴量にでき、カードの内容が正しく渡る", () => {
      const { session, actor, choice } = openPack("standard-rarePack");
      const rareCard = session.state.players[actor].rareCards[0];
      const encoded = DecisionFeatureEncoder.encode(choice.request);
      expect(encoded.patterns).toHaveLength(15);
      for (const p of encoded.patterns) {
        expect(p.values).toHaveLength(PATTERN_FEATURE_NAMES.length);
        expect(p.values.every((v) => Number.isFinite(v))).toBe(true);
      }
      const feature = (name: string) =>
        encoded.patterns[14].values[(PATTERN_FEATURE_NAMES as readonly string[]).indexOf(name)];
      expect(feature("effect_selected_card_known_count")).toBeGreaterThan(0);
      expect(feature(rareCard.suit === "H" ? "effect_selected_card_heart_count" : "effect_selected_card_spade_count"))
        .toBeGreaterThan(0);
    });

    it.each(["playtestConservative", "firstLegal", "seededRandom", "manualGenericGenome", "zeroGenome"] as const)(
      "%s: 選んだ候補を送って、そのまま対戦を続けられる",
      (policyId) => {
        const { session, activeMatch, actor, choice } = openPack("standard-rarePack");
        const policy = PlaytestPolicyFactory.createPolicy(policyId, 42, actor, "standard-rarePack", activeMatch.rulePackage);
        const response = policy.choose(choice.request);
        const chosenId = selectableCardIds(choice.request)[response.selectedPatternRef];
        const next = session.submitDecision(response);
        expect(["WAITING_FOR_DECISION", "PROGRESSED"]).toContain(next.type);
        expect(session.state.players[actor].hand.map((c: any) => c.id)).toContain(chosenId);
        expect(session.state.players[actor].pack.opened).toBe(true);
      }
    );
  });

  it("再生: レアカードを選んだ対戦を、記録から同じ状態に組み立て直せる", () => {
    const { session, activeMatch, step, choice, openIndex, actor } = openPack("standard-rarePack");
    const entry = (seq: number, s: WaitingStep, selectedPatternRef: number) => ({
      seq,
      actor: "human" as const,
      playerId: actor,
      response: { decisionId: s.request.decisionId, stateVersion: s.request.stateVersion, selectedPatternRef },
    });
    submit(session, choice, 14);

    const recon = reconstructMatch({
      environmentId: "official:standard-rarePack",
      seed: 42,
      rareCardSelections: activeMatch.rareCardSelections,
      transcript: [entry(1, step, openIndex), entry(2, choice, 14)],
      catalog,
      fullRulePackage,
    });
    expect(recon.status).toBe("SUCCESS");
    if (recon.status !== "SUCCESS") return;
    expect(recon.session.state.players[actor].rareCards).toEqual([]);
    expect(JSON.stringify(recon.session.state.players)).toBe(JSON.stringify(session.state.players));
  });

  describe("エンジン: 複数の領域を指定した moveCard", () => {
    const card = (id: string) => ({ id, suit: "H", rank: "A", value: 1 });
    const run = (player: any, cardId: string, from: unknown) => {
      const context: any = { state: { players: { p1: player } }, playerKey: "p1", selections: { c: [cardId] } };
      new CommandRegistry().execute("moveCard", { from, to: "hand", card: "selection.c" }, context);
    };
    const makePlayer = (packIds: string[], rareIds: string[]) => ({
      hand: [] as any[],
      pack: { count: packIds.length, opened: false, cards: packIds.map(card) },
      rareCards: rareIds.map(card),
    });

    it("選んだカードがある領域から移す", () => {
      const player = makePlayer(["a"], ["b"]);
      run(player, "b", ["pack", "rare"]);
      expect(player.hand.map((c) => c.id)).toEqual(["b"]);
      expect(player.rareCards).toEqual([]);
      expect(player.pack).toMatchObject({ count: 1, cards: [{ id: "a" }] });
    });

    it("どの領域にもないとき、2つ以上の領域にあるとき、指定が空のときは止まり、何も動かさない", () => {
      const missing = makePlayer(["a"], ["b"]);
      expect(() => run(missing, "z", ["pack", "rare"])).toThrow(/見つかりません/);
      expect(missing).toEqual(makePlayer(["a"], ["b"]));

      const duplicated = makePlayer(["a"], ["a"]);
      expect(() => run(duplicated, "a", ["pack", "rare"])).toThrow(/複数/);
      expect(duplicated).toEqual(makePlayer(["a"], ["a"]));

      expect(() => run(makePlayer(["a"], []), "a", [])).toThrow(/移動元ゾーン/);
    });
  });
});
