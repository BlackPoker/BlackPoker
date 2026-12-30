/** 墓地の一番上を選び直す画面（#738）と、誘発を処理する順番を選ぶ画面（#745） */
import React from "react";
import TestRenderer from "react-test-renderer";
import { describe, expect, it } from "vitest";
import { act, refresh, setGrave, submit, unitOf, waiting } from "../rules-vnext/extraGame";
import { choose, graveTop, pairBoard } from "../rules-vnext/extraPairs";
import { GameSession } from "../../engine/session/GameSession";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { MobileDecisionDock } from "../../ui/decision/MobileDecisionDock";
import { describeReplayedDecision } from "../../ui/replay/replayedDecisionLabel";

const DECIDE = "決定して解決する";
const textOf = (node: any): string => (typeof node === "string" ? node : (node.children ?? []).map(textOf).join(""));
const render = (element: React.ReactElement) => {
  let screen!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => { screen = TestRenderer.create(element); });
  return screen;
};
const open = (session: GameSession) => {
  const sent: number[] = [];
  const screen = render(<DecisionPanel request={waiting(session)} onSubmit={(r) => sent.push(r.selectedPatternRef!)} />);
  const buttons = () => screen.root.findAllByType("button");
  return {
    sent,
    text: () => textOf(screen.root),
    names: () => buttons().map(textOf).filter((n) => n.startsWith("✓")).map((n) => n.slice(1)),
    click: (text: string) => TestRenderer.act(() => buttons().find((b) => textOf(b).includes(text))!.props.onClick()),
  };
};
/** リアニメーターを転生召喚の対象にして、墓地の card を場に出す */
const reincarnate = (target: string, field: string[], grave: string[], card: string) => {
  const b = pairBoard({ field });
  setGrave(b.me, ...grave);
  refresh(b.session);
  act(b.session, { action: "action.reincarnationSummon", target: unitOf(b.me, target).unitId });
  choose(b.session, card);
  return b;
};

describe("墓地の一番上を選び直す画面", () => {
  const start = () => reincarnate("S4", ["SJ+H5", "S4"], ["S9", "HK", "C7"], "HK");

  it("取り出した後に選び直せることが分かる。初めは今の一番上が選んであり、そのまま決められる", () => {
    const { session, me } = start();
    const screen = open(session);
    expect(screen.text()).toContain("墓地TOPを選択");
    expect(screen.text()).toContain("カードを取り出したので、残りから一番上を選び直せます");
    expect(screen.names()).toEqual([expect.stringMatching(/♠4\]（今のまま）$/), expect.stringMatching(/♠9\]$/), expect.stringMatching(/♣7\]$/)]);
    screen.click(DECIDE);
    submit(session, screen.sent[0]);
    expect(graveTop(me)).toBe("S4");
  });

  it("ほかの札を選んで、決められる", () => {
    const { session, me } = start();
    const screen = open(session);
    screen.click("♣7");
    screen.click(DECIDE);
    submit(session, screen.sent[0]);
    expect(graveTop(me)).toBe("C7");
  });
});

describe("誘発を処理する順番を選ぶ画面", () => {
  const start = () => {
    const b = reincarnate("H5", ["SJ+H5"], ["C7"], "C7");
    submit(b.session, 0); // 2枚が墓地へ移ったので、その一番上
    submit(b.session, 0); // 1枚取り出したので、残りの一番上
    return b;
  };

  it("だれが、何を選ぶかと、アクションの名前が出る。選ぶまで決められない", () => {
    const { session, myKey } = start();
    const screen = open(session);
    expect(screen.text()).toContain(`${myKey === "p1" ? "Player A" : "Player B"} の誘発の順番を選択`);
    expect(screen.names()).toEqual(["世代交代", "リアニメーター再生"]);
    expect(screen.text()).not.toMatch(/req-|UNKNOWN|対象ユニット|盤面をタップ|選択中/);
    screen.click("リアニメーター再生");
    screen.click(DECIDE);
    expect(screen.sent).toEqual([1]);
  });

  it("スマートフォンの下の帯にも、何の選択かが出る", () => {
    const { session } = start();
    const dock = render(<MobileDecisionDock request={waiting(session)} onOpenSheet={() => {}} {...({} as any)} />);
    expect(textOf(dock.root)).toContain("誘発の順番");
  });

  it("再生の画面では、選んだ人の視点だけに、選んだアクションの名前が出る", () => {
    const { session, myKey, foeKey } = start();
    const request = waiting(session);
    const executed: any = { request, entry: { response: { selectedPatternRef: 1 } } };
    expect([describeReplayedDecision(executed, myKey), describeReplayedDecision(executed, foeKey)]).toEqual(["リアニメーター再生", "誘発の順番"]);
  });
});
