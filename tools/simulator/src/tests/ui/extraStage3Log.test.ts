/** 切札 威圧・蘇生・防壁追加・喪失のアクションの記録が、本当に起きたことと合うか（#736） */
import { describe, expect, it } from "vitest";
import { act, Board, board, code, passAll, putUnit, refresh, setHand, settle, Side, submit, waiting } from "../rules-vnext/extraGame";
import { record } from "./gameLogSupport";

const start = (mine: Side, theirs: Side = {}, prepare: (b: Board) => void = () => {}) => {
  const b = board(mine, theirs);
  prepare(b);
  refresh(b.session);
  const names = { me: b.me.name, foe: b.foe.name };
  return { ...b, log: record(b.session), names };
};
const lines = (messages: string[], ...starts: string[]) => messages.filter((l) => starts.some((s) => l.startsWith(`[${s}]`)));

describe("即時のアクションのコストと、ライフの札の行き先", () => {
  it("防壁追加：払ったのは1点だけ。防壁になった札を、ダメージと書かない", () => {
    const { session, log, names } = start({ trumps: ["DA"] });
    act(session, { action: "action.putBulwark" });
    for (const l of [log.both, log.p1, log.p2]) {
      expect(lines(l, "COST", "DAMAGE", "RESOLVE")).toEqual([
        `[COST] ${names.me} がコストを支払いました: 1点ダメージ`,
        `[RESOLVE] 「防壁追加」が解決されました (発動者: ${names.me})`,
      ]);
    }
  });

  // 手札の札とライフの札は同時に墓地へ移り、払った人が一番上を選ぶ（もりくまの回答、2026-12-24）。記録を書くのは、選ぶ前
  it.each([["手札の札", 0], ["ライフの札", 1]])("クイック防壁設置：コストで捨てた札の名前は、相手に出さない（%sを、墓地の一番上に選ぶ）", (_, top) => {
    const { session, log, names, me, myKey, foeKey } = start({ trumps: ["DA"], hand: ["H3", "H4"] });
    const discard = me.hand.find((c: any) => code(c) === "H3").id, paidLife = me.life[0].id;
    act(session, { action: "action.quickSetBulwark", discard });
    expect(waiting(session).source.type).toBe("ZONE_TOP_SELECTION");
    expect([...log.both, ...log[foeKey], ...log.flashes.map((f) => JSON.stringify(f))].join()).not.toMatch(/[♠♡♥♢♦♣★]|c-[SHDCJ]/);
    submit(session, top);
    settle(session);
    expect(me.graveTopCardId).toBe([discard, paidLife][top]);
    const cost = (text: string) => [`[COST] ${names.me} がコストを支払いました: 手札破棄: ${text} → 墓地 / 1点ダメージ`];
    expect(lines(log[myKey], "COST", "DAMAGE")).toEqual(cost("♡3"));
    expect(lines(log[foeKey], "COST", "DAMAGE")).toEqual(cost("1枚"));
    expect(lines(log.both, "COST", "DAMAGE")).toEqual(cost("1枚"));
    expect(session.state.stage.history.at(-1).paidCostSummary).not.toMatch(/3/);
    // 防壁にした札は、伏せたまま。記録のどこにも、中身を書かない
    expect([...log.both, ...log[foeKey]].join()).not.toMatch(/♡|H-?[34]/);
  });
});

describe("何も起きなかったときは、理由を書く", () => {
  it.each<[string, string, string, Side, Side]>([
    ["サイズ10以下の兵士がいない威圧", "action.intimidate", "「威圧」は当てはまるものがなく", { trumps: ["S4"] }, { field: ["CK", "-C2"] }],
    ["手札が足りないクイック防壁設置", "action.quickSetBulwark", "「クイック防壁設置」は選べるものがなく", { trumps: ["DA"], hand: ["H3"] }, {}],
    ["墓地に♠がない蘇生", "action.resurrection", "「蘇生」は選べるものがなく", { trumps: ["S5"], field: ["-H2"] }, {}],
  ])("%s", (_, action, text, mine, theirs) => {
    const { session, log, names } = start(mine, theirs, ({ me }) => {
      const spades = me.life.filter((c: any) => c.suit === "S");
      me.life = [...me.life.filter((c: any) => c.suit !== "S"), ...spades]; // コスト L で♠を落とさない
      me.life.push(...me.grave.splice(0));
      me.graveTopCardId = undefined;
    });
    act(session, { action });
    passAll(session);
    expect(lines(log.both, "RESOLVE")).toEqual([`[RESOLVE] ${text}、効果を発揮せずに解決されました (発動者: ${names.me})`]);
  });

  it("起きたときは、ふつうに書く。威圧で墓地へ移った兵士は、両者とも1体ずつ出る", () => {
    const { session, log, names } = start({ trumps: ["S4"], field: ["H3"] }, { field: ["C5", "C6"] });
    act(session, { action: "action.intimidate" });
    passAll(session);
    expect(lines(log.both, "DEFEATED", "RESOLVE")).toEqual([
      ...[[names.me, "♡3"], [names.foe, "♣5"], [names.foe, "♣6"]].map(([n, card]) => `[DEFEATED] ${n} の 一般兵 ${card} が墓地へ送られました`),
      `[RESOLVE] 「威圧」が解決されました (発動者: ${names.me})`,
    ]);
  });
});

describe("喪失：チャージで向きが変わらなかったことを書く", () => {
  const end = (mine: string[], theirs: string[], state: string) => {
    const g = start({ trumps: mine }, { trumps: theirs, field: ["C5", "-C6"] }, ({ foe }) => foe.field.forEach((u: any) => (u.state = state)));
    act(g.session, { action: "action.end" });
    passAll(g.session);
    return { ...g, shown: lines(g.log.both, "切札", "CHARGE") };
  };

  it("止めた切札を、持ち主と一緒に書く。「復帰しました」とは書かない", () => {
    const { shown, names } = end(["D5"], ["D5"], "drive");
    expect(shown).toEqual([`[切札] ${names.me} の 喪失、${names.foe} の 喪失 が、「チャージ」で ${names.foe} のキャラクターがチャージ状態になるのを止めました`]);
  });

  it("もとからチャージ状態なら、止めたとは書かない。喪失が裏なら、いつもの文", () => {
    expect(end(["D5"], [], "charge").shown).toEqual([]);
    const { shown, names } = end(["-D5"], [], "drive");
    expect(shown).toEqual([`[CHARGE] ${names.foe} のユニット 2体が CHARGE (縦向き) に復帰しました`]);
  });
});

it("虚脱：伏せた防壁を選んでも、解決するまで、相手の札の名前が記録に出ない", () => {
  const { session, log, names, foe, foeKey } = start({ trumps: ["D5"], hand: ["D7"] }, {}, (b) => {
    setHand(b.foe, []);
    putUnit(b.foe, "-C8").state = "drive";
  });
  act(session, { action: "action.lethargy", target: `hidden-${foeKey}-field-0` });
  settle(session);
  expect(foe.field).toEqual([]);
  expect(lines(log.both, "DEFEATED", "RESOLVE")).toEqual([
    `[DEFEATED] ${names.foe} の 防壁① が墓地へ送られました`,
    `[RESOLVE] 「虚脱」が解決されました (発動者: ${names.me}、対象: ${names.foe} の 防壁①)`,
  ]);
});
