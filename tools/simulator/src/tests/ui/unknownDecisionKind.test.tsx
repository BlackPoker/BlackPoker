import { describe, it, expect } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TestRenderer from "react-test-renderer";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { describeDecisionKind } from "../../ui/decision/decisionKinds";
import { MobileDecisionDock } from "../../ui/decision/MobileDecisionDock";
import { extraGame, waiting } from "../rules-vnext/extraGame";

/** 画面が知らない種類の判断（#719 の5）。エンジンの型にない種類を、わざと作る */
const unknown = (patterns: any[], catalog: object = {}) =>
  ({
    decisionId: "d1", stateVersion: 3, playerId: "p1", source: { type: "FUTURE_CHOICE", playerId: "p1" }, patterns,
    catalog: { actions: [], cardSelections: [], unitSelections: [], costPayments: [], targetSelections: [], effectSelections: [], orderSelections: [], ...catalog },
  }) as any;
const text = (element: any) => renderToStaticMarkup(element).replace(/<[^>]*>/g, "");

describe("画面が知らない種類の判断", () => {
  const effects = { effectSelections: [{ selectionType: "option", summary: "先にする" }, { selectionType: "option", summary: "後にする" }] };
  const request = unknown([{ patternId: "a", kind: "EFFECT", effectSelectionRef: 0 }, { patternId: "b", kind: "EFFECT", effectSelectionRef: 1 }], effects);

  it("「行動選択」とは出さず、知らない種類だと分かる文と、その種類の名前を出す", () => {
    const panel = text(<DecisionPanel request={request} onSubmit={() => {}} />);
    expect(panel).not.toContain("行動選択");
    expect(panel).toContain("この画面がまだ知らない種類");
    expect(panel).toContain("FUTURE_CHOICE");

    const dock = text(<MobileDecisionDock request={request} onOpenSheet={() => {}} onSubmit={() => {}} sheetMode="collapsed" />);
    expect(dock).not.toContain("行動を選ぶ");
    expect(dock).toContain("知らない種類の判断");
    expect(dock).toContain("FUTURE_CHOICE");
    // スマートフォンで下から開く画面の見出し。選択肢を選ぶ判断なので、自動で開く（CoreBattlePlaytest）
    expect(describeDecisionKind(request)).toMatchObject({ layout: "choice", sheetTitle: "知らない種類の判断" });
  });

  it("選択肢は並び、選んで決定できる（対戦は止まらない）", () => {
    const sent: any[] = [];
    let renderer: any;
    TestRenderer.act(() => void (renderer = TestRenderer.create((<DecisionPanel request={request} onSubmit={(r) => sent.push(r)} />) as any)));
    const press = (label: string) => TestRenderer.act(() => renderer.root.findAll((n: any) => n.type === "button" && JSON.stringify(textOf(n)).includes(label))[0].props.onClick());
    press("後にする");
    press("決定して解決する");
    expect(sent).toEqual([{ decisionId: "d1", stateVersion: 3, selectedPatternRef: 1 }]);
  });

  it("アクションの一覧が来たときも、見出しは「行動選択」にならない", () => {
    const real = waiting(extraGame(1));
    const shown = text(<DecisionPanel request={{ ...real, source: { type: "FUTURE_CHOICE", playerId: real.playerId } } as any} onSubmit={() => {}} />);
    expect(shown).not.toContain("行動選択");
    expect(shown).toContain("この画面がまだ知らない種類");
    expect(shown).toContain("アタック");
    expect(text(<DecisionPanel request={real} onSubmit={() => {}} />)).toContain("の行動選択");
  });
});

function textOf(node: any): string {
  return typeof node === "string" ? node : node.children.map(textOf).join("");
}
