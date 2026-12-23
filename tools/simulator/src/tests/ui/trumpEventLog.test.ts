import { describe, it, expect } from "vitest";
import { GameSession } from "../../engine/session/GameSession";
import { ViewerAwareGameEventFormatter } from "../../engine/session/playtest/ViewerAwareGameEventFormatter";
import { ActionFeedbackComposer } from "../../engine/session/playtest/ActionFeedbackComposer";
import { act, clearField, passAll, putTrump, putUnit, refresh, setHand, settle, submit } from "../rules-vnext/extraGame";
import { battle, game, record } from "./gameLogSupport";
import { withOtherHiddenCards } from "../decision/hiddenIdLeak";

const copy = (value: any) => JSON.parse(JSON.stringify(value));
const trumpLines = (lines: string[]) => lines.filter((l) => l.startsWith("[切札]"));

describe("切札の記録（#734 段2）", () => {
  it("クイックオープン：コストの2枚の名前は相手に出さず、表になった切札の名前は出す", () => {
    const { session, me, foe, mine, log, name } = game();
    setHand(mine, ["H2", "H3"]);
    refresh(session);
    act(session, { action: "action.quickOpen" });
    submit(session, 1); // ♡3 を墓地の一番上にする
    submit(session, 0); // 1枚目の切札（♠A）を表にする
    const cost = (lines: string[]) => lines.filter((l) => l.startsWith("[COST]"));
    expect(cost(log[me])).toEqual([`[COST] ${name[me]} がコストを支払いました: 手札破棄: ♡2, ♡3 → 墓地`]);
    expect(cost(log[foe])).toEqual([`[COST] ${name[me]} がコストを支払いました: 手札破棄: 2枚 → 墓地`]);
    expect(cost(log.both)).toEqual(cost(log[foe]));
    for (const lines of [log.both, log.p1, log.p2]) {
      expect(trumpLines(lines)).toEqual([`[切札] ${name[me]} の 革命 ♠A が表になりました`]);
      expect(lines.join("\n")).not.toContain("[カード公開]"); // 同じことを2回書かない
    }
  });

  it("コストが全部ステージに積まれるアクションでも、2枚以上なら、墓地の一番上の1枚だけ名前を出す", () => {
    const { session, me, foe, mine } = game();
    setHand(mine, ["H2", "H3"]);
    const before = copy(session.state), after = copy(session.state);
    const ids = mine.hand.map((c: any) => c.id);
    after.stage.requests = [{ id: "req-x", controller: me, selectedCostPayment: { discardedCardIds: ids } }];
    const line = (viewer: any) => ViewerAwareGameEventFormatter.formatStateTransition(before, after, viewer)[0].message;
    after.players[me].graveTopCardId = ids[1];
    expect(line(undefined)).toContain("手札破棄: 2枚 → 墓地（一番上は ♡3）");
    expect(line(me)).toContain("手札破棄: ♡2, ♡3 → 墓地");
    after.players[me].graveTopCardId = undefined; // どれを一番上にするか、まだ選んでいない
    for (const viewer of [undefined, foe]) expect(line(viewer)).toMatch(/手札破棄: 2枚 → 墓地$/);
  });

  it("メインオープンのコスト BBL も出る。ライフは二重に数えない", () => {
    const { session, mine, log, name, me } = game();
    clearField(mine);
    ["-C6", "-C7"].forEach((c) => putUnit(mine, c));
    refresh(session);
    act(session, { action: "action.open" });
    settle(session);
    expect(log.both).toContain(`[COST] ${name[me]} がコストを支払いました: 防壁 2枚をdrive / ライフ 1枚支払い`);
    expect(log.both.filter((l) => l.startsWith("[DAMAGE]"))).toEqual([]);
  });

  it("クローズ：相手の切札が裏になったことを、どの切札だったかと一緒に出す", () => {
    const { session, mine, theirs, foe, log, name } = game({ p1: ["C9"], p2: ["C9"] });
    setHand(mine, ["HQ", "H3"]);
    refresh(session);
    act(session, { action: "action.close", target: theirs.trumps[0].unitId });
    passAll(session);
    for (const lines of [log.both, log.p1, log.p2]) expect(trumpLines(lines)).toEqual([`[切札] ${name[foe]} の 要塞 ♣9 が裏になりました`]);
    const flash = ActionFeedbackComposer.compose(log.events);
    expect(flash.map((f) => `${f.mainText}${f.subText}`).join("\n")).toContain(`${name[foe]} の 要塞 ♣9 が裏になりました`);
  });

  it("切札破壊：墓地へ行った切札を出す", () => {
    const { session, mine, theirs, foe, log, name } = game({ p1: [], p2: [] });
    putTrump(theirs, "C9");
    setHand(mine, ["C9", "H3"]);
    refresh(session);
    act(session, { action: "action.trumpDestroy", target: theirs.trumps[0].unitId });
    passAll(session);
    for (const lines of [log.both, log.p1, log.p2]) expect(trumpLines(lines)).toEqual([`[切札] ${name[foe]} の 要塞 ♣9 が墓地へ送られました`]);
  });

  it("革命：判定が逆になったこと・差のダメージ・革命ドローと、要塞の反撃が、別々の行で出る", () => {
    const g = game({ p1: [], p2: [] });
    const { mine, theirs, me, foe, log, name } = g;
    putTrump(mine, "SA");
    putTrump(theirs, "C9");
    for (const p of [mine, theirs]) clearField(p);
    setHand(mine, []);
    setHand(theirs, []);
    const attackers = ["S7", "C8", "DK"].map((c) => putUnit(mine, c));
    const blockers = [undefined, putUnit(theirs, "-D4"), putUnit(theirs, "C3")];
    battle(g, attackers, blockers);
    for (const lines of [log.both, log.p1, log.p2]) {
      const text = lines.join("\n");
      expect(text).toContain(`[切札] ${name[me]} の 革命 で、判定が逆になりました（大きい方が墓地へ）。差の 10 点のダメージを ${name[me]} が受けます`);
      expect(text).toMatch(new RegExp(`\\[DRAW\\] 「革命ドロー」で ${name[me]} がライフから 1枚 ドローしました`));
      expect(text).toMatch(new RegExp(`\\[DAMAGE\\] 「反撃」で ${name[me]} に 2 ダメージ！`));
      expect(text).toContain(`[RESOLVE] 「反撃」が解決されました (発動者: ${name[foe]})`);
    }
  });

  it("革命がなければ、判定が逆になったとは書かない", () => {
    const g = game({ p1: ["-SA"], p2: ["-SA"] });
    for (const p of [g.mine, g.theirs]) clearField(p);
    battle(g, [putUnit(g.mine, "DK")], [putUnit(g.theirs, "C3")]);
    expect(g.log.both.join("\n")).toContain("サイズ比較: attacker 13 vs blockers 3");
    expect(trumpLines(g.log.both)).toEqual([]);
  });

  describe("要塞が防いだダメージ", () => {
    /** 投擲：対戦相手に♠の数字のダメージ */
    function throwing(trump?: string, field = ["C2"]) {
      const g = game({ p1: [], p2: [] });
      if (trump) putTrump(g.theirs, trump);
      clearField(g.theirs);
      field.forEach((c) => putUnit(g.theirs, c));
      setHand(g.mine, ["S5", "C5", "H3"]);
      refresh(g.session);
      act(g.session, { action: "action.throwing" });
      passAll(g.session);
      return g;
    }

    it("防いだら、どの切札が、どのアクションのダメージを防いだかを出す", () => {
      const { log, name, foe } = throwing("C9");
      for (const lines of [log.both, log.p1, log.p2]) {
        expect(trumpLines(lines)).toEqual([`[切札] ${name[foe]} の 要塞 が、「投擲」のダメージを防ぎました`]);
        expect(lines.join("\n")).not.toContain("[DAMAGE]");
      }
    });

    it("防いでいなければ出さない（切札がない、伏せてある、兵士も防壁もない）", () => {
      for (const { log } of [throwing(), throwing("-C9"), throwing("C9", [])]) {
        expect(trumpLines(log.both)).toEqual([]);
        expect(log.both.join("\n")).toMatch(/\[DAMAGE\] .* に 5 ダメージ/);
      }
    });

    it("ダメージのないアクションでは、♠のキーカードでも出さない", () => {
      const g = game({ p1: [], p2: [] });
      putTrump(g.theirs, "C9");
      setHand(g.mine, ["S5", "H3"]);
      refresh(g.session);
      act(g.session, { action: "action.down" });
      passAll(g.session);
      expect(g.log.both.join("\n")).toContain("「ダウン」が解決されました");
      expect(trumpLines(g.log.both)).toEqual([]);
    });
  });

  it("相手の見えない札を入れ替えても、見る人の記録は変わらない（両方の席と、2人で見る記録）", () => {
    for (const viewer of ["p1", "p2"] as const) {
      const play = (session: GameSession) => {
        const log = record(session);
        act(session, { action: "action.quickOpen" });
        submit(session, 0);
        submit(session, 0);
        return log[viewer].filter((l) => !l.includes("手札破棄")); // 自分のコストの名前は、自分にだけ出る
      };
      const { session, me, mine } = game();
      setHand(mine, ["H2", "H3"]);
      refresh(session);
      const { copy: other } = withOtherHiddenCards(session, viewer);
      if (viewer === me) expect(play(other)).toEqual(play(session));
      else {
        // 相手が表にした後の札は見えるので、伏せたまま残った札とコストの名前が出ないことを見る
        const lines = play(session).join("\n");
        expect(lines).not.toMatch(/要塞|♣9|♡2|♡3/);
      }
    }
  });
});
