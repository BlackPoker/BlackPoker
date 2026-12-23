import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startMatchAttempt } from "../../engine/playtest/PlaytestEnvironmentController";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { OfficialRegulationMatchFactory } from "../../engine/regulation/OfficialRegulationMatchFactory";
import {
  getPreGameCardCounts,
  PRE_GAME_CARD_KINDS,
  PreGameCardKind,
} from "../../engine/regulation/PreGameCardKinds";
import { pickBySeed } from "../../engine/regulation/PreGameCardSelection";
import { selectPreGameCardsAutomatically } from "../../engine/regulation/PreGameMatchSelections";
import { SimulatorDeckProfileResolver } from "../../engine/regulation/SimulatorDeckProfileResolver";
import { reconstructMatch } from "../../engine/replay/ReplayReconstructionService";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";
import { StateHasher } from "../../engine/simulation/StateHasher";
import { buildUndoReconstructParams } from "../../ui/playtest/CoreBattlePlaytest";
import { createReplayPlanFromDiagnosticBundleV1 } from "../../ui/playtest/DiagnosticReplayAdapter";
import { MatchSetupScreen } from "../../ui/playtest/MatchSetupScreen";
import { buildPlaytestDiagnosticBundleV1 } from "../../ui/playtest/PlaytestDiagnosticBundle";
import { PRE_GAME_CARD_PANELS, toPreGameSelectionProps } from "../../ui/playtest/preGameCardPanels";
import { buildReplayViewerReconstructParams } from "../../ui/replay/ReplayViewerModal";

/** 試しに足す種類：Q を2枚、裏向きのユニットの形で、切札の置き場に置く */
const trialKind = {
  field: "trialSelections",
  label: "試しの札",
  englishLabel: "Trial Card",
  countField: "trialCount",
  zone: "trumps",
  toZoneEntry: (card, seat) => ({ unitId: `trial-${seat}-${card.id}`, face: "down", cards: [card] }),
  isSelectable: (card, components) => components.length > 0 && card.rank === "Q",
  pickAutomatically: (args) => pickBySeed({ ...args, label: "試しの札", seedLabel: "trial-auto" }),
  usedInScenario: false,
} as unknown as PreGameCardKind;

const kinds = PRE_GAME_CARD_KINDS as unknown as PreGameCardKind[];
const panels = PRE_GAME_CARD_PANELS as Record<string, any>;

const originalCatalog = loadRegulationCatalogForBrowser();
const strategyFrame = originalCatalog.frames.get("strategy")!;
const frame = { ...strategyFrame, setup: { ...strategyFrame.setup, trialCount: 2 } };
const catalog = { ...originalCatalog, frames: new Map([...originalCatalog.frames, ["strategy", frame]]) };
const fullRulePackage = loadRulePackageForBrowser();

const card = (suit: string, rank: string, occurrence = 0) => ({ suit, rank, occurrence });
const selections: any = {
  trialSelections: { p1: [card("S", "Q"), card("H", "Q")], p2: [card("C", "Q"), card("D", "Q")] },
  rareCardSelections: { p1: [card("S", "A")], p2: [card("J", "Joker")] },
  scenarioHandSelections: {
    p1: [card("D", "Q"), card("D", "2"), card("D", "3")],
    p2: [card("D", "4"), card("D", "5"), card("D", "6")],
  },
};
const start = (overrides: any = {}, matchMode: any = "humanVsHuman") =>
  startMatchAttempt({
    environmentId: "official:mast-strategy",
    seedInput: "734",
    matchMode,
    catalog,
    fullRulePackage,
    ...selections,
    ...overrides,
  });
const startReady = (overrides?: any, matchMode?: any) => {
  const outcome = start(overrides, matchMode);
  if (outcome.type !== "READY") throw new Error(outcome.setupNotice.message);
  return outcome;
};
const trumpsOf = (state: any, seat: string) => state.players[seat].trumps.map((unit: any) => unit.cards[0].id);

/** 種類を1つ足すとき、ほかの所を直さなくてよいことを確かめる (#719 の To-Be 3) */
describe("対戦の前に選ぶ札の種類を、表に1行足すだけで足せる", () => {
  beforeAll(() => {
    kinds.unshift(trialKind);
    panels.trialSelections = { ...PRE_GAME_CARD_PANELS.rareCardSelections, testId: "trial", purpose: "試しの札にするカード" };
  });
  afterAll(() => {
    kinds.shift();
    delete panels.trialSelections;
  });

  it("選んだ札が置き場に置かれ、ほかの札の数はずれない", () => {
    const { session, activeMatch } = startReady();
    const { p1, p2 } = session.state.players as any;
    expect(trumpsOf(session.state, "p1")).toEqual(["p1-c-SQ", "p1-c-HQ"]);
    expect(p1.trumps[0]).toMatchObject({ unitId: "trial-p1-p1-c-SQ", face: "down" });
    expect(trumpsOf(session.state, "p2")).toEqual(["p2-c-CQ", "p2-c-DQ"]);
    expect(p1.rareCards.map((c: any) => c.id)).toEqual(["p1-c-SA"]);
    expect(p1.hand.map((c: any) => c.id)).toEqual(expect.arrayContaining(["p1-c-DQ", "p1-c-D2", "p1-c-D3"]));
    OfficialRegulationMatchFactory.verifyCardConservation(
      "p2",
      p2,
      SimulatorDeckProfileResolver.resolveDeckProfile(frame, "mast-strategy").cards
    );
    expect((activeMatch as any).trialSelections).toEqual(selections.trialSelections);
  });

  it("足りない札、使えない札、種類をまたいで2回選んだ札を断る", () => {
    const messageOf = (overrides: any, mode?: any) => start(overrides, mode).setupNotice?.message;
    const trial = (...p1: any[]) => ({ trialSelections: { ...selections.trialSelections, p1 } });
    expect(messageOf({ trialSelections: undefined })).toBe("Player A の試しの札が選択されていません。");
    expect(messageOf({ trialSelections: undefined }, null)).toBe(
      "試しの札の選択が必要です (Player A, Player B 共に未指定)。"
    );
    expect(messageOf(trial(card("S", "Q"), card("S", "K")))).toBe(
      "Player A の試しの札選択が不正です: 試しの札に使えないカードが指定されています: ♠K"
    );
    expect(messageOf(trial(card("S", "Q"), card("S", "Q")))).toBe(
      "Player A の試しの札選択が不正です: 同一の試しの札が重複して選択されています: S-Q-0"
    );
    expect(messageOf(trial(card("S", "Q"), card("D", "Q")))).toBe(
      "Player A のシナリオ手札と試しの札で重複があります: シナリオ手札と試しの札で同一の物理カードが重複して選択されています: ♦Q"
    );
    expect(messageOf({ rareCardSelections: { p1: [card("H", "Q")], p2: [card("J", "Joker")] } })).toBe(
      "Player A のレアカードと試しの札で重複があります: レアカードと試しの札で同一の物理カードが重複して選択されています: ♥Q"
    );
  });

  it("AI の席は、使える札だけから、ほかの種類と重ならないように選ぶ", () => {
    const first = startReady({}, "humanVsAi").session.state;
    const onlyHuman = Object.fromEntries(
      Object.entries(selections).map(([field, bySeat]: any) => [field, { p1: bySeat.p1 }])
    );
    const [a, b] = [startReady(onlyHuman, "humanVsAi"), startReady(onlyHuman, "humanVsAi")].map((o) => o.session.state);
    expect(trumpsOf(first, "p2")).toEqual(["p2-c-CQ", "p2-c-DQ"]);
    expect(trumpsOf(a, "p2")).toHaveLength(2);
    expect(trumpsOf(a, "p2").every((id: string) => /Q$/.test(id))).toBe(true);
    expect(StateHasher.hash(a)).toBe(StateHasher.hash(b));
  });

  it("診断データからの再生と、1つ戻すが、同じ盤面になる", () => {
    const { session, activeMatch, initialStep } = startReady();
    const undone = reconstructMatch(
      buildUndoReconstructParams({ activeMatch, targetTranscript: [], catalog, fullRulePackage })
    );
    const bundle = JSON.parse(
      JSON.stringify(
        buildPlaytestDiagnosticBundleV1({
          build: { sha: "local" },
          activeMatch,
          activePlaytestSettings: { matchMode: "humanVsHuman" },
          rawState: session.state,
          currentStep: initialStep,
          decisionTranscript: [],
          normalLogs: [],
          traces: [],
        } as any)
      )
    );
    expect(bundle.match.trialSelections).toEqual(selections.trialSelections);
    const adapted = createReplayPlanFromDiagnosticBundleV1(bundle, { currentBuildSha: "local" } as any);
    if (adapted.type !== "READY") throw new Error(JSON.stringify(adapted));
    const replayed = reconstructMatch(
      buildReplayViewerReconstructParams({ plan: adapted.plan, decisionCount: 0, catalog, fullRulePackage })
    );
    for (const result of [undone, replayed]) {
      if (result.status !== "SUCCESS") throw new Error(result.status);
      expect(StateHasher.hash(result.session.state)).toBe(StateHasher.hash(session.state));
    }
  });

  it("大量対戦の入口でも、渡した札で始まり、渡さなければ止まる", async () => {
    const options = { catalog, fullRulePackage };
    const given = await OfficialRegulationMatchFactory.createSession("mast-strategy", 734, {
      ...options,
      preGameSelections: selections,
    });
    expect(trumpsOf(given.state, "p1")).toEqual(["p1-c-SQ", "p1-c-HQ"]);
    const automatic = await OfficialRegulationMatchFactory.createSession("mast-strategy", 734, {
      ...options,
      preGameSelections: selectPreGameCardsAutomatically,
    });
    expect(trumpsOf(automatic.state, "p1")).toHaveLength(2);
    await expect(OfficialRegulationMatchFactory.createSession("mast-strategy", 734, options)).rejects.toThrow(
      "Player A の試しの札選択エラー: 試しの札が選択されていません。"
    );
  });

  it("対戦の前の画面に欄が出て、使えない札と、先に選んだ札は押せない", () => {
    const render = (chosen: any, update = vi.fn()) => {
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = TestRenderer.create(
          <MatchSetupScreen
            {...({
              environmentOptions: [
                { id: "official:mast-strategy", name: "試し", isOfficial: true, setupRequirements: getPreGameCardCounts(frame.setup) },
              ],
              selectedEnvironmentId: "official:mast-strategy",
              matchMode: "humanVsHuman",
              deckProfile: SimulatorDeckProfileResolver.resolveDeckProfile(frame, "mast-strategy"),
              components: fullRulePackage.components,
            } as any)}
            {...toPreGameSelectionProps(chosen, update)}
          />
        );
      });
      return { root: renderer.root, update };
    };
    const byTestId = (root: TestRenderer.ReactTestInstance, id: string) => root.findAllByProps({ "data-testid": id });
    const enabled = (root: TestRenderer.ReactTestInstance, id: string) =>
      byTestId(root, id).filter((button) => !button.props.disabled).map((button) => button.props["aria-label"]);

    const { scenarioHandSelections, rareCardSelections } = selections;
    const screen = render({ scenarioHandSelections, rareCardSelections });
    expect(enabled(screen.root, "trial-candidate-card")).toEqual(["♠Q", "♥Q", "♣Q"]);
    const queen = byTestId(screen.root, "trial-candidate-card").find((b) => b.props["aria-label"] === "♦Q")!;
    expect(queen.props.title).toBe("シナリオ手札で使用中");
    expect(byTestId(screen.root, "setup-warning-text")[0].props.children).toBe("※試しの札の選択を完了してください");

    // 先に選ぶ種類をやり直すと、後の種類も選び直しになる
    act(() => byTestId(screen.root, "reset-scenario-button")[0].props.onClick());
    const after = screen.update.mock.calls.reduce((value, [change]) => change(value), selections);
    expect(after).toEqual({ scenarioHandSelections: {}, rareCardSelections: {}, trialSelections: {} });
  });
});
