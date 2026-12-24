/** 援軍（#757）の、札を選ぶ画面と、切札の詳細と、再生の文 */
import { readFileSync } from "node:fs";
import React from "react";
import TestRenderer from "react-test-renderer";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { act, board, codes, extraRules, fieldOf, refresh, submit, takeCard, waiting } from "../rules-vnext/extraGame";
import { passToChoice } from "../rules-vnext/extraPairs";
import { describeReplayedDecision } from "../../ui/replay/replayedDecisionLabel";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { describeTrump } from "../../ui/game/TrumpPresenter";

const official = parse(readFileSync(new URL("../../../../actionlist/original/act-frame.yaml", import.meta.url), "utf8"));
const officialAct: any = official.actList.flatMap((entry: any) => entry.acts ?? []).find((a: any) => a.actId === "summonReinforcement");
const officialTrump: any = official.trumpList.flatMap((entry: any) => entry.trumps ?? []).find((t: any) => t.trumpId === "h2");

const textOf = (node: any): string => (typeof node === "string" ? node : (node.children ?? []).map(textOf).join(""));
const start = () => {
  const b = board({ trumps: ["H2"], field: ["-S5"] });
  b.me.life.unshift(...["C2", "C3", "C4", "C5"].map((c) => takeCard(b.me, c)));
  refresh(b.session);
  act(b.session, { action: "action.summonReinforcement" });
  passToChoice(b.session);
  return b;
};

describe("援軍の、札を選ぶ画面", () => {
  it("どこから何枚を見て、選ぶとどうなるか、相手に見えないことが分かる。見た2枚だけが並び、選んだ札が場に出る", () => {
    const { session, me } = start();
    const sent: number[] = [];
    let screen!: TestRenderer.ReactTestRenderer;
    TestRenderer.act(() => { screen = TestRenderer.create(<DecisionPanel request={waiting(session)} onSubmit={(r) => sent.push(r.selectedPatternRef!)} />); });
    const part = (id: string) => screen.root.findAll((n) => n.type === "div" && n.props["data-testid"] === id).map(textOf)[0];
    const buttons = () => screen.root.findAllByType("button");
    expect(part("effect-choice-what")).toBe("ライフの一番上から見た2枚から、場に出すカードを1枚選びます。見たカードは、相手には見えません。");
    const cards = buttons().map(textOf).filter((n) => n.startsWith("✓"));
    expect(cards).toEqual([expect.stringMatching(/♣3/), expect.stringMatching(/♣4/)]);
    TestRenderer.act(() => buttons().find((n) => textOf(n) === cards[1])!.props.onClick());
    TestRenderer.act(() => buttons().find((n) => textOf(n).includes("決定して解決する"))!.props.onClick());
    submit(session, sent[0]);
    expect([fieldOf(me), codes(me.life).at(-1)]).toEqual([["S5", "C4"], "C3"]);
  });

  it("再生の「直前の判断」は、選んだ人の視点でだけ札の名前を出す", () => {
    const { session, myKey, foeKey } = start();
    const executed: any = { entry: { response: { selectedPatternRef: 0 } }, request: waiting(session) };
    expect(describeReplayedDecision(executed, myKey)).toMatch(/♣3|♧3/);
    expect(describeReplayedDecision(executed, foeKey)).not.toMatch(/[♣♧]/);
  });
});

describe("詳細の文", () => {
  const same = (s: string) => s.replace(/\\n|\s/g, "");

  it("名前・よみがな・コスト・能力は、公式の文（act-frame.yaml）と同じ", () => {
    const mine: any = extraRules.actions.find((a) => a.id === "action.summonReinforcement");
    const shown = same(JSON.stringify(describeTrump(board({ trumps: ["H2"] }).me.trumps[0])));
    expect([mine.name, mine.ruby, mine.cost]).toEqual([officialAct.actName, officialAct.ruby, officialAct.actCost]);
    expect([same(officialTrump.trumpAbility), shown.includes(officialTrump.trumpName), shown.includes(same(mine.text.effect))]).toEqual(["なし", true, true]);
  });

  it("効果の文は、公式の文が #674 で変わるのを待っている。それまでは、#674 の文案を書く", () => {
    const mine: any = extraRules.actions.find((a) => a.id === "action.summonReinforcement");
    // 公式の文が変わったら、この1行が落ちる。そのときは、reinforcement.yaml の文を公式の文に合わせ、上の試験で同じかを見る
    expect(officialAct.actEffect).toBe("ライフの一番上から2枚カードをめくり1枚を兵士としてチャージ状態で場に出し、もう1枚をライフの一番下に移す。");
    expect(mine.text.effect).toBe("自分のライフの一番上からカードを2枚確認し、その中から1枚を選んで兵士として表向きかつチャージ状態で自分の場に出す。残る1枚を自分のライフの一番下に裏向きで移す。確認したカードの内容は自分のみが確認できる（場に出したカードには通常の公開レベルを適用する）。");
  });
});
