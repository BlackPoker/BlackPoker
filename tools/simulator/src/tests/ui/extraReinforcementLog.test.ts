/** 援軍（#757）の記録と知らせが、本当に起きたことと合うか。見た札と戻した札の名前が、相手と、2人で見る記録に出ないか */
import { describe, expect, it } from "vitest";
import { act, Board, board, codes, passAll, refresh, submit, takeCard } from "../rules-vnext/extraGame";
import { passToChoice } from "../rules-vnext/extraPairs";
import { record } from "./gameLogSupport";

const start = (life: string[], prepare: (b: Board) => void = () => {}) => {
  const b = board({ trumps: ["H2"], field: ["-S5"] });
  b.me.life.unshift(...life.map((c) => takeCard(b.me, c)));
  prepare(b);
  refresh(b.session);
  const log = record(b.session);
  act(b.session, { action: "action.summonReinforcement" });
  passToChoice(b.session);
  return { ...b, log };
};
const without = (l: readonly string[]) => l.map((m) => m.replace(/ \(残りライフ: [^)]*\)/, ""));

describe("援軍の記録", () => {
  it("場に出た札は、だれの記録にも出る。残りの1枚の名前は、本人の記録にだけ出る。ライフを引いたとも、ダメージとも書かない", () => {
    const b = start(["C2", "C3", "C4", "C5"]);
    const before = Object.fromEntries((["both", "p1", "p2"] as const).map((k) => [k, b.log[k].length]));
    const life = b.me.life.length;
    submit(b.session, 0);
    passAll(b.session);
    expect([codes(b.me.field), b.me.life.length, codes(b.me.life).at(-1)]).toEqual([["S5", "C3"], life - 1, "C4"]);
    const me = b.me.name;
    const lines = (rest: string) => [
      `[LIFE] 「援軍」で ${me} のライフから 1枚 (一般兵 ♣3) が場に出ました`,
      `[STATE] ${me} がライフの上から見た1枚${rest}をライフの一番下に移しました`,
      `[RESOLVE] 「援軍」が解決されました (発動者: ${me})`,
    ];
    for (const viewer of ["both", "p1", "p2"] as const) {
      expect(without(b.log[viewer].slice(before[viewer])).filter((m) => !m.startsWith("[PASS]"))).toEqual(lines(viewer === b.myKey ? "（♣4）" : ""));
    }
    for (const viewer of ["both", b.foeKey] as const) expect(b.log[viewer].join("\n")).not.toContain("♣4");
    expect(JSON.stringify([b.log.events, b.log.flashes])).not.toMatch(/♣4|C4/);
    expect(b.log.flashes.map((f) => `${f.mainText}${f.subText}`).some((t) => t.includes("♣3"))).toBe(true);
  });

  it("選んでいる途中の記録にも、2枚の名前は出ない", () => {
    const b = start(["C2", "C3", "C4", "C5"]);
    for (const viewer of ["both", "p1", "p2"] as const) expect(b.log[viewer].join("\n")).not.toMatch(/♣[345]/);
    expect(JSON.stringify([b.log.events, b.log.flashes])).not.toMatch(/♣[345]|C[345]/);
  });

  it("ライフが1枚なら、残りの1枚の行は出ない", () => {
    const b = start([], ({ me }) => {
      const life = ["C2", "C3"].map((c) => takeCard(me, c));
      me.grave.push(...me.life);
      me.life = life;
    });
    submit(b.session, 0);
    expect(b.session.advance().type).toBe("FINISHED");
    expect(b.log.both.join("\n")).toContain("(一般兵 ♣3) が場に出ました");
    expect(b.log.both.join("\n")).not.toContain("一番下");
  });
});
