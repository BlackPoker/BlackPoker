import { describe, it, expect, beforeAll } from "vitest";
import * as path from "path";
import { loadRulePackageFromDirectory } from "../../engine/rules/RuleLoader";
import { RulePackage } from "../../domain/rules/RulePackage";
import { CommandContext } from "../../engine/rules/CommandRegistry";
import { GameSession } from "../../engine/session/GameSession";

/**
 * 勝敗判定（Issue #704）
 *
 * - source/common/common-action.rst 勝敗判定:
 *   「アクションを解決するたびに勝敗判定が行われます。」
 *   「もし、両プレイヤーのライフが0枚の場合、ターンプレイヤーの負けとなります。」
 * - source/core/core.rst 誘発アクション処理:
 *   [5-D-4] 取り出したリクエストを解決する → [5-D-5] 勝敗判定（決着したら終了）
 * - source/core/coreflow.puml: 勝敗判定 [8] は、リクエストの解決 [7] [13] の後だけ（コストを払う [4] の後にはない）
 */
describe("勝敗判定（両者ライフ0枚・誘発した即時アクション1件ごとの判定）", () => {
  let rulePackage: RulePackage;

  beforeAll(async () => {
    const rulesDir = path.resolve(__dirname, "../../data/rules-vnext");
    rulePackage = await loadRulePackageFromDirectory(rulesDir);
  });

  type Key = "p1" | "p2";
  const opponentOf = (key: Key): Key => (key === "p1" ? "p2" : "p1");

  // どちらがターンプレイヤーでも同じ結果になることを確かめるため、両方の席で実行する
  const seats: Key[] = ["p1", "p2"];

  const card = (owner: Key, suit: string, rank: string, value: number) => ({
    id: `${owner}-${suit}${rank}`,
    suit,
    rank,
    value,
  });

  const unit = (componentId: string, c: any, extra: any = {}) => ({
    unitId: `unit-${c.id}`,
    componentId,
    state: "charge",
    cards: [c],
    labels: componentId === "character.bulwark" ? ["防御"] : ["攻撃", "防御"],
    enteredFieldBeforeGame: true,
    ...extra,
  });

  const createState = (tp: Key): any => {
    const player = (name: string) => ({
      name,
      life: [] as any[],
      hand: [] as any[],
      field: [] as any[],
      fog: [] as any[],
      trumps: [] as any[],
      grave: [] as any[],
    });
    return {
      stateVersion: 1,
      turnCount: 1,
      turnPlayer: tp,
      nonTurnPlayer: opponentOf(tp),
      chancePlayer: tp,
      focusPlayer: tp,
      players: { p1: player("Player A"), p2: player("Player B") },
      stage: { requests: [], history: [] },
      requestBuffer: { requests: [], history: [] },
    };
  };

  const submit = (session: GameSession, request: any, selectedPatternRef: number): any => {
    expect(selectedPatternRef).toBeGreaterThanOrEqual(0);
    return session.submitDecision({
      decisionId: request.decisionId,
      stateVersion: request.stateVersion,
      selectedPatternRef,
    });
  };

  /** ダメージ判定を解決し、誘発したリクエストがバッファに溜まった状態のセッションを作る */
  const createSessionAfterDamageJudge = (state: any, tp: Key): GameSession => {
    const session = new GameSession(state, rulePackage, { matchId: `match-win-lose-${tp}` });
    const context: CommandContext = {
      state: session.state,
      playerKey: tp,
      actions: rulePackage.actions,
      components: rulePackage.components,
      logRecorder: session.logRecorder,
    };
    session.registry.createRequest(
      rulePackage.actions.find((a) => a.id === "action.damageJudge")!,
      context
    );
    session.registry.resolveTopRequest(context);
    return session;
  };

  const bufferedActions = (session: GameSession) =>
    session.state.requestBuffer.requests.map((r: any) => `${r.controller}:${r.actionId}`);

  const resolvedActions = (session: GameSession) =>
    session
      .getMatchLog()
      .events.filter((e) => e.type === "request.resolved")
      .map((e: any) => `${e.controller}:${e.actionRef}`);

  /** 選んだアクションをリクエストする */
  const requestAction = (session: GameSession, actionId: string): any => {
    const { request }: any = session.advance();
    return submit(
      session,
      request,
      request.patterns.findIndex((p: any) => request.catalog.actions[p.actionSelectionRef]?.actionId === actionId)
    );
  };

  /** 決着するまで進める。行動ではパスし、効果の選択では最後の選択肢を選ぶ */
  const passUntilFinished = (session: GameSession, first: any): any => {
    let step = first;
    for (let i = 0; i < 20 && step.type === "WAITING_FOR_DECISION"; i++) {
      const { patterns } = step.request;
      const pass = patterns.findIndex((p: any) => p.kind === "PASS");
      step = submit(session, step.request, pass >= 0 ? pass : patterns.length - 1);
    }
    return step;
  };

  const finishedEvents = (session: GameSession) =>
    session.getMatchLog().events.filter((e) => e.type === "match.finished") as any[];

  describe.each(seats)("ターンプレイヤーが %s のとき", (tp) => {
    const np = opponentOf(tp);

    it("両プレイヤーのライフが0枚の場合、引き分けではなくターンプレイヤーの負けになること", () => {
      const session = new GameSession(createState(tp), rulePackage);

      const step: any = session.advance();

      expect(step.type).toBe("FINISHED");
      expect(step.result.winner).toBe(np);
      expect(step.result.reason).toContain("双方のライフが0になりました");
      expect(step.result.reason).toContain(tp === "p1" ? "Player A" : "Player B");
      expect(step.result.reason).not.toContain("引き分け");
      expect(finishedEvents(session)).toHaveLength(1);
      expect(finishedEvents(session)[0]).toMatchObject({
        winner: np,
        reason: step.result.reason,
      });
      expect(session.advance().type).toBe("FINISHED");
    });

    it("英雄（J）どうしの相打ちで両者の世代交代が誘発した場合、先に解決するターンプレイヤーの世代交代で決着し、相手の世代交代は解決しないこと", () => {
      const state = createState(tp);
      for (const key of seats) {
        state.players[key].field = [unit("character.hero", card(key, "S", "J", 11))];
        // 世代交代で J,Q,K,A,Joker が出ず、すべて墓地へ移るライフ
        state.players[key].life = [card(key, "H", "4", 4), card(key, "D", "5", 5)];
      }
      const session = new GameSession(state, rulePackage);

      // アタック → ブロック → ダメージ判定を、プレイヤーの判断だけで進める
      let step: any = session.advance();
      let attacked = false;
      for (let i = 0; i < 40 && step.type === "WAITING_FOR_DECISION"; i++) {
        const req = step.request;
        if (req.source.type === "ACTION_REQUEST") {
          const ref = req.patterns.findIndex((p: any) =>
            attacked
              ? p.kind === "PASS"
              : req.catalog.actions[p.actionSelectionRef]?.actionId === "action.attack"
          );
          attacked = true;
          step = submit(session, req, ref);
        } else {
          // アタッカー、ブロッカーとも「英雄1体を選ぶ」が最後の選択肢
          const count = req.blockAssignmentStream?.patternCount ?? req.patterns.length;
          step = submit(session, req, count - 1);
        }
      }

      expect(step.type).toBe("FINISHED");
      expect(step.result.winner).toBe(np);
      expect(state.players.p1.field).toHaveLength(0);
      expect(state.players.p2.field).toHaveLength(0);

      // ターンプレイヤーの世代交代だけが解決され、相手のライフと誘発はそのまま残る
      expect(session.state.players[tp].life).toHaveLength(0);
      expect(session.state.players[np].life).toHaveLength(2);
      expect(resolvedActions(session).filter((a) => a.endsWith("action.nextGeneration"))).toEqual([
        `${tp}:action.nextGeneration`,
      ]);
      expect(bufferedActions(session)).toEqual([`${np}:action.nextGeneration`]);
      expect(finishedEvents(session)).toHaveLength(1);
      expect(finishedEvents(session)[0].winner).toBe(np);
    });

    it("先に解決したターンプレイヤーの世代交代で決着しない場合は、相手の世代交代も解決してから判定すること", () => {
      const state = createState(tp);
      for (const key of seats) {
        state.players[key].field = [
          unit("character.hero", card(key, "S", "J", 11), {
            state: "drive",
            battle:
              key === tp
                ? { role: "attacker", targetPlayerKey: np }
                : { role: "blocker", blocksUnitId: `unit-${tp}-SJ` },
          }),
        ];
      }
      state.players[tp].life = [card(tp, "H", "K", 13), card(tp, "D", "5", 5)];
      state.players[np].life = [card(np, "H", "4", 4), card(np, "D", "5", 5)];
      const session = createSessionAfterDamageJudge(state, tp);

      const step: any = session.advance();

      expect(step.type).toBe("FINISHED");
      expect(step.result.winner).toBe(tp);
      expect(session.state.players[tp].life).toHaveLength(1);
      expect(session.state.players[np].life).toHaveLength(0);
      expect(bufferedActions(session)).toEqual([]);
    });

    describe("最後のライフを使ったとき、アクションの解決が終わってから判定する（#718）", () => {
      const createLastLifeState = (life: any[], hand: any[]) => {
        const state = createState(tp);
        state.players[tp].life = life;
        state.players[tp].hand = hand;
        state.players[tp].field = [unit("character.bulwark", card(tp, "C", "3", 3), { face: "down" })];
        state.players[np].life = [card(np, "H", "4", 4), card(np, "D", "5", 5)];
        return state;
      };
      const expectLose = (session: GameSession, step: any) => {
        expect(step.type).toBe("FINISHED");
        expect(step.result.winner).toBe(np);
        expect(session.state.players[tp].life).toHaveLength(0);
        expect(finishedEvents(session)).toHaveLength(1);
      };

      it("コストで最後のライフを払っても、その場では負けず、アクションが解決してから負ける", () => {
        const state = createLastLifeState([card(tp, "H", "8", 8)], [card(tp, "S", "6", 6)]);
        const session = new GameSession(state, rulePackage);

        const step = requestAction(session, "action.summonSoldier");

        expect(session.state.players[tp].life).toHaveLength(0);
        expect(step.type).toBe("WAITING_FOR_DECISION");
        expect(session.state.stage.requests).toHaveLength(1);
        expect(finishedEvents(session)).toHaveLength(0);

        const restored = GameSession.fromSnapshot(session.createSnapshot(), rulePackage);
        for (const target of [session, restored]) {
          expectLose(target, passUntilFinished(target, target.advance()));
          expect(resolvedActions(target)).toEqual([`${tp}:action.summonSoldier`]);
          expect(target.state.players[tp].field.map((u: any) => u.componentId)).toContain("character.soldier");
        }
      });

      it("即時アクション：最後のライフを払って防壁を伏せると、伏せ終わってから負ける", () => {
        const state = createLastLifeState([card(tp, "H", "8", 8)], [card(tp, "S", "6", 6)]);
        const session = new GameSession(state, rulePackage);

        const step = requestAction(session, "action.setBulwark");

        expect(session.state.players[tp].life).toHaveLength(0);
        expect(step.request.source.type).toBe("EFFECT_RESOLUTION");
        expectLose(session, submit(session, step.request, 0));
        expect(session.state.players[tp].field).toHaveLength(2);
      });

      it("即時アクション：サーチで最後の1枚を取ると、取り終わってから負ける", () => {
        const state = createLastLifeState([card(tp, "H", "8", 8)], [card(tp, "", "Joker", 0)]);
        const session = new GameSession(state, rulePackage, { matchSeed: 1 });

        const step = requestAction(session, "action.search");

        expect(step.request.source.type).toBe("EFFECT_RESOLUTION");
        expectLose(session, submit(session, step.request, 0));
        expect(session.state.players[tp].hand.map((c: any) => c.id)).toEqual([`${tp}-H8`]);
      });

      it("B・J で最後までめくって22点以上になると、墓地の一番上を選び終わってから負ける（途中で保存しても同じ）", () => {
        const life = [card(tp, "H", "8", 8), card(tp, "H", "9", 9), card(tp, "H", "10", 10)];
        const state = createLastLifeState(life, [card(tp, "S", "A", 1), card(tp, "S", "J", 11)]);
        const session = new GameSession(state, rulePackage);

        let step = requestAction(session, "action.bj");
        for (let i = 0; i < 10 && step.request?.source.type !== "ZONE_TOP_SELECTION"; i++) {
          const { patterns, catalog } = step.request;
          const ref = patterns.findIndex(
            (p: any) => p.kind === "PASS" || catalog.effectSelections[p.effectSelectionRef]?.selectedValues[0] === "hit"
          );
          step = submit(session, step.request, ref);
        }
        expect(session.state.players[tp].life).toHaveLength(0);
        expect(finishedEvents(session)).toHaveLength(0);

        const restored = GameSession.fromSnapshot(session.createSnapshot(), rulePackage);
        for (const target of [session, restored]) {
          expectLose(target, passUntilFinished(target, target.advance()));
        }
      });
    });

    describe("誘発した即時アクション（反撃）の解決が墓地TOPの選択待ちで止まる場合", () => {
      /** [5-D-2] 反撃と世代交代のどちらを先に処理するかを相手（np）に聞かれるので、反撃を選ぶ（#745） */
      const chooseCounterattack = (session: GameSession, step: any): any => {
        const { source, playerId, catalog } = step.request;
        expect([source.type, playerId]).toEqual(["TRIGGER_ORDER", np]);
        expect(catalog.effectSelections.map((s: any) => s.summary)).toEqual(["反撃", "世代交代"]);
        return submit(session, step.request, 0);
      };

      /**
       * 相手（np）の場に表向きの要塞と防壁2体、英雄（J）1体を置き、3体のアタッカーをブロックさせる。
       * ダメージ判定の後、相手に「反撃2件（2点ずつ）→ 世代交代1件」が誘発する。
       */
      const createCounterattackState = (turnPlayerLife: any[]) => {
        const state = createState(tp);
        state.players[np].trumps = [
          { id: "trump-fortress", componentId: "trump.fortress", name: "要塞", face: "up", zone: "trump" },
        ];
        const attackers = [
          card(tp, "S", "6", 6),
          card(tp, "D", "7", 7),
          card(tp, "C", "Q", 12),
        ];
        const blockers = [
          unit("character.bulwark", card(np, "H", "2", 2), { face: "down" }),
          unit("character.bulwark", card(np, "C", "3", 3), { face: "down" }),
          unit("character.hero", card(np, "S", "J", 11)),
        ];
        state.players[tp].field = attackers.map((c, i) =>
          unit(i === 2 ? "character.hero" : "character.soldier", c, {
            state: "drive",
            battle: { role: "attacker", targetPlayerKey: np },
          })
        );
        state.players[np].field = blockers.map((b, i) => ({
          ...b,
          state: "drive",
          battle: { role: "blocker", blocksUnitId: `unit-${attackers[i].id}` },
        }));
        state.players[tp].life = turnPlayerLife;
        // 世代交代が解決されると、すべて墓地へ移るライフ
        state.players[np].life = [card(np, "H", "4", 4), card(np, "D", "5", 5)];
        return state;
      };

      it("1件目の反撃でライフが0枚になった場合、選択が終わって解決が確定した時点で決着し、残りの誘発は解決しないこと", () => {
        const session = createSessionAfterDamageJudge(
          createCounterattackState([card(tp, "H", "8", 8), card(tp, "H", "9", 9)]),
          tp
        );
        expect(bufferedActions(session)).toHaveLength(3);

        // 選択待ちの間は、ライフが0枚でも解決が終わっていないので判定しない
        const waiting = chooseCounterattack(session, session.advance());
        expect(waiting.type).toBe("WAITING_FOR_DECISION");
        expect(waiting.request.source.type).toBe("ZONE_TOP_SELECTION");
        expect(waiting.request.playerId).toBe(tp);
        expect(session.state.players[tp].life).toHaveLength(0);
        expect(finishedEvents(session)).toHaveLength(0);

        const step = submit(session, waiting.request, 0);

        expect(step.type).toBe("FINISHED");
        expect(step.result.winner).toBe(np);
        expect(session.state.players[np].life).toHaveLength(2);
        expect(bufferedActions(session)).toEqual([
          `${np}:action.counterattack`,
          `${np}:action.nextGeneration`,
        ]);
      });

      it("再開した後に解決する即時アクションも1件ごとに判定し、決着した後の誘発は解決しないこと（スナップショットから復元した場合も同じ）", () => {
        const session = createSessionAfterDamageJudge(
          createCounterattackState([
            card(tp, "H", "8", 8),
            card(tp, "H", "9", 9),
            card(tp, "H", "10", 10),
          ]),
          tp
        );

        // 1件目の反撃：2枚が墓地へ移り、墓地TOPの選択待ちで止まる（ライフは残り1枚）
        const waiting = chooseCounterattack(session, session.advance());
        expect(waiting.type).toBe("WAITING_FOR_DECISION");
        expect(waiting.request.source.type).toBe("ZONE_TOP_SELECTION");
        expect(session.state.players[tp].life).toHaveLength(1);

        const restored = GameSession.fromSnapshot(session.createSnapshot(), rulePackage);

        for (const target of [session, restored]) {
          const step = chooseCounterattack(target, submit(target, target.pendingDecision, 0));

          // 2件目の反撃でライフが0枚になって決着し、相手の世代交代は解決しない
          expect(step.type).toBe("FINISHED");
          expect(step.result.winner).toBe(np);
          expect(target.state.players[tp].life).toHaveLength(0);
          expect(target.state.players[np].life).toHaveLength(2);
          expect(bufferedActions(target)).toEqual([`${np}:action.nextGeneration`]);
          expect(
            resolvedActions(target).filter((a) => a === `${np}:action.counterattack`)
          ).toHaveLength(2);
          expect(finishedEvents(target)).toHaveLength(1);
        }
      });
    });
  });
});
