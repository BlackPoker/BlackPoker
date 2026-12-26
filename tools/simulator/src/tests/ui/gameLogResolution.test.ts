/** 記録と知らせの文が、解決で本当に起きたことと合うか（#734 段2 の検証で見つかったもの） */
import { describe, it, expect } from "vitest";
import { ActionFeedbackComposer } from "../../engine/session/playtest/ActionFeedbackComposer";
import { act, clearField, passAll, putTrump, putUnit, refresh, setHand, submit, takeCard, Trumps, waiting } from "../rules-vnext/extraGame";
import { battle, game } from "./gameLogSupport";

const NONE: Trumps = { p1: [], p2: [] };
const FORTRESS: Trumps = { p1: ["C9"], p2: ["C9"] };
const pass = (session: any) => submit(session, waiting(session).patterns.findIndex((p) => p.kind === "PASS"));

/** me が、foe の兵士 body（"C6+H4" なら装備兵）に死の槍を使う。before は、対象に選んでから解決するまでにすること */
function deathLance(trumps: Trumps, keys: [string, string], body: string, before?: (g: ReturnType<typeof game>, target: any) => void) {
  const g = game(trumps);
  clearField(g.theirs);
  const [first, ...more] = body.split("+");
  const target = putUnit(g.theirs, first);
  if (more.length > 0) {
    target.cards.push(...more.map((code) => takeCard(g.theirs, code)));
    Object.assign(target, { componentId: "character.armedSoldier", kind: "装備兵" });
  }
  setHand(g.mine, keys);
  if (before) setHand(g.theirs, ["S9", "D2"]);
  const life = g.theirs.life.length;
  refresh(g.session);
  act(g.session, { action: "action.deathLance", target: target.unitId });
  before?.(g, target);
  passAll(g.session);
  return { ...g, life: g.theirs.life.length - life };
}
const linesOf = (g: { log: any }, start: string) => {
  const [both, p1, p2] = [g.log.both, g.log.p1, g.log.p2].map((lines: string[]) => lines.filter((l) => l.startsWith(start)));
  expect(p1).toEqual(both); // どちらの席で見ても同じ
  expect(p2).toEqual(both);
  return both;
};

describe("死の槍と要塞：防いだときだけ「防ぎました」と書く", () => {
  it.each([
    ["割り切れない（何も起きない）", ["S5", "D3"], "C4", 0, false, "一般兵 ♣4"],
    ["割り切れる（兵士がライフへ戻り、5点を防ぐ）", ["S5", "D2"], "C4", 1, true, "一般兵 ♣4"],
    ["割り切れる装備兵（2枚とも戻る）", ["S5", "D2"], "C6+H4", 2, true, "装備兵 ♣6+♡4"],
  ] as const)("%s", (_, keys, body, life, isPrevented, target) => {
    const g = deathLance(FORTRESS, [...keys], body);
    expect(g.life).toBe(life);
    expect(linesOf(g, "[切札]")).toEqual(isPrevented ? [`[切札] ${g.name[g.foe]} の 要塞 が、「死の槍」のダメージを防ぎました`] : []);
    expect(linesOf(g, "[RESOLVE]")).toEqual([
      `[RESOLVE] 「死の槍」${isPrevented ? "が解決されました" : "は対象のサイズを♢の数字で割り切れず、効果を発揮せずに解決されました"} (発動者: ${g.name[g.me]}、対象: ${g.name[g.foe]} の ${target})`,
    ]);
    expect(linesOf(g, "[DAMAGE]")).toEqual([]);
  });
});

describe("効果を発揮しなかった理由は、解決が終わったときに、1回だけ書く", () => {
  it.each([["要塞なし", NONE], ["要塞あり", FORTRESS]] as const)("対象を失った死の槍（%s）", (_, trumps) => {
    const g = deathLance(trumps, ["S5", "D2"], "C4", ({ session }, target) => {
      pass(session);
      act(session, { action: "action.down", target: target.unitId }); // 先に解決して、対象の兵士が墓地へ行く
    });
    expect(linesOf(g, "[RESOLVE]")).toEqual([
      `[RESOLVE] 「ダウン」が解決されました (発動者: ${g.name[g.foe]}、対象: ${g.name[g.foe]} の 一般兵 ♣4)`,
      `[RESOLVE] 「死の槍」は対象を失い、効果を発揮せずに解決されました (発動者: ${g.name[g.me]}、対象: ${g.name[g.foe]} の 一般兵 ♣4)`,
    ]);
    expect(linesOf(g, "[切札]")).toEqual([]);
  });

  it.each([["クイックオープン", "action.quickOpen"], ["メインオープン", "action.open"]] as const)("裏切札がないときの%s", (name, action) => {
    for (const [trumps, isOpened] of [[FORTRESS, false], [{ p1: ["-C9"], p2: ["-C9"] }, true]] as const) {
      const g = game(trumps);
      clearField(g.mine);
      ["-C6", "-C7"].forEach((spec) => putUnit(g.mine, spec)); // メインオープンのコスト
      setHand(g.mine, ["S5", "D2"]);
      refresh(g.session);
      act(g.session, { action });
      passAll(g.session);
      expect(linesOf(g, "[RESOLVE]")).toEqual([
        `[RESOLVE] 「${name}」${isOpened ? "が解決されました" : "は選べるものがなく、効果を発揮せずに解決されました"} (発動者: ${g.name[g.me]})`,
      ]);
    }
  });
});

describe("解決の行に、対象を書く（#743）。3通りの見る人で、同じ文", () => {
  /** me が action を使って解決した後の、[RESOLVE] の行の「対象: 」から後ろ。対象がなければ undefined */
  const targetAfter = (g: ReturnType<typeof game>, action: string, target?: string, choose?: Parameters<typeof passAll>[1]) => {
    refresh(g.session);
    act(g.session, { action, target });
    passAll(g.session, choose);
    const lines = linesOf(g, "[RESOLVE]");
    expect(lines).toHaveLength(1);
    return lines[0].match(/、対象: (.*)\)$/)?.[1];
  };
  const start = (hand: string[], mine: string[], theirs: string[], trumps: Trumps = NONE) => {
    const g = game(trumps);
    for (const [player, field] of [[g.mine, mine], [g.theirs, theirs]] as const) {
      clearField(player);
      field.forEach((spec) => putUnit(player, spec));
    }
    setHand(g.mine, hand);
    setHand(g.theirs, []);
    return g;
  };

  it("伏せた防壁は、番号だけ。だれが見ても、札の名前は出ない", () => {
    const g = start(["D5", "D6"], [], ["-CQ", "-S4"]);
    expect(targetAfter(g, "action.twist", `hidden-${g.foe}-field-1`)).toBe(`${g.name[g.foe]} の 防壁②`);
    for (const lines of [g.log.both, g.log.p1, g.log.p2]) expect(lines.join()).not.toMatch(/♠4|♣Q/);
    const own = start(["D5", "D6"], ["-CQ", "-S4"], []);
    expect(targetAfter(own, "action.twist", own.mine.field[1].unitId)).toBe(`${own.name[own.me]} の 防壁②`);
  });

  it("防壁破壊：キーカード2枚の墓地の一番上を選んでから解決が終わっても、防壁の番号を書く", () => {
    const g = start(["H5", "D6"], [], ["-CQ", "-S4"]);
    expect(targetAfter(g, "action.destroyBulwark", `hidden-${g.foe}-field-1`)).toBe(`${g.name[g.foe]} の 防壁②`);
    expect(g.theirs.field).toHaveLength(1);
  });

  it("効果で変わる前の名前を書く（装備の前は一般兵）", () => {
    const g = start(["S9", "H2"], ["S5", "-CQ"], []);
    expect(targetAfter(g, "action.mountSoldier", g.mine.field[0].unitId)).toBe(`${g.name[g.me]} の 一般兵 ♠5`);
    expect(g.mine.field[0].cards).toHaveLength(2);
  });

  it("墓地や手札へ移った後でも、だれのどのユニットだったかを書く", () => {
    const down = start(["S9", "H2"], [], ["C4"]);
    expect(targetAfter(down, "action.down", down.theirs.field[0].unitId)).toBe(`${down.name[down.foe]} の 一般兵 ♣4`);
    const back = start(["S9", "S2"], ["C4", "-H7"], []);
    expect(targetAfter(back, "action.unsummons", back.mine.field[0].unitId)).toBe(`${back.name[back.me]} の 一般兵 ♣4`);
  });

  it("ライフに置く順を選ぶ死の槍は、選んだ順が違っても、同じ文になる", () => {
    const shown = [0, 1].map((order) => {
      const g = start(["S5", "D2"], [], ["H4"]);
      const [target] = g.theirs.field;
      target.cards.push(takeCard(g.theirs, "C6"));
      Object.assign(target, { componentId: "character.armedSoldier", kind: "装備兵" });
      const name = targetAfter(g, "action.deathLance", target.unitId, (q) => (q.source.type === "EFFECT_RESOLUTION" ? order : 0));
      const returned = g.session.logRecorder.getMatchLog().events.flatMap((e) => (e.type === "card.moved" && e.from.kind === "zone" && e.from.zone === "field" ? [e.cardId.slice(-2)] : []));
      return { name: name?.replace(g.name[g.foe], "相手"), returned };
    });
    expect(shown.map((s) => s.returned)).toEqual([["H4", "C6"], ["C6", "H4"]]);
    expect(shown.map((s) => s.name)).toEqual(["相手 の 装備兵 ♡4+♣6", "相手 の 装備兵 ♡4+♣6"]);
  });

  it("効果で裏になる切札も、効果の前の名前を書く（クローズ）", () => {
    const g = start(["SQ", "H2"], [], [], FORTRESS);
    expect(targetAfter(g, "action.close", g.theirs.trumps[0].unitId)).toBe(`${g.name[g.foe]} の 要塞 ♣9`);
    expect(g.theirs.trumps[0].face).toBe("down");
  });

  it("切札は、切札の名前と札を書く", () => {
    const g = start(["S9"], ["-S5"], [], FORTRESS);
    expect(targetAfter(g, "action.trumpDestroy", g.theirs.trumps[0].unitId)).toBe(`${g.name[g.foe]} の 要塞 ♣9`);
  });

  it("プレイヤーが対象なら書かない（ダメージの行に、だれに何点かが出る）", () => {
    const g = start(["S5", "S9", "C5", "C9", "H2"], [], []);
    expect(targetAfter(g, "action.throwing")).toBeUndefined();
    expect(g.log.both.filter((l) => l.startsWith("[DAMAGE]"))).toEqual([expect.stringContaining(`${g.name[g.foe]} に 5 ダメージ`)]);
  });
});

describe("死の槍のダメージ", () => {
  it.each([
    ["兵士が1枚", ["S5", "D2"], "C4", 1, 5],
    ["兵士が2枚（装備兵）", ["S5", "D2"], "C6+H4", 2, 5],
    ["戻った枚数とダメージが同じ", ["SA", "D2"], "C4", 1, 1],
  ] as const)("%s：戻った札を引かずに、受けた点を書く", (_, keys, body, returned, damage) => {
    const g = deathLance(NONE, [...keys], body);
    expect(g.life).toBe(returned - damage);
    expect(g.log.both.filter((l) => l.startsWith("[DAMAGE]"))).toEqual([`[DAMAGE] ${g.name[g.foe]} に ${damage} ダメージ！ (残りライフ: 10枚以上)`]);
  });

  it("ライフへ戻った兵士を「墓地へ送られました」と書かず、戻ったと書く", () => {
    for (const trumps of [NONE, FORTRESS]) {
      const g = deathLance(trumps, ["S5", "D2"], "C4");
      expect(linesOf(g, "[DEFEATED]")).toEqual([]);
      expect(linesOf(g, "[STATE]")).toEqual([`[STATE] ${g.name[g.foe]} の 一般兵 ♣4 がライフの一番上へ戻りました`]);
    }
  });
});

describe("切札で誘発したアクションの順番：判定で墓地へ行ったユニットの後に、起きたこと → 解決", () => {
  const kinds = ["[RESOLVE]", "[DAMAGE]", "[DRAW]", "[DEFEATED] Player", "[切札]"];
  /** ダメージ判定が解決した後の、3通りの見る人の行。残りライフは省く */
  const afterJudge = (g: ReturnType<typeof game>) => {
    const [both, p1, p2] = [g.log.both, g.log.p1, g.log.p2].map((lines) =>
      lines.slice(lines.findIndex((l) => l.includes("「ダメージ判定」が解決"))).filter((l) => kinds.some((k) => l.startsWith(k))).map((l) => l.replace(/ \(.*$/, "")));
    expect(p1).toEqual(both);
    expect(p2).toEqual(both);
    return both;
  };
  const judge = "[RESOLVE] 「ダメージ判定」が解決されました";

  it("反撃：防壁が墓地へ → 反撃のダメージ → 反撃が解決", () => {
    const g = game({ p1: [], p2: [] });
    putTrump(g.theirs, "C9");
    for (const p of [g.mine, g.theirs]) clearField(p);
    const blockers = ["-S5", "-S10"].map((c) => putUnit(g.theirs, c));
    battle(g, ["H6", "C7"].map((c) => putUnit(g.mine, c)), blockers);
    const [me, foe] = [g.name[g.me], g.name[g.foe]];
    const counter = [`[DAMAGE] 「反撃」で ${me} に 2 ダメージ！`, "[RESOLVE] 「反撃」が解決されました"];
    expect(afterJudge(g)).toEqual([judge, `[DEFEATED] ${foe} の 防壁① が墓地へ送られました`, `[DEFEATED] ${foe} の 防壁② が墓地へ送られました`, ...counter, ...counter]);
  });

  it.each([["1体", ["HA"], 1], ["2体", ["HA", "CA"], 2]] as const)("革命ドロー：判定のダメージ → 兵士が墓地へ → ドロー → 革命ドローが解決（ブロックされないアタッカーが%s）", (_, aces, count) => {
    const g = game({ p1: [], p2: [] });
    putTrump(g.mine, "SA");
    for (const p of [g.mine, g.theirs]) clearField(p);
    battle(g, [...aces, "C4"].map((c) => putUnit(g.mine, c)), [...aces.map(() => undefined), putUnit(g.theirs, "D4")]);
    const [me, foe] = [g.name[g.me], g.name[g.foe]];
    expect(afterJudge(g)).toEqual([
      judge,
      `[DAMAGE] ${foe} に ${count} ダメージ！`,
      ...["p1", "p2"].map((key) => `[DEFEATED] ${g.name[key]} の 一般兵 ${key === g.me ? "♣4" : "♢4"} が墓地へ送られました`),
      // 2体なら2回解決するので、1枚ずつ2回書く（#752。前は、1行に「2枚 ドローしました」とまとめていた）
      ...aces.flatMap(() => [`[DRAW] 「革命ドロー」で ${me} がライフから 1枚 ドローしました`, "[RESOLVE] 「革命ドロー」が解決されました"]),
    ]);
  });
});

describe("画面の上に出す知らせ", () => {
  const notices = (events: any) => ActionFeedbackComposer.compose(events).map((f) => `${f.mainText}${f.subText ? ` / ${f.subText}` : ""}`);

  it("プレイヤーの名前を2回書かない", () => {
    const unit = { actorName: "Player A", unitLabel: "Player A の 一般兵", unitId: "u", id: "e", stateVersion: 1, message: "", level: "event" };
    expect(notices([{ ...unit, kind: "UNIT_STATE_CHANGED", fromState: "charge", toState: "drive" }])).toEqual(["Player A の 一般兵 / CHARGE → DRIVE"]);
  });

  it("キーカードが2枚の再会：公開した札と、解決を、1回ずつ知らせる", () => {
    const g = game(NONE);
    const card = takeCard(g.mine, "H7");
    g.mine.grave.push({ unitId: "in-grave", kind: "ダメージ", cards: [card], labels: [] });
    setHand(g.mine, ["H5", "H6"]);
    refresh(g.session);
    act(g.session, { action: "action.reunion" });
    passAll(g.session, (q) => Math.max(0, q.patterns.findIndex((p) => (q.catalog.effectSelections?.[p.effectSelectionRef!] as any)?.selectedValues?.includes(card.id))));
    const shown = notices(g.log.events);
    expect(shown.filter((s) => s.includes("解決されました"))).toEqual([`${g.name[g.me]}「再会」 / 解決されました`]);
    expect(shown).toContain(`${g.name[g.me]} が墓地から ♡7 を公開しました`);
  });
});
