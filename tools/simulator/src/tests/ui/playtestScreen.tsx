import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { vi } from "vitest";
import { MobileHeaderMenu } from "../../ui/game/MobileHeaderMenu";
import { PassAndPlayOverlay } from "../../ui/game/PassAndPlayOverlay";
import { CoreBattlePlaytest } from "../../ui/playtest/CoreBattlePlaytest";
import { ScenarioBuilderModal } from "../../ui/scenario/ScenarioBuilderModal";

export function textOf(node: TestRenderer.ReactTestInstance): string {
  return node.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");
}

/** URL を開いた画面。ボタンは、見えている文か data-testid で押す。初期盤面設定の後ろには対戦設定も出たままなので、within で分ける */
export async function openPlaytest(url: string) {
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
    // main.tsx の createRoot と同じ動かし方にする。既定の古い動かし方だと、更新の順番がブラウザと変わる
    renderer = TestRenderer.create(<CoreBattlePlaytest />, { unstable_isConcurrent: true } as unknown as TestRenderer.TestRendererOptions);
  });
  const { root } = renderer;
  const modal = () => root.findByType(ScenarioBuilderModal);
  /** ブラウザのクリックと同じ優先度で動かす。後回しの更新が残っていると、React は更新関数をもう一度動かす */
  const click = (run: () => void) => act(async () => (renderer as unknown as { unstable_flushSync(run: () => void): void }).unstable_flushSync(run));
  const press = async (name: string, within = root) => {
    const [button] = within.findAll(
      (node) => node.type === "button" && (textOf(node) === name || node.props["data-testid"] === name)
    );
    if (!button || button.props.disabled) throw new Error(`押せません: ${name}`);
    await act(async () => button.props.onClick());
  };
  return {
    root,
    modal,
    click,
    press,
    pick: async (label: string, within = root) =>
      act(async () => within.findAll((n) => n.type === "button" && n.props["aria-label"] === label)[0].props.onClick()),
    closeModal: () => act(async () => modal().props.onClose()),
    share: () => act(async () => root.findByType(MobileHeaderMenu).props.onCopyShareUrl()),
    lastUrl: () => replaceState.mock.lastCall![2] as string,
    /** 人どうしの対戦で、画面を次の人に渡す。渡すまで、盤面は画面にない */
    handOver: () => act(async () => root.findByType(PassAndPlayOverlay).props.onReady()),
    /** 対戦中の、両者の札の全部 */
    players: () => root.findAll((node) => node.props.players?.p2?.life)[0].props.players,
    unmount: () => act(() => renderer.unmount()),
  };
}
