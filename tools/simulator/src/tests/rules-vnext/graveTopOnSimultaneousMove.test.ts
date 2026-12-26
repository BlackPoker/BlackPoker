import { describe, it, expect, beforeAll } from "vitest";
import * as path from "path";
import { loadRulePackageFromDirectory } from "../../engine/rules/RuleLoader";
import { RulePackage } from "../../domain/rules/RulePackage";
import { CommandRegistry } from "../../engine/rules/CommandRegistry";
import { MatchLogRecorder } from "../../engine/log/MatchLogRecorder";
import { GameSession } from "../../engine/session/GameSession";
import { CostResolver } from "../../engine/rules/CostResolver";

/**
 * 手札を捨てる効果と、コスト DD・SS・DL の支払いで、墓地の一番上を選ぶ（#718、#755）
 *
 * source/common/common-etc.rst「墓地の一番上のカードの扱い」:
 * 「複数のカードを同時に墓地へ移す場合は、移動するカードの中から任意の1枚を選んで一番上に置いて公開してください。」
 *
 * コストの2枚が同時に墓地へ行くことは、もりくまの回答（2026-12-24）。どのアクションでも同じなので、試験用のアクションで確かめる。
 */
describe("2枚以上を同時に墓地に移すと、一番上を選ぶ（#718）", () => {
  let base: RulePackage;

  beforeAll(async () => {
    base = await loadRulePackageFromDirectory(path.resolve(__dirname, "../../data/rules-vnext"));
  });

  const card = (id: string, rank: string, value: number) => ({ id, suit: "S", rank, value });
  const unit = (id: string, cards: any[], componentId = "character.soldier") => ({
    unitId: id, componentId, kind: "兵士", state: "charge", face: "up", cards, labels: ["攻撃", "防御"],
  });
  const createState = (hand: any[], field: any[] = []): any => {
    const player = (key: string) => ({
      name: key, hand: [] as any[], field: [] as any[], fog: [], trumps: [], grave: [] as any[],
      life: [card(`${key}-life1`, "2", 2), card(`${key}-life2`, "3", 3), card(`${key}-life3`, "4", 4)],
    });
    const players = { p1: player("p1"), p2: player("p2") };
    players.p1.hand = hand;
    players.p1.field = field;
    return {
      stateVersion: 1, turnCount: 1, turnPlayer: "p1", nonTurnPlayer: "p2", chancePlayer: "p1", focusPlayer: "p1",
      players, stage: { requests: [], history: [] }, requestBuffer: { requests: [], history: [] },
    };
  };
  const hand = (count: number) => Array.from({ length: count }, (_, i) => card(`h${i + 2}`, String(i + 2), i + 2));

  /** コストだけが違う、試験用のアクション。効果でライフを1枚墓地に移すので、解決したことが墓地で分かる */
  const withTestAction = (cost: string, speed: string): RulePackage => ({
    ...base,
    actions: [
      ...base.actions,
      {
        id: "action.test", name: "試験", type: "magic", cost,
        request: { trigger: "direct", speed, timing: "main" },
        effect: [{ dealDamage: { target: "opponent", amount: 1 } }],
      } as any,
    ],
  });

  const submit = (session: GameSession, pick: (q: any, p: any) => boolean): any => {
    const { request: q }: any = session.advance();
    const selectedPatternRef = q.patterns.findIndex((p: any) => pick(q, p));
    expect(selectedPatternRef).toBeGreaterThanOrEqual(0);
    return session.submitDecision({ decisionId: q.decisionId, stateVersion: q.stateVersion, selectedPatternRef });
  };
  const request = (session: GameSession, actionId: string) =>
    submit(session, (q, p) => q.catalog.actions[p.actionSelectionRef]?.actionId === actionId);
  const pass = (session: GameSession) => submit(session, (_q, p) => p.kind === "PASS");
  const choose = (session: GameSession, ids: string[]) =>
    submit(session, (q, p) => JSON.stringify(q.catalog.effectSelections[p.effectSelectionRef]?.selectedValues) === JSON.stringify(ids));
  const candidates = (step: any) => step.request.catalog.effectSelections.flatMap((s: any) => s.selectedValues);
  const expectAsksTop = (step: any, ids: string[]) => {
    expect(step.request.source).toMatchObject({ type: "ZONE_TOP_SELECTION", playerId: "p1", reason: "MULTI_CARD_GRAVE_MOVE" });
    expect(step.request.playerId).toBe("p1");
    expect(candidates(step)).toEqual(ids);
  };
  const graveCards = (session: GameSession) =>
    session.state.players.p1.grave.flatMap((g: any) => g.cards ?? [g]).map((c: any) => c.id);

  describe("エンドの7枚調整", () => {
    const end = (count: number) => {
      const session = new GameSession(createState(hand(count)), base);
      request(session, "action.end");
      pass(session);
      pass(session);
      return session;
    };

    it("2枚捨てると、捨てた2枚から選び、選んだ後にターンが終わる", () => {
      const session = end(9);
      expectAsksTop(choose(session, ["h2", "h4"]), ["h2", "h4"]);
      expect(session.state.turnPlayer).toBe("p1");

      choose(session, ["h2"]);

      expect(session.state.players.p1.graveTopCardId).toBe("h2");
      expect(graveCards(session)).toEqual(["h2", "h4"]);
      expect(session.state.players.p1.hand).toHaveLength(7);
      expect(session.state.turnPlayer).toBe("p2");
    });

    it("1枚だけなら、選ばずにそのカードが一番上になる", () => {
      const session = end(8);
      const step = choose(session, ["h3"]);
      expect(step.request.source.type).toBe("ACTION_REQUEST");
      expect(session.state.players.p1.graveTopCardId).toBe("h3");
      expect(session.state.turnPlayer).toBe("p2");
    });
  });

  describe("コストの支払い", () => {
    const armed = () => [unit("u1", [card("a1", "5", 5), card("a2", "6", 6)]), unit("u2", [card("b1", "7", 7)])];

    it("DD：払ったときに2枚から選ぶ。選んだ後に、チャンスが続く", () => {
      const session = new GameSession(createState(hand(2)), withTestAction("DD", "normal"));
      expectAsksTop(request(session, "action.test"), ["h2", "h3"]);
      expect(session.state.stage.requests).toHaveLength(1);

      const step = choose(session, ["h2"]);

      expect(session.state.players.p1.graveTopCardId).toBe("h2");
      expect(step.request).toMatchObject({ playerId: "p1", source: { type: "ACTION_REQUEST" } });
      expect(session.state.focusPlayer).toBe("p1");
      expect(session.state.players.p2.life).toHaveLength(3);
      pass(session);
      pass(session);
      expect(session.state.players.p2.life).toHaveLength(2);
    });

    it("DD の即時アクション：効果より先に選ぶ（途中で保存しても同じ）", () => {
      const session = new GameSession(createState(hand(2)), withTestAction("DD", "immediate"));
      expectAsksTop(request(session, "action.test"), ["h2", "h3"]);
      expect(session.state.players.p2.life).toHaveLength(3);

      const restored = GameSession.fromSnapshot(session.createSnapshot(), withTestAction("DD", "immediate"));
      for (const target of [session, restored]) {
        choose(target, ["h3"]);
        expect(target.state.players.p1.graveTopCardId).toBe("h3");
        expect(target.state.players.p2.life).toHaveLength(2);
      }
    });

    it("SS：2体のカード全部から選ぶ", () => {
      const session = new GameSession(createState([], armed()), withTestAction("SS", "normal"));
      expectAsksTop(request(session, "action.test"), ["a1", "a2", "b1"]);
      choose(session, ["a1"]);
      expect(session.state.players.p1.graveTopCardId).toBe("a1");
      expect(session.state.players.p1.field).toEqual([]);
    });

    it.each(["normal", "immediate"])("DL（%s）：手札の札とライフの札から選ぶ。効果より先に選ぶ", (speed) => {
      const session = new GameSession(createState(hand(1)), withTestAction("DL", speed));
      expectAsksTop(request(session, "action.test"), ["h2", "p1-life1"]);
      expect(session.state.players.p2.life).toHaveLength(3);
      choose(session, ["h2"]);
      expect([session.state.players.p1.graveTopCardId, graveCards(session)]).toEqual(["h2", ["h2", "p1-life1"]]);
      expect(session.state.players.p2.life).toHaveLength(speed === "normal" ? 3 : 2);
    });

    it.each([["D", "h2"], ["L", "p1-life1"], ["BL", "p1-life1"], ["BD", "h2"]])("%s：墓地へ行くのは1枚なので、選ばずに一番上になる", (cost, top) => {
      const session = new GameSession(createState(hand(1), [{ ...unit("wall", [card("w1", "9", 9)], "character.bulwark"), kind: "防壁", face: "down" }]), withTestAction(cost, "normal"));
      expect(request(session, "action.test").request.source.type).toBe("ACTION_REQUEST");
      expect([session.state.players.p1.graveTopCardId, graveCards(session)]).toEqual([top, [top]]);
    });

    it("DL の出来事は、2枚とも墓地へ移してから起こす。手札を捨てた数は、D の枚数だけ", () => {
      const state = createState(hand(1));
      const seen: any[] = [];
      const dispatchEvent = ({ type, payload }: any) => seen.push([type, payload.card?.id ?? payload.count, payload.fromZone, payload.cause, graveCount()]);
      const graveCount = () => state.players.p1.grave.length;
      new CostResolver().pay("DL", { state, playerKey: "p1", components: base.components }, { dispatchEvent });
      expect(seen).toEqual([
        ["cardMoved", "h2", "hand", { type: "cost", symbol: "D" }, 2],
        ["handDiscarded", 1, undefined, { type: "cost" }, 2],
        ["cardMoved", "p1-life1", "life", { type: "cost", symbol: "L" }, 2],
      ]);
    });

    it("墓地に移した記録は、1枚ずつ、コストとして残る", () => {
      const session = new GameSession(createState(hand(2), armed()), withTestAction("DDSS", "normal"));
      request(session, "action.test");
      const moved = session.getMatchLog().events.filter((e: any) => e.type === "card.moved" && e.to.zone === "grave") as any[];
      expect(moved.map((e) => [e.cardId, e.from.zone, e.cause.type])).toEqual([
        ["h2", "hand", "cost"], ["h3", "hand", "cost"],
        ["a1", "field", "cost"], ["a2", "field", "cost"], ["b1", "field", "cost"],
      ]);
    });

    it("支払い方を選ばずに払うとき（pay）も、同じように選ぶ", () => {
      const state = createState(hand(3), armed());
      const registry = new CommandRegistry();
      registry.logRecorder = new MatchLogRecorder({ matchId: "pay" });
      registry.createRequest(withTestAction("DD", "normal").actions.find((a) => a.id === "action.test")!, {
        state, playerKey: "p1", actions: base.actions, components: base.components,
      });
      expect(state.pendingGraveTopSelections).toEqual([
        { playerId: "p1", candidateCardIds: ["h2", "h3"], previousTopCardId: undefined, reason: "MULTI_CARD_GRAVE_MOVE" },
      ]);
      expect(state.players.p1.hand.map((c: any) => c.id)).toEqual(["h4"]);
    });
  });
});
