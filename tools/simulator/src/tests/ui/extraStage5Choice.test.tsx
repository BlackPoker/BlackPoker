/** 切札 瞬殺・ファントム・充足・内乱・手札補充・リセットの、選ぶ画面と詳細（#741） */
import { readFileSync } from "node:fs";
import React from "react";
import TestRenderer from "react-test-renderer";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { act, board, extraRules, pass, play, refresh, submit, waiting } from "../rules-vnext/extraGame";
import { GameSession } from "../../engine/session/GameSession";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { describeTrump } from "../../ui/game/TrumpPresenter";

const official = parse(readFileSync(new URL("../../../../actionlist/original/act-frame.yaml", import.meta.url), "utf8"));
const officialActs: any[] = official.actList.flatMap((entry: any) => entry.acts ?? []);
const officialTrumps: any[] = official.trumpList.flatMap((entry: any) => entry.trumps ?? []);

const TRUMPS = [["S7", "instantKill"], ["H7", "phantomReverse", "illusion"], ["D9", "rest", "satisfaction"], ["C5", "civilWar", "riot"], ["C7", "handRefill"], ["C8", "reset"]] as const;
const DECIDE = "決定して解決する";

/** 選ぶ画面を開く。click で押し、sent に、決めた選択肢の番号が入る */
const open = (session: GameSession) => {
  const sent: number[] = [];
  let screen!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => { screen = TestRenderer.create(<DecisionPanel request={waiting(session)} onSubmit={(r) => sent.push(r.selectedPatternRef!)} />); });
  const textOf = (node: any): string => (typeof node === "string" ? node : (node.children ?? []).map(textOf).join(""));
  const buttons = () => screen.root.findAllByType("button");
  return {
    sent,
    text: () => textOf(screen.root),
    part: (id: string) => screen.root.findAll((n) => n.type === "div" && n.props["data-testid"] === id).map(textOf)[0],
    names: () => buttons().map(textOf),
    click: (text: string) => TestRenderer.act(() => {
      const found = buttons().filter((b) => textOf(b).includes(text));
      if (found.length !== 1) throw new Error(`ボタンが${found.length}個: ${text}（${buttons().map(textOf).join(" / ")}）`);
      found[0].props.onClick();
    }),
  };
};
const skipGraveTop = (session: GameSession) => { while (waiting(session).source.type === "ZONE_TOP_SELECTION") submit(session, 0); };

describe("瞬殺の、兵士を選ぶ画面", () => {
  const start = () => {
    const b = board({ trumps: ["S7"], field: ["S5", "H4", "D3"] }, { field: ["C9"] });
    b.me.fog.push({ id: "fog-x", componentId: "fog.up", card: b.me.life.pop(), bindings: { target: b.me.field[1].unitId, amount: 2 } });
    refresh(b.session);
    act(b.session, { action: "action.instantKill", target: b.foe.field[0].unitId });
    return { ...b, screen: open(b.session) };
  };

  it("だれの何の効果か、公式の文、選んだ数とサイズの合計、対象のサイズが出る", () => {
    const { screen, me } = start();
    expect(screen.part("decision-panel-header")).toContain(`${me.name} のユニットを選択`);
    expect(screen.part("effect-choice-note")).toBe(`${me.name} の「瞬殺」の効果対象：相手の ♣9（一般兵）公式の文${officialActs.find((a) => a.actId === "instantKill").actEffect}`);
    expect(screen.part("unit-choice-total")).toBe("選んだ 0体のサイズの合計: 0対象のサイズ: 9");
    screen.click("♠5");
    expect(screen.part("unit-choice-total")).toContain("選んだ 1体のサイズの合計: 5対象");
    screen.click("♥4");
    expect(screen.part("unit-choice-total")).toContain("選んだ 2体のサイズの合計: 11対象"); // アップの2を足して 5 + 6
  });

  it("初めは1体も選んでいない。1体以上を選ぶまで決められない", () => {
    const { session, screen, me } = start();
    expect(screen.part("invalid-selection")).toBe("1体以上を選んでください。");
    expect(screen.names().join()).not.toContain(DECIDE);
    screen.click("♦3");
    screen.click(DECIDE);
    submit(session, screen.sent[0]);
    expect(me.field.map((u: any) => u.cards[0].rank)).toEqual(["5", "4"]);
  });

  it("9体以上いて分けて聞くときは、前に選んだ分も合計に入れ、あと何体から選ぶかを書く", () => {
    const { session, foe } = board({ trumps: ["S7"], field: ["S2", "S3", "S4", "S5", "S6", "S8", "S9", "S10", "H8", "H9"] }, { field: ["CK"] });
    act(session, { action: "action.instantKill", target: foe.field[0].unitId });
    const first = open(session);
    expect(first.part("unit-choice-parts")).toContain("前に選んだのは 0体、この後で選ぶのは 2体の中から");
    expect(first.part("empty-selection-warning")).toContain("残りを選ぶ画面へ進みます");
    first.click("♠10");
    first.click(DECIDE);
    submit(session, first.sent[0]);
    const second = open(session);
    expect(second.part("unit-choice-parts")).toContain("前に選んだのは 1体、この後で選ぶのは 0体の中から");
    expect(second.part("unit-choice-total")).toContain("選んだ 1体のサイズの合計: 10対象のサイズ: 13");
    expect(second.part("empty-selection-warning")).toContain("前に選んだ1体だけに決まります");
    second.click("♥8");
    expect(second.part("unit-choice-total")).toContain("選んだ 2体のサイズの合計: 18");
  });
});

describe("幻影の画面", () => {
  const start = (field: string[]) => {
    const b = board({ trumps: ["H7"], field });
    act(b.session, { action: "action.end" });
    return { ...b, screen: open(b.session) };
  };

  it("防壁にする兵士は、0体でも決められる。合計サイズは関係ないので出さない", () => {
    const { screen } = start(["S5", "S6"]);
    expect([screen.part("unit-choice-total"), screen.part("invalid-selection")]).toEqual([undefined, undefined]);
    expect(screen.part("empty-selection-warning")).toContain("だれも選ばずに「幻影」を解決します");
    expect(screen.names().join()).toContain(DECIDE);
  });

  it("並べ替えは、今の並びと、ここまでの新しい並びが出る", () => {
    const { session, screen } = start(["-S5", "-S6", "-S8"]);
    expect(screen.part("effect-choice-what")).toContain("防壁の順番を、ライフ側の1番目から1つずつ選びます。");
    expect(screen.part("unit-order-before")).toMatch(/^今の並び1\. .*♠52\. .*♠63\. .*♠8$/);
    expect(screen.part("unit-order-after")).toBe("新しい並び1. ？2. ？3. ？");
    expect(screen.names().join()).toContain("並べ替えない");
    screen.click("♠8");
    screen.click(DECIDE);
    submit(session, screen.sent[0]);
    const next = open(session);
    expect(next.part("unit-order-before")).toMatch(/♠5.*♠6.*♠8/);
    expect(next.part("unit-order-after")).toMatch(/^新しい並び1\. .*♠82\. ？3\. ？$/);
    expect(next.names().join()).not.toContain("並べ替えない");
  });
});

describe("ファントムリバースの、キーユニットを選ぶ画面", () => {
  it("どの防壁か、自分には札の名前も見える", () => {
    const { session } = board({ trumps: ["H7"], field: ["-S5", "-HK"] });
    const screen = open(session);
    screen.click("ファントムリバース");
    expect(screen.names().filter((n) => n.startsWith("キーユニット"))).toEqual([expect.stringMatching(/^キーユニット 防壁① ♠5 をドライブ/), expect.stringMatching(/^キーユニット 防壁② [♥♡]K をドライブ/)]);
  });
});

describe("手札を捨てる画面（内乱、リセット、エンド）", () => {
  const civilWar = (theirs: string[]) => {
    const b = board({ trumps: ["C5"], field: ["-S6"], hand: ["C9", "S9"] }, { hand: theirs });
    play(b.session, b.me, "action.civilWar", ["C9"]);
    while (waiting(b.session).source.type === "ACTION_REQUEST") pass(b.session);
    return { ...b, screen: open(b.session) };
  };

  it("内乱：選ぶのは相手。だれのアクションで、手札を何枚捨てるか、公式の文が出る。使った人の手札は出ない", () => {
    const { screen, me, foe } = civilWar(["H2", "H3", "H4"]);
    expect(screen.part("decision-panel-header")).toContain(`${foe.name} の`);
    expect(screen.part("effect-choice-note")).toContain(`${me.name} の「内乱」の効果相手のアクション`);
    expect(screen.part("effect-choice-what")).toBe("自分の手札を2枚捨てます。");
    expect(screen.part("hand-pick-count")).toContain("0 / 2枚"); // 組の一覧でなく、1枚ずつ選ぶ（#752）
    expect(screen.part("effect-choice-note")).toContain("対象の対戦相手は手札を2枚捨てる。");
    expect(screen.text()).not.toContain("♠9");
  });

  it("内乱：手札が1枚なら、説明も選択肢も1枚", () => {
    const { screen } = civilWar(["H4"]);
    expect(screen.part("effect-choice-what")).toBe("自分の手札を1枚捨てます。");
    expect(screen.names()[0]).toMatch(/カード選択 \(1枚\): \[[♥♡]4\]/);
  });

  it("エンドの、7枚への調整", () => {
    const { session } = board({ hand: ["S2", "S3", "S4", "S5", "S6", "S8", "S9", "S10", "H2"] });
    act(session, { action: "action.end" });
    while (waiting(session).source.type === "ACTION_REQUEST") pass(session);
    const screen = open(session);
    expect(screen.part("effect-choice-what")).toBe("自分の手札を2枚捨てます。");
    expect(screen.part("hand-pick-count")).toContain("0 / 2枚");
  });

  it("手札から選んで場に出す効果（スイッチ）には、捨てるとは書かない", () => {
    const { session } = board({ trumps: ["C4"], field: ["C5"], hand: ["H3", "S9"] });
    act(session, { action: "action.switch" });
    expect(open(session).part("effect-choice-what")).toBe("自分の手札から、カードを1枚選びます。");
  });

  it("リセット：捨てなくてもよいことが、公式の文と同じ言葉（捨ててもよい）で分かる", () => {
    const { session } = board({ trumps: ["C8", "-S4"] }, { hand: ["H2", "H3"] });
    act(session, { action: "action.reset" });
    skipGraveTop(session);
    const screen = open(session);
    expect(screen.part("effect-choice-what")).toBe("自分の手札を2枚捨ててもよい。");
    expect(screen.part("hand-pick-count")).toContain("0 / 2枚");
    expect(screen.names()).toContain("選ばない");
  });
});

describe("詳細の文が、公式の文（act-frame.yaml）と同じ", () => {
  const same = (s: string) => s.replace(/\\n|\s/g, "");

  it.each(TRUMPS)("切札 %s", (card, ...actions) => {
    const trump = officialTrumps.find((t) => t.trumpId === card.toLowerCase());
    const { me } = board({ trumps: [card] });
    const shown = same(JSON.stringify(describeTrump(me.trumps[0])));
    expect(shown).toContain(same(trump.trumpName));
    if (same(trump.trumpAbility) !== "なし") expect(shown).toContain(same(trump.trumpAbility)); // 能力がなければ、アクションだけを出す
    for (const id of actions) {
      const theirs = officialActs.find((a) => a.actId === id);
      const mine: any = extraRules.actions.find((a) => a.id === `action.${id}`);
      expect([mine.name, mine.ruby, same(mine.text.effect), mine.cost]).toEqual([theirs.actName, theirs.ruby, same(theirs.actEffect), theirs.actCost]);
      expect(shown).toContain(same(theirs.actEffect));
    }
  });
});
