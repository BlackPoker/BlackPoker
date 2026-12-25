/**
 * 切札操作の4つのアクションと、切札を対象に選ぶこと（#734 段2の順6）。
 *
 * 公式の文は tools/actionlist/original/act-frame.yaml の「切札操作」と、フォグの closeFog。
 * 決めごとは docs/work7a_extra_frame_rule_questions.md と、同 implementation_plan.md の 4.2。
 */
import { describe, expect, it } from "vitest";
import { GameSession } from "../../engine/session/GameSession";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { act, clearField, extraGame, extraRules, findPattern, passAll, putUnit, refresh, setHand, settle, submit, Trumps, waiting } from "./extraGame";

interface Setup { session: GameSession; me: any; foe: any; mine: any[]; theirs: any[] }

/** 今の番の人（me）と相手（foe）に、切札と手札を持たせる */
function setup(trumps: { me?: string[]; foe?: string[] }, hand: string[], foeHand: string[] = []): Setup {
  const { turnPlayer } = extraGame(1, { p1: [], p2: [] }).state;
  const sides = { [turnPlayer]: trumps.me ?? [], [turnPlayer === "p1" ? "p2" : "p1"]: trumps.foe ?? [] } as unknown as Trumps;
  const session = extraGame(1, sides);
  const me = session.state.players[turnPlayer];
  const foe = session.state.players[turnPlayer === "p1" ? "p2" : "p1"];
  setHand(me, hand);
  setHand(foe, foeHand);
  refresh(session);
  return { session, me, foe, mine: me.trumps, theirs: foe.trumps };
}
const code = (card: any) => `${card.suit}${card.rank}`;
const graveCodes = (player: any) => player.grave.flatMap((g: any) => g.cards ?? [g]).map(code);
const keyOf = (player: any, c: string) => player.hand.find((card: any) => code(card) === c).id;
const seenBy = (session: GameSession, viewer: any) =>
  ObservationFactory.createObservation(session.state, session.state.players.p1 === viewer ? "p1" : "p2", { components: extraRules.components });

describe("クイックオープンとメインオープン：自分の裏切札を1枚表にし表切札とする", () => {
  it("クイックオープン：手札を2枚捨てて、裏切札が表になる。表になった要塞の反撃が、使えるようになる", () => {
    const { session, me, mine } = setup({ me: ["-C9"] }, ["H2", "H3", "H4"]);
    act(session, { action: "action.quickOpen" });
    settle(session);
    expect(mine.map((t) => t.face)).toEqual(["up"]);
    expect(me.hand).toHaveLength(1);
    expect(session.state.stage.requests).toEqual([]);
    expect(seenBy(session, me).players.flatMap((p) => p.trumps).map((t) => t.kind)).toEqual(["要塞"]);
  });

  it("メインオープン：防壁2体をドライブし、1点払って、裏切札が表になる。メインなので、相手のチャンスでは選べない", () => {
    const { session, me, foe, mine } = setup({ me: ["-SA"], foe: ["-SA"] }, []);
    for (const player of [me, foe]) {
      clearField(player);
      putUnit(player, "-H2");
      putUnit(player, "-H3");
    }
    refresh(session);
    const life = me.life.length;
    act(session, { action: "action.open" });
    expect(mine[0].face).toBe("up");
    expect(me.life).toHaveLength(life - 1);
    expect(me.field.map((u: any) => u.state)).toEqual(["drive", "drive"]);

    setHand(me, ["DQ", "H4"]);
    refresh(session);
    act(session, { action: "action.close", key: keyOf(me, "DQ"), target: mine[0].unitId });
    submit(session, waiting(session).patterns.findIndex((p) => p.kind === "PASS"));
    expect(findPattern(waiting(session), { action: "action.open" })).toBe(-1); // 相手は、裏切札とコストがあっても選べない
  });

  it("裏切札が2枚なら、どちらを表にするか選ぶ。相手には、選んでいる中身が見えない", () => {
    const { session, me, foe, mine } = setup({ me: ["-SA", "-C9"] }, ["H2", "H3"]);
    act(session, { action: "action.quickOpen" });
    submit(session, 0); // 墓地の一番上
    const request = waiting(session);
    expect(request.source.type).toBe("EFFECT_RESOLUTION");
    expect(request.patterns).toHaveLength(2);
    expect(request.catalog.effectSelections.map((e) => e.summary)).toEqual([expect.stringMatching(/裏切札 ♠A/), expect.stringMatching(/裏切札 ♣9/)]);
    expect(JSON.stringify(seenBy(session, foe))).not.toMatch(/革命|要塞|revolution|fortress/);
    submit(session, 1);
    expect(mine.map((t) => t.face)).toEqual(["down", "up"]);
    expect(me.hand).toHaveLength(0);
  });

  it("裏切札がなくても、リクエストできる。コストを払うだけで、何も起きない", () => {
    const { session, me, mine } = setup({ me: ["SA"] }, ["H2", "H3"]);
    act(session, { action: "action.quickOpen" });
    settle(session);
    expect(mine.map((t) => t.face)).toEqual(["up"]);
    expect(me.hand).toHaveLength(0);
    expect(session.state.stage.history.at(-1)).toMatchObject({ actionId: "action.quickOpen", status: "resolved" });
  });
});

describe("種類は「切札操作」。魔術士がいても、クローズの D とクイックオープンの DD は消えない", () => {
  it("魔術士がいる：カウンターなどの魔法の D はなくなり、切札操作のコストは残る", () => {
    const { session, me } = setup({ me: ["SA", "-C9"] }, ["DQ", "H2", "H3", "HA"]);
    clearField(me);
    const joker = me.life.concat(me.hand).find((c: any) => String(c.rank) === "Joker") ?? me.rareCards[0];
    if (!joker) throw new Error("Joker がない");
    putUnit(me, "H5");
    putUnit(me, `${joker.suit}Joker`);
    const costs = Object.fromEntries(refresh(session).catalog.actions.map((a) => [a.actionId, a.cost]));
    expect(costs).toMatchObject({ "action.quickOpen": "DD", "action.close": "D" });
    expect(costs["action.up"]).toBeUndefined();
    expect(extraRules.actions.filter((a) => a.type === "trumpOperation").map((a) => a.name)).toEqual(["クイックオープン", "メインオープン", "クローズ", "切札破壊", "リアニメーター再生", "破砕士再生", "策士再生", "騎士再生"]); // 再生も、公式の種類は「切札操作」（#746）
  });
});

describe("クローズ：対象の表切札を裏向きにする。このターンが終わるまで、それは表切札にならない", () => {
  it("表切札だけを対象にできる。自分のものも、相手のものも。裏切札は選べない", () => {
    const { session, mine, theirs } = setup({ me: ["SA", "-C9"], foe: ["C9", "-SA"] }, ["DQ", "H2"]);
    const { catalog } = waiting(session);
    const close = waiting(session).patterns.filter((p) => p.kind === "ACTION" && catalog.actions[p.actionSelectionRef!].actionId === "action.close");
    const targets = [...new Set(close.map((p) => catalog.targetSelections[p.targetSelectionRef!]))];
    expect(targets.map((t) => t.targetUnitId).sort()).toEqual([mine[0].unitId, theirs[0].unitId].sort());
    expect(targets.map((t) => t.displayName).join()).toMatch(/革命 ♠A.*要塞 ♣9|要塞 ♣9.*革命 ♠A/);
  });

  it.each(["me", "foe"] as const)("%s の表切札を裏にする。キーカードは、ターンが終わるまでフォグに置く", (side) => {
    const { session, me, foe, mine, theirs } = setup({ me: ["SA"], foe: ["C9"] }, ["DQ", "H2"]);
    const [target] = side === "me" ? mine : theirs;
    act(session, { action: "action.close", key: keyOf(me, "DQ"), target: target.unitId });
    expect(target.face).toBe("up"); // 通常のアクションなので、ステージに乗るだけ
    passAll(session);
    expect(target.face).toBe("down");
    expect(me.fog).toMatchObject([{ componentId: "fog.closeFog", bindings: { target: target.unitId }, cards: [{ suit: "D", rank: "Q" }] }]);
    // 相手から見ると、裏切札に「クローズ」が付いていることだけが分かる
    const viewer = side === "me" ? foe : me;
    const seen = seenBy(session, viewer).players.find((p) => p.fog.length > 0)!.fog[0];
    const owner = side === "me" ? me : foe;
    expect(seen.bindings.target).toBe(seenBy(session, viewer).players.find((p) => session.state.players[p.playerId] === owner)!.trumps[0].unitId);
    expect(JSON.stringify(seen)).not.toContain(target.unitId);
  });

  it("裏になった切札は、そのターンは、どちらのオープンでも表にできない。ターンが終わると、キーカードが墓地に行き、また表にできる", () => {
    const { session, me, mine } = setup({ me: ["C9"] }, ["DQ", "H2", "H3", "H4", "H5", "H6", "H7", "H8"]);
    clearField(me);
    putUnit(me, "-D2");
    putUnit(me, "-D3");
    refresh(session);
    act(session, { action: "action.close", key: keyOf(me, "DQ"), target: mine[0].unitId });
    passAll(session);
    act(session, { action: "action.quickOpen" });
    settle(session);
    act(session, { action: "action.open" });
    settle(session);
    expect(mine[0].face).toBe("down");
    expect(me.hand).toHaveLength(4); // コストは払っている（クローズの D とキーカード、DD）

    act(session, { action: "action.end" });
    passAll(session);
    expect(me.fog).toEqual([]);
    expect(graveCodes(me)).toContain("DQ");
    // 次のターンは相手の番。クイックなので、相手のアクションの後に使える
    const hand = me.hand.length;
    session.state.chancePlayer = session.state.focusPlayer = session.state.turnPlayer = session.state.players.p1 === me ? "p1" : "p2";
    refresh(session);
    act(session, { action: "action.quickOpen" });
    settle(session);
    expect(mine[0].face).toBe("up");
    expect(me.hand).toHaveLength(hand - 2);
  });

  it("裏切札が2枚で、片方だけクローズされているときは、表にできるほうを表にする", () => {
    const { session, me, mine } = setup({ me: ["SA", "-C9"] }, ["DQ", "H2", "H3", "H4"]);
    act(session, { action: "action.close", key: keyOf(me, "DQ"), target: mine[0].unitId });
    passAll(session);
    act(session, { action: "action.quickOpen" });
    settle(session);
    expect(mine.map((t) => t.face)).toEqual(["down", "up"]);
  });

  it("対象が、解決の前に裏になったら、何も起きない。キーカードは、フォグではなく墓地に行く", () => {
    const { session, me, mine } = setup({ me: ["SA"] }, ["DQ", "H2", "SQ", "H3"]);
    act(session, { action: "action.close", key: keyOf(me, "DQ"), target: mine[0].unitId });
    act(session, { action: "action.close", key: keyOf(me, "SQ"), target: mine[0].unitId }); // こちらが先に解決する
    passAll(session);
    expect(me.fog.map((f: any) => f.cards.map(code)).flat()).toEqual(["SQ"]);
    expect(graveCodes(me)).toContain("DQ");
    expect(session.state.stage.history.map((r: any) => r.actionId)).toEqual(["action.close", "action.close"]);
  });
});

describe("切札破壊：対象の表切札とキーカードのスートと数字が同じ場合、対象の表切札を墓地に移す", () => {
  const destroy = (key: string, trump = "C9") => {
    const s = setup({ foe: [trump, "-SA"] }, []);
    clearField(s.me);
    putUnit(s.me, "-H2");
    setHand(s.me, [key]);
    refresh(s.session);
    act(s.session, { action: "action.trumpDestroy", key: keyOf(s.me, key), target: s.theirs[0].unitId });
    passAll(s.session);
    return s;
  };

  it("同じカードなら、切札は持ち主の墓地に行き、一番上になる。能力もなくなる", () => {
    const { session, foe, me } = destroy("C9");
    expect(foe.trumps).toHaveLength(1);
    expect(graveCodes(foe).at(-1)).toBe("C9");
    expect(seenBy(session, me).players.find((p) => session.state.players[p.playerId] === foe)!.graveTopCard).toMatchObject({ suit: "C", rank: "9" });
    expect(graveCodes(me)).toContain("C9"); // キーカード
  });

  it.each(["S9", "C8"])("スートか数字が違うカード（%s）でも、リクエストはできる。何も起きない", (key) => {
    const { foe, me, session } = destroy(key);
    expect(foe.trumps.map((t: any) => t.face)).toEqual(["up", "down"]);
    expect(graveCodes(me)).toContain(key);
    expect(session.state.stage.history.at(-1)).toMatchObject({ actionId: "action.trumpDestroy", status: "resolved" });
  });

  it("解決の前に、クローズで裏になっていたら、同じカードでも何も起きない", () => {
    const { session, me, foe, theirs } = setup({ foe: ["C9"] }, ["C9", "DQ", "H3"]);
    clearField(me);
    putUnit(me, "-H2");
    refresh(session);
    act(session, { action: "action.trumpDestroy", key: keyOf(me, "C9"), target: theirs[0].unitId });
    act(session, { action: "action.close", key: keyOf(me, "DQ"), target: theirs[0].unitId });
    passAll(session);
    expect(foe.trumps).toMatchObject([{ face: "down" }]);
  });
});

describe("切札を選ぶ対象は、公開のしかたを守る", () => {
  it("クイックオープンのコスト DD で捨てた札の名前は、ステージの Cost 欄に書かない（墓地の一番上でない札は、相手に見えない）", () => {
    const { session } = setup({ me: ["-SA"] }, ["H2", "H3"]);
    act(session, { action: "action.quickOpen" });
    settle(session);
    const paid = session.state.stage.history.at(-1).paidCostSummary;
    expect(paid).toBe("$D (手札2枚 破棄)");
  });

  it("対象変更でも、別の表切札に替えられる", () => {
    const { session, me, mine, theirs } = setup({ me: ["SA"], foe: ["C9"] }, ["DQ", "H2", "C4", "C3"]);
    act(session, { action: "action.close", key: keyOf(me, "DQ"), target: mine[0].unitId });
    const change = waiting(session).catalog.actions.find((a) => a.actionId === "action.changeTarget");
    expect(change).toBeDefined();
    act(session, { action: "action.changeTarget" });
    passAll(session, ({ source, catalog }) => (source.type === "EFFECT_RESOLUTION" ? catalog.targetSelections.findIndex((t) => t.targetUnitId === theirs[0].unitId) : 0));
    expect([mine[0].face, theirs[0].face]).toEqual(["up", "down"]);
  });

  it("知らない種類の対象は、確かめずに通さず、エラーで止める（G-09）", () => {
    const { session } = setup({ me: ["SA"] }, ["H2"]);
    const action = { ...extraRules.actions.find((a) => a.id === "action.up")!, id: "action.testUnknown", targets: [{ id: "x", type: "fog" }] };
    const rules = { ...extraRules, actions: [action] };
    const broken = new GameSession(session.state, rules, { matchId: "x", matchSeed: 1 });
    expect(() => refresh(broken)).toThrow(/対象の種類/);
  });
});
