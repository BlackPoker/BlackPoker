/** デスクトップの盤面。実際の対戦のように、公式の配置図どおりにトランプを並べた卓（#740） */
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TestRenderer, { act } from "react-test-renderer";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { hideUnitIds } from "../../engine/decision/hiddenNames";
import type { GameSession } from "../../engine/session/GameSession";
import { BattleRelationPresenter } from "../../ui/game/BattleRelationPresenter";
import { MobileHeaderMenu } from "../../ui/game/MobileHeaderMenu";
import { ReplayViewerModal } from "../../ui/replay/ReplayViewerModal";
import { PlayerBoard } from "../../ui/game/PlayerBoard";
import { PlayerObservationPresenter } from "../../ui/game/PlayerObservationPresenter";
import { StagePanel } from "../../ui/game/StagePanel";
import { UnitDetailModal } from "../../ui/game/UnitDetailModal";
import { MatchSetupScreen } from "../../ui/playtest/MatchSetupScreen";
import { validateAndNormalizePreferences } from "../../ui/preferences/PlaytestUserPreferences";
import { linkPath, TableArrows } from "../../ui/table/TableArrows";
import { TableBoard, tableLinks } from "../../ui/table/TableBoard";
import { CARD_HEIGHT, fanCards, fogAngle, handPlacedTilt, handRoom, PACK, pileLayers, RARE, rowScale, rowWidth, sideRooms, stackStep, TABLE_WIDTH, unitWidth } from "../../ui/table/tableLayout";
import { allCardIds, idsIn, visibleCardIds, withOtherHiddenCards } from "../decision/hiddenIdLeak";
import { openPlaytest, useStoppedClock } from "../fixtures/extraOpening/playtestScreen";
import { act as playAct, arm, board, extraGame, extraRules, fog, passAll, refresh, setGrave, setHand, takeCard, unitOf } from "../rules-vnext/extraGame";

/** 対戦の画面が、卓に渡しているもの */
function table(session: GameSession, viewer: string, extra: object = {}) {
  const observation = ObservationFactory.createObservation(session.state, viewer, { components: extraRules.components });
  const side = (owner: string) => PlayerObservationPresenter.buildPlayerViewModel(owner, observation, session.state, viewer as any);
  return (
    <TableBoard
      top={side(viewer === "p1" ? "p2" : "p1")}
      bottom={side(viewer)}
      hasTrumpZone
      allPlayersFog={observation.players.flatMap((p) => p.fog)}
      requests={hideUnitIds(session.state.stage.requests as any[], session.state, viewer)}
      battleRelationMap={BattleRelationPresenter.buildPresentationMap(session.state, observation)}
      {...extra}
    />
  );
}
const html = (session: GameSession, viewer: string, extra?: object) => renderToStaticMarkup(table(session, viewer, extra));
const render = (session: GameSession, viewer: string, extra?: object) => {
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => void (renderer = TestRenderer.create(table(session, viewer, extra))));
  return renderer;
};
const byId = (root: TestRenderer.ReactTestInstance, id: string) => root.findAll((n) => typeof n.type === "string" && n.props["data-testid"] === id);
/** 部品の中の札。表なら「♠6」、裏なら「裏」 */
const cardsOf = (node: TestRenderer.ReactTestInstance) =>
  node.findAll((n) => n.type === "svg" && n.props["data-face"]).map((n) => (n.props["data-face"] === "up" ? n.props["aria-label"] : "裏"));
const textOf = (node: TestRenderer.ReactTestInstance | string): string => (typeof node === "string" ? node : node.children.map((c) => textOf(c as any)).join(""));
/** 卓の長さ（calc(var(--c) * 1.4)）を、カードの幅を1とした数にする */
const cardLengths = (css: string): number => parseFloat(/\* (.*)\)$/.exec(css)![1]);
const click = (node: TestRenderer.ReactTestInstance) => act(() => node.props.onClick({ stopPropagation: () => {}, currentTarget: { blur: () => {} } }));

describe("置き方の計算", () => {
  it("手札は、何枚でも使える幅に収まり、どの札も左の角が見える", () => {
    for (const fieldRight of [1.45, 2.11]) {
      for (const bulwarks of [0, 2, 5]) {
        const room = handRoom(bulwarks, fieldRight);
        for (let count = 1; count <= 25; count++) {
          const fan = fanCards(count, room);
          expect(fan).toHaveLength(count);
          expect(fan[count - 1].x + 1).toBeLessThanOrEqual(room + 1e-9);
          for (let i = 1; i < count; i++) expect(fan[i].x).toBeGreaterThan(fan[i - 1].x);
        }
      }
    }
    // 上限の7枚なら、角の数字とマーク（カードの幅の4分の1）が隠れない
    expect(fanCards(7, handRoom(9, 2.11))[1].x).toBeGreaterThan(0.25);
  });

  it("場の列は、切札、パック、フォグ、手札の置き場所と重ならない幅に縮む", () => {
    for (const hasTrumpZone of [true, false]) for (const hasPack of [true, false]) for (const fogCount of [0, 1, 3, 8]) {
      const rooms = sideRooms({ hasTrumpZone, hasPack, fogCount });
      expect(rooms.soldiers).toBeGreaterThan(3);
      expect(rooms.fieldRight + rooms.soldiers + rooms.fogLeft).toBeLessThan(TABLE_WIDTH);
      expect(rooms.fieldRight + rooms.bulwarks + handRoom(rooms.bulwarks, rooms.fieldRight)).toBeLessThan(TABLE_WIDTH);
    }
    const wide = rowWidth(Array.from({ length: 12 }, () => unitWidth(1, true)));
    expect(wide * rowScale(wide, 6)).toBeCloseTo(6);
    expect(rowScale(3, 6)).toBe(1); // 収まるなら、そのままの大きさ
  });

  it("ドライブ状態は横向きの幅をとる。重ねた札は、枚数が増えてもはみ出さない", () => {
    expect(unitWidth(1, false)).toBe(1);
    expect(unitWidth(1, true)).toBe(CARD_HEIGHT);
    expect(unitWidth(13, false)).toBeLessThanOrEqual(1.54 + 1e-9);
    expect(stackStep(13)).toBeGreaterThan(0);
  });

  it("山札の厚みは、知らされていない枚数を伝えない", () => {
    expect(pileLayers(undefined)).toBe(5);
    expect(pileLayers(40)).toBeGreaterThan(pileLayers(4));
  });

  it("フォグは対象の方へ傾け、対象を取らないものは傾けない。手で置いた傾きは、描き直しても変わらない", () => {
    expect(fogAngle("none")).toBe(0);
    expect(fogAngle("own")).not.toBe(fogAngle("opponent"));
    expect(handPlacedTilt("unit-p1-3")).toBe(handPlacedTilt("unit-p1-3"));
    expect(Math.abs(handPlacedTilt("unit-p1-3"))).toBeLessThanOrEqual(1.2);
  });

  it("矢印は、2つの札の間に引く。近すぎるときは引かない", () => {
    expect(linkPath({ x: 0, y: 0, reach: 10 }, { x: 100, y: 0, reach: 20 })).toBe("M7.0 0.0 L85.0 0.0");
    expect(linkPath({ x: 0, y: 0, reach: 50 }, { x: 60, y: 0, reach: 50 })).toBeUndefined();
    expect(linkPath({ x: 5, y: 5, reach: 0 }, { x: 5, y: 5, reach: 0 })).toBeUndefined();
  });
});

describe("卓に並ぶもの", () => {
  it("チャージは縦、ドライブは横。装備兵は、重ねた札が全部見える", () => {
    const { session, me, myKey } = board({ field: ["S5", "H9"] });
    unitOf(me, "S5").state = "drive";
    const { unitId } = arm(me, "H9", "D4");
    const { root } = render(session, myKey);
    const [driven] = byId(root, `unit-card-${unitOf(me, "S5").unitId}`);
    const [armed] = byId(root, `unit-card-${unitId}`);
    expect(driven.props["data-state"]).toBe("drive");
    expect(driven.props["aria-label"]).toContain("ドライブ状態");
    expect(parseFloat(/rotate\((.*?)deg/.exec(byId(driven, "unit-card-visual-slot")[0].props.style.transform)![1])).toBeGreaterThan(85);
    expect(armed.props["data-state"]).toBe("charge");
    expect(cardsOf(armed)).toEqual(["♥9", "♦4"]);
    expect(textOf(armed)).toContain("13"); // 装備兵のサイズ
  });

  it("フォグは、持ち主の置き場所に名前と対象が出て、対象のユニットにも増減が出る", () => {
    const { session, me, foe, myKey, foeKey } = board({ field: ["S5"] }, { field: ["H9"] });
    fog(me, unitOf(me, "S5"), 3, "H3");
    fog(me, unitOf(foe, "H9"), -4, "S4");
    for (const viewer of [myKey, foeKey]) {
      const { root } = render(session, viewer);
      const [zone] = byId(root, `table-fog-${myKey}`);
      expect(cardsOf(zone)).toEqual(["♥3", "♠4"]);
      expect(textOf(zone)).toMatch(/アップ↑3♥3→ 一般兵 ♠5ダウン↓4♠4→ 一般兵 ♥9$/);
      expect(zone.props["aria-label"]).toContain("アップ ↑3 ♥3 → 一般兵 ♠5");
      expect(byId(root, `table-fog-${foeKey}`)).toHaveLength(0);
      expect(byId(byId(root, `unit-card-${unitOf(me, "S5").unitId}`)[0], "fog-chip").map(textOf)).toEqual(["↑3♥3"]);
      expect(byId(byId(root, `unit-card-${unitOf(foe, "H9").unitId}`)[0], "fog-chip").map(textOf)).toEqual(["↓4♠4"]);
    }
    // 3つからは札を省く（兵士の札の数字を隠さない）。読み上げには残す
    fog(me, unitOf(me, "S5"), 4, "H4");
    fog(me, unitOf(me, "S5"), 8, "H8");
    const [soldier] = byId(render(session, myKey).root, `unit-card-${unitOf(me, "S5").unitId}`);
    expect(byId(soldier, "fog-chip").map(textOf)).toEqual(["↑3", "↑4", "↑8"]);
    expect(soldier.props["aria-label"]).toContain("↑3 ♥3 ↑4 ♥4 ↑8 ♥8");
  });

  it("フォースのフォグは、キーカードが2枚とも出て、対象を取らないので傾けない", () => {
    const { session, me, myKey, foeKey } = board({ field: ["S5"] });
    me.fog.push({ id: "force", componentId: "fog.force", cards: [takeCard(me, "H8"), takeCard(me, "H9")], bindings: { target: "self.soldiers", amount: 17 } });
    for (const [viewer, target] of [[myKey, "自分の兵士全て"], [foeKey, `${myKey === "p1" ? "Player A" : "Player B"} の兵士全て`]] as const) {
      const [zone] = byId(render(session, viewer).root, `table-fog-${myKey}`);
      expect(cardsOf(zone)).toEqual(["♥8", "♥9"]);
      expect(textOf(zone).endsWith(`フォース↑17♥8+♥9→ ${target}`)).toBe(true);
      expect(zone.findAll((n) => n.props.className === "bp-fog-cards").map((n) => n.props.style.transform)).toEqual(["rotate(0deg)"]);
    }
  });

  it("フォグの名前は、兵士が増えて列が左へのびるほど、狭い幅で折り返す", () => {
    const widths = [["S5"], ["S5", "C4", "S6"], ["S5", "C4", "S6", "C5", "S8", "C7"], ["S5", "C4", "S6", "C5", "S8", "C7", "S9", "C9"]].map((field) => {
      const { session, me, myKey } = board({ field });
      fog(me, unitOf(me, "S5"), 3, "H3");
      const [names] = byId(render(session, myKey).root, `table-fog-${myKey}`)[0].findAll((n) => /bp-fog-names/.test(n.props.className ?? ""));
      return cardLengths(names.props.style.maxWidth);
    });
    expect(widths[0]).toBeGreaterThan(widths[1]);
    expect(widths[1]).toBeGreaterThan(widths[2]);
    expect(widths[3]).toBeCloseTo(widths[2]); // 列は、フォグの手前で縮む
    expect(widths[3]).toBeGreaterThan(1); // 札1枚の幅は、いつも残る
  });

  it("ステージには、キーカードと、アクションの名前、コスト、対象が出る。対象へ矢印も引く", () => {
    const session = extraGame(1, { p1: ["SA", "-C9"], p2: ["C9", "-SA"] });
    const me = session.state.turnPlayer, foe = me === "p1" ? "p2" : "p1";
    expect(textOf(byId(render(session, "p1").root, "stage-panel-empty")[0])).toBe("ステージ");
    setHand(session.state.players[me], ["HQ", "H3"]);
    refresh(session);
    const target = session.state.players[foe].trumps[0].unitId;
    playAct(session, { action: "action.close", target });
    const [stage] = byId(render(session, me).root, "stage-panel-requests");
    expect(cardsOf(stage)).toEqual(["♥Q"]);
    expect(textOf(stage)).toMatch(/TOPクローズ.*コスト: .*→ 相手 (革命|要塞) (♠A|♣9)/);
    const { requests } = session.state.stage;
    expect(tableLinks(requests as any)).toEqual([{ from: `req:${(requests[0] as any).id}`, to: `unit:${target}`, kind: "target" }]);
  });

  it("ブロックの相手は、ブロックした側から線で結ぶ", () => {
    const relations = new Map([
      ["a", { unitId: "a", role: "attacker" }],
      ["b", { unitId: "b", role: "blocker", targetBadge: "①", targetUnitId: "a" }],
      ["c", { unitId: "c", role: "blocker" }],
    ]) as any;
    expect(tableLinks([], relations)).toEqual([{ from: "unit:b", to: "unit:a", kind: "block" }]);
    expect(tableLinks([{ id: "r2", targets: [{ type: "request", requestId: "r1" }, { type: "player", playerId: "p1" }] }] as any)).toEqual([{ from: "req:r2", to: "req:r1", kind: "target" }]);
  });

  it("ステージのリクエストが2件以上なら、件数を出す（並びきらないときに、隠れていると分かる）", () => {
    const { session, myKey } = board({});
    const request = (id: string) => ({ id, actionId: "action.up", controller: myKey, action: { name: "アップ" }, keyCards: [], targets: [] });
    const count = (ids: string[]) => render(session, myKey, { requests: ids.map(request) }).root.findAll((n) => n.type === "span" && /bp-stage-count/.test(n.props.className ?? "")).map(textOf);
    expect([count(["a"]), count(["a", "b", "c"])]).toEqual([[], ["3件"]]);
  });

  it("矢印は、見えている所どうしを結ぶ。横に送って隠れたリクエストには引かず、送ったら引き直す", () => {
    let shift = 0;
    const box = (x: number, y: number, size: number) => ({ getBoundingClientRect: () => ({ x, y, left: x, right: x + size, width: size, height: size }) });
    const anchors: [string, () => object][] = [["req:a", () => box(100 - shift, 0, 20)], ["req:b", () => box(300 - shift, 0, 20)], ["unit:u", () => box(100, 200, 20)]];
    const listeners: Record<string, () => void> = {};
    const parentElement = {
      querySelector: () => box(50, 0, 200),
      querySelectorAll: () => anchors.map(([anchor, at]) => ({ dataset: { anchor }, ...at() })),
      addEventListener: (type: string, run: () => void) => void (listeners[type] = run),
      removeEventListener: () => {},
    };
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    const links = [{ from: "req:a", to: "unit:u", kind: "target" }, { from: "req:b", to: "unit:u", kind: "target" }] as const;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => void (renderer = TestRenderer.create(<TableArrows links={links} />, { createNodeMock: () => ({ ...box(0, 0, 500), parentElement }) })));
    const paths = () => renderer.root.findAll((n) => n.props.className === "bp-arrow-target").map((n) => n.props.d);
    expect(paths()).toEqual(["M110.0 17.0 L110.0 202.5"]);
    shift = 200;
    act(() => listeners.scroll());
    expect(paths()).toEqual(["M110.0 17.0 L110.0 202.5"]); // 隠れた1件目の代わりに、見えるようになった2件目から引く
    shift = 70;
    act(() => listeners.scroll());
    expect(paths()).toHaveLength(1);
    expect(paths()[0]).toMatch(/^M23\d/);
    vi.unstubAllGlobals();
  });

  it("切札は横向きでライフの下から出し、1枚目はライフの上、2枚目は下にそろえる。押す所と矢印の先は、見えている所", () => {
    const { session, me, myKey } = board({ trumps: ["SA", "D7"] });
    const cards = byId(render(session, myKey).root, `player-board-trumps-${myKey}`)[0].findAll((n) => n.type === "button");
    expect(cards.map((card) => card.props["data-anchor"])).toEqual(me.trumps.map((t: any) => `unit:${t.unitId}`));
    const [first, second] = cards.map(({ props: { style } }) => ({ top: cardLengths(style.top), height: cardLengths(style.height), width: cardLengths(style.width), layer: style.zIndex }));
    expect(first.top + first.height).toBeCloseTo(second.top); // 1枚目は、2枚目に隠れない所まで
    expect(first.height + second.height).toBeCloseTo(CARD_HEIGHT); // 2枚で、ライフの高さ
    expect(first.width).toBeLessThan(CARD_HEIGHT / 2 + 0.01); // 残りはライフの下
    expect([first.layer, second.layer]).toEqual([1, 2]); // 名前が、隣の兵士の札の下に隠れない
  });

  it("パックとレアカードは、互いに直角に傾ける（公式の配置図と同じ向き）", () => {
    expect([PACK.angle, RARE.angle]).toEqual([45, -45]);
    expect([RARE.left > PACK.left, RARE.top > PACK.top]).toEqual([true, true]);
    // 隠れる側の端が、パックの外側の端に重なる。札の中心どうしの離れ方は、高さと幅の差の半分
    expect(Math.hypot(RARE.left - PACK.left, RARE.top - PACK.top)).toBeCloseTo(CARD_HEIGHT / 2 - 1 / 2);
  });

  it("切札のない形式では、切札の置き場所を出さない", () => {
    const { session } = board({});
    expect(html(session, "p1", { hasTrumpZone: false })).not.toContain("trump-card-");
  });
});

describe("相手に見えないもの", () => {
  it("相手の手札は、裏向きで枚数だけ。自分の手札は表で出る", () => {
    const { session, myKey, foeKey } = board({ hand: ["S7", "H8"] }, { hand: ["D2", "D3", "C4"] });
    const { root } = render(session, myKey);
    expect(cardsOf(byId(root, "player-board-hand-section")[0])).toEqual(["♠7", "♥8"]);
    expect(cardsOf(byId(root, `table-hand-back-${foeKey}`)[0])).toEqual(["裏", "裏", "裏"]);
  });

  it("伏せた防壁は、持ち主の画面でも裏向き。中身は札の下の名前と、重ねたときにめくれる面に出る。相手には出ない", () => {
    const session = extraGame(1, { p1: [], p2: [] });
    const down = (viewer: string) => byId(byId(render(session, viewer).root, "player-board-p1")[0], "player-board-bulwark-row")[0].findAll((n) => n.props["data-state"])[0];
    const card = session.state.players.p1.field.find((u: any) => u.face === "down").cards[0];
    const name = `${({ S: "♠", H: "♥", D: "♦", C: "♣" } as any)[card.suit]}${card.rank}`;
    expect(cardsOf(down("p1"))).toEqual(["裏", name]);
    expect(textOf(down("p1")).endsWith(`防壁①${name}`)).toBe(true);
    expect(cardsOf(down("p2"))).toEqual(["裏"]);
    expect(textOf(down("p2"))).toBe("防壁①");
  });

  it("相手の見えない札を別の札に入れ替えても、卓は変わらない。ID も出ない（両方の席）", () => {
    const session = extraGame(1, { p1: ["-SA", "-C9"], p2: ["-C9", "-SA"] });
    for (const viewer of ["p1", "p2"]) {
      const shown = html(session, viewer);
      // 相手側は、卓のうち自分の盤より前の部分
      const foeSide = (markup: string) => markup.split(`data-testid="player-board-${viewer}"`)[0];
      expect(foeSide(html(withOtherHiddenCards(session, viewer).copy, viewer))).toBe(foeSide(shown));
      expect(idsIn(shown, [...allCardIds(session.state)].filter((id) => !visibleCardIds(session.state, viewer).has(id)))).toEqual([]);
    }
  });

  it("相手の10枚以上のライフは、枚数が違っても同じ絵になる", () => {
    const { session, foe, myKey } = board({});
    const before = html(session, myKey);
    expect(before).toContain("10以上");
    foe.life = foe.life.slice(0, 12);
    expect(html(session, myKey)).toBe(before);
  });

  it("伏せた切札は、持ち主には中身が、相手には「裏切札」だけが出る", () => {
    const session = extraGame(1, { p1: ["-SA"], p2: [] });
    const own = byId(byId(render(session, "p1").root, "player-board-trumps-p1")[0], "trump-card-0")[0];
    const theirs = byId(byId(render(session, "p2").root, "player-board-trumps-p1")[0], "trump-card-0")[0];
    expect([cardsOf(own), cardsOf(theirs)]).toEqual([["裏"], ["裏"]]);
    expect(own.props["aria-label"]).toBe("裏切札 ♠A 表にすると 革命");
    expect(theirs.props["aria-label"]).toBe("裏切札");
    expect(textOf(theirs)).toBe("裏切札");
  });
});

describe("卓の札を押す", () => {
  it("選ぶときは印が付いて選べる。選ぶものでなければ、詳細の窓が開く", () => {
    const { session, me, foe, myKey } = board({ field: ["S5"], trumps: ["SA"] }, { field: ["H9"] });
    const [mine, theirs, trump] = [unitOf(me, "S5").unitId, unitOf(foe, "H9").unitId, me.trumps[0].unitId];
    const picked: string[] = [];
    const markers = new Map([[mine, { badge: "①", isSelected: true }], [trump, { badge: "", isSelected: false }]]);
    const { root } = render(session, myKey, { unitSelectionMarkers: markers, onUnitClick: (id: string) => picked.push(id) });
    const [unit] = byId(root, `unit-card-${mine}`);
    expect(byId(unit, "table-selection-badge").map(textOf)).toEqual(["①✓"]);
    click(unit);
    const [card] = byId(byId(root, `player-board-trumps-${myKey}`)[0], "trump-card-0");
    expect(byId(card, "table-selection-badge")).toHaveLength(0); // 番号のない印は、空の丸を出さない
    click(card);
    expect(picked).toEqual([mine, trump]);
    click(byId(root, `unit-card-${theirs}`)[0]);
    expect(picked).toHaveLength(2);
    expect(root.findByType(UnitDetailModal).props).toMatchObject({ isOpen: true, unitDisplayName: "一般兵", showCardDetails: true });
  });

  it("選んでいる間の Enter は「決定」に渡し、Space で選ぶ。マウスで押した札に、フォーカスを残さない", () => {
    const { session, me, myKey } = board({ field: ["S5", "H9"] });
    const { unitId } = arm(me, "H9", "D4");
    const picked: string[] = [];
    const { root } = render(session, myKey, { unitSelectionMarkers: new Map([[unitId, { badge: "①", isSelected: false }]]), onUnitClick: (id: string) => picked.push(id) });
    const [armed] = byId(root, `unit-card-${unitId}`);
    const send = (node: TestRenderer.ReactTestInstance, key: string) => {
      const event = { key, preventDefault: vi.fn(), stopPropagation: vi.fn() };
      act(() => node.props.onKeyDown(event));
      return event.stopPropagation.mock.calls.length > 0;
    };
    expect(send(armed, "Enter")).toBe(false);
    expect(picked).toEqual([]);
    expect(send(armed, " ")).toBe(true);
    expect(picked).toEqual([unitId]);
    expect(send(byId(armed, "multi-card-detail-button")[0], "Enter")).toBe(true); // 「詳細」の Enter は、選ぶことにも「決定」にもしない
    const currentTarget = { blur: vi.fn() };
    act(() => armed.props.onClick({ currentTarget }));
    expect(picked).toEqual([unitId, unitId]);
    expect(currentTarget.blur).toHaveBeenCalled();
    click(byId(armed, "multi-card-detail-button")[0]);
    expect(root.findByType(UnitDetailModal).props.isOpen).toBe(true);
    // 選ぶものでなければ、Enter でも窓が開く
    const { root: other } = render(session, myKey);
    expect(send(byId(other, `unit-card-${unitId}`)[0], "Enter")).toBe(true);
    expect(other.findByType(UnitDetailModal).props.isOpen).toBe(true);
  });

  it("墓地、パック、フォグ、切札を押すと、窓が開いて閉じられる", () => {
    const { session, me, myKey } = board({ field: ["S5"], trumps: ["SA"] });
    fog(me, unitOf(me, "S5"), 3, "H3");
    const { root } = render(session, myKey);
    const own = byId(root, `player-board-${myKey}`)[0];
    const opens: [string, TestRenderer.ReactTestInstance][] = [
      ["墓地", byId(own, `table-grave-${myKey}`)[0]],
      ["パック", own.findAll((n) => n.type === "button" && /のパック/.test(n.props["aria-label"] ?? ""))[0]],
      ["アップ", byId(own, `table-fog-${myKey}`)[0]],
      ["革命ドロー", byId(own, "trump-card-0")[0]],
    ];
    for (const [word, button] of opens) {
      const boardText = textOf(root);
      click(button);
      expect(textOf(root).slice(boardText.length), word).toContain(word);
      const close = root.findAll((n) => n.type === "button" && /閉じる|✕/.test(textOf(n) + (n.props["aria-label"] ?? "")));
      click(close[close.length - 1]);
      expect(textOf(root), word).toBe(boardText);
    }
  });

  it("相手の墓地は、一番上の札だけが見える。何枚あっても、画面は少しも変わらない (#780)", () => {
    const graves = [["S9"], ["S9", "H2"], ["S9", "H2", "H3", "H4", "H5", "H6", "H7", "H8", "D2", "D3", "D4", "D5", "D6"]];
    const seen = graves.map((grave) => {
      const { session, foe, myKey, foeKey } = board({});
      setGrave(foe, ...grave);
      // 持ち主の画面には、今までどおり枚数が出る
      const mine = render(session, foeKey);
      expect(byId(mine.root, `table-grave-${foeKey}`)[0].props["aria-label"]).toContain(`${grave.length}枚`);
      // 卓の画面（束の厚みと傾きも）、押して開いた窓、小さい画面の盤面
      const theirs = render(session, myKey);
      expect(cardsOf(byId(theirs.root, `table-grave-${foeKey}`)[0])).toEqual(["♠9"]);
      click(byId(theirs.root, `table-grave-${foeKey}`)[0]);
      const viewModel = PlayerObservationPresenter.buildPlayerViewModel(foeKey, undefined, session.state, myKey);
      const small = renderToStaticMarkup(<PlayerBoard playerKey={foeKey} viewModel={viewModel} initialShowGraveModal />);
      return JSON.stringify(theirs.toJSON()) + small;
    });
    expect(seen[1] === seen[0] && seen[2] === seen[0]).toBe(true);
  });

  it("始めからあるユニットは動かさず、後から場に出たユニットだけ、置く動きを付ける", () => {
    const { session, me, myKey } = board({ field: ["S5", "C6"] });
    const later = me.field.pop();
    const renderer = render(session, myKey);
    const isNew = (id: string) => byId(renderer.root, `unit-card-${id}`)[0].props.className.split(" ").includes("bp-new");
    expect(isNew(me.field[0].unitId)).toBe(false);
    me.field.push(later);
    act(() => renderer.update(table(session, myKey)));
    expect([isNew(me.field[0].unitId), isNew(later.unitId)]).toEqual([false, true]);
  });

  it("相手の伏せたユニットは、前のユニットが離れて番号がずれても、動かさず、傾きも変えない", () => {
    const { session, foe, myKey } = board({}, { field: ["H9"] });
    const down = extraGame(1, { p1: [], p2: [] }).state.players.p1.field.find((u: any) => u.face === "down");
    foe.field.push({ ...down, unitId: "unit-down" });
    const renderer = render(session, myKey);
    const bulwark = () => byId(byId(renderer.root, `player-board-${myKey === "p1" ? "p2" : "p1"}`)[0], "player-board-bulwark-row")[0].findAll((n) => n.props["data-state"])[0];
    const look = () => [bulwark().props.className.split(" ").includes("bp-new"), byId(bulwark(), "unit-card-visual-slot")[0].props.style.transform];
    const [before, id] = [look(), bulwark().props["data-testid"]];
    foe.field.shift();
    act(() => renderer.update(table(session, myKey)));
    expect(bulwark().props["data-testid"]).not.toBe(id); // 画面に渡る番号は、ずれている
    expect(look()).toEqual(before);
    expect(before[0]).toBe(false);
  });
});

describe("見た目の切り替え", () => {
  useStoppedClock();
  afterEach(() => void vi.unstubAllGlobals());

  async function start(isDesktop: boolean) {
    const s = await openPlaytest("", isDesktop);
    const setup = () => s.root.findByType(MatchSetupScreen).props as any;
    await s.call(() => setup().onSelectEnvironment("official:standard-pack"));
    await s.call(() => setup().onSelectMatchMode("humanVsAi"));
    await s.call(() => setup().onStartMatch());
    return { ...s, menu: () => s.root.findByType(MobileHeaderMenu).props as any, count: (type: any) => s.root.findAllByType(type).length };
  }

  it("デスクトップは卓で始まり、設定・メニューで一覧に切り替えて、戻せる", async () => {
    const s = await start(true);
    expect([s.count(TableBoard), s.count(PlayerBoard), s.count(StagePanel)]).toEqual([1, 0, 0]);
    await s.call(() => s.menu().onSelectBoardStyle("list"));
    expect([s.count(TableBoard), s.count(PlayerBoard), s.count(StagePanel)]).toEqual([0, 2, 1]);
    await s.call(() => s.menu().onSelectBoardStyle("table"));
    expect([s.count(TableBoard), s.count(PlayerBoard)]).toEqual([1, 0]);
  });

  it("再生の画面も、対戦の画面と同じ見た目になる", async () => {
    const inViewer = async (isDesktop: boolean, style?: "list") => {
      const s = await start(isDesktop);
      if (style) await s.call(() => s.menu().onSelectBoardStyle(style));
      await s.call(() => s.menu().onOpenReplayViewer());
      const viewer = s.root.findByType(ReplayViewerModal);
      return [TableBoard, PlayerBoard, StagePanel].map((type: any) => viewer.findAllByType(type).length);
    };
    expect(await inViewer(true)).toEqual([1, 0, 0]);
    expect(await inViewer(true, "list")).toEqual([0, 2, 1]);
    expect(await inViewer(false)).toEqual([0, 2, 1]);
  });

  it("狭い画面は今までの一覧のまま。切り替えの欄も出さない", async () => {
    const s = await start(false);
    expect([s.count(TableBoard), s.count(PlayerBoard)]).toEqual([0, 2]);
    expect(s.menu().onSelectBoardStyle).toBeUndefined();
  });

  it("保存した値がない、または読めないときは、卓にする", () => {
    expect(validateAndNormalizePreferences({ schemaVersion: 1 }).boardStyle).toBe("table");
    expect(validateAndNormalizePreferences({ schemaVersion: 1, boardStyle: "x" }).boardStyle).toBe("table");
    expect(validateAndNormalizePreferences({ schemaVersion: 1, boardStyle: "list" }).boardStyle).toBe("list");
  });
});
