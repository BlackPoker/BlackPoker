import { describe, it, expect } from "vitest";
import { parse } from "yaml";
import { readRuleFiles, validateRuleFiles } from "../../cli/bpLanguage/files";
import { GameSession, GameSessionStep } from "../../engine/session/GameSession";
import { StateHasher } from "../../engine/simulation/StateHasher";
import { GameSessionSnapshotCodec } from "../../engine/session/GameSessionSnapshotCodec";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { startMatchAttempt, OFFICIAL_ENV_PREFIX } from "../../engine/playtest/PlaytestEnvironmentController";
import { findUndoTruncationIndex, reconstructMatch } from "../../engine/replay/ReplayReconstructionService";
import { runDeterministicReplay } from "../../engine/replay/DeterministicReplayRunner";
import type { ReplayDecisionEntryV1 } from "../../engine/replay/ReplayTypes";
import type { RulePackage } from "../../domain/rules/RulePackage";
import { getRequestKeyCards } from "../../engine/rules/keyCardUtils";

/**
 * 即時の誘発の解決（#719 の To-Be 4）。
 *
 * 公式ルール第9.2版 コアフロー[5-D-4]：スピードが「即時」のときは、取り出されたリクエストの効果を実行し、
 * 解決する（詳しくは「リクエストの解決」＝ほかのアクションと同じ[7]）。
 * 選択のある即時の誘発は公式にはまだないので、試験用の YAML で確かめる。
 */
const TEST_YAML = `
actions:
  - id: action.testPick
    name: 試験 選んで捨てる
    type: triggered
    request:
      trigger: triggered
      speed: immediate
      timing: quick
    triggerCondition:
      event: actionResolved
      condition:
        turnRelation:
          relation: turnPlayer
        actionId: action.end
    effect:
      - selectCards:
          id: picked
          zone: hand
          count: 1
          chooser: self
      - discardCards:
          player: self
          cards: selection.picked
      - drawFromLife:
          amount: 1

  - id: action.testPickSecond
    name: 試験 2つ目
    type: triggered
    request:
      trigger: triggered
      speed: immediate
      timing: quick
    triggerCondition:
      event: actionResolved
      condition:
        turnRelation:
          relation: turnPlayer
        actionId: action.end
    effect:
      - selectCards:
          id: picked
          zone: hand
          count: 1
          chooser: self
      - discardCards:
          player: self
          cards: selection.picked

  - id: action.testFollow
    name: 試験 後から起きる誘発
    type: triggered
    request:
      trigger: triggered
      speed: immediate
      timing: quick
    triggerCondition:
      event: actionResolved
      condition:
        turnRelation:
          relation: turnPlayer
        actionId: action.testPick
    effect:
      - selectCards:
          id: picked
          zone: hand
          count: 1
          chooser: self
      - discardCards:
          player: self
          cards: selection.picked

  - id: action.testOpponentPick
    name: 試験 相手が選ぶ
    type: triggered
    request:
      trigger: triggered
      speed: immediate
      timing: quick
    triggerCondition:
      event: actionResolved
      condition:
        turnRelation:
          relation: turnPlayer
        actionId: action.end
    effect:
      - selectCards:
          id: picked
          zone: hand
          count: 1
          candidatePlayer: opponent
          chooser: opponent
      - discardCards:
          player: opponent
          cards: selection.picked

  - id: action.testThenDamage
    name: 試験 then の中のダメージ
    type: triggered
    request:
      trigger: triggered
      speed: immediate
      timing: quick
    triggerCondition:
      event: actionResolved
      condition:
        turnRelation:
          relation: turnPlayer
        actionId: action.end
    effect:
      - if:
          condition: "1 <= 2"
          then:
            - dealDamage:
                target: opponent
                amount: 2
            - drawFromLife:
                amount: 1

  - id: action.testSandwich
    name: 試験 選択とダメージが続く
    type: triggered
    request:
      trigger: triggered
      speed: immediate
      timing: quick
    triggerCondition:
      event: actionResolved
      condition:
        turnRelation:
          relation: turnPlayer
        actionId: action.end
    effect:
      - selectCards:
          id: first
          zone: hand
          count: 1
          chooser: self
      - discardCards:
          player: self
          cards: selection.first
      - dealDamage:
          target: opponent
          amount: 2
      - selectCards:
          id: second
          zone: hand
          count: 1
          chooser: self
      - discardCards:
          player: self
          cards: selection.second

  - id: action.testDirect
    name: 試験 直接の即時
    type: magic
    request:
      trigger: direct
      speed: immediate
      timing: quick
    effect:
      - drawFromLife:
          amount: 1

  - id: action.testPickAfterDirect
    name: 試験 直接の即時の後に選ぶ
    type: triggered
    request:
      trigger: triggered
      speed: immediate
      timing: quick
    triggerCondition:
      event: actionResolved
      condition:
        turnRelation:
          relation: nonTurnPlayer
        actionId: action.testDirect
    effect:
      - selectCards:
          id: picked
          zone: hand
          count: 1
          chooser: self
      - discardCards:
          player: self
          cards: selection.picked

  - id: action.testKey
    name: 試験 キーカードのある通常
    type: magic
    request:
      trigger: direct
      speed: normal
      timing: main
    key:
      id: key
      condition:
        card:
          zone: hand
          rank: "2..10"
    effect:
      - drawFromLife:
          amount: 1

  - id: action.testOnKey
    name: 試験 キーカードを出したら
    type: triggered
    request:
      trigger: triggered
      speed: immediate
      timing: quick
    triggerCondition:
      event: cardMoved
      condition:
        turnRelation:
          relation: turnPlayer
        fromZone: hand
        toZone: request
    effect:
      - drawFromLife:
          amount: 1

  - id: action.testOnKeyDamage
    name: 試験 キーカードを出したらダメージ
    type: triggered
    request:
      trigger: triggered
      speed: immediate
      timing: quick
    triggerCondition:
      event: cardMoved
      condition:
        turnRelation:
          relation: turnPlayer
        fromZone: hand
        toZone: request
    effect:
      - dealDamage:
          target: opponent
          amount: 2

  - id: action.testOnKeyPickDamage
    name: 試験 キーカードを出したら選んでからダメージ
    type: triggered
    request:
      trigger: triggered
      speed: immediate
      timing: quick
    triggerCondition:
      event: cardMoved
      condition:
        turnRelation:
          relation: turnPlayer
        fromZone: hand
        toZone: request
    effect:
      - selectCards:
          id: picked
          zone: hand
          count: 1
          chooser: self
      - discardCards:
          player: self
          cards: selection.picked
      - dealDamage:
          target: opponent
          amount: 2

  - id: action.testOnKeyTake
    name: 試験 キーカードを出したら、自分のキーカードを手札に加える
    type: triggered
    request:
      trigger: triggered
      speed: immediate
      timing: quick
    triggerCondition:
      event: cardMoved
      condition:
        turnRelation:
          relation: turnPlayer
        fromZone: hand
        toZone: request
    effect:
      - moveRequestKeyCardsToHand: {}

  - id: action.testOnKeyDamageNormal
    name: 試験 キーカードを出したらダメージ（通常）
    type: triggered
    request:
      trigger: triggered
      speed: normal
      timing: quick
    triggerCondition:
      event: cardMoved
      condition:
        turnRelation:
          relation: turnPlayer
        fromZone: hand
        toZone: request
    effect:
      - dealDamage:
          target: opponent
          amount: 2
`;

const basePackage = loadRulePackageForBrowser();
const testActions: any[] = parse(TEST_YAML).actions;

function packageWith(...ids: string[]): RulePackage {
  const added = ids.map((id) => {
    const action = testActions.find((a) => a.id === id);
    if (!action) throw new Error(`試験用のアクションがない: ${id}`);
    return action;
  });
  return { ...basePackage, actions: [...basePackage.actions, ...added] };
}

const card = (id: string, suit: string, value: number) => ({ id, suit, rank: String(value), value });

function createState(): any {
  const player = (key: string) => ({
    name: key,
    life: [2, 3, 4, 5, 6, 7].map((v, i) => card(`${key}-l${i + 1}`, "C", v)),
    hand: [2, 3, 4].map((v, i) => card(`${key}-h${i + 1}`, "D", v)),
    field: [],
    fog: [],
    grave: [],
    trumps: [],
  });
  return {
    stateVersion: 1,
    turnCount: 1,
    turnPlayer: "p1",
    nonTurnPlayer: "p2",
    chancePlayer: "p1",
    focusPlayer: "p1",
    players: { p1: player("p1"), p2: player("p2") },
    stage: { requests: [], history: [] },
    requestBuffer: { requests: [], history: [] },
  };
}

function choose(session: { submitDecision: GameSession["submitDecision"] }, step: GameSessionStep, ref: number): GameSessionStep {
  if (step.type !== "WAITING_FOR_DECISION") throw new Error(`判断を待っていない: ${step.type}`);
  expect(ref).toBeGreaterThanOrEqual(0);
  return session.submitDecision({
    decisionId: step.request.decisionId,
    stateVersion: step.request.stateVersion,
    selectedPatternRef: ref,
  });
}

const refOf = (step: GameSessionStep, actionId: string | "PASS"): number => {
  if (step.type !== "WAITING_FOR_DECISION") throw new Error(`判断を待っていない: ${step.type}`);
  const { patterns, catalog } = step.request;
  return patterns.findIndex((p) =>
    actionId === "PASS"
      ? p.kind === "PASS"
      : p.actionSelectionRef !== undefined && catalog.actions[p.actionSelectionRef].actionId === actionId
  );
};

/** p1 がエンドを行い、両方がパスして、エンドが解決した所まで進める（ターンは p2 に移る） */
function endTurn(session: GameSession): GameSessionStep {
  let step = session.advance();
  step = choose(session, step, refOf(step, "action.end"));
  step = choose(session, step, refOf(step, "PASS"));
  return choose(session, step, refOf(step, "PASS"));
}

/** 効果の途中のカードの選択を待っていることを確かめる */
function expectCardChoice(session: GameSession, step: GameSessionStep, actionId: string, player: string) {
  expect(step.type).toBe("WAITING_FOR_DECISION");
  if (step.type !== "WAITING_FOR_DECISION") throw new Error("unreachable");
  expect(step.request.source.type).toBe("EFFECT_RESOLUTION");
  expect(step.request.playerId).toBe(player);
  expect(session.resolvingRequest?.actionId).toBe(actionId);
  expect(session.resolvingRequest?.status).toBe("resolving");
}

const ids = (cards: any[]) => cards.map((c) => c.id);
const resolvedCount = (state: any, actionId: string) => ({
  stage: state.stage.history.filter((r: any) => r.actionId === actionId && r.status === "resolved").length,
  buffer: state.requestBuffer.history.filter((h: any) => h.actionId === actionId && h.status === "resolvedImmediately").length,
});

describe("即時の誘発の解決（#719）", () => {
  it("試験用の YAML は、BP言語の書き方に合っている", () => {
    expect(validateRuleFiles([...readRuleFiles(), { name: "test.yaml", text: TEST_YAML }])).toEqual([]);
  });

  it("選択が1つだけ：途中で止まり、続きから進む", () => {
    const state = createState();
    const session = new GameSession(state, packageWith("action.testPick"), { matchId: "imm-1" });

    let step = endTurn(session);
    expectCardChoice(session, step, "action.testPick", "p2");
    // 選択を待っている間：まだ解決していない。誘発チェックの内部なので、チャンスはルールシステムのまま
    expect(resolvedCount(state, "action.testPick")).toEqual({ stage: 0, buffer: 0 });
    expect(state.chancePlayer).toBe("system");
    expect(state.stage.requests).toEqual([]);

    step = choose(session, step, 1);
    // 選んだ1枚だけが墓地へ、その後にライフから1枚引く
    expect(ids(state.players.p2.grave)).toEqual(["p2-h2"]);
    expect(ids(state.players.p2.hand)).toEqual(["p2-h1", "p2-h3", "p2-l1"]);
    expect(resolvedCount(state, "action.testPick")).toEqual({ stage: 1, buffer: 1 });

    // 通常の誘発（ドロー）はその後にステージへ。チャンスはターンプレイヤーへ
    expect(state.stage.requests.map((r: any) => r.actionId)).toEqual(["action.draw"]);
    expect(state.chancePlayer).toBe("p2");
    expect(step.type === "WAITING_FOR_DECISION" && step.request.source.type).toBe("ACTION_REQUEST");
    expect(session.resolvingRequest).toBeUndefined();

    // ログは1回ずつ、この順に出る
    const types = session
      .getMatchLog()
      .events.filter((e: any) => e.actionRef === "action.testPick")
      .map((e) => e.type);
    expect(types).toEqual([
      "trigger.detected",
      "requestBuffer.enqueued",
      "requestBuffer.dequeued",
      "request.created",
      "request.resolve.started",
      "request.resolved",
    ]);
  });

  it("2つ続けて：1つ目の選択の途中は2つ目がバッファで待ち、1つ目が終わってから2つ目の選択になる", () => {
    const state = createState();
    const session = new GameSession(state, packageWith("action.testPick", "action.testPickSecond"), { matchId: "imm-2" });

    let step = choose(session, endTurn(session), 0); // どちらを先にするかは、p2 が選ぶ（[5-D-2]）
    expectCardChoice(session, step, "action.testPick", "p2");
    // 2つ目と、通常のドローは、まだ取り出されていない
    expect(state.requestBuffer.requests.map((r: any) => r.actionId).sort()).toEqual([
      "action.draw",
      "action.testPickSecond",
    ]);

    step = choose(session, step, 0);
    expectCardChoice(session, step, "action.testPickSecond", "p2");
    // 1つ目は、引く所まで終わっている（2つ目の候補には、引いたカードも入る）
    expect(resolvedCount(state, "action.testPick")).toEqual({ stage: 1, buffer: 1 });
    expect(ids(state.players.p2.hand)).toEqual(["p2-h2", "p2-h3", "p2-l1"]);
    expect(step.type === "WAITING_FOR_DECISION" && step.request.patterns.length).toBe(3);

    step = choose(session, step, 2);
    expect(ids(state.players.p2.grave)).toEqual(["p2-h1", "p2-l1"]);
    expect(resolvedCount(state, "action.testPickSecond")).toEqual({ stage: 1, buffer: 1 });
    expect(state.requestBuffer.requests).toEqual([]);
    expect(state.stage.requests.map((r: any) => r.actionId)).toEqual(["action.draw"]);
  });

  it("選択の後に別の誘発が起きる：同じ誘発チェックの中で、続けて解決する（[5-D-11]）", () => {
    const state = createState();
    const session = new GameSession(state, packageWith("action.testPick", "action.testFollow"), { matchId: "imm-3" });

    let step = endTurn(session);
    expectCardChoice(session, step, "action.testPick", "p2");
    expect(state.requestBuffer.requests.some((r: any) => r.actionId === "action.testFollow")).toBe(false);

    step = choose(session, step, 0);
    // 即時は通常（ドロー）より先に取り出される
    expectCardChoice(session, step, "action.testFollow", "p2");
    expect(state.stage.requests).toEqual([]);

    step = choose(session, step, 0);
    expect(ids(state.players.p2.grave)).toEqual(["p2-h1", "p2-h2"]);
    expect(resolvedCount(state, "action.testFollow")).toEqual({ stage: 1, buffer: 1 });
    expect(state.stage.requests.map((r: any) => r.actionId)).toEqual(["action.draw"]);
  });

  it("選ぶ人が相手側：対戦相手に選択が出て、相手の手札から捨てる", () => {
    const state = createState();
    const session = new GameSession(state, packageWith("action.testOpponentPick"), { matchId: "imm-4" });

    let step = endTurn(session);
    // エンドの後のターンプレイヤーは p2。その相手は p1
    expectCardChoice(session, step, "action.testOpponentPick", "p1");
    expect(session.resolvingRequest?.controller).toBe("p2");

    step = choose(session, step, 2);
    expect(ids(state.players.p1.hand)).toEqual(["p1-h1", "p1-h2"]);
    expect(ids(state.players.p1.grave)).toEqual(["p1-h3"]);
    expect(state.players.p2.hand.length).toBe(3);
    // 選んだ人が相手でも、その後のチャンスはターンプレイヤー
    expect(state.chancePlayer).toBe("p2");
    expect(step.type === "WAITING_FOR_DECISION" && step.request.playerId).toBe("p2");
  });

  it("then の中で2枚以上が墓地に行っても、その後の命令が消えない", () => {
    const state = createState();
    const session = new GameSession(state, packageWith("action.testThenDamage"), { matchId: "imm-5" });

    let step = endTurn(session);
    expect(step.type === "WAITING_FOR_DECISION" && step.request.source.type).toBe("ZONE_TOP_SELECTION");
    expect(state.players.p1.life.length).toBe(4);
    expect(state.players.p2.hand.length).toBe(3);

    step = choose(session, step, 0);
    // 2点のダメージの後の「1枚引く」が行われる
    expect(ids(state.players.p2.hand)).toEqual(["p2-h1", "p2-h2", "p2-h3", "p2-l1"]);
    expect(resolvedCount(state, "action.testThenDamage")).toEqual({ stage: 1, buffer: 1 });
  });

  it("選択 → 墓地の一番上の選択 → 選択 と続いても、順に進む", () => {
    const state = createState();
    const session = new GameSession(state, packageWith("action.testSandwich"), { matchId: "imm-6" });

    let step = endTurn(session);
    expectCardChoice(session, step, "action.testSandwich", "p2");
    step = choose(session, step, 0);
    expect(step.type === "WAITING_FOR_DECISION" && step.request.source.type).toBe("ZONE_TOP_SELECTION");
    expect(step.type === "WAITING_FOR_DECISION" && step.request.playerId).toBe("p1");
    step = choose(session, step, 1);
    expectCardChoice(session, step, "action.testSandwich", "p2");
    step = choose(session, step, 0);

    expect(ids(state.players.p2.grave)).toEqual(["p2-h1", "p2-h2"]);
    expect(state.players.p1.graveTopCardId).toBe("p1-l2");
    expect(resolvedCount(state, "action.testSandwich")).toEqual({ stage: 1, buffer: 1 });
  });

  it("選択の後のダメージで決着したら、残りの誘発を処理せずに終わる（[5-D-5]）", () => {
    const state = createState();
    state.players.p1.life = [card("p1-l1", "C", 2), card("p1-l2", "C", 3)];
    const session = new GameSession(state, packageWith("action.testSandwich", "action.testPickSecond"), { matchId: "imm-7" });

    let step = choose(session, endTurn(session), 0); // どちらを先にするかは、p2 が選ぶ（[5-D-2]）
    step = choose(session, step, 0);
    expect(step.type === "WAITING_FOR_DECISION" && step.request.source.type).toBe("ZONE_TOP_SELECTION");
    step = choose(session, step, 0);
    // 効果の途中では決着しない。解決し終えてから勝敗を見る
    expectCardChoice(session, step, "action.testSandwich", "p2");
    step = choose(session, step, 0);

    expect(step.type).toBe("FINISHED");
    expect(step.type === "FINISHED" && step.result.winner).toBe("p2");
    expect(state.requestBuffer.requests.some((r: any) => r.actionId === "action.testPickSecond")).toBe(true);
    expect(resolvedCount(state, "action.testPickSecond")).toEqual({ stage: 0, buffer: 0 });
  });

  it("直接の即時から誘発したとき：選択の後のフォーカスは、もとのリクエストを行った人（[10]）", () => {
    const state = createState();
    const session = new GameSession(state, packageWith("action.testDirect", "action.testPickAfterDirect"), { matchId: "imm-8" });

    let step = session.advance();
    // p1 がエンドをステージに乗せ、パスして、チャンスを p2 に渡す。p2 が直接の即時を行う
    step = choose(session, step, refOf(step, "action.end"));
    step = choose(session, step, refOf(step, "PASS"));
    expect(state.chancePlayer).toBe("p2");
    step = choose(session, step, refOf(step, "action.testDirect"));
    expectCardChoice(session, step, "action.testPickAfterDirect", "p2");
    // 誘発チェックの内部では、チャンスもフォーカスも変えない
    expect(state.chancePlayer).toBe("p2");
    expect(state.focusPlayer).toBe("p1");

    step = choose(session, step, 0);
    expect(state.chancePlayer).toBe("p2");
    expect(state.focusPlayer).toBe("p2");
    expect(state.stage.requests.map((r: any) => r.actionId)).toEqual(["action.end"]);
    expect(step.type === "WAITING_FOR_DECISION" && step.request.playerId).toBe("p2");
  });

  it("きっかけになったカードを、キーカードの後始末で墓地に送らない", () => {
    const state = createState();
    const session = new GameSession(state, packageWith("action.testKey", "action.testOnKey"), { matchId: "imm-10" });

    let step = session.advance();
    step = choose(session, step, refOf(step, "action.testKey"));
    // 誘発は解決した。きっかけのカードは、まだステージのリクエストが預かっている
    expect(resolvedCount(state, "action.testOnKey")).toEqual({ stage: 1, buffer: 1 });
    expect(ids(state.stage.requests[0].keyCards)).toEqual(["p1-h1"]);
    expect(state.players.p1.grave).toEqual([]);

    step = choose(session, step, refOf(step, "PASS"));
    step = choose(session, step, refOf(step, "PASS"));
    expect(ids(state.players.p1.grave)).toEqual(["p1-h1"]);
    expect(step.type).toBe("WAITING_FOR_DECISION");
  });

  describe("きっかけになったカードは、キーカードではない（要塞の「キーカードに♠を含むアクション」で無効にしない）", () => {
    /** p1 が♠のキーカードを出すと誘発する。相手の p2 は、表の要塞とキャラクターを持つ */
    function playSpadeKey(actionId: string, matchId: string) {
      const state = createState();
      state.players.p1.hand = [card("p1-h1", "S", 2), card("p1-h2", "D", 3), card("p1-h3", "D", 4)];
      state.players.p2.trumps = [{ id: "p2-fortress", componentId: "trump.fortress", name: "要塞", face: "up", zone: "trump" }];
      state.players.p2.field = [
        { unitId: "p2-u1", componentId: "character.soldier", state: "charge", face: "up", cards: [card("p2-u1-c", "H", 6)], labels: [] },
      ];
      const rules = packageWith("action.testKey", actionId);
      const session = new GameSession(state, rules, { matchId });
      const step = session.advance();
      return { state, session, rules, step: choose(session, step, refOf(step, "action.testKey")) };
    }

    it("すぐ解決する即時の誘発", () => {
      const { state, step } = playSpadeKey("action.testOnKeyDamage", "imm-11");
      expect(state.players.p2.life.length).toBe(4);
      expect(step.type === "WAITING_FOR_DECISION" && step.request.source.type).toBe("ZONE_TOP_SELECTION");
    });

    it("途中の選択の後（続きから進めたとき）。保存して戻した後も同じ", () => {
      const { state, session, rules, step } = playSpadeKey("action.testOnKeyPickDamage", "imm-12");
      expectCardChoice(session, step, "action.testOnKeyPickDamage", "p1");
      expect(state.players.p2.life.length).toBe(6);
      const json = GameSessionSnapshotCodec.serialize(GameSessionSnapshotCodec.capture(session));

      choose(session, step, 0);
      expect(state.players.p2.life.length).toBe(4);

      const restored = GameSessionSnapshotCodec.restore(GameSessionSnapshotCodec.deserialize(json), rules);
      choose(restored, { type: "WAITING_FOR_DECISION", request: restored.pendingDecision! }, 0);
      expect(restored.state.players.p2.life.length).toBe(4);
      expect(StateHasher.hash(restored.state)).toBe(StateHasher.hash(session.state));
    });

    it("リクエストのキーカードを読む命令も、きっかけのカードを動かさない", () => {
      const { state } = playSpadeKey("action.testOnKeyTake", "imm-14");
      expect(resolvedCount(state, "action.testOnKeyTake")).toEqual({ stage: 1, buffer: 1 });
      expect(ids(state.players.p1.hand)).toEqual(["p1-h2", "p1-h3"]);
      expect(ids(state.stage.requests[0].keyCards)).toEqual(["p1-h1"]);
    });

    it("決まりは1つ：誘発で key がないリクエストだけ、キーカードがない", () => {
      const keyCards = [card("c1", "S", 2)];
      const withKey: any = { id: "a", key: { id: "key" } };
      const withoutKey: any = { id: "b" };
      expect(getRequestKeyCards({ keyCards, triggered: true, action: withoutKey })).toEqual([]);
      expect(getRequestKeyCards({ keyCards, triggered: true, action: withKey })).toBe(keyCards);
      expect(getRequestKeyCards({ keyCards, action: withKey })).toBe(keyCards);
      expect(getRequestKeyCards({ keyCards, action: withoutKey })).toBe(keyCards);
      expect(getRequestKeyCards({})).toEqual([]);
    });

    it("ステージに乗る通常の誘発", () => {
      const { state, session, step: first } = playSpadeKey("action.testOnKeyDamageNormal", "imm-13");
      // リクエストで誘発したものは、もとのリクエストより先に積む：coreflow.puml の [4] → [5] → [9]（#734）
      expect(state.stage.requests.map((r: any) => r.actionId)).toEqual(["action.testOnKeyDamageNormal", "action.testKey"]);
      let step = first;
      while (state.stage.requests.length > 0) {
        step = choose(session, step, step.type === "WAITING_FOR_DECISION" && step.request.source.type === "ACTION_REQUEST" ? refOf(step, "PASS") : 0);
      }
      expect(state.players.p2.life.length).toBe(4);
    });
  });

  it("選択を待っている所で保存して戻しても、同じ所から進む", () => {
    const rules = packageWith("action.testPick");
    const state = createState();
    const session = new GameSession(state, rules, { matchId: "imm-9" });
    const step = endTurn(session);

    const json = GameSessionSnapshotCodec.serialize(GameSessionSnapshotCodec.capture(session));
    const restored = GameSessionSnapshotCodec.restore(GameSessionSnapshotCodec.deserialize(json), rules);
    expect(StateHasher.hash(restored.state)).toBe(StateHasher.hash(session.state));

    choose(session, step, 1);
    choose(restored, { type: "WAITING_FOR_DECISION", request: restored.pendingDecision! }, 1);
    expect(StateHasher.hash(restored.state)).toBe(StateHasher.hash(session.state));
  });

  describe("Undo と、もう一度の再生（ライト＋エントリー16）", () => {
    const added = ["action.testPick", "action.testThenDamage"];
    const fullRulePackage = packageWith(...added);
    const base = loadRegulationCatalogForBrowser();
    const light = base.formats.get("light")!;
    const catalog = {
      ...base,
      formats: new Map(base.formats).set("light", { ...light, actions: [...light.actions, ...added] }),
    };
    const environmentId = `${OFFICIAL_ENV_PREFIX}light-entry16`;
    const seed = 42;

    /** p1 のエンドから、即時の誘発の選択を2つ終えるまでを、全部人が選んだ対戦として進める */
    function play() {
      const outcome = startMatchAttempt({ environmentId, seedInput: String(seed), catalog, fullRulePackage });
      if (outcome.type !== "READY") throw new Error(outcome.setupNotice.message);
      const { session } = outcome;
      let step = outcome.initialStep;
      const transcript: ReplayDecisionEntryV1[] = [];
      const hashes: string[] = [StateHasher.hash(session.state)];
      const submit = (ref: number) => {
        if (step.type !== "WAITING_FOR_DECISION") throw new Error(step.type);
        transcript.push({
          seq: transcript.length + 1,
          actor: "human",
          playerId: step.request.playerId as "p1" | "p2",
          response: { decisionId: "old", stateVersion: step.request.stateVersion, selectedPatternRef: ref },
        });
        step = choose(session, step, ref);
        hashes.push(StateHasher.hash(session.state));
      };
      submit(refOf(step, "action.end"));
      submit(refOf(step, "PASS"));
      submit(refOf(step, "PASS"));
      const sources: string[] = [];
      while (step.type === "WAITING_FOR_DECISION" && step.request.source.type !== "ACTION_REQUEST") {
        sources.push(step.request.source.type);
        submit(step.request.source.type === "TRIGGER_ORDER" ? 0 : step.request.patterns.length - 1);
      }
      return { session, step, transcript, hashes, sources };
    }

    it("手札が7枚を超えて選ぶ所・誘発の順番の選択・即時の誘発の選択・墓地の一番上の選択が、この順に出る", () => {
      const { sources, session } = play();
      expect(sources.slice(-3)).toEqual(["TRIGGER_ORDER", "EFFECT_RESOLUTION", "ZONE_TOP_SELECTION"]);
      expect(resolvedCount(session.state, "action.testPick")).toEqual({ stage: 1, buffer: 1 });
      expect(resolvedCount(session.state, "action.testThenDamage")).toEqual({ stage: 1, buffer: 1 });
    });

    it("Undo：どの選択の前にも、同じ盤面で戻れる", () => {
      const { transcript, hashes } = play();
      let rest = transcript;
      while (rest.length > 0) {
        const cut = findUndoTruncationIndex(rest);
        expect(cut).toBe(rest.length - 1);
        rest = rest.slice(0, cut);
        const recon = reconstructMatch({ environmentId, seed, transcript: rest, catalog, fullRulePackage });
        expect(recon.status).toBe("SUCCESS");
        if (recon.status !== "SUCCESS") return;
        expect(StateHasher.hash(recon.session.state)).toBe(hashes[cut]);
        expect(recon.currentStep.type).toBe("WAITING_FOR_DECISION");
      }
    });

    it("再生：選択を待っている所と、終わった所の両方で、生の盤面まで同じになる", () => {
      const { session, step, transcript } = play();
      const verify = (decisions: ReplayDecisionEntryV1[], state: any, request: any) =>
        runDeterministicReplay(
          {
            environmentId,
            seed,
            sourceBuild: { sha: "local" },
            decisions,
            expected: {
              status: "WAITING_FOR_DECISION",
              rawState: JSON.parse(JSON.stringify(state)),
              currentDecisionRequest: request,
            },
          },
          { catalog, fullRulePackage }
        );
      if (step.type !== "WAITING_FOR_DECISION") throw new Error(step.type);
      expect(verify(transcript, session.state, step.request).status).toBe("VERIFIED");

      // 墓地の一番上を選ぶ前（即時の誘発の途中）
      const half = transcript.slice(0, -1);
      const recon = reconstructMatch({ environmentId, seed, transcript: half, catalog, fullRulePackage });
      if (recon.status !== "SUCCESS") throw new Error(recon.status);
      expect(verify(half, recon.session.state, recon.currentDecisionRequest).status).toBe("VERIFIED");
    });
  });
});
