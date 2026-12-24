/**
 * 切札 威圧・蘇生・防壁追加・喪失で使えるようになるアクション（#736）。
 *
 * 公式の文は tools/actionlist/original/act-frame.yaml の intimidate・quickIntimidate・resurrection・
 * putBulwark・quickSetBulwark・lethargy。
 */
import { describe, expect, it } from "vitest";
import { GameSession } from "../../engine/session/GameSession";
import { PlayerObservation } from "../../domain/decision/PlayerObservation";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { act, Board, board, canPlay, code, extraRules, findPattern, pass, passAll, play, putTrump, refresh, resolved, saveAndLoad, setGrave, settle, setHand, submit, takeCard, waiting } from "./extraGame";
import { allCardIds, cardNamesIn, findLeaks, idsIn } from "../decision/hiddenIdLeak";

/** ユニットや墓地のまとまりを、札にばらす */
const cardsOf = (entries: any[]): any[] => entries.flatMap((e) => e.cards ?? [e]);
const codes = (entries: any[]) => cardsOf(entries).map(code);
const fieldOf = (player: any) => player.field.map((u: any) => codes([u]).join("+"));
const stateOf = (player: any) => player.field.map((u: any) => u.state);
const top = (player: any) => code(cardsOf(player.grave).find((c) => c.id === player.graveTopCardId));
const seenBy = (session: GameSession, viewer: "p1" | "p2"): PlayerObservation =>
  ObservationFactory.createObservation(session.state, viewer, { components: extraRules.components });

/** ライフの一番上に、この順で積む */
const stackLife = (player: any, ...cards: string[]) => player.life.unshift(...cards.map((c) => takeCard(player, c)));
/** ライフを、この札だけにする（残りは墓地へ。墓地の一番上は変えない） */
const setLife = (player: any, ...cards: string[]) => {
  const life = cards.map((c) => takeCard(player, c));
  player.grave.push(...player.life);
  player.life = life;
};
/** 墓地の札を選ぶ選択肢の、札の名前。選択を待っていなければ失敗 */
const choices = (session: GameSession): string[] => {
  const { source, catalog, patterns } = waiting(session);
  expect(source.type).not.toBe("ACTION_REQUEST");
  const names = new Map(Object.values<any>(session.state.players).flatMap((p) => cardsOf(p.grave)).map((c) => [c.id, code(c)]));
  return patterns.map((p) => catalog.effectSelections[p.effectSelectionRef!].selectedValues!.map((id) => names.get(id as string)).join("+"));
};
/** 途中の選択で、この札を選ぶ */
const choose = (session: GameSession, card: string) => submit(session, choices(session).indexOf(card));
/** 相手の番になったところまで進める */
const toFoesTurn = ({ session, foeKey }: Board) => {
  act(session, { action: "action.end" });
  passAll(session);
  expect(session.state.turnPlayer).toBe(foeKey);
};

/** アクションごとの、使える盤面（切札のほか） */
const BL = { field: ["-H2"], hand: [] };
const CASES = [
  ["威圧", "action.intimidate", "S4", BL],
  ["クイック威圧", "action.quickIntimidate", "S4", { hand: ["S3"] }],
  ["蘇生", "action.resurrection", "S5", BL],
  ["防壁追加", "action.putBulwark", "DA", {}],
  ["クイック防壁設置", "action.quickSetBulwark", "DA", { hand: ["H7", "H8"] }],
  ["虚脱", "action.lethargy", "D5", { hand: ["D3"] }],
] as const;

describe("起動条件：自分の表切札に、その切札がある。見るのはリクエストするときだけ", () => {
  const start = (mine: string[], theirs: string[], side: { field?: readonly string[]; hand?: readonly string[] }) => {
    const b = board({ trumps: mine, field: [...(side.field ?? [])], hand: [...(side.hand ?? [])] }, { trumps: theirs, field: ["C8"] });
    b.foe.field[0].state = "drive"; // 虚脱の対象
    refresh(b.session);
    return b;
  };

  it.each(CASES)("%s：自分の表切札にあるときだけ、リクエストできる", (_, action, trump, side) => {
    expect(canPlay(start([trump], [], side).session, action)).toBe(true);
    expect(canPlay(start([`-${trump}`], [], side).session, action), "自分の裏切札").toBe(false);
    expect(canPlay(start(["SA", "C9"], [trump], side).session, action), "相手の表切札").toBe(false);
  });

  it("リクエストした後に、切札が裏になっても、威圧の効果はふつうに解決する", () => {
    const { session, me, foe } = board({ trumps: ["S4"], field: ["-H2"] }, { field: ["C8"], hand: ["DQ", "H3"] });
    act(session, { action: "action.intimidate" });
    pass(session);
    play(session, foe, "action.close", ["DQ"], me.trumps[0].unitId);
    passAll(session);
    expect(me.trumps[0].face).toBe("down");
    expect(foe.field).toHaveLength(0);
    expect(canPlay(session, "action.quickIntimidate")).toBe(false);
  });

  it("リクエストした後に、切札が墓地へ移っても、蘇生の効果はふつうに解決する。墓地へ移った♠5も選べる", () => {
    const { session, me, foe } = board({ trumps: ["S5"], field: ["-H2"] }, { field: ["-C8"], hand: ["S5"] });
    setGrave(me, "S9");
    refresh(session);
    act(session, { action: "action.resurrection" });
    settle(session);
    pass(session);
    play(session, foe, "action.trumpDestroy", ["S5"], me.trumps[0].unitId);
    while (waiting(session).source.type !== "EFFECT_RESOLUTION" || !choices(session).includes("S5")) {
      if (waiting(session).source.type === "ACTION_REQUEST") pass(session);
      else submit(session, 0);
    }
    expect(me.trumps).toHaveLength(0);
    choose(session, "S5");
    settle(session);
    expect(fieldOf(me)).toEqual(["H2", "S5"]);
  });
});

describe("威圧・クイック威圧：サイズが10以下の兵士を全て墓地に移す", () => {
  it("両方の場の、サイズ10以下の兵士が全部墓地へ。11以上の英雄と、防壁は残る", () => {
    const { session, me, foe } = board(
      { trumps: ["S4"], field: ["-H2", "H10", "HJ", "HA"] },
      { field: ["C2", "CK", "-C3", "C5"] }
    );
    act(session, { action: "action.intimidate" });
    passAll(session);
    expect(fieldOf(me)).toEqual(["H2", "HJ"]);
    expect(fieldOf(foe)).toEqual(["CK", "C3"]);
    expect(codes(me.grave)).toEqual(expect.arrayContaining(["H10", "HA"]));
  });

  it("サイズは、今のサイズで見る。装備兵は札の合計、アップ・ダウンは足し引きした後", () => {
    const { session, me, foe } = board(
      { trumps: ["S4"], field: ["H4", "H9"], hand: ["S3"] },
      { field: ["C6", "CJ", "C10"] }
    );
    const arm = (unit: any, player: any, card: string) => {
      unit.cards.push(takeCard(player, card));
      Object.assign(unit, { componentId: "character.armedSoldier", kind: "装備兵" });
    };
    arm(me.field[0], me, "H6"); // 10
    arm(me.field[1], me, "H2"); // 11
    const fog = (target: any, amount: number, card: string) => foe.fog.push({ id: `fog-${card}`, componentId: amount > 0 ? "fog.up" : "fog.down", card: takeCard(foe, card), bindings: { target: target.unitId, amount } });
    fog(foe.field[1], -1, "SA"); // 英雄 11 → 10
    fog(foe.field[2], 1, "HA"); // 10 → 11
    refresh(session);
    play(session, me, "action.quickIntimidate", ["S3"]);
    passAll(session);
    expect(fieldOf(me)).toEqual(["H9+H2"]);
    expect(fieldOf(foe)).toEqual(["C10"]);
  });

  it("2枚以上が同時に墓地へ移ったら、それぞれの持ち主が、墓地の一番上を選ぶ", () => {
    const { session, me, foe, myKey, foeKey } = board({ trumps: ["S4"], field: ["-H2", "H3", "H4"] }, { field: ["C5", "C6"] });
    act(session, { action: "action.intimidate" });
    pass(session);
    pass(session);
    const asked: Record<string, string[]> = {};
    while (waiting(session).source.type !== "ACTION_REQUEST") {
      const { playerId } = waiting(session);
      asked[playerId] = choices(session);
      choose(session, playerId === myKey ? "H4" : "C5");
    }
    expect(asked).toEqual({ [myKey]: ["H3", "H4"], [foeKey]: ["C5", "C6"] });
    expect([top(me), top(foe)]).toEqual(["H4", "C5"]);
  });

  it("墓地へ移った英雄・エース・魔術士の札1枚につき1回、持ち主の世代交代が誘発する", () => {
    const { session, foeKey, myKey } = board({ trumps: ["S4"], field: ["-H2", "HA"] }, { field: ["CA", "C6"] });
    act(session, { action: "action.intimidate" });
    passAll(session);
    expect(resolved(session, "action.nextGeneration").map((r) => r.controller)).toEqual([myKey, foeKey]);
  });

  it("相手に当てはまる兵士がいないときも使える。誰もいなければ、何も起きない", () => {
    const { session, me, foe } = board({ trumps: ["S4"], field: ["-H2"] }, { field: ["CK"] });
    act(session, { action: "action.intimidate" });
    passAll(session);
    expect([fieldOf(me), fieldOf(foe)]).toEqual([["H2"], ["CK"]]);
  });

  it("威圧はメイン、コスト L。クイック威圧はクイックで、キーカードは♠A〜10の1枚", () => {
    const b = board({ trumps: ["S4"], hand: ["SA", "S10", "SJ", "HA"], field: ["H9"] }, { trumps: ["S4"], hand: ["S2"], field: ["C8"] });
    const { session, me, foe } = b;
    const request = waiting(session);
    const keys = request.patterns
      .filter((p) => p.kind === "ACTION" && request.catalog.actions[p.actionSelectionRef!].actionId === "action.quickIntimidate")
      .map((p) => me.hand.find((c: any) => c.id === request.catalog.cardSelections[p.keyCardSelectionRef!].cardIds[0]));
    expect(codes(keys)).toEqual(["SA", "S10"]);

    const life = me.life.length;
    act(session, { action: "action.intimidate" });
    expect(me.life).toHaveLength(life - 1);
    pass(session);
    // 相手のチャンス：威圧は使えないが、クイック威圧は重ねられる
    expect([canPlay(session, "action.intimidate"), canPlay(session, "action.quickIntimidate")]).toEqual([false, true]);
    const foeLife = foe.life.length;
    play(session, foe, "action.quickIntimidate", ["S2"]);
    expect(foe.life).toHaveLength(foeLife - 1);
    passAll(session);
    expect(codes(foe.grave)).toEqual(expect.arrayContaining(["S2", "C8"]));
    expect([me.field, foe.field]).toEqual([[], []]);
  });

  it("アタックの途中でクイック威圧を使うと、アタッカーもブロッカーもいなくなり、ダメージはない", () => {
    const { session, me, foe, foeKey } = board({ field: ["H8", "H9"] }, { trumps: ["S4"], field: ["C5"], hand: ["S3"] });
    act(session, { action: "action.attack" });
    // アタックを解決し、選べる手のうち、いちばん多くアタック・ブロックするものを選ぶ
    const most = () => {
      const { catalog, patterns } = waiting(session);
      const sizes = patterns.map((p) => { const e = catalog.effectSelections[p.effectSelectionRef!]; return e.assignments?.flatMap((a) => a.selectedUnitIds).length ?? e.selectedValues!.length; });
      submit(session, sizes.indexOf(Math.max(...sizes)));
    };
    while (!foe.field[0].battle) waiting(session).source.type === "ACTION_REQUEST" ? pass(session) : most();
    const life = [me.life.length, foe.life.length];
    while (waiting(session).playerId !== foeKey) pass(session);
    play(session, foe, "action.quickIntimidate", ["S3"]);
    passAll(session);
    expect([me.field, foe.field]).toEqual([[], []]);
    expect([me.life.length, foe.life.length]).toEqual([life[0], life[1] - 1]); // 減ったのは、コスト L だけ
  });

  it("要塞と革命は、♠のキーカードのクイック威圧を止めない（要塞が防ぐのはダメージ、革命が変えるのはダメージ判定）", () => {
    const { session, me, foe } = board({ trumps: ["S4", "SA"], hand: ["S3"], field: ["H8"] }, { trumps: ["C9"], field: ["C5", "CJ"] });
    const life = foe.life.length;
    play(session, me, "action.quickIntimidate", ["S3"]);
    passAll(session);
    expect([me.field.length, foe.field.map((u: any) => code(u.cards[0])), foe.life.length]).toEqual([0, ["CJ"], life]);
  });

  it("無効にされたら、兵士は残り、キーカードは墓地へ", () => {
    const { session, me, foe } = board({ trumps: ["S4"], hand: ["S3"] }, { field: ["C8"], hand: ["C3", "H5"] });
    play(session, me, "action.quickIntimidate", ["S3"]);
    pass(session);
    play(session, foe, "action.counter", ["C3"]);
    passAll(session);
    expect(fieldOf(foe)).toEqual(["C8"]);
    expect(codes(me.grave)).toContain("S3");
  });
});

describe("蘇生：自分の墓地にある♠のカードを1枚選び、兵士としてチャージ状態で場に出す", () => {
  const start = (...grave: string[]) => {
    const b = board({ trumps: ["S5"], field: ["-H2"] });
    setGrave(b.me, ...grave);
    stackLife(b.me, "D9"); // コスト L で墓地に行く札
    refresh(b.session);
    return b;
  };
  /** 蘇生をリクエストして、選ぶ所まで進める */
  const resurrect = ({ session }: Board) => {
    act(session, { action: "action.resurrection" });
    pass(session);
    pass(session);
    return choices(session);
  };

  it("選べるのは、自分の墓地の♠だけ。Joker は♠ではない", () => {
    const b = start("S9", "HA", "SK", "C10", "JJoker", "SA");
    setGrave(b.foe, "S8");
    refresh(b.session);
    expect(resurrect(b).sort()).toEqual(["S9", "SA", "SK"]);
  });

  it.each([["S9", "一般兵"], ["SJ", "英雄"], ["SQ", "英雄"], ["SK", "英雄"], ["SA", "エース"]])(
    "%s は %s として、表向きのチャージ状態で場に出る",
    (card, kind) => {
      const b = start(card, "H3");
      resurrect(b);
      choose(b.session, card);
      settle(b.session);
      const unit = b.me.field[1];
      expect([codes([unit]), unit.kind, unit.face, unit.state]).toEqual([[card], kind, "up", "charge"]);
      expect(codes(b.me.grave)).not.toContain(card);
    }
  );

  it("コスト BL は、リクエストするときに払う。L で墓地へ行った♠も選べる", () => {
    const b = start("H3");
    const { session, me } = b;
    stackLife(me, "S10");
    refresh(session);
    const life = me.life.length;
    act(session, { action: "action.resurrection" });
    expect([me.life.length, stateOf(me)]).toEqual([life - 1, ["drive"]]);
    pass(session);
    pass(session);
    expect(choices(session)).toEqual(["S10"]);
    choose(session, "S10");
    settle(session);
    expect(fieldOf(me)).toEqual(["H2", "S10"]);
  });

  it("墓地に♠がなくても使える。何も出ない", () => {
    const { session, me } = start("H3");
    act(session, { action: "action.resurrection" });
    passAll(session);
    expect(fieldOf(me)).toEqual(["H2"]);
    expect(codes(me.grave).sort()).toEqual(["D9", "H3"]);
  });

  it("墓地の一番上の札を出したら、残りから一番上を選び直す", () => {
    const b = start("S9", "H3", "H4");
    const { session, me } = b;
    me.graveTopCardId = undefined;
    stackLife(me, "SQ"); // コスト L で払って、一番上になる
    refresh(session);
    resurrect(b);
    choose(session, "SQ");
    expect(choices(session).sort()).toEqual(["H3", "H4", "S9"]);
    choose(session, "H4");
    expect(top(me)).toBe("H4");
  });

  it("選んでいる途中で保存して戻しても、続けられる", () => {
    const b = start("S9", "SK");
    resurrect(b);
    const restored = saveAndLoad(b.session);
    choose(restored, "SK");
    settle(restored);
    expect(fieldOf(restored.state.players[b.myKey])).toEqual(["H2", "SK"]);
  });
});

describe("防壁追加：自分のライフの一番上から1枚を、防壁として裏向きのチャージ状態で場に出す", () => {
  it("コスト L を払った後の一番上の札が、防壁になる。即時なので、すぐに出る", () => {
    const { session, me } = board({ trumps: ["DA"] });
    stackLife(me, "H7", "S8");
    refresh(session);
    const life = me.life.length;
    act(session, { action: "action.putBulwark" });
    expect(codes(me.grave)).toContain("H7");
    expect(me.life).toHaveLength(life - 2);
    const [unit] = me.field;
    expect([codes([unit]), unit.componentId, unit.face, unit.state]).toEqual([["S8"], "character.bulwark", "down", "charge"]);
    expect(session.state.stage.requests).toHaveLength(0);
  });

  it("出した札は、持ち主には見えて、相手には見えない（場の伏せたカードは個人公開）", () => {
    const { session, me, myKey, foeKey } = board({ trumps: ["DA"] });
    stackLife(me, "H7", "S8");
    refresh(session);
    act(session, { action: "action.putBulwark" });
    const { id } = me.field[0].cards[0];
    const cardSeenBy = (viewer: "p1" | "p2") => seenBy(session, viewer).players.find((p) => p.playerId === myKey)!.field[0].cards[0];
    expect(cardSeenBy(myKey)).toMatchObject({ suit: "S", rank: "8" });
    expect(cardSeenBy(foeKey)).toMatchObject({ visibility: "HIDDEN" });
    expect(JSON.stringify(seenBy(session, foeKey))).not.toContain(id);
  });

  it("1ターンに1回まで。防壁設置の回数とは別に数え、次の自分のターンには、また使える", () => {
    const b = board({ trumps: ["DA"], hand: ["H7"] });
    const { session, me } = b;
    act(session, { action: "action.putBulwark" });
    expect(canPlay(session, "action.putBulwark")).toBe(false);
    act(session, { action: "action.setBulwark" });
    settle(session);
    expect(me.field).toHaveLength(2);
    toFoesTurn(b);
    act(session, { action: "action.end" });
    passAll(session);
    expect(canPlay(session, "action.putBulwark")).toBe(true);
  });

  it("メインなので、相手のターンには使えない。クイック防壁設置は使える", () => {
    const b = board({ trumps: ["DA"], hand: ["H7", "H8"] });
    toFoesTurn(b);
    act(b.session, { action: "action.end" });
    pass(b.session);
    expect(waiting(b.session).playerId).toBe(b.myKey);
    expect([canPlay(b.session, "action.putBulwark"), canPlay(b.session, "action.quickSetBulwark")]).toEqual([false, true]);
  });

  it.each([["2枚", ["H7", "S8"], ["S8"]], ["1枚", ["H7"], []]])("ライフが%sなら、解決した後にライフが0枚で負ける", (_, life, placed) => {
    const { session, me, foeKey } = board({ trumps: ["DA"] });
    setLife(me, ...life);
    refresh(session);
    act(session, { action: "action.putBulwark" });
    expect(fieldOf(me)).toEqual(placed);
    expect(session.advance()).toMatchObject({ type: "FINISHED", result: { winner: foeKey } });
  });
});

describe("クイック防壁設置：手札からカード1枚を、防壁として裏向きのチャージ状態で場に出す", () => {
  const quickSet = (session: GameSession, player: any, discard: string) =>
    act(session, { action: "action.quickSetBulwark", discard: player.hand.find((c: any) => code(c) === discard).id });

  it("コスト DL を払い、残った手札から1枚を選んで出す", () => {
    const { session, me } = board({ trumps: ["DA"], hand: ["H7", "H8", "H9"] });
    const life = me.life.length;
    quickSet(session, me, "H7");
    choose(session, "H7");
    expect(me.life).toHaveLength(life - 1);
    const { catalog, patterns } = waiting(session);
    const picks = patterns.map((p) => code(me.hand.find((c: any) => c.id === catalog.effectSelections[p.effectSelectionRef!].selectedValues![0])));
    expect(picks).toEqual(["H8", "H9"]);
    submit(session, 1);
    const [unit] = me.field;
    expect([codes([unit]), unit.componentId, unit.face, unit.state]).toEqual([["H9"], "character.bulwark", "down", "charge"]);
    expect(codes(me.hand)).toEqual(["H8"]);
  });

  it("1ターンに何回でも使える。相手のターンにも、ステージに何かがあるときにも使える", () => {
    const b = board({ trumps: ["DA"], hand: ["H3", "H4", "H5", "H6", "H7", "H8"] }, { trumps: ["S4"], field: ["C8", "-C9"] });
    const { session, me } = b;
    for (const n of [1, 2]) {
      act(session, { action: "action.quickSetBulwark" });
      settle(session);
      expect(me.field).toHaveLength(n);
    }
    toFoesTurn(b);
    act(session, { action: "action.intimidate" });
    pass(session);
    act(session, { action: "action.quickSetBulwark" });
    settle(session);
    expect(me.field).toHaveLength(3);
    expect(session.state.stage.requests).toHaveLength(1);
  });

  it("手札が1枚なら、コストで捨てるだけになる。0枚なら使えない", () => {
    const { session, me } = board({ trumps: ["DA"], hand: ["H7"] });
    act(session, { action: "action.quickSetBulwark" });
    settle(session);
    expect([me.hand, me.field]).toEqual([[], []]);
    expect(codes(me.grave)).toContain("H7");
    expect(canPlay(session, "action.quickSetBulwark")).toBe(false);
  });

  it("魔術士がいても、コストの D は減らない（減るのは魔法のクイックだけで、クイック防壁設置は召喚）", () => {
    const { session, me } = board({ trumps: ["DA", "D5"], field: ["JJoker"], hand: ["H7", "H8"] });
    expect(me.field[0].kind).toBe("魔術士");
    act(session, { action: "action.quickSetBulwark" });
    settle(session);
    expect([me.hand.length, me.field.length]).toEqual([0, 2]);
  });

  it("ライフが1枚なら、解決した後にライフが0枚で負ける。防壁は出る", () => {
    const { session, me, foeKey } = board({ trumps: ["DA"], hand: ["H7", "H8"] });
    setLife(me, "S8");
    refresh(session);
    quickSet(session, me, "H7");
    expect(me.life).toEqual([]);
    choose(session, "S8"); // ライフが0枚でも、墓地の一番上を選んでから進む
    submit(session, 0);
    expect(fieldOf(me)).toEqual(["H8"]);
    expect(session.advance()).toMatchObject({ type: "FINISHED", result: { winner: foeKey } });
  });

  // もりくまの回答（2026-12-24）：コストの D と L の2枚は、同時に墓地へ行く。払った人が、一番上を選ぶ（common-etc.rst「墓地の一番上のカードの扱い」）
  describe("コスト DL の2枚は、同時に墓地へ移る", () => {
    /** 手札の♡7と、ライフの一番上の♠K で払ったところ */
    const pay = (theirs: Parameters<typeof board>[1] = {}, prepare: (b: Board) => void = () => {}) => {
      const b = board({ trumps: ["DA"], hand: ["H7", "H8", "H9"] }, theirs);
      stackLife(b.me, "SK");
      refresh(b.session);
      prepare(b);
      const known = allCardIds(b.session.state);
      quickSet(b.session, b.me, "H7");
      return { ...b, known };
    };
    const graveSeenBy = (session: GameSession, viewer: "p1" | "p2", owner: "p1" | "p2") => seenBy(session, viewer).players.find((p) => p.playerId === owner)!.grave.map((c: any) => `${c.suit}${c.rank}`);

    it.each([["手札の札", "H7", "SK"], ["ライフの札", "SK", "H7"]])("%sを一番上に選べる。相手に見えるのは、その1枚だけ。防壁を選ぶのは、その後", (_, chosen, other) => {
      const { session, me, myKey, foeKey } = pay();
      expect(waiting(session)).toMatchObject({ playerId: myKey, source: { type: "ZONE_TOP_SELECTION", playerId: myKey } });
      expect(choices(session)).toEqual(["H7", "SK"]);
      expect([codes(me.grave).slice(-2), me.graveTopCardId, me.field]).toEqual([["H7", "SK"], undefined, []]);

      choose(session, chosen);
      expect(top(me)).toBe(chosen);
      expect(graveSeenBy(session, foeKey, myKey)).toEqual([chosen]);
      expect(graveSeenBy(session, myKey, myKey)).toEqual(expect.arrayContaining([chosen, other]));
      expect([waiting(session).playerId, waiting(session).source.type]).toEqual([myKey, "EFFECT_RESOLUTION"]);

      submit(session, 0);
      expect([fieldOf(me), stateOf(me), codes(me.hand), top(me)]).toEqual([["H8"], ["charge"], ["H9"], chosen]);
      expect(session.state.stage.history.at(-1)).toMatchObject({ actionId: "action.quickSetBulwark", status: "resolved" });
    });

    it("相手の番に払っても、選ぶのは払った人", () => {
      const b = pay({}, (x) => {
        toFoesTurn(x);
        act(x.session, { action: "action.end" });
        pass(x.session);
      });
      expect(b.session.state.turnPlayer).toBe(b.foeKey);
      expect([waiting(b.session).playerId, choices(b.session)]).toEqual([b.myKey, ["H7", "SK"]]);
      choose(b.session, "H7");
      settle(b.session);
      expect([top(b.me), fieldOf(b.me)]).toEqual(["H7", ["H8"]]);
    });

    it("選ぶ前に、相手に見えるものに、2枚の名前も ID も出ない。選んだ後も、選ばなかった1枚は出ない", () => {
      const { session, me, myKey, foeKey, known } = pay();
      const ids = me.grave.slice(-2).flatMap((u: any) => u.cards).map((c: any) => c.id);
      expect(ids).toHaveLength(2);
      const seen = () => seenBy(session, foeKey);
      expect([idsIn(seen(), ids), graveSeenBy(session, foeKey, myKey)]).toEqual([[], []]);
      expect(findLeaks(session, waiting(session), known)).toEqual([]);
      choose(session, "SK");
      expect(idsIn(seen(), ids)).toEqual([ids[1]]);
      expect(findLeaks(session, waiting(session), known)).toEqual([]);
      submit(session, 0);
      act(session, { action: "action.end" });
      pass(session);
      const request = waiting(session);
      expect(request.playerId).toBe(foeKey);
      expect([findLeaks(session, request, known), cardNamesIn(session, request)]).toEqual([[], []]);
    });

    it("選んでいる途中で保存して戻しても、続けられる", () => {
      const { session, myKey } = pay();
      const restored = saveAndLoad(session);
      expect(choices(restored)).toEqual(["H7", "SK"]);
      choose(restored, "H7");
      settle(restored);
      expect([top(restored.state.players[myKey]), fieldOf(restored.state.players[myKey])]).toEqual(["H7", ["H8"]]);
    });
  });
});

describe("虚脱：対象のドライブ状態のキャラクターを墓地に移す", () => {
  const start = () => {
    const b = board({ trumps: ["D5"], field: ["H8", "-H9"], hand: ["DA", "DK", "HA"] }, { field: ["C8", "-C3", "CJ"] });
    for (const unit of [b.me.field[1], b.foe.field[0], b.foe.field[1]]) unit.state = "drive";
    refresh(b.session);
    return b;
  };

  it("対象は、両方の場の、ドライブ状態のキャラクター。キーカードは♢A〜K", () => {
    const { session, me, foe, foeKey } = start();
    const { catalog, patterns } = waiting(session);
    const mine = patterns.filter((p) => p.kind === "ACTION" && catalog.actions[p.actionSelectionRef!].actionId === "action.lethargy");
    const targets = new Set(mine.map((p) => catalog.targetSelections[p.targetSelectionRef!].targetUnitId));
    const keys = new Set(mine.map((p) => code(me.hand.find((c: any) => c.id === catalog.cardSelections[p.keyCardSelectionRef!].cardIds[0]))));
    // 相手の伏せた防壁は、並びの番号の名前になる
    expect(targets).toEqual(new Set([me.field[1].unitId, foe.field[0].unitId, `hidden-${foeKey}-field-1`]));
    expect([...keys].sort()).toEqual(["DA", "DK"]);
  });

  it("即時なので、すぐに墓地へ移る。伏せた防壁も選べて、相手の防壁の中身は、選ぶ前には分からない", () => {
    const { session, me, foe, myKey, foeKey } = start();
    const [, bulwark] = foe.field;
    const request = waiting(session);
    expect(JSON.stringify([request, seenBy(session, myKey)])).not.toContain(bulwark.cards[0].id);
    play(session, me, "action.lethargy", ["DK"], `hidden-${foeKey}-field-1`);
    settle(session);
    expect(fieldOf(foe)).toEqual(["C8", "CJ"]);
    expect(codes(foe.grave)).toContain("C3");
    expect(codes(me.grave)).toContain("DK");
    expect(session.state.stage.requests).toHaveLength(0);
  });

  it("チャージ状態のキャラクターと、切札は選べない", () => {
    const { session, me, foe } = start();
    putTrump(foe, "SA");
    refresh(session);
    for (const unit of [me.field[0], foe.field[2], foe.trumps[0], me.trumps[0]]) {
      expect(findPattern(waiting(session), { action: "action.lethargy", target: unit.unitId })).toBe(-1);
    }
  });

  it("コストはない。相手のターンにも使える", () => {
    const b = board({ trumps: ["D5"], hand: ["D7"] }, { field: ["C8"] });
    toFoesTurn(b);
    b.foe.field[0].state = "drive";
    act(b.session, { action: "action.end" });
    pass(b.session);
    const [life, hand] = [b.me.life.length, b.me.hand.length];
    play(b.session, b.me, "action.lethargy", ["D7"]);
    expect([b.me.life.length, b.me.hand.length, b.foe.field.length]).toEqual([life, hand - 1, 0]);
  });
});
