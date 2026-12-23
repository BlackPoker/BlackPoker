import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScenarioDefinitionV1 } from "../../domain/scenario/ScenarioTypes";
import { MobileHeaderMenu } from "../../ui/game/MobileHeaderMenu";
import { CoreBattlePlaytest } from "../../ui/playtest/CoreBattlePlaytest";
import { buildPlaytestShareUrl } from "../../ui/playtest/PlaytestShareUrl";
import { ScenarioBuilderModal } from "../../ui/scenario/ScenarioBuilderModal";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";

const player = {
  hand: [{ suit: "S", rank: "2" }],
  field: [],
  grave: [],
  life: { count: 38 },
  pack: { count: 14, opened: false },
} as any;
const scenario: ScenarioDefinitionV1 = {
  version: 1,
  environmentId: "official:pro-rarePack",
  seed: 716,
  turnPlayer: "p1",
  chancePlayer: "p1",
  turnCount: 1,
  players: { p1: player, p2: player },
};
const rareCardSelections = {
  p1: [{ suit: "S", rank: "A", occurrence: 0 }],
  p2: [{ suit: "J", rank: "Joker", occurrence: 1 }],
} as const;

/** 公式 Issue #716 の1番：共有した側と開いた側で、選んだレアカードが同じになる */
describe("シナリオの共有 URL を画面で開く (#716-1)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  for (const mode of ["humanVsHuman", "humanVsAi"] as const) {
    it(`初期盤面設定に選んだ札が入り、そのまま始められ、もう一度共有しても同じ札になる (${mode})`, async () => {
      const url = buildPlaytestShareUrl(
        "https://example.test/playtest/",
        { environmentId: scenario.environmentId, mode, scenarioDefinition: scenario, rareCardSelections },
        loadRegulationCatalogForBrowser()
      );
      const replaceState = vi.fn();
      vi.stubGlobal("navigator", { clipboard: { writeText: async () => {} } });
      vi.stubGlobal("window", {
        location: { href: url, search: new URL(url).search },
        history: { replaceState },
        addEventListener: () => {},
        removeEventListener: () => {},
        matchMedia: () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }),
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        innerWidth: 1280,
      });

      let renderer!: TestRenderer.ReactTestRenderer;
      await act(async () => {
        renderer = TestRenderer.create(<CoreBattlePlaytest />);
      });
      const modal = () => renderer.root.findByType(ScenarioBuilderModal);
      expect(modal().props.isOpen).toBe(true);
      expect(modal().props.initialRareCardSelections).toEqual(rareCardSelections);

      const button = (label: string) =>
        modal().findAll((node) => node.type === "button" && textOf(node) === label)[0];
      const lastSharedCards = () => {
        const { searchParams } = new URL(replaceState.mock.lastCall![2]);
        return [searchParams.get("rc1"), searchParams.get("rc2")];
      };
      await act(async () => button("この初期盤面を共有").props.onClick());
      expect(lastSharedCards()).toEqual(["S.A.0", "J.Joker.1"]);

      replaceState.mockClear();
      await act(async () => button("初期盤面で対戦開始").props.onClick());
      expect(renderer.root.findAllByProps({ "data-testid": "playtest-active-main" })).toHaveLength(1);
      await act(async () => renderer.root.findByType(MobileHeaderMenu).props.onCopyShareUrl());
      expect(lastSharedCards()).toEqual(["S.A.0", "J.Joker.1"]);
      act(() => renderer.unmount());
    });
  }
});

function textOf(node: TestRenderer.ReactTestInstance): string {
  return node.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");
}
