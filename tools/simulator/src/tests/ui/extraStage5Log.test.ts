/** 切札 瞬殺・ファントム・充足・内乱・手札補充・リセットのアクションの記録が、本当に起きたことと合うか（#741） */
import { describe, expect, it } from "vitest";
import { act, arm, Board, board, isActionRequest, passAll, play, refresh, settle, Side, submit, waiting } from "../rules-vnext/extraGame";
import { record } from "./gameLogSupport";

const start = (mine: Side, theirs: Side = {}, prepare: (b: Board) => void = () => {}) => {
  const b = board(mine, theirs);
  prepare(b);
  refresh(b.session);
  return { ...b, log: record(b.session), names: { me: b.me.name, foe: b.foe.name } };
};
const lines = (messages: readonly string[], ...starts: string[]) => messages.filter((m) => starts.some((s) => m.startsWith(`[${s}]`)));
/** いちばん多くを選ぶ選択肢 */
const chooseMost = (session: any) => {
  const { catalog, patterns } = waiting(session);
  const sizes = patterns.map((p) => catalog.effectSelections[p.effectSelectionRef!]?.selectedValues?.length ?? 0);
  submit(session, sizes.indexOf(Math.max(...sizes)));
};

describe("瞬殺", () => {
  it("墓地へ移した自分の兵士と、対象の兵士を書く", () => {
    const { session, log, names, foe } = start({ trumps: ["S7"], field: ["S5", "H4"] }, { field: ["C9"] });
    act(session, { action: "action.instantKill", target: foe.field[0].unitId });
    chooseMost(session);
    settle(session);
    expect(lines(log.both, "DEFEATED", "RESOLVE", "COST")).toEqual([
      `[DEFEATED] ${names.me} の 一般兵 ♠5 が墓地へ送られました`,
      `[DEFEATED] ${names.me} の 一般兵 ♡4 が墓地へ送られました`,
      `[DEFEATED] ${names.foe} の 一般兵 ♣9 が墓地へ送られました`,
      `[RESOLVE] 「瞬殺」が解決されました (発動者: ${names.me}、対象: ${names.foe} の 一般兵 ♣9)`,
    ]);
  });

  it("サイズの合計が足りなければ、対象を墓地へ移せなかったことを書く。自分の兵士は墓地へ行ったので「効果を発揮せず」とは書かない", () => {
    const { session, log, names, foe } = start({ trumps: ["S7"], field: ["S5", "H3"] }, { field: ["C9"] });
    act(session, { action: "action.instantKill", target: foe.field[0].unitId });
    chooseMost(session);
    settle(session);
    expect(foe.field).toHaveLength(1);
    for (const l of [log.both, log.p1, log.p2]) expect(lines(l, "DEFEATED", "RESOLVE")).toEqual([
      `[DEFEATED] ${names.me} の 一般兵 ♠5 が墓地へ送られました`,
      `[DEFEATED] ${names.me} の 一般兵 ♡3 が墓地へ送られました`,
      `[RESOLVE] 「瞬殺」はサイズの合計が足りず、対象を墓地へ移せずに解決されました (発動者: ${names.me}、対象: ${names.foe} の 一般兵 ♣9)`,
    ]);
    expect(log.flashes.map((f) => [f.detailBadge, f.mainText, f.subText])).toContainEqual(["不発", `${names.me}「瞬殺」`, "サイズの合計が足りず、対象を墓地へ移せずに解決されました"]);
  });

  it("自分の場に兵士がいなければ、理由を書く", () => {
    const { session, log, names, foe } = start({ trumps: ["S7"] }, { field: ["C9"] });
    act(session, { action: "action.instantKill", target: foe.field[0].unitId });
    settle(session);
    expect(lines(log.both, "RESOLVE")).toEqual([`[RESOLVE] 「瞬殺」は発動者の兵士がいないため、効果を発揮せずに解決されました (発動者: ${names.me}、対象: ${names.foe} の 一般兵 ♣9)`]);
  });
});

describe("ファントム", () => {
  it("ファントムリバース：払ったキーユニットと、何になったかを書く", () => {
    const { session, log, names } = start({ trumps: ["H7"], field: ["-S5"] });
    act(session, { action: "action.phantomReverse" });
    passAll(session);
    for (const l of [log.both, log.p1, log.p2]) expect(lines(l, "COST", "STATE", "RESOLVE")).toEqual([
      `[COST] ${names.me} がコストを支払いました: キーユニット 防壁① をdrive`,
      `[STATE] ${names.me} の 防壁① が charge → drive に切り替わりました`,
      `[STATE] ${names.me} の 防壁① が 一般兵 ♠5 になりました`,
      `[STATE] ${names.me} の 一般兵 ♠5 が drive → charge に切り替わりました`,
      `[RESOLVE] 「ファントムリバース」が解決されました (発動者: ${names.me})`,
    ]);
  });

  it("幻影：防壁になった兵士と、並べ替えたことを書く。どの並びにしたかは、相手にも2人用の記録にも書かない", () => {
    const { session, log, names, me, foeKey } = start({ trumps: ["H7"], field: ["S5", "-S8", "S6"] }, {}, (b) => {
      arm(b.me, "S6", "S9");
      b.me.field[0].state = "drive";
    });
    act(session, { action: "action.end" });
    chooseMost(session);
    const { patterns } = waiting(session);
    submit(session, patterns.length - 1);
    while (waiting(session).source.type === "EFFECT_RESOLUTION") submit(session, waiting(session).patterns.length - 1);
    expect(me.field).toHaveLength(4);
    for (const l of [log.both, log[foeKey]]) {
      expect(lines(l, "STATE").filter((m) => m.includes("なりました") || m.includes("並べ替え"))).toEqual([
        `[STATE] ${names.me} の 一般兵 ♠5 が 防壁 になりました`,
        `[STATE] ${names.me} の 装備兵 ♠6+♠9 が 防壁 2体 になりました`,
        `[STATE] ${names.me} が、場の防壁4体を並べ替えました`,
      ]);
      expect(l.join("\n")).not.toContain("♠8");
    }
    expect(lines(log.both, "RESOLVE")).toEqual([`[RESOLVE] 「幻影」が解決されました (発動者: ${names.me})`]);
  });

  it("幻影：何も選ばなければ、解決したことだけを書く（不発とは書かない）", () => {
    const { session, log, names } = start({ trumps: ["H7"], field: ["S5", "-S8", "-S6"] });
    act(session, { action: "action.end" });
    submit(session, 0);
    submit(session, 0);
    expect(lines(log.both, "STATE", "RESOLVE")).toEqual([`[RESOLVE] 「幻影」が解決されました (発動者: ${names.me})`]);
  });
});

describe("手札を捨てた", () => {
  const civilWar = (theirs: string[], mine: string[] = ["C9"]) => {
    const b = start({ trumps: ["C5"], field: ["-S6"], hand: mine }, { hand: theirs });
    play(b.session, b.me, "action.civilWar", ["C9"]);
    passAll(b.session);
    return b;
  };

  it("内乱：捨てた枚数を書く。札の名前は、捨てた本人にだけ全部見える。2人用の記録と相手には、墓地の一番上のほかは書かない", () => {
    const { log, names, myKey, foeKey } = civilWar(["H2", "H3", "H4"]);
    const line = (l: string[]) => lines(l, "STATE").filter((m) => m.includes("捨てました"));
    expect(line(log[foeKey])).toEqual([`[STATE] ${names.foe} が手札を2枚捨てました（♡2, ♡3）`]);
    for (const l of [log[myKey], log.both]) expect(line(l)).toEqual([`[STATE] ${names.foe} が手札を2枚捨てました`]);
    expect(log[myKey].join("\n")).not.toMatch(/♡[234]/);
  });

  it("暴動：だれに何点かを、暴動の名前で書く", () => {
    const { log, names, foe } = civilWar(["H2", "H3"]);
    expect(lines(log.both, "DAMAGE").map((m) => m.replace(/ \(残り.*/, ""))).toEqual([`[DAMAGE] 「暴動」で ${names.foe} に 4 ダメージ！`]);
    expect(foe.hand).toEqual([]);
  });

  it.each([
    ["相手の手札のほうが少ない", ["H2"], ["C9", "S2", "S3"], "対戦相手の手札のほうが少なく"],
    ["相手だけ手札がない", [], ["C9", "S2"], "対戦相手の手札のほうが少なく"],
    ["2人とも手札がない", [], ["C9"], "選べるものがなく"],
  ])("内乱が効果を発揮しなかった理由：%s", (_, theirs, mine, reason) => {
    const { log, names } = civilWar(theirs, mine);
    for (const l of [log.both, log.p1, log.p2]) {
      expect(lines(l, "RESOLVE")).toEqual([`[RESOLVE] 「内乱」は${reason}、効果を発揮せずに解決されました (発動者: ${names.me})`]);
    }
  });

  it("エンドの、7枚への調整", () => {
    const { session, log, names } = start({ hand: ["S2", "S3", "S4", "S5", "S6", "S8", "S9", "S10"] });
    act(session, { action: "action.end" });
    passAll(session);
    expect(lines(log.both, "STATE").filter((m) => m.includes("捨てました"))).toEqual([expect.stringContaining(`${names.me} が手札を1枚捨てました（`)]);
  });
});

describe("コストで捨てた手札で、相手の暴動が誘発する", () => {
  /** リクエストして、行動の番になるか、決着するまで進める。返すのは、コスト・ダメージ・解決の行（かっこの中は省く） */
  const pay = (mine: Side, request: (b: Board) => void, life?: number) => {
    const b = start({ trumps: ["S4", "-SA"], ...mine }, { trumps: ["C5", "SA"], field: ["C9"] }, ({ me }) => life && me.grave.push(...me.life.splice(life)));
    request(b);
    while (b.session.advance().type !== "FINISHED" && !isActionRequest(b.session)) submit(b.session, 0);
    const shown = (l: string[]) => lines(l, "COST", "DAMAGE", "RESOLVE").map((m) => m.replace(/ \([^()]*\)$/, ""));
    return { ...b, mine: shown(b.log[b.myKey]), theirs: shown(b.log[b.foeKey]), both: shown(b.log.both) };
  };
  const up = (b: Board) => play(b.session, b.me, "action.up", ["H3"], b.me.field[0].unitId);
  const twist = (b: Board) => play(b.session, b.me, "action.twist", ["D3"], b.foe.field[0].unitId);

  it("アップ：コストの行が先で、捨てた札の名前が出る。相手には、枚数だけが見える", () => {
    const { mine, theirs, both, names } = pay({ field: ["S5", "-D9"], hand: ["H3", "C6"] }, up);
    const rows = (discarded: string) => [
      `[COST] ${names.me} がコストを支払いました: 手札破棄: ${discarded} → 墓地`,
      `[DAMAGE] 「暴動」で ${names.me} に 2 ダメージ！`,
      "[RESOLVE] 「暴動」が解決されました",
    ];
    expect([mine, both, theirs]).toEqual([rows("♣6"), rows("♣6"), rows("1枚")]);
  });

  it("リクエストがステージに積まれて解決しても、コストの行は増えない", () => {
    const b = pay({ field: ["S5"], hand: ["H3", "C6"] }, up);
    expect(b.session.state.stage.requests).toHaveLength(1);
    passAll(b.session);
    for (const l of [b.log.both, b.log.p1, b.log.p2]) expect(lines(l, "COST")).toHaveLength(1);
  });

  it.each([1, 2])("ツイスト：ライフ%i枚で、暴動で決着しても、コストの行が出る", (life) => {
    const { session, mine, theirs, both, names } = pay({ field: ["S5"], hand: ["D3", "C6"] }, twist, life);
    expect(session.advance().type).toBe("FINISHED");
    for (const [l, discarded] of [[mine, "♣6"], [both, "♣6"], [theirs, "1枚"]] as const) expect(l).toEqual([
      `[COST] ${names.me} がコストを支払いました: 手札破棄: ${discarded} → 墓地`,
      `[DAMAGE] 「暴動」で ${names.me} に ${life} ダメージ！`,
      "[RESOLVE] 「暴動」が解決されました",
    ]);
  });

  it("魔術士召喚（BD）：防壁のドライブと、捨てた札を、1行に書く", () => {
    const { both, names } = pay({ field: ["-S5"], hand: ["JJoker", "C6"] }, (b) => act(b.session, { action: "action.summonMagician" }));
    expect(both).toEqual([
      `[COST] ${names.me} がコストを支払いました: 手札破棄: ♣6 → 墓地 / 防壁 1枚をdrive`,
      `[DAMAGE] 「暴動」で ${names.me} に 2 ダメージ！`,
      "[RESOLVE] 「暴動」が解決されました",
    ]);
  });
});

describe("リセット", () => {
  it("墓地へ移ったユニット、裏になった切札、捨てた手札、墓地へ移った♣8を書く。伏せた防壁と、もとから裏の切札の中身は書かない", () => {
    const { session, log, names, myKey } = start({ trumps: ["C8", "-S4"], field: ["S5"] }, { trumps: ["C9", "-SA"], field: ["-C6"], hand: ["H2", "H3"] });
    act(session, { action: "action.reset" });
    while (waiting(session).source.type === "ZONE_TOP_SELECTION") submit(session, 0);
    chooseMost(session);
    settle(session);
    expect(lines(log.both, "DEFEATED", "切札", "RESOLVE").sort()).toEqual([
      `[DEFEATED] ${names.me} の 一般兵 ♠5 が墓地へ送られました`,
      `[DEFEATED] ${names.foe} の 防壁① が墓地へ送られました`,
      `[切札] ${names.me} の リセット ♣8 が裏になりました`,
      `[切札] ${names.foe} の 要塞 ♣9 が裏になりました`,
      `[切札] ${names.me} の 裏切札 が墓地へ送られました`,
      `[RESOLVE] 「リセット」が解決されました (発動者: ${names.me})`,
    ].sort());
    expect(log[myKey].join("\n")).not.toMatch(/♠A|革命/);
  });
});
