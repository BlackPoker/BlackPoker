import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, beforeEach, vi } from "vitest";
import { resetPreferencesInMemoryForTesting } from "../../../ui/preferences/PlaytestUserPreferences";
import { CoreBattlePlaytest } from "../../../ui/playtest/CoreBattlePlaytest";

export type Node = TestRenderer.ReactTestInstance;

export const textOf = (node: Node): string =>
  node.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");

/** 画面に出ているもの全部：文字と、HTML の要素の属性（title、aria-label、data-* など）と、React の key */
export function everythingOnScreen(renderer: TestRenderer.ReactTestRenderer): string {
  const out: string[] = [];
  const visit = (fiber: any) => {
    for (let node = fiber; node; node = node.sibling) {
      if (node.key !== null) out.push(`key=${node.key}`);
      if (typeof node.type === "string") {
        for (const [name, value] of Object.entries(node.memoizedProps ?? {})) {
          if (name !== "children" && typeof value !== "function") out.push(`${name}=${JSON.stringify(value)}`);
        }
      }
      if (node.tag === 6) out.push(String(node.memoizedProps)); // 文字だけの節
      visit(node.child);
    }
  };
  visit((renderer.root as any)._currentFiber()); // _fiber は、1つ前の画面のことがある
  out.push(textOf(renderer.root)); // 文字が節に分かれていても、つないで調べる
  return out.join("\n");
}

/** 開いている画面 */
const opened = new Set<TestRenderer.ReactTestRenderer>();

/**
 * 時計を止めておき、passTime でだけ進める。知らせは何秒かで消えるので、PC が混んでいると、並べて比べる画面の片方からだけ消える。
 */
export function useStoppedClock() {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  });
  afterEach(() => {
    resetPreferencesInMemoryForTesting(); // 画面の設定（一覧の盤面など）を、次の試験に残さない
    act(() => opened.forEach((renderer) => renderer.unmount()));
    opened.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
}

/** 開いている画面の全部で、時間を進める */
export const passTime = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));

/** 対戦の画面の全部を、search の付いた URL で開く。同時にいくつ開いてもよい（押す前に、その画面の window に替える） */
export async function openPlaytest(search: string, isDesktop = true, prefersReducedMotion = false) {
  const replaceState = vi.fn();
  const useWindow = () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: async () => {} } });
    vi.stubGlobal("window", {
      location: { href: `https://example.test/playtest/${search}`, search },
      history: { replaceState },
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: (query: string) => ({ matches: query.includes("prefers-reduced-motion") ? prefersReducedMotion : isDesktop, addEventListener: () => {}, removeEventListener: () => {} }),
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      innerWidth: isDesktop ? 1280 : 390,
    });
  };
  useWindow();
  let renderer!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = TestRenderer.create(<CoreBattlePlaytest />);
  });
  opened.add(renderer);
  const { root } = renderer;
  const call = (run: () => unknown) => {
    useWindow();
    return act(async () => void (await run()));
  };
  return {
    root,
    renderer,
    call,
    screen: () => everythingOnScreen(renderer),
    buttons: (match: (testId: string, node: Node) => boolean) =>
      root.findAll((n) => n.type === "button" && match(n.props["data-testid"] ?? "", n)),
    press: async (button: Node | undefined, what: string) => {
      if (!button || button.props.disabled) throw new Error(`押せない: ${what}`);
      await call(() => button.props.onClick());
    },
    /** 共有 URL を作ったとき、アドレス欄に入る URL */
    lastUrl: () => replaceState.mock.lastCall?.[2] as string | undefined,
    close: () => act(() => renderer.unmount()),
  };
}
