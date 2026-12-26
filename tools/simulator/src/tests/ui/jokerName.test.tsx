/** Joker を「JJoker」（マーク J と数字 Joker をつなげたもの）と書かないこと。画面は ★J、記録は ★Joker（#734） */
import { describe, it, expect } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { extraGame, act, clearField, putUnit, refresh, setHand, waiting } from "../rules-vnext/extraGame";
import { battle, game } from "./gameLogSupport";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { SCENARIO_HAND_ERROR_TEXTS } from "../../engine/regulation/PhysicalCardReservation";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { BattleRelationPresenter } from "../../ui/game/BattleRelationPresenter";
import { CardView } from "../../ui/game/CardView";
import { FogDetailPopover } from "../../ui/game/FogDetailPopover";
import { UnitCard } from "../../ui/game/UnitCard";
import { UnitDetailModal } from "../../ui/game/UnitDetailModal";
import { describeReplayedDecision } from "../../ui/replay/replayedDecisionLabel";

const JOKER = { id: "p1-c-JJoker", suit: "J", rank: "Joker" };
/** 出した文字と属性。札の ID（p1-c-JJoker）は、文ではないので除く */
const shown = (element: React.ReactElement) => {
  const html = renderToStaticMarkup(element).replace(/p[12]-c-JJoker/g, "ID");
  expect(html).not.toContain("JJoker");
  return html.replace(/<[^>]*>/g, "");
};

/** 2人とも、場に魔術士（Joker）と一般兵が1体ずついる */
function scene() {
  const session = extraGame(1, { p1: [], p2: [] });
  const me = session.state.turnPlayer, foe = me === "p1" ? "p2" : "p1";
  const units = [me, foe].map((key) => {
    clearField(session.state.players[key]);
    return [putUnit(session.state.players[key], "JJoker"), putUnit(session.state.players[key], "C5")];
  });
  setHand(session.state.players[me], ["S6", "H6", "D6", "C6"]);
  refresh(session);
  return { session, me, foe, units };
}

describe("画面の Joker は ★J", () => {
  it("行動を選ぶ画面の、対象の名前", () => {
    const { session, units } = scene();
    const request = waiting(session);
    const targeting = request.patterns.filter((p) => request.catalog.targetSelections[p.targetSelectionRef!]?.targetUnitId === units[1][0].unitId);
    expect(targeting.length).toBeGreaterThan(0);
    const texts = targeting.map((p) => shown(<DecisionPanel request={request} onSubmit={() => {}} initialActionRef={p.actionSelectionRef} initialCostRef={p.costPaymentRef} initialTargetRef={p.targetSelectionRef} />));
    expect(texts.join()).toMatch(/魔術士 ★J/);
    expect(texts.join()).not.toContain("Joker");
  });

  it("アタッカーとブロッカーを選ぶ画面の、兵士の名前", () => {
    const { session } = scene();
    act(session, { action: "action.attack" });
    const seen: string[] = [];
    for (let i = 0; i < 10 && seen.length < 2; i++) {
      const request = waiting(session), { catalog, patterns } = request;
      if (request.source.type === "EFFECT_RESOLUTION") {
        const observation = ObservationFactory.createObservation(session.state, request.playerId, { components: session.rulePackage.components });
        for (const map of [undefined, BattleRelationPresenter.buildPresentationMap(session.state, observation)]) {
          const text = shown(<DecisionPanel request={request} onSubmit={() => {}} battleRelationMap={map} />);
          expect(text).toContain("★J");
          expect([...(map?.values() ?? [])].flatMap((info) => [info.label, info.humanLabel]).join()).not.toContain("JJoker");
        }
        seen.push(request.playerId);
      }
      const all = patterns.findIndex((p) => catalog.effectSelections[p.effectSelectionRef!]?.selectedValues?.length === 2);
      session.submitDecision({ decisionId: request.decisionId, stateVersion: request.stateVersion, selectedPatternRef: Math.max(all, patterns.findIndex((p) => p.kind === "PASS"), 0) });
    }
    expect(seen).toHaveLength(2);
  });

  it("札、フォグ、ユニットの詳しい画面", () => {
    const fogs = [{ fogId: "f1", card: JOKER, bindings: { amount: 6, target: "u" }, ownerPlayerId: "p1" }, { fogId: "f2", card: { code: "S6+JJoker" }, bindings: { amount: -6, target: "u" }, ownerPlayerId: "p2" }];
    const unit = { unitId: "u", kind: "魔術士", componentId: "character.magician", state: "charge", face: "up", cards: [JOKER] };
    expect(renderToStaticMarkup(<CardView card={JOKER} />)).toContain('title="★J (id: p1-c-JJoker)"');
    expect(renderToStaticMarkup(<CardView card={{ id: "x", suit: "S", rank: "6" }} />)).toContain('title="S6 (id: x)"');
    expect(shown(<UnitCard unit={unit} fogs={fogs} />)).toMatch(/\[★J\].*\[♠6\+★J\]/);
    expect(shown(<UnitDetailModal isOpen onClose={() => {}} unit={unit} unitDisplayName="魔術士" isBulwark={false} isDrive={false} displaySize={6} showCardDetails isFaceDown={false} fogs={fogs} />)).toMatch(/\[★J\].*\[♠6\+★J\]/);
    shown(<FogDetailPopover playerKey="p1" playerName="Player A" fogs={fogs} onClose={() => {}} />);
  });

  it("墓地の一番上を選ぶ画面と、再生の「直前の判断」", () => {
    const { session, me } = scene();
    const player = session.state.players[me];
    const cards = [JOKER, { id: "p1-c-S9", suit: "S", rank: "9" }];
    player.grave.push(...cards.map((card, i) => ({ unitId: `g${i}`, kind: "ダメージ", cards: [card], labels: [] })));
    session.state.pendingGraveTopSelections = [{ playerId: me, candidateCardIds: cards.map((c) => c.id), reason: "MULTI_CARD_GRAVE_MOVE" }];
    const request = refresh(session);
    expect(request.catalog.effectSelections[0].summary).toContain("JJoker"); // エンジンの依頼の文は変えない（保存した対戦の再生で比べるため）
    expect(request.source.type).toBe("ZONE_TOP_SELECTION");
    expect(shown(<DecisionPanel request={request} onSubmit={() => {}} />)).toContain("★J");
    const labels = request.patterns.map((_, ref) => describeReplayedDecision({ entry: { response: { selectedPatternRef: ref } }, request } as any, me as "p1"));
    expect(labels).toEqual(["墓地TOPを選択: [★J]", "墓地TOPを選択: [♠9]"]);
  });
});

describe("記録とエラーの文の Joker は ★Joker", () => {
  it("2枚の兵士も、1枚ずつ書く", () => {
    const g = game({ p1: [], p2: [] });
    for (const p of [g.mine, g.theirs]) clearField(p);
    const attacker = putUnit(g.mine, "S6");
    attacker.cards.push(...putUnit(g.mine, "JJoker").cards);
    g.mine.field.pop();
    battle(g, [attacker], [undefined]);
    for (const lines of [g.log.both, g.log.p1, g.log.p2]) {
      expect(lines.join("\n")).toContain("[♠6+★Joker]");
      expect(lines.join("\n")).not.toContain("JJoker");
    }
  });

  it("札を選ぶ前の、正しくないときの文", () => {
    expect(SCENARIO_HAND_ERROR_TEXTS.notInDeck({ suit: "J", rank: "Joker" }, 0)).toBe("デッキ内に存在しないカードが指定されています: ★Joker");
    expect(SCENARIO_HAND_ERROR_TEXTS.notInDeck({ suit: "S", rank: "6" }, 0)).toBe("デッキ内に存在しないカードが指定されています: S6");
  });
});
