/** 追撃（#757）の、アタッカーを選ぶ画面と、ステージの欄と、切札の詳細 */
import { readFileSync } from "node:fs";
import React from "react";
import TestRenderer from "react-test-renderer";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { act, board, extraRules, waiting } from "../rules-vnext/extraGame";
import { passToChoice } from "../rules-vnext/extraPairs";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { StagePanel } from "../../ui/game/StagePanel";
import { describeTrump } from "../../ui/game/TrumpPresenter";

const official = parse(readFileSync(new URL("../../../../actionlist/original/act-frame.yaml", import.meta.url), "utf8"));
const officialAct: any = official.actList.flatMap((entry: any) => entry.acts ?? []).find((a: any) => a.actId === "pursuit");
const officialTrump: any = official.trumpList.flatMap((entry: any) => entry.trumps ?? []).find((t: any) => t.trumpId === "h5");
const textOf = (node: any): string => (typeof node === "string" ? node : (node.children ?? []).map(textOf).join(""));
const render = (element: React.ReactElement) => {
  let view!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => { view = TestRenderer.create(element); });
  return view.root;
};
const start = (action: string) => {
  const b = board({ trumps: ["H5"], field: ["S5"] });
  act(b.session, { action });
  return b;
};

describe("追撃のアタックの画面", () => {
  it("ステージの欄に、コストなしのアタックが出る", () => {
    const { session } = start("action.pursuit");
    const shown = textOf(render(<StagePanel requests={session.state.stage.requests} />));
    expect([shown.includes("アタック"), shown.includes("Cost: なし"), shown.includes("追撃")]).toEqual([true, true, false]);
  });

  it("0体で決めるときの知らせに、「このターンはもう使えません」と書くのは、直接のアタックだけ。追撃のアタックは、1ターンに1回の分を使わない（#671）", () => {
    const warning = (action: string) => {
      const { session } = start(action);
      passToChoice(session);
      const root = render(<DecisionPanel request={waiting(session)} onSubmit={() => {}} />);
      return root.findAll((n) => n.type === "div" && n.props["data-testid"] === "empty-selection-warning").map(textOf).join("");
    };
    const common = "0体のまま決定すると、だれも選ばずに「アタック」を解決します。";
    expect([warning("action.attack"), warning("action.pursuit")]).toEqual([`${common}1ターンに1回までなので、このターンはもう使えません。`, common]);
  });
});

it("詳細の文（名前・よみがな・効果・能力）は、公式の文（act-frame.yaml）と同じ", () => {
  const same = (s: string) => s.replace(/\\n|\s/g, "");
  const mine: any = extraRules.actions.find((a) => a.id === "action.pursuit");
  const shown = same(JSON.stringify(describeTrump(board({ trumps: ["H5"] }).me.trumps[0])));
  expect([mine.name, mine.ruby, same(mine.text.effect), mine.cost]).toEqual([officialAct.actName, officialAct.ruby, same(officialAct.actEffect), officialAct.actCost]);
  expect([same(officialTrump.trumpAbility), shown.includes(officialTrump.trumpName), shown.includes(same(officialAct.actEffect))]).toEqual(["なし", true, true]);
});
