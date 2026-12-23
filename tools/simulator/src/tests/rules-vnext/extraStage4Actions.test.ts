/**
 * 兵士が能力を持つ切札 スラッシュ・誘惑・交渉・スイッチと、そのアクション（#739）。
 *
 * 公式の文は tools/actionlist/original/act-frame.yaml の slash・allure・negotiate・switch・quickSoldierSummonS/H/D/C と、
 * 切札♠2・♡3・♢3・♣4。キーユニットとコスト C は source/common/common-action.rst、ラベルは source/common/common-component.rst。
 */
import { describe, expect, it } from "vitest";
import { GameSession } from "../../engine/session/GameSession";
import { UnitView } from "../../domain/decision/PlayerObservation";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { act, Board, board, canPlay, code, extraRules, pass, passAll, play, putTrump, refresh, resolved, saveAndLoad, settle, setHand, Side, submit, takeCard, waiting } from "./extraGame";

/** 切札（兵士が持つラベル）、アクション、切札の札、スート、クイック兵士召喚 */
const KINDS = [
  ["スラッシュ", "action.slash", "S2", "S", "action.quickSoldierSummonS"],
  ["誘惑", "action.allure", "H3", "H", "action.quickSoldierSummonH"],
  ["交渉", "action.negotiate", "D3", "D", "action.quickSoldierSummonD"],
  ["スイッチ", "action.switch", "C4", "C", "action.quickSoldierSummonC"],
] as const;
const nextSuit = (suit: string) => ({ S: "H", H: "D", D: "C", C: "S" })[suit]!;

const codes = (entries: any[]): string[] => entries.flatMap((e) => e.cards ?? [e]).map(code);
const name = (unit: any) => codes([unit]).join("+");
const fieldOf = (player: any): string[] => player.field.map(name);
const unitOf = (player: any, card: string): any => player.field.find((u: any) => codes([u]).includes(card));
/** 装備兵にする */
const arm = (player: any, card: string, more: string) => {
  const unit = unitOf(player, card);
  unit.cards.push(takeCard(player, more));
  Object.assign(unit, { componentId: "character.armedSoldier", kind: "装備兵" });
  return unit;
};
const fog = (owner: any, target: any, amount: number, card: string) =>
  owner.fog.push({ id: `fog-${card}`, componentId: amount > 0 ? "fog.up" : "fog.down", card: takeCard(owner, card), bindings: { target: target.unitId, amount } });

const seenUnits = (session: GameSession, owner: "p1" | "p2", viewer = owner): readonly UnitView[] =>
  ObservationFactory.createObservation(session.state, viewer, { components: extraRules.components }).players.find((p) => p.playerId === owner)!.field;
/** 与えられたラベル（盤面の兵士の順） */
const labelsOf = (session: GameSession, owner: "p1" | "p2", viewer = owner) => seenUnits(session, owner, viewer).map((u) => (u.grantedLabels ?? []).join("+"));

/** 今の依頼で、このアクションに選べるもの（キーユニット・対象）の、重ならない一覧 */
const picks = (session: GameSession, action: string, of: "unit" | "target"): string[] => {
  const { catalog, patterns } = waiting(session);
  const ids = patterns
    .filter((p) => p.kind === "ACTION" && catalog.actions[p.actionSelectionRef!].actionId === action)
    .map((p) => (of === "unit" ? catalog.unitSelections[p.keyUnitSelectionRef!].unitIds.join("+") : catalog.targetSelections[p.targetSelectionRef!].targetUnitId!));
  return [...new Set(ids)];
};
const keyUnits = (session: GameSession, player: any, action: string) => picks(session, action, "unit").map((id) => name(player.field.find((u: any) => u.unitId === id)));

/** キーユニットと対象を札の名前で選んで、リクエストする */
const use = (session: GameSession, action: string, me: any, unit: string, target?: any) =>
  act(session, { action, unit: unitOf(me, unit).unitId, target: target?.unitId });
/** 途中の選択に並んでいる札 */
const choices = (session: GameSession, player: any): string[] => {
  const { source, catalog, patterns } = waiting(session);
  expect(source.type).toBe("EFFECT_RESOLUTION");
  return patterns.map((p) => codes(player.hand.filter((c: any) => catalog.effectSelections[p.effectSelectionRef!].selectedValues!.includes(c.id))).join("+"));
};
const choose = (session: GameSession, player: any, card: string) => submit(session, choices(session, player).indexOf(card));
/** 相手の番の、相手が何もしていないところまで進める */
const toFoesTurn = ({ session, foeKey }: Board) => {
  act(session, { action: "action.end" });
  passAll(session);
  expect(session.state.turnPlayer).toBe(foeKey);
};
/** アタックとブロックを、選べるいちばん多い数で行い、両者の兵士が戦う所まで進める */
const fight = (session: GameSession, isDone: () => boolean) => {
  act(session, { action: "action.attack" });
  while (!isDone()) {
    const { source, catalog, patterns } = waiting(session);
    if (source.type === "ACTION_REQUEST") { pass(session); continue; }
    const sizes = patterns.map((p) => { const e = catalog.effectSelections[p.effectSelectionRef!]; return e.assignments?.flatMap((a) => a.selectedUnitIds).length ?? e.selectedValues!.length; });
    submit(session, sizes.indexOf(Math.max(...sizes)));
  }
};

/** 両者がその切札を表にして、me の attacker を foe の blocker がブロックした所。先に me がリクエストできる */
const clash = (trump: string, attacker: string, blocker: string): Board => {
  const b = board({ trumps: [trump], field: [attacker] }, { trumps: [trump], field: [blocker, "-D8"], hand: ["H7"] });
  fight(b.session, () => Boolean(b.foe.field[0].battle));
  expect(waiting(b.session).playerId).toBe(b.myKey);
  return b;
};

describe.each(KINDS)("切札 %s の能力：自分の場にいる、このスートの兵士は、ラベルを持つ", (label, action, trump, suit) => {
  const other = nextSuit(suit);
  const start = (mine: string[], theirs: string[] = []) => {
    const b = board({ trumps: mine, field: [`${suit}5`, `${suit}K`, `${suit}A`, `${suit}7`, "JJoker", `-${suit}9`, `${other}6`] }, { trumps: theirs, field: [`${suit}5`] });
    arm(b.me, `${suit}7`, `${suit}8`);
    refresh(b.session);
    return b;
  };
  const HAVE = [label, label, label, label, "", "", ""];

  it("一般兵・英雄・エース・装備兵が持つ。魔術士（Joker）・防壁・ほかのスートと、相手の兵士は持たない", () => {
    const { session, me, myKey, foeKey } = start([trump]);
    expect(me.field.map((u: any) => u.kind)).toEqual(["一般兵", "英雄", "エース", "装備兵", "魔術士", "防壁", "一般兵"]);
    expect(labelsOf(session, myKey)).toEqual(HAVE);
    expect(labelsOf(session, foeKey)).toEqual([""]);
    expect(keyUnits(session, me, action)).toEqual([`${suit}5`, `${suit}K`, `${suit}A`, `${suit}7+${suit}8`]);
  });

  it("裏切札と、相手の表切札からは、もらえない", () => {
    const { session, myKey, foeKey } = start([`-${trump}`], [trump]);
    expect(labelsOf(session, myKey).join("")).toBe("");
    expect(labelsOf(session, foeKey)).toEqual([label]);
    expect(canPlay(session, action)).toBe(false);
  });

  it("切札が裏になったときに消え、表になったときにまた持つ。墓地へ移ったときも消える", () => {
    const { session, me, myKey } = start([trump]);
    setHand(me, ["DQ", "D4", "D2"]);
    me.field.push(...["C2", "C3"].map((c) => ({ unitId: `wall-${c}`, componentId: "character.bulwark", kind: "防壁", face: "down", state: "charge", cards: [takeCard(me, c)], labels: ["防御"] })));
    refresh(session);
    const labels = () => labelsOf(session, myKey).slice(0, 7);
    play(session, me, "action.close", ["DQ"], me.trumps[0].unitId);
    passAll(session);
    expect(labels().join("")).toBe("");
    me.fog = []; // クローズのフォグが付いている間は、表にできない
    refresh(session);
    act(session, { action: "action.open" });
    passAll(session);
    expect(labels()).toEqual(HAVE);
    me.grave.push(...me.trumps.pop().cards);
    refresh(session);
    expect(labels().join("")).toBe("");
    expect(canPlay(session, action)).toBe(false);
  });

  it("対戦相手から見ても、だれがラベルを持つか分かる（表切札も兵士も、見えている札）", () => {
    const { session, myKey, foeKey } = start([trump]);
    expect(labelsOf(session, myKey, foeKey)).toEqual(HAVE);
  });

  it("起動条件：自分の表切札に、その切札があるときだけ、リクエストできる", () => {
    const can = (mine: string[], theirs: string[] = []) => canPlay(start(mine, theirs).session, action);
    expect([can([trump]), can([`-${trump}`]), can(["S4"], [trump])]).toEqual([true, false, false]);
    // 切札が裏のときは、ラベルも一緒に消える。起動条件が書いてあることは、動きからは分からないので、定義を見る
    const { type, activationCondition } = extraRules.actions.find((a: any) => a.id === action) as any;
    expect([type, activationCondition]).toEqual(["soldierOrigin", { activeComponent: { relation: "self", component: `trump.${trump.toLowerCase()}` } }]);
  });
});

describe.each(KINDS)("%s：兵士起因・直接・即時・クイック、コスト C", (_, action, trump, suit) => {
  const start = (mine: Side = {}, theirs: Side = {}) =>
    board({ trumps: [trump], field: [`${suit}5`, `${suit}6`], hand: ["H9", "C9"], ...mine }, { field: ["C8", "-D8"], hand: ["C3", "H7"], ...theirs });

  it("C：指定したキーユニットだけがドライブする。キーユニットはキーカードではないので、墓地に移らない", () => {
    const { session, me, foe } = start();
    const [five, six] = me.field;
    const grave = me.grave.length;
    use(session, action, me, `${suit}5`, action === "action.switch" ? undefined : foe.field[0]);
    expect([five.state, six.state]).toEqual(["drive", "charge"]);
    expect(five.unitId === me.field[0].unitId && me.grave.length === grave).toBe(true);
  });

  it("ドライブ状態の兵士は、キーユニットにできない。みんなドライブ状態なら、リクエストできない", () => {
    const { session, me } = start();
    me.field[0].state = "drive";
    refresh(session);
    expect(keyUnits(session, me, action)).toEqual([`${suit}6`]);
    me.field[1].state = "drive";
    refresh(session);
    expect(canPlay(session, action)).toBe(false);
  });

  it("このターンに場に出た兵士でも、C を払える（場に出たターンに選べないのは、アタッカーだけ）", () => {
    const { session, me } = start({ field: ["-H2"], hand: [`${suit}7`, "H9"] });
    play(session, me, "action.summonSoldier", [`${suit}7`]);
    passAll(session);
    expect(keyUnits(session, me, action)).toEqual([`${suit}7`]);
  });

  it("即時：ステージに積まれず、相手は割り込めない。続けて自分がリクエストできる", () => {
    const { session, me, myKey } = start();
    use(session, action, me, `${suit}5`);
    settle(session);
    expect(resolved(session, action)).toHaveLength(1);
    expect(session.state.stage.requests).toHaveLength(0);
    expect(waiting(session).playerId).toBe(myKey);
    expect(keyUnits(session, me, action)).toEqual([`${suit}6`]);
  });

  it("クイック：相手のターンにも、相手のリクエストに重ねても使える。1ターンに何回でも", () => {
    const b = start({}, { field: ["C8", "-D8"], hand: ["H9", "H7"] });
    toFoesTurn(b);
    const { session, me, foe } = b;
    play(session, foe, "action.up", ["H9"], me.field[0].unitId);
    pass(session);
    for (const card of ["5", "6"]) {
      use(session, action, me, `${suit}${card}`);
      settle(session);
    }
    expect(resolved(session, action)).toHaveLength(2);
    expect(session.state.stage.requests).toHaveLength(1);
  });

  it("魔術士がいても、クイック兵士召喚のコスト D はなくならない（減るのは魔法のクイックだけ）", () => {
    const { session, me } = start({ field: ["JJoker"], hand: [`${suit}8`] });
    expect(me.field[0].kind).toBe("魔術士");
    expect(canPlay(session, `action.quickSoldierSummon${suit}`)).toBe(false);
  });

  it("アタッカーはドライブ状態なので、キーユニットにできない。ブロッカーはできる", () => {
    const { session, me, foe } = clash(trump, `${suit}5`, `${suit}K`);
    expect(canPlay(session, action)).toBe(false);
    pass(session);
    expect(keyUnits(session, foe, action)).toEqual([`${suit}K`]);
    expect([me.field[0].battle.role, foe.field[0].battle.role]).toEqual(["attacker", "blocker"]);
  });
});

describe("スラッシュ：対象の兵士のサイズが X 以下なら、その兵士を墓地に移す。X はキーユニットのサイズに等しい", () => {
  const start = (mine: string[], theirs: string[]) => board({ trumps: ["S2"], field: mine }, { field: theirs });

  it.each([["C4", true], ["C5", true], ["C6", false]])("キーユニットが5のとき、%s は墓地へ移る：%s", (target, moved) => {
    const { session, me, foe } = start(["S5"], [target]);
    use(session, "action.slash", me, "S5", foe.field[0]);
    expect(fieldOf(foe)).toEqual(moved ? [] : [target]);
    expect(codes(foe.grave).includes(target)).toBe(moved);
    expect(me.field[0].state).toBe("drive");
  });

  it("どちらも、アップ・ダウンを足し引きした、解決するときのサイズで比べる", () => {
    const { session, me, foe } = start(["S5", "S6"], ["C8", "C7"]);
    fog(me, me.field[0], 3, "HA"); // 5 → 8
    fog(foe, me.field[1], -1, "SA"); // 6 → 5
    fog(me, foe.field[1], -1, "H2"); // 7 → 6
    refresh(session);
    use(session, "action.slash", me, "S6", foe.field[1]);
    expect(fieldOf(foe)).toEqual(["C8", "C7"]);
    use(session, "action.slash", me, "S5", foe.field[0]);
    expect(fieldOf(foe)).toEqual(["C7"]);
  });

  it("装備兵は、キーユニットでも対象でも、札の合計で比べる。墓地へは全部の札が移る", () => {
    const { session, me, foe } = start(["S5", "S8"], ["C4", "C9"]);
    arm(me, "S5", "S6"); // 11
    arm(foe, "C4", "C7"); // 11
    arm(foe, "C9", "C3"); // 12
    refresh(session);
    use(session, "action.slash", me, "S8", foe.field[0]);
    expect(fieldOf(foe)).toEqual(["C4+C7", "C9+C3"]);
    use(session, "action.slash", me, "S5", foe.field[0]);
    settle(session);
    expect(fieldOf(foe)).toEqual(["C9+C3"]);
    expect(codes(foe.grave)).toEqual(expect.arrayContaining(["C4", "C7"]));
  });

  it("対象は、両方の場の兵士。自分の兵士も、キーユニット自身も選べる。防壁は選べない", () => {
    const { session, me, foe } = start(["S5", "H4", "-H2"], ["C4", "-C8", "JJoker"]);
    expect(picks(session, "action.slash", "target").sort()).toEqual([me.field[0], me.field[1], foe.field[0], foe.field[2]].map((u) => u.unitId).sort());
    use(session, "action.slash", me, "S5", me.field[0]);
    expect(fieldOf(me)).toEqual(["H4", "H2"]);
  });

  it("ダメージではないので、相手の要塞は止めない。革命でも、比べ方は変わらない", () => {
    const { session, me, foe } = board({ trumps: ["S2", "SA"], field: ["S5"] }, { trumps: ["C9"], field: ["C4"] });
    use(session, "action.slash", me, "S5", foe.field[0]);
    expect(fieldOf(foe)).toEqual([]);
  });

  it("ブロッカーがアタッカーを墓地へ移すと、キーユニットは残り、ダメージもない", () => {
    const { session, me, foe } = clash("S2", "S5", "S6");
    const life = foe.life.length;
    pass(session);
    use(session, "action.slash", foe, "S6", me.field[0]);
    passAll(session);
    expect([fieldOf(me), fieldOf(foe), foe.life.length]).toEqual([[], ["S6", "D8"], life]);
  });

  it("英雄を墓地へ移すと、持ち主の世代交代が誘発する", () => {
    const { session, me, foe, foeKey } = start(["SK"], ["CJ"]);
    use(session, "action.slash", me, "SK", foe.field[0]);
    passAll(session);
    expect(resolved(session, "action.nextGeneration").map((r) => r.controller)).toEqual([foeKey]);
  });
});

describe("誘惑：対象の兵士をオーナーの手札に戻す", () => {
  const start = (theirs: string[], mine: string[] = ["H5"]) => board({ trumps: ["H3"], field: mine }, { field: theirs, hand: ["D7"] });

  it.each([["C6", "一般兵"], ["CK", "英雄"], ["CA", "エース"], ["JJoker", "魔術士"]])("%s（%s）は、対戦相手の手札に戻る。サイズは問わない", (card, kind) => {
    const { session, me, foe } = start([card]);
    expect(foe.field[0].kind).toBe(kind);
    use(session, "action.allure", me, "H5", foe.field[0]);
    expect([foe.field, codes(foe.hand), me.hand]).toEqual([[], ["D7", card], []]);
    expect(resolved(session, "action.nextGeneration")).toEqual([]);
  });

  it("装備兵は、全部の札が手札に戻る", () => {
    const { session, me, foe } = start(["C6"]);
    arm(foe, "C6", "C9");
    refresh(session);
    use(session, "action.allure", me, "H5", foe.field[0]);
    expect([foe.field, codes(foe.hand)]).toEqual([[], ["D7", "C6", "C9"]]);
  });

  it("対象は、両方の場の兵士だけ。キーユニット自身も選べて、自分の手札に戻る", () => {
    const { session, me, foe } = start(["C6", "-C8"], ["H5", "S4", "-H2"]);
    expect(picks(session, "action.allure", "target").sort()).toEqual([me.field[0], me.field[1], foe.field[0]].map((u) => u.unitId).sort());
    use(session, "action.allure", me, "H5", me.field[0]);
    expect([fieldOf(me), codes(me.hand)]).toEqual([["S4", "H2"], ["H5"]]);
  });

  it("アタッカーを手札に戻すと、そのアタックのダメージはない", () => {
    const { session, me, foe, foeKey } = board({ field: ["S9"] }, { trumps: ["H3"], field: ["H5"] });
    foe.field[0].state = "drive";
    fight(session, () => me.field[0].battle?.role === "attacker");
    foe.field[0].state = "charge";
    const life = foe.life.length;
    refresh(session);
    while (waiting(session).playerId !== foeKey) pass(session);
    use(session, "action.allure", foe, "H5", me.field[0]);
    passAll(session);
    expect([fieldOf(me), codes(me.hand), foe.life.length]).toEqual([[], ["S9"], life]);
  });

  it("戻った兵士に付いていたアップは、出し直しても付かない", () => {
    const { session, me, myKey } = start([], ["H5", "C6", "-H2"]);
    const size = () => seenUnits(session, myKey).find((u) => u.unitId === unitOf(me, "C6").unitId)!.currentSize;
    fog(me, me.field[1], 3, "HA");
    refresh(session);
    expect(size()).toBe(9);
    use(session, "action.allure", me, "H5", me.field[1]);
    play(session, me, "action.summonSoldier", ["C6"]);
    passAll(session);
    expect(size()).toBe(6);
  });
});

describe("交渉：対象のキャラクターをドライブする", () => {
  const start = () => board({ trumps: ["D3"], field: ["D5", "D6", "H4", "-H2"] }, { field: ["C6", "-C8", "CK"], hand: ["H7"] });

  it("対象は、両方の場のキャラクター（兵士と防壁）", () => {
    const { session, me, foe, foeKey } = start();
    const wall = `hidden-${foeKey}-field-1`;
    const expected = [...me.field, foe.field[0], foe.field[2]].map((u) => u.unitId);
    expect(picks(session, "action.negotiate", "target").sort()).toEqual([...expected, wall].sort());
  });

  it("兵士も防壁も、ドライブ状態になる。伏せた防壁は、伏せたまま", () => {
    const { session, me, foe, foeKey } = start();
    use(session, "action.negotiate", me, "D5", foe.field[0]);
    act(session, { action: "action.negotiate", target: `hidden-${foeKey}-field-1` });
    expect(foe.field.map((u: any) => u.state)).toEqual(["drive", "drive", "charge"]);
    expect(foe.field[1].face).toBe("down");
    expect(me.field.map((u: any) => u.state)).toEqual(["drive", "drive", "charge", "charge"]);
  });

  it("ブロッカーがドライブ状態になっても、ブロッカーのまま", () => {
    const { session, me, foe } = clash("D3", "D5", "DK");
    pass(session);
    use(session, "action.negotiate", foe, "DK", foe.field[1]);
    expect([foe.field[0].state, foe.field[0].battle.role]).toEqual(["drive", "blocker"]);
    passAll(session);
    expect([fieldOf(me), fieldOf(foe)]).toEqual([[], ["DK", "D8"]]);
  });

  it("もうドライブ状態のキャラクターも選べる。何も変わらない", () => {
    const { session, me, foe } = start();
    foe.field[0].state = "drive";
    refresh(session);
    use(session, "action.negotiate", me, "D5", foe.field[0]);
    expect(foe.field[0].state).toBe("drive");
    use(session, "action.negotiate", me, "D6", me.field[1]);
    expect(me.field[1].state).toBe("drive");
    expect(resolved(session, "action.negotiate")).toHaveLength(2);
  });
});

describe("スイッチ：1. 手札からカードを1枚選び、兵士としてチャージ状態で場に出す。2. キーユニットを手札に戻す。", () => {
  const start = (hand: string[], field: string[] = ["C5"]) => board({ trumps: ["C4"], field, hand }, { field: ["C8"], hand: ["H7"] });
  /** この兵士は、今アタッカーに選べるか */
  const canAttack = (session: GameSession, unit: any): boolean => {
    if (!canPlay(session, "action.attack")) return false;
    act(session, { action: "action.attack" });
    while (waiting(session).source.type === "ACTION_REQUEST" && session.state.stage.requests.length > 0) pass(session);
    if (waiting(session).source.type === "ACTION_REQUEST") return false; // アタッカーを選ぶ所がない
    const { catalog, patterns } = waiting(session);
    return patterns.some((p) => catalog.effectSelections[p.effectSelectionRef!].selectedValues?.includes(unit.unitId));
  };

  it.each([["H9", "一般兵", false], ["SJ", "英雄", false], ["DQ", "英雄", false], ["HK", "英雄", false], ["SA", "エース", true], ["JJoker", "魔術士", true]])(
    "%s を選ぶと %s として、表向きのチャージ状態で場に出る。このターンにアタックできるか：%s",
    (card, kind, attack) => {
      const { session, me } = start([card, "D7"]);
      use(session, "action.switch", me, "C5");
      choose(session, me, card);
      const [unit] = me.field;
      expect([fieldOf(me), unit.kind, unit.face, unit.state]).toEqual([[card], kind, "up", "charge"]);
      expect(codes(me.hand)).toEqual(["D7", "C5"]);
      expect(canAttack(session, unit)).toBe(attack);
    }
  );

  it("選べるのは、場に出す前の手札。戻るキーユニットの札は、選べない", () => {
    const { session, me, myKey } = start(["H9", "D7"]);
    use(session, "action.switch", me, "C5");
    expect(waiting(session).playerId).toBe(myKey);
    expect(choices(session, me)).toEqual(["H9", "D7"]);
    expect([fieldOf(me), me.field[0].state]).toEqual([["C5"], "drive"]);
  });

  it("手札が0枚でも使える。できるのは2だけなので、キーユニットだけが手札に戻る", () => {
    const { session, me } = start([]);
    use(session, "action.switch", me, "C5");
    settle(session);
    expect([me.field, codes(me.hand)]).toEqual([[], ["C5"]]);
    expect(resolved(session, "action.switch")).toHaveLength(1);
  });

  it("装備兵がキーユニットなら、全部の札が手札に戻る", () => {
    const { session, me } = start(["H9"]);
    arm(me, "C5", "C7");
    refresh(session);
    use(session, "action.switch", me, "C5");
    choose(session, me, "H9");
    expect([fieldOf(me), codes(me.hand)]).toEqual([["H9"], ["C5", "C7"]]);
  });

  it("♣の札を出すと、出た兵士も <スイッチ> を持つので、続けて使える", () => {
    const { session, me } = start(["C9"]);
    use(session, "action.switch", me, "C5");
    choose(session, me, "C9");
    expect(keyUnits(session, me, "action.switch")).toEqual(["C9"]);
    use(session, "action.switch", me, "C9");
    choose(session, me, "C5");
    expect([fieldOf(me), codes(me.hand)]).toEqual([["C5"], ["C9"]]);
  });

  it("選んでいる途中で保存して戻しても、続けられる", () => {
    const { session, me, myKey } = start(["H9", "D7"], ["C5", "C6"]);
    use(session, "action.switch", me, "C6");
    const restored = saveAndLoad(session);
    const player = restored.state.players[myKey];
    choose(restored, player, "D7");
    expect([fieldOf(player), codes(player.hand)]).toEqual([["C5", "D7"], ["H9", "C6"]]);
  });
});

describe.each(KINDS)("切札 %s のクイック兵士召喚：キーカードを一般兵として表向きかつチャージ状態で場に出す", (_, __, trump, suit, summon) => {
  const low = trump === `${suit}2` ? `${suit}3` : `${suit}2`;
  const keys = (session: GameSession, player: any) => {
    const { catalog, patterns } = waiting(session);
    const ids = patterns.filter((p) => p.kind === "ACTION" && catalog.actions[p.actionSelectionRef!].actionId === summon).map((p) => catalog.cardSelections[p.keyCardSelectionRef!].cardIds[0]);
    return codes([...new Set(ids)].map((id) => player.hand.find((c: any) => c.id === id)));
  };

  it("キーカードは、このスートの2〜10の1枚。コスト D", () => {
    const { session, me } = board({ trumps: [trump], hand: [`${suit}A`, low, `${suit}10`, `${suit}J`, `${suit}K`, `${nextSuit(suit)}5`, "JJoker"] });
    expect(keys(session, me)).toEqual([low, `${suit}10`]);
    play(session, me, summon, [low]);
    expect([me.hand.length, me.grave.filter((c: any) => c.cards ?? c).length > 0]).toEqual([5, true]);
    passAll(session);
    const [unit] = me.field;
    expect([fieldOf(me), unit.kind, unit.face, unit.state]).toEqual([[low], "一般兵", "up", "charge"]);
  });

  it("手札がキーカード1枚だけなら、コスト D を払えない", () => {
    const { session } = board({ trumps: [trump], hand: [low] });
    expect(canPlay(session, summon)).toBe(false);
  });

  it("起動条件：自分の表切札に、その切札があるときだけ、リクエストできる", () => {
    const can = (mine: string[], theirs: string[] = []) => canPlay(board({ trumps: mine, hand: [`${suit}8`, `${suit}9`] }, { trumps: theirs }).session, summon);
    expect([can([trump]), can([`-${trump}`]), can(["S4"], [trump])]).toEqual([true, false, false]);
  });

  it("リクエストした後に切札が裏になっても、解決する（起動条件は、リクエストするときの条件）", () => {
    const { session, me } = board({ trumps: [trump], hand: [low, "H9"] });
    play(session, me, summon, [low]);
    me.trumps[0].face = "down";
    refresh(session);
    passAll(session);
    expect(fieldOf(me)).toEqual([low]);
  });

  it("通常・クイック：相手のターンにも使え、ステージに積まれて、相手がカウンターできる", () => {
    const b = board({ trumps: [trump], hand: [`${suit}8`, `${suit}9`, "H7"] }, { field: ["C8"], hand: ["H9", "D7", "H5", "C9"] });
    toFoesTurn(b);
    const { session, me, foe } = b;
    play(session, foe, "action.up", ["H9"], foe.field[0].unitId);
    pass(session);
    play(session, me, summon, [`${suit}8`]);
    expect([session.state.stage.requests.length, me.field.length]).toEqual([2, 0]);
    pass(session);
    const { catalog, patterns } = waiting(session);
    const target = session.state.stage.requests.find((r: any) => r.actionId === summon).id;
    submit(session, patterns.findIndex((p) => catalog.actions[p.actionSelectionRef!]?.actionId === "action.counter" && catalog.targetSelections[p.targetSelectionRef!]?.targetRequestId === target));
    passAll(session);
    expect(me.field).toEqual([]);
    expect(codes(me.grave)).toContain(`${suit}8`);
  });
});

describe("8つのアクションは、伏せたものの中身を出さない", () => {
  it.each(KINDS)("%s の選択肢・観測に、相手の手札・伏せた防壁・裏切札の札の ID が出ない", (_, action, trump, suit) => {
    const b = board({ trumps: [trump], field: [`${suit}5`], hand: [`${suit}8`, "H9"] }, { trumps: ["-S7"], field: ["C8", "-C6"], hand: ["HQ"] });
    const secret = [...b.foe.hand, ...b.foe.field[1].cards, ...b.foe.trumps[0].cards].map((c: any) => c.id);
    const check = () => { const text = JSON.stringify(waiting(b.session)); for (const id of [...secret, b.foe.field.find((u: any) => u.face === "down").unitId]) expect(text).not.toContain(`"${id}"`); };
    check();
    use(b.session, action, b.me, `${suit}5`);
    check();
  });

  it("裏切札が、兵士にラベルを与える切札でも、兵士のラベルからは分からない", () => {
    const b = board({ field: ["H5"] }, { trumps: ["-S2"], field: ["S5"] });
    putTrump(b.foe, "-H3");
    expect(labelsOf(b.session, b.foeKey, b.myKey)).toEqual([""]);
    expect(labelsOf(b.session, b.foeKey, b.foeKey)).toEqual([""]);
  });
});
