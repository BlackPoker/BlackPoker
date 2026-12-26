/** ライフの減り、場を離れたユニット、兵士の札の名前が、記録と知らせで、起きたとおりか（#736） */
import { describe, expect, it } from "vitest";
import { act, Board, board, code, isActionRequest, passAll, putUnit, refresh, setHand, settle, Side, submit, takeCard, waiting } from "../rules-vnext/extraGame";
import { record } from "./gameLogSupport";

const start = (mine: Side, theirs: Side = {}, prepare: (b: Board) => void = () => {}) => {
  const b = board(mine, theirs);
  prepare(b);
  refresh(b.session);
  return { ...b, log: record(b.session), my: b.me.name as string, their: b.foe.name as string };
};
type Game = ReturnType<typeof start>;

/** 記録の、頭が starts の行。どの席で見ても同じ（残りライフは、持ち主にだけ正確に出るので省く） */
const lines = ({ log }: Game, ...starts: string[]) => {
  const [both, p1, p2] = [log.both, log.p1, log.p2].map((shown) =>
    shown.filter((l) => starts.some((s) => l.startsWith(`[${s}]`))).map((l) => l.replace(/ \(残りライフ: .*\)$/, "")));
  expect(p1).toEqual(both);
  expect(p2).toEqual(both);
  return both;
};
const flashes = ({ log }: Game) => log.flashes.map((f) => [f.detailBadge, f.mainText, f.subText].filter(Boolean).join(" / "));
const life = (g: Game) => lines(g, "COST", "DAMAGE", "DRAW", "LIFE");
const moved = (g: Game) => lines(g, "DAMAGE", "DRAW", "LIFE");
/** ライフの一番上から、この札が並ぶようにする */
const stackLife = (player: any, codes: string[]) => { player.life.unshift(...codes.map((c) => takeCard(player, c))); };
/** 効果の選択で、文に text が入っているもの。なければ、1つ目 */
const choose = (text: string) => (q: any) => Math.max(0, q.patterns.findIndex((p: any) => (q.catalog.effectSelections?.[p.effectSelectionRef]?.summary ?? "").includes(text)));

describe("ダメージでない減り方を、ダメージと書かない。減った枚数は書く", () => {
  /** コスト L は、公式では「1点ダメージを受ける」。払った行（COST）に1回だけ書き、ほかの行と知らせには書かない */
  const notDamage = (g: Game) => {
    expect(g.log.both.filter((l) => !l.startsWith("[COST]")).join("\n")).not.toContain("ダメージ");
    expect(flashes(g).join("\n")).not.toContain("ダメージ");
  };

  it("防壁設置（即時）のコスト L", () => {
    const g = start({ hand: ["H3"] });
    act(g.session, { action: "action.setBulwark" });
    settle(g.session);
    expect(life(g)).toEqual([`[COST] ${g.my} がコストを支払いました: 1点ダメージ`]);
    notDamage(g);
    expect(flashes(g)).toEqual([`RESOLVE / ${g.my}「防壁設置」 / 解決されました`]);
  });

  it("兵士召喚（ステージに積む）のコスト BL は、今までどおり1行だけ", () => {
    const g = start({ hand: ["H3"], field: ["-C6"] });
    act(g.session, { action: "action.summonSoldier" });
    expect(life(g)).toEqual([`[COST] ${g.my} がコストを支払いました: 防壁 1枚をdrive / 1点ダメージ`]);
    notDamage(g);
  });

  it.each([["1枚", 1], ["2枚", 2]] as const)("防壁補充：ライフから場へ %s", (_, count) => {
    const g = start({ hand: ["H3", "C4"] });
    act(g.session, { action: "action.addBulwark" });
    passAll(g.session, choose(`${count}枚`));
    expect(g.me.field).toHaveLength(count);
    expect(life(g)).toEqual([`[LIFE] 「防壁補充」で ${g.my} のライフから ${count}枚が場に出ました`]);
    expect(flashes(g)).toContain(`-${count} LIFE / ${g.my} のライフから ${count}枚が場に出ました / 残ライフ: 10枚以上`);
    notDamage(g);
  });

  it("世代交代：墓地へ行った枚数と、引いた枚数を、起きた順に書く", () => {
    const g = start({ hand: ["S3", "H2"] }, { field: ["CA"] }, ({ foe }) => stackLife(foe, ["H4", "C7", "HK"]));
    act(g.session, { action: "action.down", target: g.foe.field[0].unitId });
    passAll(g.session);
    expect(g.foe.hand.map(code)).toEqual(["HK"]);
    expect(moved(g)).toEqual([
      `[LIFE] 「世代交代」で ${g.their} のライフから 2枚が墓地へ送られました`,
      `[DRAW] ${g.their} がライフから 1枚 ドローしました`,
    ]);
    expect(flashes(g)).toContain(`-2 LIFE / ${g.their} のライフから 2枚が墓地へ送られました / 残ライフ: 10枚以上`);
    notDamage(g);
  });

  /** B・J で、めくった後の選択を順に選ぶ */
  const blackjack = (codes: string[], ...moves: string[]) => {
    const g = start({ hand: ["SA", "CJ"] }, {}, ({ me }) => stackLife(me, codes));
    const before = g.me.life.length;
    act(g.session, { action: "action.bj" });
    passAll(g.session, (q) => (q.catalog.effectSelections?.some((e: any) => /ヒット|スタンド/.test(e.summary)) ? choose(moves.shift()!)(q) : 0));
    return { g, before };
  };

  it("B・J のバースト：めくった札の全部が墓地へ。めくっている間は、公開の行だけ", () => {
    const { g, before } = blackjack(["HK", "DQ", "C5"], "ヒット", "ヒット");
    expect(g.me.life).toHaveLength(before - 3);
    expect(life(g)).toEqual([`[LIFE] 「B・J」で ${g.my} のライフから 3枚が墓地へ送られました`]);
    expect(g.log[g.myKey].find((l) => l.startsWith("[LIFE]"))).toContain(`(残りライフ: ${before - 3}枚)`);
    notDamage(g);
  });

  it("B・J のスタンド：めくった札の全部を手札へ", () => {
    const { g, before } = blackjack(["HK", "DQ"], "ヒット", "スタンド");
    expect(g.me.hand.map(code).sort()).toEqual(["DQ", "HK"]);
    expect(life(g)).toEqual([`[DRAW] ${g.my} がライフから 2枚 ドローしました`]);
    expect(g.log[g.myKey].find((l) => l.startsWith("[DRAW]"))).toContain(`(残りライフ: ${before - 2}枚)`);
    notDamage(g);
  });

  it("徴募：場に出た枚数だけを書く。ライフの下へ戻した札は数えない", () => {
    const g = start({ hand: ["D3", "D2"], field: ["-C6", "-C7"] }, {}, ({ me }) => stackLife(me, ["H4", "HK", "C3", "SQ"]));
    const before = g.me.life.length;
    act(g.session, { action: "action.recruit" });
    passAll(g.session);
    expect(g.me.life).toHaveLength(before - 2);
    expect(moved(g)).toEqual([`[LIFE] 「徴募」で ${g.my} のライフから 2枚 (一般兵 ♡4, 一般兵 ♣3) が場に出ました`]);
    notDamage(g);
  });

  it.each([["10枚より多い", 20, 0], ["9枚以下", 7, 0], ["戻す札が1枚", 7, 1]] as const)("徴募の残りライフ：下へ戻す札は、順を選んでいる間も数える（%s）", (_, total, extra) => {
    const g = start({ hand: ["D3", "D2"], field: ["-C6", "-C7"] }, {}, ({ me }) => {
      stackLife(me, ["H4", ...["C3", "S2"].slice(0, extra * 2), "HK", "SQ", "CJ"]);
      me.grave.push(...me.life.splice(total));
    });
    act(g.session, { action: "action.recruit" });
    passAll(g.session);
    const left = g.me.life.length, out = 1 + extra * 2;
    expect(g.me.field.filter((u: any) => u.face === "up")).toHaveLength(out);
    const remaining = (shown: string[]) => shown.filter((l) => l.startsWith("[LIFE]")).map((l) => /残りライフ: (.*?)\)/.exec(l)![1]);
    const seen = left >= 10 ? "10枚以上" : `${left}枚`;
    expect(remaining(g.log[g.myKey])).toEqual([`${left}枚`]);
    expect(remaining(g.log[g.foeKey])).toEqual([seen]);
    expect(remaining(g.log.both)).toEqual([seen]);
    expect(flashes(g).filter((f) => f.includes("LIFE"))).toEqual([expect.stringContaining(`残ライフ: ${seen}`)]);
  });

  it("切札のアクション（防壁追加、クイック防壁設置）も、同じ書き方", () => {
    const put = start({ trumps: ["DA"] });
    act(put.session, { action: "action.putBulwark" });
    expect(life(put)).toEqual([
      `[COST] ${put.my} がコストを支払いました: 1点ダメージ`,
      `[LIFE] 「防壁追加」で ${put.my} のライフから 1枚が場に出ました`,
    ]);
    notDamage(put);

    const quick = start({ trumps: ["DA"], hand: ["H3", "H4"] });
    act(quick.session, { action: "action.quickSetBulwark" });
    settle(quick.session);
    expect(quick.log.both.filter((l) => /^\[(COST|LIFE|DAMAGE)\]/.test(l))).toEqual([`[COST] ${quick.my} がコストを支払いました: 手札破棄: 1枚 → 墓地 / 1点ダメージ`]);
    notDamage(quick);
  });

  it("公式の文が「ダメージ」と書くものは、今までどおり「ダメージ」", () => {
    const g = start({ hand: ["S3", "C4"] });
    act(g.session, { action: "action.throwing" });
    passAll(g.session);
    expect(life(g)).toEqual([`[DAMAGE] ${g.their} に 3 ダメージ！`]);
    expect(flashes(g).join("\n")).toContain(`-3 LIFE / ${g.their} に 3 ダメージ！`);
  });
});

/** 2枚の兵士（装備兵）を場に置く */
const putArmed = (player: any, first: string, second: string) => {
  const unit = putUnit(player, first);
  unit.cards.push(takeCard(player, second));
  return Object.assign(unit, { componentId: "character.armedSoldier", kind: "装備兵" });
};

describe("場を離れたユニットは、その札の行き先で書く", () => {
  it("リバース：裏返って場に残っている装備兵を「墓地へ送られました」と書かない。同じときに墓地が増えても同じ", () => {
    const g = start({ hand: ["H3", "C3"] }, {}, ({ foe }) => putArmed(foe, "C6", "H4"));
    act(g.session, { action: "action.reverse", target: g.foe.field[0].unitId });
    passAll(g.session);
    expect(g.foe.field.flatMap((u: any) => u.cards.map(code)).sort()).toEqual(["C6", "H4"]);
    expect(g.foe.field.every((u: any) => u.face === "down")).toBe(true);
    expect(lines(g, "DEFEATED", "STATE")).toEqual([]);

    // 同じ遷移に、持ち主の墓地が増えることが重なったとき
    const own = start({ hand: ["H3", "C3"] }, {}, ({ me }) => putArmed(me, "C6", "H4"));
    act(own.session, { action: "action.reverse", target: own.me.field[0].unitId });
    passAll(own.session);
    expect(lines(own, "DEFEATED")).toEqual([]);
  });

  it("帰還：手札へ戻った兵士を書く。伏せた防壁は、番号だけ", () => {
    for (const [spec, name] of [["H6", "一般兵 ♡6"], ["-H6", "防壁②"]] as const) {
      const g = start({ hand: ["S3", "S4"], field: ["-C7", spec] });
      const [bulwark, target] = g.me.field;
      expect(bulwark.unitId).not.toBe(target.unitId);
      act(g.session, { action: "action.unsummons", target: target.unitId });
      passAll(g.session);
      if (g.me.hand.some((c: any) => code(c) === "H6")) {
        expect(lines(g, "STATE").filter((l) => l.includes("手札"))).toEqual([`[STATE] ${g.my} の ${name} が手札へ戻りました`]);
        expect(flashes(g).join("\n")).toContain(`手札へ / ${g.my} の ${name} が手札へ戻りました`);
      }
      expect(lines(g, "DEFEATED")).toEqual([]);
    }
  });
});

describe("表の兵士には、札を添える。伏せた防壁は番号だけで、中身を出さない", () => {
  it("墓地へ送られました・向きが変わった", () => {
    const g = start({ hand: ["S6", "H2", "D9", "D8"] }, { field: ["C5", "H9", "-C8"] });
    act(g.session, { action: "action.down", target: g.foe.field[0].unitId });
    passAll(g.session);
    expect(lines(g, "DEFEATED")).toEqual([`[DEFEATED] ${g.their} の 一般兵 ♣5 が墓地へ送られました`]);
    act(g.session, { action: "action.twist", target: g.foe.field[0].unitId });
    passAll(g.session, choose("ドライブ"));
    expect(lines(g, "STATE")).toEqual([`[STATE] ${g.their} の 一般兵 ♡9 が charge → drive に切り替わりました`]);
    expect(flashes(g).join("\n")).toContain("一般兵 ♣5 が墓地へ");
  });

  it("Joker と、2枚の兵士", () => {
    const g = start({ hand: ["D9", "D8"] }, {}, ({ foe }) => putArmed(foe, "C6", "JJoker"));
    act(g.session, { action: "action.twist", target: g.foe.field[0].unitId });
    passAll(g.session, choose("ドライブ"));
    expect(lines(g, "STATE")).toEqual([`[STATE] ${g.their} の 装備兵 ♣6+★Joker が charge → drive に切り替わりました`]);
  });

  /** レア召喚は、ライフが9枚以下のとき */
  const lowLife = ({ me }: Board) => void me.grave.push(...me.life.splice(8));

  it("コスト S（レア召喚）で墓地へ移したユニット", () => {
    for (const [spec, name] of [["H6", "一般兵 ♡6"], ["-H6", "防壁①"]] as const) {
      const g = start({ field: [spec] }, {}, lowLife);
      act(g.session, { action: "action.rareSummon" });
      expect(lines(g, "COST")).toEqual([`[COST] ${g.my} がコストを支払いました: ユニット 1体破壊 (${name})`]);
    }
  });

  it("コスト S で世代交代が先に起きて、ステージに積まれるのが後になっても、札の名前が出る", () => {
    const g = start({ field: ["HK"] }, {}, lowLife);
    act(g.session, { action: "action.rareSummon" });
    settle(g.session);
    expect(isActionRequest(g.session)).toBe(true);
    expect(lines(g, "COST")).toEqual([`[COST] ${g.my} がコストを支払いました: ユニット 1体破壊 (英雄 ♡K)`]);
    expect(waiting(g.session)).toBeDefined();
    submit(g.session, 0);
  });
});
