/** 追撃（#757）の記録と知らせが、本当に起きたことと、起きた順に合うか */
import { describe, expect, it } from "vitest";
import { act, board, passAll, refresh } from "../rules-vnext/extraGame";
import { choose, passToChoice } from "../rules-vnext/extraPairs";
import { record } from "./gameLogSupport";

const start = (field: string[]) => {
  const b = board({ trumps: ["H5"], field });
  for (const u of b.me.field) if (u.face === "up") u.state = "drive";
  refresh(b.session);
  return { ...b, log: record(b.session) };
};
const VIEWERS = ["both", "p1", "p2"] as const;

describe("追撃の記録", () => {
  it("兵士のチャージ → アタックのリクエスト → ♡5 が裏になる → 解決、の順に書く。だれの記録でも同じ", () => {
    const b = start(["S5", "S9"]);
    const { name } = b.me;
    act(b.session, { action: "action.pursuit" });
    for (const viewer of VIEWERS) {
      expect(b.log[viewer]).toEqual([
        `[STATE] ${name} の 一般兵 ♠5 が drive → charge に切り替わりました`,
        `[STATE] ${name} の 一般兵 ♠9 が drive → charge に切り替わりました`,
        `[STATE] 「追撃」で ${name} が「アタック」をリクエストしました`,
        `[切札] ${name} の 追撃 ♡5 が裏になりました`,
        `[RESOLVE] 「追撃」が解決されました (発動者: ${name})`,
      ]);
    }
    expect(b.log.flashes.map((f) => [f.mainText, f.subText]).slice(2)).toEqual([
      [`「追撃」で ${name} が「アタック」をリクエストしました`, undefined],
      [`${name}「追撃」`, `→ ${name} の 追撃 ♡5 が裏になりました`],
    ]);

    // アタックは、ふつうのアタックと同じ記録になる
    passToChoice(b.session);
    choose(b.session, "S5 S9");
    passAll(b.session);
    for (const viewer of VIEWERS) {
      const lines = b.log[viewer].slice(5);
      expect(lines.filter((m) => m.startsWith("[RESOLVE]"))).toEqual([
        `[RESOLVE] 「アタック」が解決されました (発動者: ${name})`,
        `[RESOLVE] 「ブロック」が解決されました (発動者: ${b.foe.name})`,
        `[RESOLVE] 「ダメージ判定」が解決されました (発動者: ${name})`,
      ]);
      expect(lines.join("\n")).toContain(`${b.foe.name} に 14 ダメージ！`);
    }
  });

  it("兵士が1体もいなくても、効果を発揮しなかったとは書かない（アタックのリクエストと、♡5 を裏にすることは起きる）", () => {
    const b = start([]);
    const { name } = b.me;
    act(b.session, { action: "action.pursuit" });
    expect(b.log.both).toEqual([
      `[STATE] 「追撃」で ${name} が「アタック」をリクエストしました`,
      `[切札] ${name} の 追撃 ♡5 が裏になりました`,
      `[RESOLVE] 「追撃」が解決されました (発動者: ${name})`,
    ]);
    passAll(b.session);
    expect(b.log.both.join("\n")).not.toContain("ブロック");
  });
});
