/** 兵士が能力を持つ切札の、盤面・選ぶ画面・詳細（#739） */
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TestRenderer from "react-test-renderer";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { board, extraRules, findPattern, refresh, takeCard, waiting } from "../rules-vnext/extraGame";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { describeEmptyChoice } from "../../engine/session/playtest/EmptyChoice";
import { GameSession } from "../../engine/session/GameSession";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { PlayerBoard } from "../../ui/game/PlayerBoard";
import { PlayerObservationPresenter } from "../../ui/game/PlayerObservationPresenter";
import { describeTrump } from "../../ui/game/TrumpPresenter";
import { UnitCard } from "../../ui/game/UnitCard";

const official = parse(readFileSync(new URL("../../../../actionlist/original/act-frame.yaml", import.meta.url), "utf8"));
const officialActs: any[] = official.actList.flatMap((entry: any) => entry.acts ?? []);
const officialTrumps: any[] = official.trumpList.flatMap((entry: any) => entry.trumps ?? []);

const TRUMPS = [
  ["S2", "slash", "quickSoldierSummonS"],
  ["H3", "allure", "quickSoldierSummonH"],
  ["D3", "negotiate", "quickSoldierSummonD"],
  ["C4", "switch", "quickSoldierSummonC"],
] as const;

const plain = (element: React.ReactElement) => renderToStaticMarkup(element).replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const observe = (session: GameSession, viewer: string) => ObservationFactory.createObservation(session.state, viewer, { components: extraRules.components });

/** owner の盤面を、viewer が見たときの文 */
function boardText(session: GameSession, viewer: string, owner: string): string {
  const viewModel = PlayerObservationPresenter.buildPlayerViewModel(owner, observe(session, viewer), session.state, viewer as any);
  return plain(<PlayerBoard playerKey={owner} viewModel={viewModel} />);
}

describe("盤面", () => {
  it.each(TRUMPS)("切札 %s：能力を持つ兵士に、その名前が出る。相手から見ても同じ。ほかの兵士と防壁には出ない", (trump) => {
    const suit = trump[0];
    const { session, myKey, foeKey } = board({ trumps: [trump], field: [`${suit}5`, suit === "H" ? "C6" : "H6", `-${suit}9`] }, { field: [`${suit}8`] });
    const label = officialTrumps.find((t) => t.trumpId === trump.toLowerCase()).trumpName;
    for (const viewer of [myKey, foeKey]) {
      // PC の幅とスマホの幅の、両方の表示に1回ずつ
      expect(boardText(session, viewer, myKey).split(`<${label}>`)).toHaveLength(3);
      expect(boardText(session, viewer, foeKey)).not.toContain(`<${label}>`);
    }
  });

  it("裏切札のときは、持ち主の画面にも出ない。2枚が表なら、それぞれのスートの兵士に、それぞれの名前が出る", () => {
    const { session, myKey, foeKey } = board({ trumps: ["-S2"], field: ["S5"] });
    for (const viewer of [myKey, foeKey]) expect(boardText(session, viewer, myKey)).not.toContain("<スラッシュ>");
    const { session: open, me, myKey: key } = board({ trumps: ["S2", "H3"], field: ["S5", "H6"] });
    expect(observe(open, key).players.find((p) => p.playerId === key)!.field.map((u) => u.grantedLabels)).toEqual([["スラッシュ"], ["誘惑"]]);
    expect(me.field.every((u: any) => u.grantedLabels === undefined)).toBe(true); // 盤面には書き足さない
  });

  it("兵士の詳細に、持っている能力が出る", () => {
    const { session, myKey } = board({ trumps: ["S2"], field: ["S5"] });
    const [unit] = observe(session, myKey).players.find((p) => p.playerId === myKey)!.field;
    const renderer = TestRenderer.create(<UnitCard unit={unit} />);
    TestRenderer.act(() => renderer.root.findByProps({ "data-testid": `unit-card-${unit.unitId}` }).props.onClick());
    expect(JSON.stringify(renderer.root.findByProps({ "data-testid": "unit-detail-granted-labels" }).children.length)).toBe("2");
  });
});

describe("選ぶ画面", () => {
  const panel = (session: GameSession, action: string, chooseCost: boolean) => {
    const request = waiting(session);
    const p = request.patterns[findPattern(request, { action })];
    return plain(<DecisionPanel request={request} onSubmit={() => {}} initialActionRef={p.actionSelectionRef} initialCostRef={chooseCost ? p.costPaymentRef : undefined} />);
  };

  it("キーユニットは、札で見分けられる。コストを払うことも書く", () => {
    const { session, me } = board({ trumps: ["S2"], field: ["S5", "S7", "SK"] }, { field: ["C6"] });
    me.field[1].cards.push(takeCard(me, "S8"));
    Object.assign(me.field[1], { componentId: "character.armedSoldier", kind: "装備兵" });
    refresh(session);
    const shown = panel(session, "action.slash", false);
    expect(shown).toMatch(/スラッシュ\[quick\]兵士起因 Cost: C|スラッシュ.*兵士起因.*Cost: C/);
    expect(shown).toContain("3. キーユニット（ドライブしてコストを払う）[要選択]");
    expect(shown).toContain("キーユニットを選択してください");
    for (const name of ["一般兵 ♠5", "装備兵 ♠7+♠8", "英雄 ♠K"]) expect(shown).toContain(`キーユニット ${name} をドライブ`);
  });

  it("対象は、だれのどのユニットか分かる。伏せた防壁の中身は出ない", () => {
    const { session, me, foe } = board({ trumps: ["D3"], field: ["D5", "-H2"] }, { field: ["C6", "-C8"] });
    refresh(session);
    const shown = panel(session, "action.negotiate", true);
    expect(shown).toContain("4. 対象（ターゲット）");
    for (const name of [`${me.name} の 一般兵`, `${me.name} の 防壁①`, `${foe.name} の 一般兵`, `${foe.name} の 防壁①`]) expect(shown).toContain(name);
    expect(shown).not.toMatch(/♣8|C-?8/);
  });

  it("手札が0枚のスイッチ：選べるカードがないと知らせる。キーユニットは戻るので「コストだけを払います」とは書かない", () => {
    const notice = (hand: string[]) => { const { session, myKey } = board({ trumps: ["C4"], field: ["C5"], hand }); return describeEmptyChoice("action.switch", session.state, myKey); };
    expect([notice([]), notice(["H9"])]).toEqual(["手札に、選べるカードがありません。", undefined]);
  });

  it("キーユニットのないアクションの見出しは、変わらない", () => {
    const { session } = board({ trumps: ["S2"], hand: ["S7", "H5", "H6"] });
    expect(panel(session, "action.quickSoldierSummonS", false)).toContain("3. コスト支払い");
  });
});

describe("切札の詳細に、公式の文が出る", () => {
  it.each(TRUMPS)("%s", (trump, ...acts) => {
    const { session, myKey } = board({ trumps: [trump] });
    const { name, rules } = describeTrump(observe(session, myKey).players.find((p) => p.playerId === myKey)!.trumps[0]);
    const { trumpName, trumpAbility } = officialTrumps.find((t) => t.trumpId === trump.toLowerCase());
    expect(name).toBe(trumpName);
    expect(rules.map((r) => [r.name, r.text])).toEqual([
      [trumpName, trumpAbility.trim()],
      ...acts.map((id) => { const a = officialActs.find((x) => x.actId === id); return [a.actName, a.actEffect]; }),
    ]);
  });
});
