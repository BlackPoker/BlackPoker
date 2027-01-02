/**
 * ライフを触る切札 ドレイン・救済・修繕と、そのアクション（#743）。
 *
 * 公式の文は tools/actionlist/original/act-frame.yaml の drain・salvation・repair と、切札♠3・♡8・♢8、act.yaml の mountSoldier（装備）。
 * 作者の答えは docs/work7a_extra_frame_rule_questions.md の Q-006（修繕）・Q-009（救済。design-notes.rst の BDR-7）・Q-012（ドレイン）。
 */
import { describe, expect, it } from "vitest";
import { GameSession } from "../../engine/session/GameSession";
import { iterateZoneCards } from "../../domain/rules/PlayerZones";
import { isRequestableFromEffect } from "../../engine/rules/effectRequestHandlers";
import { act, arm, Board, board, canPlay, code, codes, extraRules, fieldOf, findPattern, fog, name, pass, passAll, play, putUnit, refresh, resolved, saveAndLoad, setGrave, setHand, settle, Side, submit, takeCard, toFoesTurn, unitOf, waiting } from "./extraGame";

const definition = (action: string): any => extraRules.actions.find((a) => a.id === action);
const drive = (player: any, ...cards: string[]) => cards.forEach((card) => (unitOf(player, card).state = "drive"));
const stage = (session: GameSession): string[] => session.state.stage.requests.map((r: any) => r.actionId);
const graveTop = (player: any): string | undefined => codes(player.grave)[player.grave.flatMap((e: any) => e.cards ?? [e]).findIndex((c: any) => c.id === player.graveTopCardId)];

/** 今の依頼の選択肢を、札の名前で書いたもの（ユニット、墓地の札、並べている順） */
const choices = (session: GameSession): string[] => {
  const { source, catalog, patterns } = waiting(session);
  expect(source.type).not.toBe("ACTION_REQUEST");
  const cards = Object.values<any>(session.state.players).flatMap((p) => [...p.field, ...p.grave].flatMap((e: any) => e.cards ?? [e]));
  const units = Object.values<any>(session.state.players).flatMap((p) => p.field);
  const names = new Map<string, string>([...cards.map((c: any) => [c.id, code(c)] as const), ...units.map((u: any) => [u.unitId, name(u)] as const)]);
  return patterns.map((p) => (p.orderSelectionRef !== undefined ? catalog.orderSelections![p.orderSelectionRef].orderedIds : catalog.effectSelections[p.effectSelectionRef!].selectedValues!).map((id) => names.get(id)).join(" "));
};
const choose = (session: GameSession, want: string) => {
  const index = choices(session).indexOf(want);
  if (index < 0) throw new Error(`選べない: ${want}（${choices(session).join(" / ")}）`);
  submit(session, index);
};
/** 札を並べる順を、上から1枚ずつ選ぶ。例: "S5 H4 D3" */
const putInOrder = (session: GameSession, order: string) => {
  const cards = order.split(" ");
  for (let i = 1; i < cards.length; i++) choose(session, cards.slice(0, i).join(" "));
};
const isOrder = (session: GameSession) => waiting(session).patterns.every((p) => p.orderSelectionRef !== undefined);
/** 全部の置き場と、ステージのキーカードの札 */
const allCards = (state: any): string[] => [...Object.values<any>(state.players).flatMap((p) => [...iterateZoneCards(p)].map(({ card }) => card)), ...state.stage.requests.flatMap((r: any) => r.keyCards ?? [])].map((c) => c.id).sort();
const expectSameCards = ({ session }: Board, before: any) => expect(allCards(session.state)).toEqual(allCards(before));

/** 起動条件：自分の表切札に、その切札があるときだけリクエストできる */
const expectNeedsOwnFaceUpTrump = (action: string, trump: string, mine: Side, theirs: Side = {}) => {
  const can = (my: string[], foes: string[] = []) => canPlay(board({ ...mine, trumps: my }, { ...theirs, trumps: foes }).session, action);
  expect([can([trump]), can([`-${trump}`]), can(["S4"], [trump])]).toEqual([true, false, false]);
};

describe("切札の能力", () => {
  it.each(["s3", "h8", "d8"])("%s は、能力がない（公式の文も「なし」）", (id) => {
    const trump: any = extraRules.components.find((c) => c.id === `trump.${id}`);
    expect([trump.abilities ?? [], trump.text.ability]).toEqual([[], "なし"]);
  });
});

describe("ドレイン：自分の場にいるキャラクター1体をライフの一番下に移す。移せた場合、対象の対戦相手に2点のダメージを与える", () => {
  const start = (field: string[], theirs: Side = {}) => board({ trumps: ["S3"], field }, theirs);
  const drain = (session: GameSession) => {
    act(session, { action: "action.drain" });
    while (stage(session).includes("action.drain") && waiting(session).source.type === "ACTION_REQUEST") pass(session);
  };

  it("起動条件：自分の表切札に「ドレイン」がある", () => {
    expectNeedsOwnFaceUpTrump("action.drain", "S3", { field: ["S5"] });
  });

  it("魔法・直接・通常・メイン。コストもキーカードもない。ステージに積まれ、相手のターンには使えない", () => {
    expect([definition("action.drain").type, definition("action.drain").cost, definition("action.drain").key]).toEqual(["magic", undefined, undefined]);
    const b = start(["S5"], { field: ["C5"], hand: ["H9"] });
    const before = [b.me.life.length, b.me.hand.length];
    act(b.session, { action: "action.drain" });
    expect([stage(b.session), b.me.life.length, b.me.hand.length, fieldOf(b.me)]).toEqual([["action.drain"], ...before, ["S5"]]);
    passAll(b.session, () => 0);
    toFoesTurn(b);
    play(b.session, b.foe, "action.up", ["H9"], b.foe.field[0].unitId);
    pass(b.session);
    expect([waiting(b.session).playerId, canPlay(b.session, "action.drain")]).toEqual([b.myKey, false]);
  });

  it("対象は、対戦相手1人だけ", () => {
    const { session, foeKey } = start(["S5"]);
    const { catalog, patterns } = waiting(session);
    const targets = patterns.filter((p) => p.kind === "ACTION" && catalog.actions[p.actionSelectionRef!].actionId === "action.drain").map((p) => catalog.targetSelections[p.targetSelectionRef!]);
    expect(targets.map((t) => [t.targetType, t.targetPlayerKey])).toEqual([["player", foeKey]]);
  });

  it("移すキャラクターは、解決するときに選ぶ。兵士も防壁も、ドライブ状態でも選べる。相手のキャラクターは選べない。必ず1体を選ぶ", () => {
    const { session, me } = start(["S5", "-H4", "JJoker"], { field: ["C5", "-C6"] });
    drive(me, "S5");
    refresh(session);
    drain(session);
    expect(choices(session)).toEqual(["S5", "H4", "JJoker"]);
  });

  it.each([["S5", "一般兵"], ["-H4", "防壁"]])("%s（%s）が、ライフの一番下に移り、対戦相手が2点のダメージを受ける", (card) => {
    const b = start([card, "SK"], { field: ["C5"] });
    const before = structuredClone(b.session.state);
    const [life, foesLife] = [codes(b.me.life), codes(b.foe.life)];
    drain(b.session);
    choose(b.session, card.replace("-", ""));
    expect(b.session.state.players[b.myKey].life.map(code)).toEqual([...life, card.replace("-", "")]);
    expect([codes(b.foe.life), choices(b.session)]).toEqual([foesLife.slice(2), foesLife.slice(0, 2)]);
    settle(b.session);
    expect([fieldOf(b.me), fieldOf(b.foe)]).toEqual([["SK"], ["C5"]]);
    expectSameCards(b, before);
  });

  it("装備兵は、カードを全部移す。下に置く順は、オーナーが上から決める（Q-012）", () => {
    const { session, me, myKey } = start(["S5", "H4"]);
    arm(me, "S5", "S9");
    arm(me, "S5", "S2");
    refresh(session);
    const { length } = me.life;
    drain(session);
    choose(session, "S5+S9+S2");
    expect([waiting(session).playerId, choices(session), me.field.length, me.life.length]).toEqual([myKey, ["S5", "S9", "S2"], 2, length]);
    putInOrder(session, "S2 S5 S9");
    expect(codes(me.life).slice(length)).toEqual(["S2", "S5", "S9"]);
    expect(fieldOf(me)).toEqual(["H4"]);
  });

  it("自分の場にキャラクターがいなければ、移せないので、ダメージも与えない", () => {
    const { session, me, foe } = start([], { field: ["C5"] });
    const before = [codes(me.life), codes(foe.life)];
    drain(session);
    expect([waiting(session).source.type, [codes(me.life), codes(foe.life)], resolved(session, "action.drain").length]).toEqual(["ACTION_REQUEST", before, 1]);
  });

  it("リクエストした後に、最後のキャラクターがいなくなっても、ダメージは与えない。切札が裏になっただけなら、ふつうに解決する", () => {
    for (const change of ["field", "trump"] as const) {
      const { session, me, foe } = start(["S5"]);
      const { length } = foe.life;
      act(session, { action: "action.drain" });
      if (change === "field") me.life.push(...me.field.pop().cards);
      else me.trumps[0].face = "down";
      refresh(session);
      while (stage(session).length > 0 && waiting(session).source.type === "ACTION_REQUEST") pass(session);
      if (change === "trump") choose(session, "S5");
      expect(length - foe.life.length).toBe(change === "field" ? 0 : 2);
    }
  });

  it("対戦相手のライフが2枚以下なら、対戦相手が負ける", () => {
    const { session, foe, myKey } = start(["S5"]);
    foe.grave.push(...foe.life.splice(2));
    refresh(session);
    drain(session);
    choose(session, "S5");
    submit(session, 0); // 墓地の一番上
    expect(session.advance()).toMatchObject({ type: "FINISHED", result: { winner: myKey } });
  });

  it("要塞は、♠のキーカードを含むアクションだけを防ぐ。ドレインはキーカードがないので、2点を受ける", () => {
    const { session, foe } = start(["S5"], { trumps: ["C9"], field: ["C5"] });
    const { length } = foe.life;
    drain(session);
    choose(session, "S5");
    expect(length - foe.life.length).toBe(2);
  });

  it("英雄やエースを移しても、世代交代は誘発しない（場から墓地へ移ったときだけ）", () => {
    const { session } = start(["SK", "HA"]);
    for (const card of ["SK", "HA"]) {
      drain(session);
      choose(session, card);
      settle(session);
    }
    expect(resolved(session, "action.nextGeneration")).toEqual([]);
  });

  it("アップが付いた兵士を移すと、アップはターンの終わりに片づく。ライフの札には何も残らない", () => {
    const b = start(["S5", "S6"], { field: ["C5"] });
    fog(b.me, b.me.field[0], 3, "HA");
    refresh(b.session);
    const before = structuredClone(b.session.state);
    drain(b.session);
    choose(b.session, "S5");
    settle(b.session);
    expect(Object.keys(b.me.life[b.me.life.length - 1]).sort()).toEqual(Object.keys(b.me.life[0]).sort());
    toFoesTurn(b);
    expect([b.me.fog, codes(b.me.grave).includes("HA")]).toEqual([[], true]);
    expectSameCards(b, before);
  });

  it("1ターンに何回でも使える。キャラクターが1体ずつ減るので、終わりがある", () => {
    const { session, me, foe } = start(["S5", "-H4", "D3"]);
    const { length } = foe.life;
    for (const card of ["S5", "H4", "D3"]) {
      drain(session);
      choose(session, card);
      settle(session);
    }
    expect([fieldOf(me), length - foe.life.length]).toEqual([[], 6]);
  });
});

describe("救済：サイズがキーカードの数字以上である全ての兵士を、各オーナーのライフの一番上に移す。各オーナーは、カードを好きな順に並べる", () => {
  const start = (key: string, field: string[], theirs: string[] = [], prepare: (b: Board) => void = () => {}) => {
    const b = board({ trumps: ["H8"], field, hand: [key] }, { field: theirs });
    prepare(b);
    refresh(b.session);
    return b;
  };
  const save = ({ session, me }: Board, key: string) => {
    play(session, me, "action.salvation", [key]);
    while (stage(session).length > 0 && waiting(session).source.type === "ACTION_REQUEST") pass(session);
  };

  it("起動条件：自分の表切札に「救済」がある", () => {
    expectNeedsOwnFaceUpTrump("action.salvation", "H8", { field: ["S5"], hand: ["H5"] });
  });

  it("魔法・直接・通常・クイック。コストはない。相手のターンにも使え、ステージに積まれる", () => {
    expect([definition("action.salvation").type, definition("action.salvation").cost]).toEqual(["magic", undefined]);
    const b = board({ trumps: ["H8"], field: ["S9"], hand: ["H5"] }, { field: ["C6"], hand: ["H9"] });
    toFoesTurn(b);
    setHand(b.me, ["H5"]);
    refresh(b.session);
    play(b.session, b.foe, "action.up", ["H9"], b.foe.field[0].unitId);
    pass(b.session);
    const { length } = b.me.life;
    play(b.session, b.me, "action.salvation", ["H5"]);
    expect([stage(b.session), b.me.life.length]).toEqual([["action.up", "action.salvation"], length]);
  });

  it.each([["HA", true], ["H10", true], ["HK", true], ["S5", false], ["JJoker", false]])("キーカードは、手札の♡A〜K だけ（%s：%s）", (key, can) => {
    expect(canPlay(start(key, ["S5"]).session, "action.salvation")).toBe(can);
  });

  it("サイズがキーカードの数字以上の兵士が、両者とも全部、ライフの一番上に移る。同じ数字も入る。小さい兵士と、防壁は動かない", () => {
    const b = start("H6", ["S5", "S6", "-SK"], ["C6", "D2", "-CQ"]);
    const before = structuredClone(b.session.state);
    const life = [codes(b.me.life), codes(b.foe.life)];
    save(b, "H6");
    settle(b.session);
    expect([fieldOf(b.me), fieldOf(b.foe)]).toEqual([["S5", "SK"], ["D2", "CQ"]]);
    expect([codes(b.me.life), codes(b.foe.life)]).toEqual([["S6", ...life[0]], ["C6", ...life[1]]]);
    // キーカードは、解決した後に墓地へ
    expect(graveTop(b.me)).toBe("H6");
    expectSameCards(b, before);
  });

  it.each([
    ["HJ", ["S10", "SJ", "SQ", "SK"], ["S10"]], // 英雄は 11・12・13
    ["H2", ["SA", "S2"], ["SA"]], // エースは 1
    ["HA", ["SA", "JJoker"], ["JJoker"]], // 魔術士は 0
  ])("英雄・エース・魔術士のサイズ：%s で、%s のうち %s が残る", (key, field, left) => {
    const b = start(key, field);
    save(b, key);
    while (isOrder(b.session)) submit(b.session, 0);
    expect(fieldOf(b.me)).toEqual(left);
  });

  it("サイズは、解決するときのもの。アップ・ダウンを足し引きし、装備兵は合計で比べる（Q-009）", () => {
    const b = start("H7", ["S5", "S7", "D3"], [], ({ me, foe }) => {
      fog(me, me.field[0], 2, "HA"); // 5 → 7
      fog(foe, me.field[1], -1, "SA"); // 7 → 6
      arm(me, "D3", "D4"); // 7
    });
    save(b, "H7");
    putInOrder(b.session, "S5 D3 D4");
    expect(fieldOf(b.me)).toEqual(["S7"]);
    // リクエストした後に、重ねてアップを使う
    const late = start("H9", ["S7"], []);
    setHand(late.me, ["H9", "H3", "D10"]);
    refresh(late.session);
    play(late.session, late.me, "action.salvation", ["H9"]);
    play(late.session, late.me, "action.up", ["H3"], late.me.field[0].unitId);
    passAll(late.session);
    expect([fieldOf(late.me), code(late.me.life[0])]).toEqual([[], "S7"]);
  });

  it("各オーナーが、自分のカードを全部まとめて、上から好きな順に並べる。同じ兵士のカードが離れてもよい（BDR-7）", () => {
    const b = start("H4", ["S5", "H9"], ["C6", "C7"], ({ me }) => arm(me, "S5", "S8"));
    save(b, "H4");
    expect([waiting(b.session).playerId, choices(b.session)]).toEqual([b.myKey, ["S5", "S8", "H9"]]);
    putInOrder(b.session, "S8 H9 S5");
    expect([waiting(b.session).playerId, choices(b.session)]).toEqual([b.foeKey, ["C6", "C7"]]);
    // まだ1枚も動いていない（カードは同時に動く）
    expect([fieldOf(b.me), fieldOf(b.foe)]).toEqual([["S5+S8", "H9"], ["C6", "C7"]]);
    choose(b.session, "C7");
    expect([codes(b.me.life).slice(0, 3), codes(b.foe.life).slice(0, 2)]).toEqual([["S8", "H9", "S5"], ["C7", "C6"]]);
    expect([fieldOf(b.me), fieldOf(b.foe)]).toEqual([[], []]);
  });

  it("順を決めるのは、ターンプレイヤーが先。相手のターンに使ったときは、相手が先（BDR-7）", () => {
    const b = board({ trumps: ["H8"], field: ["S9", "S10"] }, { field: ["C6", "C7"], hand: ["H9"] });
    toFoesTurn(b);
    setHand(b.me, ["H5"]);
    refresh(b.session);
    play(b.session, b.foe, "action.up", ["H9"], b.foe.field[0].unitId);
    pass(b.session);
    play(b.session, b.me, "action.salvation", ["H5"]);
    pass(b.session);
    pass(b.session);
    expect([waiting(b.session).playerId, choices(b.session)]).toEqual([b.foeKey, ["C6", "C7"]]);
    choose(b.session, "C6");
    expect([waiting(b.session).playerId, choices(b.session)]).toEqual([b.myKey, ["S9", "S10"]]);
  });

  it("並べた順は、決めた本人だけが知る。後から決める相手への依頼にも、記録にも出ない（BDR-7）", () => {
    const b = start("H4", ["S5", "H9", "D10"], ["C6", "C7"], ({ me }) => arm(me, "S5", "S6"));
    save(b, "H4");
    const run = (order: string) => {
      const session = saveAndLoad(b.session);
      putInOrder(session, order);
      const asked = waiting(session);
      expect(asked.playerId).toBe(b.foeKey);
      const { decisionId: _, ...rest } = asked as any;
      choose(session, "C6");
      const moved = session.logRecorder.getMatchLog().events.filter((e) => e.type === "card.moved" && e.from.kind === "zone" && e.from.zone === "field").map((e: any) => e.cardId);
      return { asked: JSON.stringify(rest), moved, life: codes(session.state.players[b.myKey].life).slice(0, 4) };
    };
    const [one, other] = [run("S5 S6 H9 D10"), run("D10 S6 S5 H9")];
    expect([one.life, other.life]).toEqual([["S5", "S6", "H9", "D10"], ["D10", "S6", "S5", "H9"]]);
    expect(other.asked).toBe(one.asked);
    expect(other.moved).toEqual(one.moved);
  });

  it("当てはまる兵士がいなければ、何も起きない", () => {
    const b = start("HK", ["S5"], ["C6", "-CK"]);
    const life = [codes(b.me.life), codes(b.foe.life)];
    save(b, "HK");
    expect([waiting(b.session).source.type, [codes(b.me.life), codes(b.foe.life)], fieldOf(b.foe)]).toEqual(["ACTION_REQUEST", life, ["C6", "CK"]]);
  });

  it("途中で保存して戻しても、同じところから続けられる", () => {
    const b = start("H4", ["S5", "H9", "D10"], ["C6", "C7"]);
    save(b, "H4");
    choose(b.session, "H9");
    const restored = saveAndLoad(b.session);
    choose(restored, "H9 D10");
    choose(restored, "C7");
    expect(Object.values<any>(restored.state.players).flatMap((p) => codes(p.life).slice(0, 3)).join()).toContain("H9,D10,S5");
    // もとの対戦は、別の順で続けられる
    choose(b.session, "H9 S5");
    choose(b.session, "C6");
    expect(codes(b.me.life).slice(0, 3)).toEqual(["H9", "S5", "D10"]);
  });

  it("世代交代は誘発しない。ダメージもない", () => {
    const b = start("HJ", ["SK"], ["CQ"]);
    save(b, "HJ");
    passAll(b.session);
    expect([resolved(b.session, "action.nextGeneration"), code(b.me.life[0]), code(b.foe.life[0])]).toEqual([[], "SK", "CQ"]);
  });

  it("アタックしている兵士を戻しても、戦闘は止まらずに終わる", () => {
    const b = board({ field: ["S9", "S4"] }, { trumps: ["H8"], field: ["C5"], hand: ["H7", "H9"] });
    act(b.session, { action: "action.attack" });
    while (waiting(b.session).source.type === "ACTION_REQUEST") pass(b.session);
    choose(b.session, "S9 S4");
    // ブロックやダメージ判定に割り込めるところで、救済を使う
    let used = false;
    for (let i = 0; i < 60 && b.session.state.turnPlayer === b.myKey && b.session.advance().type !== "FINISHED"; i++) {
      const index = waiting(b.session).playerId === b.foeKey ? findPattern(waiting(b.session), { action: "action.salvation" }) : -1;
      if (!used && index >= 0 && b.me.field.some((u: any) => u.battle)) {
        submit(b.session, index);
        used = true;
      } else if (waiting(b.session).source.type === "ACTION_REQUEST") {
        const passing = waiting(b.session).patterns.findIndex((p) => p.kind === "PASS");
        if (passing < 0) break;
        submit(b.session, passing);
      } else submit(b.session, 0);
    }
    expect([used, codes(b.me.life).includes("S9"), stage(b.session)]).toEqual([true, true, []]);
  });
});

describe("修繕：装備アクションの対象にできる兵士なら、同じスートのカードを墓地から1枚選び、「装備」をコストを支払わずにリクエストする", () => {
  const start = (field: string[], grave: string[], more: Side = {}, theirs: Side = {}) => {
    const b = board({ trumps: ["D8"], field, ...more }, theirs);
    setGrave(b.me, ...grave);
    // コスト L で墓地に落ちる札が、選べる札に混ざらないように、ライフの一番上を決めておく
    b.me.life.unshift(takeCard(b.me, "D2"));
    refresh(b.session);
    return b;
  };
  const repair = ({ session, me }: Board, card: string) => act(session, { action: "action.repair", target: unitOf(me, card).unitId });
  const targets = (session: GameSession, me: any): string[] => {
    const { catalog, patterns } = waiting(session);
    return patterns.filter((p) => p.kind === "ACTION" && catalog.actions[p.actionSelectionRef!].actionId === "action.repair")
      .map((p) => name(me.field.find((u: any) => u.unitId === catalog.targetSelections[p.targetSelectionRef!].targetUnitId)));
  };

  it("起動条件：自分の表切札に「修繕」がある", () => {
    expectNeedsOwnFaceUpTrump("action.repair", "D8", { field: ["S5"] });
  });

  it("魔法・直接・即時・メイン。コスト L。相手のターンには使えない", () => {
    const { type, cost, key, request } = definition("action.repair");
    expect([type, cost, key, request]).toEqual(["magic", "L", undefined, { trigger: "direct", speed: "immediate", timing: "main" }]);
    const b = start(["S5"], ["S9", "H3"], {}, { field: ["C5"], hand: ["H9"] });
    const { length } = b.me.life;
    repair(b, "S5");
    expect([length - b.me.life.length, codes(b.me.grave).includes("D2"), stage(b.session)]).toEqual([1, true, []]);
    const other = start(["S5"], ["S9"], {}, { field: ["C5"], hand: ["H9"] });
    toFoesTurn(other);
    play(other.session, other.foe, "action.up", ["H9"], other.foe.field[0].unitId);
    pass(other.session);
    expect(canPlay(other.session, "action.repair")).toBe(false);
  });

  it("対象は、自分の場の兵士1体。装備できない魔術士も選べる。防壁と、相手の兵士は選べない", () => {
    const { session, me } = start(["S5", "-H4", "SK", "JJoker"], ["S9"], {}, { field: ["C5"] });
    drive(me, "S5");
    refresh(session);
    expect(targets(session, me)).toEqual(["S5", "SK", "JJoker"]);
  });

  it("1. 同じスートのカードを、自分の墓地から1枚選ぶ。同じスートがあれば、選ばないことはできない。相手の墓地からは選べない", () => {
    const b = start(["S5"], ["H3", "S9", "SK", "SA", "C4"]);
    setGrave(b.foe, "S7");
    refresh(b.session);
    repair(b, "S5");
    expect([waiting(b.session).playerId, choices(b.session)]).toEqual([b.myKey, ["S9", "SK", "SA"]]);
  });

  it("1. コスト L で墓地に落ちたカードも選べる", () => {
    const b = start(["S5"], ["H3"]);
    b.me.life.unshift(takeCard(b.me, "S9"));
    refresh(b.session);
    repair(b, "S5");
    expect(choices(b.session)).toEqual(["S9"]);
  });

  it("2. 選んだカードをキーカード、対象の兵士を対象にして、「装備」がステージに積まれる。装備のコスト BL は払わない", () => {
    const b = start(["S5", "-H4"], ["S9", "H3"]);
    const before = structuredClone(b.session.state);
    repair(b, "S5");
    const life = b.me.life.length;
    choose(b.session, "S9");
    submit(b.session, 0); // 墓地の残りから一番上を選び直せる（#738）。今のままにする
    const [request] = b.session.state.stage.requests;
    expect([stage(b.session), codes(request.keyCards), request.targets[0].unitId, request.controller]).toEqual([["action.mountSoldier"], ["S9"], unitOf(b.me, "S5").unitId, b.myKey]);
    expect([b.me.life.length, unitOf(b.me, "H4").state, codes(b.me.grave).includes("S9"), request.cost]).toEqual([life, "charge", false, undefined]);
    // どの効果からリクエストしたかが、記録に残る
    expect(request.requestedBy).toEqual({ actionId: "action.repair", requestId: resolved(b.session, "action.repair")[0]?.id ?? expect.any(String) });
    expect(b.session.logRecorder.getMatchLog().events.filter((e) => e.type === "request.created").map((e: any) => [e.actionRef, e.requestedBy?.actionId])).toEqual([["action.repair", undefined], ["action.mountSoldier", "action.repair"]]);
    // まだ装備していない。リクエストした本人が、続けて行動できる
    expect([fieldOf(b.me), waiting(b.session).playerId, waiting(b.session).source.type]).toEqual([["S5", "H4"], b.myKey, "ACTION_REQUEST"]);
    expectSameCards(b, before);
  });

  it("2. 装備が解決すると、装備兵になる。もう装備兵でも、英雄でも、エースでもよい", () => {
    const b = start(["S5", "HK", "DA"], ["S9", "H3", "D6"]);
    arm(b.me, "S5", "S4");
    refresh(b.session);
    const before = structuredClone(b.session.state);
    for (const [card, key] of [["S5", "S9"], ["HK", "H3"], ["DA", "D6"]]) {
      repair(b, card);
      choose(b.session, key);
      passAll(b.session);
    }
    expect([fieldOf(b.me), b.me.field.map((u: any) => u.kind)]).toEqual([["S5+S4+S9", "HK+H3", "DA+D6"], ["装備兵", "装備兵", "装備兵"]]);
    expectSameCards(b, before);
  });

  it("2. 選んだカードが墓地の一番上だったら、残りから一番上を選んでから、装備がステージに残る", () => {
    const b = start(["S5"], ["C4", "H3"]);
    b.me.life.unshift(takeCard(b.me, "S9"));
    refresh(b.session);
    repair(b, "S5");
    choose(b.session, "S9"); // コストで落ちたばかりの、一番上の札
    expect([waiting(b.session).source.type, choices(b.session).sort()]).toEqual(["ZONE_TOP_SELECTION", ["C4", "H3"]]);
    choose(b.session, "H3");
    expect([graveTop(b.me), stage(b.session), waiting(b.session).source.type]).toEqual(["H3", ["action.mountSoldier"], "ACTION_REQUEST"]);
  });

  it("2. 装備は通常なので、相手がカウンターできる。無効になると、キーカードは墓地へ戻り、兵士はそのまま（Q-006）", () => {
    const b = start(["S5"], ["S9", "H3"], {}, { field: ["-C5"], hand: ["C9", "D3"] });
    repair(b, "S5");
    choose(b.session, "S9");
    submit(b.session, 0); // 墓地の残りから一番上を選び直せる（#738）。今のままにする
    pass(b.session);
    expect(waiting(b.session).playerId).toBe(b.foeKey);
    act(b.session, { action: "action.counter" });
    passAll(b.session);
    expect([fieldOf(b.me), graveTop(b.me), stage(b.session)]).toEqual([["S5"], "S9", []]);
  });

  it("2. 装備が解決する前に、対象の兵士がいなくなったら、キーカードは墓地へ戻る（Q-006）", () => {
    const b = start(["S5", "S6"], ["S9", "H3"]);
    repair(b, "S5");
    choose(b.session, "S9");
    b.me.life.push(...b.me.field.shift().cards);
    refresh(b.session);
    passAll(b.session);
    expect([fieldOf(b.me), graveTop(b.me)]).toEqual([["S6"], "S9"]);
  });

  it("2. 装備をリクエストした後に、切札が裏になっても、装備は解決する", () => {
    const b = start(["S5"], ["S9", "H3"]);
    repair(b, "S5");
    choose(b.session, "S9");
    b.me.trumps[0].face = "down";
    refresh(b.session);
    passAll(b.session);
    expect(fieldOf(b.me)).toEqual(["S5+S9"]);
  });

  it("3. 同じスートのカードが墓地になければ、対象の兵士を墓地に移す。英雄なら、世代交代が誘発する", () => {
    const b = start(["SK", "S6"], ["H3", "C4"]);
    repair(b, "SK");
    settle(b.session);
    passAll(b.session);
    expect([fieldOf(b.me), codes(b.me.grave).includes("SK"), resolved(b.session, "action.nextGeneration").map((r) => r.controller), resolved(b.session, "action.mountSoldier")]).toEqual([["S6"], true, [b.myKey], []]);
  });

  it("装備の対象にできない魔術士は、何も起きない。墓地にも移さず、コストも戻らない（Q-006）", () => {
    for (const grave of [["S9", "H3"], ["JJoker", "H3"]]) {
      const b = start(["JJoker"], []);
      setGrave(b.me, ...grave.filter((c) => c !== "JJoker" || b.me.life.some((x: any) => code(x) === c)));
      refresh(b.session);
      const { length } = b.me.life;
      repair(b, "JJoker");
      expect([waiting(b.session).source.type, fieldOf(b.me), length - b.me.life.length, stage(b.session)]).toEqual(["ACTION_REQUEST", ["JJoker"], 1, []]);
    }
  });

  it("ライフが1枚のときに使うと、コストで0枚になり、解決が終わったところで負ける", () => {
    const b = start(["S5"], ["S9", "H3"]);
    b.me.grave.push(...b.me.life.splice(1));
    refresh(b.session);
    repair(b, "S5");
    expect(waiting(b.session).source.type).toBe("EFFECT_RESOLUTION");
    choose(b.session, "S9");
    settleUnlessFinished(b.session);
    expect(b.session.advance()).toMatchObject({ type: "FINISHED", result: { winner: b.foeKey } });
  });

  it("装備がステージにある間は、メインの修繕はもう使えない。解決した後なら、同じターンに何回でも使える", () => {
    const b = start(["S5"], ["S9", "S4", "H3"]);
    repair(b, "S5");
    choose(b.session, "S9");
    expect(canPlay(b.session, "action.repair")).toBe(false);
    passAll(b.session);
    repair(b, "S5");
    choose(b.session, "S4");
    passAll(b.session);
    expect(fieldOf(b.me)).toEqual(["S5+S9+S4"]);
  });

  it("途中で保存して戻しても、別のカードを選べる", () => {
    const b = start(["S5"], ["S9", "S4", "H3"]);
    repair(b, "S5");
    const other = saveAndLoad(b.session);
    choose(b.session, "S9");
    choose(other, "S4");
    const saved = saveAndLoad(b.session);
    for (const session of [other, saved]) passAll(session);
    expect([fieldOf(other.state.players[b.myKey]), fieldOf(saved.state.players[b.myKey])]).toEqual([["S5+S4"], ["S5+S9"]]);
  });
});

describe("効果の中で別のアクションをリクエストする命令", () => {
  /** 修繕の効果の、アクションの名前とカードの条件を書き換えて使う */
  const start = (action: string, field: string, grave: string[], sameSuit = true) => {
    const b = board({ trumps: ["D8"], field: [field] });
    setGrave(b.me, ...grave);
    refresh(b.session);
    const text = JSON.stringify(extraRules).split(`"action":"action.mountSoldier"`).join(`"action":"${action}"`);
    const rules = JSON.parse(sameSuit ? text : text.replace(`"condition":{"sameSuitAsTarget":true}`, `"condition":{}`));
    const session = GameSession.fromSnapshot(JSON.parse(JSON.stringify(b.session.createSnapshot())), rules);
    act(session, { action: "action.repair" });
    while (waiting(session).source.type === "ZONE_TOP_SELECTION") submit(session, 0);
    return { session, me: session.state.players[b.myKey] };
  };

  it("装備のほかでも、同じ条件のアクションなら、同じように使える（アップ）", () => {
    const { session, me } = start("action.up", "H5", ["H9", "C4", "S3"]);
    choose(session, "H9");
    expect(stage(session)).toEqual(["action.up"]);
    passAll(session);
    expect([me.fog.map((f: any) => [f.componentId, f.bindings.amount]), fieldOf(me)]).toEqual([[["fog.up", 9]], ["H5"]]);
  });

  it("キーカードがアクションの条件に合わなければ、止まる（スートの違う装備）", () => {
    const { session } = start("action.mountSoldier", "S5", ["H9", "C4", "S3"], false);
    expect(() => choose(session, "H9")).toThrow(/対象にできないユニットです.*fail-closed/);
  });

  it("キーカードがアクションの条件に合わなければ、止まる（魔術士をキーカードにした装備）", () => {
    const { session } = start("action.mountSoldier", "S5", ["JJoker", "C4", "S3"], false);
    expect(() => choose(session, "JJoker")).toThrow(/キーカードが要求される条件を満たしていません.*fail-closed/);
  });

  // アタックは、追撃でリクエストできるようになった（#671）ので、例をサーチに替えた
  it("リクエストできないアクションと、対象のないアクションなら、止まる", () => {
    expect(() => start("action.search", "S5", ["S9", "C4"])).toThrow(/効果の中でリクエストできないアクションです.*fail-closed/);
    expect(() => start("action.attack", "S5", ["S9", "C4"])).toThrow(/対象のないアクションです.*fail-closed/);
  });

  it("対象のあるアクションでリクエストできるのは、直接・通常で、キーカードが1枚の、キーユニットのないものだけ。回数の制限は、直接のリクエストだけを数えるとき（#671）だけ", () => {
    const mount = definition("action.mountSoldier") as any;
    const { key: _, ...withoutKey } = mount;
    expect(isRequestableFromEffect(mount)).toBe(true);
    expect(isRequestableFromEffect({ ...mount, request: { ...mount.request, usageLimit: { scope: "turn", max: 1, counts: "direct" } } })).toBe(true);
    for (const other of [
      { ...mount, request: { ...mount.request, trigger: "triggered" } },
      { ...mount, request: { ...mount.request, speed: "immediate" } },
      { ...mount, request: { ...mount.request, usageLimit: { scope: "turn", max: 1 } } },
      { ...mount, keyUnit: { characterType: "soldier" } },
      { ...mount, key: { ...mount.key, count: 2 } },
      withoutKey,
    ]) expect(isRequestableFromEffect(other)).toBe(false);
  });
});

function settleUnlessFinished(session: GameSession): void {
  for (let step = session.advance(); step.type === "WAITING_FOR_DECISION" && step.request.source.type !== "ACTION_REQUEST"; step = session.advance()) submit(session, 0);
}

describe("3枚と、ほかの切札", () => {
  it("修繕で作った装備兵を、ドレインでライフに戻す", () => {
    const b = board({ trumps: ["D8", "S3"], field: ["S5"] });
    setGrave(b.me, "S9", "H3");
    refresh(b.session);
    const before = structuredClone(b.session.state);
    act(b.session, { action: "action.repair" });
    choose(b.session, "S9");
    passAll(b.session, () => 0);
    act(b.session, { action: "action.drain" });
    while (waiting(b.session).source.type === "ACTION_REQUEST" && stage(b.session).length > 0) pass(b.session);
    choose(b.session, "S5+S9");
    choose(b.session, "S9");
    expect(codes(b.me.life).slice(-2)).toEqual(["S9", "S5"]);
    settle(b.session);
    expectSameCards(b, before);
  });

  it("ファントムリバースで兵士にした札も、救済で戻る", () => {
    const b = board({ trumps: ["H7", "H8"], field: ["-S9"], hand: ["H5"] });
    act(b.session, { action: "action.phantomReverse" });
    passAll(b.session);
    play(b.session, b.me, "action.salvation", ["H5"]);
    passAll(b.session);
    expect([fieldOf(b.me), code(b.me.life[0])]).toEqual([[], "S9"]);
  });

  it("このターンに場に出した兵士も、ドレインで選べる", () => {
    const b = board({ trumps: ["S3"], hand: ["D9"], field: ["-S6"] });
    play(b.session, b.me, "action.summonSoldier", ["D9"]);
    passAll(b.session);
    putUnit(b.me, "D3");
    refresh(b.session);
    act(b.session, { action: "action.drain" });
    while (waiting(b.session).source.type === "ACTION_REQUEST") pass(b.session);
    expect(choices(b.session)).toEqual(["S6", "D9", "D3"]);
  });
});
