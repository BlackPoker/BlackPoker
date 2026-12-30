/**
 * エンドと捨て札で動く切札 瞬殺・ファントム・充足・内乱・手札補充・リセットと、そのアクション（#741）。
 *
 * 公式の文は tools/actionlist/original/act-frame.yaml の instantKill・phantomReverse・illusion・rest・satisfaction・civilWar・riot・
 * handRefill・reset と、切札♠7・♡7・♢9・♣5・♣7・♣8。エンドは act.yaml の end、エンドのリクエストで誘発する順番は source/appendix/design-notes.rst の BDR-6。
 */
import { describe, expect, it } from "vitest";
import { GameSession } from "../../engine/session/GameSession";
import { UnitView } from "../../domain/decision/PlayerObservation";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { act, arm, Board, board, canPlay, codes, extraRules, fieldOf, findPattern, fog, name, pass, passAll, play, putUnit, refresh, resolved, saveAndLoad, setHand, settle, Side, submit, toFoesTurn, unitOf, waiting } from "./extraGame";
import { graveTop } from "./extraPairs";

const seenUnits = (session: GameSession, owner: "p1" | "p2", viewer = owner): readonly UnitView[] =>
  ObservationFactory.createObservation(session.state, viewer, { components: extraRules.components }).players.find((p) => p.playerId === owner)!.field;
const states = (player: any): string[] => player.field.map((u: any) => u.state);
const drive = (player: any, ...cards: string[]) => cards.forEach((card) => (unitOf(player, card).state = "drive"));
/** 今の依頼の選択肢を、札の名前で書いたもの（ユニット・手札・並び順） */
const choices = (session: GameSession): string[] => {
  const { source, catalog, patterns } = waiting(session);
  expect(source.type).toBe("EFFECT_RESOLUTION");
  const things = Object.values<any>(session.state.players).flatMap((p) => [...p.field.map((u: any) => [u.unitId, name(u)]), ...p.hand.map((c: any) => [c.id, codes([c])[0]])]);
  const names = new Map<string, string>(things);
  return patterns.map((p) => (p.orderSelectionRef !== undefined ? catalog.orderSelections![p.orderSelectionRef].orderedIds : catalog.effectSelections[p.effectSelectionRef!].selectedValues!).map((id) => names.get(id)).join(" "));
};
const choose = (session: GameSession, want: string) => {
  const index = choices(session).indexOf(want);
  if (index < 0) throw new Error(`選べない: ${want}（${choices(session).join(" / ")}）`);
  submit(session, index);
};
const targets = (session: GameSession, action: string): string[] => {
  const { catalog, patterns } = waiting(session);
  return patterns.filter((p) => p.kind === "ACTION" && catalog.actions[p.actionSelectionRef!].actionId === action).map((p) => catalog.targetSelections[p.targetSelectionRef!].targetUnitId!);
};
const lifeOf = (...players: any[]) => players.map((p) => p.life.length);
/** 途中の選択を、墓地の一番上だけ自動で進める */
const skipGraveTop = (session: GameSession) => { while (waiting(session).source.type === "ZONE_TOP_SELECTION") submit(session, 0); };
/** 相手の番の、相手のリクエストに割り込める所まで進める。相手は、手札の♡9で自分の1体目にアップを使う */
const inFoesTurn = (b: Board) => {
  toFoesTurn(b);
  play(b.session, b.foe, "action.up", ["H9"], b.foe.field[0].unitId);
  pass(b.session);
  expect(waiting(b.session).playerId).toBe(b.myKey);
};

/** 起動条件：自分の表切札に、その切札があるときだけリクエストできる */
const expectNeedsOwnFaceUpTrump = (action: string, trump: string, mine: Side, theirs: Side = {}) => {
  const can = (my: string[], foes: string[] = []) => canPlay(board({ ...mine, trumps: my }, { ...theirs, trumps: foes }).session, action);
  expect([can([trump]), can([`-${trump}`]), can(["S4"], [trump])]).toEqual([true, false, false]);
};
const definition = (action: string): any => extraRules.actions.find((a) => a.id === action);

describe("切札の能力", () => {
  it.each(["s7", "d9", "c5", "c7", "c8"])("%s は、能力がない（公式の文も「なし」）", (id) => {
    const trump: any = extraRules.components.find((c) => c.id === `trump.${id}`);
    expect([trump.abilities ?? [], trump.text.ability]).toEqual([[], "なし"]);
  });

  it("ファントム：自分の場にいる防壁は <ファントム> を持つ。兵士と、相手の防壁は持たない。裏になると消える", () => {
    const { session, me, myKey, foeKey } = board({ trumps: ["H7"], field: ["-S5", "-CK", "S6"] }, { field: ["-C5"] });
    const labels = (owner: "p1" | "p2") => seenUnits(session, owner).map((u) => (u.grantedLabels ?? []).join());
    expect([labels(myKey), labels(foeKey)]).toEqual([["ファントム", "ファントム", ""], [""]]);
    me.trumps[0].face = "down";
    refresh(session);
    expect(labels(myKey).join("")).toBe("");
  });
});

describe("瞬殺：自分の場にいる兵士を1体以上任意の数だけ墓地に移す。合計値が対象の兵士のサイズ以上の場合、対象の兵士を墓地に移す", () => {
  const start = (mine: string[], theirs: string[], more: Side = {}) => board({ trumps: ["S7"], field: mine, ...more }, { field: theirs });
  const kill = (session: GameSession, target: any) => act(session, { action: "action.instantKill", target: target.unitId });

  it("起動条件：自分の表切札に「瞬殺」がある", () => {
    expectNeedsOwnFaceUpTrump("action.instantKill", "S7", { field: ["S5"] }, { field: ["C5"] });
  });

  it("魔法・直接・即時・クイック。コストもキーカードもない。相手のターンにも、相手のリクエストに重ねても使え、ステージに積まれない", () => {
    expect([definition("action.instantKill").type, definition("action.instantKill").cost, definition("action.instantKill").key]).toEqual(["magic", undefined, undefined]);
    const b = board({ trumps: ["S7"], field: ["S9", "S8"] }, { field: ["C6"], hand: ["H9", "H7"] });
    toFoesTurn(b);
    const { session, me, foe } = b;
    play(session, foe, "action.up", ["H9"], me.field[0].unitId);
    pass(session);
    const before = [...lifeOf(me), me.hand.length];
    kill(session, foe.field[0]);
    choose(session, "S8");
    expect([fieldOf(me), fieldOf(foe), session.state.stage.requests.length]).toEqual([["S9"], [], 1]);
    expect([...lifeOf(me), me.hand.length]).toEqual(before);
  });

  it("対象は、両方の場の兵士。防壁は選べない", () => {
    const { session, me, foe } = start(["S5", "-S6"], ["C5", "-C6", "JJoker"]);
    expect(targets(session, "action.instantKill").sort()).toEqual([me.field[0], foe.field[0], foe.field[2]].map((u) => u.unitId).sort());
  });

  it("選べるのは、自分の場の兵士を1体以上。0体は選べない。ドライブ状態の兵士も、このターンに出た兵士も選べる", () => {
    const { session, me, foe } = start(["S5", "H4", "-S6"], ["C5"], { hand: ["D9"] });
    play(session, me, "action.summonSoldier", ["D9"]);
    passAll(session);
    drive(me, "S5");
    refresh(session);
    kill(session, foe.field[0]);
    expect(choices(session).sort()).toEqual(["S5", "H4", "D9", "S5 H4", "S5 D9", "H4 D9", "S5 H4 D9"].sort());
  });

  it.each([["S5", "5 < 9", false], ["S5 H4", "9 = 9", true], ["S5 H4 D3", "12 > 9", true]])("サイズの合計で比べる：%s（%s）で、対象の♣9が墓地へ移る：%s", (picked, _, moved) => {
    const { session, me, foe } = start(["S5", "H4", "D3"], ["C9"]);
    kill(session, foe.field[0]);
    choose(session, picked);
    settle(session);
    expect(fieldOf(foe)).toEqual(moved ? [] : ["C9"]);
    // 足りなくても、選んだ兵士は墓地へ移っている
    expect(fieldOf(me)).toEqual(["S5", "H4", "D3"].filter((c) => !picked.split(" ").includes(c)));
    expect(codes(me.grave)).toEqual(expect.arrayContaining(picked.split(" ")));
  });

  it("アップ・ダウンを足し引きしたサイズで比べる。装備兵は、札の合計", () => {
    const { session, me, foe } = start(["S5", "S8"], ["C9", "C4"]);
    fog(me, me.field[0], 3, "HA"); // 5 → 8
    fog(foe, foe.field[0], -1, "SA"); // 9 → 8
    arm(foe, "C4", "C5"); // 9
    arm(me, "S8", "S2"); // 10
    refresh(session);
    kill(session, foe.field[0]);
    choose(session, "S5");
    expect(fieldOf(foe)).toEqual(["C4+C5"]);
    kill(session, foe.field[0]);
    choose(session, "S8+S2");
    settle(session);
    expect([fieldOf(me), fieldOf(foe)]).toEqual([[], []]);
  });

  it("自分の場に兵士がいないときは、1体も移せないので、何も起きない（サイズ0の魔術士も、墓地に移さない）", () => {
    const { session, foe } = start(["-S5"], ["JJoker"]);
    expect(foe.field[0].kind).toBe("魔術士");
    kill(session, foe.field[0]);
    expect([waiting(session).source.type, fieldOf(foe)]).toEqual(["ACTION_REQUEST", ["JJoker"]]);
    expect(resolved(session, "action.instantKill")).toHaveLength(1);
  });

  it("サイズ0の魔術士でも、1体として選べる。合計0は、サイズ0の対象に足りる", () => {
    const { session, foe } = start(["JJoker"], ["JJoker"]);
    kill(session, foe.field[0]);
    choose(session, "JJoker");
    expect(fieldOf(foe)).toEqual([]);
  });

  it("自分の兵士も対象にできて、それも、選ぶ兵士に入る", () => {
    const { session, me } = start(["S5", "H9"], []);
    const target = me.field[1];
    kill(session, target);
    choose(session, "S5 H9");
    settle(session);
    expect(fieldOf(me)).toEqual([]);
    expect(codes(me.grave).filter((c) => c === "H9")).toHaveLength(1);
  });

  it("世代交代：墓地へ移った英雄・エース・Joker 1枚につき1回、その持ち主で誘発する", () => {
    const { session, me, foe, myKey, foeKey } = start(["SK", "HA", "D5"], ["CQ"]);
    kill(session, foe.field[0]);
    choose(session, "SK HA D5");
    passAll(session);
    expect(resolved(session, "action.nextGeneration").map((r) => r.controller).sort()).toEqual([myKey, myKey, foeKey].sort());
    expect([fieldOf(me), fieldOf(foe)]).toEqual([[], []]);
  });

  it("選んだ兵士は、同時に墓地へ移る。墓地の一番上は、1枚だけ選ぶ", () => {
    const { session, me, foe } = start(["S5", "H4", "D3"], ["CK"]);
    kill(session, foe.field[0]);
    choose(session, "S5 H4 D3");
    expect(waiting(session).patterns).toHaveLength(3);
    submit(session, 1);
    expect([fieldOf(me), fieldOf(foe), waiting(session).source.type]).toEqual([[], ["CK"], "ACTION_REQUEST"]);
  });

  it("兵士が20体いても、8体ずつに分けて聞くので、選択肢は1回に256通りまで。合計は、全部を足したもので比べる", () => {
    const mine = ["S", "H"].flatMap((s) => ["2", "3", "4", "5", "6", "8", "9", "10"].map((r) => s + r)).concat("D2", "D3", "D4", "D5");
    const { session, me, foe } = start(mine, ["CK"]);
    arm(foe, "CK", "CQ");
    refresh(session); // 25
    kill(session, foe.field[0]);
    const sizes: number[] = [];
    for (const pick of ["S10", "", "D5"]) {
      sizes.push(waiting(session).patterns.length);
      choose(session, pick);
    }
    expect(sizes).toEqual([256, 256, 16]);
    settle(session);
    expect([me.field.length, fieldOf(foe)]).toEqual([18, ["CK+CQ"]]);

    kill(session, foe.field[0]);
    // 前の組で1体も選ばなかったら、最後の組では1体以上を選ぶ
    while (waiting(session).patterns.some((p) => waiting(session).catalog.effectSelections[p.effectSelectionRef!].selectedValues!.length === 0)) choose(session, "");
    expect(choices(session)).not.toContain("");
  });
});

describe("ファントムリバース：キーユニットの防壁をチャージ状態の兵士にする", () => {
  const start = (field: string[], more: Side = {}) => board({ trumps: ["H7"], field, ...more }, { field: ["C8"], hand: ["H9", "D9"] });
  const reverse = (session: GameSession, me: any, card: string) => act(session, { action: "action.phantomReverse", unit: unitOf(me, card).unitId });
  const keyUnits = (session: GameSession, me: any) => {
    const { catalog, patterns } = waiting(session);
    const units = patterns.filter((p) => p.kind === "ACTION" && catalog.actions[p.actionSelectionRef!].actionId === "action.phantomReverse").map((p) => catalog.unitSelections[p.keyUnitSelectionRef!].unitIds[0]);
    return units.map((id) => name(me.field.find((u: any) => u.unitId === id)));
  };

  it("起動条件：自分の表切札に「ファントム」がある", () => {
    expectNeedsOwnFaceUpTrump("action.phantomReverse", "H7", { field: ["-S5"] });
    expect(definition("action.phantomReverse").activationCondition).toEqual({ activeComponent: { relation: "self", component: "trump.h7" } });
  });

  it("キーユニットは、自分のチャージ状態の防壁1体。コスト C でドライブする", () => {
    const { session, me } = start(["-S5", "-S6", "S8"]);
    expect(keyUnits(session, me)).toEqual(["S5", "S6"]);
    drive(me, "S5");
    refresh(session);
    expect(keyUnits(session, me)).toEqual(["S6"]);
    reverse(session, me, "S6");
    expect(states(me)).toEqual(["drive", "drive", "charge"]);
  });

  it("魔法・直接・通常・メイン：ステージに積まれる。相手のターンには使えない", () => {
    const b = start(["-S5"]);
    reverse(b.session, b.me, "S5");
    expect([b.session.state.stage.requests.length, unitOf(b.me, "S5").face]).toEqual([1, "down"]);
    const other = start(["-S5"]);
    inFoesTurn(other);
    expect(canPlay(other.session, "action.phantomReverse")).toBe(false);
    expect(definition("action.phantomReverse").type).toBe("magic");
  });

  it.each([["S5", "一般兵"], ["SJ", "英雄"], ["HK", "英雄"], ["DA", "エース"], ["JJoker", "魔術士"]])("%s の防壁は、表向きの %s になる。チャージ状態で、もとの場所のまま", (card, kind) => {
    const { session, me } = start([`-${card}`, "-C2"]);
    const { unitId } = me.field[0];
    reverse(session, me, card);
    passAll(session);
    const unit = me.field[0];
    expect([name(unit), unit.kind, unit.face, unit.state, unit.unitId]).toEqual([card, kind, "up", "charge", unitId]);
  });

  it("前のターンからいた防壁なら、このターンにアタックできる。このターンに出した防壁の兵士は、エースと魔術士のほかはできない", () => {
    const canAttack = (card: string, isNew: boolean) => {
      const { session, me } = isNew ? start([], { hand: [card] }) : start([`-${card}`]);
      if (isNew) {
        act(session, { action: "action.setBulwark" });
        passAll(session);
        expect(me.field[0].kind).toBe("防壁");
      }
      reverse(session, me, card);
      passAll(session);
      if (!canPlay(session, "action.attack")) return false;
      act(session, { action: "action.attack" });
      while (session.state.stage.requests.length > 0 && waiting(session).source.type === "ACTION_REQUEST") pass(session);
      return waiting(session).source.type === "EFFECT_RESOLUTION" && choices(session).includes(card);
    };
    expect([canAttack("S5", false), canAttack("S5", true), canAttack("SA", true)]).toEqual([true, false, true]);
  });

  it("リクエストした後に切札が裏になって <ファントム> がなくなっても、効果は行う（起動条件とキーユニットは、リクエストするときに見る）", () => {
    const { session, me } = start(["-S5"]);
    reverse(session, me, "S5");
    me.trumps[0].face = "down";
    refresh(session);
    passAll(session);
    expect([me.field[0].kind, me.field[0].state]).toEqual(["一般兵", "charge"]);
  });

  it("解決するまでに、キーユニットが場を離れたか、もう兵士になっていたら、何も起きない", () => {
    for (const change of ["gone", "soldier"] as const) {
      const { session, me } = start(["-S5", "-S6"]);
      reverse(session, me, "S5");
      const unit = unitOf(me, "S5");
      if (change === "gone") me.life.push(...me.field.splice(0, 1)[0].cards);
      else Object.assign(unit, { componentId: "character.soldier", kind: "一般兵", face: "up" });
      refresh(session);
      passAll(session);
      expect(fieldOf(me)).toEqual(change === "gone" ? ["S6"] : ["S5", "S6"]);
      expect(states(me)[0]).toBe(change === "gone" ? "charge" : "drive");
    }
  });
});

/** エンドをリクエストしたときの誘発 */
describe("エンドアクションをリクエストした時の誘発（幻影・充足・手札補充）", () => {
  const TRIGGERS = [["H7", "action.illusion"], ["D9", "action.satisfaction"], ["C7", "action.handRefill"]] as const;
  const end = (session: GameSession) => act(session, { action: "action.end" });

  it.each(TRIGGERS)("%s：自分の表切札にあり、自分がエンドをリクエストした時だけ、%s が1回誘発する", (trump, action) => {
    const count = (mine: string[], theirs: string[] = []) => {
      const { session } = board({ trumps: mine, field: ["S5"] }, { trumps: theirs });
      end(session);
      settle(session);
      return resolved(session, action).length;
    };
    expect([count([trump]), count([`-${trump}`]), count(["S4"], [trump])]).toEqual([1, 0, 0]);
  });

  it.each(TRIGGERS)("%s：エンドのほかのアクションでは誘発しない。直接リクエストもできない（%s）", (trump, action) => {
    const { session, me } = board({ trumps: [trump], field: ["S5", "-H2"], hand: ["D8"] });
    play(session, me, "action.summonSoldier", ["D8"]);
    passAll(session);
    expect([resolved(session, action).length, canPlay(session, action)]).toEqual([0, false]);
    expect([definition(action).type, definition(action).request]).toEqual(["triggered", { trigger: "triggered", speed: "immediate", timing: "quick" }]);
  });

  it("即時なので、エンドがステージに積まれて解決するより先に終わる（BDR-6）。相手は、その後のエンドに割り込める", () => {
    const { session, me, myKey, foeKey } = board({ trumps: ["C7"], hand: ["S5"] }, { hand: ["H9"] });
    end(session);
    expect([me.hand.length, session.state.turnPlayer]).toEqual([3, myKey]);
    expect(session.state.stage.requests.map((r: any) => r.actionId)).toEqual(["action.end"]);
    pass(session);
    expect(waiting(session).playerId).toBe(foeKey);
    passAll(session);
    expect([session.state.turnPlayer, resolved(session, "action.handRefill").length]).toEqual([foeKey, 1]);
  });

  it("手札補充：ライフの一番上からカードを2枚引き、手札に加える。手札が6枚なら8枚になり、エンドの解決で1枚捨てる（BDR-6）", () => {
    const { session, me } = board({ trumps: ["C7"], hand: ["S2", "S3", "S4", "S5", "S6", "S8"] });
    const top = me.life.slice(0, 2).map((c: any) => c.id);
    end(session);
    expect(me.hand.map((c: any) => c.id).slice(-2)).toEqual(top);
    expect(me.hand).toHaveLength(8);
    while (waiting(session).source.type === "ACTION_REQUEST") pass(session);
    expect(waiting(session).patterns).toHaveLength(8);
    submit(session, 0);
    expect(me.hand).toHaveLength(7);
  });

  it("手札補充：ライフが2枚なら0枚になり、負ける。1枚なら1枚だけ引いて、負ける", () => {
    for (const left of [2, 1]) {
      const { session, me, foeKey } = board({ trumps: ["C7"] });
      me.life.length = left;
      refresh(session);
      end(session);
      expect([me.hand.length, session.advance()]).toEqual([left, { type: "FINISHED", result: { reason: expect.any(String), winner: foeKey } }]);
    }
  });

  it("充足：自分の場にいる全てのキャラクターをチャージ状態にする。相手のキャラクターは変えない", () => {
    const { session, me, foe } = board({ trumps: ["D9"], field: ["S5", "-S6", "SK", "S8"] }, { field: ["C5", "-C6"] });
    drive(me, "S5", "S6", "SK");
    drive(foe, "C5", "C6");
    refresh(session);
    end(session);
    expect([states(me), states(foe)]).toEqual([["charge", "charge", "charge", "charge"], ["drive", "drive"]]);
  });

  it("充足と喪失：喪失が止めるのは「チャージアクションの効果で」だけなので、充足ではチャージする", () => {
    const { session, me } = board({ trumps: ["D9"], field: ["S5"] }, { trumps: ["D5"], field: ["C5"] });
    drive(me, "S5");
    refresh(session);
    end(session);
    expect(states(me)).toEqual(["charge"]);
  });

  it("2つ同時に誘発したら、2つとも、1つずつ解決する", () => {
    const { session, me } = board({ trumps: ["C7", "D9"], field: ["S5"], hand: ["S2"] });
    drive(me, "S5");
    refresh(session);
    end(session);
    expect(waiting(session).source.type).toBe("TRIGGER_ORDER"); // どちらを先にするかを選ぶ（[5-D-2]）
    submit(session, 1);
    expect([me.hand.length, states(me)]).toEqual([3, ["charge"]]);
    expect(session.state.stage.requests.map((r: any) => r.actionId)).toEqual(["action.end"]);
  });

  it("幻影で選んでいる間は、後の誘発は待ち、エンドはまだステージにない。1つ戻して、別の選び方もできる", () => {
    const { session, me, myKey } = board({ trumps: ["H7", "C7"], field: ["S5", "-S6"], hand: ["S2"] });
    end(session);
    submit(session, 0); // 幻影を先にする（[5-D-2]）
    expect([waiting(session).source.type, waiting(session).playerId, me.hand.length, session.state.stage.requests.length]).toEqual(["EFFECT_RESOLUTION", myKey, 1, 0]);
    const before = saveAndLoad(session);
    choose(session, "S5");
    choose(session, "S6");
    expect([fieldOf(me), me.hand.length, session.state.stage.requests.map((r: any) => r.actionId)]).toEqual([["S6", "S5"], 3, ["action.end"]]);
    expect([resolved(session, "action.illusion").length, resolved(session, "action.handRefill").length]).toEqual([1, 1]);
    choose(before, "");
    const other = before.state.players[myKey];
    expect([fieldOf(other), other.field[0].kind, other.hand.length]).toEqual([["S5", "S6"], "一般兵", 3]);
  });

  it("エンドで誘発した後に、相手がエンドに割り込んでも、同じエンドでもう1回は誘発しない", () => {
    const { session, foe } = board({ trumps: ["C7"], hand: ["S5"] }, { field: ["C5"], hand: ["H9", "H8"] });
    end(session);
    pass(session);
    play(session, foe, "action.up", ["H9"], foe.field[0].unitId);
    passAll(session);
    expect(resolved(session, "action.handRefill")).toHaveLength(1);
  });

  it("相手のエンドでは誘発しない。次の自分のエンドでは、また誘発する", () => {
    const b = board({ trumps: ["D9"], field: ["S5"] }, { field: ["C5"] });
    toFoesTurn(b);
    act(b.session, { action: "action.end" });
    passAll(b.session);
    expect(resolved(b.session, "action.satisfaction")).toHaveLength(1);
    toFoesTurn(b);
    expect(resolved(b.session, "action.satisfaction")).toHaveLength(2);
  });
});

describe("休息：自分の場にいる全ての兵士をチャージ状態にする", () => {
  it("起動条件：自分の表切札に「充足」がある。コスト B なので、チャージ状態の防壁が要る", () => {
    expectNeedsOwnFaceUpTrump("action.rest", "D9", { field: ["S5", "-S6"] });
    expect(canPlay(board({ trumps: ["D9"], field: ["S5", "S6"] }).session, "action.rest")).toBe(false);
  });

  it("兵士だけをチャージ状態にする。コストでドライブした防壁と、相手の兵士は、そのまま", () => {
    const { session, me, foe } = board({ trumps: ["D9"], field: ["S5", "SK", "-S6"] }, { field: ["C5"] });
    drive(me, "S5", "SK");
    drive(foe, "C5");
    refresh(session);
    act(session, { action: "action.rest" });
    expect([states(me), session.state.stage.requests.length]).toEqual([["drive", "drive", "drive"], 1]);
    passAll(session);
    expect([states(me), states(foe)]).toEqual([["charge", "charge", "drive"], ["drive"]]);
  });

  it("魔法・直接・通常・メイン。1ターンに何回でも使える", () => {
    const { session, me } = board({ trumps: ["D9"], field: ["S5", "-S6", "-S8"] });
    for (let i = 0; i < 2; i++) {
      drive(me, "S5");
      refresh(session);
      act(session, { action: "action.rest" });
      passAll(session);
      expect(states(me)[0]).toBe("charge");
    }
    const { type, request } = definition("action.rest");
    expect([type, request]).toEqual(["magic", { trigger: "direct", speed: "normal", timing: "main" }]);
  });
});

describe("幻影：1. 自分の場にいる兵士を好きな数だけ選び、チャージ状態の防壁にする", () => {
  const start = (mine: string[], more: Side = {}) => board({ trumps: ["H7"], field: mine, ...more }, { field: ["C8", "-C9"], hand: ["H9"] });
  const end = (session: GameSession) => act(session, { action: "action.end" });

  it("0体から全部まで選べる。選べるのは、自分の兵士だけ", () => {
    const { session } = start(["S5", "-S6", "SK"]);
    end(session);
    expect(choices(session).sort()).toEqual(["", "S5", "SK", "S5 SK"].sort());
  });

  it.each([["S5", "一般兵"], ["SK", "英雄"], ["SA", "エース"], ["JJoker", "魔術士"]])("%s（%s）は、伏せたチャージ状態の防壁になる。場を離れないので、世代交代は誘発しない", (card, kind) => {
    const { session, me } = start([card, "S9"]);
    expect(me.field[0].kind).toBe(kind);
    drive(me, card);
    refresh(session);
    end(session);
    choose(session, card);
    const unit = me.field[0];
    expect([name(unit), unit.kind, unit.face, unit.state]).toEqual([card, "防壁", "down", "charge"]);
    expect(me.field[1].kind).toBe("一般兵");
    passAll(session);
    expect(resolved(session, "action.nextGeneration")).toEqual([]);
  });

  it("兵士が複数のカードから成る場合、1枚ずつ防壁にする", () => {
    const { session, me } = start(["S5", "S9"]);
    arm(me, "S5", "SQ");
    refresh(session);
    end(session);
    choose(session, "S5+SQ");
    expect([fieldOf(me), me.field.map((u: any) => u.kind)]).toEqual([["S5", "SQ", "S9"], ["防壁", "防壁", "一般兵"]]);
  });

  it("兵士の時に受けた効果は無くなる：あとで兵士に戻しても、アップは付かない", () => {
    const { session, me, myKey } = start(["S5"]);
    fog(me, me.field[0], 4, "HA");
    refresh(session);
    expect(seenUnits(session, myKey)[0].currentSize).toBe(9);
    end(session);
    choose(session, "S5");
    Object.assign(me.field[0], { componentId: "character.soldier", kind: "一般兵", face: "up" });
    refresh(session);
    expect(seenUnits(session, myKey)[0].currentSize).toBe(5);
  });

  it("相手からは、どの防壁が何の札か、もう見えない", () => {
    const { session, me, myKey, foeKey } = start(["S5", "S6"]);
    const ids = me.field.flatMap((u: any) => [u.unitId, u.cards[0].id]);
    end(session);
    choose(session, "S5 S6");
    settle(session);
    pass(session);
    expect(waiting(session).playerId).toBe(foeKey);
    const text = JSON.stringify(waiting(session));
    for (const id of ids) expect(text).not.toContain(`"${id}"`);
    expect(JSON.stringify(seenUnits(session, myKey, foeKey))).not.toMatch(/"rank":"[56]"/);
  });
});

describe("幻影：2. 自分の場にいる防壁の順番を任意の順番に並び替えてもよい", () => {
  const start = (mine: string[]) => {
    const b = board({ trumps: ["H7"], field: mine }, { field: ["C8", "-C9"], hand: ["H9"] });
    act(b.session, { action: "action.end" });
    return b;
  };

  it("並べ替えないことも選べる", () => {
    const { session, me } = start(["-S5", "-S6", "-S8"]);
    expect(choices(session)).toEqual(["", "S5", "S6", "S8"]);
    choose(session, "");
    expect([fieldOf(me), waiting(session).source.type]).toEqual([["S5", "S6", "S8"], "ACTION_REQUEST"]);
  });

  it("1番目から1体ずつ選び、どの並びにもできる。残りが1体になれば決まる", () => {
    const orders = new Set<string>();
    const walk = (picked: string[]) => {
      const { session, me } = start(["-S5", "-S6", "-S8"]);
      for (const p of picked) choose(session, p);
      if (waiting(session).source.type === "ACTION_REQUEST") return void orders.add(fieldOf(me).join(" "));
      for (const next of choices(session).filter(Boolean)) walk([...picked, next]);
    };
    walk([]);
    expect([...orders].sort()).toEqual(["S5 S6 S8", "S5 S8 S6", "S6 S5 S8", "S6 S8 S5", "S8 S5 S6", "S8 S6 S5"]);
  });

  it("1で防壁にした札も並べ替える。兵士の場所と、向きは変わらない", () => {
    const { session, me } = start(["-S5", "S9", "-S6", "SK"]);
    drive(me, "S5");
    choose(session, "SK");
    for (const p of ["SK", "SK S6"]) choose(session, p);
    expect(fieldOf(me)).toEqual(["SK", "S9", "S6", "S5"]);
    expect(states(me)).toEqual(["charge", "charge", "charge", "drive"]);
  });

  it("防壁が1体以下なら、聞かない", () => {
    expect([start(["-S5"]), start([])].map(({ session }) => waiting(session).source.type)).toEqual(["ACTION_REQUEST", "ACTION_REQUEST"]);
  });

  it("防壁が20体いても、選択肢は1回に21通りまで", () => {
    const cards = ["S", "D"].flatMap((s) => ["2", "3", "4", "5", "6", "8", "9", "10", "J", "Q"].map((r) => s + r));
    const { session, me } = start(cards.map((c) => `-${c}`));
    const sizes: number[] = [];
    while (waiting(session).source.type === "EFFECT_RESOLUTION") {
      const { patterns } = waiting(session);
      sizes.push(patterns.length);
      submit(session, patterns.length - 1);
    }
    expect([sizes.length, Math.max(...sizes)]).toEqual([19, 21]);
    expect(fieldOf(me)).toEqual([...cards].reverse());
  });

  it("相手に渡るデータには、並べ替えたことだけが出て、新しい並びは出ない", () => {
    const { session, me, foeKey } = start(["-S5", "-S6", "-S8"]);
    for (const p of ["S8", "S8 S5"]) choose(session, p);
    const events = session.logRecorder.getEvents().filter((e: any) => e.type === "units.reordered");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ unitCount: 3 });
    expect(JSON.stringify(events[0])).not.toMatch(/test-unit|S8/);
    pass(session);
    expect(waiting(session).playerId).toBe(foeKey);
    const text = JSON.stringify(waiting(session));
    for (const id of me.field.flatMap((u: any) => [u.unitId, u.cards[0].id])) expect(text).not.toContain(`"${id}"`);
  });

  it("選んでいる途中で保存して戻しても、続けられる", () => {
    const { session, myKey } = start(["-S5", "S9", "-S6", "-S8"]);
    choose(session, "S9");
    choose(session, "S8");
    const restored = saveAndLoad(session);
    for (const p of ["S8 S9", "S8 S9 S6"]) choose(restored, p);
    expect(fieldOf(restored.state.players[myKey])).toEqual(["S8", "S9", "S6", "S5"]);
  });
});

describe("内乱：対象の対戦相手の手札の枚数が自分の手札の枚数以上の場合、対象の対戦相手は手札を2枚捨てる", () => {
  const start = (mine: string[], theirs: string[], more: Side = {}) => board({ trumps: ["C5"], field: ["-S6"], hand: ["C9", ...mine], ...more }, { field: ["C8"], hand: theirs });
  const use = ({ session, me }: Board) => { play(session, me, "action.civilWar", ["C9"]); while (waiting(session).source.type === "ACTION_REQUEST" && session.state.stage.requests.length > 0) pass(session); };

  it("起動条件：自分の表切札に「内乱」がある。コスト B。キーカードは ♣A〜K の1枚", () => {
    expectNeedsOwnFaceUpTrump("action.civilWar", "C5", { field: ["-S6"], hand: ["C9"] });
    const { session, me } = board({ trumps: ["C5"], field: ["-S6"], hand: ["CA", "C10", "CK", "S9", "JJoker"] });
    const { catalog, patterns } = waiting(session);
    const keys = patterns.filter((p) => p.kind === "ACTION" && catalog.actions[p.actionSelectionRef!].actionId === "action.civilWar").map((p) => catalog.cardSelections[p.keyCardSelectionRef!].cardIds);
    expect(keys.map(([id]) => codes(me.hand.filter((c: any) => c.id === id))[0])).toEqual(["CA", "C10", "CK"]);
    expect(canPlay(board({ trumps: ["C5"], field: ["S6"], hand: ["C9"] }).session, "action.civilWar")).toBe(false);
  });

  it("捨てる札は、対戦相手が選ぶ。使った人には、相手の手札が見えない", () => {
    const b = start(["S9"], ["H2", "H3", "H4"]);
    const ids = b.foe.hand.map((c: any) => c.id);
    use(b);
    expect(waiting(b.session).playerId).toBe(b.foeKey);
    expect(choices(b.session)).toEqual(["H2 H3", "H2 H4", "H3 H4"]);
    choose(b.session, "H2 H4");
    skipGraveTop(b.session);
    expect(codes(b.foe.hand)).toEqual(["H3"]);
    expect(codes(b.foe.grave)).toEqual(expect.arrayContaining(["H2", "H4"]));
    expect(waiting(b.session).playerId).toBe(b.myKey);
    expect(JSON.stringify(waiting(b.session))).not.toContain(`"${ids[1]}"`);
  });

  it.each([[["S9", "S8"], ["H2", "H3"], true], [["S9", "S8", "S2"], ["H2", "H3"], false], [["S9"], ["H2", "H3"], true]])("解決するときの枚数で比べる：自分 %s、相手 %s → 捨てる：%s", (mine, theirs, discards) => {
    const b = start(mine as string[], theirs as string[]);
    use(b);
    settle(b.session);
    expect(b.foe.hand).toHaveLength(discards ? 0 : 2);
  });

  it("相手の手札が1枚なら、1枚だけ捨てる。0枚なら、何も捨てず、暴動も誘発しない", () => {
    for (const [theirs, riots] of [[["H2"], 1], [[], 0]] as const) {
      const b = start([], [...theirs]);
      const [life] = lifeOf(b.foe);
      use(b);
      settle(b.session);
      expect([b.foe.hand.length, resolved(b.session, "action.riot").length, life - b.foe.life.length]).toEqual([0, riots, riots * 2]);
    }
  });

  it("リクエストした後に、自分の「内乱」が裏になっても捨てさせる。暴動は、捨てた時に表でなければ誘発しない", () => {
    const b = start([], ["H2", "H3"]);
    play(b.session, b.me, "action.civilWar", ["C9"]);
    b.me.trumps[0].face = "down";
    refresh(b.session);
    passAll(b.session);
    expect([b.foe.hand.length, resolved(b.session, "action.riot").length]).toEqual([0, 0]);
  });

  it("魔法・直接・通常・メイン。対戦相手はカウンターできる", () => {
    const b = board({ trumps: ["C5"], field: ["-S6"], hand: ["C9"] }, { hand: ["C10", "H2", "H3"] });
    play(b.session, b.me, "action.civilWar", ["C9"]);
    pass(b.session);
    act(b.session, { action: "action.counter" });
    passAll(b.session);
    expect([resolved(b.session, "action.civilWar").length, codes(b.me.grave).includes("C9")]).toEqual([1, true]);
    expect(b.foe.hand).toHaveLength(1);
  });
});

describe("暴動：対戦相手が手札を捨てた時に誘発し、捨てられた手札の枚数×2点のダメージを、捨てたプレイヤーに与える", () => {
  const riots = (session: GameSession) => resolved(session, "action.riot");

  it("内乱で2枚捨てたら、1回だけ誘発して4点", () => {
    const b = board({ trumps: ["C5"], field: ["-S6"], hand: ["C9"] }, { hand: ["H2", "H3"] });
    const life = lifeOf(b.me, b.foe);
    play(b.session, b.me, "action.civilWar", ["C9"]);
    passAll(b.session);
    expect(riots(b.session).map((r) => r.controller)).toEqual([b.myKey]);
    expect([life[0] - b.me.life.length, life[1] - b.foe.life.length]).toEqual([0, 4]);
  });

  it("コスト D（アップ）：1枚につき1回、2点。払ったアップが解決するより先に与える", () => {
    const b = board({ field: ["S5"], hand: ["H9", "H8"] }, { trumps: ["C5"] });
    const [life] = lifeOf(b.me);
    play(b.session, b.me, "action.up", ["H9"], b.me.field[0].unitId);
    settle(b.session);
    expect([riots(b.session).length, life - b.me.life.length]).toEqual([1, 2]);
    expect(b.session.state.stage.requests.map((r: any) => r.actionId)).toEqual(["action.up"]);
  });

  it("コスト DD（クイックオープン）：2枚を同時に捨てた1回として、4点（もりくまの回答、2026-12-24）", () => {
    const b = board({ trumps: ["-S4"], hand: ["H9", "H8", "D7"] }, { trumps: ["C5"] });
    const [life] = lifeOf(b.me);
    act(b.session, { action: "action.quickOpen" });
    settle(b.session);
    expect([riots(b.session).length, life - b.me.life.length]).toEqual([1, 4]);
  });

  it("コスト DL（クイック防壁設置）：D の1枚で2点が1回。L の1点は、捨てたことにならない。墓地の一番上を選んだ後、防壁を出す前に与える", () => {
    const b = board({ trumps: ["DA"], hand: ["H9", "H8"] }, { trumps: ["C5"] });
    const [life] = lifeOf(b.me);
    act(b.session, { action: "action.quickSetBulwark" });
    // コストの2枚の一番上（もりくまの回答、2026-12-24）を選ぶまでは、暴動は解決しない
    expect([waiting(b.session).source.type, riots(b.session).length, life - b.me.life.length]).toEqual(["ZONE_TOP_SELECTION", 0, 1]);
    submit(b.session, 0);
    // 次に選ぶのは、暴動のダメージの2枚の一番上
    expect([waiting(b.session).source.type, life - b.me.life.length, b.me.field]).toEqual(["ZONE_TOP_SELECTION", 3, []]);
    settle(b.session);
    expect([riots(b.session).length, life - b.me.life.length, fieldOf(b.me)]).toEqual([1, 3, ["H8"]]);
  });

  it("コスト DL でライフが0枚になっていたら、墓地の一番上を選んだ後、暴動が解決したところで負ける。防壁は出ない", () => {
    const b = board({ trumps: ["DA"], hand: ["H9", "H8"] }, { trumps: ["C5"] });
    b.me.life.length = 1;
    refresh(b.session);
    act(b.session, { action: "action.quickSetBulwark" });
    expect([waiting(b.session).source.type, b.me.life.length]).toEqual(["ZONE_TOP_SELECTION", 0]);
    submit(b.session, 0);
    expect(b.session.advance()).toMatchObject({ type: "FINISHED", result: { winner: b.foeKey } });
    expect([riots(b.session).length, resolved(b.session, "action.quickSetBulwark"), b.me.field]).toEqual([1, [], []]);
  });

  it("エンドの、7枚への調整：3枚捨てたら、1回で6点", () => {
    const b = board({ hand: ["S2", "S3", "S4", "S5", "S6", "S8", "S9", "S10", "SJ", "SQ"] }, { trumps: ["C5"] });
    const [life] = lifeOf(b.me);
    act(b.session, { action: "action.end" });
    passAll(b.session);
    expect([b.me.hand.length, riots(b.session).length, life - b.me.life.length]).toEqual([7, 1, 6]);
    // 捨てた後にターンが移るので、チャージと暴動は、同じ人の誘発になる。即時は、メイン → クイックの順（core.rst の [5-5]・[5-6]）
    const order = b.session.state.stage.history.map((h: any) => h.actionId);
    expect(order).toEqual(["action.end", "action.charge", "action.riot", "action.draw"]);
  });

  it("ハンデス：自分が選んだ札を相手に捨てさせても、相手が捨てたので誘発する", () => {
    const b = board({ trumps: ["C5"], field: ["-S6"], hand: ["D9", "C9"] }, { hand: ["H2", "H3"] });
    const [life] = lifeOf(b.foe);
    play(b.session, b.me, "action.handeth", ["D9", "C9"]);
    passAll(b.session);
    expect([codes(b.foe.hand), riots(b.session).length, life - b.foe.life.length]).toEqual([["H3"], 1, 2]);
  });

  it("自分が捨てたときは誘発しない", () => {
    const b = board({ trumps: ["C5"], field: ["S5"], hand: ["H9", "H8"] });
    play(b.session, b.me, "action.up", ["H9"], b.me.field[0].unitId);
    passAll(b.session);
    expect(riots(b.session)).toEqual([]);
  });

  it("捨てるのではない動きでは、誘発しない：キーカードとして出す、解決したキーカードが墓地へ行く、エンドで7枚以下", () => {
    const b = board({ field: ["-S6"], hand: ["S5", "S9"] }, { trumps: ["C5"], field: ["C8"] });
    play(b.session, b.me, "action.summonSoldier", ["S5"]);
    passAll(b.session);
    toFoesTurn(b);
    expect(riots(b.session)).toEqual([]);
  });

  it("裏切札の「内乱」では誘発しない。両者が「内乱」を持つときは、捨てた人の対戦相手だけで誘発する", () => {
    const run = (mine: string[], theirs: string[]) => {
      const b = board({ trumps: mine, field: ["S5"], hand: ["H9", "H8"] }, { trumps: theirs });
      play(b.session, b.me, "action.up", ["H9"], b.me.field[0].unitId);
      settle(b.session);
      return riots(b.session).map((r) => (r.controller === b.myKey ? "me" : "foe"));
    };
    expect([run([], ["-C5"]), run(["C5"], ["C5"])]).toEqual([[], ["foe"]]);
  });

  it("暴動にはキーカードがないので、要塞はダメージを止めない", () => {
    const b = board({ trumps: ["C9"], field: ["S5"], hand: ["H9", "H8"] }, { trumps: ["C5"] });
    const [life] = lifeOf(b.me);
    play(b.session, b.me, "action.up", ["H9"], b.me.field[0].unitId);
    settle(b.session);
    expect(life - b.me.life.length).toBe(2);
  });

  it("暴動のダメージでライフが0になったら、アクションが解決する前に負ける", () => {
    const b = board({ field: ["S5"], hand: ["H9", "H8"] }, { trumps: ["C5"] });
    b.me.life.length = 2;
    refresh(b.session);
    play(b.session, b.me, "action.up", ["H9"], b.me.field[0].unitId);
    submit(b.session, 0); // 墓地の一番上
    expect(b.session.advance()).toMatchObject({ type: "FINISHED", result: { winner: b.foeKey } });
    expect(resolved(b.session, "action.up")).toEqual([]);
  });

  it("捨てたことの記録には、枚数だけが入り、札の名前は入らない", () => {
    const b = board({ field: ["S5"], hand: ["H9", "H8"] }, { trumps: ["C5"] });
    const secret = b.me.hand[1].id;
    play(b.session, b.me, "action.up", ["H9"], b.me.field[0].unitId);
    const found = b.session.logRecorder.getEvents().filter((e: any) => e.type === "trigger.detected" && e.event?.type === "handDiscarded" || JSON.stringify(e).includes("action.riot"));
    expect(found.length).toBeGreaterThan(0);
    expect(JSON.stringify(found)).not.toContain(secret);
  });
});

describe("リセット", () => {
  const start = (mine: Side = {}, theirs: Side = {}) => board({ trumps: ["C8", "-S4"], field: ["S5", "-S6"], ...mine }, { trumps: ["C9", "-SA"], field: ["C5", "-C6"], hand: ["H9", "H3", "H4"], ...theirs });
  /** リセットを使い、相手が捨てる2枚を選ぶ所で止まる */
  const ask = ({ session }: Board) => act(session, { action: "action.reset" });
  /** リセットを使い、相手が want を捨てて（捨てないなら ""）、最後まで解決する */
  const reset = (b: Board, want = "") => { ask(b); choose(b.session, want); skipGraveTop(b.session); };

  it("起動条件：自分の表切札に「リセット」がある", () => {
    expectNeedsOwnFaceUpTrump("action.reset", "C8", {});
  });

  it("魔法・直接・即時・クイック。コスト L：相手のターンにも使え、ステージに積まれない。自分に1点", () => {
    const b = start();
    inFoesTurn(b);
    const [life] = lifeOf(b.me);
    act(b.session, { action: "action.reset" });
    expect([life - b.me.life.length, b.session.state.stage.requests.length]).toEqual([1, 1]);
    expect([definition("action.reset").type, definition("action.reset").request]).toEqual(["magic", { trigger: "direct", speed: "immediate", timing: "quick" }]);
  });

  it("1. 対戦相手が、先に選ぶ。まだ場も切札もそのまま。捨てないことも、2枚を捨てることも選べる。1枚だけは選べない", () => {
    const b = start();
    ask(b);
    expect(waiting(b.session).playerId).toBe(b.foeKey);
    expect(choices(b.session)).toEqual(["", "H9 H3", "H9 H4", "H3 H4"]);
    expect([fieldOf(b.me).length, fieldOf(b.foe).length, ...[...b.me.trumps, ...b.foe.trumps].map((t: any) => t.face)]).toEqual([2, 2, "up", "down", "up", "down"]);
  });

  it("1. 対戦相手が2枚捨てた場合、自分の切札にある♣8を墓地に移す。ほかの切札は残る", () => {
    const b = start();
    reset(b, "H9 H4");
    settle(b.session);
    expect([codes(b.me.trumps), codes(b.me.grave).includes("C8"), codes(b.foe.hand)]).toEqual([["S4"], true, ["H3"]]);
  });

  it("1. 捨てなければ、♣8は裏切札になって残る", () => {
    const b = start();
    reset(b);
    expect([codes(b.me.trumps), b.foe.hand.length, waiting(b.session).source.type]).toEqual([["C8", "S4"], 3, "ACTION_REQUEST"]);
  });

  it.each([[["H2"]], [[]]])("1. 相手の手札が %s なら、2枚捨てられないので、聞かずに2と3だけを行う", (hand) => {
    const b = start({}, { hand });
    ask(b);
    skipGraveTop(b.session);
    expect([codes(b.me.trumps), b.foe.hand.length, waiting(b.session).source.type]).toEqual([["C8", "S4"], hand.length, "ACTION_REQUEST"]);
    expect([b.me.field, b.foe.field, ...[...b.me.trumps, ...b.foe.trumps].map((t: any) => t.face)]).toEqual([[], [], "down", "down", "down", "down"]);
  });

  it("1. 相手も♣8を持っていても、墓地へ移るのは、使った人の♣8だけ", () => {
    const b = start({}, { trumps: ["C8", "-SA"] });
    reset(b, "H9 H3");
    settle(b.session);
    expect([codes(b.me.trumps), codes(b.foe.trumps)]).toEqual([["S4"], ["C8", "SA"]]);
  });

  it("2. 全ての防壁と兵士を墓地に移す（両方の場。装備兵は全部の札）", () => {
    const b = start({ field: ["S5", "-S6", "SK"] });
    arm(b.foe, "C5", "C7");
    refresh(b.session);
    reset(b);
    expect([b.me.field, b.foe.field]).toEqual([[], []]);
    expect(codes(b.me.grave)).toEqual(expect.arrayContaining(["S5", "S6", "SK"]));
    expect(codes(b.foe.grave)).toEqual(expect.arrayContaining(["C5", "C7", "C6"]));
  });

  it("2. 世代交代は、英雄・エース・Joker 1枚につき1回。反撃は、ダメージ判定ではないので誘発しない", () => {
    const b = start({ field: ["SK", "-HA"] }, { field: ["CQ", "-C6"] });
    reset(b);
    passAll(b.session, () => 0);
    const ran = (id: string) => resolved(b.session, id).map((r) => r.controller).sort();
    expect(ran("action.nextGeneration")).toEqual([b.myKey, b.myKey, b.foeKey].sort());
    expect(ran("action.counterattack")).toEqual([]);
  });

  it("2. 2枚捨てたときの墓地の一番上は、2人とも、後から移った場のカードの1枚になる", () => {
    const b = start();
    reset(b, "H9 H3");
    expect([["S5", "S6"], ["C5", "C6"]]).toEqual([expect.arrayContaining([graveTop(b.me)]), expect.arrayContaining([graveTop(b.foe)])]);
  });

  it("3. 全ての切札を裏切札にする（両方の切札。♣8 自身も）", () => {
    const b = start();
    reset(b);
    expect([...b.me.trumps, ...b.foe.trumps].map((t: any) => t.face)).toEqual(["down", "down", "down", "down"]);
  });

  it("3. クローズと違って、フォグは付かない。同じターンに、オープンでまた表にできる", () => {
    const b = start({ hand: ["D9"], field: ["S5", "-S6"] });
    reset(b);
    expect(b.me.fog).toEqual([]);
    putUnit(b.me, "-S9");
    setHand(b.me, ["H9", "H8", "H10"]);
    refresh(b.session);
    act(b.session, { action: "action.quickOpen" });
    passAll(b.session);
    expect(b.me.trumps.some((t: any) => t.face === "up")).toBe(true);
  });

  describe("自分の「内乱」の「暴動」は、相手が2枚捨てても誘発しない（公式の「よくある質問」）", () => {
    // 捨てた時には「内乱」は表でも、誘発チェックは効果を全て実行した後なので、その時には裏になっている
    it("ダメージも、誘発した記録もない", () => {
      const b = start({ trumps: ["C8", "C5"] });
      const [life] = lifeOf(b.foe);
      reset(b, "H9 H3");
      settle(b.session);
      expect([resolved(b.session, "action.riot"), life - b.foe.life.length, b.session.state.requestBuffer.requests]).toEqual([[], 0, []]);
      expect(b.session.logRecorder.getEvents().filter((e: any) => e.actionRef === "action.riot")).toEqual([]);
    });

    it("捨てた後の、墓地の一番上を選ぶ所で保存して戻しても、誘発しない", () => {
      const b = start({ trumps: ["C8", "C5"] });
      const [life] = lifeOf(b.foe);
      ask(b);
      choose(b.session, "H9 H3");
      expect(waiting(b.session).source.type).toBe("ZONE_TOP_SELECTION");
      const restored = saveAndLoad(b.session);
      settle(restored);
      expect([resolved(restored, "action.riot"), life - restored.state.players[b.foeKey].life.length]).toEqual([[], 0]);
    });

    it("コストで捨てた分は、効果より先に誘発チェックがあるので誘発する：クローズで、相手の「内乱」を裏にする", () => {
      const b = board({ hand: ["HQ", "H8"] }, { trumps: ["C5"] });
      play(b.session, b.me, "action.close", ["HQ"], b.foe.trumps[0].unitId);
      passAll(b.session);
      expect([resolved(b.session, "action.riot").map((r) => r.controller), b.foe.trumps[0].face]).toEqual([[b.foeKey], "down"]);
    });
  });

  it("途中で保存して戻しても、続けられる", () => {
    const b = start();
    ask(b);
    const restored = saveAndLoad(b.session);
    choose(restored, "H3 H4");
    settle(restored);
    expect([codes(restored.state.players[b.myKey].trumps), codes(restored.state.players[b.foeKey].hand)]).toEqual([["S4"], ["H9"]]);
  });

  it("裏にした相手の切札が何かは、選択肢にも観測にも出ない。もとから裏の切札も出ない", () => {
    const b = start();
    const secret = [...b.foe.trumps[1].cards, ...b.foe.hand].map((c: any) => c.id);
    reset(b);
    expect(waiting(b.session).playerId).toBe(b.myKey);
    const text = JSON.stringify(waiting(b.session));
    for (const id of secret) expect(text).not.toContain(`"${id}"`);
  });
});

describe("エンドに割り込む", () => {
  it("エンドはキーカードがないので、カウンターの対象にできない", () => {
    const b = board({ trumps: ["C7"], hand: ["S5"] }, { hand: ["DK", "DQ", "H2"] });
    act(b.session, { action: "action.end" });
    pass(b.session);
    expect(waiting(b.session).playerId).toBe(b.foeKey);
    expect(findPattern(waiting(b.session), { action: "action.counter" })).toBe(-1);
  });
});
