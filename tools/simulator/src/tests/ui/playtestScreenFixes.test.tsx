/** 対戦の画面の小さな不具合（#716 の 4〜8）：エラーの知らせ、ステージの強調、閉じている画面のための写し、デッキの注意書き */
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PatternExecutor } from "../../engine/decision/PatternExecutor";
import * as graveTop from "../../engine/playtest/GraveTopAutoSelector";
import { startMatchAttempt } from "../../engine/playtest/PlaytestEnvironmentController";
import { PlaytestPolicyFactory } from "../../engine/playtest/PlaytestPolicyFactory";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { SimulatorDeckProfileResolver } from "../../engine/regulation/SimulatorDeckProfileResolver";
import * as reconstruction from "../../engine/replay/ReplayReconstructionService";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";
import { CoreFlowCoordinator } from "../../engine/session/CoreFlowCoordinator";
import { GameSession } from "../../engine/session/GameSession";
import type { DecisionRequest } from "../../domain/decision/DecisionRequest";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { MobileDecisionDock } from "../../ui/decision/MobileDecisionDock";
import { SetupSelectionPanel } from "../../ui/decision/SetupSelectionPanel";
import { MobileHeaderMenu } from "../../ui/game/MobileHeaderMenu";
import { MatchSetupScreen } from "../../ui/playtest/MatchSetupScreen";
import { TableStage } from "../../ui/table/TableStage";
import { useStoppedClock } from "../fixtures/extraOpening/playtestScreen";
import { openPlaytest, textOf } from "./playtestScreen";

const STOPPED = "対戦が安全に停止しました";
const SAVE = "📥 診断データを保存 (非公開情報を含む)";
const UNDO = "1つ前の判断に戻る";
/** 札の ID が入った、エンジンの例外の文 */
const ENGINE_ERROR = "カードがありません: p2-c-HK (fail-closed)";
const fail = (): never => {
  throw new Error(ENGINE_ERROR);
};
/** 次の1手だけ、盤面を動かした後で例外を出す */
const failMidway = () => vi.spyOn(GameSession.prototype, "advance").mockImplementationOnce(fail);
/** 次の1手だけ、盤面を動かす前に例外を出す（手が受け付けられない） */
const failBefore = () => vi.spyOn(PatternExecutor, "validateResponse").mockImplementationOnce(fail);
/** 次の1回だけ、相手の AI を用意できない */
const failPolicy = () => vi.spyOn(PlaytestPolicyFactory, "createPoliciesForMatch").mockImplementationOnce(fail);

let close = () => {};
useStoppedClock();
afterEach(() => {
  close();
  close = () => {};
  vi.unstubAllGlobals();
});

type Pressable = TestRenderer.ReactTestInstance;

async function open(query = "") {
  const s = await openPlaytest(`https://example.test/playtest/${query}`);
  close = s.unmount;
  // キーを押せるように、画面が登録した受け手を覚えておく
  const keyListeners = new Set<(e: unknown) => void>();
  Object.assign(window, {
    addEventListener: (type: string, listener: any) => type === "keydown" && keyListeners.add(listener),
    removeEventListener: (_type: string, listener: any) => keyListeners.delete(listener),
  });
  const run = (step: () => unknown) => act(async () => void (await step()));
  const menu = () => s.root.findByType(MobileHeaderMenu).props as any;
  const panel = () => s.root.findByType(DecisionPanel);
  const request = (): DecisionRequest => panel().props.request;
  const button = (match: (node: Pressable) => boolean, within = s.root): Pressable => {
    const [found] = within.findAll((n) => n.type === "button" && !n.props.disabled && match(n));
    if (!found) throw new Error("押すボタンがない");
    return found;
  };
  const byLabel = (label: string) => button((n) => n.props["aria-label"] === label);
  return {
    ...s, run, menu, panel, request, button,
    text: () => textOf(s.root),
    choose: (ref: number) => run(() => panel().props.onSubmit({ decisionId: request().decisionId, stateVersion: request().stateVersion, selectedPatternRef: ref })),
    undo: () => run(() => byLabel(UNDO).props.onClick()),
    pressIn: (part: any, name: RegExp) => run(() => button((n) => name.test(textOf(n)), s.root.findAllByType(part)[0]).props.onClick()),
    pressP: () => run(() => [...keyListeners].forEach((listener) => listener({ key: "p", target: null, preventDefault: () => {} }))),
    /** 診断データの保存を押して、保存されたファイルの中身を読む */
    async save(name: string) {
      let file: Blob | undefined;
      vi.stubGlobal("document", { createElement: () => ({ click: () => {} }), body: { appendChild: () => {}, removeChild: () => {} } });
      vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => ((file = blob as Blob), "blob:test"));
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
      await run(() => button((n) => textOf(n).includes(name)).props.onClick());
      return JSON.parse(await file!.text());
    },
  };
}

/** 対戦を始める。人どうしのときは、画面を渡す手間を省く */
async function play(env: string, seed: number, mode: "humanVsHuman" | "humanVsAi" = "humanVsHuman") {
  const s = await open(`?bpv=1&env=official%3A${env}&mode=${mode}&human=p1&policy=firstLegal&seed=${seed}`);
  await s.run(() => s.menu().onTogglePassAndPlay(false));
  await s.press("start-match-button");
  return s;
}

const catalog = loadRegulationCatalogForBrowser(), fullRulePackage = loadRulePackageForBrowser();
/** ライト＋パックを適当に進め、isWanted の判断が来る種と、そこまでの手を探す */
function findPlay(isWanted: (request: DecisionRequest) => boolean) {
  for (let seed = 1; seed < 200; seed++) {
    const start = startMatchAttempt({ environmentId: "official:light-pack", seedInput: String(seed), catalog, fullRulePackage, matchMode: "humanVsHuman" });
    if (start.type !== "READY") throw new Error("始められない");
    const refs: number[] = [];
    let step = start.initialStep, random = seed;
    while (step.type === "WAITING_FOR_DECISION" && step.request.patterns.length > 0 && refs.length < 60) {
      const { request } = step;
      if (isWanted(request)) return { seed, refs };
      random = (random * 1103515245 + 12345) % 2147483648;
      refs.push(Math.floor((random / 2147483648) * request.patterns.length));
      step = start.session.submitDecision({ decisionId: request.decisionId, stateVersion: request.stateVersion, selectedPatternRef: refs.at(-1)! });
    }
  }
  throw new Error("見つからない");
}
/** その判断が来る所まで、画面で進める */
async function playUntil(isWanted: (request: DecisionRequest) => boolean) {
  const { seed, refs } = findPlay(isWanted);
  const s = await play("light-pack", seed);
  await s.run(() => s.menu().onSelectGraveTopSelectionMode("manual")); // refs は、墓地の一番上も手で選ぶときの手順
  for (const ref of refs) await s.choose(ref);
  expect(isWanted(s.request())).toBe(true);
  return s;
}

const canPass = (request: DecisionRequest) => request.patterns.some((p) => p.kind === "PASS");
/** パスできる所まで進める（先攻の人がアタックした後） */
async function playToPass(mode?: "humanVsAi") {
  const s = await play("light-pack", 1, mode);
  await s.choose(0);
  expect(canPass(s.request())).toBe(true);
  return s;
}

/** 番が来るたびに decide を動かす、相手の AI */
const usePolicy = (decide: () => any) =>
  vi.spyOn(PlaytestPolicyFactory, "createPoliciesForMatch").mockReturnValue({ p2: { descriptor: { kind: "test", name: "test" }, choose: fail, decide: async () => decide() } } as any);

/** 例外の文は、画面には出さず、診断データの記録にだけ残す */
async function expectOnlyInDebug(s: Awaited<ReturnType<typeof open>>, category: string) {
  expect(s.text()).not.toContain("p2-c-HK");
  const saved = await s.save(SAVE);
  expect(JSON.stringify(saved.notices)).not.toContain("p2-c-HK");
  expect(saved.traces.filter((t: any) => t.category === category)).toEqual([expect.objectContaining({ message: expect.stringContaining(ENGINE_ERROR) })]);
}

describe("「安全に停止しました」は、対戦が本当に止まったときだけ出す", () => {
  it("1つ戻せなかっただけなら出さず、対戦を続けられる。次の手を出すと、戻せなかった知らせは消え、その手の後の AI の手番の例外は出る", async () => {
    let answer = (_: any) => {};
    usePolicy(() => new Promise((resolve) => (answer = resolve)));
    const s = await playToPass("humanVsAi");
    vi.spyOn(SimulatorDeckProfileResolver, "resolveDeckProfile").mockImplementationOnce(fail);
    await s.undo();
    expect(s.text()).toContain("Undo 失敗");
    expect(s.text()).not.toContain(STOPPED);

    await s.pressIn(DecisionPanel, /PASS \[P\]/);
    expect(s.text()).toContain("AI 操作中");
    expect(s.text()).not.toContain("Undo 失敗");
    expect(s.text()).not.toContain(STOPPED);
    await s.run(() => answer({})); // 答えにならない答えを返すと、AI の手番の例外になる
    expect(s.text()).toContain("AI Policy 実行時エラー");
    expect(s.text()).toContain(STOPPED);
  });

  /** 札が足りなくて始められないシナリオを、対戦中に始めようとする */
  const startBroken = (s: Awaited<ReturnType<typeof open>>) =>
    s.run(() => s.modal().props.onStartScenario({ environmentId: "official:light-pack", seed: 1, players: {} }));
  const BROKEN = "Scenario コンパイルエラー";

  it("対戦中に、別のシナリオを始められなかっただけなら出さない。その知らせは、次の手を出すか、1つ戻すと消える", async () => {
    const s = await play("light-pack", 1);
    await startBroken(s);
    expect(s.text()).toContain(BROKEN);
    expect(s.text()).not.toContain(STOPPED);
    const { stateVersion } = s.request();
    await s.choose(0);
    expect(s.request().stateVersion).toBeGreaterThan(stateVersion);
    expect(s.text()).not.toContain(BROKEN);
    await startBroken(s);
    expect(s.text()).toContain(BROKEN);
    await s.undo();
    expect(s.request().stateVersion).toBe(stateVersion);
    expect(s.text()).not.toContain(BROKEN);
  });

  it("1つ戻せなかった知らせは、墓地の一番上の自動選択で進んだときも消える", async () => {
    const s = await playUntil((request) => request.source.type === "ZONE_TOP_SELECTION");
    failBefore();
    await s.undo();
    expect(s.text()).toContain("Undo 失敗");
    const { decisionId } = s.request();
    await s.run(() => s.menu().onSelectGraveTopSelectionMode("auto"));
    expect(s.request().decisionId).not.toBe(decisionId);
    expect(s.text()).not.toContain("Undo 失敗");
  });

  const card = (code: string) => ({ suit: code[0], rank: code.slice(1) });
  /** 相手のライフが残り1枚で、手札も防壁もない。アタックすれば勝つ */
  const lastAttack = {
    version: 1, environmentId: "official:light-entry16", seed: 1, turnPlayer: "p1", chancePlayer: "p1", turnCount: 1,
    players: {
      p1: { field: [{ componentId: "character.soldier", cards: [card("C6")], state: "charge", face: "up" }], life: { count: 15 } },
      p2: { life: { cards: [card("SA")] }, grave: "S2 S3 SK H4 H7 HJ HQ D5 D8 D10 DQ CA C6 C9 CK".split(" ").map(card) },
    },
  };
  it.each([
    ["決着がついた", "アタック", "[FINISH]", undefined],
    ["チャレンジが終わった", "エンド", "[CHALLENGE_FAILED]", { version: 1, kind: "WIN_CURRENT_TURN" }],
  ])("%s後は、途中のエラーの知らせは残らず、別のシナリオを始められなくても出さない", async (_, actionName, ended, challengeDefinition) => {
    const s = await play("light-entry16", 1);
    await s.run(() => s.modal().props.onStartScenario(lastAttack, { mode: "humanVsHuman", humanSeat: "p1", policyId: "firstLegal", challengeDefinition }));
    const { patterns, catalog: { actions } } = s.request();
    const ref = patterns.findIndex((p) => actions[p.actionSelectionRef!]?.actionName === actionName);
    failBefore();
    await s.choose(ref);
    expect(s.text()).toContain("操作エラー");
    await s.choose(ref);
    for (let i = 0; i < 10 && s.root.findAllByType(DecisionPanel).length > 0; i++) await s.choose(Math.max(0, s.request().patterns.findIndex((p) => p.kind === "PASS")));
    expect(s.text()).toContain(ended);
    expect(s.text()).not.toContain("操作エラー");
    await startBroken(s);
    expect(s.text()).toContain(BROKEN);
    expect(s.text()).not.toContain(STOPPED);
  });

  it("対戦中に、別のシナリオの AI を用意できなかっただけなら出さない。例外の文も、画面とログに出さない", async () => {
    const s = await play("light-pack", 1, "humanVsAi");
    await s.run(() => s.menu().onOpenScenarioBuilder());
    failPolicy();
    await s.press("初期盤面で対戦開始", s.modal());
    expect(s.text()).toContain("AI Policy 初期化エラー");
    expect(s.text()).toContain("[AI_ERROR]");
    expect(s.text()).not.toContain("p2-c-HK");
    expect(s.text()).not.toContain(STOPPED);
  });

  const reconstructFails = () =>
    vi.spyOn(reconstruction, "reconstructMatch").mockReturnValueOnce({ status: "TECHNICAL_ERROR", error: ENGINE_ERROR, stack: "at test" } as any);
  it.each([
    ["同じ手を入れ直せない", failBefore, "Undo 失敗"],
    ["盤面を作り直せない", reconstructFails, "Undo 失敗"],
    ["相手の AI を戻せない", failPolicy, "AI Policy 状態復元エラー"],
  ])("%sので1つ戻せなかったときも出さない。例外の文は、画面には出さず、対戦を続けられる", async (_, breakUndo, title) => {
    const s = await playToPass("humanVsAi");
    await s.choose(0); // 戻すときに入れ直す手を作る
    breakUndo();
    await s.undo();
    expect(s.text()).toContain(title);
    expect(s.text()).not.toContain("p2-c-HK");
    expect(s.text()).toContain("[UNDO_ERROR]");
    expect(s.text()).not.toContain(STOPPED);
    await expectOnlyInDebug(s, "UNDO_ERROR");
    const { stateVersion } = s.request();
    await s.choose(0);
    expect(s.request().stateVersion).toBeGreaterThan(stateVersion);
  });

  it("AI の手番の例外では、始めた直後でも、人の手の後でも出す。例外の文は、画面には出さない", async () => {
    usePolicy(fail);
    const seen = new Set<string>();
    for (let seed = 1; seed < 20 && seen.size < 2; seed++) {
      const s = await play("light-pack", seed, "humanVsAi");
      const isAiFirst = s.root.findAllByType(DecisionPanel).length === 0;
      for (let i = 0; i < 10 && s.root.findAllByType(DecisionPanel).length > 0; i++) await s.choose(Math.max(0, s.request().patterns.findIndex((p) => p.kind === "PASS")));
      seen.add(isAiFirst ? "始めた直後" : "人の手の後");
      expect(s.text()).toContain("AI Policy 実行時エラー");
      expect(s.text()).toContain(STOPPED);
      expect(s.text()).toContain("[AI_ERROR]");
      await expectOnlyInDebug(s, "AI_ERROR");
      close();
    }
    expect(seen.size).toBe(2);
    close = () => {};
  });

  it.each([
    ["手が受け付けられる前", failBefore, true],
    ["盤面が動いた後", failMidway, false],
    ["札を選ぶの", () => vi.spyOn(graveTop, "selectAutoGraveTopCandidate").mockImplementationOnce(fail), true],
  ])("墓地の一番上の自動選択が%sに失敗したら、自動選択の知らせが出る。手で選べるときは、止まったと書かない", async (_, breakEngine, canContinue) => {
    const s = await playUntil((request) => request.source.type === "ZONE_TOP_SELECTION");
    breakEngine();
    await s.run(() => s.menu().onSelectGraveTopSelectionMode("auto"));
    expect(s.text()).toMatch(/墓地TOP自動(送信|選択)エラー/);
    expect(s.text()).not.toContain("操作エラー");
    expect([/手動で(操作|選択)を行ってください/.test(s.text()), s.text().includes(STOPPED)]).toEqual([canContinue, !canContinue]);
    expect(s.text()).toContain("[AUTO_GRAVE_TOP_ERROR]");
    await expectOnlyInDebug(s, "AUTO_GRAVE_TOP_ERROR");
    if (!canContinue) return;
    const { decisionId } = s.request();
    await s.choose(0);
    expect(s.request().decisionId).not.toBe(decisionId);
  });
});

it.each([["パソコン", true], ["スマートフォン", false]])("止まったときの文は、%sの幅で本当に見えるボタンの名前を書く", async (_, isWide) => {
  /** その幅で見える文字。幅で出し分けるクラスは、hidden sm:〜（広いときだけ）と sm:hidden（狭いときだけ） */
  const shownText = (node: Pressable): string => {
    const names = String(node.props.className ?? "").split(" ");
    if (names.includes(isWide ? "sm:hidden" : "hidden")) return "";
    return node.children.map((child) => (typeof child === "string" ? child : shownText(child))).join("");
  };
  const s = await playToPass();
  failMidway();
  await s.pressIn(DecisionPanel, /PASS \[P\]/);
  await s.press("header-settings-menu-button");
  const [stopped] = s.root.findAll((n) => n.type === "p" && textOf(n).includes(STOPPED));
  const named = [...shownText(stopped).matchAll(/「(.+?)」/g)].map(([, name]) => name);
  const buttons = s.root.findAll((n) => n.type === "button").map(shownText);
  expect(named.length).toBeGreaterThan(0);
  expect(named.filter((name) => !buttons.includes(name))).toEqual([]);
});

describe("対戦を始める前のエラーは、対戦設定の画面に出す", () => {
  const setup = (s: Awaited<ReturnType<typeof open>>) => s.root.findByType(MatchSetupScreen);

  it("AI の準備に失敗したら、始められないと出る。もう一度始めると、知らせは消える", async () => {
    const s = await open();
    failPolicy();
    await s.press("start-match-button");
    expect(textOf(setup(s))).toContain("AI Policy 初期化エラー");
    await s.press("start-match-button");
    expect(s.root.findAllByType(MatchSetupScreen).length).toBe(0);
    expect(s.text()).not.toContain("AI Policy 初期化エラー");
  });

  it.each([
    ["盤面の準備", failMidway, "Scenario 初期ステップ実行エラー", "この初期盤面では、対戦を始められませんでした"],
    ["AI の準備", failPolicy, "AI Policy 初期化エラー", "この AI では、対戦を始められませんでした"],
  ])("初期盤面設定から始めるとき、%sに失敗したら、何を替えればよいかが出る", async (_, breakEngine, title, message) => {
    const s = await open();
    await s.run(() => (setup(s).props as any).onOpenScenarioBuilder());
    breakEngine();
    await s.press("初期盤面で対戦開始", s.modal());
    expect(textOf(setup(s))).toContain(title);
    expect(textOf(setup(s))).toContain(message);
    expect(s.text()).not.toContain("p2-c-HK");
  });
});

describe("人の操作でエンジンに例外が出たら、画面で知らせる", () => {
  type Screen = Awaited<ReturnType<typeof open>>;
  const ways: [string, (s: Screen) => Promise<void>][] = [
    ["操作パネル", (s) => s.pressIn(DecisionPanel, /PASS \[P\]/)],
    ["スマートフォンの下のボタン", (s) => s.pressIn(MobileDecisionDock, /^PASS$/)],
    ["P キー", (s) => s.pressP()],
  ];

  it.each(ways)("%s：対戦が止まったと出て、診断データを保存できる。例外の文は、画面には出さず、診断データに入れる", async (_, pass) => {
    const s = await playToPass();
    failMidway();
    await pass(s);
    expect(s.text()).toContain("操作エラー");
    expect(s.text()).toContain(STOPPED);
    expect(s.text()).not.toContain("対戦は続けられます");
    await expectOnlyInDebug(s, "DECISION_ERROR");
  });

  it("手が受け付けられた後、盤面が動く前の例外でも、止まったと出る", async () => {
    const s = await playToPass();
    vi.spyOn(CoreFlowCoordinator, "applyDecision").mockImplementationOnce(fail);
    await s.pressP();
    expect(s.text()).toContain("操作エラー");
    expect(s.text()).toContain(STOPPED);
    expect(s.text()).not.toContain("対戦は続けられます");
  });

  it.each(ways)("%s：手が受け付けられなかっただけなら、止まったと書かず、同じ画面から選び直せる。選び直すと、知らせは消える", async (_, pass) => {
    const s = await playToPass();
    const { stateVersion } = s.request();
    failBefore();
    await pass(s);
    expect(s.text()).toContain("操作エラー");
    expect(s.text()).toContain("対戦は続けられます");
    expect(s.text()).not.toContain(STOPPED);
    expect(s.text()).not.toContain("p2-c-HK");
    expect(s.request().stateVersion).toBe(stateVersion);
    await pass(s);
    expect(s.request().stateVersion).toBe(stateVersion + 1);
    expect(s.text()).not.toContain("操作エラー");
  });

  it("止まっても、1つ戻すと、知らせが消えて続けられる", async () => {
    const s = await playToPass();
    failMidway();
    await s.pressIn(DecisionPanel, /PASS \[P\]/);
    expect(s.text()).toContain(STOPPED);
    await s.undo();
    expect(s.text()).not.toContain("操作エラー");
    expect(s.text()).not.toContain(STOPPED);
    const { stateVersion } = s.request();
    await s.choose(0);
    expect(s.request().stateVersion).toBe(stateVersion + 1);
  });

  it.each([["盤面が動いた後", failMidway, true], ["手が受け付けられる前", failBefore, false]])("始める前の選択（エクストラの切札）が%sに失敗したとき", async (_, breakEngine, isStopped) => {
    const s = await open("");
    const setup = () => s.root.findByType(MatchSetupScreen).props as any;
    await s.run(() => setup().onSelectEnvironment("official:mast-extra"));
    await s.run(() => setup().onSelectMatchMode("humanVsAi"));
    await s.run(() => setup().onSelectPolicyId("playtestConservative"));
    await s.run(() => setup().onSeedModeChange("manual"));
    await s.run(() => setup().onSeedInputChange("1"));
    for (const [kind, ...cards] of [["trump", "♠A", "♠5"], ["scenario", "♦K", "♦7", "♥8"], ["rare", "Joker"]]) {
      for (const card of cards) await s.run(() => s.button((n) => n.props["data-testid"] === `${kind}-candidate-card` && n.props["aria-label"] === card).props.onClick());
      await s.press(`confirm-${kind}-button`);
    }
    await s.press("start-match-button");
    const openTrump = async () => {
      await s.run(() => s.button((n) => n.props["data-testid"] === "setup-selection-option").props.onClick());
      await s.press("setup-selection-submit");
    };
    breakEngine();
    await openTrump();
    expect(s.text()).toContain("操作エラー");
    expect(s.text().includes(STOPPED)).toBe(isStopped);
    if (isStopped) return;
    await openTrump();
    expect(s.root.findAllByType(SetupSelectionPanel).length).toBe(0);
  });
});

it("対象のボタンにマウスを乗せると、ステージのそのリクエストが強調され、離すまで消えない", async () => {
  /** キーカードとコストが1通りで、対象のリクエストが2つ以上あるアクションと、その対象。押すと、対象を選ぶボタンだけが残る */
  const findCancel = ({ patterns, catalog }: DecisionRequest) =>
    catalog.actions.flatMap(({ actionName }, ref) => {
      const mine = patterns.filter((p) => p.actionSelectionRef === ref);
      const requestIds = [...new Set(mine.map((p) => p.targetSelectionRef))].map((target) => catalog.targetSelections[target!]?.targetRequestId);
      const isOneWay = new Set(mine.map((p) => `${p.keyCardSelectionRef}/${p.costPaymentRef}`)).size === 1;
      return isOneWay && requestIds.length >= 2 && requestIds.every(Boolean) ? [{ actionName, requestIds }] : [];
    })[0];
  const s = await playUntil((request) => findCancel(request) !== undefined);
  const { actionName, requestIds } = findCancel(s.request());
  const stage = () => s.root.findByType(TableStage);
  /** ステージで強調されているリクエスト */
  const lit = () => requestIds.filter((id) => /\bbp-selected\b/.test(stage().findByProps({ "data-testid": `table-request-${id}` }).props.className));
  await s.run(() => s.button((n) => textOf(n).includes(actionName), s.panel()).props.onClick());
  const targets = () => s.panel().findAll((n) => n.type === "button" && n.props.onMouseEnter !== undefined);
  expect(targets().length).toBe(requestIds.length);
  for (const [i, id] of requestIds.entries()) {
    expect(lit()).toEqual([]);
    await s.run(() => targets()[i].props.onMouseEnter());
    expect(lit()).toEqual([id]);
    await s.run(() => targets()[i].props.onMouseLeave());
  }
  expect(lit()).toEqual([]);
});

it("「違和感を記録」が閉じている間は、対戦全体の写しを作らない。開くと、共有用のファイルを保存できる", async () => {
  const s = await playToPass("humanVsAi");
  const copied = vi.spyOn(GameSession.prototype, "getMatchLog");
  await s.pressIn(DecisionPanel, /PASS \[P\]/);
  await s.run(() => s.menu().onToggleDebug(false)); // 描き直すだけ
  expect(copied).not.toHaveBeenCalled();
  await s.run(() => s.menu().onOpenFeedback());
  expect(copied).toHaveBeenCalled();
  expect(await s.save("フィードバック共有用 JSON 保存")).toMatchObject({ kind: "blackpoker-playtest-feedback-share", match: { environmentId: "official:light-pack" } });
});

it.each(["pro-strategy", "mast-strategy", "mast-extra"])("%s を選ぶと、実際に使うデッキの注意書きが出る", async (id) => {
  const frame = catalog.frames.get(catalog.regulations.get(id)!.frameId)!;
  const { notice, cards } = SimulatorDeckProfileResolver.resolveDeckProfile(frame, id);
  expect([cards.length, cards.filter((c) => c.suit === "J").length]).toEqual([54, 2]);
  const s = await open("");
  await s.run(() => (s.root.findByType(MatchSetupScreen).props as any).onSelectEnvironment(`official:${id}`));
  expect(textOf(s.root.findByType(MatchSetupScreen))).toContain(notice);
});
