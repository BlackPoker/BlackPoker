/**
 * 革命と要塞の能力が、対戦の流れの中で働くこと（#734 段2の順6）。
 *
 * 公式の文は tools/actionlist/original/act-frame.yaml の「切札♠A 革命」「切札♣9 要塞」。
 * 反撃の回数と、要塞の「直前に」は、もりくまの回答 Q-011（docs/work7a_extra_frame_rule_questions.md）。
 */
import { describe, expect, it } from "vitest";
import { GameSession } from "../../engine/session/GameSession";
import { DecisionRequest } from "../../domain/decision/DecisionRequest";
import { act, clearField, extraGame, extraRules, passAll, putTrump, putUnit, refresh, setHand, submit, takeCard, Trumps, waiting } from "./extraGame";

const TURN_PLAYER = extraGame(1, { p1: [], p2: [] }).state.turnPlayer as "p1" | "p2";
const OTHER = TURN_PLAYER === "p1" ? "p2" : "p1";

interface Side { trumps?: string[]; field?: string[]; hand?: string[] }

/** 今の番の人（me）と相手（foe）の、切札・場・手札をそろえる */
function board(mine: Side, theirs: Side): { session: GameSession; me: any; foe: any } {
  const session = extraGame(1, { [TURN_PLAYER]: [], [OTHER]: [] } as unknown as Trumps);
  const set = (player: any, side: Side) => {
    clearField(player);
    for (const spec of side.trumps ?? []) putTrump(player, spec);
    for (const spec of side.field ?? []) putUnit(player, spec);
    setHand(player, side.hand ?? []);
  };
  const me = session.state.players[TURN_PLAYER];
  const foe = session.state.players[OTHER];
  set(me, mine);
  set(foe, theirs);
  refresh(session);
  return { session, me, foe };
}

/** 全員でアタックし、blocked 体の兵士を、1体ずつでブロックする */
const fight = (blocked: number) => (request: DecisionRequest) => {
  const { effectSelections } = request.catalog;
  if (request.source.type !== "EFFECT_RESOLUTION") return 0;
  const picks = request.patterns.map((p) => effectSelections[p.effectSelectionRef!]);
  if (picks.some((e) => e?.assignments)) {
    const index = picks.findIndex((e) => {
      const counts = (e?.assignments ?? []).map((a) => a.selectedUnitIds.length);
      return counts.every((n) => n <= 1) && counts.filter((n) => n === 1).length === blocked;
    });
    if (index < 0) throw new Error(`${blocked}体をブロックできない`);
    return index;
  }
  const sizes = picks.map((e) => e?.selectedValues?.length ?? 0);
  return sizes.indexOf(Math.max(...sizes));
};
const attack = (session: GameSession, blocked = 0) => {
  act(session, { action: "action.attack" });
  passAll(session, fight(blocked));
};
const resolved = (session: GameSession, id: string) => session.state.stage.history.filter((r: any) => r.actionId === id);
const code = (card: any) => `${card.suit}${card.rank}`;
const play = (session: GameSession, player: any, action: string, keys: string[], target?: string) => {
  const ids = keys.map((k) => player.hand.find((c: any) => code(c) === k).id);
  const request = waiting(session);
  const { catalog, patterns } = request;
  const index = patterns.findIndex((p) =>
    p.kind === "ACTION" && catalog.actions[p.actionSelectionRef!].actionId === action &&
    ids.every((id) => catalog.cardSelections[p.keyCardSelectionRef!]?.cardIds.includes(id)) &&
    (!target || catalog.targetSelections[p.targetSelectionRef!]?.targetUnitId === target));
  if (index < 0) throw new Error(`選べない: ${action} ${keys}`);
  submit(session, index);
};

describe("革命：サイズの大小を逆にし、ブロックされなかった兵士1体につき1枚引く", () => {
  it.each([
    ["今の番の人だけが表", ["SA"], []],
    ["相手だけが表", [], ["SA"]],
    ["両者が表でも、逆にするのは1回だけ", ["SA"], ["SA"]],
  ])("%s：小さい兵士が、大きい兵士に勝つ", (_, mine, theirs) => {
    const { session, me, foe } = board({ trumps: mine, field: ["H8"] }, { trumps: theirs, field: ["D3"] });
    attack(session, 1);
    expect(me.field).toHaveLength(0);
    expect(foe.field).toHaveLength(1);
  });

  it("どちらも裏なら、大きい兵士が勝つ", () => {
    const { session, me, foe } = board({ trumps: ["-SA"], field: ["H8"] }, { trumps: ["-SA"], field: ["D3"] });
    attack(session, 1);
    expect([me.field.length, foe.field.length]).toEqual([1, 0]);
  });

  it("ブロックされなかった兵士2体で、2枚引く。引くのは、革命が表の人の兵士の分だけ", () => {
    const { session, me, foe } = board({ trumps: ["SA"], field: ["H2", "H3"] }, { trumps: ["SA"] });
    const foeHand = foe.hand.length;
    attack(session);
    expect(me.hand).toHaveLength(2);
    expect(foe.hand).toHaveLength(foeHand);
    expect(resolved(session, "action.revolutionDraw")).toHaveLength(2);
  });
});

describe("反撃：ブロッカーとして墓地に移った防壁1体につき1回、アタッカーのオーナーに2点", () => {
  it("防壁2体なら、2点が2回", () => {
    const { session, me } = board({ field: ["H8", "D9"] }, { trumps: ["C9"], field: ["-H2", "-D3"] });
    const life = me.life.length;
    attack(session, 2);
    expect(resolved(session, "action.counterattack").map((r: any) => r.controller)).toEqual([OTHER, OTHER]);
    expect(me.life).toHaveLength(life - 4);
  });

  it("要塞が裏なら、誘発しない", () => {
    const { session, me } = board({ field: ["H8"] }, { trumps: ["-C9"], field: ["-H2"] });
    const life = me.life.length;
    attack(session, 1);
    expect(me.life).toHaveLength(life);
  });
});

describe("要塞：対戦相手の♠を含むアクションの効果を発揮する直前に、自分の場にキャラクターがいれば、その効果でダメージを受けない", () => {
  it("死の槍で、最後のキャラクターがライフに戻っても、ダメージを受けない（直前には、いたため）", () => {
    const { session, me, foe } = board({ hand: ["S5", "D2"] }, { trumps: ["C9"], field: ["H4"] });
    const life = foe.life.length;
    play(session, me, "action.deathLance", ["S5", "D2"], foe.field[0].unitId);
    passAll(session);
    expect(foe.field).toHaveLength(0);
    expect(foe.life).toHaveLength(life + 1);
  });

  it("途中で保存して戻しても、直前の判定のまま", () => {
    const { session, me, foe } = board({ hand: ["S5", "D2"] }, { trumps: ["C9"], field: ["H4"] });
    // 装備兵（サイズ6）にして、ライフに戻す順番を選ぶ所で止める
    foe.field[0].cards.push(takeCard(foe, "H2"));
    Object.assign(foe.field[0], { componentId: "character.armedSoldier", kind: "装備兵" });
    refresh(session);
    const life = foe.life.length;
    play(session, me, "action.deathLance", ["S5", "D2"], foe.field[0].unitId);
    while (waiting(session).source.type === "ACTION_REQUEST") submit(session, waiting(session).patterns.findIndex((p) => p.kind === "PASS"));
    const restored = GameSession.fromSnapshot(JSON.parse(JSON.stringify(session.createSnapshot())), extraRules);
    submit(restored, 0);
    expect(restored.state.players[OTHER].life).toHaveLength(life + 2);
  });

  it("場にキャラクターがいなければ、ダメージを受ける。要塞が裏でも受ける", () => {
    for (const theirs of [{ trumps: ["C9"] }, { trumps: ["-C9"], field: ["H4"] }]) {
      const { session, me, foe } = board({ hand: ["S5", "C2"] }, theirs);
      const life = foe.life.length;
      play(session, me, "action.throwing", ["S5", "C2"]);
      passAll(session);
      expect(foe.life).toHaveLength(life - 5);
    }
  });

  it("対戦相手のアクションでなければ防がない。自分の死の槍で、自分の兵士を戻したとき", () => {
    const { session, me } = board({ trumps: ["C9"], field: ["H4", "H6"], hand: ["S3", "D2"] }, {});
    const life = me.life.length;
    play(session, me, "action.deathLance", ["S3", "D2"], me.field[0].unitId);
    passAll(session);
    expect(me.life).toHaveLength(life + 1 - 3);
  });

  it("キーカードに♠のないアクションは防がない。相手の要塞の反撃は、墓地に移った防壁が♠でも受ける", () => {
    const { session, me } = board({ trumps: ["C9"], field: ["H8", "H3"] }, { trumps: ["C9"], field: ["-S2"] });
    const life = me.life.length;
    attack(session, 1);
    expect(me.life).toHaveLength(life - 2);
  });
});

describe("裏になった切札の能力は、すぐに消える。もう誘発している分は解決する", () => {
  it("ダメージ判定の前に、クローズで革命が裏になったら、逆にならず、引かない", () => {
    const { session, me, foe } = board({ trumps: ["SA"], field: ["H8"] }, { field: ["D3"], hand: ["DQ", "H2"] });
    act(session, { action: "action.attack" });
    // 相手は、アタックが解決した後のステージ（ブロック）に重ねて、クローズを使う
    const [trump] = me.trumps;
    let closed = false;
    for (let i = 0; i < 40 && !(closed && session.state.stage.requests.length === 0); i++) {
      const request = waiting(session);
      if (request.source.type !== "ACTION_REQUEST") {
        submit(session, fight(1)(request));
        continue;
      }
      const close = !closed && request.playerId === OTHER
        ? request.patterns.findIndex((p) => p.kind === "ACTION" && request.catalog.actions[p.actionSelectionRef!].actionId === "action.close") : -1;
      if (close >= 0) closed = true;
      submit(session, close >= 0 ? close : request.patterns.findIndex((p) => p.kind === "PASS"));
    }
    expect(trump.face).toBe("down");
    expect([me.field.length, foe.field.length]).toEqual([1, 0]);
    expect(resolved(session, "action.revolutionDraw")).toHaveLength(0);
  });

  it.each([
    ["革命ドロー", "action.revolutionDraw", { trumps: ["SA"], field: ["H2", "H3"] }, {}, 0],
    ["反撃", "action.counterattack", { field: ["H8", "D9"] }, { trumps: ["C9"], field: ["-H2", "-D3"] }, 2],
  ])("%s：2回誘発して、1回目が解決した時に切札が裏になっても、2回目も解決する", (_, id, mine, theirs, blocked) => {
    const { session, me, foe } = board(mine, theirs);
    const [trump] = [...me.trumps, ...foe.trumps];
    session.registry.onEvent((event) => {
      if (event.type === "actionResolved" && event.payload.actionId === id) trump.face = "down";
    });
    attack(session, blocked);
    expect(trump.face).toBe("down");
    expect(resolved(session, id)).toHaveLength(2);
  });
});
