/** 記録の行が起きた順に並ぶことと、効果で場に出た札の名前（#736） */
import { describe, expect, it } from "vitest";
import { act, arm, Board, board, code, pass, passAll, refresh, settle, Side, takeCard } from "../rules-vnext/extraGame";
import { battle, record } from "./gameLogSupport";

const start = (mine: Side, theirs: Side = {}, prepare: (b: Board) => void = () => {}) => {
  const b = board(mine, theirs);
  prepare(b);
  refresh(b.session);
  return { ...b, log: record(b.session), my: b.me.name as string, their: b.foe.name as string };
};
type Game = ReturnType<typeof start>;

/** 記録の全部の行。3通りの見る人で、同じ順。かっこの中（残りライフ、発動者など）と、見る人で変わる捨て札の名前は省く */
const rows = ({ log }: Game) => {
  const [both, p1, p2] = [log.both, log.p1, log.p2].map((lines) => lines.map((l) => l.replace(/ ?\([^()]*\)/g, "").replace(/(手札破棄: ).*( → 墓地)/, "$1…$2")));
  expect(p1).toEqual(both);
  expect(p2).toEqual(both);
  return both;
};
const flashes = ({ log }: Game) => log.flashes.map((f) => [f.detailBadge, f.mainText, f.subText].filter(Boolean).join(" / "));
const stackLife = (player: any, codes: string[]) => { player.life.unshift(...codes.map((c) => takeCard(player, c))); };
const stackGrave = (player: any, codes: string[]) => {
  player.grave.push(...codes.map((c) => takeCard(player, c)));
  player.graveTopCardId = player.grave.at(-1).id;
};
const choose = (text: string) => (q: any) => Math.max(0, q.patterns.findIndex((p: any) => (q.catalog.effectSelections?.[p.effectSelectionRef]?.summary ?? "").includes(text)));

describe("記録の行は、起きた順に並ぶ", () => {
  it("死の槍：兵士がライフへ戻る → ダメージ", () => {
    const g = start({ hand: ["S5", "D2"] }, { field: ["C4"] });
    act(g.session, { action: "action.deathLance", target: g.foe.field[0].unitId });
    passAll(g.session);
    expect(rows(g).filter((l) => /^\[(STATE|DAMAGE)\]/.test(l))).toEqual([
      `[STATE] ${g.their} の 一般兵 ♣4 がライフの一番上へ戻りました`,
      `[DAMAGE] ${g.their} に 5 ダメージ！`,
    ]);
  });

  it("ダメージ判定：防壁が墓地へ → それで誘発した世代交代", () => {
    const g = start({ field: ["H9"] }, { field: ["-CK"] }, ({ foe }) => stackLife(foe, ["H4", "DQ"]));
    battle({ ...g, me: g.myKey } as any, [g.me.field[0]], [g.foe.field[0]]);
    const shown = rows(g);
    expect(shown.slice(shown.findIndex((l) => l.includes("「ダメージ判定」が解決")))).toEqual([
      "[RESOLVE] 「ダメージ判定」が解決されました",
      `[DAMAGE_JUDGE] ${g.my} の一般兵 [♡9] vs ${g.their} の防壁 [♣K]`,
      "[BULWARK_JUDGE] 防壁判定: 防壁数字 K 不一致",
      "[DEFEATED] 結果: 防壁死亡 / アタッカー生存",
      `[DEFEATED] ${g.their} の 防壁① が墓地へ送られました`,
      "[RESOLVE] 「世代交代」が解決されました",
      `[LIFE] 「世代交代」で ${g.their} のライフから 1枚が墓地へ送られました`,
      `[DRAW] ${g.their} がライフから 1枚 ドローしました`,
    ]);
  });

  it("ダウンと世代交代：兵士が墓地へ → 世代交代", () => {
    const g = start({ hand: ["S6", "H2"] }, { field: ["CA"] }, ({ foe }) => stackLife(foe, ["HK"]));
    act(g.session, { action: "action.down", target: g.foe.field[0].unitId });
    passAll(g.session);
    expect(rows(g).filter((l) => /^\[(RESOLVE|DEFEATED|DRAW)\]/.test(l))).toEqual([
      "[RESOLVE] 「ダウン」が解決されました",
      `[DEFEATED] ${g.their} の エース ♣A が墓地へ送られました`,
      "[RESOLVE] 「世代交代」が解決されました",
      `[DRAW] ${g.their} がライフから 1枚 ドローしました`,
    ]);
    // 知らせは、並びが変わっても、解決と結果が1つのまま
    expect(flashes(g)[0]).toBe(`DEFEATED / ${g.my}「ダウン」 / → ${g.their} の エース ♣A が墓地へ`);
  });

  it("コスト S：払う → 兵士が墓地へ → レアカードを公開 → 世代交代", () => {
    const g = start({ field: ["HK"] }, {}, ({ me }) => { me.grave.push(...me.life.splice(8)); stackLife(me, ["H4", "DQ"]); });
    act(g.session, { action: "action.rareSummon" });
    settle(g.session);
    expect(rows(g).filter((l) => !l.startsWith("[LIFE]"))).toEqual([
      `[COST] ${g.my} がコストを支払いました: ユニット 1体破壊`,
      `[DEFEATED] ${g.my} の 英雄 ♡K が墓地へ送られました`,
      `[カード公開] ${g.my} がレアカード置き場から ★Joker を公開しました`,
      "[RESOLVE] 「世代交代」が解決されました",
      `[DRAW] ${g.my} がライフから 1枚 ドローしました`,
    ]);
  });

  it("コスト S：墓地の一番上を選ぶ間に世代交代が待っていても、払った行が先", () => {
    const g = start({ field: ["S6"] }, {}, ({ me }) => { arm(me, "S6", "SA"); me.grave.push(...me.life.splice(8)); });
    act(g.session, { action: "action.rareSummon" });
    settle(g.session);
    expect(g.log.both.filter((l) => l.startsWith("[COST]"))).toEqual([`[COST] ${g.my} がコストを支払いました: ユニット 1体破壊 (装備兵 ♠6+♠A)`]);
    expect(rows(g).filter((l) => !l.startsWith("[LIFE]"))).toEqual([
      `[COST] ${g.my} がコストを支払いました: ユニット 1体破壊`,
      `[DEFEATED] ${g.my} の 装備兵 ♠6+♠A が墓地へ送られました`,
      `[カード公開] ${g.my} がレアカード置き場から ★Joker を公開しました`,
      "[RESOLVE] 「世代交代」が解決されました",
      `[DRAW] ${g.my} がライフから 1枚 ドローしました`,
    ]);
  });

  it("コスト S：世代交代でライフがなくなって決着しても、払った行が出る", () => {
    const g = start({ field: ["SK"] }, {}, ({ me }) => void me.grave.push(...me.life.splice(1)));
    act(g.session, { action: "action.rareSummon" });
    expect(g.session.advance().type).toBe("FINISHED");
    expect(rows(g)[0]).toBe(`[COST] ${g.my} がコストを支払いました: ユニット 1体破壊`);
  });

  it("メインオープン：コストで防壁をドライブ → 解決 → 切札が表になる", () => {
    const g = start({ trumps: ["-SA"], field: ["-H3", "-H4"] });
    act(g.session, { action: "action.open" });
    settle(g.session);
    expect(rows(g)).toEqual([
      `[COST] ${g.my} がコストを支払いました: 防壁 2枚をdrive / 1点ダメージ`,
      `[STATE] ${g.my} の 防壁① が charge → drive に切り替わりました`,
      `[STATE] ${g.my} の 防壁② が charge → drive に切り替わりました`,
      "[RESOLVE] 「メインオープン」が解決されました",
      `[切札] ${g.my} の 革命 ♠A が表になりました`,
    ]);
  });

  it("サーチ：公開 → 手札へ → シャッフル", () => {
    const g = start({ hand: ["JJoker"] });
    act(g.session, { action: "action.search" });
    passAll(g.session);
    expect(rows(g).map((l) => l.split(" ")[0]).filter((head) => head !== "[COST]" && head !== "[STAGE]")).toEqual(["[RESOLVE]", "[カード公開]", "[DRAW]", "[シャッフル]"]);
  });

  it("エンド：エンドが解決 → ターン交代 → チャージ", () => {
    const g = start({}, { field: ["C5"] }, ({ foe }) => foe.field.forEach((u: any) => (u.state = "drive")));
    act(g.session, { action: "action.end" });
    passAll(g.session);
    expect(rows(g).filter((l) => !l.startsWith("[STAGE]")).slice(0, 4).map((l) => l.replace(/:.*/, ""))).toEqual([
      "[RESOLVE] 「エンド」が解決されました",
      "[TURN] ターン交代",
      "[RESOLVE] 「チャージ」が解決されました",
      `[CHARGE] ${g.their} のユニット 1体が CHARGE に復帰しました`,
    ]);
  });

  it("行の番号（id）は、並べた順の通し番号で、重ならない", () => {
    const g = start({ hand: ["S6", "H2"] }, { field: ["CA"] });
    act(g.session, { action: "action.down", target: g.foe.field[0].unitId });
    passAll(g.session);
    const ids = g.log.events.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    const last = g.log.events.filter((e) => e.stateVersion === g.log.events.at(-1)!.stateVersion);
    expect(last.map((e) => e.id)).toEqual(last.map((e, i) => `v${e.stateVersion}-${i}-${e.kind}`));
  });
});

describe("効果で表になって場に出た札は、名前を書く", () => {
  const entered = (g: Game) => rows(g).filter((l) => l.endsWith("場に出ました"));

  it("蘇生（切札のアクション）：知らせも1つで、出した札が分かる", () => {
    const g = start({ trumps: ["S5"], field: ["-H2"] }, {}, ({ me }) => stackGrave(me, ["S9"]));
    act(g.session, { action: "action.resurrection" });
    passAll(g.session, choose("9"));
    const name = `一般兵 ♠9`;
    expect(g.me.field.flatMap((u: any) => u.cards.map(code))).toContain("S9");
    expect(entered(g)).toEqual([`[STATE] ${g.my} の ${name} が墓地から場に出ました`]);
    expect(flashes(g).filter((f) => f.includes("蘇生") || f.includes("場に出ました"))).toEqual([`場へ / ${g.my}「蘇生」 / → ${g.my} の ${name} が墓地から場に出ました`]);
  });

  it("リアニメイト：対象の兵士が墓地へ → 選んだ札が場へ", () => {
    const g = start({ hand: ["S3", "H4"], field: ["C5"] }, {}, ({ me }) => stackGrave(me, ["DQ"]));
    act(g.session, { action: "action.reanimate" });
    passAll(g.session, choose("Q"));
    expect(rows(g).filter((l) => /^\[(DEFEATED|STATE)\]/.test(l))).toEqual([
      `[DEFEATED] ${g.my} の 一般兵 ♣5 が墓地へ送られました`,
      `[STATE] ${g.my} の 英雄 ♢Q が墓地から場に出ました`,
    ]);
  });

  it("召喚：キーカードから出た兵士", () => {
    const g = start({ hand: ["H3"], field: ["-C6"] });
    act(g.session, { action: "action.summonSoldier" });
    passAll(g.session);
    expect(entered(g)).toEqual([`[STATE] ${g.my} の 一般兵 ♡3 が場に出ました`]);
    expect(flashes(g)).toContain(`場へ / ${g.my}「兵士召喚」 / → ${g.my} の 一般兵 ♡3 が場に出ました`);
  });

  it("徴募：ライフから場に出た兵士の全部", () => {
    const g = start({ hand: ["D3", "D2"], field: ["-C6", "-C7"] }, {}, ({ me }) => stackLife(me, ["H4", "HK", "CA", "SQ"]));
    act(g.session, { action: "action.recruit" });
    passAll(g.session);
    expect(g.log.both.filter((l) => l.startsWith("[LIFE]")).map((l) => l.replace(/ \(残りライフ.*/, ""))).toEqual([`[LIFE] 「徴募」で ${g.my} のライフから 2枚 (一般兵 ♡4, エース ♣A) が場に出ました`]);
  });

  it("伏せて出た防壁は、名前を書かない（持ち主が見る記録でも、相手が見る記録でも）", () => {
    const hidden = (g: Game, card: RegExp) => { for (const l of [g.log.both, g.log.p1, g.log.p2]) expect(l.join("\n")).not.toMatch(card); };
    const set = start({ hand: ["H3"] });
    act(set.session, { action: "action.setBulwark" });
    settle(set.session);
    expect(set.me.field.map((u: any) => u.face)).toEqual(["down"]);
    expect(entered(set)).toEqual([]);
    hidden(set, /[♡♥]3/);

    const life = start({ hand: ["H3", "C4"] }, {}, ({ me }) => stackLife(me, ["DJ"]));
    act(life.session, { action: "action.addBulwark" });
    passAll(life.session, choose("1枚"));
    expect(life.me.field).toHaveLength(1);
    expect(entered(life)).toEqual([`[LIFE] 「防壁補充」で ${life.my} のライフから 1枚が場に出ました`]);
    hidden(life, new RegExp(`[♢♦♡♥♠♣]${life.me.field[0].cards[0].rank}`));
  });

  it("クイック召喚：エースで出せば名前を書き、防壁で出せば書かない", () => {
    for (const [mode, names] of [["エース", ["エース ♡A"]], ["防壁", []]] as const) {
      const g = start({}, { hand: ["HA", "C4"] });
      act(g.session, { action: "action.end" }); // 相手の番に、クイックで出す
      pass(g.session);
      act(g.session, { action: "action.quickSummonsAce" });
      passAll(g.session, choose(mode));
      expect(g.foe.field).toHaveLength(1);
      expect(entered(g)).toEqual(names.map((n) => `[STATE] ${g.their} の ${n} が場に出ました`));
    }
  });
});
