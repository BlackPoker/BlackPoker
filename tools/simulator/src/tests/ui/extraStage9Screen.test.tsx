/** 分かりにくい表示の直し（#752 の4）の、画面の分。記録の分は extraStage9Log.test.ts */
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TestRenderer from "react-test-renderer";
import { parse } from "yaml";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { getAvailableEnvironments } from "../../engine/playtest/PlaytestEnvironmentController";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { RegulationRulePackageSelector } from "../../engine/regulation/RegulationRulePackageSelector";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";
import { GameSession } from "../../engine/session/GameSession";
import { stageRequestsFor, waitingRequestFor } from "../../engine/session/playtest/waitingRequest";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { BattleRelationPresenter } from "../../ui/game/BattleRelationPresenter";
import { GameLog } from "../../ui/game/GameLog";
import { judgeKeptAutoPass } from "../../ui/playtest/keepAutoPass";
import { MobileHeaderMenu } from "../../ui/game/MobileHeaderMenu";
import { PlayerBoard } from "../../ui/game/PlayerBoard";
import { PlayerObservationPresenter } from "../../ui/game/PlayerObservationPresenter";
import { StagePanel } from "../../ui/game/StagePanel";
import { hasTrumps } from "../../ui/game/TrumpPresenter";
import { TrumpZone } from "../../ui/game/TrumpZone";
import { UnitCard } from "../../ui/game/UnitCard";
import { UnitDetailModal } from "../../ui/game/UnitDetailModal";
import { useStoppedClock } from "../fixtures/extraOpening/playtestScreen";
import { act, Board, code, findPattern, refresh, submit, waiting } from "../rules-vnext/extraGame";
import { pairBoard, passToChoice, strategistRules } from "../rules-vnext/extraPairs";
import { card, openScene, soldier } from "./extraStage9Play";

const official = parse(readFileSync(new URL("../../../../actionlist/original/act-frame.yaml", import.meta.url), "utf8"));
const officialActs: any[] = official.actList.flatMap((g: any) => g.acts ?? []);
const textOf = (node: any): string => (typeof node === "string" ? node : (node.children ?? []).map(textOf).join(""));
const htmlText = (element: React.ReactElement) => renderToStaticMarkup(element).replace(/<[^>]*>/g, "");
const observe = (session: GameSession, viewer: string) => ObservationFactory.createObservation(session.state, viewer, { components: session.rulePackage.components });
const playerOf = (session: GameSession, viewer: string, owner: string) => observe(session, viewer).players.find((p) => p.playerId === owner)!;

afterEach(() => void vi.unstubAllGlobals()); // openScene が替えた window を、ほかの試験に残さない

/** 墓地の一番上を選ぶ間を進める */
const settleTop = (session: GameSession) => { while (waiting(session).source.type === "ZONE_TOP_SELECTION") submit(session, 0); };

describe("誘発する切札の詳細に、いつ誘発するかが、公式の文のまま出る", () => {
  /** 切札の札（"C7"）と、その切札で誘発するアクション */
  const triggers = strategistRules.components.filter((c) => c.type === "trump" && c.unitCondition?.face === "up").flatMap((c) => {
    const { suit, rank } = c.unitCondition!.cards;
    return (c.actions ?? []).flatMap((id) => {
      const action = strategistRules.actions.find((a) => a.id === id);
      return action?.request?.trigger === "triggered" ? [{ card: `${suit[0].toUpperCase()}${rank}`, name: action.name }] : [];
    });
  });
  const detailOf = (session: GameSession, viewer: string, owner: string) => {
    const screen = TestRenderer.create(<TrumpZone playerKey={owner} playerName="" trumps={playerOf(session, viewer, owner).trumps} fogs={[]} />);
    TestRenderer.act(() => screen.root.findByProps({ "data-testid": "trump-card-0" }).props.onClick());
    return textOf(screen.root.findByProps({ "data-testid": "trump-detail" }));
  };

  it("誘発する切札は11枚（♢J 策士も数える）", () => {
    expect(triggers.map((t) => t.card).sort()).toEqual(["C5", "C7", "C9", "CJ", "D9", "DJ", "H7", "HJ", "SA", "SJ", "SK"].sort());
  });

  it.each(triggers.map((t) => [t.name, t.card] as const))("%s（%s）：誘発条件の後に、効果の文が続く。相手の伏せた切札では、どちらも出ない", (name, card) => {
    const { actTriggerCond, actEffect } = officialActs.find((a) => a.actName === name);
    const open = pairBoard({ trumps: [card] });
    for (const viewer of [open.myKey, open.foeKey]) expect(detailOf(open.session, viewer, open.myKey)).toContain(`${name}誘発条件：${actTriggerCond}${actEffect}`);
    const hidden = pairBoard({ trumps: [`-${card}`] });
    expect(detailOf(hidden.session, hidden.myKey, hidden.myKey)).toContain(`誘発条件：${actTriggerCond}`);
    expect(detailOf(hidden.session, hidden.foeKey, hidden.myKey)).not.toMatch(/誘発条件|誘発する/);
  });

  it("魔王の詳細の「魔王の囁き」にも出る。もとの切札は場に出ていて、切札の詳細では読めない", () => {
    const { session, myKey } = pairBoard({ field: ["SK+CK"] });
    const [unit] = playerOf(session, myKey, myKey).field;
    const screen = TestRenderer.create(<UnitCard unit={unit} />);
    TestRenderer.act(() => screen.root.findByProps({ "data-testid": `unit-card-${unit.unitId}` }).props.onClick());
    const whisper = officialActs.find((a) => a.actName === "魔王の囁き");
    expect(textOf(screen.root.findByProps({ "data-testid": "unit-detail-rules" }))).toContain(`魔王の囁き（誘発）誘発条件：${whisper.actTriggerCond}${whisper.actEffect}`);
  });

  it("誘発しないアクションには、誘発条件を書かない", () => {
    const { session, myKey } = pairBoard({ trumps: ["S5"] });
    expect(detailOf(session, myKey, myKey)).not.toContain("誘発条件");
    expect(code(session.state.players[myKey].trumps[0].cards[0])).toBe("S5");
  });
});

describe("コストの印は、払う数だけ並ぶ", () => {
  /** 選ぶ画面の「Cost:」と、払った後のステージの所（払った人、相手）の「Cost: 」 */
  const costs = (b: Board, action: string) => {
    const request = waiting(b.session);
    const index = findPattern(request, { action });
    const { actionSelectionRef, costPaymentRef } = request.patterns[index];
    const chosen = htmlText(<DecisionPanel request={request} onSubmit={() => {}} initialActionRef={actionSelectionRef} initialCostRef={costPaymentRef} />);
    submit(b.session, index);
    return [chosen, ...[b.myKey, b.foeKey].map((viewer) => htmlText(<StagePanel requests={stageRequestsFor(b.session.state, viewer)} waitingRequest={waitingRequestFor(b.session, viewer)} viewerPlayerId={viewer} />))].map((t) => /Cost: ?((?:\$[A-Z]+ \([^)]*\)(?:, )?)+)/.exec(t)?.[1]);
  };

  it("SS（魔王召喚）", () => {
    const b = pairBoard({ trumps: ["SK"], field: ["C2", "C3"] });
    expect(costs(b, "action.summonDarkLord")).toEqual(Array(3).fill("$SS (一般兵 ♣2, 一般兵 ♣3 墓地)"));
    expect(b.session.state.stage.requests[0].paidCostSummary).toBe("$S (一般兵, 一般兵 墓地)"); // 保存する文は変えない
  });

  it("BBL（英雄召喚）：B は2つ、L は1つ", () => {
    expect(costs(pairBoard({ field: ["-C2", "-C3"], hand: ["SK"] }), "action.summonHero")).toEqual(Array(3).fill("$BB (防壁①, 防壁② ドライブ), $L (1点 ライフ消費)"));
  });

  it("DD（クイックオープン）。即時なので、ステージの所には出ない（出るときの文は waitingRequest.test.tsx）", () => {
    const [chosen] = costs(pairBoard({ trumps: ["-S5"], hand: ["C2", "C3"] }), "action.quickOpen");
    expect(chosen).toBe("$DD (♣2, ♣3 破棄)");
  });

  it("1つだけ払うコスト（アップの D）は、今までと同じ", () => {
    const [chosen, mine, theirs] = costs(pairBoard({ field: ["S5"], hand: ["H2", "C3"] }), "action.up");
    expect([chosen, mine, theirs]).toEqual(Array(3).fill("$D (♣3 破棄)"));
  });
});

describe("盤面の丸い印の番号は、選択肢の一覧に番号が出る画面だけ", () => {
  /** 今の判断の画面を開いて、盤面の印と、画面の文を返す。action を書くと、そのアクションを選んだところ */
  const open = (session: GameSession, action?: string, click?: string) => {
    const request = waiting(session);
    const actionRef = action === undefined ? undefined : request.patterns[findPattern(request, { action })].actionSelectionRef;
    let marks = new Map<string, { badge: string; isSelected: boolean }>();
    let screen!: TestRenderer.ReactTestRenderer;
    const panel = (tap?: { unitId: string; seq: number }) => <DecisionPanel request={request} onSubmit={() => {}} initialActionRef={actionRef} onSelectionMarkersChange={(m) => (marks = m)} lastBoardUnitClick={tap} />;
    TestRenderer.act(() => { screen = TestRenderer.create(panel()); });
    if (click) TestRenderer.act(() => screen.update(panel({ unitId: click, seq: 1 })));
    return { badges: [...marks.values()].map((m) => m.badge), chosen: [...marks].filter(([, m]) => m.isSelected).map(([id]) => id), text: textOf(screen.root) };
  };

  it("リクエストの対象を選ぶ：番号のない印。タップすると、選んだ印が付く", () => {
    const { session, foe } = pairBoard({ hand: ["S9", "D3"], field: ["C2"] }, { field: ["C9", "-C5"] });
    const { badges, chosen, text } = open(session, "action.down", foe.field[0].unitId);
    expect(badges).toEqual(badges.map(() => ""));
    expect(badges.length).toBeGreaterThan(1);
    expect(chosen).toEqual([foe.field[0].unitId]);
    expect(text).not.toMatch(/[①②③] /);
  });

  it("1体を選ぶ（破砕士召喚）：番号のない印（番号は兵士から数えるので、防壁① の印が ② になる）", () => {
    const { session } = pairBoard({ trumps: ["HJ"], hand: ["D5"], field: ["C2", "-C3"] }, { field: ["C9", "-C5"] });
    act(session, { action: "action.summonWallBreaker" });
    settleTop(session);
    passToChoice(session);
    expect(open(session).badges).toEqual(["", ""]);
  });

  it("数を選ぶ（瞬殺）と、並べる順を選ぶ（幻影）も、番号のない印。名前に札が付くので、番号はいらない", () => {
    const kill = pairBoard({ trumps: ["S7"], field: ["C2", "-C3"] }, { field: ["C9"] });
    act(kill.session, { action: "action.instantKill", target: kill.foe.field[0].unitId });
    const choosing = open(kill.session);
    expect(new Set(choosing.badges)).toEqual(new Set([""]));
    expect(choosing.text).toContain("一般兵 ♣2");
    expect(choosing.text).not.toMatch(/[①②]一般兵/);

    const phantom = pairBoard({ trumps: ["H7"], field: ["C2", "C3", "-C4"] });
    act(phantom.session, { action: "action.end" });
    passToChoice(phantom.session);
    while (waiting(phantom.session).source.type !== "EFFECT_RESOLUTION") submit(phantom.session, 0);
    expect(new Set(open(phantom.session).badges)).toEqual(new Set([""]));
  });

  it("アタッカーを選ぶ：一覧の番号と、盤面の番号が同じ", () => {
    const { session } = pairBoard({ field: ["C2", "C3"] });
    act(session, { action: "action.attack" });
    passToChoice(session);
    const { badges, text } = open(session);
    expect(badges).toEqual(["①", "②"]);
    for (const badge of badges) expect(text).toContain(badge);
  });
});

describe("切札が0枚になっても、切札の欄は残る", () => {
  const boardHtml = (trumps: string[], hasTrumpZone?: boolean) => {
    const { session, myKey } = pairBoard({ trumps, field: ["C2", "C3"] });
    const player = PlayerObservationPresenter.buildPlayerViewModel(myKey, observe(session, myKey), session.state, myKey as any);
    return renderToStaticMarkup(<PlayerBoard playerKey={myKey} viewModel={player} hasTrumpZone={hasTrumpZone} />);
  };
  const frameOf = (html: string) => ({
    zone: /player-board-trumps-p\d" class="([^"]*)"/.exec(html)?.[1],
    rows: /class="([^"]*)" data-testid="player-board-field-rows/.exec(html)?.[1],
    soldiers: /player-board-soldier-row.*?class="(flex gap[^"]*)"/.exec(html)?.[1],
  });

  it("欄の幅も、兵士の列の幅も折り返しも、1枚あるときと同じ。「0枚」と出る", () => {
    const [none, one] = [boardHtml([], true), boardHtml(["S5"], true)];
    expect(frameOf(none).zone).toBeDefined();
    expect(frameOf(none)).toEqual(frameOf(one));
    expect(frameOf(none).soldiers).toContain("lg:flex-wrap");
    const zoneText = (html: string) => html.split("player-board-trumps-")[1].replace(/<[^>]*>/g, "|");
    expect(zoneText(none)).toMatch(/切札\|+0枚/);
    expect(zoneText(one)).not.toMatch(/切札\|+0枚/);
  });

  it("切札のない形式では、欄は出ない", () => {
    expect(frameOf(boardHtml([])).zone).toBeUndefined();
    const catalog = loadRegulationCatalogForBrowser();
    const environments = getAvailableEnvironments(catalog, { includeUnimplemented: true }).flatMap(({ regulationId }) => regulationId ?? []);
    const withTrumps = environments.filter((id) => {
      const regulation = catalog.regulations.get(id)!;
      return hasTrumps(RegulationRulePackageSelector.selectRulePackage(loadRulePackageForBrowser(), catalog.formats.get(regulation.formatId)!, regulation, catalog.frames.get(regulation.frameId)!));
    });
    expect(environments).toHaveLength(8);
    expect(withTrumps).toEqual(["mast-extra"]);
  });
});

describe("探して見つからなかった領域の中身は、見た本人の記録から開ける。相手の画面には、何も残らない", () => {
  useStoppedClock();
  const detailsOf = (s: Awaited<ReturnType<typeof openScene>>) => s.root.findAllByProps({ "data-testid": "game-log-private-detail" });

  it.each([["パソコン", true], ["スマートフォン", false]] as const)("%s：本人には開ける形で出て、渡した後の相手の画面、写した記録、診断データには出ない", async (_, isDesktop) => {
    const s = await openScene({ trumps: [{ card: card("SK"), face: "up" }], field: [soldier("C2"), soldier("C3")], hand: [card("CK")] }, {}, "auto", isDesktop);
    const openLog = () => (isDesktop ? undefined : s.call(() => s.root.findByType(MobileHeaderMenu).props.onOpenLogModal()));
    await s.play("action.summonDarkLord");
    for (let i = 0; i < 6; i++) {
      await s.handOver();
      if (s.request().source.type === "ACTION_REQUEST") await s.pass();
    }
    expect(s.request().source.type).toBe("EFFECT_RESOLUTION");
    const { life } = s.players().p1;
    const marker = life.map((c: any) => `${{ S: "♠", H: "♡", D: "♢", C: "♣", J: "★" }[c.suit as "S"]}${c.rank}`);
    await s.choose("life");
    await openLog();
    expect(detailsOf(s).length).toBeGreaterThan(0);
    const [detail] = detailsOf(s);
    expect(detail.type).toBe("details");
    expect(detail.props.open).toBeFalsy(); // 閉じて出す。横から見えないように
    for (const name of marker) expect(textOf(detail)).toContain(name);

    // 記録の COPY と、デバッグに渡す記録には入らない
    const copied: string[] = [];
    vi.stubGlobal("navigator", { clipboard: { writeText: async (t: string) => void copied.push(t) } });
    const [copy] = s.root.findAll((n) => n.type === "button" && textOf(n) === "COPY");
    await TestRenderer.act(async () => copy.props.onClick());
    expect(copied[0]).toContain("♣K はありませんでした");
    expect(copied[0]).not.toContain("見た札");
    for (const n of s.root.findAll((node) => Array.isArray(node.props.logs))) expect(JSON.stringify(n.props.logs)).not.toContain("見た札");

    // 相手に渡すと、消える
    while (s.request().source.type !== "ACTION_REQUEST") await s.send(0);
    expect(s.screen()).toContain("見た札");
    await s.play("action.end", { autoPass: true });
    expect(s.isWaiting()).toBe(true);
    expect(detailsOf(s)).toEqual([]);
    expect(s.screen()).not.toContain("見た札");
    await s.handOver();
    expect(s.request().playerId).toBe("p2");
    expect(detailsOf(s)).toEqual([]);
    expect(s.screen()).not.toContain("見た札");
    expect(s.screen()).toContain("♣K はありませんでした");

    // 見た本人に返すときも、渡し終わるまでは、まだ相手が画面を見ている
    while (!s.isWaiting()) await (s.request().source.type === "ACTION_REQUEST" ? s.pass() : s.send(0));
    expect(detailsOf(s).length).toBe(0);
    expect(s.screen()).not.toContain("見た札");
    await s.handOver();
    expect(s.request().playerId).toBe("p1");
    expect(detailsOf(s).length).toBeGreaterThan(0);
  });
});

describe("墓地の一番上を自動で選んだ記録", () => {
  useStoppedClock();
  it("だれの墓地かを書き、マークの形をほかの記録とそろえる", async () => {
    const s = await openScene(
      { trumps: [{ card: card("SK"), face: "up" }], field: ["H2", "D3", "H4", "D4"].map(soldier), hand: [card("CK")] },
      { field: ["H6", "D7"].map(soldier) }, "auto"
    );
    await s.play("action.summonDarkLord");
    for (let i = 0; i < 12; i++) {
      await s.handOver();
      if (s.players().p1.field.some((u: any) => u.componentId === "character.darklord")) break;
      await (s.request().source.type === "ACTION_REQUEST" ? s.pass() : s.send(0));
    }
    await s.handOver();
    const logs: string[] = s.root.findAllByType(GameLog)[0].props.logs.map((l: any) => l.message);
    const auto = logs.filter((m) => m.startsWith("[AUTO_GRAVE_TOP]"));
    expect(auto[0]).toMatch(/^\[AUTO_GRAVE_TOP\] Player A の墓地TOPにカード \[[♡♢][23]\] を自動選択しました$/);
    expect(auto.filter((m) => m.includes("Player B"))[0]).toMatch(/^\[AUTO_GRAVE_TOP\] Player B の墓地TOPにカード \[[♡♢][67]\] を自動選択しました$/);
    expect(logs.filter((m) => /[♥♦]/.test(m))).toEqual([]);
  });
});

describe("手札から2枚以上を選ぶときは、1枚ずつ選ぶ", () => {
  const open = (session: GameSession, action?: string) => {
    const request = waiting(session);
    const sent: any[] = [];
    const actionRef = action === undefined ? undefined : request.patterns[findPattern(request, { action })].actionSelectionRef;
    let screen!: TestRenderer.ReactTestRenderer;
    TestRenderer.act(() => { screen = TestRenderer.create(<DecisionPanel request={request} onSubmit={(r) => sent.push(r)} initialActionRef={actionRef} />); });
    const buttons = () => screen.root.findAll((n) => n.type === "button");
    const cards = () => buttons().filter((b) => String(b.props["data-testid"]).startsWith("hand-pick-card-"));
    return {
      request, sent, text: () => textOf(screen.root),
      /** 札の名前と、選んだか、押せるか */
      cards: () => cards().map((b) => `${b.props["aria-label"]}${b.props["aria-pressed"] ? "✓" : ""}${b.props.disabled ? "×" : ""}`),
      tap: (name: string) => TestRenderer.act(() => cards().find((b) => b.props["aria-label"] === name)!.props.onClick()),
      click: (text: string) => TestRenderer.act(() => buttons().find((b) => textOf(b).includes(text))!.props.onClick()),
      has: (text: string) => buttons().some((b) => textOf(b).includes(text)),
      count: () => textOf(screen.root.findByProps({ "data-testid": "hand-pick-count" })),
    };
  };
  const DECIDE = "決定して解決する";
  const hand9 = ["S2", "S3", "S4", "S5", "S6", "S8", "S9", "S10", "H2"];
  const atEnd = () => {
    const b = pairBoard({ hand: hand9 });
    act(b.session, { action: "action.end" });
    passToChoice(b.session);
    return b;
  };

  it("エンドの7枚への調整（9枚から2枚。前は36行）：札が9つ並び、2枚そろうまで決められない。エンジンに渡す答えは、前と同じ形", () => {
    const { session, me } = atEnd();
    const s = open(session);
    expect(s.request.patterns).toHaveLength(36); // 答えの選択肢は、今までと同じ
    expect(s.cards()).toHaveLength(9);
    expect(s.count()).toContain("0 / 2枚");
    expect(s.has(DECIDE)).toBe(false);
    s.tap("♠3");
    expect(s.count()).toContain("1 / 2枚");
    expect(s.has(DECIDE)).toBe(false);
    s.tap("♥2");
    expect(s.cards().filter((c) => c.includes("✓"))).toEqual(["♠3✓", "♥2✓"]);
    expect(s.cards().filter((c) => c.endsWith("×"))).toHaveLength(7); // 2枚選んだら、ほかは押せない
    // 選び直せる
    s.tap("♠3");
    expect(s.has(DECIDE)).toBe(false);
    s.tap("♠10");
    s.click(DECIDE);
    const { decisionId, stateVersion } = s.request;
    expect(s.sent).toEqual([{ decisionId, stateVersion, selectedPatternRef: expect.any(Number) }]);
    const chosen = s.request.catalog.effectSelections[s.request.patterns[s.sent[0].selectedPatternRef].effectSelectionRef!].selectedValues!;
    session.submitDecision(s.sent[0]);
    expect(me.hand.map(code).sort()).toEqual(hand9.filter((c) => c !== "S10" && c !== "H2").sort());
    expect(chosen).toHaveLength(2);
  });

  it("リセット（捨てなくてもよい）：「選ばない」も選べる。札を選ぶと、「選ばない」は外れる", () => {
    const { session, foe } = pairBoard({ trumps: ["C8", "-S4"] }, { hand: ["H2", "H3", "H4"] });
    act(session, { action: "action.reset" });
    settleTop(session);
    const s = open(session);
    expect(s.has(DECIDE)).toBe(false);
    s.click("選ばない");
    expect(s.has(DECIDE)).toBe(true);
    s.tap("♥2");
    expect(s.has(DECIDE)).toBe(false);
    s.click("選ばない");
    s.click(DECIDE);
    session.submitDecision(s.sent[0]);
    expect(foe.hand).toHaveLength(3);
  });

  it("コスト DD（クイックオープン）も、1枚ずつ選ぶ", () => {
    const { session, me } = pairBoard({ trumps: ["-S5"], hand: ["C2", "C3", "C4", "C6"] });
    const s = open(session, "action.quickOpen");
    expect(s.cards()).toEqual(["♣2", "♣3", "♣4", "♣6"]);
    s.tap("♣2");
    expect(s.text()).toContain("コストの支払い方法を選択してください");
    s.tap("♣6");
    s.click("リクエスト");
    session.submitDecision(s.sent[0]);
    expect(me.hand.map(code)).toEqual(["C3", "C4"]);
  });

  it.each([["2枚とも", ["♣2", "♣6"]], ["1枚だけ", ["♣2"]]])("コスト DD：%s選んだ後に、同じアクションを選び直すと、初めから選べて、決められる", (_, before) => {
    const { session, me } = pairBoard({ trumps: ["-S5"], hand: ["C2", "C3", "C4", "C6"] });
    const s = open(session, "action.quickOpen");
    before.forEach(s.tap);
    s.click("変更する");
    s.click("クイックオープン");
    expect(s.cards()).toEqual(["♣2", "♣3", "♣4", "♣6"]);
    expect(s.count()).toContain("0 / 2枚");
    s.tap("♣3");
    s.tap("♣4");
    s.click("リクエスト");
    session.submitDecision(s.sent[0]);
    expect(me.hand.map(code)).toEqual(["C2", "C6"]);
  });

  it("1枚だけ選ぶとき、手札のほかから選ぶときは、今までの一覧のまま", () => {
    const one = pairBoard({ hand: hand9.slice(0, 8) });
    act(one.session, { action: "action.end" });
    passToChoice(one.session);
    expect(open(one.session).cards()).toEqual([]);
  });

  it("選ぶ人の手札だけが出る。使った人の手札は出ない", () => {
    const b = pairBoard({ trumps: ["C5"], field: ["-S6"], hand: ["C9", "S9"] }, { hand: ["H2", "H3", "H4"] });
    act(b.session, { action: "action.civilWar" });
    passToChoice(b.session);
    const s = open(b.session);
    expect(s.request.playerId).toBe(b.foeKey);
    expect(s.cards()).toEqual(["♥2", "♥3", "♥4"]);
    expect(s.text()).not.toMatch(/♠9|♣9/);
  });
});

describe("選ぶ画面の見出し", () => {
  const header = (session: GameSession) => {
    let screen!: TestRenderer.ReactTestRenderer;
    TestRenderer.act(() => { screen = TestRenderer.create(<DecisionPanel request={waiting(session)} onSubmit={() => {}} />); });
    return textOf(screen.root.findAll((n) => n.type === "div" && n.props["data-testid"] === "decision-panel-header")[0]);
  };

  it("破砕士召喚の、両方の場から1体を選ぶ画面は、だれの場からかと読み違えない", () => {
    const b = pairBoard({ trumps: ["HJ"], hand: ["D5"], field: ["-C2", "S4", "-DK"] }, { field: ["-C5", "C6"] });
    act(b.session, { action: "action.summonWallBreaker" });
    passToChoice(b.session);
    expect(header(b.session)).toContain("Player A が1体を選択");
  });

  it("アタックする兵士を選ぶ画面は、アタッカーを選ぶと書く", () => {
    const b = pairBoard({ field: ["D5", "D6"] });
    act(b.session, { action: "action.attack" });
    passToChoice(b.session);
    expect(header(b.session)).toContain("Player A のアタッカーを選択");
    expect(header(b.session)).not.toContain("対象ユニット");
  });
});

it("数を選ぶ画面（瞬殺）は、下の「選択中」にも、どこにもない番号を書かない", () => {
  const b = pairBoard({ trumps: ["S7"], field: ["SJ+H5", "S9"] }, { field: ["C9"] });
  act(b.session, { action: "action.instantKill", target: b.foe.field[0].unitId });
  passToChoice(b.session);
  let screen!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => { screen = TestRenderer.create(<DecisionPanel request={waiting(b.session)} onSubmit={() => {}} />); });
  for (const { unitId } of b.me.field) TestRenderer.act(() => screen.root.findByProps({ "data-testid": `attacker-unit-btn-${unitId}` }).props.onClick());
  expect(textOf(screen.root.findByProps({ "data-testid": "decision-panel-sticky-footer" }))).toContain("選択中: リアニメーター ♠J+♥5 + 一般兵 ♠9決定");
});

describe("アタッカーを選ぶ画面の、兵士の書き方", () => {
  const open = (field: string[], prepare?: (b: Board) => void) => {
    const b = pairBoard({ field }, { field: ["C9"] });
    prepare?.(b);
    refresh(b.session);
    act(b.session, { action: "action.attack" });
    passToChoice(b.session);
    const request = waiting(b.session);
    const sent: any[] = [];
    let screen!: TestRenderer.ReactTestRenderer;
    TestRenderer.act(() => { screen = TestRenderer.create(<DecisionPanel request={request} onSubmit={(r) => sent.push(r)} />); });
    const buttons = () => screen.root.findAll((n) => n.type === "button");
    const rows = () => buttons().filter((n) => String(n.props["data-testid"]).startsWith("attacker-unit-btn-"));
    const footer = () => screen.root.findByProps({ "data-testid": "decision-panel-sticky-footer" });
    return {
      ...b, request, sent, footer,
      rows: () => rows().map((n) => textOf(n).replace("✓", "")),
      tap: (i: number) => TestRenderer.act(() => rows()[i].props.onClick()),
      decide: () => TestRenderer.act(() => buttons().find((n) => textOf(n) === "決定して解決する")!.props.onClick()),
      chosen: () => /選択中: (.*?)決定して解決する/.exec(textOf(footer()))?.[1],
    };
  };

  it("どの行も、番号1つと、種類と、札だけ。札は全部、1回ずつ。だれの兵士かは書かない（自分の兵士だけなので）", () => {
    const s = open(["CJ+S5", "SJ+H5", "S9"]);
    expect(s.rows()).toEqual(["①騎士 ♣J+♠5", "②リアニメーター ♠J+♥5", "③一般兵 ♠9"]);
  });

  it("巨人（必ず選ぶ）の行も、同じ形", () => {
    const s = open(["HK+DK", "S9"]);
    expect(s.rows()).toEqual(["①巨人 ♥K+♦K必ず選ぶ", "②一般兵 ♠9"]);
    expect(s.chosen()).toBe("① 巨人 ♥K+♦K");
  });

  it("下の「選択中」も、同じ短い形で、3体を全部書く。長ければ折り返し、切らない", () => {
    const s = open(["CJ+S5", "SJ+H5", "S9", "C2"]);
    expect(s.chosen()).toBe("なし (0体)");
    s.tap(2);
    expect(s.chosen()).toBe("③ 一般兵 ♠9");
    s.tap(0);
    s.tap(1);
    expect(s.chosen()).toBe("① 騎士 ♣J+♠5 + ② リアニメーター ♠J+♥5 + ③ 一般兵 ♠9");
    expect(s.footer().findAll(() => true).map((n) => String(n.props.className)).filter((c) => /truncate|overflow-hidden|whitespace-nowrap/.test(c))).toEqual([]);
  });

  it("名前と札が同じ兵士が2体いても、番号で見分けられる", () => {
    const s = open(["S9", "C8"], ({ me }) => { me.field[1].cards = me.field[0].cards.map((c: any) => ({ ...c, id: "same" })); });
    expect(s.rows()).toEqual(["①一般兵 ♠9", "②一般兵 ♠9"]);
    s.tap(1);
    expect(s.chosen()).toBe("② 一般兵 ♠9");
  });

  it("エンジンに渡す答えは、選んだ兵士の組のまま", () => {
    const s = open(["CJ+S5", "SJ+H5", "S9"]);
    s.tap(2);
    s.tap(0);
    s.decide();
    const { decisionId, stateVersion, patterns, catalog } = s.request;
    expect(s.sent).toEqual([{ decisionId, stateVersion, selectedPatternRef: expect.any(Number) }]);
    const ids = catalog.effectSelections[patterns[s.sent[0].selectedPatternRef].effectSelectionRef!].selectedValues!;
    expect([...ids].sort()).toEqual([s.me.field[0].unitId, s.me.field[2].unitId].sort());
  });
});

describe("ブロックの印", () => {
  /** ♠9 で攻撃し、相手の ♣8 と防壁がブロックしたところ。change で、その後の盤面にする */
  const boards = (change?: (attacker: any, b: Board) => void) => {
    const b = pairBoard({ field: ["S9"] }, { field: ["C8", "-C5"] });
    const [attacker] = b.me.field;
    attacker.battle = { role: "attacker" };
    for (const u of b.foe.field) u.battle = { role: "blocker", blocksUnitId: attacker.unitId };
    change?.(attacker, b);
    const observation = observe(b.session, b.foeKey);
    const relations = BattleRelationPresenter.buildPresentationMap(undefined, observation);
    const player = PlayerObservationPresenter.buildPlayerViewModel(b.foeKey, observation, b.session.state, b.foeKey as any);
    return htmlText(<PlayerBoard playerKey={b.foeKey} viewModel={player} battleRelationMap={relations} />);
  };
  /** 広い画面と狭い画面の、2体分 */
  const marks = (text: string) => text.match(/(BLOCK 防御中|BLK 防御中|BLK)( ?→ ?(一般兵 ♠9|防壁①))?/g);

  it("攻撃している兵士をブロックしている間は、だれをブロックしているかを書く", () => {
    expect(marks(boards())!.sort()).toEqual(["BLK → 一般兵 ♠9", "BLK → 一般兵 ♠9", "BLOCK 防御中→ 一般兵 ♠9", "BLOCK 防御中→ 一般兵 ♠9"]);
  });

  it("ブロックした相手がリバースで防壁になったら、場を離れたときと同じに、「防御中」だけを書く", () => {
    const left = boards((_, { me }) => { me.field = []; });
    const turned = boards((attacker) => { Object.assign(attacker, { componentId: "character.bulwark", kind: "防壁", face: "down", battle: undefined }); });
    expect(marks(left)!.sort()).toEqual(["BLK 防御中", "BLK 防御中", "BLOCK 防御中", "BLOCK 防御中"]);
    expect(turned).toBe(left);
  });
});

describe("リクエスト＆PASS の、自動の PASS", () => {
  useStoppedClock();
  const lord = { trumps: [{ card: card("SK"), face: "up" as const }], field: ["H2", "D3", "H4", "D4"].map(soldier), hand: [card("CK")] };
  type Scene = Awaited<ReturnType<typeof openScene>>;
  const autoPasses = (s: Scene) => s.root.findAllByType(GameLog)[0].props.logs.map((l: any) => l.message).filter((m: string) => m.startsWith("[AUTO_PASS]"));
  const MINE = "[AUTO_PASS] Player A が自動 PASS しました (リクエスト＆PASS)";

  it("コスト SS の後に、墓地の一番上を選んでも、選び終わったら PASS する", async () => {
    const s = await openScene(lord);
    await s.play("action.summonDarkLord", { autoPass: true });
    expect(s.request().source.type).toBe("ZONE_TOP_SELECTION");
    expect(autoPasses(s)).toEqual([]);
    await s.send(0);
    await s.handOver();
    expect(autoPasses(s)).toEqual([MINE]);
    expect(s.request().playerId).toBe("p2");
  });

  it("墓地の一番上を自動で選ぶときも、同じ", async () => {
    const s = await openScene(lord, {}, "auto");
    await s.play("action.summonDarkLord", { autoPass: true });
    await s.handOver();
    expect(autoPasses(s)).toEqual([MINE]);
    expect(s.request().playerId).toBe("p2");
  });

  it.each([2, 4, 5])("AI との対戦で、自動の選択 → 残した PASS → AI の PASS → 次の自動の選択、と続いても、止まらない（種%i）", async (seed) => {
    const s = await openScene(lord, { trumps: [{ card: card("S5"), face: "up" }], hand: [card("CK")] }, "auto", true, seed);
    await s.play("action.summonDarkLord", { autoPass: true });
    const logs: string[] = s.root.findAllByType(GameLog)[0].props.logs.map((l: any) => l.message);
    expect(autoPasses(s)).toEqual([MINE]);
    expect(logs.filter((m) => m.startsWith("[AUTO_GRAVE_TOP] Player A"))).toHaveLength(2); // コスト SS と、解決のときの2体
    expect(logs.filter((m) => /_ERROR|_LIMIT/.test(m))).toEqual([]);
    expect(s.request().source.type).not.toBe("ZONE_TOP_SELECTION");
  });

  it("自分の誘発（幻影）で選んでも、選び終わったら PASS する", async () => {
    const s = await openScene({ trumps: [{ card: card("H7"), face: "up" }], field: [soldier("S5")], hand: [card("C2")] });
    await s.play("action.end", { autoPass: true });
    expect(s.request().source.type).toBe("EFFECT_RESOLUTION");
    await s.send(0);
    await s.handOver();
    expect(autoPasses(s)).toEqual([MINE]);
  });

  it("「リクエストのみ」なら、選び終わっても PASS しない", async () => {
    const s = await openScene(lord);
    await s.play("action.summonDarkLord");
    await s.send(0);
    expect(autoPasses(s)).toEqual([]);
    expect([s.request().playerId, s.request().source.type]).toEqual(["p1", "ACTION_REQUEST"]);
  });

  it("残した PASS を、次の対戦に持ち越さない", async () => {
    const s = await openScene(lord);
    await s.play("action.summonDarkLord", { autoPass: true });
    expect(s.request().source.type).toBe("ZONE_TOP_SELECTION"); // PASS を残している
    await s.startAgain();
    await s.play("action.summonDarkLord");
    await s.send(0);
    expect(s.isWaiting()).toBe(false); // PASS して、相手の番になっていない
    expect(autoPasses(s)).toEqual([]);
    expect([s.request().playerId, s.request().source.type]).toEqual(["p1", "ACTION_REQUEST"]);
  });

  it("出したリクエストがまだ解決を待っているときだけ、PASS する", () => {
    const at = (playerId: string, type: string) => ({ type: "WAITING_FOR_DECISION", request: { playerId, source: { type } } }) as any;
    const mine = { type: "request.created", requestId: "r1", requester: "p1" };
    const judge = (step: any, ...events: any[]) => judgeKeptAutoPass({ playerId: "p1", eventsFrom: 1 }, step, [{ type: "request.created", requestId: "r0", requester: "p2" }, ...events] as any);
    const myTurn = at("p1", "ACTION_REQUEST");
    expect(judge(myTurn, mine)).toBe("pass"); // リクエストの前に相手が出したものは、見たうえで出している
    expect(judge(at("p1", "ZONE_TOP_SELECTION"), mine)).toBe("keep");
    expect(judge(myTurn, mine, { type: "request.resolve.started", requestId: "r1" })).toBe("drop");
    expect(judge(myTurn, mine, { type: "request.cancelled", requestId: "r1" })).toBe("drop");
    expect(judge(at("p2", "EFFECT_RESOLUTION"), mine)).toBe("drop");
    for (const step of [myTurn, at("p1", "ZONE_TOP_SELECTION")]) expect(judge(step, mine, { type: "request.created", requestId: "r2", requester: "p2" })).toBe("drop");
    expect(judge(myTurn)).toBe("drop");
    expect(judge({ type: "FINISHED" }, mine)).toBe("drop");
  });

  it("間に相手のアクション（暴動）が出たら、PASS しない。その後の選択でも、しない", async () => {
    const s = await openScene({ field: [soldier("S5")], hand: [card("H3"), card("C3")] }, { trumps: [{ card: card("C5"), face: "up" }] });
    await s.play("action.up", { autoPass: true });
    expect(s.request().source.type).toBe("ZONE_TOP_SELECTION"); // 暴動の2点
    await s.send(0);
    expect(autoPasses(s)).toEqual([]);
    expect([s.request().playerId, s.request().source.type]).toEqual(["p1", "ACTION_REQUEST"]);
  });
});

describe("盤面の兵士を選ぶとき", () => {
  /** ブラウザと同じに、押した所から外側へ、止められるまで onClick を呼ぶ */
  const press = (from: TestRenderer.ReactTestInstance) => TestRenderer.act(() => {
    let stopped = false;
    for (let n: TestRenderer.ReactTestInstance | null = from; n && !stopped; n = n.parent) if (typeof n.type === "string") n.props.onClick?.({ stopPropagation: () => { stopped = true; } });
  });
  const unitOf = (componentId: string, ...codes: string[]) => ({ unitId: "u1", componentId, state: "charge", face: "up", currentSize: 11, cards: codes.map((c, i) => ({ id: `c${i}`, ...card(c) })) });
  const REANIMATOR = unitOf("character.reanimator", "SJ", "H5");
  const ARMED = unitOf("character.armedSoldier", "D9", "D3");
  const marker = (isSelected = false, badge = "③") => ({ badge, isSelected });
  const openCard = (unit: any, selectionMarker?: ReturnType<typeof marker>) => {
    const onClick = vi.fn();
    let screen!: TestRenderer.ReactTestRenderer;
    TestRenderer.act(() => { screen = TestRenderer.create(<UnitCard unit={unit} field={[unit]} selectionMarker={selectionMarker} onClick={onClick} />); });
    const part = (id: string) => screen.root.findAll((n) => typeof n.type === "string" && n.props["data-testid"] === id)[0];
    return { onClick, part, isDetailOpen: () => screen.root.findByType(UnitDetailModal).props.isOpen as boolean };
  };

  it.each([["2枚組の兵士", REANIMATOR], ["装備兵", ARMED]])("%s：札の絵を押すと、選ぶ・外す。詳細は「詳細」から開く", (_, unit) => {
    const s = openCard(unit, marker());
    press(s.part("multi-card-stack"));
    expect([s.onClick.mock.calls.length, s.isDetailOpen()]).toEqual([1, false]);
    press(s.part("multi-card-detail-button"));
    expect([s.onClick.mock.calls.length, s.isDetailOpen()]).toEqual([1, true]);
  });

  it("選ぶ場面でなければ、札の絵を押すと、今までどおり詳細が開く", () => {
    const s = openCard(REANIMATOR);
    press(s.part("multi-card-stack"));
    expect([s.onClick.mock.calls.length, s.isDetailOpen()]).toEqual([0, true]);
  });

  const BULWARK = { ...unitOf("character.bulwark", "C6"), face: "down" };
  it.each([["2枚組の兵士", REANIMATOR], ["防壁", BULWARK], ["ドライブの防壁", { ...BULWARK, state: "drive" }]])("どの幅でも、印は札の上のふちに載せ、名前に重ねない。印があっても、札の幅・高さと中身は変わらない（%s）", (_, unit) => {
    const html = (m?: ReturnType<typeof marker>) => renderToStaticMarkup(<UnitCard unit={unit} field={[unit]} selectionMarker={m} onClick={() => {}} />);
    // 札の絵に出る案内（title）だけは、選ぶ間は変わる
    const inside = (h: string) => h.slice(h.indexOf('<div class="hidden lg:flex')).replace(/title="[^"]*"/g, "");
    const frame = (h: string) => /^<div[^>]*class="([^"]*)"/.exec(h)![1].split(" ").filter((c) => /^(border(-\d)?|p-.*|(lg:)?min-w-.*)$/.test(c)).sort();
    for (const m of [marker(), marker(true), marker(false, "")]) {
      expect(inside(html(m))).toBe(inside(html()));
      expect(frame(html(m))).toEqual(frame(html()));
      // 印の下の端は、札の余白（p-1）の下の端。高さが変わっても、名前には届かない
      expect(html(m)).toContain('class="absolute bottom-full left-0 translate-y-1 z-20"');
      // 高さは16px。折り返した列でも、上の札との間（6px）と、上下の札のふち・余白（5px ずつ）に収まる
      expect(html(m)).toContain("min-h-[16px] leading-none");
      expect(html(m)).not.toMatch(/lg:min-h-|lg:py-/);
    }
  });

  it("切札の印は、札の絵の横に置き、名前に重ねない。印があっても、名前と札の並びは変わらない", () => {
    const { session, myKey } = pairBoard({ trumps: ["S4", "-S7"] });
    const { trumps } = playerOf(session, myKey, myKey);
    const html = (m?: ReturnType<typeof marker>) => renderToStaticMarkup(
      <TrumpZone playerKey={myKey} playerName="" trumps={trumps} fogs={[]} unitSelectionMarkers={new Map(m ? trumps.map((t) => [t.unitId, m]) : [])} onUnitClick={() => {}} />
    );
    const buttons = (h: string) => h.match(/<button.*?<\/button>/g)!;
    const markOf = /<span class="absolute [^"]*">[^<]*<\/span>/g;
    expect(buttons(html())).toHaveLength(2);
    for (const m of [marker(), marker(true), marker(false, "")]) buttons(html(m)).forEach((h, i) => {
      const plain = buttons(html())[i];
      expect(h.match(markOf)).toHaveLength(1);
      const inside = (x: string) => x.replace(/^<button[^>]*>/, "");
      expect(inside(h.replace(markOf, ""))).toBe(inside(plain));
      // 名前の後、札の絵と同じ枠の中。上下のまん中にそろえる
      expect(h).toMatch(/<\/span><span class="relative [^"]*"><span class="absolute top-1\/2 -translate-y-1\/2 [^"]*">/);
    });
  });

  it("狭い画面：印のある列だけ、印の入る高さをあける。広い画面の高さは変えない", () => {
    const { session, myKey } = pairBoard({ field: ["S5", "H9", "-C6"] });
    const viewModel = PlayerObservationPresenter.buildPlayerViewModel(myKey, observe(session, myKey), session.state, myKey as any);
    const board = (ids: string[]) => {
      const markers = new Map(ids.map((id) => [id, marker()]));
      const screen = TestRenderer.create(<PlayerBoard playerKey={myKey} viewModel={viewModel} unitSelectionMarkers={markers} onUnitClick={() => {}} />);
      return ["soldier", "bulwark"].map((row) => String(screen.root.findByProps({ "data-testid": `player-board-${row}-row` }).findAll((n) => String(n.props.className).includes("overflow-x-auto"))[0].props.className).split(" ").filter((c) => c.includes("pt-")));
    };
    const { field } = playerOf(session, myKey, myKey);
    const OFF = ["pt-0.5", "lg:pt-3.5"], ON = ["pt-3", "lg:pt-3.5"];
    expect(board([])).toEqual([OFF, OFF]);
    expect(board([field[0].unitId])).toEqual([ON, OFF]);
    expect(board([field[2].unitId])).toEqual([OFF, ON]);
  });

  it.each(["action.instantKill", "action.attack"])("一覧の兵士の名前は、長ければ折り返す。札の数字を切らない（%s）", (action) => {
    const b = pairBoard({ trumps: ["S7"], field: ["SJ+H5", "S9"] }, { field: ["C9"] });
    act(b.session, action === "action.attack" ? { action } : { action, target: b.foe.field[0].unitId });
    passToChoice(b.session);
    let screen!: TestRenderer.ReactTestRenderer;
    TestRenderer.act(() => { screen = TestRenderer.create(<DecisionPanel request={waiting(b.session)} onSubmit={() => {}} />); });
    const button = screen.root.findAll((n) => n.type === "button" && textOf(n).includes("リアニメーター"))[0];
    expect(textOf(button)).toMatch(/♠J.*♥5/);
    expect(button.findAll(() => true).map((n) => String(n.props.className)).filter((c) => /truncate|overflow-hidden|text-ellipsis|whitespace-nowrap/.test(c))).toEqual([]);
  });
});
