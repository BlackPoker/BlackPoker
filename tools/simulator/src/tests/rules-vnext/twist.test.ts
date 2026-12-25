import { describe, it, expect, beforeAll } from "vitest";
import { loadRulePackageFromDirectory } from "../../engine/rules/RuleLoader";
import { CommandRegistry, CommandContext } from "../../engine/rules/CommandRegistry";
import { RulePackage } from "../../domain/rules/RulePackage";
import { ValidationError } from "../../engine/rules/ActionRequestValidator";
import { GameSession } from "../../engine/session/GameSession";
import * as path from "path";

describe("Twist Action Integration Tests (New YAML)", () => {
  let rulePackage: RulePackage;

  beforeAll(async () => {
    const rulesDir = path.resolve(__dirname, "../../data/rules-vnext");
    rulePackage = await loadRulePackageFromDirectory(rulesDir);
  });

  /** ツイストを解決し、使ったプレイヤーが選んだ状態にする */
  const resolveTwist = (registry: CommandRegistry, context: CommandContext, choice: "charge" | "drive") => {
    const waiting = registry.resolveTopRequest(context)!;
    expect(waiting.type).toBe("WAITING_FOR_DECISION");
    const { playerId, catalog } = waiting.decisionRequest;
    expect(playerId).toBe(context.playerKey);
    expect(catalog.effectSelections.map((s: any) => s.selectedValues)).toEqual([["charge"], ["drive"]]);
    registry.resumeRequest(waiting.request, waiting.continuation!, [choice], waiting.context!);
  };

  // 裁定（もりくま、2026-12-21、#718 のコメント）：ツイストは、使ったプレイヤーが、効果を実行するときに、どちらの状態にするかを選ぶ
  describe("使ったプレイヤーが、ドライブ状態かチャージ状態かを選ぶ（#718）", () => {
    const card = (id: string, suit: string, rank: string, value: number) => ({ id, suit, rank, value });
    const unit = (unitId: string, componentId: string, c: any) => ({
      unitId, componentId, kind: "ユニット", state: "charge", face: componentId === "character.bulwark" ? "down" : "up", cards: [c], labels: [],
    });
    const createSession = () => {
      const player = (key: string) => ({
        name: key, field: [] as any[], fog: [], trumps: [], grave: [], hand: [] as any[],
        life: [card(`${key}-l1`, "S", "2", 2), card(`${key}-l2`, "S", "3", 3)],
      });
      const players = { p1: player("p1"), p2: player("p2") };
      players.p1.hand = [card("key", "D", "5", 5), card("cost", "C", "2", 2)];
      players.p2.hand = [card("back1", "H", "8", 8), card("back2", "H", "9", 9)];
      players.p2.field = [unit("bw", "character.bulwark", card("bw-c", "S", "4", 4)), unit("sol", "character.soldier", card("sol-c", "S", "6", 6))];
      const state = {
        stateVersion: 1, turnCount: 1, turnPlayer: "p1", nonTurnPlayer: "p2", chancePlayer: "p1", focusPlayer: "p1",
        players, stage: { requests: [], history: [] }, requestBuffer: { requests: [], history: [] },
      };
      return new GameSession(state, rulePackage, { matchSeed: 1 });
    };
    const submit = (session: GameSession, pick: (q: any, p: any) => boolean): any => {
      const { request: q }: any = session.advance();
      const selectedPatternRef = q.patterns.findIndex((p: any) => pick(q, p));
      expect(selectedPatternRef).toBeGreaterThanOrEqual(0);
      return session.submitDecision({ decisionId: q.decisionId, stateVersion: q.stateVersion, selectedPatternRef });
    };
    const use = (session: GameSession, actionId: string, targetUnitId: string) =>
      submit(session, (q, p) =>
        q.catalog.actions[p.actionSelectionRef]?.actionId === actionId &&
        q.catalog.targetSelections[p.targetSelectionRef]?.targetUnitId === targetUnitId
      );
    const pass = (session: GameSession) => submit(session, (_q, p) => p.kind === "PASS");
    const choose = (session: GameSession, value: string) =>
      submit(session, (q, p) => q.catalog.effectSelections[p.effectSelectionRef]?.selectedValues[0] === value);
    const unitOf = (session: GameSession, unitId: string) => session.state.players.p2.field.find((u: any) => u.unitId === unitId);
    // 相手の裏向きの防壁は、隠した名前で選ぶ
    const HIDDEN_BULWARK = "hidden-p2-field-0";

    it.each(["charge", "drive"])("チャージ状態のキャラクターに使い、%s を選ぶ（途中で保存しても同じ）", (choice) => {
      const session = createSession();
      use(session, "action.twist", "sol");
      pass(session);
      const step = pass(session);
      expect(step.request).toMatchObject({ playerId: "p1", source: { type: "EFFECT_RESOLUTION" } });
      expect(unitOf(session, "sol").state).toBe("charge");

      const restored = GameSession.fromSnapshot(session.createSnapshot(), rulePackage);
      for (const target of [session, restored]) {
        choose(target, choice);
        expect(unitOf(target, "sol").state).toBe(choice);
        expect(target.state.stage.requests).toEqual([]);
        const changed = target.getMatchLog().events.filter((e: any) => e.type === "request.resolved" && e.actionRef === "action.twist");
        expect(changed).toHaveLength(1);
      }
    });

    it("相手が先に同じ防壁をドライブして「帰還」を使っても、ドライブを選べばドライブ状態のまま", () => {
      const session = createSession();
      use(session, "action.twist", HIDDEN_BULWARK);
      pass(session);
      use(session, "action.unsummons", "sol");
      expect(unitOf(session, "bw").state).toBe("drive");
      pass(session);
      const afterUnsummons = pass(session);
      expect(unitOf(session, "sol")).toBeUndefined();
      expect(session.state.stage.requests.map((r: any) => r.actionId)).toEqual(["action.twist"]);

      expect(afterUnsummons.request.playerId).toBe("p1");
      pass(session);
      pass(session);
      choose(session, "drive");

      expect(unitOf(session, "bw").state).toBe("drive");
    });
  });

  it("should change charge soldier to drive state when drive is chosen, verify cost D payment, unitStateChanged event and actSpeed/timing (A, C, D, G)", () => {
    const twistAction = rulePackage.actions.find((a) => a.id === "action.twist")!;
    
    // G. アクションの speed と timing をアサート
    expect(twistAction.request.speed).toBe("normal");
    expect(twistAction.request.timing).toBe("quick");

    const twistKeyCard = { id: "twist-key", code: "♢5", suit: "D", rank: "5", value: 5 }; // ♢A〜10
    const twistCostCard = { id: "twist-cost", code: "♣2", suit: "C", rank: "2", value: 2 }; // コストD

    const soldier = {
      unitId: "soldier-1",
      kind: "一般兵",
      componentId: "character.soldier",
      state: "charge",
      cards: [{ id: "c1", suit: "S", rank: "6", value: 6 }],
      labels: ["攻撃", "防御"],
    };

    const state: any = {
      players: {
        p1: {
          name: "Player A",
          life: [],
          hand: [twistKeyCard, twistCostCard],
          field: [soldier],
          grave: [],
          fog: [],
        }
      }
    };

    const registry = new CommandRegistry();
    
    // イベント監視用のスパイフック
    const dispatchedEvents: any[] = [];
    const interpreter = registry["effectInterpreter"];
    const originalDispatchEvent = interpreter.dispatchEvent;
    interpreter.dispatchEvent = function (event: any, ctx: any) {
      dispatchedEvents.push(event);
      originalDispatchEvent.call(this, event, ctx);
    };

    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCard: twistKeyCard,
      targetComponent: soldier,
      actions: rulePackage.actions,
      components: rulePackage.components,
    };

    // リクエストの作成
    const req = registry.createRequest(twistAction, context);
    expect(state.stage.requests.length).toBe(1);
    expect(req.status).toBe("pending");

    // リクエストの解決 (C. コストD支払いの検証)
    resolveTwist(registry, context, "drive");
    expect(req.status).toBe("resolved");

    // キーカードおよびコストD用カードが消費されたかチェック
    expect(state.players.p1.hand.length).toBe(0);
    expect(state.players.p1.grave.length).toBe(2); // コストカード + キーカードが墓地へ


    // A. 選んだとおり charge -> drive になったことをアサート
    expect(soldier.state).toBe("drive");

    // D. unitStateChanged イベントが正常に発行されたことをアサート
    expect(dispatchedEvents.length).toBeGreaterThan(0);
    const stateEvent = dispatchedEvents.find((e) => e.type === "unitStateChanged");
    expect(stateEvent).toBeDefined();
    expect(stateEvent.payload.unitId).toBe("soldier-1");
    expect(stateEvent.payload.fromState).toBe("charge");
    expect(stateEvent.payload.toState).toBe("drive");
  });

  it("should change drive soldier to charge state when charge is chosen (B)", () => {
    const twistAction = rulePackage.actions.find((a) => a.id === "action.twist")!;
    const twistKeyCard = { id: "twist-key", code: "♢5", suit: "D", rank: "5", value: 5 };
    const twistCostCard = { id: "twist-cost", code: "♣2", suit: "C", rank: "2", value: 2 };

    const soldier = {
      unitId: "soldier-1",
      kind: "一般兵",
      componentId: "character.soldier",
      state: "drive", // ドライブ状態！
      cards: [{ id: "c1", suit: "S", rank: "6", value: 6 }],
      labels: ["攻撃", "防御"],
    };

    const state: any = {
      players: {
        p1: {
          name: "Player A",
          life: [],
          hand: [twistKeyCard, twistCostCard],
          field: [soldier],
          grave: [],
          fog: [],
        }
      }
    };

    const registry = new CommandRegistry();
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCard: twistKeyCard,
      targetComponent: soldier,
      actions: rulePackage.actions,
      components: rulePackage.components,
    };

    registry.createRequest(twistAction, context);
    resolveTwist(registry, context, "charge");

    // B. 選んだとおり ドライブ -> チャージ になったことをアサート
    expect(soldier.state).toBe("charge");
  });

  it("should fail when targeting a non-character component (E)", () => {
    const twistAction = rulePackage.actions.find((a) => a.id === "action.twist")!;
    const twistKeyCard = { id: "twist-key", code: "♢5", suit: "D", rank: "5", value: 5 };
    const twistCostCard = { id: "twist-cost", code: "♣2", suit: "C", rank: "2", value: 2 };

    // 非キャラクターである「フォグ」をターゲットにする
    const nonCharTarget = {
      fogId: "fog-1",
      componentId: "fog.up",
      state: "charge",
    };

    const state: any = {
      players: {
        p1: {
          name: "Player A",
          life: [],
          hand: [twistKeyCard, twistCostCard],
          field: [],
          grave: [],
          fog: [nonCharTarget],
        }
      }
    };

    const registry = new CommandRegistry();
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCard: twistKeyCard,
      targetComponent: nonCharTarget as any,
      actions: rulePackage.actions,
      components: rulePackage.components,
    };

    // E. 非キャラクター指定時に ValidationError になることをアサート
    expect(() => registry.createRequest(twistAction, context)).toThrow(
      "ターゲットがキャラクターではありません。"
    );
  });

  it("should allow targeting character even if state is not charge or drive (F)", () => {
    const twistAction = rulePackage.actions.find((a) => a.id === "action.twist")!;
    const twistKeyCard = { id: "twist-key", code: "♢5", suit: "D", rank: "5", value: 5 };
    const twistCostCard = { id: "twist-cost", code: "♣2", suit: "C", rank: "2", value: 2 };

    const brokenSoldier = {
      unitId: "soldier-1",
      kind: "一般兵",
      componentId: "character.soldier",
      state: "broken", // charge/drive 以外の状態
      cards: [],
      labels: [],
    };

    const state: any = {
      players: {
        p1: {
          name: "Player A",
          life: [],
          hand: [twistKeyCard, twistCostCard],
          field: [brokenSoldier],
          grave: [],
          fog: [],
        }
      }
    };

    const registry = new CommandRegistry();
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCard: twistKeyCard,
      targetComponent: brokenSoldier,
      actions: rulePackage.actions,
      components: rulePackage.components,
    };

    // F. twist.yaml は componentType: character のみ指定のため、charge/drive 以外でもリクエスト対象として妥当
    expect(() => registry.createRequest(twistAction, context)).not.toThrow();
  });

  it("should allow targeting character.bulwark component as a character (H)", () => {
    const twistAction = rulePackage.actions.find((a) => a.id === "action.twist")!;
    const twistKeyCard = { id: "twist-key", code: "♢5", suit: "D", rank: "5", value: 5 };
    const twistCostCard = { id: "twist-cost", code: "♣2", suit: "C", rank: "2", value: 2 };

    const bulwark = {
      unitId: "bulwark-1",
      kind: "防壁",
      componentId: "character.bulwark",
      state: "charge",
      cards: [],
      labels: [],
    };

    const state: any = {
      players: {
        p1: {
          name: "Player A",
          life: [],
          hand: [twistKeyCard, twistCostCard],
          field: [bulwark],
          grave: [],
          fog: [],
        }
      }
    };

    const registry = new CommandRegistry();
    const context: CommandContext = {
      state,
      playerKey: "p1",
      keyCard: twistKeyCard,
      targetComponent: bulwark,
      actions: rulePackage.actions,
      components: rulePackage.components,
    };

    // H. 防壁もキャラクター（character.bulwark）に含まれ、正常にツイスト対象にできること
    const req = registry.createRequest(twistAction, context);
    expect(req).toBeDefined();

    resolveTwist(registry, context, "drive");
    expect(bulwark.state).toBe("drive");
  });
});
