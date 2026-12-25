/** 2枚組の兵士（リアニメーター・破砕士・策士・騎士）の、盤面と、選ぶ画面と、詳細（#746） */
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TestRenderer from "react-test-renderer";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { GameSession } from "../../engine/session/GameSession";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { effectTextOf, getPresentationRules } from "../../engine/session/playtest/PresentationRules";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { BattleRelationPresenter } from "../../ui/game/BattleRelationPresenter";
import { PlayerBoard } from "../../ui/game/PlayerBoard";
import { PlayerObservationPresenter } from "../../ui/game/PlayerObservationPresenter";
import { StageTargetPresenter } from "../../ui/game/StageTargetPresenter";
import { describeTrump, unitRules } from "../../ui/game/TrumpPresenter";
import { UnitCard } from "../../ui/game/UnitCard";
import { act, Board, extraRules, fieldOf, play, refresh, setGrave, settle, submit, waiting } from "../rules-vnext/extraGame";
import { pairBoard, PAIRS, passToChoice } from "../rules-vnext/extraPairs";

const official = parse(readFileSync(new URL("../../../../actionlist/original/act-frame.yaml", import.meta.url), "utf8"));
const itemsOf = (list: string, items: string): any[] => official[list].flatMap((entry: any) => entry[items] ?? []);
const officialAct = (id: string) => itemsOf("actList", "acts").find((a) => a.actId === id);
const same = (text: string) => text.replace(/\s/g, "");
/** 画面では、♡♢を ♥♦ で出す */
const shownText = (id: string) => officialAct(id).actEffect.trim().replace(/♡/g, "♥").replace(/♢/g, "♦");

const ORIGIN = { reanimator: "reincarnationSummon", wallBreaker: "pulverize", strategist: "strategistPredict", knight: "knightSweep" } as const;
const DECIDE = "決定して解決する";
const textOf = (node: any): string => (typeof node === "string" ? node : (node.children ?? []).map(textOf).join(""));
const plain = (element: React.ReactElement) => renderToStaticMarkup(element).replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const observe = (session: GameSession, viewer: string) => ObservationFactory.createObservation(session.state, viewer, { components: extraRules.components });
const boardText = (session: GameSession, viewer: string, owner: string) =>
  plain(<PlayerBoard playerKey={owner} viewModel={PlayerObservationPresenter.buildPlayerViewModel(owner, observe(session, viewer), session.state, viewer as any)} />);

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
    choices: () => buttons().map(textOf).filter((n) => n.startsWith("✓")).map((n) => n.slice(1)),
    tap: (unitId: string) => TestRenderer.act(() => screen.update(panel({ unitId, seq: ++taps }))),
    click: (text: string) => TestRenderer.act(() => {
      const found = buttons().filter((b) => textOf(b).includes(text));
      if (found.length !== 1) throw new Error(`ボタンが${found.length}個: ${text}（${buttons().map(textOf).join(" / ")}）`);
      found[0].props.onClick();
    }),
  };
};

describe.each(PAIRS.map((p) => [p.title, p] as const))("盤面の%s", (title, { trump, key, id }) => {
  const spec = `${trump}+${key}`;
  const mark = officialAct(ORIGIN[id]).actName;
  const symbols = (code: string) => `${{ S: "♠", H: "♥", D: "♦", C: "♣" }[code[0]]}${code.slice(1)}`;

  it("だれが見ても、名前、2枚の札、サイズ11、その兵士で使えるアクションの名前が分かる", () => {
    const { session, myKey, foeKey } = pairBoard({ field: [spec, "S9"] }, { field: ["C9"] });
    for (const viewer of [myKey, foeKey]) {
      const shown = boardText(session, viewer, myKey);
      expect(shown).toContain(title);
      // PC の幅と、スマホの幅の、両方の表示に1回ずつ
      expect(shown.split(mark)).toHaveLength(3);
      expect(shown).toContain(`${symbols(trump)}+${symbols(key)}`);
      expect(shown).toMatch(/SIZE:11/);
      expect(shown).toMatch(/S:11/);
      expect(boardText(session, viewer, foeKey)).not.toContain(mark);
    }
  });

  it("防壁になったら、相手には、札も、使えたアクションの名前も見えない", () => {
    const { session, me, myKey, foeKey } = pairBoard({ field: [spec] });
    Object.assign(me.field[0], { face: "down", componentId: "character.bulwark", kind: "防壁" });
    expect(boardText(session, foeKey, myKey)).not.toMatch(new RegExp(`${mark}|${title}|${symbols(trump)}|${symbols(key)}`));
  });

  it("詳細に、公式の能力の文と、使えるアクションの文が出る", () => {
    const { session, myKey } = pairBoard({ field: [spec] });
    const [unit] = observe(session, myKey).players.find((p) => p.playerId === myKey)!.field;
    const { charName, charAbility } = itemsOf("charList", "chars").find((c) => c.charId === id);
    expect(unitRules(unit).map((r) => [r.name, same(r.text!)])).toEqual([
      [charName, same(charAbility)],
      [`${mark}（コスト: C。この兵士をドライブして使う）`, same(officialAct(ORIGIN[id]).actEffect)],
    ]);
    const renderer = TestRenderer.create(<UnitCard unit={unit} />);
    TestRenderer.act(() => renderer.root.findByProps({ "data-testid": `unit-card-${unit.unitId}` }).props.onClick());
    const shown = same(textOf(renderer.root.findByProps({ "data-testid": "unit-detail-rules" })));
    expect(shown).toContain(same(charAbility));
    expect(shown).toContain(same(officialAct(ORIGIN[id]).actEffect));
  });

  it("切札の詳細に、アクションの公式の文が、公式の順に全部出る。クイックの「参照」には、すぐ上にある参照先の文を続けない", () => {
    const { session, myKey } = pairBoard({ trumps: [trump] });
    const { name, rules } = describeTrump(observe(session, myKey).players.find((p) => p.playerId === myKey)!.trumps[0]);
    const { trumpName } = itemsOf("trumpList", "trumps").find((t) => t.trumpId === `${trump[0].toLowerCase()}J`);
    expect(name).toBe(trumpName);
    const p = PAIRS.find((x) => x.id === id)!;
    expect(rules.map((r) => [r.name, same(r.text!)])).toEqual([p.summon, p.quick, ...(id === "strategist" ? ["counterSummonStrategist"] : []), ORIGIN[id], p.revive].map((a) => [officialAct(a).actName, same(officialAct(a).actEffect)]));
  });

  it("対象の一覧と、ステージの Target に、2枚の札の名前が出る", () => {
    const { session, foe, myKey } = pairBoard({ hand: ["D9", "D6"] }, { field: [spec, "S9"] });
    foe.field[1].cards.push({ id: "x", suit: "S", rank: "2", value: 2 });
    Object.assign(foe.field[1], { componentId: "character.armedSoldier", kind: "装備兵" });
    refresh(session);
    const { targetSelections } = waiting(session).catalog;
    expect(targetSelections.filter((t) => t.targetType === "unit").map((t) => t.primaryLabel)).toEqual([`${foe.name} の ${title} ${symbols(trump)}+${symbols(key)}`, `${foe.name} の 装備兵 ♠9+♠2`]);
    for (const [i, name] of [`${title} ${symbols(trump)}+${symbols(key)}`, "装備兵 ♠9+♠2"].entries()) {
      const targets = [{ type: "unit", unitId: foe.field[i].unitId }];
      const { requestTargetLabels } = StageTargetPresenter.buildStageTargetPresentation([{ id: "r", targets } as any], BattleRelationPresenter.buildPresentationMap(undefined, observe(session, myKey)), myKey);
      expect(requestTargetLabels.get("r")!.map((l) => l.replace(/♡/g, "♥").replace(/♢/g, "♦"))).toEqual([`相手 ${name}`]);
    }
  });

  it("防壁2体になったら、相手の対象の一覧とステージの Target に、札は出ない", () => {
    const { session, foe, myKey } = pairBoard({ hand: ["D9", "D6"] }, { field: [`-${trump}`, `-${key}`] });
    expect(waiting(session).catalog.targetSelections.filter((t) => t.targetType === "unit").map((t) => t.displayName)).toEqual([`${foe.name} の 防壁① (charge)`, `${foe.name} の 防壁② (charge)`]);
    const units = BattleRelationPresenter.buildPresentationMap(undefined, observe(session, myKey));
    expect([...units.values()].map((u) => [u.humanLabel, u.targetLabel])).toEqual([["防壁①", undefined], ["防壁②", undefined]]);
  });
});

it("「参照」とだけ書いてある効果の文は、どれも参照先が見つかる。ほかのアクションの文は、公式のまま", () => {
  const { actions } = getPresentationRules();
  const referring = actions.filter((a) => a.text?.effect?.startsWith("効果の内容は"));
  expect(referring).toHaveLength(4);
  for (const a of actions) expect(effectTextOf(a) !== a.text?.effect, a.name).toBe(referring.includes(a));
});

it("兵士の列は、切札の置き場があるときか、2枚組の兵士がいるときだけ、広い画面で折り返す。ほかの形式の盤面は、装備兵がいても変わらない", () => {
  const rowClass = (b: Board) => {
    const player = PlayerObservationPresenter.buildPlayerViewModel(b.myKey, observe(b.session, b.myKey), b.session.state, b.myKey as any);
    return renderToStaticMarkup(<PlayerBoard playerKey={b.myKey} viewModel={player} />).match(/player-board-soldier-row.*?class="(flex gap[^"]*)"/)![1].trim();
  };
  expect(rowClass(pairBoard({ field: ["S5"], trumps: ["CJ"] }))).toContain("lg:flex-wrap");
  // 切札が2枚とも兵士になって、置き場がなくなった
  for (const { trump, key } of PAIRS) expect(rowClass(pairBoard({ field: ["S7", `${trump}+${key}`] }))).toContain("lg:flex-wrap");
  const plainBoard = pairBoard({ field: ["S5"] });
  const unwrapped = "flex gap-0.5 lg:gap-1.5 items-center justify-center min-w-full w-max";
  expect(rowClass(plainBoard)).toBe(unwrapped);
  plainBoard.me.field[0].cards.push({ id: "x", suit: "S", rank: "9", value: 9 });
  Object.assign(plainBoard.me.field[0], { componentId: "character.armedSoldier", kind: "装備兵" });
  expect(rowClass(plainBoard)).toBe(unwrapped);
});

it("ふつうの兵士と装備兵の表示は、変わらない。装備兵は、2枚目を枚数だけで出す", () => {
  const { session, myKey, me } = pairBoard({ field: ["S5"] });
  me.field[0].cards.push({ id: "x", suit: "S", rank: "9", value: 9 });
  Object.assign(me.field[0], { componentId: "character.armedSoldier", kind: "装備兵" });
  expect(boardText(session, myKey, myKey)).toMatch(/♠5\+1/);
  const { session: other, myKey: key } = pairBoard({ field: ["S5"] });
  expect(boardText(other, key, key)).not.toMatch(/転生召喚|粉砕|先読み|薙払/);
});

describe("破砕士召喚の、防壁を選ぶ画面", () => {
  const start = () => {
    const b = pairBoard({ trumps: ["HJ"], hand: ["D5"], field: ["-C2", "S4", "-DK"] }, { field: ["-C5", "C6", "-S8"] });
    play(b.session, b.me, "action.summonWallBreaker", ["D5"]);
    passToChoice(b.session);
    return { ...b, screen: open(b.session) };
  };

  it("両方の場から1体を選ぶこと、だれの防壁かが分かる。相手の伏せた札は、出ない", () => {
    const { screen, me, foe } = start();
    expect(screen.part("decision-panel-header")).toContain("1体を選択");
    expect(screen.part("effect-choice-note")).toBe(`${me.name} の「破砕士召喚」の効果墓地へ移す1体を、両方のプレイヤーの場から選びます。盤面をタップしても選べます。公式の文${shownText("summonWallBreaker")}`);
    expect(screen.choices()).toEqual([expect.stringMatching(/^防壁① ♣2$/), expect.stringMatching(/^防壁② [♦♢]K$/), "相手の 防壁①", "相手の 防壁②"]);
    expect(screen.text()).not.toMatch(/♣5|♠8/);
    expect(foe.field).toHaveLength(3);
  });

  it("盤面で相手の防壁を押しても選べる", () => {
    const { session, screen, foeKey, foe } = start();
    screen.tap(`hidden-${foeKey}-field-2`);
    screen.click(DECIDE);
    submit(session, screen.sent[0]);
    settle(session);
    expect(fieldOf(foe)).toEqual(["C5", "C6"]);
  });
});

describe("相手が選ぶ画面（騎士召喚、薙払）", () => {
  const foeScreen = (b: Board) => {
    passToChoice(b.session);
    expect(waiting(b.session).playerId).toBe(b.foeKey);
    return open(b.session);
  };

  it("騎士召喚：相手のアクションの効果で、自分の兵士を1体選ぶことが分かる", () => {
    const b = pairBoard({ trumps: ["CJ"], hand: ["S5"], field: ["-C2", "S4"] }, { field: ["C5", "-C6", "CJ+S7"] });
    play(b.session, b.me, "action.summonKnight", ["S5"]);
    const screen = foeScreen(b);
    expect(screen.part("decision-panel-header")).toContain(`${b.foe.name} が1体を選択`);
    expect(screen.part("effect-choice-note")).toBe(`${b.me.name} の「騎士召喚」の効果相手のアクション墓地へ移す1体を、自分の場から選びます。盤面をタップしても選べます。公式の文${shownText("summonKnight")}`);
    expect(screen.choices()).toEqual(["一般兵 ♣5", "騎士 ♣J+♠7"]);
  });

  it("クイック騎士召喚：「騎士召喚」を参照、の後に、騎士召喚の文が続く。選んだ兵士がどうなるかが分かる", () => {
    const b = pairBoard({ trumps: ["CJ"], hand: ["S5", "D9"], field: ["-C2"] }, { field: ["C5", "C6"] });
    play(b.session, b.me, "action.quickSummonKnight", ["S5"]);
    expect(foeScreen(b).part("effect-choice-note")).toBe(
      `${b.me.name} の「クイック騎士召喚」の効果相手のアクション墓地へ移す1体を、自分の場から選びます。盤面をタップしても選べます。公式の文${shownText("quickSummonKnight")}\n騎士召喚：${shownText("summonKnight")}`
    );
  });

  it("薙払：伏せた防壁も並び、自分の札なので、名前まで出る", () => {
    const b = pairBoard({ field: ["CJ+S5"] }, { field: ["C5", "-C6"] });
    act(b.session, { action: "action.knightSweep" });
    const screen = foeScreen(b);
    expect(screen.part("effect-choice-note")).toContain(`${b.me.name} の「薙払」の効果相手のアクション墓地へ移す1体を、自分の場から選びます。`);
    expect(screen.choices()).toEqual(["一般兵 ♣5", "防壁① ♣6"]);
  });
});

it("リアニメーター召喚と転生召喚：場に出すカードを、墓地から1枚選ぶことが分かる", () => {
  const b = pairBoard({ trumps: ["SJ"], hand: ["H5", "D9"], field: ["-C2"] });
  setGrave(b.me, "S9", "HK");
  refresh(b.session);
  play(b.session, b.me, "action.quickSummonReanimator", ["H5"]);
  passToChoice(b.session);
  expect(open(b.session).part("effect-choice-what")).toBe("場に出すカードを、自分の墓地から1枚選びます。");
  const c = pairBoard({ field: ["SJ+H5", "S4"] });
  setGrave(c.me, "S9", "HK");
  refresh(c.session);
  act(c.session, { action: "action.reincarnationSummon", target: c.me.field[1].unitId });
  const screen = open(c.session);
  expect(screen.part("effect-choice-note")).toContain("の「転生召喚」の効果対象：♠4（一般兵）場に出すカードを、自分の墓地から1枚選びます。");
  expect(screen.choices().sort()).toEqual([expect.stringContaining("♠9"), expect.stringContaining("K")]);
});

it("2枚組の兵士が対象のとき、2枚の札と種類を書く", () => {
  const b = pairBoard({ field: ["SJ+H5"] });
  setGrave(b.me, "S9", "HK");
  refresh(b.session);
  act(b.session, { action: "action.reincarnationSummon", target: b.me.field[0].unitId });
  expect(open(b.session).part("effect-choice-target")).toMatch(/^対象：♠J\+[♡♥]5（リアニメーター）$/);
});

it("先読み：手札から1枚選び、次に、一番上か一番下かを選ぶ", () => {
  const b = pairBoard({ field: ["DJ+C5"], hand: ["S9"] });
  act(b.session, { action: "action.strategistPredict" });
  const cards = open(b.session);
  expect(cards.part("effect-choice-what")).toBe("ライフに置くカードを、自分の手札から1枚選びます。");
  expect(cards.choices()).toHaveLength(3);
  submit(b.session, 0);
  const place = open(b.session);
  expect(place.part("effect-choice-what")).toBe("どれか1つを選びます。");
  expect(place.choices()).toEqual(["ライフの一番上に置く", "ライフの一番下に置く"]);
});
