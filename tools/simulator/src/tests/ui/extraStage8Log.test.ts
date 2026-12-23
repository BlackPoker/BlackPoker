/** 魔王召喚・魔王の囁き・巨人召喚（#748）の記録が、本当に起きたことと合うか */
import { describe, expect, it } from "vitest";
import { act, Board, codes, passAll, refresh, Side, submit, takeCard, waiting } from "../rules-vnext/extraGame";
import { choices, choose, pairBoard, passToChoice } from "../rules-vnext/extraPairs";
import { record } from "./gameLogSupport";

const start = (mine: Side, theirs: Side = {}, prepare: (b: Board) => void = () => {}) => {
  const b = pairBoard(mine, theirs);
  prepare(b);
  refresh(b.session);
  return { ...b, log: record(b.session), names: { me: b.me.name, foe: b.foe.name } };
};
const lines = (messages: readonly string[], ...starts: string[]) => messages.filter((m) => starts.some((s) => m.startsWith(`[${s}]`)) && !m.includes("drive"));
/** 召喚をリクエストし、墓地の一番上は先頭で決めながら、探す所まで進める */
const summon = ({ session }: Board, action: string) => {
  act(session, { action });
  const skipTops = () => { while (waiting(session).source.type === "ZONE_TOP_SELECTION") submit(session, 0); };
  skipTops();
  passToChoice(session);
  skipTops();
};

describe("魔王召喚・巨人召喚", () => {
  it("墓地へ移った両者の兵士、見た領域と結果、シャッフル、場に出た魔王を、起きた順に書く。だれの記録でも同じ", () => {
    const b = start({ trumps: ["SK"], field: ["C2", "C3", "S4"], hand: ["S9"] }, { field: ["C6"] }, ({ me }) => me.grave.push(takeCard(me, "CK")));
    summon(b, "action.summonDarkLord");
    for (const zone of ["life", "pack"]) choose(b.session, zone);
    passAll(b.session);
    const { me, foe } = b.names;
    for (const l of [b.log.both, b.log.p1, b.log.p2]) {
      const from = l.findIndex((m) => m.includes("一般兵 ♠4 が墓地へ"));
      expect(lines(l.slice(from), "DEFEATED", "STATE", "シャッフル", "RESOLVE").map((m) => m.replace(/\([^()]*枚[^()]*\) /, ""))).toEqual([
        `[DEFEATED] ${me} の 一般兵 ♠4 が墓地へ送られました`,
        `[DEFEATED] ${foe} の 一般兵 ♣6 が墓地へ送られました`,
        `[STATE] ${me} がライフを見ましたが、♣K はありませんでした`,
        `[シャッフル] ${me} がライフ をシャッフルしました`,
        `[STATE] ${me} がパックを見ましたが、♣K はありませんでした`,
        `[シャッフル] ${me} がパック をシャッフルしました`,
        `[STATE] ${me} が墓地から ♣K を見つけました`,
        `[STATE] ${me} の 魔王 ♠K+♣K が、切札と墓地を合わせて場に出ました`,
        `[RESOLVE] 「魔王召喚」が解決されました (発動者: ${me})`,
      ]);
    }
  });

  it.each([
    ["魔王召喚", "action.summonDarkLord", "SK", "CK", "魔王 ♠K+♣K", "♣K"],
    ["巨人召喚", "action.summonGiant", "HK", "DK", "巨人 ♡K+♢K", "♢K"],
  ])("%s：ライフかパックで見つけても、場に出たことを書くのは1行と、知らせ1つだけ。ライフの行には、ライフから減った1枚だけを書く", (title, action, trump, partner, unit, card) => {
    for (const [zone, label] of [["life", "ライフ"], ["pack", "パック"]]) {
      const b = start({ trumps: [trump], field: ["C2", "C3"] }, {}, ({ me }) => {
        const taken = takeCard(me, partner);
        if (zone === "life") me.life.push(taken);
        else { me.pack.cards.push(taken); me.pack.count = me.pack.cards.length; }
      });
      const life = b.me.life.length;
      summon(b, action);
      choose(b.session, zone);
      passAll(b.session);
      expect([b.me.field.length, codes(b.me.field)]).toEqual([1, [trump, partner]]);
      const { me } = b.names;
      for (const l of [b.log.both, b.log.p1, b.log.p2]) {
        expect(l.filter((m) => m.includes("場に出ました"))).toEqual([`[STATE] ${me} の ${unit} が、切札と${label}を合わせて場に出ました`]);
        const left = l === b.log[b.foeKey as "p1" | "p2"] || l === b.log.both ? "10枚以上" : `${life - 1}枚`;
        expect(lines(l, "LIFE")).toEqual(zone === "life" ? [`[LIFE] 「${title}」で ${me} のライフから 1枚 (${card}) を使いました (残りライフ: ${left})`] : []);
      }
      expect(b.log.flashes.filter((f) => /場に出|使いました/.test(`${f.mainText}${f.subText}`)).map((f) => [f.mainText, f.subText, f.detailBadge])).toEqual([
        [`${me}「${title}」`, `→ ${me} の ${unit} が、切札と${label}を合わせて場に出ました`, "場へ"],
      ]);
    }
  });

  it("見た領域の、ほかの札の名前は、だれの記録にも出ない", () => {
    const b = start({ trumps: ["SK"], field: ["C2", "C3"], hand: ["CK"] });
    const secret = codes(b.me.pack.cards);
    summon(b, "action.summonDarkLord");
    const before = [b.log.both.length, b.log.p1.length, b.log.p2.length];
    choose(b.session, "pack");
    const added = [b.log.both, b.log.p1, b.log.p2].flatMap((l, i) => l.slice(before[i])).join("\n");
    expect(added).toContain("パックを見ましたが");
    for (const code of secret) expect(added).not.toContain(`${{ S: "♠", H: "♡", D: "♢", C: "♣", J: "★" }[code[0]]}${code.slice(1)}`);
  });

  it("解決する前に切札が裏になったら、条件に合わず、と書く。何も見たとは書かない", () => {
    const b = start({ trumps: ["HK"], field: ["C2", "C3"], hand: ["DK"] });
    act(b.session, { action: "action.summonGiant" });
    b.me.trumps[0].face = "down";
    refresh(b.session);
    passAll(b.session);
    expect(lines(b.log.both, "RESOLVE")).toEqual([`[RESOLVE] 「巨人召喚」は条件に合わず、効果を発揮せずに解決されました (発動者: ${b.names.me})`]);
    expect(b.log.both.join("\n")).not.toMatch(/見つけました|見ましたが/);
  });

  it("装備兵の中の♢K で巨人を出したら、残りが何になったかも書く", () => {
    const b = start({ trumps: ["HK"], field: ["C2", "C3", "D5"] }, {}, ({ me }) => {
      const unit = me.field.find((u: any) => codes([u]).join() === "D5");
      unit.cards.push(takeCard(me, "DK"));
      Object.assign(unit, { componentId: "character.armedSoldier", kind: "装備兵" });
    });
    summon(b, "action.summonGiant");
    expect(choices(b.session)).toContain("field");
    choose(b.session, "field");
    passAll(b.session);
    expect(lines(b.log.both, "STATE")).toEqual([
      `[STATE] ${b.names.me} が場から ♢K を見つけました`,
      `[STATE] ${b.names.me} の 装備兵 ♢5+♢K が 一般兵 ♢5 になりました`,
      `[STATE] ${b.names.me} の 巨人 ♡K+♢K が、切札と場を合わせて場に出ました`,
    ]);
    // 画面の上の知らせは1つだけなので、装備兵が変わったことより、巨人が場に出たことを出す
    expect(b.log.flashes.filter((f) => f.actionName === "巨人召喚").map((f) => f.subText)).toEqual([`→ ${b.names.me} の 巨人 ♡K+♢K が、切札と場を合わせて場に出ました`]);
    expect(b.log.flashes.filter((f) => /になりました/.test(`${f.mainText}${f.subText}`))).toEqual([]);
  });
});

describe("魔王の囁き", () => {
  it("墓地へ移した枚数と、手札に加えたことを書く。手札に加えた札の名前は、公開の記録に出さない決まりのまま", () => {
    const b = start({ field: ["SK+CK"] }, {}, ({ me }) => me.life.unshift(takeCard(me, "S5"), takeCard(me, "H9"), takeCard(me, "DJ")));
    act(b.session, { action: "action.end" });
    for (const l of [b.log.both, b.log.p1, b.log.p2]) {
      expect(lines(l, "LIFE", "DRAW", "RESOLVE").slice(0, 3).map((m) => m.replace(/ \(残りライフ: [^)]*\)/, ""))).toEqual([
        `[LIFE] 「魔王の囁き」で ${b.names.me} のライフから 2枚が墓地へ送られました`,
        `[DRAW] 「魔王の囁き」で ${b.names.me} がライフから 1枚 ドローしました`,
        `[RESOLVE] 「魔王の囁き」が解決されました (発動者: ${b.names.me})`,
      ]);
      expect(l.join("\n")).not.toContain("♢J");
    }
    expect(codes(b.me.hand)).toEqual(["DJ"]);
  });
});
