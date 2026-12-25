import { describe, it, expect } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TestRenderer from "react-test-renderer";
import { act as playAct, clearField, extraGame, passAll, putUnit, refresh, setHand, settle, submit, waiting } from "../rules-vnext/extraGame";
import { allCardIds, idsIn, visibleCardIds, withOtherHiddenCards } from "../decision/hiddenIdLeak";
import { extraRules } from "../rules-vnext/extraGame";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { hideUnitIds } from "../../engine/decision/hiddenNames";
import { BattleRelationPresenter } from "../../ui/game/BattleRelationPresenter";
import { PlayerObservationPresenter } from "../../ui/game/PlayerObservationPresenter";
import { PlayerBoard } from "../../ui/game/PlayerBoard";
import { StagePanel } from "../../ui/game/StagePanel";
import { FogDetailPopover } from "../../ui/game/FogDetailPopover";
import { describeTrump } from "../../ui/game/TrumpPresenter";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { GameSession } from "../../engine/session/GameSession";

/** 対戦の画面と再生の画面が、盤面に渡しているもの */
function screen(session: GameSession, viewer: string) {
  const observation = ObservationFactory.createObservation(session.state, viewer, { components: extraRules.components });
  return {
    observation,
    fogs: observation.players.flatMap((p) => p.fog),
    relations: BattleRelationPresenter.buildPresentationMap(session.state, observation),
    requests: hideUnitIds(session.state.stage.requests as any[], session.state, viewer),
  };
}

function board(session: GameSession, viewer: string, owner: string, extra: object = {}) {
  const { observation, fogs, relations } = screen(session, viewer);
  const viewModel = PlayerObservationPresenter.buildPlayerViewModel(owner, observation, session.state, viewer);
  return <PlayerBoard playerKey={owner} viewModel={viewModel} allPlayersFog={fogs} battleRelationMap={relations} {...extra} />;
}

const html = (session: GameSession, viewer: string, owner: string) => renderToStaticMarkup(board(session, viewer, owner));
const text = (markup: string) => markup.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");
/** 切札の列だけの文 */
const trumpText = (session: GameSession, viewer: string, owner: string) => {
  const root = TestRenderer.create(board(session, viewer, owner) as any).root;
  return root.findAll((n) => typeof n.type === "string" && String(n.props["data-testid"] ?? "").startsWith("trump-card-"))
    .map((n) => text(renderToStaticMarkup(React.createElement("i", null, toElement(n)))).replace(/^\||\|$/g, ""));
};
/** 試験の描画の節を、もう一度 HTML にできる形に戻す */
function toElement(node: any): any {
  if (typeof node === "string") return node;
  const { ref: _ref, onClick: _onClick, children: _children, ...props } = node.props;
  if (typeof node.type !== "string") return node.children.map(toElement);
  return React.createElement(node.type, props, ...node.children.map(toElement));
}

const ORDERS = { p1: ["SA", "-C9"], p2: ["C9", "-SA"] } as const;

describe("盤面の切札（#734 段2）", () => {
  it("表切札は、だれが見ても名前とカードが出る", () => {
    const session = extraGame(1, ORDERS);
    for (const viewer of ["p1", "p2"]) {
      expect(trumpText(session, viewer, "p1")[0]).toContain("革命");
      expect(trumpText(session, viewer, "p1")[0]).toMatch(/♠\|A/);
      expect(trumpText(session, viewer, "p2")[0]).toContain("要塞");
      expect(trumpText(session, viewer, "p2")[0]).toMatch(/♣\|9/);
    }
  });

  it("自分の裏切札は、伏せた見た目で、中身と、表にしたときの名前も出る", () => {
    const session = extraGame(1, ORDERS);
    const own = trumpText(session, "p1", "p1")[1];
    expect(own).toContain("裏切札");
    expect(own).toMatch(/♣\|9/);
    expect(own).toContain("表にすると 要塞");
    expect(html(session, "p1", "p1")).toMatch(/data-face="down"[^>]*aria-label="裏切札 ♣9 表にすると 要塞"/);
  });

  it("相手の裏切札は「裏切札」とだけ出る。属性にも、ほかのことは出ない", () => {
    const session = extraGame(1, ORDERS);
    for (const [viewer, owner] of [["p1", "p2"], ["p2", "p1"]]) {
      expect(trumpText(session, viewer, owner)[1]).toBe("裏切札|BP");
      expect(html(session, viewer, owner)).toMatch(/data-face="down" aria-label="裏切札"/);
    }
  });

  it("相手の見えない札を別の札に入れ替えても、盤面もステージも変わらない（両方の席）", () => {
    const session = extraGame(1, { p1: ["-SA", "-C9"], p2: ["-C9", "-SA"] });
    for (const viewer of ["p1", "p2"]) {
      const foe = viewer === "p1" ? "p2" : "p1";
      const { copy } = withOtherHiddenCards(session, viewer);
      expect(html(copy, viewer, foe)).toBe(html(session, viewer, foe));
      const secrets = [...allCardIds(session.state)].filter((id) => !visibleCardIds(session.state, viewer).has(id));
      expect(idsIn(html(session, viewer, foe), secrets)).toEqual([]);
      // React の key や、画面の部品に渡すものにも出さない
      const { observation, relations } = screen(session, viewer);
      const viewModel = PlayerObservationPresenter.buildPlayerViewModel(foe, observation, session.state, viewer as any);
      expect(idsIn([viewModel, [...relations]], [...secrets, ...session.state.players[foe].trumps.map((t: any) => t.unitId)])).toEqual([]);
    }
  });

  it("クローズのフォグが、付いた切札に、名前と札で出る。相手にも見える", () => {
    const session = extraGame(1, ORDERS);
    const me = session.state.turnPlayer, foe = me === "p1" ? "p2" : "p1";
    setHand(session.state.players[me], ["HQ", "H3"]);
    refresh(session);
    playAct(session, { action: "action.close", target: session.state.players[foe].trumps[0].unitId });
    passAll(session);
    for (const viewer of ["p1", "p2"]) {
      const closed = trumpText(session, viewer, foe)[0];
      expect(closed).toContain("裏切札");
      expect(closed).toMatch(/クローズ\|♥\|Q/);
      expect(html(session, viewer, foe)).toContain("このターンが終わるまで表向きにできない");
    }
  });

  it("フォグの一覧には、だれの切札が対象かも出る（2人とも裏切札を持つので）", () => {
    const session = extraGame(1, ORDERS);
    const me = session.state.turnPlayer, foe = me === "p1" ? "p2" : "p1";
    setHand(session.state.players[me], ["HQ", "H3"]);
    refresh(session);
    playAct(session, { action: "action.close", target: session.state.players[foe].trumps[0].unitId });
    passAll(session);
    for (const viewer of ["p1", "p2"]) {
      const { fogs, relations } = screen(session, viewer);
      const shown = text(renderToStaticMarkup(<FogDetailPopover playerKey={me} playerName="" fogs={fogs} unitNumberMap={relations} onClose={() => {}} />));
      expect(shown).toContain(`${foe === "p1" ? "Player A" : "Player B"} の 裏切札`);
      expect(/革命|要塞/.test(shown)).toBe(false); // 名前は、持ち主の画面でも、伏せた札として書く
    }
  });

  it("切札をタップすると、能力の文が出る。選ぶときは、印が付いてタップで選べる", () => {
    const session = extraGame(1, ORDERS);
    const [open] = session.state.players.p1.trumps;
    const renderer = TestRenderer.create(board(session, "p1", "p1") as any);
    const card = (r: any) => r.root.findByProps({ "data-testid": "trump-card-0" });
    TestRenderer.act(() => card(renderer).props.onClick());
    const detail = JSON.stringify(renderer.toJSON());
    expect(detail).toContain("自分の兵士は <革命ドロー> を持つ"); // 切札の能力（公式の trumpAbility）
    expect(detail).toContain("革命ドロー");
    expect(detail).toContain("ライフの一番上からカードを1枚引き、手札に加える。");

    const clicked: string[] = [];
    const markers = new Map([[open.unitId, { badge: "③", isSelected: true }]]);
    const marked = TestRenderer.create(board(session, "p1", "p1", { unitSelectionMarkers: markers, onUnitClick: (id: string) => clicked.push(id) }) as any);
    // 印は、名前に重ならないように、名前の後の、札の絵の枠に入れてある（#752）
    expect(card(marked).findAll((n: any) => n.type === "span" && n.children.join("") === "③✓")).toHaveLength(1);
    TestRenderer.act(() => card(marked).props.onClick());
    expect(clicked).toEqual([open.unitId]);
  });

  it("能力のない切札の詳細には、使えるアクションだけが出る。「蘇生：なし」とは書かない", () => {
    const session = extraGame(1, { p1: ["S5", "D5"], p2: [] });
    const { trumps } = ObservationFactory.createObservation(session.state, "p1", { components: session.rulePackage.components }).players.find((p) => p.playerId === "p1")!;
    expect(trumps.map((t) => describeTrump(t).rules.map((r) => r.name))).toEqual([["蘇生"], ["喪失", "虚脱"]]);
    expect(describeTrump(trumps[0]).rules[0].text).toContain("自分の墓地にある♠のカードを1枚選ぶ。");
  });

  it("切札がなければ、切札の列は出ない", () => {
    const session = extraGame(1, { p1: [], p2: [] });
    expect(html(session, "p1", "p1")).not.toContain("切札");
    expect(html(session, "p1", "p1")).not.toContain("player-board-trumps");
  });
});

describe("切札を選ぶ画面（#734 段2）", () => {
  const panel = (request: any, props: object = {}) => <DecisionPanel request={request} onSubmit={() => {}} {...props} />;
  const choose = (root: any, label: string) => {
    const button = root.findAll((n: any) => n.type === "button" && text(renderToStaticMarkup(toElement(n))).replace(/\|/g, "").includes(label))[0];
    if (!button) throw new Error(`ボタンがない: ${label}`);
    TestRenderer.act(() => button.props.onClick());
  };

  it("オープン：どの裏切札を表にするかを、盤面の印とタップで選べる", () => {
    const session = extraGame(1, { p1: ["-SA", "-C9"], p2: ["-SA", "-C9"] });
    const me = session.state.turnPlayer;
    setHand(session.state.players[me], ["H2", "H3"]);
    refresh(session);
    playAct(session, { action: "action.quickOpen" });
    submit(session, 0); // 捨てた2枚のうち、どちらを一番上にするか
    const request = waiting(session);
    const ids = session.state.players[me].trumps.map((t: any) => t.unitId);

    let markers = new Map<string, any>();
    const onSelectionMarkersChange = (m: Map<string, any>) => (markers = m);
    let renderer: any;
    TestRenderer.act(() => void (renderer = TestRenderer.create(panel(request, { onSelectionMarkersChange }) as any)));
    const shown = text(renderToStaticMarkup(panel(request) as any)).replace(/\|/g, "");
    expect(shown).toContain("切札を選択");
    expect(shown).toMatch(/の 裏切札 ♠A（表にすると 革命）/);
    expect(shown).toMatch(/の 裏切札 ♣9（表にすると 要塞）/);
    expect([...markers.keys()].sort()).toEqual([...ids].sort());

    TestRenderer.act(() => renderer.update(panel(request, { onSelectionMarkersChange, lastBoardUnitClick: { unitId: ids[1], seq: 1 } })));
    expect(markers.get(ids[1])).toMatchObject({ isSelected: true });
    expect(markers.get(ids[0])).toMatchObject({ isSelected: false });
  });

  it("一覧に「切札操作」とコスト DD が出て、対象にはどちらのどの切札かが出る", () => {
    const session = extraGame(1, { p1: ["SA", "-C9"], p2: ["C9", "-SA"] });
    const me = session.state.turnPlayer;
    setHand(session.state.players[me], ["H2", "H3", "HQ"]);
    const request = refresh(session);
    let renderer: any;
    TestRenderer.act(() => void (renderer = TestRenderer.create(panel(request) as any)));
    const buttons = renderer.root.findAll((n: any) => n.type === "button").map((n: any) => text(renderToStaticMarkup(toElement(n))).replace(/\|/g, ""));
    expect(buttons.find((b: string) => b.startsWith("クイックオープン"))).toMatch(/切札操作.*Cost: DD/);
    // 今までの形式にもあるアクションの一覧は、変わらない
    expect(buttons.find((b: string) => b.startsWith("アップ"))).toBe("アップ[quick] Cost: D");
    expect(buttons.find((b: string) => b.startsWith("アタック"))).toBe("アタック[main] ");

    choose(renderer.root, "クローズ");
    choose(renderer.root, "手札 ♥2 破棄");
    choose(renderer.root, "Player A の 革命");
    expect(JSON.stringify(renderer.toJSON())).toContain("Player B の 要塞");
  });

  it("ステージには、対象の切札が、だれのどの切札かで出る。裏になった後も「盤面に存在しません」にならない", () => {
    const session = extraGame(1, ORDERS);
    const me = session.state.turnPlayer, foe = me === "p1" ? "p2" : "p1";
    const target = session.state.players[foe].trumps[0];
    setHand(session.state.players[me], ["HQ", "H3"]);
    refresh(session);
    playAct(session, { action: "action.close", target: target.unitId });
    settle(session);
    const stage = (viewer: string) => {
      const { requests, relations } = screen(session, viewer);
      return text(renderToStaticMarkup(<StagePanel requests={requests} battleRelationMap={relations} viewerPlayerId={viewer} />)).replace(/\|/g, "");
    };
    expect(stage(me)).toMatch(/Target:相手 (革命|要塞) (♠A|♣9)/);
    expect(stage(foe)).toMatch(/Target:自分 (革命|要塞) (♠A|♣9)/);
    target.face = "down";
    expect(stage(me)).toMatch(/Target:相手 裏切札$|Target:相手 裏切札[^ ]/);
    expect(stage(me)).not.toMatch(/相手 裏切札 [♠♣]/);
  });
});
