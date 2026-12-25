/**
 * リクエストを無効にする切札 ♢4 相殺・♡4 休戦・♣10 悪あがき と、♢J のカウンター策士召喚（#757）。
 *
 * 公式の文は tools/actionlist/original/act-frame.yaml の reckoning・retreat・lastDitch・counterSummonStrategist と、切札 d4・h4・c10・dJ。
 * 無効にする処理は、作者の答え（#673、docs/work7a_extra_frame_rule_questions.md の Q-005）：ステージから取り除き、効果は行わない。キーカードは持ち主の墓地に移す。
 * カードの数字は source/common/common.rst「トランプの数字」（J・Q・K は 11・12・13、Joker は 0）、勝敗は source/core/core.rst の [8]。
 */
import { describe, expect, it } from "vitest";
import { loadOfficialDefinitions } from "../../cli/support/officialYamlParity";
import { GameSession } from "../../engine/session/GameSession";
import { act, Board, canPlay, code, codes, extraRules, fieldOf, pass, passAll, play, refresh, resolved, saveAndLoad, setGrave, settle, Side, submit, unitOf, waiting } from "./extraGame";
import { choices, choose, expectSameCards, graveTop, pairBoard, passToChoice, stage, trumpsOf } from "./extraPairs";

const definition = (id: string): any => extraRules.actions.find((a) => a.id === `action.${id}`);
const isSame = (text: string) => text.replace(/\s+/g, "");
const lastOf = (session: GameSession, id: string) => resolved(session, `action.${id}`).at(-1);
/** 今、だれに、墓地の一番上を聞いているか。聞いていなければ undefined */
const askedTop = (session: GameSession) => { const { source, playerId } = waiting(session); return source.type === "ZONE_TOP_SELECTION" ? playerId : undefined; };

/** 今の番の人（me）が1つリクエストして、相手（foe）が答える番まで進める */
const asked = (mine: Side, theirs: Side, action: string, keys: string[], target?: (b: Board) => string): Board => {
  const b = pairBoard(mine, theirs);
  setGrave(b.me);
  setGrave(b.foe);
  refresh(b.session);
  play(b.session, b.me, `action.${action}`, keys, target?.(b));
  pass(b.session);
  expect(waiting(b.session).playerId).toBe(b.foeKey);
  return b;
};
/** ♠5 に、数字が rank のアップをリクエストしたところ */
const upAsked = (theirs: Side, rank = "3", mine: Side = {}) =>
  asked({ field: ["S5", ...(mine.field ?? [])], hand: [`H${rank}`, "C2", ...(mine.hand ?? [])], trumps: mine.trumps }, theirs, "up", [`H${rank}`], (b) => unitOf(b.me, "S5").unitId);
/** キーカードが2枚のリクエスト（剣の雨 5点など）をしたところ */
const PAIR_KEYS = { swordRain: ["S2", "S3"], force: ["H2", "H3"], recruit: ["D2", "D3"], surprise: ["C2", "C3"] };
const pairAsked = (id: keyof typeof PAIR_KEYS, theirs: Side, mine: Side = {}) =>
  asked({ field: ["-D7", "-D8", ...(mine.field ?? [])], hand: [...PAIR_KEYS[id], ...(mine.hand ?? [])], trumps: mine.trumps }, theirs, id, PAIR_KEYS[id]);

/** アップなど、キーカードのあるリクエストを無効にできる3つ。hand は、相手が使うのに要る手札 */
const KEYED = [
  { title: "相殺", id: "reckoning", trump: "D4", hand: ["C9"], keys: [] },
  { title: "悪あがき", id: "lastDitch", trump: "C10", hand: ["C9"], keys: [] },
  { title: "カウンター策士召喚", id: "counterSummonStrategist", trump: "DJ", hand: ["C8", "D9"], keys: ["C8"] },
] as const;
type Keyed = (typeof KEYED)[number];
const sideOf = ({ trump, hand }: Keyed): Side => ({ trumps: [trump], hand: [...hand] });
/** foe が無効にするアクションをリクエストし、途中の選択を、行動の番が来るまで先頭で進める */
const cancel = (b: Board, { id, keys }: Keyed) => {
  play(b.session, b.foe, `action.${id}`, keys);
  resolveTop(b.session, id);
};
/** id のリクエストが解決し始めるまで、2人がパスする。効果の途中の選択で止まるか、解決が終わるまで。即時のアクションなら、もう終わっている */
const resolveTop = (session: GameSession, id: string) => {
  while (stage(session).at(-1) === id && waiting(session).source.type === "ACTION_REQUEST") pass(session);
};

describe("公式の文と定義", () => {
  const { actFrame }: any = loadOfficialDefinitions();
  const itemsOf = (list: string, items: string): any[] => actFrame[list].flatMap((g: any) => g[items]);

  it.each(["reckoning", "retreat", "lastDitch", "counterSummonStrategist"])("アクション %s", (id) => {
    const official = itemsOf("actList", "acts").find((a) => a.actId === id);
    const mine = definition(id);
    expect([mine.name, mine.ruby, isSame(mine.text.effect)]).toEqual([official.actName, official.ruby, isSame(official.actEffect)]);
  });

  it.each([
    ["d4", ["reckoning"]],
    ["h4", ["retreat"]],
    ["c10", ["lastDitch"]],
    ["dJ", ["summonStrategist", "quickSummonStrategist", "counterSummonStrategist", "strategistPredict", "strategistRevive"]],
  ])("切札 %s：能力はなく、アクションがそろっている", (id, actions) => {
    const official = itemsOf("trumpList", "trumps").find((t) => t.trumpId === id);
    const mine: any = extraRules.components.find((c) => c.id === `trump.${id}`);
    expect([mine.name, mine.ruby, mine.abilities ?? [], mine.text.ability]).toEqual([official.trumpName, official.ruby, [], official.trumpAbility.trim()]);
    expect(mine.actions).toEqual(actions.map((a) => `action.${a}`));
  });

  it("相殺は魔術・即時・クイック、休戦・悪あがきは魔法・即時・クイック、カウンター策士召喚は召喚・通常・クイック", () => {
    const of = (id: string) => { const a = definition(id); return [a.type, a.request.trigger, a.request.speed, a.request.timing, a.cost]; };
    expect(of("reckoning")).toEqual(["sorcery", "direct", "immediate", "quick", "D"]);
    expect(of("retreat")).toEqual(["magic", "direct", "immediate", "quick", undefined]);
    expect(of("lastDitch")).toEqual(["magic", "direct", "immediate", "quick", undefined]);
    expect(of("counterSummonStrategist")).toEqual(["summon", "direct", "normal", "quick", "D"]);
  });
});

describe.each(KEYED.map((k) => [k.title, k] as const))("%s：無効にする処理", (title, k) => {
  it("ステージから取り除き、効果は行わない。キーカードは、リクエストした人の墓地に移る。コストは戻らない", () => {
    const b = upAsked(sideOf(k));
    const before = structuredClone(b.session.state);
    cancel(b, k);
    settle(b.session);
    expect([stage(b.session), b.me.fog, lastOf(b.session, "up").status]).toEqual([[], [], "cancelled"]);
    expect([graveTop(b.me), codes(b.me.grave).sort(), b.me.hand]).toEqual(["H3", ["C2", "H3"], []]);
    expectSameCards(b.session, before);
  });

  it("キーカードが2枚なら、リクエストした人が、墓地の一番上を選ぶ", () => {
    const b = pairAsked("swordRain", sideOf(k), { field: ["S5"] });
    cancel(b, k);
    while (askedTop(b.session) === b.foeKey && stage(b.session).includes("swordRain")) submit(b.session, 0); // 相殺のダメージの分
    expect([askedTop(b.session), choices(b.session)]).toEqual([b.myKey, ["S2", "S3"]]);
    choose(b.session, "S3");
    settle(b.session);
    expect([graveTop(b.me), stage(b.session), fieldOf(b.me)]).toEqual(["S3", [], ["D7", "D8", "S5"]]);
  });

  it.each(Object.keys(PAIR_KEYS) as (keyof typeof PAIR_KEYS)[])("カウンターアクションの対象にならない「%s」も、無効にできる", (id) => {
    const b = pairAsked(id, { ...sideOf(k), hand: [...k.hand, "C10"].filter((c) => c !== k.trump) });
    expect(canPlay(b.session, "action.counter")).toBe(false);
    cancel(b, k);
    settle(b.session);
    expect([stage(b.session), lastOf(b.session, id).status]).toEqual([[], "cancelled"]);
  });

  it("起動条件：自分の表切札にあるときだけ", () => {
    const can = (theirs: string[], mine: string[] = []) => canPlay(upAsked({ ...sideOf(k), trumps: theirs }, "3", { trumps: mine }).session, `action.${k.id}`);
    expect([can([k.trump]), can([`-${k.trump}`]), can([], [k.trump])]).toEqual([true, false, false]);
  });

  it("文に「対戦相手の」とないので、自分のリクエストも無効にできる", () => {
    const b = pairBoard({ trumps: [k.trump], field: ["S5"], hand: ["H3", "C2", ...k.hand] });
    act(b.session, { action: "action.up", key: b.me.hand[0].id, discard: b.me.hand[1].id });
    play(b.session, b.me, `action.${k.id}`, k.keys);
    resolveTop(b.session, k.id);
    settle(b.session);
    expect([lastOf(b.session, "up").status, stage(b.session), b.me.fog]).toEqual(["cancelled", [], []]);
  });

  it("無効になったリクエストを対象にしていたリクエストは、対象を失い、何も起きない", () => {
    // me のアップを、foe がカウンターした後に、foe が自分でアップを無効にする
    const b = upAsked({ ...sideOf(k), hand: [...k.hand, "C7", "D6"] });
    const id = (c: string) => b.foe.hand.find((x: any) => code(x) === c).id;
    act(b.session, { action: "action.counter", key: id("C7"), discard: id("D6") });
    expect(stage(b.session)).toEqual(["up", "counter"]);
    if (k.id === "counterSummonStrategist") play(b.session, b.foe, `action.${k.id}`, k.keys);
    else {
      const { catalog, patterns } = waiting(b.session);
      const up = b.session.state.stage.requests[0].id;
      submit(b.session, patterns.findIndex((p) => p.kind === "ACTION" && catalog.actions[p.actionSelectionRef!].actionId === `action.${k.id}` && catalog.targetSelections[p.targetSelectionRef!].targetRequestId === up));
    }
    resolveTop(b.session, k.id);
    if (k.id === "counterSummonStrategist") choose(b.session, "up");
    settle(b.session);
    expect([stage(b.session), lastOf(b.session, "up").status]).toEqual([["counter"], "cancelled"]);
    passAll(b.session);
    expect([lastOf(b.session, "counter").status, stage(b.session)]).toEqual(["resolved", []]);
  });
});

describe("相殺と悪あがき：対象は、キーカードがあるリクエスト", () => {
  it.each(["reckoning", "lastDitch"])("キーカードのないリクエストと、空のステージでは、選べない（%s）", (id) => {
    const trump = id === "reckoning" ? "D4" : "C10";
    const b = asked({ field: ["S5"] }, { trumps: [trump], hand: ["C9"] }, "attack", []);
    expect([stage(b.session), canPlay(b.session, `action.${id}`)]).toEqual([["attack"], false]);
    expect(canPlay(pairBoard({ trumps: [trump], hand: ["C9"] }).session, `action.${id}`)).toBe(false);
  });

  it.each(["reckoning", "lastDitch"])("キーカードが5枚のリクエスト（R・S・F）も、無効にできる（%s）", (id) => {
    const b = rsfAsked({ trumps: [id === "reckoning" ? "D4" : "C10"], hand: ["C9"] });
    // 1 + 10 + 11 + 12 + 13 = 47。初めのライフでは足りないので、試験のために50枚にする
    const life = [...b.foe.life, ...Array.from({ length: 50 - b.foe.life.length }, (_, i) => ({ id: `more-${i}`, suit: "S", rank: "2", value: 2 }))];
    b.foe.life = life;
    play(b.session, b.foe, `action.${id}`);
    settle(b.session);
    expect([lastOf(b.session, "rsf").status, stage(b.session), 50 - b.foe.life.length]).toEqual(["cancelled", [], id === "reckoning" ? 47 : 0]);
  });

  it.each(["reckoning", "lastDitch"])("ステージの一番上でないリクエストも、選べる（%s）", (id) => {
    const b = pairBoard({ field: ["S5"], hand: ["H3", "H4", "C2", "C3"] }, { trumps: [id === "reckoning" ? "D4" : "C10"], hand: ["C9"] });
    for (const [key, discard] of [["H3", "C2"], ["H4", "C3"]]) act(b.session, { action: "action.up", key: b.me.hand.find((c: any) => code(c) === key).id, discard: b.me.hand.find((c: any) => code(c) === discard).id });
    pass(b.session);
    const [bottom] = b.session.state.stage.requests;
    const { catalog, patterns } = waiting(b.session);
    submit(b.session, patterns.findIndex((p) => p.kind === "ACTION" && catalog.actions[p.actionSelectionRef!].actionId === `action.${id}` && catalog.targetSelections[p.targetSelectionRef!].targetRequestId === bottom.id));
    settle(b.session);
    expect(b.session.state.stage.requests.map((r: any) => code(r.keyCards[0]))).toEqual(["H4"]);
    passAll(b.session);
    expect(b.me.fog.map((f: any) => f.bindings.amount)).toEqual([4]);
  });
});

const RSF = ["HA", "H10", "HJ", "HQ", "HK"];
const rsfAsked = (theirs: Side) => asked({ field: ["-D7", "-D8"], hand: RSF }, theirs, "rsf", RSF, undefined);

describe("相殺：1. 対象のリクエストのキーカードの数字の合計値分ダメージを受ける。2. 対象のリクエストを無効にする", () => {
  const theirs: Side = { trumps: ["D4"], hand: ["C9"] };
  const lossOf = (b: Board) => {
    const life = b.foe.life.length;
    play(b.session, b.foe, "action.reckoning");
    settle(b.session);
    return life - b.foe.life.length;
  };

  it("1枚ならその数字、2枚なら合計", () => {
    expect([lossOf(upAsked(theirs, "3")), lossOf(upAsked(theirs, "10")), lossOf(pairAsked("swordRain", theirs))]).toEqual([3, 10, 5]);
  });

  it.each([["K", "summonHero", "SK", ["-D7", "-D8"], 13], ["A", "summonAce", "SA", ["-D7"], 1], ["Joker", "summonMagician", "JJoker", ["-D7"], 0]] as const)(
    "%s のキーカード（J・Q・K は 11・12・13、A は 1、Joker は 0。common.rst）", (_, action, key, field, points) => {
      const b = asked({ field: [...field], hand: [key, "C2"] }, theirs, action, [key]);
      expect([lossOf(b), lastOf(b.session, action).status, stage(b.session)]).toEqual([points, "cancelled", []]);
    });

  it("ダメージが先。墓地の一番上を選んでいる間は、まだステージにある", () => {
    const b = pairAsked("swordRain", theirs, { field: ["S5"] });
    play(b.session, b.foe, "action.reckoning");
    expect([askedTop(b.session), choices(b.session).length, stage(b.session)]).toEqual([b.foeKey, 5, ["swordRain"]]);
    submit(b.session, 0);
    expect([askedTop(b.session), stage(b.session)]).toEqual([b.myKey, []]);
    submit(b.session, 0);
    expect([waiting(b.session).source.type, fieldOf(b.me)]).toEqual(["ACTION_REQUEST", ["D7", "D8", "S5"]]);
  });

  it("ダメージでライフが0になっても、続けて無効にする。その後の勝敗判定で負ける", () => {
    const b = upAsked(theirs, "5");
    b.me.life.push(...b.foe.life.splice(3));
    play(b.session, b.foe, "action.reckoning");
    while (b.session.advance().type === "WAITING_FOR_DECISION" && waiting(b.session).source.type !== "ACTION_REQUEST") submit(b.session, 0);
    expect(b.session.advance()).toMatchObject({ type: "FINISHED" });
    expect([b.foe.life.length, lastOf(b.session, "up").status, (b.session.advance() as any).result?.winner ?? (b.session.advance() as any).winner]).toEqual([0, "cancelled", b.myKey]);
  });

  it("要塞が止めるのは、対戦相手のアクションのダメージだけ。♠のリクエストを相殺しても、自分のダメージは受ける", () => {
    const b = pairAsked("swordRain", { trumps: ["D4", "C9"], hand: ["C8"], field: ["C7"] });
    expect(lossOf(b)).toBe(5);
  });
});

describe("休戦：1. アタックを無効にする。2. ♡4 を裏向きにする。3. 自分の場のキャラクターを全てチャージ状態にする", () => {
  const theirs = (more: Side = {}): Side => ({ trumps: ["H4"], field: ["C7", "-C8", "D9"], ...more });
  const start = (mine: Side = {}, more: Side = {}) => {
    const b = pairBoard({ field: ["S5", "S6"], hand: ["H3", "C2"], ...mine }, theirs(more));
    for (const u of b.foe.field) u.state = "drive";
    refresh(b.session);
    act(b.session, { action: "action.attack" });
    pass(b.session);
    return b;
  };
  const statesOf = (player: any) => player.field.map((u: any) => u.state);

  it("アタックがステージからなくなり、アタッカーは選ばれない。♡4 は裏、兵士も防壁もチャージ状態になる", () => {
    const b = start();
    b.me.field[1].state = "drive";
    refresh(b.session);
    const before = structuredClone(b.session.state);
    act(b.session, { action: "action.retreat" });
    expect([waiting(b.session).source.type, stage(b.session), lastOf(b.session, "attack").status]).toEqual(["ACTION_REQUEST", [], "cancelled"]);
    expect([trumpsOf(b.foe), statesOf(b.foe)]).toEqual([["-H4"], ["charge", "charge", "charge"]]);
    expect([statesOf(b.me), b.me.field.some((u: any) => u.battle?.role)]).toEqual([["charge", "drive"], false]); // 相手の場は変わらない
    expectSameCards(b.session, before);
  });

  it("対象は、アタックのリクエストだけ。起動条件は、自分の表切札にあるときだけ", () => {
    expect(canPlay(upAsked({ trumps: ["H4"] }).session, "action.retreat")).toBe(false);
    expect(canPlay(start().session, "action.retreat")).toBe(true);
    expect(canPlay(start({}, { trumps: ["-H4"] }).session, "action.retreat")).toBe(false);
    expect(canPlay(start({ trumps: ["H4"] }, { trumps: [] }).session, "action.retreat")).toBe(false);
  });

  it("アタックが解決して、アタッカーが決まった後は、選べない", () => {
    const b = start();
    pass(b.session);
    passToChoice(b.session);
    submit(b.session, waiting(b.session).patterns.length - 1);
    for (let i = 0; i < 10 && waiting(b.session).playerId !== b.foeKey; i++) waiting(b.session).source.type === "ACTION_REQUEST" ? pass(b.session) : submit(b.session, 0);
    expect(canPlay(b.session, "action.retreat")).toBe(false);
  });

  it("喪失は止めない（Q-014：止めるのは、チャージアクションの効果だけ）", () => {
    const b = start({ trumps: ["D5"] });
    act(b.session, { action: "action.retreat" });
    expect(statesOf(b.foe)).toEqual(["charge", "charge", "charge"]);
  });

  it("裏になった ♡4 のほかの切札は、そのまま。自分の場にだれもいなくても、無効にできる", () => {
    const b = start({}, { trumps: ["C9", "H4"], field: [] });
    act(b.session, { action: "action.retreat" });
    expect([trumpsOf(b.foe), stage(b.session)]).toEqual([["C9", "-H4"], []]);
  });

  it("自分のアタックにも使える（文に「対戦相手の」とない）", () => {
    const b = pairBoard({ trumps: ["H4"], field: ["S5"] });
    act(b.session, { action: "action.attack" });
    act(b.session, { action: "action.retreat" });
    expect([stage(b.session), trumpsOf(b.me), canPlay(b.session, "action.end")]).toEqual([[], ["-H4"], true]);
  });
});

describe("悪あがき：1. 対象のリクエストを無効にする。2. 手札を全て捨てる。手札がない場合、自分の切札♣10を墓地に移す", () => {
  it("手札を全部、同時に捨てる（一番上を、捨てた人が1回だけ選ぶ）。♣10 は表のまま残る", () => {
    const b = upAsked({ trumps: ["C10"], hand: ["C9", "D9", "S9"] });
    play(b.session, b.foe, "action.lastDitch");
    expect([askedTop(b.session), choices(b.session).sort(), lastOf(b.session, "up").status]).toEqual([b.foeKey, ["C9", "D9", "S9"], "cancelled"]);
    choose(b.session, "D9");
    expect([waiting(b.session).source.type, graveTop(b.foe), b.foe.hand, trumpsOf(b.foe)]).toEqual(["ACTION_REQUEST", "D9", [], ["C10"]]);
  });

  it("手札が1枚でも捨てる。♣10 は残る", () => {
    const b = upAsked({ trumps: ["C10"], hand: ["C9"] });
    play(b.session, b.foe, "action.lastDitch");
    expect([waiting(b.session).source.type, graveTop(b.foe), b.foe.hand, trumpsOf(b.foe)]).toEqual(["ACTION_REQUEST", "C9", [], ["C10"]]);
  });

  it("手札がなければ、♣10 を墓地に移す。ほかの切札は残る", () => {
    const b = upAsked({ trumps: ["C10", "D4"], hand: [] });
    const before = structuredClone(b.session.state);
    play(b.session, b.foe, "action.lastDitch");
    expect([waiting(b.session).source.type, graveTop(b.foe), trumpsOf(b.foe), lastOf(b.session, "up").status]).toEqual(["ACTION_REQUEST", "C10", ["D4"], "cancelled"]);
    expectSameCards(b.session, before);
  });

  it("無効が先：相手が2枚のキーカードの一番上を選んでいる間は、まだ手札がある", () => {
    const b = pairAsked("swordRain", { trumps: ["C10"], hand: ["C9", "D9"] });
    play(b.session, b.foe, "action.lastDitch");
    expect([askedTop(b.session), b.foe.hand.length, stage(b.session)]).toEqual([b.myKey, 2, []]);
    submit(b.session, 0);
    expect([askedTop(b.session), b.foe.hand.length]).toEqual([b.foeKey, 0]);
  });

  it("相手の暴動（内乱）は、まとめて1回。捨てた枚数×2点を受ける", () => {
    const b = upAsked({ trumps: ["C10"], hand: ["C9", "D9", "S9"] }, "3", { trumps: ["C5"] });
    const life = b.foe.life.length;
    play(b.session, b.foe, "action.lastDitch");
    settle(b.session);
    expect([resolved(b.session, "action.riot").length, life - b.foe.life.length]).toEqual([1, 6]);
  });

  it("手札がないときは、捨てていないので、暴動は誘発しない", () => {
    const b = upAsked({ trumps: ["C10"], hand: [] }, "3", { trumps: ["C5"] });
    play(b.session, b.foe, "action.lastDitch");
    settle(b.session);
    expect(resolved(b.session, "action.riot")).toEqual([]);
  });
});

describe("カウンター策士召喚：1. ステージ上にあるリクエストを1つ選び無効にする。2. 策士をチャージ状態で場に出す", () => {
  const theirs = (key: string, more: Side = {}): Side => ({ trumps: ["DJ"], hand: [key, "D9"], ...more });
  const summon = (b: Board, key: string) => {
    play(b.session, b.foe, "action.counterSummonStrategist", [key]);
    resolveTop(b.session, "counterSummonStrategist");
  };
  const strategist = (player: any) => player.field.find((u: any) => u.componentId === "character.strategist");
  const statusOf = (b: Board, id: string) => lastOf(b.session, id)?.status;

  it("キーカードと♢Jで、策士になる。ライフからは引かない", () => {
    const b = upAsked(theirs("C5"));
    const before = structuredClone(b.session.state);
    summon(b, "C5");
    settle(b.session);
    expect([strategist(b.foe).state, fieldOf(b.foe), trumpsOf(b.foe), codes(b.foe.grave), b.foe.hand]).toEqual(["charge", ["DJ+C5"], [], ["D9"], []]);
    expect(b.foe.life).toEqual(before.players[b.foeKey].life);
    expectSameCards(b.session, before);
  });

  it.each([["4", "cancelled"], ["5", "cancelled"], ["6", "resolved"]])("キーカードが1枚なら、数字が X（♣5）以下のものだけ：♡%s は %s。当てはまらなくても、召喚はする", (rank, status) => {
    const b = upAsked(theirs("C5"), rank);
    summon(b, "C5");
    settle(b.session);
    expect(fieldOf(b.foe)).toEqual(["DJ+C5"]);
    passAll(b.session);
    expect(statusOf(b, "up")).toBe(status);
  });

  it("Joker は 0 なので、1枚なら必ず当てはまる", () => {
    const b = asked({ field: ["-D7"], hand: ["JJoker", "C2"] }, theirs("C2"), "summonMagician", ["JJoker"]);
    summon(b, "C2");
    settle(b.session);
    expect([statusOf(b, "summonMagician"), fieldOf(b.foe)]).toEqual(["cancelled", ["DJ+C2"]]);
  });

  it("キーカードが2枚なら、数字によらない。墓地の一番上を選んだ後に、召喚へ続く", () => {
    const b = asked({ field: ["-D7", "-D8"], hand: ["S9", "S10"] }, theirs("C2"), "swordRain", ["S9", "S10"]);
    summon(b, "C2");
    expect([askedTop(b.session), choices(b.session), fieldOf(b.foe)]).toEqual([b.myKey, ["S9", "S10"], []]);
    choose(b.session, "S10");
    expect([waiting(b.session).source.type, statusOf(b, "swordRain"), fieldOf(b.foe), graveTop(b.me)]).toEqual(["ACTION_REQUEST", "cancelled", ["DJ+C2"], "S10"]);
  });

  it("キーカードが5枚のもの（R・S・F）と、ないもの（アタック）は、当てはまらない。召喚だけをする", () => {
    const five = rsfAsked(theirs("C10"));
    summon(five, "C10");
    expect([waiting(five.session).source.type, stage(five.session), fieldOf(five.foe)]).toEqual(["ACTION_REQUEST", ["rsf"], ["DJ+C10"]]);
    const none = asked({ field: ["S5"] }, theirs("C10"), "attack", []);
    summon(none, "C10");
    expect([waiting(none.session).source.type, stage(none.session), fieldOf(none.foe)]).toEqual(["ACTION_REQUEST", ["attack"], ["DJ+C10"]]);
  });

  it("ステージが空でもリクエストでき、召喚だけをする。自分自身は選ばない（#673）", () => {
    const b = pairBoard({ trumps: ["DJ"], hand: ["C5", "D9"] });
    play(b.session, b.me, "action.counterSummonStrategist", ["C5"]);
    passToChoice(b.session);
    expect([waiting(b.session).source.type, stage(b.session), fieldOf(b.me), lastOf(b.session, "counterSummonStrategist").status]).toEqual(["ACTION_REQUEST", [], ["DJ+C5"], "resolved"]);
  });

  /** me が、アップを2つ重ねてリクエストしたところ */
  const twoAsked = (...ranks: string[]) => {
    const b = pairBoard({ field: ["S5"], hand: [...ranks.map((r) => `H${r}`), "C2", "C3"] }, theirs("C5"));
    ranks.forEach((r, i) => act(b.session, { action: "action.up", key: b.me.hand.find((c: any) => code(c) === `H${r}`).id, discard: b.me.hand.find((c: any) => code(c) === `C${i + 2}`).id }));
    pass(b.session);
    return b;
  };
  const targetIds = (session: GameSession) => waiting(session).patterns.map((p) => waiting(session).catalog.effectSelections[p.effectSelectionRef!].targetSelection!.targetRequestId);

  it("当てはまるものが2つ以上あれば、解決するときに、リクエストした人が1つ選ぶ", () => {
    const b = twoAsked("3", "4");
    const [first, second] = b.session.state.stage.requests;
    summon(b, "C5");
    expect([waiting(b.session).playerId, waiting(b.session).source.type, targetIds(b.session)]).toEqual([b.foeKey, "EFFECT_RESOLUTION", [first.id, second.id]]);
    submit(b.session, 0);
    expect([waiting(b.session).source.type, first.status, b.session.state.stage.requests.map((r: any) => r.id), fieldOf(b.foe)]).toEqual(["ACTION_REQUEST", "cancelled", [second.id], ["DJ+C5"]]);
  });

  it("当てはまるものが1つなら、聞かずにそれを無効にする", () => {
    const b = twoAsked("3", "6");
    summon(b, "C5");
    expect([waiting(b.session).source.type, b.session.state.stage.requests.map((r: any) => code(r.keyCards[0])), fieldOf(b.foe)]).toEqual(["ACTION_REQUEST", ["H6"], ["DJ+C5"]]);
  });

  it("選ぶのは解決するとき：リクエストした後に消えたものは、選べない", () => {
    const b = twoAsked("3", "4");
    play(b.session, b.foe, "action.counterSummonStrategist", ["C5"]);
    b.session.state.stage.requests.splice(0, 1); // ほかの効果で、先に1つなくなった
    refresh(b.session);
    resolveTop(b.session, "counterSummonStrategist");
    expect([waiting(b.session).source.type, stage(b.session), fieldOf(b.foe)]).toEqual(["ACTION_REQUEST", [], ["DJ+C5"]]);
  });

  it.each([["裏になった", (b: Board) => void (b.foe.trumps[0].face = "down")], ["壊れた", (b: Board) => void b.foe.grave.push(...b.foe.trumps.pop().cards)]] as const)(
    "解決するとき、切札の♢Jが%sら、何も起きない。無効にもしない", (_, change) => {
      const b = upAsked(theirs("C5"));
      play(b.session, b.foe, "action.counterSummonStrategist", ["C5"]);
      change(b);
      refresh(b.session);
      resolveTop(b.session, "counterSummonStrategist");
      expect([waiting(b.session).source.type, stage(b.session), fieldOf(b.foe), codes(b.foe.grave).includes("C5")]).toEqual(["ACTION_REQUEST", ["up"], [], true]);
    });

  it("キーは♣2〜10。相手の喪失は、召喚を止めない", () => {
    const b = upAsked({ trumps: ["DJ"], hand: ["CA", "CJ", "S5", "C2", "D9"] }, "2", { trumps: ["D5"] });
    const { catalog, patterns } = waiting(b.session);
    const keys = patterns.filter((p) => p.kind === "ACTION" && catalog.actions[p.actionSelectionRef!].actionId === "action.counterSummonStrategist").map((p) => catalog.cardSelections[p.keyCardSelectionRef!].cardIds.join());
    expect(new Set(keys)).toEqual(new Set([b.foe.hand.find((c: any) => code(c) === "C2").id]));
    summon(b, "C2");
    settle(b.session);
    expect(strategist(b.foe).state).toBe("charge");
  });

  it("選んでいる途中で保存しても、同じように続く", () => {
    const b = twoAsked("3", "4");
    summon(b, "C5");
    const loaded = saveAndLoad(b.session);
    for (const session of [b.session, loaded]) submit(session, 1);
    expect(loaded.state.stage.requests.map((r: any) => code(r.keyCards[0]))).toEqual(["H3"]);
    expect([fieldOf(loaded.state.players[b.foeKey]), loaded.state.players]).toEqual([["DJ+C5"], b.session.state.players]);
  });

  it("手札などの、見えないカードは、選んでいる相手の依頼にも、待っている人の盤面にも出ない", () => {
    const b = twoAsked("3", "4");
    summon(b, "C5");
    const { observation, catalog } = waiting(b.session);
    const seen = JSON.stringify([observation, catalog]);
    for (const c of [...b.me.hand, ...b.me.life]) expect(seen).not.toContain(c.id);
  });
});

describe("途中で保存しても、同じように続く", () => {
  it.each(["reckoning", "lastDitch"] as const)("%s：ダメージや手札を捨てる前後の、墓地の一番上を選ぶ所", (id) => {
    const b = pairAsked("swordRain", { trumps: [id === "reckoning" ? "D4" : "C10"], hand: ["C9", "D9", "S9"] });
    play(b.session, b.foe, `action.${id}`);
    let loaded = saveAndLoad(b.session);
    while (waiting(b.session).source.type !== "ACTION_REQUEST") {
      for (const session of [b.session, loaded]) submit(session, 0);
      loaded = saveAndLoad(loaded);
    }
    expect([loaded.state.players, stage(loaded), lastOf(loaded, "swordRain").status]).toEqual([b.session.state.players, [], "cancelled"]);
  });
});
