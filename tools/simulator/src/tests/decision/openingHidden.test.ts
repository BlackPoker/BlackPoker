/**
 * エクストラの始め方で、相手の伏せた兵士と切札の中身が、選ぶ人に渡るデータのどこにも出ないこと（#734。設計 2.3、公式の公開レベル）。
 * 画面の文字・属性・key は extraOpeningScreen.test.tsx で調べる。
 */
import { describe, expect, it } from "vitest";
import { GameSession } from "../../engine/session/GameSession";
import { SemanticFingerprintCalculator } from "../../engine/ai/SemanticFingerprintCalculator";
import { attempt, card, chooseCards, startWithFirst, submit, waiting, withMoreTrumps } from "../fixtures/extraOpening/extraMatch";
import { allCardIds, cardNamesIn, findLeaks, requestText, withOtherHiddenCards } from "./hiddenIdLeak";

const more = withMoreTrumps();
const game = (first: "p1" | "p2") =>
  startWithFirst(first, { ...more, ...chooseCards([card("S", "A"), card("H", "2")], [card("C", "9"), card("D", "3")]) });

/** seat が伏せたままにした切札を、seat のライフの札と入れ替えた写し。選択肢は作り直す */
function withUnopenedSwapped(session: GameSession, seat: "p1" | "p2"): GameSession {
  const copy = GameSession.fromSnapshot(JSON.parse(JSON.stringify(session.createSnapshot())), session.rulePackage);
  const { trumps, life } = copy.state.players[seat];
  const unopened = trumps.find((u: any) => u.face === "down");
  [unopened.cards[0], life[5]] = [life[5], unopened.cards[0]];
  copy.pendingDecision = undefined;
  return copy;
}

describe.each([["p1", "p2"], ["p2", "p1"]] as const)("先攻が %s", (first, second) => {
  it("先攻の選択・後攻の選択・1ターン目のどこでも、両方の席の観測と依頼に、見えない札の ID も名前も出ない", () => {
    const { session } = game(first);
    const known = allCardIds(session.state);
    for (const player of [first, second, first]) {
      const request = waiting(session.advance());
      expect(request.playerId).toBe(player);
      expect(findLeaks(session, request, known)).toEqual([]);
      expect(cardNamesIn(session, request)).toEqual([]);
      if (request.source.type === "SETUP_SELECTION") submit(session, 0);
    }
  });

  it("相手の伏せた兵士と切札を別の札に入れ替えても、選ぶ人に渡す依頼は1文字も変わらない", () => {
    // 先攻の選択：後攻の兵士も切札2枚も、まだ伏せてある
    const { session } = game(first);
    const { copy, swapped } = withOtherHiddenCards(session, first);
    expect(swapped).toEqual(expect.arrayContaining(session.state.players[second].trumps.map((u: any) => u.cards[0].id)));
    expect(swapped).toContain(session.state.players[second].field.find((u: any) => u.unitId.startsWith("soldier")).cards[0].id);
    copy.pendingDecision = undefined;
    expect(requestText(waiting(copy.advance()))).toBe(requestText(waiting(session.advance())));

    // 後攻の選択：先攻が伏せたままにした切札だけを入れ替える
    submit(session, 0);
    const other = withUnopenedSwapped(session, first);
    expect(requestText(waiting(other.advance()))).toBe(requestText(waiting(session.advance())));
  });

  it("選ぶ人に渡すものから作る指紋（観測・依頼・AI の入力）は、相手の伏せた切札を入れ替えても変わらない", () => {
    const { session } = game(first);
    submit(session, 0);
    const other = withUnopenedSwapped(session, first);
    const [a, b] = [session, other].map((s) => SemanticFingerprintCalculator.computeAll(s.state, undefined, waiting(s.advance())));
    expect([b.observation, b.decisionRequest, b.policyInput]).toEqual([a.observation, a.decisionRequest, a.policyInput]);
    expect(b.structural).not.toBe(a.structural); // 盤面の全部から作る指紋は変わる＝本当に入れ替わっている
  });

  it("対戦の記録と、間違った札を選んだときの文に、伏せた切札が出ない", () => {
    const { session } = game(first);
    submit(session, 0);
    submit(session, 0);
    const log = JSON.stringify(session.getMatchLog());
    for (const seat of [first, second]) {
      const secret = session.state.players[seat].trumps.find((u: any) => u.face === "down").cards[0].id;
      expect(log).not.toContain(secret);
    }
    const wrong = attempt({ ...more, ...chooseCards([card("S", "A"), card("H", "2")], [card("C", "9"), card("C", "9")]) });
    expect(wrong.setupNotice!.message).toMatch(/Player B/);
    expect(JSON.stringify([wrong.setupNotice, wrong.logs])).not.toMatch(/♥2|H-2|p1-c-H2|こだま/);
  });
});
