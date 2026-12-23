import { describe, it, expect } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TestRenderer from "react-test-renderer";
import { act, clearField, extraGame, findPattern, isActionRequest, putUnit, refresh, setHand, submit, waiting } from "../rules-vnext/extraGame";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { GameSession } from "../../engine/session/GameSession";
import { stageRequestsFor } from "../../engine/session/playtest/waitingRequest";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { BattleRelationPresenter } from "../../ui/game/BattleRelationPresenter";
import { FogDetailPopover } from "../../ui/game/FogDetailPopover";
import { StagePanel } from "../../ui/game/StagePanel";

const plain = (element: React.ReactElement) => renderToStaticMarkup(element).replace(/<[^>]*>/g, "");
const game = () => {
  const session = extraGame(1, { p1: [], p2: [] });
  const me = session.state.turnPlayer, foe = me === "p1" ? "p2" : "p1";
  return { session, me, foe, mine: session.state.players[me], theirs: session.state.players[foe] };
};
const pass = (session: GameSession) => submit(session, waiting(session).patterns.findIndex((p) => p.kind === "PASS"));
/** このアクションを選んだところの操作パネル。コストは、1つ目を選んでおく */
const panel = (session: GameSession, action: string) => {
  const request = waiting(session);
  const p = request.patterns[findPattern(request, { action })];
  return plain(<DecisionPanel request={request} onSubmit={() => {}} initialActionRef={p.actionSelectionRef} initialCostRef={p.costPaymentRef} />);
};

describe("画面の不具合（#734、実装計画の順7）", () => {
  it("必ず要るキーカードの見出しに「任意」と書かない", () => {
    const { session, mine } = game();
    setHand(mine, ["S2", "S3", "H2"]);
    refresh(session);
    const shown = panel(session, "action.down");
    expect(shown).toContain("2. キーカード");
    expect(shown).not.toContain("任意");
  });

  it("対象にするリクエストの番号を、ステージの表示と同じ書き方にする。依頼のほうの文は変えない", () => {
    const { session, mine, theirs } = game();
    clearField(theirs);
    const target = putUnit(theirs, "C2").unitId;
    const [s2, s3, h2, h3] = setHand(mine, ["S2", "S3", "H2", "H3"]);
    setHand(theirs, ["C9", "D2"]);
    refresh(session);
    act(session, { action: "action.down", target, key: s2.id, discard: h2.id });
    act(session, { action: "action.down", target, key: s3.id, discard: h3.id });
    pass(session);
    const labels = waiting(session).catalog.targetSelections.filter((t) => t.targetType === "request").map((t) => t.secondaryLabel);
    expect(labels.join()).toMatch(/Stage TOP \[req-\d+\]/);
    const shown = panel(session, "action.counter");
    expect(shown).toContain("STAGE TOP");
    expect(shown).toContain("STAGE #1");
    expect(shown).not.toMatch(/\[req-/);
    // ステージのほうの表示
    const stage = plain(<StagePanel requests={session.state.stage.requests} />);
    expect(stage).toMatch(/TOP.*STAGE #1/);
  });

  it("コスト S：場の札も書いて、どれを墓地へ送るか見分けられるようにする。防壁の札は、払う人が選ぶときだけで、払った後の表示には書かない", () => {
    const field = ["H6", "C7", "D10", "HQ", "-S9", "-C4"], names = ["一般兵 ♥6", "一般兵 ♣7", "一般兵 ♦10", "英雄 ♥Q", "防壁① ♠9", "防壁② ♣4"];
    names.forEach((label, chosen) => {
      const name = label.replace(/(防壁.).*/, "$1");
      const { session, me, mine } = game();
      clearField(mine);
      const units = field.map((spec) => putUnit(mine, spec));
      setHand(mine, ["JJoker"]);
      // レア召喚は、ライフが9枚以下のときだけできる
      mine.grave.push(...mine.life.splice(9).map((card: any, i: number) => ({ unitId: `test-grave-${i}`, kind: "ダメージ", cards: [card], labels: [] })));
      mine.graveTopCardId = mine.grave.at(-1).cards[0].id;
      refresh(session);
      const request = waiting(session);
      const index = request.patterns.findIndex((p, i) => i >= findPattern(request, { action: "action.rareSummon" }) && request.catalog.costPayments[p.costPaymentRef!]?.sacrificedUnitIds?.[0] === units[chosen].unitId);
      const { actionSelectionRef, costPaymentRef } = request.patterns[index];
      const shown = plain(<DecisionPanel request={request} onSubmit={() => {}} initialActionRef={actionSelectionRef} initialCostRef={costPaymentRef} />);
      expect([...shown.split("3. コスト支払い")[1].matchAll(/\$S \((.*?) 墓地\)/g)].map((m) => m[1])).toEqual(names);
      expect(shown.split("3. コスト支払い")[0]).toContain(`Cost:$S (${label} 墓地)`); // 選んだものの表示
      // 払った後は、相手にも見える所（ステージ）に出る
      submit(session, index);
      for (const viewer of ["p1", "p2"] as const) {
        const html = renderToStaticMarkup(<StagePanel requests={stageRequestsFor(session.state, viewer)} viewerPlayerId={viewer} />);
        expect(html.replace(/<[^>]*>/g, "")).toContain(`Cost: $S (${name} 墓地)`);
        if (viewer !== me) expect(html).not.toMatch(/S9|C4|[♠♣](<[^>]*>)*[94]/);
      }
      // 保存した対戦と比べる盤面には、札の名前を足さない
      expect(session.state.stage.requests[0].paidCostSummary).toBe(`$S (${name.split(" ")[0]} 墓地)`);
    });
  });

  it("ステージの Key 欄の Joker を ★J と書く", () => {
    const joker = { id: "x", suit: "J", rank: "Joker" };
    expect(plain(<StagePanel requests={[{ id: "req-1", controller: "p1", action: { name: "魔術士召喚" }, keyCards: [joker, { id: "y", suit: "H", rank: "10" }] }]} />)).toMatch(/Key:★J, ♥10/);
  });

  it("アタックで0体のまま決められるときは、1ターンに1回の分を使うことを書く。1体選ぶと消える", () => {
    const { session, mine } = game();
    clearField(mine);
    putUnit(mine, "S5");
    refresh(session);
    act(session, { action: "action.attack" });
    while (isActionRequest(session)) pass(session);
    const request = waiting(session);
    const relations = BattleRelationPresenter.buildPresentationMap(session.state, request.observation);
    let view!: TestRenderer.ReactTestRenderer;
    TestRenderer.act(() => { view = TestRenderer.create(<DecisionPanel request={request} onSubmit={() => {}} battleRelationMap={relations} /> as any); });
    const warning = () => view.root.findAll((n) => n.props["data-testid"] === "empty-selection-warning").flatMap((n) => n.children).join("");
    expect(warning()).toBe("0体のまま決定すると、だれも選ばずに「アタック」を解決します。1ターンに1回までなので、このターンはもう使えません。");
    TestRenderer.act(() => view.root.findAll((n) => String(n.props["data-testid"] ?? "").startsWith("attacker-unit-btn-"))[0].props.onClick());
    expect(warning()).toBe("");
  });

  describe("フォグの詳細", () => {
    const fog = (over: object) => ({ fogId: "f", ownerPlayerId: "p1", bindings: {}, ...over });
    const card = (suit: string, rank: string) => ({ id: suit + rank, suit, rank, visibility: "KNOWN" });
    const popover = (fogs: object[], over: object = {}) => plain(<FogDetailPopover playerKey="p1" playerName="Player A" fogs={fogs} unitNumberMap={new Map()} onClose={() => {}} {...over} />);

    it("名前はルールの定義から引き、札は全部出す", () => {
      const force = fog({ componentId: "fog.force", bindings: { target: "self.soldiers", amount: 11 }, card: card("H", "3"), cards: [card("H", "3"), card("D", "8")] });
      const shown = popover([force]);
      expect(shown).toContain("フォース");
      expect(shown).not.toContain("アップ");
      expect(shown).toMatch(/♥3\+♦8/);
      expect(shown).toContain("SIZE +11");
      expect(popover([fog({ componentId: "fog.down", bindings: { target: "x", amount: -3 }, card: card("S", "3") })])).toContain("↓ ダウン");
    });

    it("相手のフォグの「自分」は、だれのことかを書く。自分のフォグは今までどおり", () => {
      const force = fog({ componentId: "fog.force", bindings: { target: "self.soldiers", amount: 1 } });
      expect(popover([force], { isViewer: true })).toContain("自分の兵士全て");
      const foe = popover([force], { isViewer: false });
      expect(foe).toContain("Player A の兵士全て");
      expect(foe).not.toContain("自分");
    });

    it("サイズを変えないフォグに SIZE +0 と書かない", () => {
      const shown = popover([fog({ componentId: "fog.closeFog", bindings: { target: "t" }, card: card("H", "Q") })], { unitNumberMap: new Map([["t", { badge: "③", label: "③ 裏切札" }]]) });
      expect(shown).toContain("クローズ");
      expect(shown).toContain("③ 裏切札");
      expect(shown).not.toContain("SIZE");
    });

    it("対象が場を離れていたら、そう書く（観測の付け替えた ID は出さない）", () => {
      const { session, me, mine } = game();
      mine.fog = [{ fogId: "fog-1", componentId: "fog.up", ownerPlayerId: me, bindings: { target: "gone", amount: 2 }, card: card("H", "2") }];
      const fogs = ObservationFactory.createObservation(session.state, me).players.find((p) => p.playerId === me)!.fog;
      const shown = popover(fogs as object[]);
      expect(shown).toContain("場を離れたユニット");
      expect(shown).not.toMatch(/#/);
    });
  });
});
