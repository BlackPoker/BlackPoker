/** ブロックの割り当てが256通りを超えても、256通り以下のときと同じ画面で選べること（#734） */
import { describe, it, expect, vi } from "vitest";
import React from "react";
import TestRenderer from "react-test-renderer";
import { act, clearField, extraGame, putUnit, refresh, settle, submit, waiting } from "../rules-vnext/extraGame";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { BattleRelationPresenter } from "../../ui/game/BattleRelationPresenter";

/** attackers 体で全員アタックし、相手がブロックを決めるところ。相手の場は blockers（"-" は伏せた防壁） */
function blockScene(attackers: readonly string[], blockers: readonly string[]) {
  const session = extraGame(1, { p1: [], p2: [] });
  const me = session.state.turnPlayer, foe = me === "p1" ? "p2" : "p1";
  const [mine, theirs] = [session.state.players[me], session.state.players[foe]];
  clearField(mine);
  clearField(theirs);
  attackers.forEach((spec) => putUnit(mine, spec));
  const units = blockers.map((spec) => putUnit(theirs, spec));
  refresh(session);
  act(session, { action: "action.attack" });
  while (!waiting(session).blockAssignmentStream) {
    const { source, catalog, patterns } = waiting(session);
    const everyone = (p: (typeof patterns)[number]) => catalog.effectSelections[p.effectSelectionRef!]?.selectedValues?.length === attackers.filter((spec) => spec[0] !== "-").length;
    submit(session, source.type === "ACTION_REQUEST" ? patterns.findIndex((p) => p.kind === "PASS") : Math.max(0, patterns.findIndex(everyone)));
  }
  return { session, request: waiting(session), mine, theirs, units };
}
type Scene = ReturnType<typeof blockScene>;

const textOf = (node: any): string => (typeof node === "string" ? node : (Array.isArray(node) ? node : (node?.children ?? [])).map(textOf).join(""));
/** 操作パネル。withMap：対戦の画面のように、盤面の番号の表を渡す（渡さなければ、パネルが自分で作る） */
function openPanel({ session, request }: Scene, withMap = true) {
  const onSubmit = vi.fn(), onSelectionMarkersChange = vi.fn();
  const observation = ObservationFactory.createObservation(session.state, request.playerId, { components: session.rulePackage.components });
  const battleRelationMap = withMap ? BattleRelationPresenter.buildPresentationMap(session.state, observation) : undefined;
  let screen!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => {
    screen = TestRenderer.create(<DecisionPanel request={request} onSubmit={onSubmit} battleRelationMap={battleRelationMap} onSelectionMarkersChange={onSelectionMarkersChange} />);
  });
  const buttons = () => screen.root.findAll((n) => n.type === "button");
  /** アタッカーごとの、ブロッカーのボタン */
  const blockerButtons = () => buttons().filter((b) => /^✓/.test(textOf(b)));
  return {
    onSubmit, buttons, blockerButtons,
    all: () => JSON.stringify(screen.toJSON()),
    text: () => textOf(screen.toJSON()),
    names: () => blockerButtons().map((b) => textOf(b).replace(/^✓|BLOCK$/g, "")),
    markers: () => onSelectionMarkersChange.mock.calls.at(-1)?.[0] as Map<string, { badge: string }>,
    press: (label: string | number) => TestRenderer.act(() => (typeof label === "number" ? blockerButtons()[label] : buttons().find((b) => textOf(b) === label)!).props.onClick()),
  };
}

const ATTACKERS = ["C2", "C3", "C4", "C5", "C6", "C7"], SOLDIERS = ["H2", "H3", "H4", "H5", "H6", "H7"];
/** 見える所にも、ボタンの属性にも、ユニットの ID がないこと */
const expectNoIds = (panel: ReturnType<typeof openPanel>, { session }: Scene) => {
  for (const player of Object.values<any>(session.state.players)) for (const { unitId } of player.field) expect(panel.all()).not.toContain(unitId);
};

describe("割り当てが256通りを超えるブロックの画面", () => {
  it.each([
    ["アタッカー4体×兵士3体と防壁", 4, ["H2", "H3", "H4", "-S9"], ["一般兵 ♥2", "一般兵 ♥3", "一般兵 ♥4", "防壁①"]],
    ["アタッカー4体×兵士4体", 4, ["H2", "H3", "H4", "H5"], ["一般兵 ♥2", "一般兵 ♥3", "一般兵 ♥4", "一般兵 ♥5"]],
    ["アタッカー6体×兵士6体と防壁", 6, [...SOLDIERS, "-S9"], [...SOLDIERS.map((c) => `一般兵 ♥${c[1]}`), "防壁①"]],
  ] as const)("%s：ID でなく、256通り以下のときと同じ名前を出し、選んで決めて解決できる", (_, count, blockers, names) => {
    const scene = blockScene(ATTACKERS.slice(0, count), blockers);
    const { session, request, units } = scene;
    expect(request.blockAssignmentStreamMeta!.patternCount).toBeGreaterThan(256);
    // 数え上げるとボタンを押すたびに画面が固まるので、画面からは並べ直さない
    const listed = vi.spyOn(request.blockAssignmentStream as any, "iterateAssignments");
    const panel = openPanel(scene);
    expectNoIds(panel, scene);
    const relation = (name: string) => expect.stringContaining(name);
    expect(panel.names()).toEqual(ATTACKERS.slice(0, count).flatMap(() => names.map(relation)));
    ATTACKERS.slice(0, count).forEach((code) => expect(panel.text()).toContain(`一般兵 ♣${code[1]}`));
    expect([...panel.markers().keys()]).toEqual(expect.arrayContaining(units.map((u) => u.unitId)));

    // 1体目のアタッカーに兵士2体、最後のアタッカーに最後のブロッカー
    const last = blockers.length - 1;
    panel.press(0);
    panel.press(1);
    panel.press((count - 1) * blockers.length + last);
    expectNoIds(panel, scene);
    const disabled = panel.blockerButtons().map((b) => b.props.disabled);
    expect(disabled[last]).toBe(true); // ほかのアタッカーをブロックした
    expect(disabled[blockers.length]).toBe(true); // 1体目をブロックした兵士は、2体目をブロックできない
    expect(disabled[2]).toBe(false);
    panel.press("この割当てで決定");
    expect(listed).not.toHaveBeenCalled();

    const response = panel.onSubmit.mock.calls[0][0];
    session.submitDecision(response);
    const attackers = request.blockAssignmentStreamMeta!.attackerUnitIds;
    const blocks = Object.fromEntries(scene.theirs.field.map((u: any) => [u.unitId, u.battle?.blocksUnitId]));
    expect(units.map((u) => blocks[u.unitId])).toEqual(units.map((_, i) => (i < 2 ? attackers[0] : i === last ? attackers.at(-1) : undefined)));
    settle(session);
    expect(waiting(session).source.type).toBe("ACTION_REQUEST");
  });

  it("名前の書き方は、256通り以下のときと同じ", () => {
    const [few, many] = [blockScene(ATTACKERS.slice(0, 2), ["H2", "H3", "-S9"]), blockScene(ATTACKERS.slice(0, 4), ["H2", "H3", "H4", "H5", "-S9"])];
    expect(few.request.patterns.length).toBeGreaterThan(0);
    expect(many.request.patterns).toEqual([]);
    for (const withMap of [true, false]) {
      const [a, b] = [openPanel(few, withMap), openPanel(many, withMap)];
      // 番号は体数で変わるので、名前だけを比べる
      const names = (panel: typeof a) => panel.names().map((name) => name.replace(/^\S /, ""));
      expect(a.names().join()).not.toMatch(/unit/);
      expect(names(b)).toEqual(expect.arrayContaining(names(a)));
    }
  });

  it("相手の伏せた防壁の中身は書かない", () => {
    const scene = blockScene([...ATTACKERS.slice(0, 4), "-D9"], ["H2", "H3", "H4", "-S10"]);
    const panel = openPanel(scene);
    expect(panel.names()).toHaveLength(16);
    expect(panel.all()).not.toMatch(/D9|♦9|♢9/);
    expect(panel.all()).not.toContain(scene.mine.field.at(-1).unitId);
  });
});
