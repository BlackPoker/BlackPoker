/** AI との対戦で、画面に出る名前を「あなた」「相手」にする（#799）。替えるのは画面の文字だけ */
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SeatViewerProvider, withSeatWords } from "../../ui/anime/seat";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { ActionFeedbackFlash } from "../../ui/game/ActionFeedbackFlash";
import { GameLog } from "../../ui/game/GameLog";
import { GameOverOverlay } from "../../ui/game/GameOverOverlay";
import { MobileHeaderMenu } from "../../ui/game/MobileHeaderMenu";
import { PassAndPlayOverlay } from "../../ui/game/PassAndPlayOverlay";
import { MatchSetupScreen } from "../../ui/playtest/MatchSetupScreen";
import { resetPreferencesInMemoryForTesting } from "../../ui/preferences/PlaytestUserPreferences";
import { ReplayViewerModal } from "../../ui/replay/ReplayViewerModal";
import { Node, openPlaytest, passTime, textOf, useStoppedClock } from "../fixtures/extraOpening/playtestScreen";

const NAMES = { p1: "Player A", p2: "Player B" };
const NAME = /Player [AB]/;
/** いつも同じ順の、でたらめな数 */
const randomOf = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

/** 画面に出ている文と、読み上げの文（aria-label、title）。名札の横に残す元の名前（COPY や診断データと結ぶため）は除く */
function wordsOnScreen(root: Node): string[] {
  const out: string[] = [];
  /** HTML の要素が、じかに文を持つか（部品をはさんでもよい） */
  const hasWords = (node: Node): boolean => node.children.some((child) => typeof child === "string" || (typeof child.type !== "string" && hasWords(child)));
  const visit = (node: Node) => {
    if (typeof node.type === "string") {
      if (node.props.className === "bp-plate-name") return;
      for (const key of ["aria-label", "title"]) if (node.props[key]) out.push(node.props[key]);
      if (hasWords(node)) out.push(textOf(node));
    }
    for (const child of node.children) if (typeof child !== "string") visit(child);
  };
  visit(root);
  return out;
}

describe("AI との対戦の画面の名前", () => {
  useStoppedClock();
  afterEach(() => void vi.unstubAllGlobals());

  async function start(environmentId: string, mode: string, isDesktop: boolean) {
    resetPreferencesInMemoryForTesting();
    const s = await openPlaytest("", isDesktop);
    const setup = () => s.root.findByType(MatchSetupScreen).props as any;
    await s.call(() => setup().onSelectEnvironment(environmentId));
    await s.call(() => setup().onSelectMatchMode(mode));
    // 始める前に札を選ぶ形式（切札、シナリオ手札、レアカード）は、並んでいる順に選ぶ
    for (let i = 0; i < 40; i++) {
      const [confirm] = s.buttons((id) => /^confirm-.*-button$/.test(id));
      if (!confirm) break;
      const cards = s.buttons((id, n) => id.endsWith("-candidate-card") && !n.props.disabled);
      await s.press(confirm.props.disabled ? cards[i] : confirm, "始める前の札");
    }
    await s.press(s.buttons((id) => id === "start-match-button")[0], "対戦開始");
    return s;
  }

  /** アクションの種類、キーカード、コスト、対象を、でたらめに押しながら進める。1つ決めるごとに、画面を見る */
  async function playOn(s: Awaited<ReturnType<typeof start>>, seed: number, count: number, look: () => void) {
    const random = randomOf(seed);
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
    for (let i = 0; i < count; i++) {
      const overlay = s.root.findAllByType(PassAndPlayOverlay)[0];
      if (overlay) await s.call(() => (overlay.props as any).onReady());
      look();
      const [opening] = s.buttons((id) => id === "setup-selection-option");
      if (opening) {
        await s.press(opening, "始める前の選択");
        await s.press(s.buttons((id) => id === "setup-selection-submit")[0], "決める");
        continue;
      }
      const panel = s.root.findAllByType(DecisionPanel)[0];
      if (!panel) return;
      const body = () => panel.findByProps({ "data-testid": "decision-panel-scroll-body" });
      for (let n = 0; n < 3; n++) {
        const buttons = body().findAll((b) => b.type === "button" && !b.props.disabled && !/変更|取消|選択し直す/.test(textOf(b)));
        if (buttons.length === 0) break;
        await s.press(pick(buttons), "選択肢");
        look();
      }
      const { onSubmit, request } = panel.props as any;
      const kindOf = (p: any) => (p.kind === "ACTION" ? request.catalog.actions[p.actionSelectionRef].actionId : p.kind);
      const kind = pick([...new Set(request.patterns.map(kindOf))]);
      const refs = request.patterns.map((p: any, at: number) => (kindOf(p) === kind ? at : -1)).filter((at: number) => at >= 0);
      await s.call(() => onSubmit({ decisionId: request.decisionId, stateVersion: request.stateVersion, selectedPatternRef: pick(refs) }, { autoPass: random() < 0.5 }));
      for (let n = 0; n < 12 && s.root.findByType(ActionFeedbackFlash).props.item; n++) {
        look();
        await passTime(3000);
      }
    }
  }

  for (const [environmentId, isDesktop, board] of [
    ["official:standard-pack", true, "table"], ["official:standard-pack", true, "list"], ["official:standard-pack", false, "table"],
    ["official:light-entry16", false, "table"], ["official:mast-extra", true, "table"], ["official:mast-extra", false, "table"],
  ] as const) {
    it(`Player A、Player B と書かない（${environmentId}、${isDesktop ? `PC の${board === "table" ? "卓" : "一覧"}` : "スマホ"}）`, async () => {
      const words = new Set<string>();
      for (const seed of [3, 8]) {
        vi.stubGlobal("crypto", { getRandomValues: (buffer: Uint32Array) => buffer.fill(seed * 7919), randomUUID: () => "uuid" });
        const s = await start(environmentId, "humanVsAi", isDesktop);
        if (board === "list") await s.call(() => (s.root.findByType(MobileHeaderMenu).props as any).onSelectBoardStyle("list"));
        if (!isDesktop) await s.call(() => (s.root.findByType(MobileHeaderMenu).props as any).onOpenLogModal());
        await playOn(s, seed, 25, () => wordsOnScreen(s.root).forEach((text) => words.add(text)));
        await s.close();
      }
      const all = [...words];
      expect(all.filter((text) => NAME.test(text))).toEqual([]);
      expect(all.some((text) => text.includes("あなた")) && all.some((text) => text.includes("相手"))).toBe(true);
      // 「あなた の行動選択」「相手 がドロー」のような空きを残さない
      expect(all.filter((text) => /(あなた|相手) [ぁ-ん]/.test(text))).toEqual([]);
      expect(all.filter((text) => /自分 あなた|相手 相手/.test(text))).toEqual([]);
    }, 60_000);
  }

  it("記録、COPY、共有 URL の名前は変えない", async () => {
    vi.stubGlobal("crypto", { getRandomValues: (buffer: Uint32Array) => buffer.fill(7919), randomUUID: () => "uuid" });
    const s = await start("official:standard-pack", "humanVsAi", true);
    await playOn(s, 5, 8, () => {});
    const { logs } = s.root.findByType(GameLog).props as any;
    const messages: string = logs.map((l: any) => l.message).join("\n");
    expect(messages).toMatch(/Player A/);
    expect(messages).toMatch(/Player B/);
    expect(messages).not.toMatch(/あなた/);
    let copied = "";
    await s.call(() => {
      vi.stubGlobal("navigator", { clipboard: { writeText: async (text: string) => { copied = text; } } });
      s.root.findByType(GameLog).findAll((n) => n.type === "button" && textOf(n) === "COPY")[0].props.onClick();
    });
    for (const line of messages.split("\n")) expect(copied).toContain(line);
    await s.call(() => (s.root.findByType(MobileHeaderMenu).props as any).onCopyShareUrl());
    expect(decodeURIComponent(s.lastUrl() ?? "")).not.toMatch(/あなた|相手/);
  });

  it("再生は、AI との対戦の途中で開いても、記録のとおりの名前のまま", async () => {
    const s = await start("official:standard-pack", "humanVsAi", true);
    await playOn(s, 5, 4, () => {});
    await s.call(() => (s.root.findByType(MobileHeaderMenu).props as any).onOpenReplayViewer());
    const words = wordsOnScreen(s.root.findByType(ReplayViewerModal));
    expect(words.some((text) => text.includes("Player A")) && words.some((text) => text.includes("Player B"))).toBe(true);
    expect(words.filter((text) => text.includes("あなた"))).toEqual([]);
  });

  for (const isDesktop of [true, false]) {
    it(`2人で1つの画面を使うときは、今の名前のまま（${isDesktop ? "PC" : "スマホ"}）`, async () => {
      const words = new Set<string>();
      const s = await start("official:standard-pack", "humanVsHuman", isDesktop);
      await playOn(s, 4, 12, () => wordsOnScreen(s.root).forEach((text) => words.add(text)));
      const all = [...words];
      expect(all.some((text) => text.includes("Player A の行動選択"))).toBe(true);
      expect(all.some((text) => text.includes("Player B の行動選択"))).toBe(true);
      expect(all.filter((text) => text.includes("あなた"))).toEqual([]);
    }, 60_000);
  }
});

describe("終わりの画面", () => {
  it("AI との対戦では「あなたの勝ち」「相手の勝ち」。2人で使うときは、今のまま", () => {
    const show = (viewer: string | undefined, winnerKey: "p1" | "p2") => {
      let renderer!: TestRenderer.ReactTestRenderer;
      const reason = `${NAMES[winnerKey === "p1" ? "p2" : "p1"]} のライフが0になりました`;
      act(() => { renderer = TestRenderer.create(<SeatViewerProvider value={viewer}><GameOverOverlay winnerKey={winnerKey} winnerName={NAMES[winnerKey]} reason={reason} onRestart={() => {}} /></SeatViewerProvider>); });
      const text = textOf(renderer.root);
      act(() => renderer.unmount());
      return text;
    };
    expect(show("p1", "p1")).toMatch(/あなたの勝ち.*相手のライフが0になりました/);
    expect(show("p1", "p2")).toMatch(/相手の勝ち.*あなたのライフが0になりました/);
    expect(show("p1", "p2")).not.toMatch(NAME);
    expect(show(undefined, "p2")).toMatch(/Player B WIN.*Player A のライフが0になりました/);
  });
});

describe("文の中の名前", () => {
  it("今の画面の文が、読める日本語になる", () => {
    for (const [text, words] of [
      ["Player A の行動選択", "あなたの行動選択"],
      ["① 自分 Player A の防壁①（♠5）", "① あなたの防壁①（♠5）"],
      ["② 相手 Player B の一般兵（♣3）", "② 相手の一般兵（♣3）"],
      ["Player A「アップ」", "あなた「アップ」"],
      ["[TURN] ターン交代: Player B (p2) の手番になりました", "[TURN] ターン交代: 相手の手番になりました"],
      ["Player A Player B、Player A", "あなた 相手、あなた"],
      ["→ Player Bの「装備」無効化", "→ 相手の「装備」無効化"],
      ["[FINISH] ゲーム終了: 勝者【Player B】(Player A のライフが0になりました)", "[FINISH] ゲーム終了: 勝者【相手】(あなたのライフが0になりました)"],
      ["双方のライフが0になりました（ターンプレイヤー Player A の負け）", "双方のライフが0になりました（ターンプレイヤー あなたの負け）"],
      ["「Player A」という名前のカード", "「Player A」という名前のカード"],
    ]) {
      expect(withSeatWords(text, NAMES, "p1")).toBe(words);
      expect(withSeatWords(text, NAMES, undefined)).toBe(text);
    }
  });
});
