/**
 * シナリオの切札（#734 段2の順8）。
 * 決めごとは docs/work7a_extra_frame_implementation_plan.md の「シナリオの切札」と 4.2。
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  normalizeScenarioDefinitionV1,
  parseScenarioDefinitionV1,
  ScenarioCardRefV1,
  ScenarioDefinitionV1,
  ScenarioPlayerV1,
  ScenarioTrumpV1,
} from "../../domain/scenario/ScenarioTypes";
import { iterateZoneCards } from "../../domain/rules/PlayerZones";
import { prepareScenarioMatchAttempt } from "../../engine/playtest/ScenarioMatchCoordinator";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";
import { ScenarioAuthoringResolver } from "../../engine/scenario/ScenarioAuthoringResolver";
import { ScenarioCompiler } from "../../engine/scenario/ScenarioCompiler";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { resolveTrumpComponent } from "../../engine/rules/trumpUtils";
import {
  decodeScenarioDefinitionV1FromUrlParam,
  encodeScenarioDefinitionV1ToLegacyUrlParam,
  encodeScenarioDefinitionV1ToUrlParam,
} from "../../ui/scenario/ScenarioShareUrl";
import { addTrumps } from "../fixtures/extraOpening/moreTrumps";
import sharedBeforeTrumps from "../fixtures/scenario/sharedBeforeTrumps.json";
import { act, extraRules, passAll, settle, submit, waiting } from "../rules-vnext/extraGame";

const catalog = loadRegulationCatalogForBrowser();
const fullRulePackage = loadRulePackageForBrowser();

const card = (code: string): ScenarioCardRefV1 => ({ suit: code[0] as any, rank: code.slice(1) });
/** 例: "SA"（表の♠A）、"-C9"（伏せた♣9） */
const trump = (spec: string): ScenarioTrumpV1 => ({ card: card(spec.replace("-", "")), face: spec.startsWith("-") ? "down" : "up" });
/** 例: "H8" は兵士、"-H2" は防壁 */
const unit = (spec: string) => ({
  componentId: spec.startsWith("-") ? "character.bulwark" : "character.soldier",
  cards: [card(spec.replace("-", ""))],
  state: "charge" as const,
  face: spec.startsWith("-") ? ("down" as const) : ("up" as const),
});

interface Side { trumps?: string[]; hand?: string[]; field?: string[]; grave?: string[] }
const player = ({ trumps = [], hand = [], field = [], grave = [] }: Side): ScenarioPlayerV1 => ({
  hand: hand.map(card),
  field: field.map(unit),
  grave: grave.map(card),
  trumps: trumps.map(trump),
});
const define = (p1: Side, p2: Side = {}, environmentId = "official:mast-extra"): ScenarioDefinitionV1 => ({
  version: 1, environmentId, seed: 734, turnPlayer: "p1", chancePlayer: "p1", turnCount: 3,
  players: { p1: player(p1), p2: player(p2) },
});
const compile = (definition: ScenarioDefinitionV1) =>
  ScenarioCompiler.compile(definition, catalog, fullRulePackage, { allowUnimplemented: true });
const start = (definition: ScenarioDefinitionV1) => {
  const outcome = compile(definition);
  if (outcome.type !== "READY") throw new Error(JSON.stringify(outcome.errors));
  return outcome;
};
const errorsOf = (definition: ScenarioDefinitionV1) => {
  const outcome = compile(definition);
  return outcome.type === "READY" ? [] : outcome.errors.map(({ code, path, message }) => `${code} ${path} ${message}`);
};
const codeOf = (c: any) => `${c.suit}${c.rank}`;
const BOTH: [Side, Side] = [{ trumps: ["SA", "-C9"] }, { trumps: ["C9", "-SA"] }];

describe("切札を、どちらのプレイヤーにも、表でも裏でも置ける", () => {
  it("置いた切札が、その表裏で切札の置き場に並ぶ。デッキ1つ分がそろう", () => {
    const { state } = start(define(...BOTH));
    const seen = (key: "p1" | "p2") => state.players[key].trumps.map((u: any) => `${u.face} ${u.cards.map(codeOf)}`);
    expect(seen("p1")).toEqual(["up SA", "down C9"]);
    expect(seen("p2")).toEqual(["up C9", "down SA"]);
    for (const key of ["p1", "p2"]) {
      const cards = [...iterateZoneCards(state.players[key])].map(({ card: c }) => c.id);
      expect([cards.length, new Set(cards).size]).toEqual([54, 54]);
    }
  });

  it("0枚でも1枚でも置ける。どのプレイヤーかで、枚数が違ってもよい", () => {
    const { state } = start(define({}, { trumps: ["-SA"] }));
    expect([state.players.p1.trumps.length, state.players.p2.trumps.length]).toEqual([0, 1]);
  });

  it.each([
    ["表と裏", ...BOTH],
    ["どちらも伏せたまま", { trumps: ["-SA", "-C9"] }, { trumps: ["-SA", "-C9"] }],
    ["切札も兵士もない", {}, {}],
  ])("途中の盤面なので、始め方の判断（兵士と切札を表にする選択）は出ない：%s", (_, p1, p2) => {
    const { session, state } = start(define(p1, p2));
    expect(state).not.toHaveProperty("pendingOpening");
    const faces = (key: "p1" | "p2") => session.state.players[key].trumps.map((u: any) => u.face);
    const before = [faces("p1"), faces("p2")];
    // 最初の判断は、いきなりターンプレイヤーのアクション。何手か進めても、始め方の判断は出ない
    expect(waiting(session)).toMatchObject({ source: { type: "ACTION_REQUEST" }, playerId: "p1" });
    const sources = new Set<string>();
    for (let i = 0; i < 8 && session.advance().type !== "FINISHED"; i++) {
      const request = waiting(session);
      sources.add(request.source.type);
      submit(session, Math.max(0, request.patterns.findIndex((p) => p.kind === "PASS")));
    }
    expect([...sources]).not.toContain("SETUP_SELECTION");
    expect([faces("p1"), faces("p2")]).toEqual(before);
  });

  it("相手の裏切札の中身は、観測にも ID にも入らない", () => {
    const { session } = start(define({ trumps: ["-SA"] }, { trumps: ["-C9"] }));
    const { state } = session;
    const seenBy = (viewer: "p1" | "p2") => JSON.stringify(ObservationFactory.createObservation(state, viewer, { components: extraRules.components })
      .players.find((p) => p.playerId !== viewer)!.trumps);
    expect(seenBy("p1")).not.toMatch(/C9|♣|要塞|fortress|club/i);
    expect(seenBy("p2")).not.toMatch(/SA|♠|革命|revolution|spade/i);
    // ID は、相手に渡ることがある
    expect([state.players.p1.trumps[0].unitId, state.players.p2.trumps[0].unitId]).toEqual(["trump-p1-1", "trump-p2-1"]);
  });
});

describe("置けない切札は、わけを出して止める", () => {
  it("切札のないフレームには置けない", () => {
    expect(errorsOf(define({ trumps: ["SA"] }, {}, "official:mast-strategy"))).toEqual([
      'INVALID_ZONE_CONFIG players.p1.trumps レギュレーション "mast-strategy" のフレーム "strategy" には切札が存在しないため、trumps を指定することはできません。',
    ]);
  });

  it("枚数は、フレームが決める枚数（trumpCount）まで", () => {
    expect(errorsOf(define({ trumps: ["SA", "C9", "-H2"] }))).toEqual([
      "INVALID_ZONE_CONFIG players.p1.trumps 切札は 2 枚までです (指定: 3枚)。",
    ]);
  });

  it("未割当の切札（#672）がないフレームでは、表にしても切札にならない札は、伏せていても置けない", () => {
    const extra = catalog.frames.get("extra")!;
    const frames = new Map([...catalog.frames, ["extra", { ...extra, components: extra.components!.filter((id) => id !== "trump.unassignedTrump") }]]);
    const outcome = ScenarioCompiler.compile(define({ trumps: ["-S6"] }), { ...catalog, frames }, fullRulePackage, { allowUnimplemented: true });
    expect(outcome.type === "VALIDATION_ERROR" && outcome.errors.map((e) => `${e.code} ${e.path} ${e.message}`)).toEqual([
      "UNSUPPORTED_COMPONENT players.p1.trumps[0] ♠6 は切札として使えません (このフレームに、当てはまる切札がありません)。",
    ]);
  });

  it.each([
    ["切札どうし", { trumps: ["SA", "-SA"] }, "players.p1.trumps[1].card"],
    ["手札", { trumps: ["SA"], hand: ["SA"] }, "players.p1.hand[0]"],
    ["場", { trumps: ["C9"], field: ["C9"] }, "players.p1.field[0].cards[0]"],
    ["墓地", { trumps: ["C9"], grave: ["C9"] }, "players.p1.grave[0]"],
  ])("同じカードを2か所に置けない：%s", (_, side, path) => {
    const errors = errorsOf(define(side));
    expect(errors[0]).toContain(`DUPLICATE_CARD ${path} `);
    expect(errors.filter((e) => e.startsWith("DUPLICATE_CARD"))).toHaveLength(1);
  });

  it("同じカードでも、相手の切札となら重ならない（デッキは1人に1つ）", () => {
    expect(errorsOf(define({ trumps: ["SA"], hand: ["C9"] }, { trumps: ["C9"], hand: ["SA"] }))).toEqual([]);
  });

  it("足りない札の補完は、切札にした札を避ける。同じ札を2か所に置いたら、わけを出す", () => {
    const resolve = (p1: any) => ScenarioAuthoringResolver.resolve(
      { environmentId: "official:mast-extra", seed: 5, turnPlayer: "p1", chancePlayer: "p1", players: { p1, p2: {} } },
      catalog, { allowUnimplemented: true }
    );
    const trumps = [trump("SA"), trump("-C9")];
    const ok = resolve({ trumps, hand: { count: 30 }, life: { count: 5 } });
    if (!ok.success) throw new Error(JSON.stringify(ok.errors));
    expect(ok.definition.players.p1.trumps).toEqual(trumps);
    expect(ok.definition.players.p2).not.toHaveProperty("trumps");
    start(ok.definition); // 札が重なっていれば、ここで止まる

    for (const [p1, path] of [
      [{ trumps, hand: [card("SA")] }, "players.p1.hand[0]"],
      [{ trumps: [...trumps, trump("H2")] }, "players.p1.trumps"],
    ] as const) {
      const result = resolve(p1);
      expect(result.success === false && result.errors.map((e) => e.path)).toEqual([path]);
    }
  });
});

describe("画面の下書きの形が正しくないとき", () => {
  it.each([
    ["配列でない", { card: card("SA"), face: "up" }, "SCHEMA_VIOLATION players.p1.trumps"],
    ["文字", "SA", "SCHEMA_VIOLATION players.p1.trumps"],
    ["中身がない", [null], "INVALID_CARD_REF players.p1.trumps[0].card"],
  ])("%s なら、例外を投げずに、わけを返す", (_, trumps, error) => {
    const draft: any = { environmentId: "official:mast-extra", seed: 5, turnPlayer: "p1", chancePlayer: "p1", players: { p1: { trumps }, p2: {} } };
    const result = ScenarioAuthoringResolver.resolve(draft, catalog, { allowUnimplemented: true });
    expect(result.success === false && result.errors.map(({ code, path }) => `${code} ${path}`)).toEqual([error]);
  });
});

describe("定義の書き方", () => {
  const withTrumps = (trumps: unknown) => {
    const definition: any = define({});
    definition.players.p1.trumps = trumps;
    const result = parseScenarioDefinitionV1(definition);
    return (result.errors ?? []).map(({ code, path }) => `${code} ${path}`);
  };

  it.each([
    ["配列でない", { card: card("SA"), face: "up" }, "SCHEMA_VIOLATION players.p1.trumps"],
    ["切札がオブジェクトでない", ["SA"], "SCHEMA_VIOLATION players.p1.trumps[0]"],
    ["何の切札かを ID で書いた", [{ ...trump("SA"), componentId: "trump.revolution" }], "SCHEMA_VIOLATION players.p1.trumps[0].componentId"],
    ["表裏がない", [{ card: card("SA") }], "INVALID_UNIT_FACE players.p1.trumps[0].face"],
    ["カードがない", [{ face: "up" }], "INVALID_CARD_REF players.p1.trumps[0].card"],
  ])("%s なら、読まない", (_, trumps, error) => {
    expect(withTrumps(trumps)).toEqual([error]);
  });

  it("切札を書いていなければ、正規化の結果は前と同じ。空の一覧も、書いていないのと同じ", () => {
    const { trumps: _p1, ...p1 } = player({ hand: ["S2"] });
    const { trumps: _p2, ...p2 } = player({});
    const old: ScenarioDefinitionV1 = { ...define({}), players: { p1, p2 } };
    const normalized = normalizeScenarioDefinitionV1(old);
    expect(JSON.stringify(normalized)).not.toContain("trumps");
    expect(normalizeScenarioDefinitionV1({ ...old, players: { p1: { ...p1, trumps: [] }, p2 } })).toEqual(normalized);
  });

  it.each([
    ["圧縮した形", encodeScenarioDefinitionV1ToUrlParam],
    ["圧縮する前の古い形", encodeScenarioDefinitionV1ToLegacyUrlParam],
  ])("共有 URL で開くと、同じ場面になる（%s）", (_, encode) => {
    const definition = define({ ...BOTH[0], hand: ["DQ"] }, { ...BOTH[1], field: ["-H2"] });
    const decoded = decodeScenarioDefinitionV1FromUrlParam(encode(definition));
    if (!decoded.success) throw new Error(JSON.stringify(decoded));
    expect(decoded.definition.version).toBe(1);
    const [before, after] = [start(definition), start(decoded.definition)];
    expect(after.matchId).toBe(before.matchId);
    expect(after.state).toEqual(before.state);
    // 表裏だけが違っても、別の試合になる
    expect(start(define({ ...BOTH[0], hand: ["DQ"] }, { trumps: ["C9", "SA"], field: ["-H2"] })).matchId).not.toBe(before.matchId);
  });
});

/** 切札を置けるようになる前（3aff24630）のコードで作った共有 URL。形式ごとに1つ */
describe("前に作った、切札のない共有 URL", () => {
  it.each(sharedBeforeTrumps)("$matchId：圧縮した形でも古い形でも、同じ盤面と試合の番号になる", ({ matchId, cards, compressed, legacy }) => {
    for (const param of [compressed, legacy]) {
      const decoded = decodeScenarioDefinitionV1FromUrlParam(param);
      if (!decoded.success) throw new Error(JSON.stringify(decoded));
      const outcome = start(decoded.definition);
      const places = [outcome.state.players.p1, outcome.state.players.p2].map((p: any) =>
        [...iterateZoneCards(p)].map((c) => `${c.zone.yaml}:${c.card.id}`)
      );
      expect(outcome.matchId).toBe(matchId);
      expect(createHash("sha256").update(JSON.stringify(places)).digest("hex").slice(0, 16)).toBe(cards);
      // もう一度共有しても、同じ URL になる
      expect(encodeScenarioDefinitionV1ToUrlParam(decoded.definition)).toBe(compressed);
      expect(encodeScenarioDefinitionV1ToLegacyUrlParam(decoded.definition)).toBe(legacy);
    }
  });
});

describe("段が進んで切札が増えたら、フレームの定義を足すだけで置ける", () => {
  it("♠6 を条件にした切札を足すと、未割当の切札ではなく、その切札になる", () => {
    const more = addTrumps(catalog, fullRulePackage);
    const outcome = ScenarioCompiler.compile(define({ trumps: ["S6", "-SA"] }), more.catalog, more.fullRulePackage, { allowUnimplemented: true });
    if (outcome.type !== "READY") throw new Error(JSON.stringify(outcome.errors));
    expect(resolveTrumpComponent(outcome.state.players.p1.trumps[0], outcome.session.rulePackage.components)?.name).toBe("はやて");
  });
});

describe("置いた場面から、切札の6つのアクションが使える", () => {
  const begin = (p1: Side, p2: Side = {}) => {
    const { session } = start(define(p1, p2));
    return { session, me: session.state.players.p1, foe: session.state.players.p2 };
  };
  const faces = (p: any) => p.trumps.map((t: any) => t.face);
  const keyOf = (p: any, code: string) => p.hand.find((c: any) => codeOf(c) === code).id;
  const resolved = (session: any, id: string) => session.state.stage.history.filter((r: any) => r.actionId === id);
  /** できるだけ多く選ぶ（アタックは全員、ブロックは1体ずつ全員） */
  const choose = (request: any) => {
    if (request.source.type !== "EFFECT_RESOLUTION") return 0;
    const picks = request.patterns.map((p: any) => request.catalog.effectSelections[p.effectSelectionRef]);
    const size = (e: any) => {
      const blocks = (e?.assignments ?? []).map((a: any) => a.selectedUnitIds.length);
      return blocks.length > 0 ? (Math.max(...blocks) > 1 ? -1 : blocks.reduce((a: number, b: number) => a + b)) : e?.selectedValues?.length ?? 0;
    };
    const sizes = picks.map(size);
    return sizes.indexOf(Math.max(...sizes));
  };

  it("クイックオープン：クローズされた後のような裏切札が、表になる", () => {
    const { session, me } = begin({ trumps: ["-SA"], hand: ["H2", "H3"] });
    act(session, { action: "action.quickOpen" });
    settle(session);
    expect(faces(me)).toEqual(["up"]);
  });

  it("メインオープン：防壁2体と1点を払って、表になる", () => {
    const { session, me } = begin({ trumps: ["-C9"], field: ["-H2", "-H3"] });
    act(session, { action: "action.open" });
    settle(session);
    expect(faces(me)).toEqual(["up"]);
    expect(me.field.map((u: any) => u.state)).toEqual(["drive", "drive"]);
  });

  it("クローズ：表の切札が裏になり、そのターンは表に戻せない。ターンが終わった場面を置けば、また表にできる", () => {
    const { session, me, foe } = begin({ hand: ["DQ", "H2"] }, { trumps: ["C9"], hand: ["H2", "H3"] });
    act(session, { action: "action.close", key: keyOf(me, "DQ"), target: foe.trumps[0].unitId });
    passAll(session);
    expect(faces(foe)).toEqual(["down"]);
    expect(me.fog).toHaveLength(1);

    const next = begin({ trumps: ["-C9"], hand: ["H2", "H3"] }, { grave: ["DQ"] });
    act(next.session, { action: "action.quickOpen" });
    settle(next.session);
    expect(faces(next.me)).toEqual(["up"]);
  });

  it("切札破壊：同じカードを出すと、切札は持ち主の墓地に行く。違うカードなら、何も起きない", () => {
    for (const [key, left] of [["C9", 0], ["S9", 1]] as const) {
      const { session, me, foe } = begin({ hand: [key], field: ["-H2"] }, { trumps: ["C9"] });
      act(session, { action: "action.trumpDestroy", key: keyOf(me, key), target: foe.trumps[0].unitId });
      passAll(session);
      expect(foe.trumps).toHaveLength(left);
      expect(foe.grave.flatMap((g: any) => g.cards).map(codeOf)).toEqual(left ? [] : ["C9"]);
    }
  });

  it("革命ドロー：ブロックされなかった兵士1体につき1枚引く", () => {
    const { session, me } = begin({ trumps: ["SA"], field: ["H5", "H6"] });
    act(session, { action: "action.attack" });
    passAll(session, choose);
    expect(resolved(session, "action.revolutionDraw")).toHaveLength(2);
    expect(me.hand).toHaveLength(2);
  });

  it("反撃：ブロックした防壁が墓地に行くと、アタックした側に2点", () => {
    const { session, me } = begin({ field: ["H8"] }, { trumps: ["C9"], field: ["-H2"] });
    const life = me.life.length;
    act(session, { action: "action.attack" });
    passAll(session, choose);
    expect(resolved(session, "action.counterattack")).toHaveLength(1);
    expect(me.life).toHaveLength(life - 2);
  });

  it("裏の切札では、どちらも誘発しない", () => {
    const { session, me } = begin({ trumps: ["-SA"], field: ["H5", "H6"] }, { trumps: ["-C9"], field: ["-H2"] });
    const life = me.life.length;
    act(session, { action: "action.attack" });
    passAll(session, choose);
    expect(session.state.stage.history.some((r: any) => /revolutionDraw|counterattack/.test(r.actionId))).toBe(false);
    expect([me.life.length, me.hand.length]).toEqual([life, 0]);
  });
});

describe("人対 AI", () => {
  it.each(["firstLegal", "playtestConservative"] as const)("切札を置いた場面から始まり、AI（%s）が相手の席で動ける", (policyId) => {
    const result = prepareScenarioMatchAttempt({
      definition: { ...define({ ...BOTH[0], hand: ["H2", "H3"] }, { ...BOTH[1], hand: ["DQ", "H4", "H5"], field: ["H6", "-H7"] }), turnPlayer: "p2", chancePlayer: "p2" },
      catalog, fullRulePackage, mode: "humanVsAi", humanSeat: "p1", policyId, allowUnimplemented: true,
    });
    if (result.status !== "READY") throw new Error(result.error);
    const { session, policies } = result.prepared;
    let aiMoves = 0;
    for (let i = 0; i < 60; i++) {
      const step = session.advance();
      if (step.type === "FINISHED") break;
      const request = waiting(session);
      if (request.playerId === "p1") submit(session, Math.max(0, request.patterns.findIndex((p) => p.kind === "PASS")));
      else {
        session.submitDecision(policies.p2.choose(request) as any);
        aiMoves++;
      }
    }
    expect(aiMoves).toBeGreaterThan(5);
  });
});
