/**
 * 切札♡5 追撃と、そのアクション（#757）。
 *
 * 公式の文は tools/actionlist/original/act-frame.yaml の pursuit（切札♡5）と、act.yaml の attack・block。
 * 作者の答えは docs/work7a_extra_frame_rule_questions.md の Q-004（追撃のアタック。#671）と Q-013（巨人）。
 * 追撃のアタックの後も、巨人がチャージ状態で、ふつうのアタックが残っているときは、「アタックする」（U-02 の②。もりくまの回答、2026-12-24）。
 */
import { describe, expect, it } from "vitest";
import { GameSession } from "../../engine/session/GameSession";
import { act, arm, Board, canPlay, codes, extraRules, fieldOf, pass, play, refresh, resolved, saveAndLoad, Side, submit, toFoesTurn, unitOf, waiting } from "./extraGame";
import { choices, choose, expectSameCards, pairBoard, passToChoice, stage, trumpsOf } from "./extraPairs";

const definition = (action: string): any => extraRules.actions.find((a) => a.id === `action.${action}`);
const trump: any = extraRules.components.find((c) => c.id === "trump.h5");
const start = (mine: Side = {}, theirs: Side = {}): Board => pairBoard({ trumps: ["H5"], field: ["S5"], ...mine }, theirs);
const drive = (b: Board, player: any, ...cards: string[]) => { cards.forEach((c) => (unitOf(player, c).state = "drive")); refresh(b.session); };
const states = (player: any) => Object.fromEntries(player.field.map((u: any) => [codes([u]).join("+"), u.state]));
const pursue = (b: Board) => act(b.session, { action: "action.pursuit" });
const attacksUsed = (b: Board) => b.session.state.turnUsage?.[b.myKey]?.["action.attack"] ?? 0;
const canEnd = (b: Board) => canPlay(b.session, "action.end");

/** アタックの続き（ブロックとダメージ判定）を、ブロックせずに終わりまで進める */
const finish = (session: GameSession) => {
  for (let i = 0; i < 60; i++) {
    const { source, patterns } = waiting(session);
    if (source.type !== "ACTION_REQUEST") submit(session, 0);
    else if (session.state.stage.requests.length === 0) return;
    else submit(session, patterns.findIndex((p) => p.kind === "PASS"));
  }
  throw new Error("終わらない");
};
/** ステージのアタックを解決し、attackers（例: "S5 S9"。0体なら ""）でアタックして、終わりまで進める */
const attackWith = (b: Board, attackers: string) => { passToChoice(b.session); choose(b.session, attackers); finish(b.session); };

describe("追撃の定義", () => {
  it("切札♡5 は、能力がない。魔法・直接・即時・メイン。コストもキーカードも対象もない", () => {
    expect([trump.name, trump.ruby, trump.abilities ?? [], trump.text.ability]).toEqual(["追撃", "ついげき", [], "なし"]);
    const pursuit = definition("pursuit");
    expect([pursuit.name, pursuit.ruby, pursuit.type, pursuit.request, pursuit.cost, pursuit.key, pursuit.targets])
      .toEqual(["追撃", "ついげき", "magic", { trigger: "direct", speed: "immediate", timing: "main" }, undefined, undefined, undefined]);
  });

  it("起動条件：自分の表切札に「追撃」がある", () => {
    const can = (mine: string[], theirs: string[] = []) => canPlay(pairBoard({ trumps: mine, field: ["S5"] }, { trumps: theirs }).session, "action.pursuit");
    expect([can(["H5"]), can(["-H5"]), can(["S4"], ["H5"])]).toEqual([true, false, false]);
  });

  it("メイン：自分のターンの、ステージが空のときだけ使える", () => {
    const b = start({ hand: ["H9", "D2"] });
    play(b.session, b.me, "action.up", ["H9"], unitOf(b.me, "S5").unitId);
    expect([stage(b.session), canPlay(b.session, "action.pursuit")]).toEqual([["up"], false]);

    const later = start({}, { field: ["C5"], hand: ["H9"] });
    toFoesTurn(later);
    play(later.session, later.foe, "action.up", ["H9"], later.foe.field[0].unitId);
    pass(later.session);
    expect([waiting(later.session).playerId, canPlay(later.session, "action.pursuit")]).toEqual([later.myKey, false]);
  });
});

describe("1. 自分の場にいる兵士を全てチャージ状態にする", () => {
  it("自分の兵士は、種類にかかわらず全部。防壁と、相手の兵士は変わらない", () => {
    const b = start({ field: ["S5", "HK", "JJoker", "-C10", "SJ+H4"] }, { field: ["C5"] });
    drive(b, b.me, "S5", "HK", "JJoker", "C10", "SJ");
    drive(b, b.foe, "C5");
    pursue(b);
    expect([states(b.me), states(b.foe)]).toEqual([{ S5: "charge", HK: "charge", JJoker: "charge", C10: "drive", "SJ+H4": "charge" }, { C5: "drive" }]);
  });
});

describe("2. アタックアクションをリクエストする", () => {
  it("アタックがステージに乗り、コストもキーカードもなく、相手は応じられる。追撃はもう解決している", () => {
    const b = start({}, { field: ["C5"], hand: ["H9", "D2"] });
    const life = b.me.life.length;
    pursue(b);
    expect([stage(b.session), resolved(b.session, "action.pursuit").length, b.me.life.length]).toEqual([["attack"], 1, life]);
    const [attack] = b.session.state.stage.requests;
    const [pursuit] = resolved(b.session, "action.pursuit");
    expect([attack.controller, attack.keyCards, attack.cost, attack.paidCostSummary, attack.requestedBy]).toEqual([b.myKey, [], undefined, undefined, { actionId: "action.pursuit", requestId: pursuit.id }]);
    pass(b.session);
    expect([waiting(b.session).playerId, canPlay(b.session, "action.up")]).toEqual([b.foeKey, true]);
  });

  it("アタッカーは、ふつうのアタックと同じように、解決するときに好きな数だけ選ぶ。ドライブして、ダメージ判定まで進む", () => {
    const b = start({ field: ["S5", "S9"] });
    drive(b, b.me, "S5");
    const life = b.foe.life.length;
    pursue(b);
    passToChoice(b.session);
    expect(choices(b.session).sort()).toEqual(["", "S5", "S9", "S5 S9"].sort());
    choose(b.session, "S5 S9");
    expect([states(b.me), stage(b.session)]).toEqual([{ S5: "drive", S9: "drive" }, ["block"]]);
    finish(b.session);
    expect(life - b.foe.life.length).toBe(14);
  });

  it("途中で保存して、戻しても、続けられる", () => {
    const b = start();
    pursue(b);
    const session = saveAndLoad(b.session);
    const again: Board = { ...b, session, me: session.state.players[b.myKey], foe: session.state.players[b.foeKey] };
    const life = again.foe.life.length;
    attackWith(again, "S5");
    expect([life - again.foe.life.length, canPlay(session, "action.attack")]).toEqual([5, true]);
  });
});

describe("3. 自分の切札にある♡5を裏向きにする", () => {
  it("♡5 だけが裏になる。もう1枚の切札も、相手の♡5 も変わらない。このターンは、もう追撃できない", () => {
    const b = start({ trumps: ["SA", "H5"], field: ["S5", "-C10", "-C9"] }, { trumps: ["H5"] });
    const before = structuredClone(b.session.state);
    pursue(b);
    expect([trumpsOf(b.me), trumpsOf(b.foe)]).toEqual([["SA", "-H5"], ["H5"]]);
    attackWith(b, "S5");
    expect([canPlay(b.session, "action.pursuit"), canPlay(b.session, "action.open")]).toEqual([false, true]);
    expectSameCards(b.session, before);
  });
});

describe("アタックの「1ターンに1回」は、直接のリクエストだけを数える（#671、Q-004）", () => {
  it("追撃のアタックは数えない。直接のアタックが先でも、追撃が先でも、両方できる。どちらも、直接のアタックは2回できない", () => {
    for (const order of [["attack", "pursuit"], ["pursuit", "attack"]]) {
      const b = start({ field: ["S5", "S9"] });
      const life = b.foe.life.length;
      for (const action of order) {
        act(b.session, { action: `action.${action}` });
        attackWith(b, order[0] === action ? "S5" : order[1] === "pursuit" ? "S5" : "S9");
      }
      expect([order, life - b.foe.life.length, attacksUsed(b)]).toEqual([order, order[1] === "pursuit" ? 10 : 14, 1]);
      expect([canPlay(b.session, "action.attack"), canPlay(b.session, "action.pursuit")]).toEqual([false, false]);
    }
  });

  it("追撃だけなら、直接のアタックの権利は、使いも戻しもしない（Q-004 の5つ目）", () => {
    const b = start({ field: ["S5"] });
    pursue(b);
    attackWith(b, "S5");
    expect([attacksUsed(b), canPlay(b.session, "action.attack")]).toEqual([0, true]);

    const used = start({ field: ["S5"] });
    act(used.session, { action: "action.attack" });
    attackWith(used, "S5");
    pursue(used);
    attackWith(used, "S5");
    expect([attacksUsed(used), canPlay(used.session, "action.attack")]).toEqual([1, false]);
  });

  it("免除するのは回数だけ。ドライブ状態の兵士、召喚したターンの兵士、攻撃できない防壁は、追撃のアタックでもアタッカーにできない（Q-004 の2つ目）", () => {
    const b = start({ field: ["S5", "S9", "-C10"], hand: ["D4"] });
    play(b.session, b.me, "action.summonSoldier", ["D4"]);
    finish(b.session);
    pursue(b);
    unitOf(b.me, "S9").state = "drive"; // 追撃の後、アタックが解決する前にドライブ状態になった兵士
    refresh(b.session);
    passToChoice(b.session);
    expect([fieldOf(b.me), choices(b.session).sort()]).toEqual([["S5", "S9", "C10", "D4"], ["", "S5"]]);
  });

  it("回数を免除するのは、「直接だけを数える」と書いたアクションだけ", () => {
    expect(definition("attack").request.usageLimit).toEqual({ scope: "turn", max: 1, counts: "direct" });
  });
});

describe("アタッカーが0体でも、追撃できる（Q-004）", () => {
  it.each([["アタックできる兵士がいない", ["-C10"]], ["場に何もいない", []]])("%s：追撃でき、0体のアタックが終わり、ブロックは誘発せず、直接の回数は変わらず、♡5 は裏になる", (_, field) => {
    const b = start({ field }, { field: ["C5"] });
    const life = [b.me.life.length, b.foe.life.length];
    pursue(b);
    expect(stage(b.session)).toEqual(["attack"]);
    finish(b.session);
    expect([stage(b.session), resolved(b.session, "action.attack").length, resolved(b.session, "action.block").length, resolved(b.session, "action.damageJudge").length]).toEqual([[], 1, 0, 0]);
    expect([attacksUsed(b), canPlay(b.session, "action.attack"), trumpsOf(b.me), [b.me.life.length, b.foe.life.length]]).toEqual([0, true, ["-H5"], life]);
    act(b.session, { action: "action.end" });
    finish(b.session);
  });

  it("アタックできる兵士がいても、0体を選べる", () => {
    const b = start();
    pursue(b);
    attackWith(b, "");
    expect([states(b.me), resolved(b.session, "action.block").length]).toEqual([{ S5: "charge" }, 0]);
  });
});

describe("巨人（Q-013）と追撃", () => {

  it("追撃のアタックでも、アタックできる巨人は、必ずアタッカーに入れる", () => {
    const b = start({ field: ["HK+DK", "S5"] });
    drive(b, b.me, "HK");
    pursue(b);
    passToChoice(b.session);
    expect([choices(b.session).sort(), (waiting(b.session).source as any).requiredUnitIds]).toEqual([["HK+DK", "HK+DK S5"], [unitOf(b.me, "HK").unitId]]);
  });

  it("追撃を使うことまでは、強制しない。直接のアタックを終えた巨人は、追撃すればもう一度アタックできるが、エンドも選べる", () => {
    const b = start({ field: ["HK+DK"] });
    expect(canEnd(b)).toBe(false);
    act(b.session, { action: "action.attack" });
    attackWith(b, "HK+DK");
    expect([canPlay(b.session, "action.pursuit"), canEnd(b)]).toEqual([true, true]);
  });

  it("追撃のアタックが♡4 休戦で無効になり、巨人がチャージ状態で残ったら、ふつうのアタックもするまで、エンドを選べない。巨人は外せない。した後は、エンドを選べる（U-02。もりくまの回答、2026-12-24）", () => {
    const b = start({ field: ["HK+DK", "S5"] }, { trumps: ["H4"] });
    pursue(b);
    pass(b.session);
    act(b.session, { action: "action.retreat" });
    finish(b.session);
    expect([states(b.me), resolved(b.session, "action.attack").map((r) => r.status), trumpsOf(b.me), trumpsOf(b.foe)]).toEqual([{ "HK+DK": "charge", S5: "charge" }, ["cancelled"], ["-H5"], ["-H4"]]);
    expect([canPlay(b.session, "action.attack"), canEnd(b)]).toEqual([true, false]);
    act(b.session, { action: "action.attack" });
    passToChoice(b.session);
    expect(choices(b.session).sort()).toEqual(["HK+DK", "HK+DK S5"]);
    choose(b.session, "HK+DK");
    finish(b.session);
    expect([states(b.me)["HK+DK"], canEnd(b)]).toEqual(["drive", true]);
  });

  it("先に追撃でアタックし、巨人がまたチャージ状態になったときも同じ。ドライブ状態の間は、エンドを選べる（U-02・Q-013）", () => {
    const b = start({ trumps: ["H5", "D9"], field: ["HK+DK", "-C10"] });
    pursue(b);
    attackWith(b, "HK+DK");
    // 巨人はドライブ状態なので、直接のアタックが残っていても、エンドできる（Q-013）
    expect([states(b.me)["HK+DK"], canPlay(b.session, "action.attack"), canEnd(b)]).toEqual(["drive", true, true]);
    act(b.session, { action: "action.rest" });
    finish(b.session);
    expect([states(b.me)["HK+DK"], canEnd(b)]).toEqual(["charge", false]);
    act(b.session, { action: "action.attack" });
    passToChoice(b.session);
    expect(choices(b.session)).toEqual(["HK+DK"]);
  });
});

describe("追撃のアタックを無効にする", () => {
  it("アタックにはキーカードがないので、相殺・悪あがき・カウンター策士召喚では無効にできない。♡4 休戦だけ", () => {
    const b = start({}, { trumps: ["D4", "C10"], hand: ["C9", "C8"] });
    pursue(b);
    pass(b.session);
    expect([waiting(b.session).playerId, canPlay(b.session, "action.reckoning"), canPlay(b.session, "action.lastDitch")]).toEqual([b.foeKey, false, false]);

    const other = start({}, { trumps: ["DJ", "H4"], hand: ["C10", "C8"], field: ["C7"] });
    pursue(other);
    pass(other.session);
    expect(canPlay(other.session, "action.retreat")).toBe(true);
    play(other.session, other.foe, "action.counterSummonStrategist", ["C10"]); // 当てはまるリクエストがないので、召喚だけ
    for (let i = 0; i < 10 && stage(other.session).includes("counterSummonStrategist"); i++) waiting(other.session).source.type === "ACTION_REQUEST" ? pass(other.session) : submit(other.session, 0);
    expect([stage(other.session), fieldOf(other.foe).sort()]).toEqual([["attack"], ["C7", "DJ+C10"]]);
  });

  it("無効になっても、追撃は使った後。♡5 は裏のままで、ふつうのアタックの1回は残る", () => {
    const b = start({}, { trumps: ["H4"] });
    pursue(b);
    pass(b.session);
    act(b.session, { action: "action.retreat" });
    finish(b.session);
    expect([trumpsOf(b.me), canPlay(b.session, "action.pursuit"), attacksUsed(b), canPlay(b.session, "action.attack"), canEnd(b)]).toEqual([["-H5"], false, 0, true, true]);
  });
});

describe("ブロックとダメージ判定", () => {
  it("追撃のアタックも、ふつうのアタックと同じように、ブロックされ、ダメージ判定をする。装備兵もアタックできる", () => {
    const b = start({ field: ["S5"] }, { field: ["C5"] });
    arm(b.me, "S5", "S9");
    refresh(b.session);
    pursue(b);
    passToChoice(b.session);
    choose(b.session, "S5+S9");
    while (waiting(b.session).source.type === "ACTION_REQUEST") pass(b.session);
    const request = waiting(b.session);
    const blocked = request.patterns.findIndex((p) => request.catalog.effectSelections[p.effectSelectionRef!]?.assignments?.some((a: any) => a.selectedUnitIds.length > 0));
    submit(b.session, blocked);
    finish(b.session);
    expect([fieldOf(b.me), fieldOf(b.foe), resolved(b.session, "action.damageJudge").length]).toEqual([["S5+S9"], [], 1]);
  });
});
