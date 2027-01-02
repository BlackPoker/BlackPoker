/** 墓地から取り出した後の、一番上の選び直し（#738）と、画面の知らせ・演出。画面に何も聞かれないなら、1つの解決の知らせは、1つにまとまる */
import { afterEach, describe, expect, it, vi } from "vitest";
import { withDefaultChoices } from "../../engine/playtest/withDefaultChoices";
import { advanceAutomatedDecisions } from "../../engine/playtest/HumanVsPolicyController";
import { ActionFeedbackComposer } from "../../engine/session/playtest/ActionFeedbackComposer";
import type { DecisionPolicy } from "../../engine/simulation/DecisionPolicy";
import { AnimeCutIn } from "../../ui/anime/AnimeCutIn";
import type { AnimeScene } from "../../ui/anime/animeScenes";
import { ActionFeedbackFlash } from "../../ui/game/ActionFeedbackFlash";
import { MobileHeaderMenu } from "../../ui/game/MobileHeaderMenu";
import { createAutomatedDecisionTranscriptEntries } from "../../ui/playtest/PlaytestDecisionTranscript";
import { TableBoard } from "../../ui/table/TableBoard";
import { useStoppedClock } from "../fixtures/extraOpening/playtestScreen";
import { code, fieldOf, findPattern, refresh, setGrave, submit } from "../rules-vnext/extraGame";
import { graveTop, pairBoard } from "../rules-vnext/extraPairs";
import { card, openScene, soldier } from "../ui/extraStage9Play";
import { textOf } from "../ui/playtestScreen";

type Scene = Awaited<ReturnType<typeof openScene>>;
type GraveTop = "auto" | "manual";
const bulwark = (spec: string) => ({ componentId: "character.bulwark", cards: [card(spec)], state: "charge" as const, face: "down" as const });

/** 今出ている短い知らせを、1つずつ送って、全部読む */
const readNotices = async (s: Scene): Promise<string[]> => {
  const read: string[] = [];
  const flash = () => s.root.findByType(ActionFeedbackFlash).props;
  while (flash().item) {
    read.push([flash().item.mainText, flash().item.subText].filter(Boolean).join(" "));
    await s.call(() => flash().onSkip());
  }
  return read;
};

/** 今出ている演出を、1つずつ送って、全部読む */
const readScenes = async (s: Scene): Promise<string[]> => {
  const read: string[] = [];
  const anime = () => s.root.findByType(TableBoard).props.anime!;
  while (anime().playing) {
    const { title, lines }: AnimeScene = anime().playing!.scene;
    read.push([title, ...lines].join(" "));
    await s.call(() => anime().onSkip());
  }
  return read;
};

/** 効果で札を選ぶ所まで、2人ともパスする */
const passUntilChoice = async (s: Scene) => {
  for (let i = 0; i < 4 && s.request().source.type === "ACTION_REQUEST"; i++) {
    await s.handOver();
    await s.pass();
    await s.handOver();
  }
  expect(s.request().source.type).toBe("EFFECT_RESOLUTION");
};

/** 名前に suit と rank が入っている札を、効果の選択で選ぶ */
const pick = (s: Scene, rank: string) => s.send(s.request().catalog.effectSelections.findIndex((e) => e.summary!.includes(rank)));

describe("蘇生で、墓地の一番上でない ♠9 を場に出した", () => {
  useStoppedClock();
  afterEach(() => void vi.unstubAllGlobals()); // openScene が替えた window を、ほかの試験に残さない

  const resurrect = async (graveTopMode: GraveTop) => {
    const s = await openScene({ trumps: [{ card: card("S5"), face: "up" }], field: [bulwark("H2")], grave: ["S9", "DQ", "C7"].map(card) }, {}, graveTopMode);
    await s.play("action.resurrection");
    await passUntilChoice(s);
    await readNotices(s);
    await pick(s, "9");
    return s;
  };

  it("「墓地の一番上を自動で選ぶ」設定なら、知らせは1つで、何が場に出たかが分かる", async () => {
    const s = await resurrect("auto");
    expect(s.request().source.type).toBe("ACTION_REQUEST");
    expect(await readNotices(s)).toEqual(["Player A「蘇生」 → Player A の 一般兵 ♠9 が墓地から場に出ました"]);
  });

  it("自分で選ぶ設定なら、選び直す前に場に出たことが、選んだ後に解決したことが出る", async () => {
    const s = await resurrect("manual");
    expect(s.request().source).toMatchObject({ type: "ZONE_TOP_SELECTION", reason: "CARD_REMOVED" });
    expect(await readNotices(s)).toEqual(["Player A の 一般兵 ♠9 が墓地から場に出ました"]);
    await s.send(0);
    expect(await readNotices(s)).toEqual(["Player A「蘇生」 解決されました"]);
  });
});

describe("アニメーションモードで、修繕をして、墓地の一番上でない ♠9 を装備のキーカードに選んだ", () => {
  useStoppedClock();
  afterEach(() => void vi.unstubAllGlobals());

  const repair = async (graveTopMode: GraveTop) => {
    const s = await openScene({ trumps: [{ card: card("D8"), face: "up" }], field: [soldier("S4")], grave: ["S9", "S2", "DQ", "C7"].map(card) }, {}, graveTopMode);
    await s.call(() => s.root.findByType(MobileHeaderMenu).props.onSelectAnimeMode!(true));
    await s.play("action.repair");
    expect(s.request().source.type).toBe("EFFECT_RESOLUTION");
    await readScenes(s);
    await pick(s, "9");
    return s;
  };
  const requested = "「修繕」で Player A が「装備」をリクエストしました (キーカード: ♠9)";

  it("自動の設定なら、修繕の演出に「装備をリクエストしました」が出て、続けて装備の演出が出る", async () => {
    const s = await repair("auto");
    expect(await readScenes(s)).toEqual([`修繕！ ${requested}`, expect.stringMatching(/^装備！ → /)]);
  });

  it("自分で選ぶ設定でも、選び直す前に、同じ演出が出る", async () => {
    const s = await repair("manual");
    expect(s.request().source).toMatchObject({ type: "ZONE_TOP_SELECTION", reason: "CARD_REMOVED" });
    expect(await readScenes(s)).toEqual([`修繕 ${requested}`, expect.stringMatching(/^装備！ → /)]);
  });
});

describe("アニメーションモードで、転生召喚をした", () => {
  useStoppedClock();
  afterEach(() => void vi.unstubAllGlobals());
  const reanimator = { componentId: "character.reanimator", cards: ["SJ", "H5"].map(card), state: "charge" as const, face: "up" as const };

  it("♠4 を対象にして ♠9 を選ぶと、選び直しの前に、「転生召喚」の演出が出て、2つの動きが分かる", async () => {
    const s = await openScene({ field: [soldier("S4"), reanimator], grave: ["D3", "S9", "C7"].map(card) });
    await s.call(() => s.root.findByType(MobileHeaderMenu).props.onSelectAnimeMode!(true));
    await s.play("action.reincarnationSummon");
    await pick(s, "9");
    expect(s.request().source).toMatchObject({ type: "ZONE_TOP_SELECTION", reason: "CARD_REMOVED" });
    expect(await readScenes(s)).toEqual(["転生召喚 Player A の 一般兵 ♠4 が墓地へ Player A の 一般兵 ♠9 が墓地から場に出ました"]);
  });

  it.each([
    { top: "♡5", rank: "5", reason: "CARD_REMOVED" },
    { top: "♠J", rank: "J", reason: "TOP_REMOVED" }, // 再生で取り出すのが、一番上のカード
  ])("リアニメーターを対象にして、墓地の一番上を $top にし、誘発した再生を、世代交代より先に選んだとき：♣7 が場に出た後と、♠J が切札に戻った後に、一番上を選ぶ前に、それぞれの演出が出る。選んだ後に、同じ演出をくり返さない", async ({ rank, reason }) => {
    const s = await openScene({ field: [reanimator], grave: ["S9", "C7"].map(card) });
    await s.call(() => s.root.findByType(MobileHeaderMenu).props.onSelectAnimeMode!(true));
    await s.play("action.reincarnationSummon");
    await pick(s, "7");
    expect((await readScenes(s)).filter((text) => text.startsWith("墓地から取り出した"))).toEqual([]); // まだ、♠J と ♡5 が墓地へ移っただけ
    await pick(s, rank); // 一緒に墓地へ移った2枚から、一番上を選ぶ
    expect(await readScenes(s)).toEqual(["転生召喚 Player A の 一般兵 ♣7 が墓地から場に出ました"]);
    await s.send(0); // ♣7 を取り出した後の、一番上の選び直し
    expect(s.request().source.type).toBe("TRIGGER_ORDER");
    await readScenes(s);
    await pick(s, "リアニメーター再生");
    expect(s.request().source).toMatchObject({ type: "ZONE_TOP_SELECTION", reason });
    expect(await readScenes(s)).toEqual([expect.stringMatching(/^リアニメーター再生 Player A の リアニメーター ♠J が墓地から表切札として置かれました$/)]);
    await s.send(0);
    expect((await readScenes(s)).filter((text) => text.startsWith("リアニメーター再生"))).toEqual([]);
  });
});

describe("アニメーションモードで、一番上を選び直す前に出る演出は、だれがしたことかが分かる", () => {
  useStoppedClock();
  afterEach(() => void vi.unstubAllGlobals());

  /** 今出ている演出の、題、名札、どちらの側の色と向きか（下の人から見て） */
  const shown = (s: Scene) => {
    const cutIn = s.root.findByProps({ "data-testid": "anime-cutin" });
    const text = (name: string) => cutIn.findAll((n) => n.type === "span" && n.props.className === name).map(textOf).join();
    const sides = String(cutIn.props.className).split(" ").filter((name) => /^bp-cutin-(own|foe)$/.test(name));
    return { title: text("bp-cutin-title"), actor: text("bp-cutin-actor"), sides, bottom: s.root.findByType(AnimeCutIn).props.bottomPlayer };
  };
  const caster = (action: string) =>
    action === "action.repair"
      ? { trumps: [{ card: card("D8"), face: "up" as const }], field: [soldier("S4")], grave: ["S9", "S2", "DQ", "C7"].map(card) }
      : { field: [soldier("S4"), { componentId: "character.reanimator", cards: ["SJ", "H5"].map(card), state: "charge" as const, face: "up" as const }], grave: ["D3", "S9", "C7"].map(card) };

  it.each([
    { title: "転生召喚", action: "action.reincarnationSummon", by: "p1", name: "Player A" },
    { title: "転生召喚", action: "action.reincarnationSummon", by: "p2", name: "Player B" },
    { title: "修繕", action: "action.repair", by: "p1", name: "Player A" },
  ])("$title：$name がしたとき", async ({ title, action, by, name }) => {
    const s = by === "p1" ? await openScene(caster(action)) : await openScene({}, caster(action));
    await s.call(() => s.root.findByType(MobileHeaderMenu).props.onSelectAnimeMode!(true));
    if (by === "p2") {
      await s.play("action.end"); // 相手のエンドに応じて使う
      await s.pass();
      await s.handOver();
    }
    await s.play(action);
    await readScenes(s);
    await pick(s, "9");
    expect(s.request()).toMatchObject({ playerId: by, source: { type: "ZONE_TOP_SELECTION", reason: "CARD_REMOVED" } });
    expect(shown(s)).toEqual({ title, actor: name, sides: ["bp-cutin-own"], bottom: by });
  });

  it("相手のエンドに応じてリセットをしたときも、一番上を選ぶ前に、墓地へ移ったものが全部出る", async () => {
    const s = await openScene({ field: [soldier("S4")], hand: ["C3", "D4", "D5"].map(card) }, { trumps: [{ card: card("C8"), face: "up" }], field: [soldier("S9"), bulwark("H2")] });
    await s.call(() => s.root.findByType(MobileHeaderMenu).props.onSelectAnimeMode!(true));
    await s.play("action.end");
    await s.pass();
    await s.handOver();
    await s.play("action.reset");
    await s.handOver();
    await s.send(s.request().catalog.effectSelections.findIndex((e) => e.selectedValues?.length === 2)); // Player A が、手札を2枚捨てる
    await readScenes(s);
    await s.send(0); // 捨てた2枚から、一番上を選ぶ。続けて、♣8 と、両方の場のキャラクターが墓地へ移る
    await s.handOver();
    expect(s.request().source).toMatchObject({ type: "ZONE_TOP_SELECTION", reason: "MULTI_CARD_GRAVE_MOVE" });
    const [scene] = await readScenes(s);
    for (const moved of ["Player B の リセット ♣8 が墓地へ", "Player A の 一般兵 ♠4 が墓地へ", "Player B の 一般兵 ♠9 が墓地へ", "Player B の 防壁① が墓地へ"]) expect(scene).toContain(moved);
  });
});

describe("AI の席が、蘇生で、墓地の一番上でない ♠9 を場に出した", () => {
  /** 蘇生をして、♠9 を選び、ほかはパスする AI */
  const reviver: DecisionPolicy = {
    descriptor: { kind: "scripted", policyVersion: 1 },
    choose: (request) => {
      const { source, catalog, patterns, decisionId, stateVersion } = request;
      const revive = findPattern(request, { action: "action.resurrection" });
      const index = source.type === "EFFECT_RESOLUTION" ? catalog.effectSelections.findIndex((e) => e.summary!.includes("9")) : revive >= 0 ? revive : patterns.findIndex((p) => p.kind === "PASS");
      return { decisionId, stateVersion, selectedPatternRef: index };
    },
  };
  const start = () => {
    const b = pairBoard({ trumps: ["S5"], field: ["-H2"] });
    setGrave(b.me, "C7", "S9", "D4");
    return { ...b, request: refresh(b.session) };
  };
  const play = async () => {
    const b = start();
    const seats = { [b.myKey]: { kind: "POLICY", policyId: "firstLegal" }, [b.foeKey]: { kind: "HUMAN" } } as any;
    // 人（相手）がパスするまでと、パスした後
    const before = await advanceAutomatedDecisions(b.session, { type: "WAITING_FOR_DECISION", request: b.request }, seats, { [b.myKey]: withDefaultChoices(reviver) }, { viewerPlayerId: b.foeKey });
    if (before.status !== "STOPPED" || before.step.type !== "WAITING_FOR_DECISION") throw new Error("人の番で止まらない");
    const { decisionId, stateVersion, patterns } = before.step.request;
    const passed = { decisionId, stateVersion, selectedPatternRef: patterns.findIndex((p) => p.kind === "PASS") };
    const after = await advanceAutomatedDecisions(b.session, b.session.submitDecision(passed), seats, { [b.myKey]: withDefaultChoices(reviver) }, { viewerPlayerId: b.foeKey });
    return { ...b, before, passed, after };
  };

  it("相手の画面の知らせは1つで、何が場に出たかが分かる。一番上は、そのまま", async () => {
    const { me, after } = await play();
    expect([fieldOf(me).includes("S9"), me.grave.map(code).includes("C7")]).toEqual([true, true]);
    const notices = after.records.map((r) => ActionFeedbackComposer.compose(r.generatedEvents).map((f) => `${f.mainText} ${f.subText}`));
    expect(notices.flat().filter((text) => text.includes("蘇生") || text.includes("場に出ました"))).toEqual([`${me.name}「蘇生」 → ${me.name} の 一般兵 ♠9 が墓地から場に出ました`]);
  });

  it("画面に出さなかった答えも、対戦の履歴に順番どおり残り、同じ盤面から1つずつ入れると、同じ対戦になる", async () => {
    const { session, before, passed, after } = await play();
    const [first, second] = [before, after].map(({ records }) => createAutomatedDecisionTranscriptEntries(1, records).entries);
    expect(second.map((e) => e.actor)).toEqual(Array(after.records.length + 1).fill("policy")); // 1つ多いのが、選び直し。答えたのは AI
    const again = start();
    for (const { selectedPatternRef } of [...first.map((e) => e.response), passed, ...second.map((e) => e.response)]) submit(again.session, selectedPatternRef);
    expect([fieldOf(again.me), graveTop(again.me)]).toEqual([fieldOf(session.state.players[again.myKey]), graveTop(session.state.players[again.myKey])]);
    expect(again.session.state.stateVersion).toBe(session.state.stateVersion);
  });
});
