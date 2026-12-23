import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScenarioDefinitionV1 } from "../../domain/scenario/ScenarioTypes";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { PreGameSelections } from "../../engine/regulation/PreGameCardKinds";
import { RegulationRulePackageSelector } from "../../engine/regulation/RegulationRulePackageSelector";
import { MobileHeaderMenu } from "../../ui/game/MobileHeaderMenu";
import { CoreBattlePlaytest } from "../../ui/playtest/CoreBattlePlaytest";
import { MatchSetupScreen } from "../../ui/playtest/MatchSetupScreen";
import { buildPlaytestShareUrl } from "../../ui/playtest/PlaytestShareUrl";
import { ScenarioBuilderModal } from "../../ui/scenario/ScenarioBuilderModal";

const player = {
  hand: [{ suit: "S", rank: "2" }],
  field: [],
  grave: [],
  life: { count: 38 },
  pack: { count: 14, opened: false },
} as any;
const scenarioFor = (environmentId: string): ScenarioDefinitionV1 => ({
  version: 1,
  environmentId,
  seed: 716,
  turnPlayer: "p1",
  chancePlayer: "p1",
  turnCount: 1,
  players: { p1: player, p2: player },
});
const card = (suit: string, rank: string, occurrence = 0) => ({ suit, rank, occurrence }) as any;

const shareScenario = (mode: "humanVsHuman" | "humanVsAi", selections: PreGameSelections, regulation = "pro-rarePack") =>
  buildPlaytestShareUrl(
    "https://example.test/playtest/",
    {
      environmentId: `official:${regulation}`,
      mode,
      scenarioDefinition: scenarioFor(`official:${regulation}`),
      ...selections,
    },
    loadRegulationCatalogForBrowser()
  );

function textOf(node: TestRenderer.ReactTestInstance): string {
  return node.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");
}

/** URL を開いた画面。ボタンは、見えている文か data-testid で押す */
async function open(url: string) {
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
  const { root } = renderer;
  const modal = () => root.findByType(ScenarioBuilderModal);
  const press = async (name: string) => {
    const [button] = root.findAll(
      (node) => node.type === "button" && (textOf(node) === name || node.props["data-testid"] === name)
    );
    if (!button || button.props.disabled) throw new Error(`押せません: ${name}`);
    await act(async () => button.props.onClick());
  };
  return {
    root,
    modal,
    press,
    pick: async (label: string) =>
      act(async () => root.findAll((n) => n.type === "button" && n.props["aria-label"] === label)[0].props.onClick()),
    closeModal: () => act(async () => modal().props.onClose()),
    share: () => act(async () => root.findByType(MobileHeaderMenu).props.onCopyShareUrl()),
    lastUrl: () => replaceState.mock.lastCall![2] as string,
    /** 対戦中の、両者の札の全部 */
    players: () => root.findAll((node) => node.props.players?.p2?.life)[0].props.players,
    unmount: () => act(() => renderer.unmount()),
  };
}
const cardsIn = (url: string) => ["rc1", "rc2"].map((key) => new URL(url).searchParams.get(key));

describe("シナリオの共有 URL を画面で開く (#716-1)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  for (const mode of ["humanVsHuman", "humanVsAi"] as const) {
    it(`初期盤面設定に選んだ札が入り、そのまま始められ、もう一度共有しても同じ札になる (${mode})`, async () => {
      const rareCardSelections = { p1: [card("S", "A")], p2: [card("J", "Joker", 1)] };
      const screen = await open(shareScenario(mode, { rareCardSelections }));
      expect(screen.modal().props.isOpen).toBe(true);
      expect(screen.modal().props.initialRareCardSelections).toEqual(rareCardSelections);

      await screen.press("この初期盤面を共有");
      expect(cardsIn(screen.lastUrl())).toEqual(["S.A.0", "J.Joker.1"]);
      await screen.press("初期盤面で対戦開始");
      expect(screen.root.findAllByProps({ "data-testid": "playtest-active-main" })).toHaveLength(1);
      await screen.share();
      expect(cardsIn(screen.lastUrl())).toEqual(["S.A.0", "J.Joker.1"]);
      screen.unmount();
    });
  }

  // シナリオ用に指定された AI の札（rc2）を、ふつうの対戦に持ち込まない。画面は「AI: 自動選択（非公開）」と出している
  for (const regulation of ["pro-rarePack", "mast-strategy"]) {
    for (const sharedFirst of [false, true]) {
      it(`人対 AI で、設定を閉じてふつうの対戦を始めても、共有した側と開いた側が同じ対戦になる (${regulation}${
        sharedFirst ? "、設定で共有してから" : ""
      })`, async () => {
        const startNormalMatch = async (screen: Awaited<ReturnType<typeof open>>) => {
          if (regulation === "mast-strategy") {
            for (const label of ["♦2", "♦3", "♦4"]) await screen.pick(label);
            await screen.press("confirm-scenario-button");
          }
          await screen.press("start-match-button");
          return JSON.stringify(screen.players());
        };
        const rareCardSelections = { p1: [card("S", "A")], p2: [card("S", "K")] };
        const sharer = await open(shareScenario("humanVsAi", { rareCardSelections }, regulation));
        if (sharedFirst) await sharer.press("この初期盤面を共有");
        await sharer.closeModal();
        const original = await startNormalMatch(sharer);
        expect(sharer.players().p1.rareCards[0].id).toBe("p1-c-SA");
        expect(sharer.players().p2.rareCards[0].id).not.toBe("p2-c-SK");
        await sharer.share();
        const url = sharer.lastUrl();
        expect(cardsIn(url)).toEqual(["S.A.0", null]);
        sharer.unmount();

        const opener = await open(url);
        expect(await startNormalMatch(opener)).toBe(original);
        opener.unmount();
      });
    }
  }

  it("読めるが使えないレアカードは、初期盤面設定の中で警告して、既定の札にする", async () => {
    const url = shareScenario("humanVsHuman", { rareCardSelections: { p1: [card("S", "A", 5)], p2: [card("H", "3")] } });
    const screen = await open(url);
    const warning = () => screen.modal().findAllByProps({ "data-testid": "scenario-load-warning" });
    expect(textOf(warning()[0])).toContain('Player A のレアカード設定は使えないため、既定の札にしました: "S.A.5"');
    await screen.press("この初期盤面を共有");
    expect(cardsIn(screen.lastUrl())).toEqual(["J.Joker.0", "H.3.0"]);
    await screen.closeModal();
    await act(async () => screen.root.findByType(MatchSetupScreen).props.onOpenScenarioBuilder());
    expect(warning()).toHaveLength(0);
    screen.unmount();
  });

  it("使える札だけの URL では、警告しない", async () => {
    const screen = await open(shareScenario("humanVsHuman", { rareCardSelections: { p1: [card("S", "A")] } }));
    expect(screen.modal().findAllByProps({ "data-testid": "scenario-load-warning" })).toHaveLength(0);
    screen.unmount();
  });
});

describe("始められない形式を選んだとき", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("画面は残り、わけを出して、ほかの形式に替えられる (#734)", async () => {
    const select = RegulationRulePackageSelector.selectRulePackage.bind(RegulationRulePackageSelector);
    vi.spyOn(RegulationRulePackageSelector, "selectRulePackage").mockImplementation((full, format, regulation, frame) =>
      select(full, format, regulation, regulation?.id === "mast-strategy" ? { ...frame!, actions: ["action.missing"] } : frame)
    );
    const screen = await open("https://example.test/playtest/");
    const setup = () => screen.root.findByType(MatchSetupScreen);
    const alerts = () => setup().findAllByProps({ role: "alert" }).map(textOf).join();
    const choose = (id: string) => act(async () => setup().props.onSelectEnvironment(id));

    await choose("official:mast-strategy");
    expect(alerts()).toContain("マスター + ストラテジー");
    expect(alerts()).toContain("action.missing");
    expect(setup().findByProps({ "data-testid": "start-match-button" }).props.disabled).toBe(true);
    expect(textOf(setup().findByProps({ "data-testid": "setup-warning-text" }))).toBe("※この対戦環境は始められません");

    await choose("official:standard-pack");
    expect(alerts()).toBe("");
    expect(setup().findByProps({ "data-testid": "start-match-button" }).props.disabled).toBe(false);
    screen.unmount();
  });
});
