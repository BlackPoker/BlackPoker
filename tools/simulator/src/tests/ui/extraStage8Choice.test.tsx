/** 魔王と巨人（#748）の、盤面、詳細、探す領域を選ぶ画面、アタッカーを選ぶ画面、エンドが選べない説明 */
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TestRenderer from "react-test-renderer";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { GameSession } from "../../engine/session/GameSession";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { PlayerBoard } from "../../ui/game/PlayerBoard";
import { PlayerObservationPresenter } from "../../ui/game/PlayerObservationPresenter";
import { describeTrump, unitRules } from "../../ui/game/TrumpPresenter";
import { UnitCard } from "../../ui/game/UnitCard";
import { act, codes, extraRules, passAll, refresh, settle, submit, takeCard, waiting } from "../rules-vnext/extraGame";
import { choose, pairBoard, passToChoice } from "../rules-vnext/extraPairs";

const official = parse(readFileSync(new URL("../../../../actionlist/original/act-frame.yaml", import.meta.url), "utf8"));
const itemsOf = (list: string, items: string): any[] => official[list].flatMap((entry: any) => entry[items] ?? []);
const same = (text: string) => text.replace(/\s/g, "");
const textOf = (node: any): string => (typeof node === "string" ? node : (node.children ?? []).map(textOf).join(""));
const plain = (element: React.ReactElement) => renderToStaticMarkup(element).replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const observe = (session: GameSession, viewer: string) => ObservationFactory.createObservation(session.state, viewer, { components: extraRules.components });
const boardText = (session: GameSession, viewer: string, owner: string) =>
  plain(<PlayerBoard playerKey={owner} viewModel={PlayerObservationPresenter.buildPlayerViewModel(owner, observe(session, viewer), session.state, viewer as any)} />);

const open = (session: GameSession) => {
  const sent: number[] = [];
  let screen!: TestRenderer.ReactTestRenderer;
  let taps = 0;
  const panel = (click?: { unitId: string; seq: number }) => <DecisionPanel request={waiting(session)} onSubmit={(r) => sent.push(r.selectedPatternRef!)} lastBoardUnitClick={click} />;
  TestRenderer.act(() => { screen = TestRenderer.create(panel()); });
  const buttons = () => screen.root.findAllByType("button");
  return {
    sent,
    text: () => textOf(screen.root),
    part: (id: string) => screen.root.findAll((n) => n.type === "div" && n.props["data-testid"] === id).map(textOf)[0],
    choices: () => buttons().map(textOf).filter((n) => n.startsWith("✓")).map((n) => n.slice(1)),
    pressed: () => buttons().filter((b) => b.props["aria-pressed"]).map((b) => [textOf(b).includes("必ず選ぶ"), Boolean(b.props.disabled)]),
    tap: (unitId: string) => TestRenderer.act(() => screen.update(panel({ unitId, seq: ++taps }))),
    button: (text: string) => buttons().find((b) => textOf(b).includes(text)),
    click: (text: string) => TestRenderer.act(() => buttons().find((b) => textOf(b).includes(text))!.props.onClick()),
  };
};

describe.each([["魔王", "SK+CK", "♠K+♣K", "darklord", "sK", ["summonDarkLord", "darkWhisper"]], ["巨人", "HK+DK", "♥K+♦K", "giant", "hK", ["summonGiant"]]] as const)("盤面の%s", (title, spec, shown, id, trumpId, actions) => {
  it("だれが見ても、名前、2枚の札、サイズ26、対象にできないことが分かる。ほかの兵士には、その印がない", () => {
    const { session, myKey, foeKey } = pairBoard({ field: [spec] }, { field: ["C9", "-C5", "SJ+H5"] });
    for (const viewer of [myKey, foeKey]) {
      const text = boardText(session, viewer, myKey);
      for (const part of [title, shown, "SIZE:26", "対象にできない"]) expect(text).toContain(part);
      expect(boardText(session, viewer, foeKey)).not.toContain("対象にできない");
    }
  });

  it("切札の置き場がなくなっても、広い画面で兵士の列を折り返す。狭い画面では、2枚目の札とサイズの間を空ける。装備兵の札の行は、変わらない", () => {
    const b = pairBoard({ field: [spec] });
    const player = PlayerObservationPresenter.buildPlayerViewModel(b.myKey, observe(b.session, b.myKey), b.session.state, b.myKey as any);
    const html = renderToStaticMarkup(<PlayerBoard playerKey={b.myKey} viewModel={player} />);
    expect(html.match(/player-board-soldier-row.*?class="(flex gap[^"]*)"/)![1]).toContain("lg:flex-wrap");
    const cardRow = (unit: any) => renderToStaticMarkup(<UnitCard unit={unit} />).match(/class="([^"]*text-\[10\.5px\][^"]*)"/)![1];
    expect(cardRow(b.me.field[0])).toMatch(/ gap-1$/);
    expect(cardRow({ ...b.me.field[0], componentId: "character.armedSoldier", kind: "装備兵", cards: [b.me.field[0].cards[0], { id: "x", suit: b.me.field[0].cards[0].suit, rank: "9" }] })).toMatch(/ font-mono$/);
  });

  it("詳細に、公式の能力の文（魔王は、魔王の囁きの文も）が出る。切札の詳細に、アクションの公式の文が出る", () => {
    const { session, me, myKey } = pairBoard({ field: [spec] });
    const { charName, charAbility } = itemsOf("charList", "chars").find((c) => c.charId === id);
    const [unit] = observe(session, myKey).players.find((p) => p.playerId === myKey)!.field;
    // 切札は場に出ているので、場にいる間に誘発するアクションの文も、兵士の詳細に出す
    const whisper = itemsOf("actList", "acts").find((a) => a.actId === "darkWhisper");
    expect(unitRules(unit).map((r) => [r.name, same(r.text!)])).toEqual([[charName, same(charAbility)], ...(id === "darklord" ? [["魔王の囁き（誘発）", same(whisper.actEffect)]] : [])]);

    const b = pairBoard({ trumps: [spec.slice(0, 2)] });
    const { name, rules } = describeTrump(observe(b.session, b.myKey).players.find((p) => p.playerId === b.myKey)!.trumps[0]);
    expect(name).toBe(itemsOf("trumpList", "trumps").find((t) => t.trumpId === trumpId).trumpName);
    expect(rules.map((r) => [r.name, same(r.text!)])).toEqual(actions.map((a) => itemsOf("actList", "acts").find((x) => x.actId === a)).map((a) => [a.actName, same(a.actEffect)]));
    expect(me.field).toHaveLength(1);
  });
});

it("コスト SS は、墓地へ送る2体の札を書く。防壁も、自分のものなので札まで書く", () => {
  const { session } = pairBoard({ trumps: ["SK"], field: ["C2", "C3", "-H5"] });
  const { catalog, patterns } = waiting(session);
  const at = patterns.findIndex((p) => p.actionSelectionRef !== undefined && catalog.actions[p.actionSelectionRef].actionId === "action.summonDarkLord");
  const shown = plain(<DecisionPanel request={waiting(session)} onSubmit={() => {}} initialActionRef={patterns[at].actionSelectionRef} />);
  expect([...shown.split("3. コスト支払い")[1].matchAll(/\$SS \((.*?) 墓地\)/g)].map((m) => m[1])).toEqual(["一般兵 ♣2, 一般兵 ♣3", "一般兵 ♣2, 防壁① ♥5", "一般兵 ♣3, 防壁① ♥5"]);
});

describe("見る領域を選ぶ画面（魔王召喚）", () => {
  /** ♣K を墓地に置き、探し始めるところまで */
  const start = () => {
    const b = pairBoard({ trumps: ["SK"], field: ["C2", "C3"], hand: ["S9"] });
    b.me.grave.push(takeCard(b.me, "CK"));
    refresh(b.session);
    act(b.session, { action: "action.summonDarkLord" });
    while (waiting(b.session).source.type === "ZONE_TOP_SELECTION") submit(b.session, 0);
    passToChoice(b.session);
    return b;
  };

  it("何を探しているか、どこを見られるか、見るとシャッフルするかが分かる。中が見えない領域の札は、出ない", () => {
    const b = start();
    const screen = open(b.session);
    expect(screen.part("decision-panel-header")).toContain(`の見る領域を選択`);
    expect(screen.part("effect-choice-what")).toBe("♣K を探す領域を、1つ選びます。見つけたら、残りは見ません。");
    expect(screen.choices()).toEqual(["ライフ（見たら、シャッフルします）", "墓地（♣K があります）", "パック（見たら、シャッフルします）"]);
    const seen = JSON.stringify(waiting(b.session));
    for (const card of [...b.me.life, ...b.me.pack.cards]) expect(seen).not.toContain(`"${card.id}"`);
  });

  it("見てなかった領域は、次の画面に「ありませんでした」と出て、選択肢から消える", () => {
    const b = start();
    const first = open(b.session);
    first.click("ライフ（");
    first.click("決定");
    submit(b.session, first.sent[0]);
    const second = open(b.session);
    expect(second.part("effect-choice-what")).toBe("ライフには、ありませんでした。♣K を探す領域を、1つ選びます。見つけたら、残りは見ません。");
    expect(second.choices()).toEqual(["墓地（♣K があります）", "パック（見たら、シャッフルします）"]);
    choose(b.session, "grave");
    settle(b.session);
    expect(b.me.field.map((u: any) => codes([u]).join("+"))).toEqual(["SK+CK"]);
  });
});

describe("巨人のアタック", () => {
  it("アタックが要る間は、エンドの前にアタックが要ることと、どの兵士のためかを出す。エンドのボタンはない", () => {
    const b = pairBoard({ field: ["HK+DK"] });
    const screen = open(b.session);
    expect(screen.part("required-first-note")).toBe("巨人 ♥K+♦K の能力で、「エンド」の前に「アタック」をリクエストします。");
    expect(screen.button("エンド")).toBeUndefined();
    act(b.session, { action: "action.attack" });
    expect(open(b.session).part("required-first-note")).toBeUndefined();
    passAll(b.session);
    const after = open(b.session);
    expect([after.part("required-first-note"), after.button("エンド") !== undefined]).toEqual([undefined, true]);
  });

  it("巨人がいなければ、説明は出ない", () => {
    expect(open(pairBoard({ field: ["SK+CK"] }).session).part("required-first-note")).toBeUndefined();
  });

  it("アタッカーを選ぶ画面では、巨人が初めから選ばれていて、押しても外れない。ほかの兵士は選べて、全解除でも巨人は残る", () => {
    const b = pairBoard({ field: ["S5", "HK+DK"] });
    act(b.session, { action: "action.attack" });
    passToChoice(b.session);
    const screen = open(b.session);
    expect(screen.part("required-units-note")).toBe("巨人 ♥K+♦K は、能力で必ず選びます。外せません。");
    expect(screen.pressed()).toEqual([[true, true]]);
    expect(textOf(screen.button("必ず選ぶ")!)).toBe("✓②巨人 ♥K+♦K必ず選ぶ");
    screen.tap(b.me.field[1].unitId);
    expect(screen.pressed()).toEqual([[true, true]]);
    screen.tap(b.me.field[0].unitId);
    expect(screen.pressed()).toHaveLength(2);
    screen.click("全解除");
    expect(screen.pressed()).toEqual([[true, true]]);
    screen.click("決定");
    submit(b.session, screen.sent[0]);
    expect(b.me.field.map((u: any) => u.battle?.role)).toEqual([undefined, "attacker"]);
  });

  it("必ず選ぶものがなければ、今までどおり、だれも選んでいないところから始まる", () => {
    const b = pairBoard({ field: ["S5", "S6"] });
    act(b.session, { action: "action.attack" });
    passToChoice(b.session);
    const screen = open(b.session);
    expect([screen.part("required-units-note"), screen.pressed()]).toEqual([undefined, []]);
  });
});
