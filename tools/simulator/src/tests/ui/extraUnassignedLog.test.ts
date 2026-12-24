/** 未割当の切札（#757、#672）の記録：表・裏・墓地の行に、ほかの切札と同じ形で名前が出るか。伏せた札の名前が、相手と、2人で見る記録に出ないか */
import { describe, expect, it } from "vitest";
import { act, Board, board, passAll, play, settle } from "../rules-vnext/extraGame";
import { record } from "./gameLogSupport";

const start = (...args: Parameters<typeof board>) => {
  const b = board(...args);
  return { ...b, log: record(b.session) };
};
const trumpLines = (lines: readonly string[]) => lines.filter((l) => l.startsWith("[切札]"));
const all = (b: Board & { log: ReturnType<typeof record> }) => (["both", "p1", "p2"] as const).map((v) => trumpLines(b.log[v]));
const same = <T,>(v: T) => [v, v, v];

describe("未割当の切札の記録", () => {
  it("メインオープンで表になった", () => {
    const b = start({ trumps: ["-S6", "-HQ"], field: ["-C10", "-C9"] });
    act(b.session, { action: "action.open" });
    const seenByFoe = () => JSON.stringify([b.log.both, b.log[b.foeKey], b.log.events, b.log.flashes]);
    expect(seenByFoe()).not.toMatch(/♠6|♥Q|未割当/); // どちらを表にするかを、まだ選んでいない
    settle(b.session);
    expect(seenByFoe()).not.toMatch(/♥Q|HQ/);
    expect(all(b)).toEqual(same([`[切札] ${b.me.name} の 未割当の切札 ♠6 が表になりました`]));
    expect(b.log.flashes.map((f) => `${f.mainText}${f.subText}`).join()).toContain("未割当の切札");
  });

  it("クローズで裏になった", () => {
    const b = start({ trumps: ["S6"], hand: ["DQ", "D4"] });
    play(b.session, b.me, "action.close", ["DQ"], b.me.trumps[0].unitId);
    passAll(b.session);
    expect(all(b)).toEqual(same([expect.stringMatching(new RegExp(`^\\[切札\\] ${b.me.name} の 未割当の切札 ♠6 が.*裏`))]));
  });

  it("切札破壊：同じカードなら墓地に行き、違うカード（Joker にはどのカードでも）なら何も起きなかったことが出る", () => {
    const destroy = (trump: string, key: string) => {
      const b = start({ trumps: [], hand: [key], field: ["-D10"] }, { trumps: [trump] });
      play(b.session, b.me, "action.trumpDestroy", [key], b.foe.trumps[0].unitId);
      passAll(b.session);
      return { lines: all(b), text: b.log.both.join("\n"), foe: b.foe };
    };
    const hit = destroy("S6", "S6");
    expect(hit.lines[0].join()).toMatch(/未割当の切札 ♠6.*墓地/);
    expect(hit.foe.trumps).toEqual([]);
    const missed = destroy("JJoker", "S6");
    expect([missed.lines, missed.foe.trumps.length]).toEqual([same([]), 1]);
    expect(missed.text).toMatch(/切札破壊/);
  });
});

