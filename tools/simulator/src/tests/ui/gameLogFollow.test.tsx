import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GameLog, LogEntry } from "../../ui/game/GameLog";

/** 1行の高さ。ブラウザで測った対戦（29行で 666）に近い値 */
const LINE = 29;

/** ブラウザのスクロールの箱のまね。送れる所までに丸め、動いたら scroll イベントを後で送る */
class FakeBox {
  lines = 0;
  height: number;
  top = 0;
  isScrollPending = false;
  constructor(height: number) { this.height = height; }
  get clientHeight() { return this.height; }
  get scrollHeight() { return Math.max(this.height, this.lines * LINE); }
  get scrollTop() { return this.top; }
  set scrollTop(value: number) { this.move(value); }
  move(value: number) {
    const next = Math.max(0, Math.min(value, this.scrollHeight - this.height));
    if (next !== this.top) this.isScrollPending = true;
    this.top = next;
  }
  get isAtBottom() { return this.scrollHeight - this.top - this.height <= 1; }
}

const observers = new Set<() => void>();
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class {
    constructor(private run: () => void) {}
    observe() { observers.add(this.run); }
    disconnect() { observers.delete(this.run); }
  });
});
afterEach(() => {
  observers.clear();
  vi.unstubAllGlobals();
});

const entries = (count: number): LogEntry[] =>
  Array.from({ length: count }, (_, i) => ({ id: `${i}`, level: "event", message: `${i}`, timestamp: "0:00:00" }));

function openLog(height: number, count: number) {
  const box = new FakeBox(height);
  box.lines = count;
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(<GameLog logs={entries(count)} />, {
      createNodeMock: (element) => ((element.props as any)["data-testid"] === "game-log-scroll-container" ? box : null),
    });
  });
  const sendScroll = () => {
    if (!box.isScrollPending) return;
    box.isScrollPending = false;
    act(() => renderer.root.findByProps({ "data-testid": "game-log-scroll-container" }).props.onScroll());
  };
  const notifyResize = () => act(() => observers.forEach((run) => run()));
  sendScroll();
  return {
    box,
    /** 行が増える。scroll イベントは、次の resize か settle まで届かない */
    add: (lines: number) => {
      box.lines += lines;
      box.move(box.top);
      act(() => renderer.update(<GameLog logs={entries(box.lines)} />));
    },
    /** 上の選ぶ欄が出たり消えたりして、箱の高さが変わる。scroll イベントと高さの知らせは、どちらが先のこともある */
    resize: (next: number, order: "scroll が先" | "高さが先") => {
      box.height = next;
      box.move(box.top);
      if (order === "scroll が先") { sendScroll(); notifyResize(); } else { notifyResize(); sendScroll(); }
      sendScroll();
    },
    settle: sendScroll,
    /** 人が動かす */
    scrollTo: (top: number) => { box.move(top); sendScroll(); },
    close: () => act(() => renderer.unmount()),
  };
}

describe("対戦ログは、いつも最新の行に付いていく", () => {
  it("行が増えたら、最新の行が見える。開いたときも、最新の行から始まる", () => {
    const log = openLog(300, 40);
    expect(log.box.isAtBottom).toBe(true);
    for (const lines of [1, 5, 2]) {
      log.add(lines);
      expect(log.box.isAtBottom).toBe(true);
      log.settle();
    }
  });

  it("上へ送って読んでいる間は動かさない。一番下から 48 までなら、付いていく", () => {
    for (const [above, follows] of [[30, true], [48, true], [49, false], [500, false]] as const) {
      const log = openLog(300, 40);
      const top = log.box.scrollHeight - 300 - above;
      log.scrollTo(top);
      log.add(3);
      expect([above, log.box.isAtBottom, log.box.top === top]).toEqual([above, follows, !follows]);
      log.close();
    }
  });

  for (const order of ["scroll が先", "高さが先"] as const) {
    it(`選ぶ欄が一瞬消えて戻っても、最新の行が見える（${order}）`, () => {
      const log = openLog(296, 21);
      expect(log.box.isAtBottom).toBe(true);
      // アタックをリクエスト：選ぶ欄が消えて、全部の行が入る高さになり、送った量が 0 に丸められる
      log.box.height = 664;
      log.box.move(log.box.top);
      log.add(1);
      expect(log.box.top).toBe(0);
      // 選ぶ欄が戻って、箱が縮む。丸めたときの scroll イベントは、ここで届く
      log.resize(451, order);
      expect(log.box.isAtBottom).toBe(true);
      log.resize(135, order);
      expect(log.box.isAtBottom).toBe(true);
      log.add(3);
      expect(log.box.isAtBottom).toBe(true);
    });

    it(`上へ送って読んでいる間は、行が増えても、箱の高さが変わっても、同じ行を見せる。一番下へ戻すと、また付いていく（${order}）`, () => {
      const log = openLog(300, 40);
      log.scrollTo(200);
      log.add(2);
      log.settle();
      expect(log.box.top).toBe(200);
      log.resize(135, order);
      expect(log.box.top).toBe(200);
      // 全部の行が入る高さになって戻っても、読んでいた所に戻る
      log.resize(2000, order);
      log.add(1);
      log.resize(300, order);
      expect(log.box.top).toBe(200);
      log.scrollTo(log.box.scrollHeight);
      log.add(5);
      expect(log.box.isAtBottom).toBe(true);
      log.resize(135, order);
      expect(log.box.isAtBottom).toBe(true);
    });
  }

  it("上へ送って、行が増えないうちに一番下へ戻しても、また付いていく", () => {
    const log = openLog(300, 40);
    log.scrollTo(200);
    log.scrollTo(log.box.scrollHeight);
    log.add(5);
    expect(log.box.isAtBottom).toBe(true);
  });

  it("1つ戻して行が減ったら、上へ送っていても、また付いていく", () => {
    const log = openLog(300, 40);
    log.scrollTo(0);
    log.add(-5);
    log.settle();
    expect(log.box.isAtBottom).toBe(true);
  });

  it("COPY は、古い順のまま、画面の行をそのまま写す", () => {
    let copied = "";
    vi.stubGlobal("navigator", { clipboard: { writeText: async (text: string) => { copied = text; } } });
    vi.useFakeTimers();
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => { renderer = TestRenderer.create(<GameLog logs={["1つ目", "2つ目", "3つ目"].map((message, i) => ({ id: message, seq: i + 1, level: "event", message, timestamp: `00:0${i + 1}` }))} />); });
    act(() => renderer.root.findByType("button").props.onClick());
    expect(copied).toBe("[00:01] #1 1つ目\n[00:02] #2 2つ目\n[00:03] #3 3つ目");
    act(() => renderer.unmount());
    vi.useRealTimers();
  });

  it("閉じたら、箱の高さを見るのをやめる", () => {
    const log = openLog(300, 40);
    expect(observers.size).toBe(1);
    log.close();
    expect(observers.size).toBe(0);
  });
});
