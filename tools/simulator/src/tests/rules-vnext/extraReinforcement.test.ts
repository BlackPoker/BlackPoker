/**
 * 切札♡2 援軍と、そのアクション（#757）。
 *
 * 公式の文は tools/actionlist/original/act-frame.yaml の summonReinforcement（切札♡2）。
 * 作者の答えは docs/work7a_extra_frame_rule_questions.md の Q-012 の「援軍」と、#674 の本文の「追加確認」：
 * 使った本人だけが2枚を見る。1枚を選んで兵士として表向き・チャージ状態で出し、残る1枚を裏向きでライフの一番下へ。
 * ライフが1枚なら、その1枚を場に出して終わり、その後はふつうの勝敗判定。
 */
import { describe, expect, it } from "vitest";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { findLeaks, idsIn, requestText, withOtherHiddenCards } from "../decision/hiddenIdLeak";
import { GameSession } from "../../engine/session/GameSession";
import { act, Board, board, canPlay, codes, extraRules, fieldOf, pass, play, refresh, resolved, saveAndLoad, Side, submit, takeCard, toFoesTurn, unitOf, waiting } from "./extraGame";
import { expectSameCards, passToChoice, stage } from "./extraPairs";

const ACTION = "action.summonReinforcement";
const definition: any = extraRules.actions.find((a) => a.id === ACTION);
const trump: any = extraRules.components.find((c) => c.id === "trump.h2");

/** ♡2 が表で、防壁（♠5）が場にいる盤面。life は、ライフの一番上から並べる札（1枚目は、コスト L で払われる） */
const start = (life: string[], mine: Side = {}, theirs: Side = {}): Board => {
  const b = board({ trumps: ["H2"], field: ["-S5"], ...mine }, theirs);
  b.me.life.unshift(...life.map((c) => takeCard(b.me, c)));
  refresh(b.session);
  return b;
};
const request = ({ session }: Board) => act(session, { action: ACTION });
/** 援軍をリクエストして、選ぶ所まで進める */
const toChoice = (b: Board): void => { request(b); passToChoice(b.session); };
/** 選べる札（札の名前） */
const choices = ({ session, me }: Board): string[] => {
  const { source, catalog, patterns } = waiting(session);
  expect([source.type, (source as any).sourceActionId]).toEqual(["EFFECT_RESOLUTION", ACTION]);
  return patterns.map((p) => catalog.effectSelections[p.effectSelectionRef!].selectedValues!.map((id) => codes(me.life.filter((c: any) => c.id === id)).join()).join(" "));
};
const choose = (b: Board, card: string): void => submit(b.session, choices(b).indexOf(card));

describe("援軍の定義", () => {
  it("切札♡2 は、能力がない。魔法・直接・通常・メイン、コスト BL。キーカードも対象もない", () => {
    expect([trump.name, trump.ruby, trump.abilities ?? [], trump.text.ability]).toEqual(["援軍", "えんぐん", [], "なし"]);
    expect([definition.name, definition.ruby, definition.type, definition.request, definition.cost, definition.key, definition.targets])
      .toEqual(["援軍", "えんぐん", "magic", { trigger: "direct", speed: "normal", timing: "main" }, "BL", undefined, undefined]);
  });

  it("起動条件：自分の表切札に「援軍」がある", () => {
    const can = (mine: string[], theirs: string[] = []) => canPlay(board({ trumps: mine, field: ["-S5"] }, { trumps: theirs }).session, ACTION);
    expect([can(["H2"]), can(["-H2"]), can(["S4"], ["H2"])]).toEqual([true, false, false]);
  });

  it("コスト BL：防壁1体をドライブし、ライフを1枚墓地へ移してから、ステージに積む。防壁がいなければ使えない。相手のターンには使えない", () => {
    const b = start(["C2", "C3", "C4"]);
    const length = b.me.life.length;
    request(b);
    while (waiting(b.session).source.type === "ZONE_TOP_SELECTION") submit(b.session, 0);
    expect([stage(b.session), b.me.field[0].state, b.me.life.length, codes(b.me.grave).includes("C2")]).toEqual([["summonReinforcement"], "drive", length - 1, true]);
    expect(canPlay(board({ trumps: ["H2"], field: ["S5"] }).session, ACTION)).toBe(false);

    const later = board({ trumps: ["H2"], field: ["-S5"] }, { field: ["C5"], hand: ["H9"] });
    toFoesTurn(later);
    play(later.session, later.foe, "action.up", ["H9"], later.foe.field[0].unitId);
    pass(later.session);
    expect([waiting(later.session).playerId, canPlay(later.session, ACTION)]).toEqual([later.myKey, false]);
  });
});

describe("自分のライフの一番上からカードを2枚確認し、その中から1枚を選んで兵士として表向きかつチャージ状態で自分の場に出す。残る1枚を自分のライフの一番下に裏向きで移す", () => {
  it.each([["C3", "C4"], ["C4", "C3"]])("コストを払った後の、一番上の2枚（♣3・♣4）だけから選ぶ。%s を出すと、%s が一番下へ移る", (chosen, rest) => {
    const b = start(["C2", "C3", "C4", "C5"]);
    const before = structuredClone(b.session.state);
    toChoice(b);
    expect([waiting(b.session).playerId, choices(b)]).toEqual([b.myKey, ["C3", "C4"]]);
    const life = codes(b.me.life);
    choose(b, chosen);
    expect(fieldOf(b.me)).toEqual(["S5", chosen]);
    expect(b.me.field[1]).toMatchObject({ face: "up", state: "charge", componentId: "character.soldier" });
    expect(codes(b.me.life)).toEqual([...life.slice(2), rest]);
    expectSameCards(b.session, before);
    expect([stage(b.session), resolved(b.session, ACTION).length]).toEqual([[], 1]);
  });

  it("選んでいる間は、ライフの並びも枚数も変わらない", () => {
    const b = start(["C2", "C3", "C4"]);
    request(b);
    while (waiting(b.session).source.type === "ZONE_TOP_SELECTION") submit(b.session, 0);
    const life = codes(b.me.life);
    passToChoice(b.session);
    expect(codes(b.me.life)).toEqual(life);
  });

  it.each([["CA", "character.ace"], ["CK", "character.hero"], ["JJoker", "character.magician"]])("%s も、兵士（%s）として出せる", (card, component) => {
    const b = start(["C2", card, "C4"]);
    toChoice(b);
    choose(b, card);
    expect(unitOf(b.me, card)).toMatchObject({ face: "up", state: "charge", componentId: component });
  });

  it("出した兵士は、このターンに場に出たものなので、アタックできない", () => {
    const b = start(["C2", "C3", "C4"], { field: ["-S5", "S6"] });
    toChoice(b);
    choose(b, "C3");
    act(b.session, { action: "action.attack" });
    passToChoice(b.session);
    const { catalog } = waiting(b.session);
    const ids = new Set(catalog.effectSelections.flatMap((e) => e.selectedValues ?? []));
    expect([ids.has(unitOf(b.me, "C3").unitId), ids.has(unitOf(b.me, "S6").unitId)]).toEqual([false, true]);
  });

  it("解決する前に切札が裏になっても、兵士を出す", () => {
    const b = start(["C2", "C3", "C4"]);
    request(b);
    b.me.trumps[0].face = "down";
    refresh(b.session);
    passToChoice(b.session);
    choose(b, "C3");
    expect(fieldOf(b.me)).toEqual(["S5", "C3"]);
  });

  it("キーカードがないので、カウンターの対象にならない", () => {
    const b = start(["C2", "C3", "C4"], { hand: ["S9"] }, { field: ["C5"], hand: ["CK", "C10", "D2", "D3"] });
    request(b);
    while (waiting(b.session).playerId !== b.foeKey) waiting(b.session).source.type === "ACTION_REQUEST" ? pass(b.session) : submit(b.session, 0);
    expect(canPlay(b.session, "action.counter")).toBe(false);
  });

  it("選んでいる途中で保存して、戻しても、続けられる", () => {
    const b = start(["C2", "C3", "C4", "C5"]);
    toChoice(b);
    const session = saveAndLoad(b.session);
    const again: Board = { ...b, session, me: session.state.players[b.myKey], foe: session.state.players[b.foeKey] };
    expect(choices(again)).toEqual(["C3", "C4"]);
    choose(again, "C4");
    expect([fieldOf(again.me), codes(again.me.life).at(-1)]).toEqual([["S5", "C4"], "C3"]);
  });
});

describe("ライフが足りないとき（コスト BL を払った後の枚数で考える）", () => {
  const withLife = (...cards: string[]): Board => {
    const b = start([]);
    const life = cards.map((c) => takeCard(b.me, c));
    b.me.grave.push(...b.me.life);
    b.me.life = life;
    refresh(b.session);
    return b;
  };

  it("残り2枚：1枚を出し、もう1枚がライフに残る。負けない", () => {
    const b = withLife("C2", "C3", "C4");
    toChoice(b);
    expect(choices(b)).toEqual(["C3", "C4"]);
    choose(b, "C3");
    expect([fieldOf(b.me), codes(b.me.life), b.session.advance().type]).toEqual([["S5", "C3"], ["C4"], "WAITING_FOR_DECISION"]);
  });

  it("残り1枚：その1枚を場に出して終わり。その後の勝敗判定で、ライフが0枚なので負ける", () => {
    const b = withLife("C2", "C3");
    toChoice(b);
    expect(choices(b)).toEqual(["C3"]);
    choose(b, "C3");
    const step = b.session.advance();
    expect([fieldOf(b.me), b.me.life.length, step.type, (step as any).result?.winner ?? b.session.state.winner]).toEqual([["S5", "C3"], 0, "FINISHED", b.foeKey]);
  });
});

describe("確認したカードの内容は、自分のみが確認できる", () => {
  const SECRET = ["C3", "C4"];

  it("選んでいる間、どちらの席の観測にも、相手への依頼にも、2枚の名前と ID が出ない。選ぶ本人の依頼にだけ出る", () => {
    const b = start(["C2", ...SECRET, "C5"]);
    const known = new Set<string>(Object.values<any>(b.session.state.players).flatMap((p) => p.life.map((c: any) => c.id)));
    toChoice(b);
    const ids = b.me.life.slice(0, 2).map((c: any) => c.id);
    for (const viewer of [b.myKey, b.foeKey]) {
      const seen = ObservationFactory.createObservation(b.session.state, viewer, { currentRequest: (b.session as any).resolvingRequest });
      expect(idsIn(seen, ids)).toEqual([]);
    }
    expect(waiting(b.session).playerId).toBe(b.myKey);
    expect(idsIn(waiting(b.session).catalog, ids).sort()).toEqual([...ids].sort());
    expect(findLeaks(b.session, waiting(b.session), known)).toEqual([]);
  });

  it("相手への依頼は、見たカードがほかの札でも、1文字も変わらない（場に出した札だけが見える）", () => {
    // 残した札（♣4）を、相手から見えない別の札に入れ替えた盤面で、同じ手を選ぶ
    const b = start(["C2", "C3", "C4", "C5"]);
    toChoice(b);
    choose(b, "C3");
    act(b.session, { action: "action.end" });
    while (waiting(b.session).playerId !== b.foeKey) waiting(b.session).source.type === "ACTION_REQUEST" ? pass(b.session) : submit(b.session, 0);
    const mine = requestText(waiting(b.session));
    const { copy, swapped } = withOtherHiddenCards(b.session, b.foeKey);
    expect(swapped).toContain(b.me.life.at(-1).id);
    (copy as GameSession).pendingDecision = undefined;
    const ignoreIds = (text: string) => text.replace(/"decisionId":"[^"]*"/g, "");
    expect(ignoreIds(requestText(waiting(copy)))).toBe(ignoreIds(mine));
  });
});
