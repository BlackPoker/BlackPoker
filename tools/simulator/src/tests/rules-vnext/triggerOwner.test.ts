import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import * as path from "path";
import { parse } from "yaml";
import { loadRulePackageFromDirectory } from "../../engine/rules/RuleLoader";
import { ActionDefinition, RulePackage } from "../../domain/rules/RulePackage";
import { CommandContext, CommandRegistry } from "../../engine/rules/CommandRegistry";
import * as playerActions from "../../engine/rules/playerActions";
import { TriggerProcessingCoordinator } from "../../engine/rules/TriggerProcessingCoordinator";
import { readRuleFiles, validateRuleFiles } from "../../cli/bpLanguage/files";

/**
 * 誘発したアクションのコントローラー（#722）。
 *
 * 公式ルール（source/core/core.rst）:
 * - 「アクションの定義はプレイヤー毎に保持する」（オーナー）
 * - 「誘発条件に該当した場合、そのアクションのオーナーをコントローラーとして、リクエストが誘発されます」（誘発チェック）
 */

/** 一覧の入口だけを差し替えて、プレイヤーごとに違う一覧を持つ対戦を作る */
const giveActions = (byPlayer: Record<string, ActionDefinition[]>) =>
  vi.spyOn(playerActions, "getPlayerActions").mockImplementation((playerKey) => byPlayer[playerKey] ?? []);

/** 切札♣5 内乱の「暴動」。公式の誘発条件：自分の表切札に「内乱」があり、かつ、対戦相手が手札を捨てた時に誘発する。 */
const RIOT_YAML = `
components:
  - id: trump.civilWar
    name: 内乱
    type: trump
    zone: trump
actions:
  - id: action.riot
    name: 暴動
    type: triggered
    request:
      trigger: triggered
      speed: immediate
      timing: quick
    triggerCondition:
      event: cardMoved
      condition:
        fromZone: hand
        toZone: grave
        card:
          owner: opponent
        activeComponent:
          relation: self
          zone: trump
          component: trump.civilWar
          face: up
    effect:
      # 枚数の数え方は、切札を作るときに決める。ここでは1枚だけ捨てる
      - dealDamage:
          target: opponent
          amount: 2
`;

/** だれのものかを条件に書かないアクション。2人とも持っていれば、1つの出来事で2人とも誘発する */
const triggeredAction = (id: string, speed: string, timing: string, condition = "") => `
  - id: action.${id}
    name: ${id}
    type: triggered
    request:
      trigger: triggered
      speed: ${speed}
      timing: ${timing}
    triggerCondition:
      event: actionResolved
      condition:
        actionId: action.setBulwark${condition}
    effect:
      - drawFromLife:
          amount: 1
`;

const PLAYERS = ["p1", "p2"] as const;
const other = (player: string) => (player === "p1" ? "p2" : "p1");

describe("誘発したアクションのコントローラーは、そのアクションの一覧の持ち主（#722）", () => {
  let rules: RulePackage;

  beforeAll(async () => {
    rules = await loadRulePackageFromDirectory(path.resolve(__dirname, "../../data/rules-vnext"));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const card = (id: string, suit: string, rank: string, value: number) => ({ id, suit, rank, value });

  const setup = (turnPlayer: string, extraYaml = "actions: []") => {
    const files = readRuleFiles();
    expect(validateRuleFiles([...files, { name: "test.yaml", text: extraYaml }]), "試験用の YAML の書き方").toEqual([]);
    const extra = parse(extraYaml);
    const rulePackage: RulePackage = {
      ...rules,
      actions: [...rules.actions, ...(extra.actions ?? [])],
      components: [...rules.components, ...(extra.components ?? [])],
    };
    const player = (key: string) => ({
      name: key,
      life: [2, 3, 4, 5, 6, 7].map((n) => card(`${key}-life-${n}`, "S", String(n), n)),
      hand: [card(`${key}-hand`, "H", "9", 9)],
      field: [] as any[],
      fog: [],
      trumps: [] as any[],
      grave: [],
    });
    const state: any = {
      stateVersion: 1,
      turnPlayer,
      nonTurnPlayer: other(turnPlayer),
      chancePlayer: turnPlayer,
      players: { p1: player("p1"), p2: player("p2") },
      stage: { requests: [], history: [] },
      requestBuffer: { requests: [], history: [] },
    };
    const registry = new CommandRegistry();
    /** 出来事を起こした側の解決の文脈。だれの文脈でも、誘発の結果は変わらない */
    const context = (playerKey: string): CommandContext => ({
      state,
      playerKey: playerKey as any,
      actions: rulePackage.actions,
      components: rulePackage.components,
    });
    return {
      state,
      registry,
      context,
      resolved: (actionId: string, playerKey: string, result?: any) =>
        registry.dispatchEvent({ type: "actionResolved", payload: { actionId, playerKey, result } }, context(playerKey)),
      discard: (playerKey: string) =>
        registry.execute("discardCards", { player: playerKey, cards: [`${playerKey}-hand`] }, context(turnPlayer)),
      process: () => new TriggerProcessingCoordinator().processPendingTriggers(state, rulePackage, registry),
      buffered: () => state.requestBuffer.requests.map((r: any) => `${r.actionId.replace("action.", "")}:${r.controller}`),
      staged: () => state.stage.requests.map((r: any) => `${r.actionId.replace("action.", "")}:${r.controller}`),
      history: (status: string) =>
        state.requestBuffer.history.filter((h: any) => h.status === status).map((h: any) => h.actionId.replace("action.", "")),
      action: (id: string): ActionDefinition => rulePackage.actions.find((a) => a.id === `action.${id}`)!,
    };
  };

  const putTrump = (state: any, player: string, componentId: string) =>
    state.players[player].trumps.push({ id: `${player}-${componentId}`, componentId, name: componentId, face: "up", zone: "trumps" });

  describe.each(PLAYERS)("%s のターン", (turn) => {
    const nonTurn = other(turn);

    it("チャージ・ドロー・ダメージ判定はターンプレイヤー、ブロックは非ターンプレイヤー（act.yaml の誘発条件）", () => {
      for (const [resolvedAction, by, triggered] of [
        ["action.end", nonTurn, `charge:${turn}`], // エンドが解決すると、ターンはもう移っている
        ["action.charge", turn, `draw:${turn}`],
        ["action.attack", turn, `block:${nonTurn}`],
        ["action.block", nonTurn, `damageJudge:${turn}`],
      ] as const) {
        const game = setup(turn);
        game.state.players[turn].field.push({
          unitId: "attacker",
          componentId: "character.soldier",
          state: "drive",
          cards: [card("attacker", "S", "6", 6)],
          battle: { role: "attacker", targetPlayerKey: nonTurn },
        });
        game.resolved(resolvedAction, by);
        expect(game.buffered(), resolvedAction).toEqual([triggered]);
        expect(game.state.requestBuffer.requests[0].definitionOwner).toBe(game.state.requestBuffer.requests[0].controller);
      }
    });

    it.each(PLAYERS)("世代交代は、%s の場から墓地に移ったら、2人とも持っていてもその人だけ", (owner) => {
      const game = setup(turn);
      game.registry.dispatchEvent(
        { type: "cardMoved", payload: { card: card("k", "S", "K", 13), fromZone: "field", toZone: "grave", playerKey: owner } },
        game.context(turn)
      );
      expect(game.buffered()).toEqual([`nextGeneration:${owner}`]);
    });

    it("要塞の反撃は、2人とも表切札に持っていても、墓地に移った防壁の側だけ", () => {
      const game = setup(turn);
      PLAYERS.forEach((p) => putTrump(game.state, p, "trump.fortress"));
      game.registry.dispatchEvent(
        {
          type: "cardMoved",
          payload: {
            card: card("bw", "S", "5", 5),
            fromZone: "field",
            toZone: "grave",
            playerKey: nonTurn,
            characterType: "bulwark",
            cause: { actionId: "action.damageJudge", command: "judgeDamage" },
            combat: { role: "blocker", attackerPlayerKey: turn },
          },
        },
        game.context(turn)
      );
      expect(game.buffered()).toEqual([`counterattack:${nonTurn}`]);
    });

    it("革命ドローは、2人とも表切札に持っていても、アタッカーの側だけ。兵士1体につき1回", () => {
      const game = setup(turn);
      PLAYERS.forEach((p) => putTrump(game.state, p, "trump.revolution"));
      const combat = { combatType: "unblocked", attackerPlayerKey: turn, attackerCharacterType: "soldier" };
      game.resolved("action.damageJudge", turn, { damageJudge: { combats: [combat, combat] } });
      expect(game.buffered()).toEqual([`revolutionDraw:${turn}`, `revolutionDraw:${turn}`]);
    });

    describe.each(PLAYERS)("%s が手札を捨てたとき、切札♣5 内乱の「暴動」は", (discarder) => {
      const holder = other(discarder);

      it("2人とも持っていれば、捨てた人の相手がコントローラーになり、捨てた人がダメージを受ける", () => {
        const game = setup(turn, RIOT_YAML);
        PLAYERS.forEach((p) => putTrump(game.state, p, "trump.civilWar"));
        game.discard(discarder);
        expect(game.buffered()).toEqual([`riot:${holder}`]);
        game.process();
        expect(game.state.players[discarder].life).toHaveLength(4);
        expect(game.state.players[holder].life).toHaveLength(6);
      });

      it("捨てた人の相手だけが持っていれば、誘発する", () => {
        const game = setup(turn, RIOT_YAML);
        putTrump(game.state, holder, "trump.civilWar");
        game.discard(discarder);
        expect(game.buffered()).toEqual([`riot:${holder}`]);
      });

      it("捨てた人だけが持っていれば、誘発しない", () => {
        const game = setup(turn, RIOT_YAML);
        putTrump(game.state, discarder, "trump.civilWar");
        game.discard(discarder);
        expect(game.buffered()).toEqual([]);
      });
    });

    it("1つの出来事で2人とも誘発し、ターンプレイヤーから順に処理する", () => {
      const game = setup(turn, `actions:${triggeredAction("bothNow", "immediate", "quick")}${triggeredAction("bothStage", "normal", "quick")}`);
      game.resolved("action.setBulwark", nonTurn);
      expect(game.buffered()).toEqual([`bothNow:${turn}`, `bothStage:${turn}`, `bothNow:${nonTurn}`, `bothStage:${nonTurn}`]);

      game.process();
      // 即時は、ターンプレイヤーから順に解決する
      expect(game.state.stage.history.map((r: any) => r.controller)).toEqual([turn, nonTurn]);
      PLAYERS.forEach((p) => expect(game.state.players[p].hand, `${p} が1枚引く`).toHaveLength(2));
      // 通常は、ターンプレイヤーから順にステージに乗せる
      expect(game.staged()).toEqual([`bothStage:${turn}`, `bothStage:${nonTurn}`]);
    });

    it.each(PLAYERS)("%s の一覧だけにあるアクションは、その人がコントローラーになる", (owner) => {
      const game = setup(turn, `actions:${triggeredAction("mine", "immediate", "quick")}`);
      giveActions({ [owner]: [game.action("mine")] });
      PLAYERS.forEach((by) => game.resolved("action.setBulwark", by));
      expect(game.buffered()).toEqual([`mine:${owner}`, `mine:${owner}`]);
    });

    it("ターンプレイヤーだけ・非ターンプレイヤーだけの条件を付けられる", () => {
      const when = (relation: string) => `\n        turnRelation:\n          relation: ${relation}`;
      const game = setup(
        turn,
        `actions:${triggeredAction("onMyTurn", "immediate", "quick", when("turnPlayer"))}${triggeredAction("onYourTurn", "immediate", "quick", when("nonTurnPlayer"))}`
      );
      game.resolved("action.setBulwark", nonTurn);
      expect(game.buffered()).toEqual([`onMyTurn:${turn}`, `onYourTurn:${nonTurn}`]);
    });

    it("繰り返しの条件（forEach）の self は、出来事のプレイヤーではなく、コントローラー", () => {
      const forEach = `
        forEach:
          path: payload.result.damageJudge.combats
          where:
            blockerPlayerKey: self`;
      const game = setup(turn, `actions:${triggeredAction("blocked", "immediate", "quick", forEach)}`);
      // 出来事のプレイヤーはターンプレイヤー、ブロッカーの側は非ターンプレイヤー
      const combats = [{ combatType: "soldierVsSoldiers", attackerPlayerKey: turn, blockerPlayerKey: nonTurn }];
      game.resolved("action.setBulwark", turn, { damageJudge: { combats } });
      expect(game.buffered()).toEqual([`blocked:${nonTurn}`]);
    });

    describe("メインの誘発が重なったとき（core.rst [5-D-3]〜[5-D-10]）", () => {
      it("通常・メインが2人とも誘発したら、ターンプレイヤーのものを乗せ、後のものは破棄する", () => {
        const game = setup(turn, `actions:${triggeredAction("bothMain", "normal", "main")}`);
        game.resolved("action.setBulwark", nonTurn);
        expect(game.buffered()).toEqual([`bothMain:${turn}`, `bothMain:${nonTurn}`]);
        const result = game.process();
        expect(game.staged()).toEqual([`bothMain:${turn}`]);
        expect(result.normalQueuedCount).toBe(1);
        expect(game.history("discarded")).toEqual(["bothMain"]);
      });

      it("即時・メインは、2人とも誘発しても破棄しない", () => {
        const game = setup(turn, `actions:${triggeredAction("bothMainNow", "immediate", "main")}`);
        game.resolved("action.setBulwark", nonTurn);
        game.process();
        expect(game.state.stage.history.map((r: any) => r.controller)).toEqual([turn, nonTurn]);
        expect(game.history("discarded")).toEqual([]);
      });

      it("ステージが空でなければ、通常・メインは破棄し、通常・クイックは乗せる", () => {
        const game = setup(turn, `actions:${triggeredAction("main", "normal", "main")}${triggeredAction("quick", "normal", "quick")}`);
        giveActions({ [turn]: [game.action("main"), game.action("quick")] });
        game.state.stage.requests.push({ id: "before", actionId: "action.up", controller: nonTurn, keyCards: [] });
        game.resolved("action.setBulwark", turn);
        game.process();
        expect(game.staged()).toEqual([`up:${nonTurn}`, `quick:${turn}`]);
        expect(game.history("discarded")).toEqual(["main"]);
      });
    });
  });
});
