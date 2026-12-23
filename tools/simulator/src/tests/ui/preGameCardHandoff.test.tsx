import React, { useState } from "react";
import TestRenderer, { act } from "react-test-renderer";
import { describe, expect, it } from "vitest";
import { getPreGameCardCounts, PreGameSelections } from "../../engine/regulation/PreGameCardKinds";
import { SimulatorDeckProfileResolver } from "../../engine/regulation/SimulatorDeckProfileResolver";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";
import { MatchSetupScreen } from "../../ui/playtest/MatchSetupScreen";
import { toPreGameSelectionProps } from "../../ui/playtest/preGameCardPanels";
import { createTrialCatalog, useTrialKind } from "../fixtures/preGameSelections/trialKind";

const { frame } = createTrialCatalog();
const { components } = loadRulePackageForBrowser();

type Picks = Record<string, string[]>;

/** 人どうしの対戦設定を、最後まで選ぶ。画面を持っている人は、「Player B の選択へ進む」を押したときだけ替わる */
function openSetup() {
  let selections: PreGameSelections = {};
  const Screen = () => {
    const [current, update] = useState<PreGameSelections>({});
    selections = current;
    return (
      <MatchSetupScreen
        {...({
          environmentOptions: [
            { id: "official:mast-strategy", name: "試し", isOfficial: true, setupRequirements: getPreGameCardCounts(frame.setup) },
          ],
          selectedEnvironmentId: "official:mast-strategy",
          matchMode: "humanVsHuman",
          deckProfile: SimulatorDeckProfileResolver.resolveDeckProfile(frame, "mast-strategy"),
          components,
        } as any)}
        {...toPreGameSelectionProps(current, update)}
      />
    );
  };
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(<Screen />);
  });

  const { root } = renderer;
  const buttons = (match: (testId: string) => boolean) =>
    root.findAll((node) => node.type === "button" && match(node.props["data-testid"] ?? ""));
  const press = (button: TestRenderer.ReactTestInstance) => {
    expect(button.props.disabled).not.toBe(true);
    act(() => button.props.onClick());
  };
  const screen = () => JSON.stringify(renderer.toJSON());
  const turnOf = () => screen().match(/Player (A|B): ([^"]+?)選択 \(/);

  const seenByB: string[] = [];
  const order: string[] = [];
  let holder = "A";
  const look = () => {
    if (holder === "B") seenByB.push(screen());
  };

  return {
    root,
    screen,
    seenByB,
    order,
    getSelections: () => selections,
    /** 1つ進める。もう選ぶものがなければ false */
    step(picks: Record<"A" | "B", Picks>): boolean {
      const [proceed] = buttons((id) => id.startsWith("proceed-p2"));
      if (proceed) {
        look();
        order.push("渡す");
        // 渡す画面は、次に持つ人も見る
        seenByB.push(screen());
        press(proceed);
        holder = "B";
        look();
        return true;
      }
      const turn = turnOf();
      if (!turn) return false;
      const [, owner, label] = turn;
      // 自分の番の画面を、相手が持っているときに開かない
      expect(owner).toBe(holder);
      order.push(`${owner}：${label}`);
      for (const card of picks[owner as "A" | "B"][label]) {
        press(buttons((id) => id.endsWith("-candidate-card")).find((b) => b.props["aria-label"] === card)!);
        look();
      }
      press(buttons((id) => id.startsWith("confirm-"))[0]);
      look();
      return true;
    },
    resetButtons: () => buttons((id) => id.startsWith("reset-")),
    press,
    look,
  };
}

const PICKS: Record<string, Picks> = {
  x: { 試しの札: ["♠Q", "♥Q"], シナリオ手札: ["♠A", "♥K", "♦5"], レアカード: ["♣9"] },
  y: { 試しの札: ["♦Q", "♣Q"], シナリオ手札: ["♠2", "♥Q", "Joker"], レアカード: ["♦K"] },
  z: { 試しの札: ["♠Q", "♣Q"], シナリオ手札: ["♠A", "♣7", "♦5"], レアカード: ["Joker (#2)"] },
};

function describeHandoff(labels: readonly string[]) {
  const playThrough = (a: string, b: string) => {
    const setup = openSetup();
    while (setup.step({ A: PICKS[a], B: PICKS[b] }));
    return setup;
  };

  it("1人が全部選んでから、1回だけ渡し、次の人が全部選ぶ", () => {
    const setup = playThrough("x", "y");
    expect(setup.order).toEqual([...labels.map((l) => `A：${l}`), "渡す", ...labels.map((l) => `B：${l}`)]);
    expect(setup.root.findByProps({ "data-testid": "start-match-button" }).props.disabled).toBe(false);
    const { scenarioHandSelections, rareCardSelections } = setup.getSelections();
    expect(scenarioHandSelections!.p1!.map(({ suit, rank }) => suit + rank)).toEqual(["SA", "HK", "D5"]);
    expect(scenarioHandSelections!.p2!.map(({ suit, rank }) => suit + rank)).toEqual(["S2", "HQ", "JJoker"]);
    expect([rareCardSelections!.p1![0].rank, rareCardSelections!.p2![0].rank]).toEqual(["9", "K"]);
  });

  it("渡す画面、B の番、確定の後のどこも、A が何を選んでも同じ見た目になる", () => {
    const seen = playThrough("x", "y").seenByB;
    expect(seen.length).toBeGreaterThan(labels.length * 2);
    expect(playThrough("z", "y").seenByB).toEqual(seen);
  });

  it("確定の後とやり直しの画面は、2人が何を選んでも同じ見た目になる", () => {
    const first = openSetup().screen();
    const afterReset = (a: string, b: string, index: number) => {
      const setup = playThrough(a, b);
      const completed = setup.screen();
      expect(setup.resetButtons()).toHaveLength(labels.length);
      setup.press(setup.resetButtons()[index]);
      return [completed, setup.screen()];
    };
    labels.forEach((_, index) => {
      const [completed, restarted] = afterReset("x", "y", index);
      expect(afterReset("z", "x", index)).toEqual([completed, restarted]);
      // どの種類からやり直しても、初めから選ぶ
      expect(restarted).toBe(first);
    });
  });

  it("途中でやり直しても、選んだ札は残らない", () => {
    const first = openSetup().screen();
    const steps = labels.length * 2;
    for (let stop = 1; stop <= steps; stop++) {
      const count = openSetup();
      for (let i = 0; i < stop; i++) count.step({ A: PICKS.x, B: PICKS.y });
      for (let index = 0; index < count.resetButtons().length; index++) {
        const setup = openSetup();
        for (let i = 0; i < stop; i++) setup.step({ A: PICKS.x, B: PICKS.y });
        setup.press(setup.resetButtons()[index]);
        expect(setup.screen()).toBe(first);
        expect(JSON.stringify(setup.getSelections())).not.toContain("suit");
      }
    }
  });
}

/** 人どうしで対戦の前に札を選ぶとき、相手の選んだ札が見えないことを確かめる (#734) */
describe("対戦の前に選ぶ札は、相手に見えない（シナリオ手札、レアカード）", () => {
  describeHandoff(["シナリオ手札", "レアカード"]);
});

describe("対戦の前に選ぶ札は、相手に見えない（種類を1つ足したとき）", () => {
  useTrialKind();
  describeHandoff(["シナリオ手札", "レアカード", "試しの札"]);
});
