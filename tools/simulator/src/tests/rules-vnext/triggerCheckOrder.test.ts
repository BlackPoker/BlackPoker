/**
 * 誘発チェックの順番を、公式のフローに合わせる（#734 の申し送り）。
 *
 * - 直接リクエストしたアクションのコストで誘発したものは、そのアクションの解決（ステージへの追加）より先に処理する：
 *   source/core/coreflow.puml の [4] → [5] → [7]／[9]
 * - 今のプレイヤーの分を全部終えてから、次のプレイヤーに移る：source/core/triggerflow.puml の [5-4]〜[5-7]
 * - 同じプレイヤーの、同じスピードとタイミングのものは、そのプレイヤーが順番を決める：source/core/core.rst の [5-D-2]（#745）
 */
import { describe, expect, it } from "vitest";
import { GameSession } from "../../engine/session/GameSession";
import { ActionDefinition } from "../../domain/rules/RulePackage";
import { PlaytestPolicyFactory } from "../../engine/playtest/PlaytestPolicyFactory";
import { act, clearField, extraGame, extraRules, isActionRequest, passAll, putUnit, refresh, setHand, settle, submit, waiting } from "./extraGame";

const action = (id: string, request: Record<string, string>, rest: Record<string, any> = {}) =>
  ({ id: `action.${id}`, name: id, type: "basic", request: { trigger: "direct", speed: "immediate", timing: "quick", ...request }, effect: [], ...rest }) as unknown as ActionDefinition;

/** after が解決すると誘発する。relation は、だれが誘発させるか */
const after = (id: string, by: string, relation: "turnPlayer" | "nonTurnPlayer", request: Record<string, string> = {}, rest = {}) =>
  action(id, { trigger: "triggered", ...request }, {
    triggerCondition: { event: "actionResolved", condition: { turnRelation: { relation }, actionId: `action.${by}` } }, ...rest,
  });

/** 今の番の人（me）と相手（foe）の場を空にして、試験用のアクションを足した対戦 */
function game(actions: ActionDefinition[], myTrumps: string[] = [], foeTrumps: string[] = []) {
  const { turnPlayer } = extraGame(1, { p1: [], p2: [] }).state;
  const other = turnPlayer === "p1" ? "p2" : "p1";
  const { state, matchId, matchSeed } = extraGame(1, { [turnPlayer]: myTrumps, [other]: foeTrumps } as any);
  const rules = { ...extraRules, actions: [...extraRules.actions, ...actions] };
  const session = new GameSession(state, rules, { matchId, matchSeed });
  for (const key of ["p1", "p2"]) clearField(state.players[key]);
  refresh(session);
  return { session, rules, me: state.players[turnPlayer], foe: state.players[other], turnPlayer, other };
}

const history = (session: GameSession) => session.state.stage.history.map((r: any) => r.actionId.replace("action.", ""));
const logOf = (session: GameSession) =>
  session.getMatchLog()!.events
    .filter((e: any) => e.type === "request.resolved" || e.type === "stage.pushed")
    .map((e: any) => `${e.type === "stage.pushed" ? "積む" : "解決"} ${e.actionRef.replace("action.", "")}`);
const graveCodes = (player: any) => player.grave.flatMap((u: any) => u.cards ?? [u]).map((c: any) => `${c.suit}${c.rank}`);

describe("[5-4]〜[5-7] 今のプレイヤーの分を、全部終えてから次へ移る", () => {
  it("相手の即時の途中で、ターンプレイヤーの即時が誘発しても、相手の残りが先", () => {
    const { session } = game([
      action("start", {}),
      after("foe1", "start", "nonTurnPlayer"),
      after("foe2", "start", "nonTurnPlayer"),
      after("mine", "foe1", "turnPlayer"),
    ]);
    act(session, { action: "action.start" });
    submit(session, 0); // foe1 と foe2 の順番は、相手が選ぶ（[5-D-2]）
    expect(history(session)).toEqual(["start", "foe1", "foe2", "mine"]);
  });

  it("[5-5][5-6] クイックの途中でメインが誘発したら、クイックを全部終えてから、同じ人のメインに戻る", () => {
    const { session } = game([
      action("start", {}),
      after("foe1", "start", "nonTurnPlayer"),
      after("foe2", "start", "nonTurnPlayer"),
      after("foeMain", "foe1", "nonTurnPlayer", { timing: "main" }),
      after("mine", "foe1", "turnPlayer"),
    ]);
    act(session, { action: "action.start" });
    submit(session, 0); // foe1 と foe2 の順番は、相手が選ぶ（[5-D-2]）
    expect(history(session)).toEqual(["start", "foe1", "foe2", "foeMain", "mine"]);
  });

  it("[5-3] 即時が全部なくなってから、通常をステージに積む", () => {
    const { session } = game([
      action("start", {}),
      after("mineNormal", "start", "turnPlayer", { speed: "normal" }),
      after("foe1", "start", "nonTurnPlayer"),
      after("mine", "foe1", "turnPlayer"),
      after("foeNormal", "mine", "nonTurnPlayer", { speed: "normal" }),
    ]);
    act(session, { action: "action.start" });
    expect(logOf(session)).toEqual(["解決 start", "解決 foe1", "解決 mine", "積む mineNormal", "積む foeNormal"]);
  });

  it.each([false, true])("選択で止まっても、今のプレイヤーの分から続ける（途中で保存して戻す: %s）", (saves) => {
    const pick = { effect: [{ selectTrump: { id: "trump", turnTo: "up" } }, { setTrumpFace: { target: "selection.trump", face: "up" } }] };
    const { session, rules, other } = game([
      action("start", {}),
      after("foe1", "start", "nonTurnPlayer", {}, pick),
      after("mine", "foe1", "turnPlayer"),
      after("foe2", "foe1", "nonTurnPlayer"),
    ], [], ["-SA", "-C9"]);
    act(session, { action: "action.start" });
    expect(waiting(session)).toMatchObject({ playerId: other, source: { type: "EFFECT_RESOLUTION" } });

    const next = saves ? GameSession.fromSnapshot(JSON.parse(JSON.stringify(session.createSnapshot())), rules) : session;
    submit(next, 0);
    expect(history(next)).toEqual(["start", "foe1", "foe2", "mine"]);
  });

  it("誘発チェックが終わったら、次の誘発チェックは、またターンプレイヤーから始まる", () => {
    const { session } = game([
      action("start", {}),
      after("mine", "start", "turnPlayer"),
      after("foe", "start", "nonTurnPlayer"),
    ]);
    act(session, { action: "action.start" });
    act(session, { action: "action.start" });
    expect(history(session)).toEqual(["start", "mine", "foe", "start", "mine", "foe"]);
  });
});

describe("[4] → [5] → [7]／[9] コストで誘発したものは、もとのアクションの解決（ステージへの追加）より先", () => {
  /** コストで、場の J の兵士を墓地に移す（世代交代が誘発する） */
  const sacrificeJack = (request: Record<string, string>) => {
    const table = game([action("sacrifice", request, { cost: "S" })]);
    putUnit(table.me, "HJ");
    refresh(table.session);
    return table;
  };

  it("即時：世代交代が解決してから、もとのアクションが解決する", () => {
    const { session, turnPlayer } = sacrificeJack({});
    act(session, { action: "action.sacrifice" });
    settle(session);
    expect(logOf(session)).toEqual(["解決 nextGeneration", "解決 sacrifice"]);
    expect(session.state.focusPlayer).toBe(turnPlayer);
  });

  it("通常：世代交代が解決してから、ステージに積む", () => {
    const { session, turnPlayer } = sacrificeJack({ speed: "normal" });
    act(session, { action: "action.sacrifice" });
    settle(session);
    expect(logOf(session)).toEqual(["解決 nextGeneration", "積む sacrifice"]);
    expect(session.state.focusPlayer).toBe(turnPlayer);
    expect(session.state.chancePlayer).toBe(turnPlayer);
    passAll(session);
    expect(history(session)).toEqual(["nextGeneration", "sacrifice"]);
  });

  it("[5-D-5] 世代交代でライフがなくなったら、もとのアクションは解決せずに決着する", () => {
    const { session, me, other } = sacrificeJack({});
    const [last] = me.life.splice(me.life.findIndex((c: any) => c.rank === "2"), 1);
    me.hand.push(...me.life);
    me.life = [last];
    act(session, { action: "action.sacrifice" });
    expect(session.advance()).toMatchObject({ type: "FINISHED", result: { winner: other } });
    expect(history(session)).toEqual(["nextGeneration"]);
  });

  it.each([false, true])("クイックオープン：DD で捨てた札の、墓地の一番上を選んでから、表にする切札を選ぶ（途中で保存して戻す: %s）", (saves) => {
    const { session, rules, me, turnPlayer } = game([], ["-SA", "-C9"]);
    const [first, second] = setHand(me, ["H2", "H3"]);
    refresh(session);
    act(session, { action: "action.quickOpen" });
    expect(waiting(session).source.type).toBe("ZONE_TOP_SELECTION");
    expect(me.trumps.map((t: any) => t.face)).toEqual(["down", "down"]);

    const next = saves ? GameSession.fromSnapshot(JSON.parse(JSON.stringify(session.createSnapshot())), rules) : session;
    submit(next, 1);
    expect(waiting(next).source.type).toBe("EFFECT_RESOLUTION");
    submit(next, 1);
    expect(isActionRequest(next)).toBe(true);
    const player = next.state.players[turnPlayer];
    expect(player.trumps.map((t: any) => t.face)).toEqual(["down", "up"]);
    expect(graveCodes(player)).toEqual(expect.arrayContaining(["H2", "H3"]));
    expect([first.id, second.id]).toContain(player.graveTopCardId);
    expect(history(next)).toEqual(["quickOpen"]);
  });
});

describe("[5-D-2] 同じ人の、同じスピードとタイミングの誘発は、その人が、処理する順番を選ぶ（#745）", () => {
  /** 今聞かれている人と、選べるアクションの名前。順番を聞かれていなければ失敗 */
  const asked = (session: GameSession) => {
    const { source, playerId, catalog, patterns } = waiting(session);
    expect(source.type).toBe("TRIGGER_ORDER");
    return [playerId, patterns.map((p) => catalog.effectSelections[p.effectSelectionRef!].summary)];
  };
  const pickOrder = (session: GameSession, name: string) => submit(session, (asked(session)[1] as string[]).indexOf(name));
  const reload = (session: GameSession, rules: any) => GameSession.fromSnapshot(JSON.parse(JSON.stringify(session.createSnapshot())), rules);

  it.each([false, true])("1つ処理するごとに、残りから選ぶ。最後の1つは聞かない（途中で保存して戻す: %s）", (saves) => {
    const table = game([action("start", {}), ...["foe1", "foe2", "foe3"].map((id) => after(id, "start", "nonTurnPlayer")), after("mine", "foe2", "turnPlayer")]);
    let { session } = table;
    act(session, { action: "action.start" });
    expect(asked(session)).toEqual([table.other, ["foe1", "foe2", "foe3"]]);
    expect(history(session)).toEqual(["start"]);
    if (saves) session = reload(session, table.rules);
    pickOrder(session, "foe2");
    expect(asked(session)).toEqual([table.other, ["foe1", "foe3"]]);
    if (saves) session = reload(session, table.rules);
    pickOrder(session, "foe3");
    expect([history(session), isActionRequest(session)]).toEqual([["start", "foe2", "foe3", "foe1", "mine"], true]);
  });

  it("自分と相手の誘発、即時と通常、クイックとメインは、順番が決まっているので聞かない", () => {
    const { session } = game([
      action("start", {}),
      after("mine", "start", "turnPlayer"),
      after("mineMain", "start", "turnPlayer", { timing: "main" }),
      after("mineNormal", "start", "turnPlayer", { speed: "normal" }),
      after("foe", "start", "nonTurnPlayer"),
    ]);
    act(session, { action: "action.start" });
    expect(logOf(session)).toEqual(["解決 start", "解決 mineMain", "解決 mine", "解決 foe", "積む mineNormal"]);
    expect(isActionRequest(session)).toBe(true);
  });

  it("[5-D-9] 通常のメインが2つなら、選んだほうがステージに積まれ、残りは破棄される。ステージが空でなければ、聞かずに両方とも破棄される", () => {
    const mains = ["main1", "main2"].map((id) => after(id, "start", "turnPlayer", { speed: "normal", timing: "main" }));
    const { session } = game([action("start", {}), action("first", { speed: "normal" }), ...mains]);
    act(session, { action: "action.start" });
    pickOrder(session, "main2");
    expect(logOf(session)).toEqual(["解決 start", "積む main2"]);
    passAll(session);
    act(session, { action: "action.first" });
    act(session, { action: "action.start" });
    expect([isActionRequest(session), session.state.stage.requests.map((r: any) => r.actionId)]).toEqual([true, ["action.first"]]);
  });

  /** 手札を、1枚捨ててから second 枚捨てる。捨てた枚数×2点の「暴動」が、相手に2回誘発する */
  const discardTwice = (second: number) => {
    const discard = (id: string, count: number) => [
      { selectCards: { id, player: "self", zone: "hand", count } },
      { discardCards: { player: "self", cards: `selection.${id}` } },
    ];
    const table = game([action("start", {}, { effect: [...discard("a", 1), ...discard("b", second)] })], [], ["C5"]);
    setHand(table.me, ["H2", "H3", "H4", "H6"]);
    refresh(table.session);
    act(table.session, { action: "action.start" });
    while (!["ACTION_REQUEST", "TRIGGER_ORDER"].includes(waiting(table.session).source.type)) submit(table.session, 0);
    return table;
  };

  it("どれを先にしても区別がつかない、同じアクションだけのときは聞かない", () => {
    const { session } = discardTwice(1);
    expect([isActionRequest(session), history(session)]).toEqual([true, ["start", "riot", "riot"]]);
  });

  it("同じアクションでも、与えるダメージが違えば聞く", () => {
    const { session, me, other } = discardTwice(2);
    expect(asked(session)).toEqual([other, ["暴動", "暴動"]]);
    const { length } = me.life;
    submit(session, 1);
    // 先に選んだほうは、2枚×2点
    expect([waiting(session).source.type, length - me.life.length]).toEqual(["ZONE_TOP_SELECTION", 4]);
    settle(session);
    expect(length - me.life.length).toBe(6);
  });

  it("対戦画面の AI は、先に誘発したものから選ぶ（今までと同じ順）", () => {
    const { session } = game([action("start", {}), after("foe1", "start", "nonTurnPlayer"), after("foe2", "start", "nonTurnPlayer")]);
    act(session, { action: "action.start" });
    const request = waiting(session);
    for (const [id, regulation] of [["seededRandom"], ["manualGenericGenome"], ["playtestConservative"], ["extra-student", "mast-extra"]] as const) {
      for (let seed = 1; seed <= 5; seed++) expect(PlaytestPolicyFactory.createPolicy(id, seed, "p2", regulation).choose(request).selectedPatternRef).toBe(0);
    }
    submit(session, 0);
    expect(history(session)).toEqual(["start", "foe1", "foe2"]);
  });
});
