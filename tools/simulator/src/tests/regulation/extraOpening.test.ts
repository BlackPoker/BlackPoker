/**
 * エクストラの始め方（#734 段2の順4）。
 * 公式：frame.yaml のエクストラ「始め方」の1〜11。後攻が先攻の切札を見てから選ぶことは、
 * docs/work7a_extra_frame_rule_questions.md の Q-001 の答え。
 */
import { describe, expect, it } from "vitest";
import { GameSession } from "../../engine/session/GameSession";
import { BatchSimulationRunner } from "../../engine/simulation/BatchSimulationRunner";
import { FirstLegalPolicy, RandomPolicy } from "../../engine/simulation/DecisionPolicy";
import { SimulationRunner } from "../../engine/simulation/SimulationRunner";
import { StateHasher } from "../../engine/simulation/StateHasher";
import { SeededRandom } from "../../engine/random/RandomSource";
import { OfficialRegulationMatchFactory } from "../../engine/regulation/OfficialRegulationMatchFactory";
import { OfficialRegulationMatchSetup } from "../../engine/regulation/OfficialRegulationMatchSetup";
import { OfficialSetupAuditor } from "../../engine/regulation/OfficialSetupAuditor";
import { getPreGameCardKinds, pickPreGameSelections } from "../../engine/regulation/PreGameCardKinds";
import { enumerateCandidates } from "../../engine/regulation/PreGameCardSelection";
import { selectPreGameCardsAutomatically } from "../../engine/regulation/PreGameMatchSelections";
import { RegulationRulePackageSelector } from "../../engine/regulation/RegulationRulePackageSelector";
import { SimulatorDeckProfileResolver } from "../../engine/regulation/SimulatorDeckProfileResolver";
import { reconstructMatch } from "../../engine/replay/ReplayReconstructionService";
import { PLAYTEST_POLICY_OPTIONS } from "../../engine/playtest/PlaytestSeatController";
import { PlaytestPolicyFactory } from "../../engine/playtest/PlaytestPolicyFactory";
import {
  attempt, BOTH, card, catalog, chooseCards, extraFrame, fullRulePackage, startExtra, startWithFirst, submit, waiting,
} from "../fixtures/extraOpening/extraMatch";
import { addTrumps } from "../fixtures/extraOpening/moreTrumps";
import { OTHER_CARDS, TRUMP_CARDS } from "../fixtures/extraOpening/trumpCards";

const messageOf = (overrides: any) => attempt(overrides).setupNotice?.message;
const other = (seat: string) => (seat === "p1" ? "p2" : "p1");
const soldierOf = (state: any, seat: string) => state.players[seat].field.find((u: any) => u.componentId !== "character.bulwark");
const facesOf = (state: any, seat: string) => state.players[seat].trumps.map((u: any) => u.face);
const rulesFor = (full: any = fullRulePackage, frame: any = extraFrame) =>
  RegulationRulePackageSelector.selectRulePackage(full, catalog.formats.get("mast")!, catalog.regulations.get("mast-extra")!, frame);
const deck = SimulatorDeckProfileResolver.resolveDeckProfile(extraFrame, "mast-extra");

describe("対戦の前に選ぶ切札", () => {
  const kind = getPreGameCardKinds().find((k) => (k.countField as string) === "trumpCount")!;
  const labels = (isAllowed: typeof kind.isSelectable, rules = rulesFor()) =>
    enumerateCandidates(deck).filter((c) => isAllowed!(c, rules.components)).map((c) => c.displayLabel).sort();

  it("切札2枚、手札3枚、レアカード1枚で、同じ札を2回選べない", () => {
    const chosen = chooseCards(BOTH, BOTH) as any;
    const p1 = (field: string, cards: any[]) => ({ [field]: { ...chosen[field], p1: cards } });
    expect(messageOf(p1("trumpSelections", [card("S", "A"), card("S", "A")]))).toMatch(/Player A の切札選択が不正です.*重複/);
    expect(messageOf(p1("trumpSelections", [card("S", "A")]))).toMatch(/Player A の切札/);
    expect(messageOf(p1("scenarioHandSelections", [card("S", "A"), card("D", "7"), card("H", "9")]))).toMatch(/切札.*重複して選択されています: ♠A/);
    expect(messageOf(p1("rareCardSelections", [card("C", "9")]))).toMatch(/切札.*重複して選択されています: ♣9/);
  });

  // act-frame.yaml の切札のうち、今ある分
  const OFFICIAL = TRUMP_CARDS.map((t) => t.label);

  it("どの札でも選べる（#672）。能力やアクションのある切札は、勧める札として分ける。定義を足せば、コードを直さずに勧める札になる", () => {
    const deckLabels = [...OFFICIAL, ...OTHER_CARDS.map((c) => c.label), "Joker", "Joker (#2)"].sort();
    expect(labels(kind.isSelectable)).toEqual(deckLabels);
    expect(labels(kind.isPreferred)).toEqual([...OFFICIAL].sort());
    const more = addTrumps(catalog, fullRulePackage);
    const rules = rulesFor(more.fullRulePackage, more.frame);
    expect(labels(kind.isSelectable, rules)).toEqual(deckLabels);
    expect(labels(kind.isPreferred, rules)).toEqual([...OFFICIAL, ...more.labels].sort());
    const [added] = more.cards;
    expect(attempt({ ...more, ...chooseCards([card("S", "A"), added], BOTH) }).type).toBe("READY");
  });

  it("未割当の切札がないフレームなら、選べるのは、フレームに入っている表切札だけ", () => {
    const withoutUnassigned = { ...extraFrame, components: extraFrame.components!.filter((id) => id !== "trump.unassignedTrump") };
    expect(labels(kind.isSelectable, rulesFor(fullRulePackage, withoutUnassigned))).toEqual([...OFFICIAL].sort());
    const frames = new Map([...catalog.frames, ["extra", withoutUnassigned]]);
    expect(messageOf({ catalog: { ...catalog, frames }, ...chooseCards([card("S", "A"), card("S", "6")], BOTH) })).toMatch(/切札に使えないカードが指定されています: ♠6/);
  });

  it("選ばずに始めると、分かる文を出して止まる。相手が AI なら、AI の分だけ自動で選ぶ", () => {
    expect(messageOf({ trumpSelections: undefined })).toBe("Player A の切札が選択されていません。");
    expect(messageOf({ trumpSelections: { p1: BOTH } })).toBe("Player B の切札が選択されていません。");
    const { p1 } = chooseCards(BOTH, BOTH).scenarioHandSelections;
    const outcome = startExtra({
      matchMode: "humanVsAi", trumpSelections: { p1: BOTH }, scenarioHandSelections: { p1 }, rareCardSelections: { p1: [card("J", "Joker")] },
    });
    expect(outcome.session.state.players.p2.trumps).toHaveLength(2);
  });
});

describe("エクストラの始め方", () => {
  it("先攻が決まるまで、兵士と切札2枚は、2人とも裏向き。枚数は公式のとおり", () => {
    const { state } = OfficialRegulationMatchSetup.setupMatch(
      catalog.regulations.get("mast-extra")!, extraFrame, rulesFor(), 734, chooseCards(BOTH, BOTH)
    ) as any;
    for (const seat of ["p1", "p2"]) {
      const player = state.players[seat];
      expect(soldierOf(state, seat).face).toBe("down");
      expect(facesOf(state, seat)).toEqual(["down", "down"]);
      expect(player.trumps.map((u: any) => u.cards[0].id)).toEqual([`${seat}-c-SA`, `${seat}-c-C9`]);
      expect([player.hand.length, player.rareCards.length, player.pack.cards.length]).toEqual([7, 1, 14]);
      // 切札の ID に札の名前を入れない（ID は相手にも渡ることがある）
      expect(player.trumps.map((u: any) => u.unitId).join()).not.toMatch(/SA|C9/);
    }
    expect(state.turnCount).toBe(0);
  });

  it.each(["p1", "p2"] as const)("先攻が %s：先攻が兵士と切札1枚を表にし、後攻がそれを見てから同じことをし、先攻が1枚引いて始まる", (first) => {
    const { session, initialStep, firstPlayer } = startWithFirst(first);
    const second = other(first);
    const { state } = session;
    expect(firstPlayer).toBe(first);

    // 先攻の番。先攻の兵士だけが表
    const firstRequest = waiting(initialStep);
    expect(firstRequest).toMatchObject({ playerId: first, source: { type: "SETUP_SELECTION", playerId: first } });
    expect([soldierOf(state, first).face, soldierOf(state, second).face]).toEqual(["up", "down"]);
    expect(firstRequest.catalog.effectSelections.map((e) => e.selectedValues)).toEqual(state.players[first].trumps.map((u: any) => [u.unitId]));
    expect(firstRequest.catalog.effectSelections.map((e) => e.summary)).toEqual(["革命（♠A）", "要塞（♣9）"]);
    expect(firstRequest.patterns.every((p) => p.kind !== "PASS")).toBe(true);
    const handBefore = state.players[first].hand.length;

    // 後攻の番。先攻の兵士と表の切札が見え、伏せた方は見えない
    const secondRequest = waiting(submit(session, 1));
    expect(secondRequest).toMatchObject({ playerId: second, source: { type: "SETUP_SELECTION" } });
    expect(facesOf(state, first)).toEqual(["down", "up"]);
    const seen = secondRequest.observation.players.find((p) => p.playerId === first)!;
    expect(seen.trumps.map((u) => [u.face, u.cards![0].visibility])).toEqual([["down", "HIDDEN"], ["up", "KNOWN"]]);
    expect(seen.field.some((u) => u.face === "up" && u.cards![0].visibility === "KNOWN")).toBe(true);
    expect(state.players[first].hand).toHaveLength(handBefore); // まだ始まっていない

    const start = waiting(submit(session, 0));
    expect(facesOf(state, second)).toEqual(["up", "down"]);
    expect(soldierOf(state, second).face).toBe("up");
    expect(start).toMatchObject({ playerId: first, source: { type: "ACTION_REQUEST" } });
    expect([state.turnPlayer, state.turnCount, state.pendingOpening]).toEqual([first, 1, undefined]);
    expect([state.players[first].hand.length, state.players[second].hand.length]).toEqual([8, 7]);
    for (const seat of ["p1", "p2"]) OfficialRegulationMatchSetup.verifyCardConservation(seat, state.players[seat], deck.cards);
  });

  it("表にした兵士はチャージ状態で、先攻の最初のターンからアタックできる", () => {
    const { session, firstPlayer } = startExtra();
    submit(session, 0);
    let request = waiting(submit(session, 0));
    const soldier = soldierOf(session.state, firstPlayer!);
    expect(soldier).toMatchObject({ face: "up", state: "charge" });
    const attack = request.patterns.findIndex((p) => request.catalog.actions[p.actionSelectionRef!]?.actionId === "action.attack");
    expect(attack).toBeGreaterThanOrEqual(0);
    request = waiting(submit(session, attack));
    for (let n = 0; n < 6 && request.source.type === "ACTION_REQUEST"; n++) {
      request = waiting(submit(session, request.patterns.findIndex((p) => p.kind === "PASS")));
    }
    expect(request.catalog.effectSelections.some((e) => e.selectedValues?.includes(soldier.unitId))).toBe(true);
  });

  it("表にしたことが記録に残り、伏せた方の札は記録に出ない。何も誘発しない", () => {
    const { session, firstPlayer } = startExtra();
    submit(session, 0);
    submit(session, 0);
    const events = session.getMatchLog().events as any[];
    const revealed = events.filter((e) => e.type === "card.revealed").map((e) => [e.revealedBy, e.fromZone, e.revealedTo]);
    const second = other(firstPlayer!);
    expect(revealed).toEqual([firstPlayer, second].flatMap((seat) => [[seat, "field", "all"], [seat, "trump", "all"]]));
    expect(events.filter((e) => e.type === "unit.transformed")).toHaveLength(4);
    expect(events.some((e) => e.type === "trigger.detected")).toBe(false);
    expect(JSON.stringify(events)).not.toMatch(/-c-C9/);
  });

  it("切札のない形式は、今までどおり、始まったところから", () => {
    const outcome = startExtra({ environmentId: "official:mast-strategy", trumpSelections: undefined });
    expect(waiting(outcome.initialStep).source.type).toBe("ACTION_REQUEST");
    expect(outcome.session.state).toMatchObject({ turnCount: 1 });
    expect("pendingOpening" in outcome.session.state).toBe(false);
  });
});

describe("ほかの入口でも、同じように始まる", () => {
  it("1つ戻す・再生：表にする選択の途中でも、同じ盤面に戻る", () => {
    const { session, activeMatch } = startExtra();
    const transcript: any[] = [];
    const hashes = [StateHasher.hash(session.state)];
    for (const ref of [1, 0]) {
      const { decisionId, stateVersion, playerId } = waiting(session.advance());
      const response = { decisionId, stateVersion, selectedPatternRef: ref };
      session.submitDecision(response);
      transcript.push({ seq: transcript.length + 1, actor: "human", playerId, decisionId, stateVersion, response });
      hashes.push(StateHasher.hash(session.state));
    }
    hashes.forEach((hash, count) => {
      const result = reconstructMatch({
        environmentId: activeMatch.environmentId, seed: activeMatch.seed, ...pickPreGameSelections(activeMatch),
        transcript, decisionCount: count, catalog, fullRulePackage, expectedRulePackage: activeMatch.rulePackage, allowUnimplemented: true,
      } as any);
      if (result.status !== "SUCCESS") throw new Error(JSON.stringify(result));
      expect(StateHasher.hash(result.session.state)).toBe(hash);
      expect(waiting(result.currentStep).source.type).toBe(count < 2 ? "SETUP_SELECTION" : "ACTION_REQUEST");
    });
    expect(new Set(hashes).size).toBe(3);
  });

  it("途中保存：表にする選択の前後で保存して、続きから始められる", () => {
    for (const before of [0, 1]) {
      const { session } = startExtra();
      for (let i = 0; i < before; i++) submit(session, 0);
      const restored = GameSession.fromSnapshot(JSON.parse(JSON.stringify(session.createSnapshot())), session.rulePackage);
      expect(waiting(restored.advance()).source.type).toBe("SETUP_SELECTION");
      for (const target of [session, restored]) for (let i = before; i < 2; i++) submit(target, 1);
      expect(StateHasher.hash(restored.state)).toBe(StateHasher.hash(session.state));
      expect(restored.state.turnCount).toBe(1);
    }
  });

  it("大量の対戦：作りかけの形式は、許すと書いたときだけ始まり、最後まで進む", async () => {
    const options = { catalog, fullRulePackage, preGameSelections: selectPreGameCardsAutomatically };
    const allowed = { ...options, allowPreview: true } as any;
    await expect(OfficialRegulationMatchFactory.createSession("mast-extra", 1, options)).rejects.toThrow(/mast.*extra/);
    const session = await OfficialRegulationMatchFactory.createSession("mast-extra", 1, allowed);
    const random = new SeededRandom(1);
    const result = SimulationRunner.run(session, { p1: new RandomPolicy(random.fork(), "a"), p2: new RandomPolicy(random.fork(), "b") }, { maxDecisions: 5000 });
    expect(result.completed).toBe(true);
    expect(result.decisionTrace.slice(0, 2).map((r) => r.selectedPatternKind)).toEqual(["EFFECT_SELECTION", "EFFECT_SELECTION"]);

    const batch = BatchSimulationRunner.run({
      matchCount: 2, baseSeed: 734, maxDecisionsPerMatch: 40,
      sessionFactory: OfficialRegulationMatchFactory.createSessionFactory("mast-extra", allowed),
      policyFactory: () => ({ p1: new FirstLegalPolicy(), p2: new FirstLegalPolicy() }),
    } as any) as any;
    expect(batch.failures).toEqual([]);
  });

  it("始められるかの調査（OfficialSetupAuditor）が、切札を選ぶ形式でも動く", () => {
    const audit = OfficialSetupAuditor.audit(catalog.regulations.get("mast-extra")!, extraFrame, rulesFor(), { baseSeed: 7, auditCount: 20 } as any);
    expect(audit).toMatchObject({ plannedSetups: 20, readySetups: 20 });
  });

  it("AI は、始め方の選択でも、知らない種類の判断でも止まらない", () => {
    const { session } = startExtra();
    const request = waiting(session.advance());
    expect(request.source.type).toBe("SETUP_SELECTION");
    for (const { id, supportedRegulationIds } of PLAYTEST_POLICY_OPTIONS) {
      const policy = PlaytestPolicyFactory.createPolicy(id, 734, "p1", supportedRegulationIds?.[0] ?? "mast-extra", session.rulePackage);
      for (const source of [request.source, { type: "まだない種類", playerId: request.playerId }]) {
        const { selectedPatternRef } = policy.choose({ ...request, source } as any);
        expect(request.patterns[selectedPatternRef], `${id} / ${source.type}`).toBeDefined();
      }
    }
  });
});
