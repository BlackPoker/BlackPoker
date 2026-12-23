/** 切札 ドレイン・救済・修繕の、選ぶ画面と、ステージと、詳細（#743） */
import { readFileSync } from "node:fs";
import React from "react";
import TestRenderer from "react-test-renderer";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { act, arm, Board, board, extraRules, fieldOf, pass, passAll, play, refresh, setGrave, submit, unitOf, waiting } from "../rules-vnext/extraGame";
import { GameSession } from "../../engine/session/GameSession";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { StagePanel } from "../../ui/game/StagePanel";
import { describeTrump } from "../../ui/game/TrumpPresenter";

const official = parse(readFileSync(new URL("../../../../actionlist/original/act-frame.yaml", import.meta.url), "utf8"));
const officialActs: any[] = official.actList.flatMap((entry: any) => entry.acts ?? []);
const officialTrumps: any[] = official.trumpList.flatMap((entry: any) => entry.trumps ?? []);

const TRUMPS = [["S3", "drain"], ["H8", "salvation"], ["D8", "repair"]] as const;
const DECIDE = "決定して解決する";
const textOf = (node: any): string => (typeof node === "string" ? node : (node.children ?? []).map(textOf).join(""));

/** 選ぶ画面を開く。click で押し、tap で盤面のユニットを押す。sent に、決めた選択肢の番号が入る */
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
    names: () => buttons().map(textOf),
    tap: (unitId: string) => TestRenderer.act(() => screen.update(panel({ unitId, seq: ++taps }))),
    click: (text: string) => TestRenderer.act(() => {
      const found = buttons().filter((b) => textOf(b).includes(text));
      if (found.length !== 1) throw new Error(`ボタンが${found.length}個: ${text}（${buttons().map(textOf).join(" / ")}）`);
      found[0].props.onClick();
    }),
  };
};
const toEffect = (session: GameSession) => { while (waiting(session).source.type === "ACTION_REQUEST") pass(session); };

describe("ドレインの、キャラクターを選ぶ画面", () => {
  const start = () => {
    const b = board({ trumps: ["S3"], field: ["S5", "-HK", "D3"] }, { field: ["C9"] });
    act(b.session, { action: "action.drain" });
    toEffect(b.session);
    return { ...b, screen: open(b.session) };
  };

  it("だれの何の効果か、公式の文、いくつ選ぶかが出る。自分のユニットだけが並び、伏せた防壁は札の名前も出る", () => {
    const { screen, me } = start();
    expect(screen.part("decision-panel-header")).toContain("1体を選択");
    expect(screen.part("effect-choice-note")).toBe(`${me.name} の「ドレイン」の効果ライフの一番下へ移す1体を、自分の場から選びます。盤面をタップしても選べます。公式の文${officialActs.find((a) => a.actId === "drain").actEffect}`);
    const units = screen.names().filter((n) => n.startsWith("✓")).map((n) => n.slice(1));
    expect(units).toEqual([expect.stringMatching(/^一般兵 ♠5$/), expect.stringMatching(/^防壁① [♥♡]K$/), expect.stringMatching(/^一般兵 [♦♢]3$/)]);
    expect(screen.text()).not.toMatch(/好きな数|体以上|アタッカー|対象ユニット/);
  });

  it("選び直すと、前のものは外れる。決めたものが、ライフへ戻る", () => {
    const { session, screen, me } = start();
    screen.click("一般兵 ♠5");
    screen.click("防壁①");
    screen.click(DECIDE);
    submit(session, screen.sent[0]);
    expect(fieldOf(me)).toEqual(["S5", "D3"]);
  });

  it("盤面のユニットを押しても選べる", () => {
    const { session, screen, me } = start();
    screen.tap(me.field[2].unitId);
    screen.click(DECIDE);
    submit(session, screen.sent[0]);
    expect(fieldOf(me)).toEqual(["S5", "HK"]);
  });
});

describe("並べる順を選ぶ画面", () => {
  it("ドレイン：一番下に置くこと、選んだ順は相手に見えないことが分かる", () => {
    const { session, me } = board({ trumps: ["S3"], field: ["S5"] });
    arm(me, "S5", "S9");
    refresh(session);
    act(session, { action: "action.drain" });
    toEffect(session);
    submit(session, 0);
    const screen = open(session);
    expect(screen.part("effect-choice-what")).toBe("ライフの一番下に置く自分のカードを、上になるものから1枚ずつ選びます。選んだ順は、相手には見えません。");
    expect(screen.names().filter((n) => n.startsWith("✓"))).toEqual(["✓上から ♠5", "✓上から ♠9"]);
  });

  it("救済：両者がそれぞれ、自分の札を一番上に置く順を選ぶ。相手の画面に、先に決めた順は出ない", () => {
    const { session, me, foe } = board({ trumps: ["H8"], field: ["S5", "S6"], hand: ["H2"] }, { field: ["C7", "C9"] });
    play(session, me, "action.salvation", ["H2"]);
    toEffect(session);
    const mine = open(session);
    expect(mine.part("decision-panel-header")).toContain(`${me.name} の`);
    expect(mine.part("effect-choice-what")).toContain("ライフの一番上に置く自分のカードを");
    mine.click("♠6");
    mine.click(DECIDE);
    submit(session, mine.sent[0]);
    const theirs = open(session);
    expect(theirs.part("decision-panel-header")).toContain(`${foe.name} の`);
    expect(theirs.part("effect-choice-note")).toContain(`${me.name} の「救済」の効果相手のアクション`);
    expect(theirs.names().filter((n) => n.startsWith("✓"))).toEqual(["✓上から ♣7", "✓上から ♣9"]);
    expect(theirs.text()).not.toMatch(/♠[56]/);
  });
});

describe("修繕の画面", () => {
  const start = () => {
    const b = board({ trumps: ["D8"], field: ["S5"] });
    setGrave(b.me, "C4", "S9", "S2", "H3");
    refresh(b.session);
    act(b.session, { action: "action.repair", target: b.me.field[0].unitId });
    while (waiting(b.session).source.type === "ZONE_TOP_SELECTION") submit(b.session, 0);
    return b;
  };

  it("墓地から1枚選ぶことが分かる。同じスートの札だけが並び、「選ばない」はない", () => {
    const { session } = start();
    const screen = open(session);
    expect(screen.part("effect-choice-what")).toBe("自分の墓地から、カードを1枚選びます。");
    const cards = screen.names().filter((n) => n.startsWith("✓"));
    expect(cards.length).toBeGreaterThanOrEqual(2);
    for (const c of cards) expect(c).toMatch(/♠/);
    expect(screen.text()).not.toContain("選ばない");
  });

  it("装備は、コストなし、キーカードと対象つきで、ステージに出る", () => {
    const { session, me } = start();
    submit(session, 0);
    while (waiting(session).source.type === "ZONE_TOP_SELECTION") submit(session, 0);
    let stage!: TestRenderer.ReactTestRenderer;
    TestRenderer.act(() => { stage = TestRenderer.create(<StagePanel requests={session.state.stage.requests} />); });
    const shown = textOf(stage.root);
    expect(shown).toContain("装備");
    expect(shown).toContain("Cost: なし");
    expect(shown).toMatch(/Key:♠/);
    passAll(session);
    expect(me.field[0].cards).toHaveLength(2);
  });
});

describe("対象のユニットがある効果の、選ぶ画面", () => {
  const targetOf = (b: Board, request: { action: string; target: string }) => {
    act(b.session, request);
    while (waiting(b.session).source.type !== "EFFECT_RESOLUTION") waiting(b.session).source.type === "ACTION_REQUEST" ? pass(b.session) : submit(b.session, 0);
    return open(b.session).part("effect-choice-target");
  };

  it.each([["S5", /^対象：♠5（一般兵）$/], ["S9", /^対象：♠9（一般兵）$/]])("修繕：同じスートの兵士が2体いても、どちらに装備するか（%s）が分かる", (card, expected) => {
    const b = board({ trumps: ["D8"], field: ["S5", "S9"] });
    setGrave(b.me, "C4", "S3", "S2", "H3");
    refresh(b.session);
    expect(targetOf(b, { action: "action.repair", target: unitOf(b.me, card).unitId })).toMatch(expected);
  });

  it("修繕：装備兵は、札を全部書く", () => {
    const b = board({ trumps: ["D8"], field: ["S5"] });
    arm(b.me, "S5", "S9");
    setGrave(b.me, "C4", "S3", "S2", "H3");
    refresh(b.session);
    expect(targetOf(b, { action: "action.repair", target: b.me.field[0].unitId })).toBe("対象：♠5+♠9（装備兵）");
  });

  it("ツイスト：自分の防壁は札の名前も出し、相手のものは「相手の」を付ける。相手の伏せた防壁の札は書かない", () => {
    const start = () => board({ trumps: ["D8"], hand: ["D5", "D6"], field: ["-HK"] }, { field: ["C9", "-SQ"] });
    const shown = (pick: (b: Board) => string) => { const b = start(); return targetOf(b, { action: "action.twist", target: pick(b) }); };
    expect(shown((b) => b.me.field[0].unitId)).toMatch(/^対象：[♥♡]K（防壁①）$/);
    expect(shown((b) => b.foe.field[0].unitId)).toBe("対象：相手の ♣9（一般兵）");
    expect(shown((b) => `hidden-${b.foeKey}-field-1`)).toBe("対象：相手の 防壁①"); // 相手の伏せたユニットは、ID も隠れている
  });

  it("ユニットの対象がなければ、書かない（ドレインの対象は、対戦相手）", () => {
    const b = board({ trumps: ["S3"], field: ["S5", "S9"] });
    act(b.session, { action: "action.drain" });
    toEffect(b.session);
    const screen = open(b.session);
    expect([screen.part("effect-choice-what"), screen.part("effect-choice-target")]).toEqual(["ライフの一番下へ移す1体を、自分の場から選びます。盤面をタップしても選べます。", undefined]);
  });
});

describe("詳細の文が、公式の文（act-frame.yaml）と同じ", () => {
  const same = (s: string) => s.replace(/\\n|\s/g, "");

  it.each(TRUMPS)("切札 %s", (card, id) => {
    const trump = officialTrumps.find((t) => t.trumpId === card.toLowerCase());
    const { me } = board({ trumps: [card] });
    const shown = same(JSON.stringify(describeTrump(me.trumps[0])));
    expect([same(trump.trumpAbility), shown.includes(same(trump.trumpName))]).toEqual(["なし", true]);
    const theirs = officialActs.find((a) => a.actId === id);
    const mine: any = extraRules.actions.find((a) => a.id === `action.${id}`);
    expect([mine.name, mine.ruby, same(mine.text.effect), mine.cost]).toEqual([theirs.actName, theirs.ruby, same(theirs.actEffect), theirs.actCost]);
    expect(shown).toContain(same(theirs.actEffect));
  });
});
