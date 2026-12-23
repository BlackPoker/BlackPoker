/** 分かりにくい表示の直し（#752 の4）の、記録の分。画面の分は extraStage9Screen.test.tsx */
import { describe, expect, it } from "vitest";
import { noEffectReason } from "../../engine/session/playtest/ResolutionLog";
import { describeSearchedZone } from "../../engine/session/playtest/SearchedZone";
import { getPresentationRules } from "../../engine/session/playtest/PresentationRules";
import { ViewerAwareGameEventFormatter } from "../../engine/session/playtest/ViewerAwareGameEventFormatter";
import { act, arm, Board, extraGame, pass, passAll, play, refresh, settle, Side, submit, takeCard, waiting } from "../rules-vnext/extraGame";
import { choose, pairBoard, passToChoice } from "../rules-vnext/extraPairs";
import { record } from "./gameLogSupport";

/** 種から決まる 0〜1 の数の列 */
const seededRandom = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const start = (mine: Side, theirs: Side = {}, prepare: (b: Board) => void = () => {}) => {
  const b = pairBoard(mine, theirs);
  prepare(b);
  refresh(b.session);
  return { ...b, log: record(b.session), names: { me: b.me.name, foe: b.foe.name } };
};
const lines = (messages: readonly string[], ...starts: string[]) => messages.filter((m) => starts.some((s) => m.startsWith(`[${s}]`)));
/** 3通りの見る人（2人とも、p1、p2）で同じ行。残りライフは、持ち主にだけ正確に出るので省く */
const same = (log: ReturnType<typeof record>, ...starts: string[]) => {
  const [both, p1, p2] = [log.both, log.p1, log.p2].map((l) => lines(l, ...starts).map((m) => m.replace(/ \(残りライフ: .*\)$/, "")));
  expect([p1, p2]).toEqual([both, both]);
  return both;
};

describe("不発の記録に、理由を書く", () => {
  it("クローズで切札が裏になった：切札が裏になり", () => {
    const { session, me, log, names } = start({ trumps: ["HK"], field: ["C2", "C3"], hand: ["DK"] }, { hand: ["SQ", "H2"] });
    act(session, { action: "action.summonGiant" });
    settle(session);
    pass(session);
    act(session, { action: "action.close", target: me.trumps[0].unitId });
    passAll(session);
    expect(me.trumps[0].face).toBe("down");
    expect(same(log, "RESOLVE")).toEqual([
      `[RESOLVE] 「クローズ」が解決されました (発動者: ${names.foe}、対象: ${names.me} の 巨人 ♡K)`,
      `[RESOLVE] 「巨人召喚」は切札が裏になり、効果を発揮せずに解決されました (発動者: ${names.me})`,
    ]);
    expect(log.flashes.map((f) => [f.detailBadge, f.subText])).toContainEqual(["不発", "切札が裏になり、効果を発揮せずに解決されました"]);
  });

  it("切札破壊で切札が墓地へ行った：切札がなくなり", () => {
    const { session, me, log, names } = start({ trumps: ["HK"], field: ["C2", "C3"], hand: ["DK"] });
    act(session, { action: "action.summonGiant" });
    settle(session);
    me.grave.push(me.trumps.pop());
    refresh(session);
    passToChoice(session);
    expect(same(log, "RESOLVE")).toEqual([`[RESOLVE] 「巨人召喚」は切札がなくなり、効果を発揮せずに解決されました (発動者: ${names.me})`]);
  });

  it("サイズが0の魔術士への死の槍：割り切れないのではなく、サイズが0だから", () => {
    const { session, me, foe, log, names } = start({ hand: ["S5", "D2"] }, { field: ["JJoker"] });
    play(session, me, "action.deathLance", ["S5", "D2"], foe.field[0].unitId);
    passAll(session);
    expect(same(log, "RESOLVE")).toEqual([`[RESOLVE] 「死の槍」は対象のサイズが0なので、効果を発揮せずに解決されました (発動者: ${names.me}、対象: ${names.foe} の 魔術士 ★Joker)`]);
  });

  it("条件に合わないと何も起きないアクションの、どの条件にも理由がある（条件を足したら、文も足す）", () => {
    const events = (id: string): any[] => [{ type: "request.resolve.started", requestId: "r", actionRef: id }, { type: "request.resolved", requestId: "r", actionRef: id }];
    const player = { hand: [], field: [], grave: [], fog: [], trumps: [] };
    const soldier = { unitId: "u", componentId: "character.soldier", kind: "一般兵", face: "up", state: "charge", cards: [{ id: "c", suit: "C", rank: "3", value: 3 }] };
    const state = { players: { p1: { ...player, hand: [{ id: "h", suit: "S", rank: "2", value: 2 }] }, p2: { ...player, field: [soldier] } } };
    const requestOf = (a: any) => ({ id: "r", controller: "p1", keyCards: [{ suit: "D", rank: "5", value: 5 }], targets: [a.targets?.[0]?.type === "player" ? { type: "player", targetPlayerKey: "p2" } : { type: "unit", unitId: "u" }] });
    const reasons = getPresentationRules().actions.flatMap((a) => {
      const [first]: any[] = a.effect ?? [];
      const isConditional = first && ("guardCondition" in first || (("if" in first || "checkActiveComponent" in first || "checkActionTarget" in first || "matchRequestKeyCards" in first) && !first.if?.else));
      return isConditional ? [[a.name, noEffectReason(events(a.id)[1], events(a.id), requestOf(a), state)]] : [];
    });
    expect(Object.fromEntries(reasons)).toMatchObject({
      カウンター: "キーカードの数字が足りず", 死の槍: "対象のサイズを♢の数字で割り切れず", 罠カウンター: "同じカードがなく", スラッシュ: "対象のサイズのほうが大きく", 切札破壊: "対象と同じカードでなく",
      修繕: "装備の対象にできず", 内乱: "対戦相手の手札のほうが少なく", 魔王召喚: "切札がなくなり", リアニメーター召喚: "切札がなくなり",
    });
    expect(reasons.filter(([, reason]) => reason === undefined || reason === "条件に合わず")).toEqual([]);
  });
});

describe("探して見つからなかったとき、見た札を、見た本人にだけ添える", () => {
  const SYMBOL: Record<string, string> = { S: "♠", H: "♡", D: "♢", C: "♣" };
  const shown = (c: any) => (c.suit === "J" ? "★Joker" : `${SYMBOL[c.suit]}${c.rank}`);
  const contents = (event: any) => event.privateDetail?.text.split("：")[1].split(" ").sort();

  it("魔王召喚：見たライフとパックの中身と、ちょうど同じ札。見つけた領域には付かない", () => {
    const b = start({ trumps: ["SK"], field: ["C2", "C3"], hand: ["S9"] }, {}, ({ me }) => me.grave.push(takeCard(me, "CK")));
    act(b.session, { action: "action.summonDarkLord" });
    settle(b.session);
    passToChoice(b.session);
    const before = { life: b.me.life.map(shown).sort(), pack: b.me.pack.cards.map(shown).sort() };
    for (const zone of ["life", "pack"]) choose(b.session, zone);
    passAll(b.session);
    const searched = b.log.events.filter((e) => /を見ましたが|を見つけました/.test(e.message));
    expect(searched.map((e) => contents(e))).toEqual([before.life, before.pack, undefined]);
    expect(searched[0].privateDetail!.viewer).toBe(b.myKey);
    expect(searched[0].privateDetail!.text).toContain(`${before.life.length}枚`);
    // 枚数のほかは、マークと数字の順に並べる。シャッフルした後の順は、だれにも分からない
    const order = searched[0].privateDetail!.text.split("：")[1].split(" ").map((t) => "♠♡♢♣★".indexOf(t[0]));
    expect(order).toEqual([...order].sort((x, y) => x - y));
  });

  it("見つかったときは、何も添えない", () => {
    const b = start({ trumps: ["HK"], field: ["C2", "C3"] });
    const inLife = b.me.life.some((c: any) => c.suit === "D" && c.rank === "K");
    act(b.session, { action: "action.summonGiant" });
    settle(b.session);
    passToChoice(b.session);
    choose(b.session, inLife ? "life" : "pack");
    expect(b.log.both.join("\n")).toContain("から ♢K を見つけました");
    expect(b.log.events.filter((e) => e.privateDetail)).toEqual([]);
  });

  it("見る前に同じ解決で動いた札も、足し引きする。シャッフルした枚数と合わなければ、何も添えない", () => {
    const c = (id: string, suit: string, value: number) => ({ id, suit, rank: String(value), value });
    const prev = { players: { p1: { life: [c("a", "S", 5), c("b", "D", 9)], hand: [c("x", "S", 2)] }, p2: { life: [c("z", "C", 3)] } } };
    const zone = (name: string) => ({ kind: "zone", playerId: "p1", zone: name });
    const events = (cardCount: number): any[] => [
      { type: "card.moved", cardId: "a", from: zone("life"), to: zone("grave") },
      { type: "card.moved", cardId: "x", from: zone("hand"), to: zone("life") },
      { type: "zone.searched", playerId: "p1", zone: "life", card: { suit: "C", rank: "K" }, found: false },
      { type: "zone.shuffled", playerId: "p1", zone: "life", cardCount },
    ];
    expect(describeSearchedZone(events(2), 2, prev)).toBe("見た札（2枚）：♠2 ♢9");
    expect(describeSearchedZone(events(3), 2, prev)).toBeUndefined();
  });

  it("相手の記録、記録の文、知らせ、対戦の記録（canonical）には出ない", () => {
    const b = start({ trumps: ["SK"], field: ["C2", "C3"], hand: ["CK"] });
    const before = b.session.logRecorder.getMatchLog().events.length;
    act(b.session, { action: "action.summonDarkLord" });
    settle(b.session);
    passToChoice(b.session);
    const secret = b.me.pack.cards;
    const prev = JSON.parse(JSON.stringify(b.session.state));
    const seen = b.session.logRecorder.getMatchLog().events.length;
    choose(b.session, "pack");
    const all = b.session.logRecorder.getMatchLog().events;
    const eventsFor = (viewer?: string) => ViewerAwareGameEventFormatter.formatStateTransition(prev, b.session.state, viewer as any, all.slice(seen), all);
    expect(eventsFor(b.myKey).filter((e) => e.privateDetail)).toHaveLength(1);
    expect(eventsFor().filter((e) => e.privateDetail)).toHaveLength(1); // 2人で見る記録では、見せる相手（viewer）を付けて渡し、画面で分ける
    expect(eventsFor(b.foeKey).filter((e) => e.privateDetail)).toEqual([]);
    const names = secret.map(shown);
    const openText = [...eventsFor().map(({ privateDetail, ...rest }) => JSON.stringify(rest)), ...b.log.flashes.map((f) => JSON.stringify(f))].join("\n");
    for (const name of names) expect(openText).not.toContain(name);
    expect(JSON.stringify(all.slice(before).filter((e) => e.type === "zone.searched"))).not.toMatch(new RegExp(secret.map((c: any) => c.id).join("|")));
  });
});

describe("記録と知らせの、マークの形", () => {
  it("どの対戦でも、♡と♢だけで、塗った♥と♦は混ざらない", () => {
    let reds = 0;
    for (let seed = 1; seed <= 4; seed++) {
      const session = extraGame(seed);
      const log = record(session);
      const random = seededRandom(seed);
      for (let i = 0; i < 150 && session.advance().type !== "FINISHED"; i++) submit(session, Math.floor(random() * waiting(session).patterns.length));
      const all = [...log.both, ...log.p1, ...log.p2, ...log.flashes.flatMap((f) => [f.mainText, f.subText ?? "", f.detailBadge ?? ""])];
      reds += all.filter((m) => /[♡♢]/.test(m)).length;
      expect(all.filter((m) => /[♥♦]/.test(m))).toEqual([]);
    }
    expect(reds).toBeGreaterThan(50);
  });
});

describe("続けて起きた世代交代は、1回ずつ書く", () => {
  /** 装備兵（♣A+♠A）が墓地へ移り、世代交代が2回誘発する。life は、相手のライフの上から */
  const twice = (life: string[]) => {
    const b = start({ trumps: ["S7"], field: ["S9"] }, { field: ["CA"] }, ({ foe }) => { arm(foe, "CA", "SA"); foe.life.unshift(...life.map((c) => takeCard(foe, c))); });
    const before = { life: b.foe.life.length, hand: b.foe.hand.length, grave: b.foe.grave.length };
    act(b.session, { action: "action.instantKill", target: b.foe.field[0].unitId });
    while (waiting(b.session).source.type !== "ACTION_REQUEST") submit(b.session, waiting(b.session).patterns.length - 1);
    return { ...b, before };
  };
  const sum = (rows: string[], pattern: RegExp) => rows.reduce((n, m) => n + Number(pattern.exec(m)?.[1] ?? 0), 0);

  it.each([
    ["どちらも、墓地へ移る札がある", ["H4", "C7", "HK", "H5", "DQ"], ["2枚が墓地へ", "1枚 ドロー", "1枚が墓地へ", "1枚 ドロー"]],
    ["どちらも、1枚目で出る", ["HK", "DQ"], ["1枚 ドロー", "1枚 ドロー"]],
  ] as const)("%s", (_, life, want) => {
    const b = twice([...life]);
    const rows = same(b.log, "RESOLVE", "LIFE", "DRAW");
    const from = rows.findIndex((m) => m.includes("世代交代"));
    const moves = rows.slice(from).filter((m) => !m.startsWith("[RESOLVE]"));
    expect(moves).toEqual(want.map((w) => expect.stringContaining(w)));
    // 解決の行と、その解決で動いた枚数の行が、1回ずつ並ぶ
    const perResolve = rows.slice(from).join("\n").split("[RESOLVE] ").slice(1).map((part) => part.trim().split("\n").length - 1).filter((n) => n > 0);
    expect(perResolve).toEqual([want.length / 2, want.length / 2]);
    // 枚数の合計は、盤面と合う
    expect(sum(moves, /(\d+)枚 ドロー/)).toBe(b.foe.hand.length - b.before.hand);
    expect(sum(moves, /(\d+)枚 ドロー/) + sum(moves, /(\d+)枚が墓地へ/)).toBe(b.before.life - b.foe.life.length);
  });
});
