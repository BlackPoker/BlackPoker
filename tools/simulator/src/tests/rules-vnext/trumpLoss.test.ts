/**
 * 切札 喪失の能力（#736）。
 *
 * 公式の文は tools/actionlist/original/act-frame.yaml の「切札♢5 喪失」：
 * 「全てのプレイヤーはチャージアクションの効果でキャラクターをチャージ状態にすることができない。」
 * 止めるのがチャージアクションの効果だけなことは、もりくまの回答 Q-014（docs/work7a_extra_frame_rule_questions.md）。
 */
import { describe, expect, it } from "vitest";
import { act, Board, board, passAll, play, refresh, resolved, settle, submit, waiting } from "./extraGame";

const FIELD = ["C5", "-C6"];
const start = (mine: string[], theirs: string[], hand: string[] = []): Board => {
  const b = board({ trumps: mine, field: ["H5"], hand }, { trumps: theirs, field: FIELD });
  for (const unit of [...b.me.field, ...b.foe.field]) unit.state = "drive";
  refresh(b.session);
  return b;
};
const states = (player: any) => player.field.map((u: any) => u.state);
/** 自分のターンを終えて、相手のターンのチャージとドローを行う */
const endTurn = ({ session }: Board) => {
  act(session, { action: "action.end" });
  passAll(session);
};

describe("喪失：全てのプレイヤーは、チャージアクションの効果でキャラクターをチャージ状態にすることができない", () => {
  it.each([
    ["相手（チャージする人の対戦相手）が表", ["D5"], []],
    ["チャージする本人が表", [], ["D5"]],
    ["両者が表", ["D5"], ["D5"]],
  ])("%s：チャージは解決するが、ドライブ状態のまま。ドローはふつうに誘発する", (_, mine, theirs) => {
    const b = start(mine, theirs);
    const { session, foe, foeKey } = b;
    const hand = foe.hand.length;
    const before = resolved(session, "action.charge").length;
    endTurn(b);
    expect(session.state.turnPlayer).toBe(foeKey);
    expect(states(foe)).toEqual(["drive", "drive"]);
    expect(resolved(session, "action.charge")).toHaveLength(before + 1);
    expect(foe.hand).toHaveLength(hand + 2);
  });

  it("裏なら止めない。ほかの切札が表でも止めない", () => {
    const b = start(["-D5", "SA"], ["-D5", "S4"]);
    endTurn(b);
    expect(states(b.foe)).toEqual(["charge", "charge"]);
  });

  it.each(["裏になった", "墓地へ移った"])("ターンを終える前に喪失が%sら、止めない", (how) => {
    const b = start(["D5"], [], ["DQ", "H7"]);
    const { session, me } = b;
    if (how === "裏になった") {
      play(session, me, "action.close", ["DQ"], me.trumps[0].unitId);
      passAll(session);
    } else {
      me.grave.push(...me.trumps.pop().cards);
      refresh(session);
    }
    endTurn(b);
    expect(states(b.foe)).toEqual(["charge", "charge"]);
  });

  it("エンドが解決した後、チャージの効果の前に裏になったら、止めない（効果のときの切札を見る）", () => {
    const b = start(["D5"], []);
    b.session.registry.onEvent((event) => {
      if (event.type === "actionResolved" && event.payload.actionId === "action.end") b.me.trumps[0].face = "down";
    });
    endTurn(b);
    expect(states(b.foe)).toEqual(["charge", "charge"]);
  });

  it("チャージアクションのほかは止めない：ツイストでチャージ状態にでき、召喚した兵士はチャージ状態で出る", () => {
    const { session, me } = board({ trumps: ["D5"], field: ["H5", "-H6"], hand: ["D7", "H8", "C9"] }, { trumps: ["D5"] });
    me.field[0].state = "drive";
    refresh(session);
    play(session, me, "action.twist", ["D7"], me.field[0].unitId);
    passAll(session, (request) => {
      const index = request.catalog.effectSelections.findIndex((e) => e.selectedValues?.includes("charge"));
      return index < 0 ? 0 : request.patterns.findIndex((p) => p.effectSelectionRef === index);
    });
    expect(me.field[0].state).toBe("charge");

    submit(session, waiting(session).patterns.findIndex((p) => p.kind === "ACTION" && waiting(session).catalog.actions[p.actionSelectionRef!].actionId === "action.summonSoldier"));
    passAll(session);
    settle(session);
    expect(me.field.at(-1)).toMatchObject({ kind: "一般兵", state: "charge" });
  });
});
