/** 人どうしで1つの画面を使うとき、次の人に渡すまで、だれの札も出さない（#736） */
import { afterEach, describe, expect, it, vi } from "vitest";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { ActionFeedbackFlash } from "../../ui/game/ActionFeedbackFlash";
import { DebugPanel } from "../../ui/debug/DebugPanel";
import { MobileHeaderMenu } from "../../ui/game/MobileHeaderMenu";
import { PassAndPlayOverlay } from "../../ui/game/PassAndPlayOverlay";
import { PlayerBoard } from "../../ui/game/PlayerBoard";
import { TableBoard } from "../../ui/table/TableBoard";
import { MatchSetupScreen } from "../../ui/playtest/MatchSetupScreen";
import { cardIds, idsIn } from "../decision/hiddenIdLeak";
import { openPlaytest, textOf, useStoppedClock } from "../fixtures/extraOpening/playtestScreen";

useStoppedClock();
afterEach(() => void vi.unstubAllGlobals());

async function startMatch(isDesktop: boolean) {
  const s = await openPlaytest("", isDesktop);
  const setup = () => s.root.findByType(MatchSetupScreen).props as any;
  await s.call(() => setup().onSelectEnvironment("official:standard-pack"));
  await s.call(() => setup().onSelectMatchMode("humanVsHuman"));
  await s.call(() => setup().onStartMatch());
  const isWaiting = () => s.root.findAllByType(PassAndPlayOverlay).length > 0;
  return {
    ...s,
    isWaiting,
    handOver: () => s.call(() => s.root.findByType(PassAndPlayOverlay).props.onReady()),
    players: () => s.root.findAll((n) => n.props.players?.p2?.life)[0].props.players,
    /** 渡すまで、パスを続ける */
    async passUntilHandOver() {
      for (let i = 0; i < 20 && !isWaiting(); i++) {
        const { request, onSubmit } = s.root.findAllByType(DecisionPanel)[0].props as any;
        const pass = Math.max(0, request.patterns.findIndex((p: any) => p.kind === "PASS"));
        await s.call(() => onSubmit({ decisionId: request.decisionId, stateVersion: request.stateVersion, selectedPatternRef: pass }));
      }
      expect(isWaiting()).toBe(true);
    },
  };
}

describe.each([["パソコン", true], ["スマートフォン", false]] as const)("%s", (_, isDesktop) => {
  it("始めるとき、交代するとき、1つ戻したとき、中断の確認を開いたときに、だれの札も画面にない", async () => {
    const s = await startMatch(isDesktop);
    const seen: string[] = [];
    let cards: string[] = [];
    // パソコンは卓が1つ、スマートフォンは一覧の盤面が2つ（#740）
    const boards = () => s.root.findAllByType((isDesktop ? TableBoard : PlayerBoard) as any);
    const check = (where: string) => {
      const text = s.screen();
      const boards = [PlayerBoard, TableBoard, DecisionPanel, DebugPanel].flatMap((part) => s.root.findAllByType(part as any));
      if (boards.length > 0) seen.push(`${where}: 盤面・選択肢・デバッグが残っている`);
      if (idsIn(text, cards).length > 0) seen.push(`${where}: 札の ID ${idsIn(text, cards)}`);
    };
    check("始めるとき");
    await s.handOver();
    // 渡した後は、盤面と手札が出る
    const { p1, p2 } = s.players();
    cards = [...cardIds(p1), ...cardIds(p2)];
    // 切札のない形式なので、切札の欄は出さない（#752）
    expect(boards().map((b) => b.props.hasTrumpZone)).toEqual(isDesktop ? [false] : [false, false]);
    expect(idsIn(s.screen(), cards).length).toBeGreaterThan(0);
    // デバッグを開いたままでも、渡す間は消える
    await s.call(() => s.root.findByType(MobileHeaderMenu).props.onToggleDebug?.(true));
    if (!isDesktop) await s.call(() => s.root.findByType(MobileHeaderMenu).props.onOpenDebugModal());

    await s.passUntilHandOver();
    check("交代するとき");
    const [toSetup] = s.buttons((id) => id === "pass-and-play-return-to-setup");
    await s.press(toSetup, "対戦を中断して対戦設定に戻る");
    expect(s.isWaiting()).toBe(false); // 渡す画面の代わりに、確認が出ている
    check("中断の確認");
    await s.press(s.buttons((_id, n) => textOf(n) === "対戦を続ける")[0], "対戦を続ける");
    check("確認を閉じたとき");
    await s.handOver();
    expect(boards()).toHaveLength(isDesktop ? 1 : 2);

    await s.press(s.buttons((_id, n) => n.props["aria-label"] === "1つ前の判断に戻る")[0], "1つ戻る");
    check("1つ戻したとき");
    expect(seen).toEqual([]);
  });
});

it("スマートフォンの幅でも、知らせの文を途中で切らない（2行になる）", async () => {
  const { default: TestRenderer } = await import("react-test-renderer");
  const text = "選べるものがなく、効果を発揮せずに解決されました";
  const { root } = TestRenderer.create(
    <ActionFeedbackFlash item={{ id: "1", category: "action", mainText: "Player A「クイックオープン」", subText: text, detailBadge: "不発" }} />
  );
  const holders = root.findAll((n) => typeof n.type === "string" && textOf(n).includes(text));
  expect(holders.length).toBeGreaterThan(0);
  for (const { props } of holders) expect(props.className ?? "").not.toMatch(/truncate|line-clamp|text-ellipsis|whitespace-nowrap/);
});
