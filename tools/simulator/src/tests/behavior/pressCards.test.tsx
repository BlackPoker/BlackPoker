/** 札と行き先を押して遊ぶ（#805）。押す所は、名前（札の印、ボタンの文）で探し、何が渡されたか、対戦がどう進んだかを確かめる */
import { act as render } from "react-test-renderer";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DecisionRequest } from "../../domain/decision/DecisionRequest";
import type { ScenarioPlayerV1 } from "../../domain/scenario/ScenarioTypes";
import { PatternExecutor } from "../../engine/decision/PatternExecutor";
import { describeEmptyChoice } from "../../engine/session/playtest/EmptyChoice";
import { describeWhatToChoose } from "../../ui/decision/EffectChoiceNote";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { GameLog } from "../../ui/game/GameLog";
import { MobileHeaderMenu } from "../../ui/game/MobileHeaderMenu";
import { MatchSetupScreen } from "../../ui/playtest/MatchSetupScreen";
import { UnitDetailModal } from "../../ui/game/UnitDetailModal";
import { TrumpDetail } from "../../ui/game/TrumpZone";
import { PackModal } from "../../ui/game/ZoneModals";
import { validateAndNormalizePreferences } from "../../ui/preferences/PlaytestUserPreferences";
import { pressedCardFor } from "../../ui/press/pressedCards";
import { PressTable, PressTableProps } from "../../ui/press/PressTable";
import { Node, openPlaytest, passTime, textOf, useStoppedClock } from "../fixtures/extraOpening/playtestScreen";
import { act, board, Board, code, fieldOf, pass, passAll, refresh, setGrave, submit, unitOf, waiting } from "../rules-vnext/extraGame";
import { pairBoard } from "../rules-vnext/extraPairs";
import { card, openScene, soldier } from "../ui/extraStage9Play";
import { cardName, PlayingCard } from "../../ui/table/PlayingCard";
import { TableArrows } from "../../ui/table/TableArrows";
import { button, buttons, event, guideOf, isHost, labelOf, mountPress, spot, tableButtons, windowOf } from "../ui/pressScreen";

/** b の今の判断を、押して選ぶ卓で開く。札は、マークと数字の名前で押す */
function openTable(b: Board, props: Partial<PressTableProps> = {}) {
  const { session } = b;
  const request = waiting(session);
  const me = request.playerId === b.myKey ? b.me : b.foe;
  const warn: PressTableProps["warn"] = ({ ref, actionId }) => describeEmptyChoice(actionId, session.state, request.playerId, request.catalog.costPayments[request.patterns[ref].costPaymentRef ?? -1]);
  const t = mountPress(session, request, { warn, ...props });
  const cardOf = (name: string) => `card:${me.hand.find((c: any) => code(c) === name).id}`;
  const unitToken = (player: any, name: string) => `unit:${[...player.field, ...player.trumps].find((u: any) => u.cards.some((c: any) => code(c) === name)).unitId}`;
  return {
    ...t, request, cardOf,
    chosen: () => {
      expect(t.answers).toHaveLength(1);
      return describeAnswer(request, t.answers[0].ref);
    },
    hand: (name: string) => t.press(cardOf(name)),
    unit: (player: any, name: string) => t.press(unitToken(player, name)),
    unitLabel: (player: any, name: string) => labelOf(t.root, unitToken(player, name)),
    spotOf: (player: any, name: string) => spot(t.root, unitToken(player, name))!,
  };
}

/** 選んだ手の中身 */
function describeAnswer({ catalog: c, patterns }: Readonly<DecisionRequest>, ref: number) {
  const p = patterns[ref];
  const payment = c.costPayments[p.costPaymentRef ?? -1];
  const effect = c.effectSelections[p.effectSelectionRef ?? -1];
  return {
    action: c.actions[p.actionSelectionRef ?? -1]?.actionName,
    keys: c.cardSelections[p.keyCardSelectionRef ?? -1]?.cardIds ?? [],
    paid: [...(payment?.drivenBulwarkUnitIds ?? []), ...(payment?.discardedCardIds ?? [])],
    target: c.targetSelections[p.targetSelectionRef ?? -1]?.targetUnitId,
    values: effect?.selectedValues ?? [],
    blocks: (effect?.assignments ?? []).filter((a) => a.selectedUnitIds.length > 0).map((a) => [a.sourceUnitId, a.selectedUnitIds]),
  };
}

describe("設定で「カードを押して遊ぶ」を選ぶ", () => {
  useStoppedClock();
  afterEach(() => void vi.unstubAllGlobals());

  const start = async ({ isDesktop = true, mode = "humanVsAi" } = {}) => {
    const s = await openPlaytest("?bpv=1&env=official%3Astandard-pack&mode=humanVsAi&human=p1&policy=seededRandom&seed=5", isDesktop);
    await s.call(() => (s.root.findByType(MatchSetupScreen).props as any).onSelectMatchMode(mode));
    await s.press(s.buttons((id) => id === "start-match-button")[0], "対戦開始");
    const menu = () => s.root.findByType(MobileHeaderMenu).props as any;
    const has = (id: string) => s.root.findAll((n) => isHost(n) && n.props["data-testid"] === id).length > 0;
    /** 設定のメニューを開いて、ボタンを押し、閉じる */
    const set = async (name: string, value: boolean) => {
      await s.press(s.buttons((id) => id === "header-settings-menu-button")[0], "設定・メニュー");
      await s.press(s.buttons((id) => id === `${name}-${value ? "on" : "off"}`)[0], name);
      await s.call(() => menu().onClose());
    };
    const tap = (name: string) => s.press(button(s.root, name), name);
    return { ...s, menu, has, set, tap, panels: () => s.root.findAllByType(DecisionPanel).length };
  };

  it("オンにすると、右の選ぶ欄がなくなり、盤面に、今できる「アタック」「エンド」だけが出る。リクエストの後は「パス」だけになる。オフに戻すと、選ぶ欄に戻る", async () => {
    const s = await start();
    expect([s.panels(), tableButtons(s.root)]).toEqual([1, []]);
    await s.set("press-cards", true);
    expect([s.panels(), tableButtons(s.root), s.has("desktop-log-debug-container")]).toEqual([0, ["アタック", "エンド"], true]);
    await s.tap("一覧から選ぶ");
    const { request, onSubmit } = s.root.findByType(DecisionPanel).props;
    const summon = request.patterns.findIndex((p) => request.catalog.actions[p.actionSelectionRef ?? -1]?.actionId === "action.summonSoldier");
    await s.call(() => onSubmit({ decisionId: request.decisionId, stateVersion: request.stateVersion, selectedPatternRef: summon }));
    expect([s.panels(), tableButtons(s.root)]).toEqual([0, ["パス"]]); // 一覧は、選んだら閉じる
    await s.set("press-cards", false);
    expect([s.panels(), tableButtons(s.root)]).toEqual([1, []]);
  });

  it("「右の欄」を消すと、対戦ログなどがなくなる。「一覧から選ぶ」を押した間だけ選ぶ欄が開き、「カードで選ぶ」で閉じる。出すに戻すと、また出る", async () => {
    const s = await start();
    await s.set("press-cards", true);
    await s.set("hides-side-pane", true);
    expect([s.has("playtest-right-pane"), s.panels()]).toEqual([false, 0]);
    await s.tap("一覧から選ぶ");
    expect([s.has("playtest-right-pane"), s.panels(), tableButtons(s.root)]).toEqual([true, 1, []]);
    await s.tap("カードで選ぶ");
    expect([s.has("playtest-right-pane"), s.panels()]).toEqual([false, 0]);
    await s.set("hides-side-pane", false);
    expect([s.has("desktop-log-debug-container"), s.panels()]).toEqual([true, 0]);
  });

  it("右の欄を消したまま、カードを押して遊ぶのをオフにすると、選ぶ欄は出る（選べなくならない）", async () => {
    const s = await start();
    await s.set("press-cards", true);
    await s.set("hides-side-pane", true);
    await s.set("press-cards", false);
    expect([s.has("playtest-right-pane"), s.panels()]).toEqual([true, 1]);
  });

  it("「右の欄」を選ぶボタンは、カードを押して遊ぶのがオンのときだけ、メニューに出る", async () => {
    const s = await start();
    await s.press(s.buttons((id) => id === "header-settings-menu-button")[0], "設定・メニュー");
    expect([s.has("press-cards-on"), s.has("hides-side-pane-on")]).toEqual([true, false]);
    await s.press(s.buttons((id) => id === "press-cards-on")[0], "オン");
    expect(s.has("hides-side-pane-on")).toBe(true);
  });

  it("2つの設定は、次に開いたときも残る。選んでいなければ、オフで、右の欄は出す", () => {
    const usual = validateAndNormalizePreferences({ schemaVersion: 1 });
    expect([usual?.pressCards, usual?.hidesSidePane]).toEqual([undefined, undefined]);
    expect(validateAndNormalizePreferences({ schemaVersion: 1, pressCards: true, hidesSidePane: true })).toMatchObject({ pressCards: true, hidesSidePane: true });
  });

  it("始める前の選択（エクストラの切札）は、右の欄を消していても、今の選ぶ欄で選べる。選ぶと、欄は消える", async () => {
    const s = await openPlaytest("");
    const setup = () => s.root.findByType(MatchSetupScreen).props as any;
    await s.call(() => setup().onSelectEnvironment("official:mast-extra"));
    await s.call(() => setup().onSelectMatchMode("humanVsAi"));
    await s.call(() => setup().onSeedModeChange("manual"));
    await s.call(() => setup().onSeedInputChange("1"));
    for (const [kind, ...cards] of [["trump", "♠A", "♠5"], ["scenario", "♦K", "♦7", "♥8"], ["rare", "Joker"]]) {
      for (const name of cards) await s.press(s.buttons((id, n) => id === `${kind}-candidate-card` && n.props["aria-label"] === name)[0], name);
      await s.press(s.buttons((id) => id === `confirm-${kind}-button`)[0], kind);
    }
    await s.press(s.buttons((id) => id === "start-match-button")[0], "対戦開始");
    const menu = () => s.root.findByType(MobileHeaderMenu).props as any;
    await s.call(() => menu().onSelectPressCards(true));
    await s.call(() => menu().onSelectHidesSidePane(true));
    const shown = () => ["playtest-right-pane", "setup-selection-option"].map((id) => s.root.findAll((n) => isHost(n) && n.props["data-testid"] === id).length > 0);
    expect([shown(), button(s.root, "一覧から選ぶ") !== undefined]).toEqual([[true, true], false]);
    await s.press(s.buttons((id) => id === "setup-selection-option")[0], "切札");
    await s.press(s.buttons((id) => id === "setup-selection-submit")[0], "表にする");
    for (let i = 0; i < 20 && !button(s.root, "一覧から選ぶ"); i++) await passTime(500);
    expect([shown(), button(s.root, "一覧から選ぶ") !== undefined]).toEqual([[false, false], true]);
  });

  it("防壁設置を押して、解決した後に「1つ戻る」を押すと、どの札を防壁にするかを選び直せる（勝手に、また進まない）", async () => {
    const s = await start();
    await s.set("press-cards", true);
    const table = () => s.root.findByType(PressTable).props;
    const hand = () => table().board.bottom.handCards.map((c) => c.cardInstanceId);
    await s.call(() => spot(s.root, "card:p1-c-D3")!.props.onClick(event));
    await s.call(() => spot(s.root, "zone:bulwark")!.props.onClick(event));
    for (let i = 0; i < 40 && hand().includes("p1-c-D3"); i++) await passTime(300);
    expect(hand()).not.toContain("p1-c-D3");
    await s.tap("↶ 1つ戻る");
    await passTime(3000);
    expect([table().request?.source.type, hand().includes("p1-c-D3")]).toEqual(["EFFECT_RESOLUTION", true]);
    await s.call(() => spot(s.root, "card:p1-c-D7")!.props.onClick(event));
    expect([hand().includes("p1-c-D3"), hand().includes("p1-c-D7")]).toEqual([true, false]);
  });

  it("札を押して、設定のメニューを開いている間に Esc を押しても、選びかけは残る。閉じてから押すと、やめる", async () => {
    const s = await start();
    await s.set("press-cards", true);
    const keys = new Set<(e: any) => void>();
    /** 画面の部品は、押すたびに window を作り直すので、そのたびに、キーの受け手を集める */
    const run = (what: () => void) => s.call(() => {
      Object.assign(window, { addEventListener: (type: string, f: any) => type === "keydown" && keys.add(f), removeEventListener: (_: string, f: any) => keys.delete(f) });
      what();
    });
    const pressEsc = () => run(() => [...keys].forEach((f) => f({ ...event, key: "Escape", target: null })));
    await run(() => spot(s.root, "card:p1-c-D3")!.props.onClick(event));
    await run(() => s.buttons((id) => id === "header-settings-menu-button")[0].props.onClick());
    await pressEsc();
    await run(() => s.menu().onClose());
    expect(guideOf(s.root)).toContain("♦3：行き先を押す");
    await pressEsc();
    expect(guideOf(s.root)).toBe("");
  });

  it("「1つ戻る」を押すと、1つ前の判断に戻る", async () => {
    const s = await start();
    await s.set("press-cards", true);
    const now = () => s.root.findByType(PressTable).props.request?.stateVersion;
    const before = now();
    await s.tap("アタック");
    for (let i = 0; i < 20 && now() === undefined; i++) await passTime(500);
    expect(now()).not.toBe(before);
    await s.tap("↶ 1つ戻る");
    expect([now(), tableButtons(s.root)]).toEqual([before, ["アタック", "エンド"]]);
  });

  it("相手の手の演出が続いている間に札を押すと、残りの演出を飛ばして、その札の行き先が出る。押さなければ、演出は続く", async () => {
    const s = await start();
    await s.set("press-cards", true);
    await s.set("anime-mode", true);
    const cutIns = () => s.root.findAll((n) => isHost(n) && n.props["data-testid"] === "anime-cutin").length;
    const myCard = () => s.root.findAll((n) => isHost(n) && `${n.props["data-anchor"]}`.startsWith("card:") && n.props.onClick)[0];
    await s.tap("エンド");
    for (let i = 0; i < 40 && !(cutIns() && myCard()); i++) await passTime(100);
    await passTime(100);
    expect(cutIns()).toBe(1);
    await s.call(() => myCard().props.onClick(event));
    expect([cutIns(), guideOf(s.root)]).toEqual([0, expect.stringMatching(/押す|使えません/)]);
  });

  it.each([
    ["設定がオフ", {}, () => {}],
    ["一覧の盤面", {}, (s: any) => s.menu().onSelectBoardStyle("list")],
    ["スマートフォンの幅", { isDesktop: false }, () => {}],
    ["2人で1つの画面", { mode: "humanVsHuman" }, () => {}],
  ])("%s：押す形は何も出ない", async (name, where, change) => {
    const s = await start(where);
    const usual = name === "設定がオフ" ? undefined : s.menu().onSelectPressCards;
    if (usual) await s.call(() => usual(true)); // PC の幅で AI と対戦したときに、オンにしてある
    await s.call(() => change(s));
    expect(s.root.findAllByType(PressTable)).toHaveLength(0);
    expect(s.screen()).not.toMatch(/bp-press|press-|一覧から選ぶ/);
    if (name !== "設定がオフ") expect(s.menu().onSelectPressCards).toBeUndefined();
  });
});

it("押す形の見た目（press.css）は、設定がオフの卓や、一覧を開いた卓に効かない。どの決まりも、押す形だけの印に付いている", () => {
  const css = readFileSync(new URL("../../ui/press/press.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const selectors = [...css.matchAll(/([^{}]+)\{/g)].map((m) => m[1].trim()).filter((x) => !x.startsWith("@")).flatMap((x) => x.split(","));
  expect(selectors.length).toBeGreaterThan(20);
  expect(selectors.filter((x) => !/\.bp-(press|soft|lit)/.test(x))).toEqual([]);
});

describe("札を押して、アクションを始める", () => {
  it("手札の♡8を押すと、行き先に名前とコストが出る。場を押すと兵士召喚になる。払い方が1通りなら、聞かれない", () => {
    const b = board({ field: ["-S5"], hand: ["H8"] });
    const t = openTable(b);
    t.hand("H8");
    expect(textOf(spot(t.root, "zone:field")!)).toBe("兵士召喚防壁1・ライフ1");
    expect(textOf(spot(t.root, "zone:bulwark")!)).toBe("防壁設置ライフ1");
    t.press("zone:field");
    expect(t.chosen()).toMatchObject({ action: "兵士召喚", keys: [b.me.hand[0].id], paid: [unitOf(b.me, "S5").unitId] });
    expect(t.answers[0].autoPass).toBe(true); // 選ぶ欄の「リクエスト＆PASS」と同じ
  });

  it("払い方が2通りあれば、払える防壁を押して決める", () => {
    const b = board({ field: ["-S5", "-S6"], hand: ["H8"] });
    const t = openTable(b);
    t.hand("H8");
    t.press("zone:field");
    expect(t.answers).toEqual([]);
    expect(guideOf(t.root)).toBe("兵士召喚：ドライブする防壁を押すやめる");
    t.unit(b.me, "S6");
    expect(t.chosen()).toMatchObject({ action: "兵士召喚", paid: [unitOf(b.me, "S6").unitId] });
  });

  it("同じ兵士に、アップと装備の両方が使えるときは、小さな窓に名前とコストが並び、押したほうになる", () => {
    const b = board({ field: ["-S5", "H5"], hand: ["H8", "D2"] });
    const t = openTable(b);
    t.hand("H8");
    expect(t.unitLabel(b.me, "H5").split("／").sort()).toEqual(["アップ", "装備"]);
    t.unit(b.me, "H5");
    expect(t.answers).toEqual([]);
    expect(buttons(windowOf(t.root)).map(textOf).sort()).toEqual(["やめる", "アップ手札1", "装備防壁1・ライフ1"].sort());
    t.button("アップ");
    expect(t.chosen()).toMatchObject({ action: "アップ", target: unitOf(b.me, "H5").unitId, paid: [b.me.hand.find((c: any) => code(c) === "D2").id] });
  });

  it("「やめる」を押すと、選び直せる。2枚で使うアクションは、2枚目を押すと出る", () => {
    const b = board({ field: ["-S5"], hand: ["H8", "D3"] });
    const t = openTable(b);
    t.hand("H8");
    t.button("やめる");
    expect([guideOf(t.root), tableButtons(t.root)]).toEqual(["", ["アタック", "エンド"]]);
    t.hand("D3");
    t.press("zone:bulwark");
    expect(t.chosen().action).toBe("防壁設置");
  });

  it("表の切札を押すと、小さな窓に、その切札で使えるアクションの名前とコストが出る", () => {
    const b = board({ trumps: ["S5"], field: ["-H2"] });
    setGrave(b.me, "S9", "C7");
    refresh(b.session);
    const t = openTable(b);
    t.unit(b.me, "S5");
    const names = buttons(windowOf(t.root)).map(textOf);
    expect(names).toContain("くわしく見る");
    expect(names.some((n) => n.startsWith("蘇生"))).toBe(true);
    t.button("蘇生");
    expect(t.chosen().action).toBe("蘇生");
  });

  it("表の切札を押しても、ほかの裏の切札を表にするアクションは出ない", () => {
    const b = board({ trumps: ["S5", "-C9"], field: ["-H2"], hand: ["D3", "D4"] });
    setGrave(b.me, "S9", "C7");
    refresh(b.session);
    const t = openTable(b);
    t.unit(b.me, "S5");
    expect(buttons(windowOf(t.root)).map(textOf).filter((n) => n.includes("オープン"))).toEqual([]);
  });

  it("切札から始めるアクションは、対象の兵士が1体だけでも、その兵士を押すまで決まらない", () => {
    const b = board({ trumps: ["D8"], field: ["H5"] });
    const t = openTable(b);
    t.unit(b.me, "D8");
    t.button("修繕");
    expect(t.answers).toEqual([]);
    t.unit(b.me, "H5");
    expect(t.chosen()).toMatchObject({ action: "修繕", target: unitOf(b.me, "H5").unitId });
  });

  it("裏の切札を押して、クイックオープンを選ぶ。解決するときのために、押した切札を覚える", () => {
    const b = board({ trumps: ["-S5", "-C9"], field: ["-H2"], hand: ["D3", "D4"] });
    const t = openTable(b);
    t.unit(b.me, "C9");
    t.button("クイックオープン");
    expect(t.chosen().action).toBe("クイックオープン");
    expect(t.answers[0].laterToken).toBe(`unit:${b.me.trumps[1].unitId}`);
  });

  it("押した札をもう一度押すと、選ぶのをやめる。一緒には使えない札を押すと、そちらに選び直す", () => {
    const t = openTable(board({ field: ["-S5"], hand: ["H8", "JJoker"] }));
    const isOn = (name: string) => /bp-selected/.test(spot(t.root, t.cardOf(name))!.props.className);
    t.hand("H8");
    expect([isOn("H8"), isOn("JJoker")]).toEqual([true, false]);
    t.hand("H8");
    expect([isOn("H8"), guideOf(t.root)]).toEqual([false, ""]);
    t.hand("H8");
    t.hand("JJoker");
    expect([isOn("H8"), isOn("JJoker")]).toEqual([false, true]);
    expect(guideOf(t.root)).toContain("★J：行き先を押す");
  });

  it("払う札が2枚いるときは、あと何枚かが出る。押した札をもう一度押すと、外れる", () => {
    const b = board({ trumps: ["-S5"], hand: ["D3", "D4", "C2"] });
    const t = openTable(b);
    t.unit(b.me, "S5");
    t.button("クイックオープン");
    expect(guideOf(t.root)).toContain("捨てる手札を、あと2枚押す");
    t.hand("D3");
    expect(guideOf(t.root)).toContain("捨てる手札を押す");
    t.hand("D3");
    expect(guideOf(t.root)).toContain("あと2枚押す");
    t.hand("D4");
    t.hand("C2");
    expect(t.chosen().paid.sort()).toEqual(b.me.hand.filter((c: any) => code(c) !== "D3").map((c: any) => c.id).sort());
  });

  it("コストの一部だけが1通りのときは、選べる所だけを聞く", () => {
    const b = board({ field: ["-S5"], hand: ["JJoker", "D3", "C4"] });
    const t = openTable(b);
    t.hand("JJoker");
    t.press("zone:field");
    expect(guideOf(t.root)).toBe("魔術士召喚：捨てる手札を押すやめる"); // 防壁は1つしかないので、聞かない
    t.hand("C4");
    expect(t.chosen()).toMatchObject({ action: "魔術士召喚", paid: expect.arrayContaining([unitOf(b.me, "S5").unitId, b.me.hand.find((c: any) => code(c) === "C4").id]) });
  });

  it("もう1枚押すと使えるアクションの名前が出る", () => {
    const t = openTable(board({ field: ["-S5"], hand: ["H8", "H9"] }));
    t.hand("H8");
    expect(guideOf(t.root)).toContain("もう1枚押すと：");
    expect(guideOf(t.root)).toContain("帰還");
  });

  it("クイック防壁設置では、防壁にするつもりで押した札は、捨てる札に選べない", () => {
    const b = board({ trumps: ["DA"], hand: ["H8", "D3", "C4"] });
    const t = openTable(b);
    t.hand("D3");
    t.press("zone:bulwark");
    t.button("クイック防壁設置", windowOf(t.root)); // 防壁設置も使えるので、名前を選ぶ
    expect(guideOf(t.root)).toContain("クイック防壁設置：捨てる手札を押す");
    const isLit = (name: string) => /bp-selectable/.test(spot(t.root, t.cardOf(name))?.props.className ?? "");
    expect([isLit("H8"), isLit("C4")]).toEqual([true, true]);
    t.hand("D3");
    expect(t.answers).toEqual([]);
    t.hand("H8");
    expect([t.chosen().paid, t.answers[0].laterToken]).toEqual([[b.me.hand.find((c: any) => code(c) === "H8").id], t.cardOf("D3")]);
  });

  it("自分の兵士を対象にもできるとき、同じ兵士を2度押しただけでは、リクエストしない。名前の窓で確かめる", () => {
    const b = board({ trumps: ["D3"], field: ["D5"] });
    const t = openTable(b);
    t.unit(b.me, "D5");
    t.unit(b.me, "D5");
    expect([t.answers, buttons(windowOf(t.root)).map(textOf)]).toEqual([[], ["交渉この札をドライブ", "くわしく見る", "やめる"]]);
    t.button("交渉");
    expect(t.chosen()).toMatchObject({ action: "交渉", target: unitOf(b.me, "D5").unitId });
  });

  it("相手のライフとステージのリクエストにも、起きることの名前が出る。読み上げの名前にも入る", () => {
    const b = board({ hand: ["S9", "C4"] });
    const t = openTable(b);
    t.hand("S9");
    t.hand("C4");
    const life = `player:${b.foe.key ?? (b.myKey === "p1" ? "p2" : "p1")}`;
    expect([labelOf(t.root, life), spot(t.root, life)!.props["aria-label"]]).toEqual(["投擲", expect.stringContaining("投擲")]);
    t.press(life);
    expect(t.chosen().action).toBe("投擲");

    const c = board({ field: ["-S5"], hand: ["H8"] }, { hand: ["C5", "D9"] });
    act(c.session, { action: "action.summonSoldier", key: c.me.hand[0].id });
    pass(c.session);
    const u = openTable(c);
    u.hand("C5");
    const summon = `req:${c.session.state.stage!.requests[0].id}`;
    expect([labelOf(u.root, summon), spot(u.root, summon)!.props["aria-label"]]).toEqual(["カウンター", expect.stringContaining("カウンター")]);
    u.press(summon);
    expect(u.chosen().action).toBe("カウンター");
  });

  it("自分のパックを押すと、パック開封のほかに、「くわしく見る」も選べる", () => {
    const t = openTable(board({ hand: ["H8"] }));
    t.press("pack");
    expect(buttons(windowOf(t.root)).map(textOf)).toEqual(["パック開封", "くわしく見る", "やめる"]);
    t.button("くわしく見る");
    expect(t.root.findAllByType(PackModal)).toHaveLength(1);
  });

  it("押した兵士と切札は、「くわしく見る」で大きく見られる", () => {
    const b = board({ trumps: ["D3"], field: ["D5"] });
    const t = openTable(b);
    t.unit(b.me, "D5");
    t.button("くわしく見る");
    expect(t.root.findAllByType(UnitDetailModal).map((n) => n.props.unit.unitId)).toEqual([unitOf(b.me, "D5").unitId]);
    expect(t.root.findAllByType(TrumpDetail)).toHaveLength(0);
    const u = openTable(board({ trumps: ["D8"], field: ["H5"] }));
    u.press(`unit:${u.request.observation.players.find((p) => p.playerId === u.request.playerId)!.trumps![0].unitId}`);
    u.button("くわしく見る");
    expect(u.root.findAllByType(TrumpDetail).map((n) => n.props.trump.name)).toEqual(["修繕"]);
  });

  it("相手のパックを押しても、自分のパック開封は始まらない", () => {
    const t = openTable(board({ hand: ["H8"] }));
    const packs = t.root.findAll((n) => n.type === "button" && /のパック/.test(n.props["aria-label"] ?? ""));
    expect(packs).toHaveLength(2);
    render(() => packs[0].props.onClick(event));
    expect([textOf(t.root).includes("パック開封"), t.answers]).toEqual([false, []]);
  });

  it("行き先の兵士は、読み上げの名前にも、起きることが入る", () => {
    const b = board({ field: ["H5", "-S5"], hand: ["H8"] });
    const t = openTable(b);
    t.hand("H8");
    expect(spot(t.root, `unit:${unitOf(b.me, "H5").unitId}`)!.props["aria-label"]).toContain("装備");
  });

  it("戻せる操作がないときは、「1つ戻る」を押せない", () => {
    const b = board({ hand: ["H8"] });
    const canPress = (canUndo: boolean) => button(openTable(b, { canUndo }).root, "↶ 1つ戻る") !== undefined;
    expect([canPress(false), canPress(true)]).toEqual([false, true]);
  });

  it("巨人がいる番は、エンドの前にアタックすることが出る", () => {
    const t = openTable(pairBoard({ field: ["HK+DK"] }));
    expect(textOf(t.root)).toMatch(/の能力で、「エンド」の前に「アタック」をリクエストします/);
    expect(tableButtons(t.root)).toEqual(["アタック"]);
  });

  it("アタックできる兵士がいないのにアタックを押すと、選ぶ欄と同じ知らせが出て、「使う」を押すまで、リクエストしない", () => {
    const b = board({ field: ["-S5"], hand: ["H8"] });
    const t = openTable(b);
    t.button("アタック");
    expect(t.answers).toEqual([]);
    expect(textOf(windowOf(t.root))).toContain(describeEmptyChoice("action.attack", b.session.state, b.myKey)!);
    t.button("やめる");
    expect([windowOf(t.root), tableButtons(t.root), t.answers]).toEqual([undefined, ["アタック", "エンド"], []]);
    t.button("アタック");
    t.button("使う");
    expect(t.chosen().action).toBe("アタック");
  });

  it("何も押していない間は、使える札も兵士も光らない。押すと、続けて押せる所だけが光る", () => {
    const b = board({ trumps: ["D3", "D8"], field: ["-S5", "D5"], hand: ["H8"] }); // D8（修繕）は、押すだけで始まる切札
    const t = openTable(b);
    const lit = () => t.root.findAll((n) => isHost(n) && /bp-selectable|bp-soft/.test(n.props.className ?? "")).length;
    expect(lit()).toBe(0);
    t.hand("H8");
    expect(lit()).toBeGreaterThan(0);
    t.button("やめる");
    expect(lit()).toBe(0);
    t.unit(b.me, "D5"); // 表の切札「交渉」で使える兵士
    expect([t.unitLabel(b.me, "D5"), lit() > 0]).toEqual(["交渉", true]);
  });

  it("パック開封（即時）は、リクエストの後に、続けてパスしない", () => {
    const t = openTable(board({ hand: ["H8"] }));
    t.press("pack");
    t.button("パック開封");
    expect([t.chosen().action, t.answers[0].autoPass]).toEqual(["パック開封", false]);
  });

  it("続けて2回押しても、答えは1回だけ", () => {
    const t = openTable(board({ field: ["S5"], hand: ["H8"] }));
    t.button("エンド");
    t.button("エンド");
    expect(t.chosen().action).toBe("エンド");
  });

  it("キーボードでは、Enter か Space で札を押し、Esc でやめる。ほかのキーでは、何も起きない", () => {
    const keys: ((e: any) => void)[] = [];
    vi.stubGlobal("window", { addEventListener: (_: string, f: any) => keys.push(f), removeEventListener: (_: string, f: any) => keys.splice(keys.indexOf(f), 1) });
    const t = openTable(board({ field: ["-S5"], hand: ["H8"] }));
    t.key(t.cardOf("H8"), "a");
    expect(guideOf(t.root)).toBe("");
    t.key(t.cardOf("H8"), "Enter");
    expect(guideOf(t.root)).toContain("♥8：行き先を押す");
    render(() => [...keys].forEach((f) => f({ key: "Escape" })));
    expect(guideOf(t.root)).toBe("");
    t.key(t.cardOf("H8"), " ");
    expect(guideOf(t.root)).toContain("♥8：行き先を押す");
    t.close();
    expect(keys).toEqual([]);
    vi.unstubAllGlobals();
  });

  it("選んでいる途中で、次の判断に変わったら、初めから選ぶ", () => {
    const t = openTable(board({ field: ["-S5"], hand: ["H8"] }));
    t.hand("H8");
    t.update({ attempt: "next" });
    expect([guideOf(t.root), tableButtons(t.root)]).toEqual(["", ["アタック", "エンド"]]);
  });

  it("相手が動いている間は「相手の番」と出て、何も押せない", () => {
    const t = openTable(board({ hand: ["H8"] }), { request: undefined, isWaiting: true });
    expect(textOf(t.root)).toContain("相手の番");
    expect([spot(t.root, t.cardOf("H8")), tableButtons(t.root)]).toEqual([undefined, []]);
  });

  it("今は使えない札を押すと、「今は使えません」と出て、対戦は進まない", () => {
    const b = board({ field: ["-S5"], hand: ["H8", "SK"] });
    act(b.session, { action: "action.summonSoldier", key: b.me.hand[0].id });
    const t = openTable(b); // ステージにリクエストがあるので、残りの1枚では何もできない
    t.hand("SK");
    expect([t.answers, guideOf(t.root)]).toEqual([[], "この札は、今は使えません"]);
  });

  it("「今は使えません」と出ても、場のボタンは押せる。使える札を押すと、行き先の案内に替わる", () => {
    const b = board({ field: ["S5"], hand: ["H3", "C4"] });
    act(b.session, { action: "action.attack" }); // アタックにはキーカードがないので、♣のカウンターは使えない
    const t = openTable(b);
    t.hand("C4");
    expect([guideOf(t.root), tableButtons(t.root)]).toEqual(["この札は、今は使えません", ["パス"]]);
    t.hand("H3");
    expect(guideOf(t.root)).toContain("♥3：行き先を押す");
    expect(guideOf(t.root)).not.toContain("使えません");
  });
});

/** 2人がパスして、途中の選択を聞かれるまで進める */
const passToChoice = ({ session }: Board) => {
  for (let i = 0; i < 6 && waiting(session).source.type === "ACTION_REQUEST"; i++) pass(session);
  expect(waiting(session).source.type).toBe("EFFECT_RESOLUTION");
};

describe("アクションの途中で、札を押して選ぶ", () => {
  /** 相手の手の演出が続いているところ */
  const playingScene = { playing: { scene: { id: "x", kind: "resolve", cards: [], title: "", lines: [], cancelled: [] }, duration: 900 }, onSkip: () => {}, onSkipAll: () => {} } as any;
  /** 相手がアタックして、自分（foe）がブロックを選ぶところ */
  const blocking = (attackers: string[], mine: string[]) => {
    const b = board({ field: attackers }, { field: mine });
    act(b.session, { action: "action.attack" });
    passToChoice(b);
    const all = waiting(b.session);
    submit(b.session, all.patterns.findIndex((p) => all.catalog.effectSelections[p.effectSelectionRef!].selectedValues?.length === attackers.length));
    passToChoice(b);
    return b;
  };

  it("兵士を押して「これでアタック」を押すと、押した兵士だけがアタックする。何も押さなければ「アタックしない」", () => {
    const b = board({ field: ["S5", "C6"] });
    act(b.session, { action: "action.attack" });
    passToChoice(b);
    const t = openTable(b);
    expect(tableButtons(t.root)).toEqual(["アタックしない"]);
    t.unit(b.me, "C6");
    expect(tableButtons(t.root)).toEqual(["これでアタック"]);
    t.unit(b.me, "C6"); // 押し直すと外れる
    expect(tableButtons(t.root)).toEqual(["アタックしない"]);
    t.unit(b.me, "C6");
    t.button("これでアタック");
    expect(t.chosen().values).toEqual([unitOf(b.me, "C6").unitId]);
  });

  /** 場の札の見た目：読み上げの名前に「アタック」があるか、横向きか、前に出ているか、置き場所の幅 */
  const lookOf = (root: Node, { unitId }: any) => {
    const [unit] = root.findAll((n) => isHost(n) && n.props["data-testid"] === `unit-card-${unitId}`);
    const [cards] = unit.findAll((n) => isHost(n) && n.props["data-testid"] === "unit-card-visual-slot");
    const angle = parseFloat(/rotate\((.*?)deg/.exec(cards.props.style.transform)![1]);
    return { says: unit.props["aria-label"].endsWith("アタック"), isSideways: angle > 80, isForward: /bp-role-attacker/.test(unit.props.className), width: unit.props.style.width, text: textOf(unit) };
  };

  it("アタックする兵士を押すと、その兵士だけが、決めた後と同じ形（横向き、前に出る、「アタック」の札）になり、案内にも名前が出る。もう一度押すと戻る", () => {
    const b = board({ field: ["S5", "C6"] });
    act(b.session, { action: "action.attack" });
    passToChoice(b);
    const t = openTable(b);
    const look = (name: string) => lookOf(t.root, unitOf(b.me, name));
    const before = [look("S5"), look("C6")];
    expect(before.map((l) => [l.says, l.isSideways, l.isForward])).toEqual([[false, false, false], [false, false, false]]);
    t.unit(b.me, "C6");
    expect(look("S5")).toEqual(before[0]);
    expect(look("C6")).toMatchObject({ says: true, isSideways: true, isForward: true, text: expect.stringContaining("アタック") });
    expect(guideOf(t.root)).toMatch(/アタックする兵士を押す.*♣6.*でアタック/);
    expect(guideOf(t.root)).not.toContain("♠5");
    const chosen = look("C6");
    t.unit(b.me, "C6");
    expect([look("S5"), look("C6")]).toEqual(before);
    t.unit(b.me, "C6");
    t.button("これでアタック");
    submit(b.session, t.answers[0].ref);
    expect(lookOf(openTable(b).root, unitOf(b.me, "C6"))).toEqual(chosen);
  });

  it("兵士が多いときも、全部をアタックに選んだ列は、決めた後と同じ大きさに縮み、枠からはみ出さない", () => {
    const names = ["S5", "C6", "S7", "C8", "S9", "C10", "S2"];
    const b = board({ field: names });
    act(b.session, { action: "action.attack" });
    passToChoice(b);
    const t = openTable(b);
    const cardWidth = (root: Node) => root.findAll((n) => isHost(n) && n.props["data-testid"] === "player-board-soldier-row")[1].props.style["--card"];
    const before = cardWidth(t.root);
    names.forEach((name) => t.unit(b.me, name));
    const chosen = cardWidth(t.root);
    expect(chosen).not.toBe(before);
    t.button("これでアタック");
    submit(b.session, t.answers[0].ref);
    expect(cardWidth(openTable(b).root)).toBe(chosen);
  });

  it("だれもアタックさせずに決めると、このターンのアタックを使ってしまうことが出る", () => {
    const b = board({ field: ["S5"] });
    act(b.session, { action: "action.attack" });
    passToChoice(b);
    const t = openTable(b);
    expect(guideOf(t.root)).toContain("このターンはもう使えません");
    expect(guideOf(t.root)).not.toContain("でアタック");
    t.unit(b.me, "S5");
    expect(guideOf(t.root)).not.toContain("このターンはもう使えません");
  });

  it("巨人がいるアタックでは、巨人は初めから選ばれていて、外せない。そのまま決められる", () => {
    const b = pairBoard({ field: ["S5", "HK+DK"] });
    act(b.session, { action: "action.attack" });
    passToChoice(b);
    const t = openTable(b);
    const giant = unitOf(b.me, "HK").unitId;
    expect(tableButtons(t.root)).toEqual(["これでアタック"]);
    expect(guideOf(t.root)).toMatch(/は、能力で必ず選びます。外せません/);
    expect(lookOf(t.root, unitOf(b.me, "HK"))).toMatchObject({ says: true, isSideways: true });
    t.press(`unit:${giant}`);
    expect(tableButtons(t.root)).toEqual(["これでアタック"]);
    t.unit(b.me, "S5");
    t.button("これでアタック");
    expect([...t.chosen().values].sort()).toEqual([giant, unitOf(b.me, "S5").unitId].sort());
  });

  it("瞬殺では、対象と、選んだサイズの合計と、決められない理由と、公式の文が出る", () => {
    const b = board({ trumps: ["S7"], field: ["S5", "H4"] }, { field: ["C9"] });
    act(b.session, { action: "action.instantKill", target: unitOf(b.foe, "C9").unitId });
    if (waiting(b.session).source.type === "ACTION_REQUEST") passToChoice(b);
    const t = openTable(b);
    expect(guideOf(t.root)).toContain("対象：相手の ♣9（一般兵）");
    expect(guideOf(t.root)).toContain("選んだ0体のサイズの合計：0／対象のサイズ：9");
    expect(guideOf(t.root)).toContain("1体以上を選んでください。");
    expect(guideOf(t.root)).toContain("自分の場にいる兵士を1体以上任意の数だけ墓地に移す");
    expect(tableButtons(t.root)).toEqual([]);
    t.unit(b.me, "S5");
    expect(["S5", "H4"].map((name) => /✓/.test(textOf(t.spotOf(b.me, name))))).toEqual([true, false]); // 押した札だけに ✓ が付く
    expect(lookOf(t.root, unitOf(b.me, "S5")).isSideways).toBe(false); // アタックではないので、横向きにしない
    t.unit(b.me, "H4");
    expect(guideOf(t.root)).toContain("選んだ2体のサイズの合計：9／対象のサイズ：9");
    expect(guideOf(t.root)).not.toContain("1体以上を選んでください。");
    t.button("これに決める");
    expect([...t.chosen().values].sort()).toEqual([unitOf(b.me, "S5").unitId, unitOf(b.me, "H4").unitId].sort());
  });

  it("場の並びを選ぶ効果（幻影）では、ここまでに選んだ並びが出る", () => {
    const b = pairBoard({ trumps: ["H7"], field: ["C2", "C3", "-C4"] });
    act(b.session, { action: "action.end" });
    passToChoice(b);
    submit(b.session, waiting(b.session).patterns.length - 1); // 2体とも防壁にする
    expect(waiting(b.session).source).toMatchObject({ effectStepId: "selectUnitOrder" });
    const t = openTable(b);
    expect(guideOf(t.root)).toMatch(/今の並び.*新しい並び/);
    expect(tableButtons(t.root)).toEqual(["並べ替えない"]);
    const orderIn = (u: ReturnType<typeof openTable>) => u.request.catalog.orderSelections![u.request.patterns[u.answers[0].ref].orderSelectionRef!].orderedIds;
    t.unit(b.me, "C3");
    t.button("これに決める");
    expect(orderIn(t)).toEqual([unitOf(b.me, "C3").unitId]);
    submit(b.session, t.answers[0].ref);
    const second = openTable(b); // 2番目からは、1つ押すと決まる
    second.unit(b.me, "C4");
    expect(orderIn(second)).toEqual([unitOf(b.me, "C3").unitId, unitOf(b.me, "C4").unitId]);
  });

  it("相手のアクションの途中で選ぶときは、「相手の」と出る", () => {
    const b = board({ trumps: ["C8", "-S4"] }, { hand: ["H2", "H3"] });
    act(b.session, { action: "action.reset" });
    while (waiting(b.session).source.type === "ZONE_TOP_SELECTION") submit(b.session, 0);
    const t = openTable(b);
    const isMine = t.request.playerId === b.myKey;
    expect([isMine, guideOf(t.root).startsWith("相手のリセット：")]).toEqual([false, true]);
  });

  it("相手の伏せた防壁も、盤面で押して選べる（破砕士召喚）", () => {
    const b = pairBoard({ trumps: ["HJ"], hand: ["D5", "D2"], field: ["-S5"] }, { field: ["-C9", "D9"] });
    const { patterns, catalog } = waiting(b.session);
    submit(b.session, patterns.findIndex((p) => catalog.actions[p.actionSelectionRef ?? -1]?.actionName === "破砕士召喚"));
    passToChoice(b);
    const t = openTable(b);
    const [bulwark] = t.request.observation.players.find((p) => p.playerId !== t.request.playerId)!.field.filter((u) => u.face === "down");
    expect(windowOf(t.root)).toBeUndefined();
    t.press(`unit:${bulwark.unitId}`);
    expect(t.chosen().values).toEqual([bulwark.unitId]);
  });

  it("アタッカーが1体なら、自分の札を押すだけでブロックになる", () => {
    const b = blocking(["S5"], ["H9", "-D3"]);
    const t = openTable(b);
    expect(tableButtons(t.root)).toEqual(["ブロックしない"]);
    t.unit(b.foe, "H9");
    expect(tableButtons(t.root)).toEqual(["これでブロック"]);
    t.unit(b.foe, "H9"); // 押し直すと外れる
    expect(tableButtons(t.root)).toEqual(["ブロックしない"]);
    t.unit(b.foe, "H9");
    t.button("これでブロック");
    expect(t.chosen().blocks).toEqual([[unitOf(b.me, "S5").unitId, [unitOf(b.foe, "H9").unitId]]]);
  });

  const isLit = (t: ReturnType<typeof openTable>, player: any, name: string) => /bp-selectable/.test(t.spotOf(player, name).props.className);

  it("一緒にはブロックできない札は、光らず、押しても付かない。付けた札をもう一度押すと、また選べる", () => {
    const b = blocking(["S5"], ["H9", "-D3", "-C4"]);
    const t = openTable(b);
    const lit = () => ["H9", "D3", "C4"].map((name) => isLit(t, b.foe, name));
    expect(lit()).toEqual([true, true, true]);
    t.unit(b.foe, "D3"); // 防壁は、1つだけで止める
    expect(lit()).toEqual([false, true, false]);
    expect(textOf(t.root)).not.toContain("✓"); // ブロックの組は、矢印で見せる
    expect(guideOf(t.root)).toMatch(/^「これでブロック」を押す.*押した札をもう一度押すと、外れます$/);
    t.unit(b.foe, "C4");
    t.unit(b.foe, "H9");
    expect(lit()).toEqual([false, true, false]);
    t.unit(b.foe, "D3");
    expect(lit()).toEqual([true, true, true]);
    t.unit(b.foe, "H9");
    t.button("これでブロック");
    expect(t.chosen().blocks).toEqual([[unitOf(b.me, "S5").unitId, [unitOf(b.foe, "H9").unitId]]]);
  });

  it("アタッカーが2体のとき、どの札がどのアタッカーを止めるかが、矢印と案内に出る。決める前に、組み直せる", () => {
    const b = blocking(["S5", "C6"], ["H9", "D8"]);
    const t = openTable(b);
    const arrows = () => t.root.findByType(TableArrows).props.links.filter((l: any) => l.kind === "block").map((l: any) => [l.from, l.to]);
    const id = (player: any, name: string) => `unit:${unitOf(player, name).unitId}`;
    expect(arrows()).toEqual([]);
    t.unit(b.foe, "D8");
    t.unit(b.foe, "H9"); // 相手を押す前なら、別の札に選び直せる
    expect(["H9", "D8"].map((name) => /bp-selected/.test(t.spotOf(b.foe, name).props.className))).toEqual([true, false]);
    expect([isLit(t, b.foe, "D8"), isLit(t, b.me, "C6"), isLit(t, b.me, "S5")]).toEqual([false, true, true]); // 光るのは、次に押す相手だけ
    t.unit(b.me, "C6");
    t.unit(b.foe, "D8");
    t.unit(b.me, "S5");
    expect(arrows().sort()).toEqual([[id(b.foe, "H9"), id(b.me, "C6")], [id(b.foe, "D8"), id(b.me, "S5")]].sort());
    expect(guideOf(t.root)).toContain("相手の 一般兵 ♣6 ← 一般兵 ♥9");
    expect(guideOf(t.root)).toContain("相手の 一般兵 ♠5 ← 一般兵 ♦8");
    // 一覧を開いている間は、組みかけの矢印を出さない（選ぶ欄は、初めから選ぶので）。閉じると、続きから選べる
    t.update({ request: undefined, list: { isOpen: true, onToggle: () => {} } });
    expect(arrows()).toEqual([]);
    t.update({});
    expect(arrows()).toHaveLength(2);
    t.unit(b.foe, "D8"); // 外して、もう1体のほうへ
    expect(arrows()).toEqual([[id(b.foe, "H9"), id(b.me, "C6")]]);
    expect(guideOf(t.root)).not.toContain("♠5 ←");
    t.unit(b.foe, "D8");
    t.unit(b.me, "C6");
    expect(guideOf(t.root)).toContain("相手の 一般兵 ♣6 ← 一般兵 ♥9 + 一般兵 ♦8");
    expect(arrows().sort()).toEqual([[id(b.foe, "H9"), id(b.me, "C6")], [id(b.foe, "D8"), id(b.me, "C6")]].sort());
    t.button("これでブロック");
    expect(t.chosen().blocks).toEqual([[unitOf(b.me, "C6").unitId, [unitOf(b.foe, "H9").unitId, unitOf(b.foe, "D8").unitId]]]);
  });

  it("組み合わせが多くて、全部は並んでいないブロックも、決められる", () => {
    const b = blocking(["S5", "C6", "S7"], ["H9", "D8", "C4", "H3", "-D3", "-C2"]);
    const t = openTable(b);
    expect(t.request.catalog.effectSelections).toEqual([]);
    t.unit(b.foe, "H9");
    t.unit(b.me, "C6");
    expect(tableButtons(t.root)).toEqual(["これでブロック"]);
  });

  it("アタッカーが2体なら、自分の札を押してから、相手のアタッカーを押す", () => {
    const b = blocking(["S5", "C6"], ["H9"]);
    const t = openTable(b);
    t.unit(b.foe, "H9");
    expect(guideOf(t.root)).toBe("ブロックする相手（アタッカー）を押す");
    t.unit(b.me, "C6");
    t.button("これでブロック");
    expect(t.chosen().blocks).toEqual([[unitOf(b.me, "C6").unitId, [unitOf(b.foe, "H9").unitId]]]);
  });

  /** 蘇生で、墓地から出す札を選ぶところ */
  const resurrecting = () => {
    const b = board({ trumps: ["S5"], field: ["-H2"] });
    setGrave(b.me, "D9", "S9", "SQ"); // 蘇生で選べるのは♠だけ
    refresh(b.session);
    act(b.session, { action: "action.resurrection" });
    passToChoice(b);
    return b;
  };

  it("墓地の札は、小さな窓に絵で並ぶ。押すと、それに決まる", () => {
    const b = resurrecting();
    const t = openTable(b);
    const cards = t.request.catalog.effectSelections.map((e) => e.summary!);
    expect(buttons(windowOf(t.root)).map((n) => n.props["aria-label"])).toEqual(cards);
    // 何を選ぶのかの説明は、選ぶ欄と同じ
    for (const text of ["「蘇生」の効果", describeWhatToChoose(t.request)!]) expect(textOf(windowOf(t.root))).toContain(text);
    t.button(cards[1]);
    expect(t.answers).toEqual([{ ref: 1, autoPass: false }]);
  });

  it("墓地の一番上を選ぶ窓にも、札の絵が並ぶ。押すと、その札に決まる", () => {
    const b = board({ field: ["S5"] });
    act(b.session, { action: "action.attack" });
    passToChoice(b);
    submit(b.session, waiting(b.session).catalog.effectSelections.findIndex((e) => e.selectedValues?.length === 1));
    for (let i = 0; i < 6 && waiting(b.session).source.type === "ACTION_REQUEST"; i++) pass(b.session);
    const t = openTable(b);
    expect(t.request.source.type).toBe("ZONE_TOP_SELECTION");
    const cards = windowOf(t.root).findAllByType(PlayingCard).map((n) => cardName(n.props.card));
    expect(textOf(windowOf(t.root))).toContain("墓地の一番上にする札を選ぶ");
    expect(cards).toHaveLength(5); // 5点のダメージで、墓地に行った札
    t.item(2);
    expect(t.request.catalog.effectSelections[t.answers[0].ref].summary).toBe(`墓地TOPを選択: [${cards[2]}]`);
  });

  it("墓地の一番上を選び直す窓では、今の一番上の札に「今のまま」と出る", () => {
    const b = resurrecting();
    submit(b.session, 0);
    const t = openTable(b);
    expect(t.request.source.type).toBe("ZONE_TOP_SELECTION");
    const [first, ...others] = buttons(windowOf(t.root)).map(textOf);
    expect([first.endsWith("今のまま"), others.some((o) => o.includes("今のまま"))]).toEqual([true, false]);
  });

  it("墓地の札の窓は、相手の手の演出が終わってから出る", () => {
    const b = resurrecting();
    const t = openTable(b);
    const { board: usual } = t.root.findByType(PressTable).props;
    t.update({ board: { ...usual, anime: playingScene } });
    expect(windowOf(t.root)).toBeUndefined();
    t.update({ board: usual });
    expect(windowOf(t.root)).toBeDefined();
  });

  it("防壁設置で先に押した札は、解決するときに、もう一度聞かれない。その札が手札になければ、聞かれる", () => {
    const b = board({ hand: ["H8", "D3"] });
    act(b.session, { action: "action.setBulwark" });
    passToChoice(b);
    const [, second] = b.me.hand;
    const known = openTable(b, { laterToken: `card:${second.id}` });
    expect(known.chosen().values).toEqual([second.id]);
    // メニューなどを開いている間と、演出の間は、進まずに待つ
    const paused = openTable(b, { laterToken: `card:${second.id}`, isPaused: true });
    expect(paused.answers).toEqual([]);
    paused.update({ isPaused: false });
    expect(paused.chosen().values).toEqual([second.id]);
    const { board: usual } = paused.root.findByType(PressTable).props;
    const animated = openTable(b, { laterToken: `card:${second.id}`, board: { ...usual, anime: playingScene } });
    expect(animated.answers).toEqual([]);
    animated.update({ board: usual });
    expect(animated.chosen().values).toEqual([second.id]);
    const gone = openTable(b, { laterToken: "card:gone" });
    expect(gone.answers).toEqual([]);
    expect(guideOf(gone.root)).toContain(`防壁設置：${describeWhatToChoose(gone.request)}`);
    gone.hand("H8");
    expect(gone.chosen().values).toEqual([b.me.hand[0].id]);
  });
});

it("リクエストするときに押した札は、そのリクエストの選択にだけ使う。別のリクエストの選択には使わない", () => {
  const { session, me } = board({ field: ["-S5"], hand: ["H8", "D3", "C4"] });
  const events = () => session.logRecorder.getMatchLog().events;
  const first = { token: "card:first", eventsFrom: events().length } as const;
  act(session, { action: "action.summonSoldier" });
  passAll(session);
  const second = { token: "card:second", eventsFrom: events().length } as const;
  expect(me.hand).toHaveLength(2);
  act(session, { action: "action.setBulwark" });
  passToChoice({ session } as Board);
  expect([[first], [first, second]].map((pressed) => pressedCardFor(waiting(session), pressed, events()))).toEqual([undefined, "card:second"]);
});

describe("AI との対戦で、押して進める", () => {
  useStoppedClock();
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const mine: ScenarioPlayerV1 = { hand: ["H8", "D3"].map(card), field: [{ componentId: "character.bulwark", cards: [card("S5")], state: "charge", face: "down" }] };
  const open = async (p1: ScenarioPlayerV1, p2: ScenarioPlayerV1, pressCards: boolean) => {
    const s = await openScene(p1, p2, "manual", true, 2);
    await s.call(() => (s.root.findByType(MobileHeaderMenu).props as any).onSelectPressCards(pressCards));
    const press = async (node: Node | undefined, what: string) => {
      if (!node) throw new Error(`押せない: ${what}`);
      await s.call(() => node.props.onClick(event));
    };
    const wait = async () => {
      for (let i = 0; i < 30; i++) await passTime(300);
    };
    return {
      ...s, wait,
      tap: (token: string) => press(spot(s.root, token), token),
      tapButton: (name: string) => press(button(s.root, name), name),
      hand: (name: string) => `card:${s.players().p1.hand.find((c: any) => code(c) === name).id}`,
      logs: () => s.root.findByType(GameLog).props.logs.map((l: any) => l.message) as string[],
    };
  };

  it("♡8と場を押すと、パスまで進み、♡8が兵士になる。選ぶ欄の「リクエスト＆PASS」で進めたときと、盤面もログも同じになる", async () => {
    const pressed = await open(mine, {}, true);
    await pressed.tap(pressed.hand("H8"));
    await pressed.tap("zone:field");
    await pressed.wait();
    expect(fieldOf(pressed.players().p1)).toContain("H8");
    expect(pressed.logs().some((m) => m.startsWith("[AUTO_PASS]"))).toBe(true);
    const listed = await open(mine, {}, false);
    await listed.play("action.summonSoldier", { autoPass: true });
    await listed.wait();
    expect(pressed.players()).toEqual(listed.players());
    expect(pressed.logs().slice(1)).toEqual(listed.logs().slice(1)); // 初めの1行は、対戦の番号
  });

  it("♢3と防壁の列を押すと、もう一度聞かれずに、♢3が防壁になる", async () => {
    const s = await open(mine, {}, true);
    await s.tap(s.hand("D3"));
    await s.tap("zone:bulwark");
    await s.wait();
    expect(fieldOf(s.players().p1).sort()).toEqual(["D3", "S5"]);
  });

  const three: ScenarioPlayerV1 = { ...mine, hand: ["H8", "D3", "C4"].map(card) };

  it("前の対戦で押した札は、次の対戦に残らない。押した札が防壁になり、一覧から選んだときは、札を聞かれる", async () => {
    const s = await open(three, {}, true);
    await s.tap(s.hand("D3"));
    await s.tap("zone:bulwark");
    await s.wait();
    await s.startAgain();
    await s.wait();
    await s.tap(s.hand("C4"));
    await s.tap("zone:bulwark");
    await s.wait();
    expect(fieldOf(s.players().p1).sort()).toEqual(["C4", "S5"]);
    await s.startAgain();
    await s.wait();
    await s.tapButton("一覧から選ぶ");
    await s.play("action.setBulwark", { autoPass: true });
    await s.wait();
    expect(fieldOf(s.players().p1)).toEqual(["S5"]);
    expect(guideOf(s.root)).toContain("防壁設置：");
  });

  it("送るときにエラーが起きたら、前に押した札は忘れる。同じ番のまま、もう一度押して選べる", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const s = await open(three, {}, true);
    vi.spyOn(PatternExecutor, "validateResponse").mockImplementationOnce(() => { throw new Error("x"); });
    await s.tap(s.hand("D3"));
    await s.tap("zone:bulwark");
    await s.wait();
    expect([fieldOf(s.players().p1), s.logs().filter((m) => m.includes("DECISION_ERROR")).length]).toEqual([["S5"], 1]);
    await s.tap(s.hand("C4"));
    await s.tap("zone:bulwark");
    await s.wait();
    expect(fieldOf(s.players().p1).sort()).toEqual(["C4", "S5"]);
  });

  it("押してあった札で決めるときにエラーが起きたら、送り直しを続けずに、札を聞く", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const s = await open(three, {}, true);
    const real = PatternExecutor.validateResponse;
    let count = 0;
    vi.spyOn(PatternExecutor, "validateResponse").mockImplementation((...args: any[]) => {
      if (args.some((a) => a?.source?.type === "EFFECT_RESOLUTION") && ++count <= 20) throw new Error("x");
      return (real as any).apply(PatternExecutor, args);
    });
    await s.tap(s.hand("D3"));
    await s.tap("zone:bulwark");
    await s.wait();
    expect([count, s.logs().filter((m) => m.includes("DECISION_ERROR")).length]).toEqual([1, 1]);
    expect(guideOf(s.root)).toContain("防壁設置：");
  });

  it("自分がダメージを受けるアクション（相殺）は、点数の知らせが出る。「使う」を押すまで、リクエストしない", async () => {
    const s = await open({ hand: ["H3", "C2", "C6"].map(card), field: [soldier("S5")], trumps: [{ card: card("D4"), face: "up" }] }, {}, true);
    await s.tapButton("一覧から選ぶ");
    await s.play("action.up"); // 「リクエストのみ」。自分の番のまま、アップがステージに残る
    await s.tap(`unit:${s.players().p1.trumps[0].unitId}`);
    await s.tapButton("相殺");
    expect(textOf(windowOf(s.root))).toContain("自分が 3 ダメージを受けます");
    expect(s.logs().some((m) => m.includes("相殺"))).toBe(false);
  });

  it("「一覧から選ぶ」を開いている間は、盤面が、設定がオフのときと同じになる。番号が出て、兵士を押すと選べる", async () => {
    const two: ScenarioPlayerV1 = { field: [soldier("S5"), soldier("C6")] };
    const field = (s: Awaited<ReturnType<typeof open>>) => s.players().p1.field.map((u: any) => {
      const shown = spot(s.root, `unit:${u.unitId}`)!;
      return [shown.props.className, textOf(shown)];
    });
    const choosing = async (pressCards: boolean) => {
      const s = await open(two, {}, pressCards);
      if (pressCards) await s.tapButton("アタック");
      else await s.play("action.attack", { autoPass: true });
      await s.wait();
      if (pressCards) await s.tapButton("一覧から選ぶ");
      return s;
    };
    const off = await choosing(false);
    const on = await choosing(true);
    const classes = field(off).map(([className]: string[]) => className).join();
    expect([classes.includes("bp-selectable"), /bp-(press|soft|lit)/.test(classes)]).toEqual([true, false]); // 押す形だけの印は、オフの卓に付かない
    expect(field(on)).toEqual(field(off));
    for (const s of [off, on]) await s.tap(`unit:${s.players().p1.field[0].unitId}`);
    expect(field(on)).toEqual(field(off));
    expect([textOf(spot(on.root, `unit:${on.players().p1.field[0].unitId}`)!), on.root.findAllByType(UnitDetailModal).filter((n) => n.props.isOpen)]).toEqual([expect.stringContaining("✓"), []]);
  });

  it("アタックできる兵士がいないときに「アタック」を押すと、窓で確かめてから、リクエストする", async () => {
    const s = await open(mine, {}, true);
    await s.tapButton("アタック");
    expect(textOf(windowOf(s.root))).toContain("使う");
    expect(tableButtons(s.root)).not.toContain("パス");
    await s.tapButton("使う");
    await s.wait();
    expect(s.logs().some((m) => m.includes("アタック"))).toBe(true);
  });

  it("相手の伏せた札だけが違う2つの対戦は、どの札を押しても、画面に出るものが同じ", async () => {
    const foe = (bulwark: string, hand: string[]): ScenarioPlayerV1 => ({ hand: hand.map(card), field: [soldier("C5"), { componentId: "character.bulwark", cards: [card(bulwark)], state: "charge", face: "down" }] });
    const p1: ScenarioPlayerV1 = { ...mine, hand: ["H8", "D3", "SA", "C2"].map(card), trumps: [{ card: card("S6"), face: "down" }] };
    const a = await open(p1, { ...foe("D7", ["C9", "SK"]), trumps: [{ card: card("C6"), face: "down" }] }, true);
    const b = await open(p1, { ...foe("HJ", ["D2", "H4"]), trumps: [{ card: card("D6"), face: "down" }] }, true);
    // 対戦の番号、ログの時刻と行の番号は、2つの対戦で違う
    const shown = (s: typeof a) => s.screen().replace(/key=\d{13}-\w+|match-scenario-[\w-]+|\d+:\d\d:\d\d( [AP]M)?/g, "");
    const both = async (run: (s: typeof a) => Promise<void>) => {
      await run(a);
      await run(b);
      expect(shown(b)).toBe(shown(a));
    };
    await both(async () => {});
    for (const name of ["H8", "D3", "SA", "C2"]) {
      await both((s) => s.tap(s.hand(name)));
      await both((s) => s.tapButton("やめる"));
    }
  });
});
