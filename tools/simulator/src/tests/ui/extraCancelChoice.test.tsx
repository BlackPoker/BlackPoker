/** 相殺・休戦・悪あがきの対象を選ぶ画面と、カウンター策士召喚で無効にするリクエストを選ぶ画面、切札の詳細（#757） */
import { readFileSync } from "node:fs";
import React from "react";
import TestRenderer from "react-test-renderer";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { GameSession } from "../../engine/session/GameSession";
import { describeSelfDamage } from "../../engine/session/playtest/EmptyChoice";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { describeTrump } from "../../ui/game/TrumpPresenter";
import { act, extraRules, fieldOf, findPattern, pass, play, submit, waiting } from "../rules-vnext/extraGame";
import { pairBoard, stage } from "../rules-vnext/extraPairs";

const official = parse(readFileSync(new URL("../../../../actionlist/original/act-frame.yaml", import.meta.url), "utf8"));
const itemsOf = (list: string, items: string): any[] => official[list].flatMap((entry: any) => entry[items] ?? []);
const same = (text: string) => text.replace(/\s/g, "");
const textOf = (node: any): string => (typeof node === "string" ? node : (node.children ?? []).map(textOf).join(""));

const open = (session: GameSession, action?: string) => {
  const request = waiting(session);
  const sent: number[] = [];
  let screen!: TestRenderer.ReactTestRenderer;
  const actionRef = action === undefined ? undefined : request.patterns[findPattern(request, { action })].actionSelectionRef;
  TestRenderer.act(() => { screen = TestRenderer.create(<DecisionPanel request={request} onSubmit={(r) => sent.push(r.selectedPatternRef!)} initialActionRef={actionRef} describeSelfDamage={(id, target) => describeSelfDamage(id, target, session.state)} />); });
  const buttons = () => screen.root.findAllByType("button");
  return {
    sent,
    text: () => textOf(screen.root),
    part: (id: string) => screen.root.findAll((n) => n.type === "div" && n.props["data-testid"] === id).map(textOf)[0],
    status: () => screen.root.findAll((n) => n.props.role === "status").map(textOf)[0],
    choices: () => buttons().map(textOf).filter((n) => n.startsWith("✓")).map((n) => n.slice(1)),
    click: (text: string) => TestRenderer.act(() => buttons().find((b) => textOf(b).includes(text))!.props.onClick()),
  };
};
/** me が、アップを2つ重ねてリクエストし、foe の番にしたところ */
const twoAsked = (trump: string, hand: string[]) => {
  const b = pairBoard({ field: ["S5"], hand: ["H3", "H4", "C2", "C3"] }, { trumps: [trump], hand });
  const ids = b.me.hand.map((c: any) => c.id);
  for (const i of [0, 1]) act(b.session, { action: "action.up", key: ids[i], discard: ids[i + 2] });
  pass(b.session);
  return b;
};

it.each([["d4", "D4"], ["h4", "H4"], ["c10", "C10"], ["dJ", "DJ"]])("切札 %s の詳細に、名前と、アクションの公式の文が出る", (trumpId, card) => {
  const { session, myKey } = pairBoard({ trumps: [card] });
  const observation = ObservationFactory.createObservation(session.state, myKey, { components: extraRules.components });
  const { name, rules } = describeTrump(observation.players.find((p) => p.playerId === myKey)!.trumps[0]);
  const trump = itemsOf("trumpList", "trumps").find((t) => t.trumpId === trumpId);
  expect(name).toBe(trump.trumpName);
  const group = official.actList.find((g: any) => g.type === `切札${trump.trumpKey} ${trump.trumpName}`);
  expect(rules.map((r) => [r.name, same(r.text!)])).toEqual(group.acts.map((a: any) => [a.actName, same(a.actEffect)]));
});

describe("カウンター策士召喚の、無効にするリクエストを選ぶ画面", () => {
  const start = () => {
    const b = twoAsked("DJ", ["C5", "D9"]);
    play(b.session, b.foe, "action.counterSummonStrategist", ["C5"]);
    while (stage(b.session).length === 3 && waiting(b.session).source.type === "ACTION_REQUEST") pass(b.session);
    return b;
  };

  it("リクエストを選ぶと分かる見出しと説明が出る。ユニットを選ぶ画面とは書かない。選択肢で、どちらのアップかが分かる", () => {
    const b = start();
    const screen = open(b.session);
    expect(screen.part("decision-panel-header")).toContain(`${b.foe.name} のリクエストを選択`);
    expect(screen.part("effect-choice-what")).toBe("無効にするリクエストを、ステージから1つ選びます。");
    expect(screen.text()).not.toMatch(/ユニットを選択|盤面をタップ|action\.|req-/);
    expect(screen.choices()).toEqual([expect.stringContaining("♥3"), expect.stringContaining("♥4")]);
    for (const choice of screen.choices()) expect(choice).toContain(`${b.me.name}: アップ`);
  });

  it("選んで決めると、そのリクエストが無効になり、策士が出る", () => {
    const b = start();
    const screen = open(b.session);
    screen.click("♥3");
    screen.click("決定");
    submit(b.session, screen.sent[0]);
    expect([b.session.state.stage.requests.map((r: any) => r.keyCards[0].rank), fieldOf(b.foe)]).toEqual([["4"], ["DJ+C5"]]);
  });
});

describe("リクエストするときに、対象を選ぶ画面", () => {
  it.each([["相殺", "D4", "reckoning"], ["悪あがき", "C10", "lastDitch"]])("%s：キーカードのあるリクエストが、2つとも、キーカードの札で見分けられる", (_, trump, id) => {
    const b = twoAsked(trump, ["C9"]);
    const text = open(b.session, `action.${id}`).text();
    for (const part of ["アップ", "♥3", "♥4"]) expect(text).toContain(part);
    expect(text).not.toMatch(/req-/);
  });

  it("相殺：対象ごとに、自分が受ける点数が出る。キーカードが2枚なら合計。悪あがきには出ない", () => {
    const b = pairBoard({ field: ["S5", "-D7", "-D8"], hand: ["S7", "S9", "H3", "C2"] }, { trumps: ["D4", "C10"], hand: ["C9"] });
    play(b.session, b.me, "action.swordRain", ["S7", "S9"]);
    act(b.session, { action: "action.up", key: b.me.hand.find((c: any) => c.rank === "3").id });
    pass(b.session);
    const damages = (action: string) => [...open(b.session, action).text().matchAll(/自分が (\d+) ダメージを受けます/g)].map((m) => m[1]).sort();
    expect([damages("action.reckoning"), damages("action.lastDitch")]).toEqual([["16", "3"], []]);

    const screen = open(b.session, "action.reckoning");
    expect(screen.status()).toBeUndefined();
    screen.click("剣の雨");
    expect(screen.status()).toBe("自分が 16 ダメージを受けます"); // 決めるボタンの上。狭い画面でも、いつも見える

    const life = b.foe.life.length;
    const { patterns, catalog } = waiting(b.session);
    submit(b.session, patterns.findIndex((p) => p.kind === "ACTION" && catalog.actions[p.actionSelectionRef!].actionId === "action.reckoning" && catalog.targetSelections[p.targetSelectionRef!].targetRequestId === b.session.state.stage.requests.find((r: any) => r.actionId === "action.swordRain").id));
    expect(life - b.foe.life.length).toBe(16);
  });

  it("休戦：アタックが対象に出る", () => {
    const b = pairBoard({ field: ["S5"] }, { trumps: ["H4"], field: ["C7"] });
    act(b.session, { action: "action.attack" });
    pass(b.session);
    expect(open(b.session, "action.retreat").text()).toContain("アタック");
  });
});
