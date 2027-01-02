/** 画面に出さなかった、墓地の一番上の選び直し（#738）があった対戦でも、「1つ戻す」が使え、途中のエラーが知らせに出る */
import { afterEach, expect, it, vi } from "vitest";
import type { DecisionRequest } from "../../domain/decision/DecisionRequest";
import * as submitting from "../../engine/playtest/submitWithUnaskedChoices";
import { GameSession } from "../../engine/session/GameSession";
import { MobileHeaderMenu } from "../../ui/game/MobileHeaderMenu";
import { MatchSetupScreen } from "../../ui/playtest/MatchSetupScreen";
import { openPlaytest, useStoppedClock } from "../fixtures/extraOpening/playtestScreen";
import { textOf } from "../ui/playtestScreen";

useStoppedClock();
afterEach(() => void vi.unstubAllGlobals());

/** 種を決めて、マスター＋エクストラで、でたらめに選ぶ AI と対戦を始める。墓地の一番上は自動で選ぶ設定。人も、でたらめに選ぶ */
const start = async (seed: number) => {
  const { root, call, buttons, press } = await openPlaytest("");
  const setup = () => root.findByType(MatchSetupScreen).props as any;
  await call(() => setup().onSelectEnvironment("official:mast-extra"));
  await call(() => setup().onSelectMatchMode("humanVsAi"));
  await call(() => setup().onSelectPolicyId("seededRandom"));
  await call(() => setup().onSeedModeChange("manual"));
  await call(() => setup().onSeedInputChange(String(seed)));
  for (const [kind, labels] of [["trump", ["♠J", "♦8"]], ["scenario", ["♦K", "♦7", "♥8"]], ["rare", ["Joker"]]] as const) {
    for (const label of labels) await press(buttons((id, n) => id === `${kind}-candidate-card` && n.props["aria-label"] === label)[0], label);
    await press(buttons((id) => id === `confirm-${kind}-button`)[0], kind);
  }
  await press(buttons((id) => id === "start-match-button")[0], "対戦開始");
  await call(() => root.findByType(MobileHeaderMenu).props.onSelectGraveTopSelectionMode("auto"));
  const panel = () => root.findAll((n) => typeof n.props.onSubmit === "function" && n.props.request?.patterns)[0]?.props as { request: DecisionRequest; onSubmit: (response: object) => void };
  let state = seed;
  const random = () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
  const play = () => call(() => {
    const { request, onSubmit } = panel();
    return onSubmit({ decisionId: request.decisionId, stateVersion: request.stateVersion, selectedPatternRef: Math.floor(random() * request.patterns.length) });
  });
  const undo = () => press(buttons((_, n) => n.props["aria-label"] === "1つ前の判断に戻る")[0], "1つ戻る");
  /** 診断データの保存を押して、保存されたファイルの中身を読む */
  const save = async () => {
    let file: Blob | undefined;
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => ((file = blob as Blob), "blob:test"));
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.stubGlobal("document", { createElement: () => ({ click: () => {} }), body: { appendChild: () => {}, removeChild: () => {} } });
    await press(buttons((_, n) => textOf(n).includes("診断データを保存"))[0], "診断データを保存");
    return JSON.parse(await file!.text());
  };
  return { play, undo, save, text: () => textOf(root), request: () => panel()?.request };
};

// 種と回数は、選び直しの2手後になる所を探して決めた（すぐ後だと、履歴に抜けがあっても、戻した画面が同じになる）
it.each([
  { seat: "AI の席", seed: 20, moves: 35, isAi: true },
  { seat: "自動の設定の、自分の席", seed: 71, moves: 31, isAi: false },
])("$seat の選び直しがあった後に、1つ選んでから戻すと、選ぶ前の画面に戻る", async ({ seed, moves, isAi }) => {
  const submitted = vi.spyOn(submitting, "submitWithUnaskedChoices");
  const s = await start(seed);
  for (let i = 0; i < moves; i++) await s.play();
  const unasked = submitted.mock.results.flatMap((r) => (r.type === "return" ? r.value.unasked : []));
  expect(unasked.map((u) => [u.policy !== undefined, u.request.source.type])).toEqual([[isAi, "ZONE_TOP_SELECTION"]]);

  const { source, playerId, patterns, observation } = structuredClone(s.request());
  await s.play();
  expect(s.request().observation).not.toEqual(observation);
  await s.undo();
  expect(s.request()).toMatchObject({ source, playerId, patterns, observation });
});

it.each([
  { seat: "AI の席", seed: 20, title: "AI Policy 実行時エラー", category: "AI_ERROR" },
  { seat: "自動の設定の、自分の席", seed: 71, title: "操作エラー", category: "DECISION_ERROR" },
])("$seat の選び直しで例外が出たら、すぐに、対戦が止まったと知らせる。例外の文は、画面には出さず、診断データに入れる", async ({ seed, title, category }) => {
  const s = await start(seed);
  const submit = GameSession.prototype.submitDecision;
  let failed = 0;
  // 選び直しへの答えだけを失敗させる。その前の手は、ふつうに受け付ける
  vi.spyOn(GameSession.prototype, "submitDecision").mockImplementation(function (this: GameSession, response) {
    const source = this.pendingDecision?.source;
    if (source?.type !== "ZONE_TOP_SELECTION" || source.reason !== "CARD_REMOVED") return submit.call(this, response);
    failed++;
    throw new Error("カードがありません: p2-c-HK (fail-closed)");
  });
  for (let i = 0; i < 40 && failed === 0; i++) await s.play();
  expect(failed).toBe(1);
  expect(s.text()).toContain(title);
  expect(s.text()).toContain("対戦が安全に停止しました");
  expect(s.text()).not.toContain("p2-c-HK");
  const { traces } = await s.save();
  expect(traces.filter((t: any) => t.category === category)).toEqual([expect.objectContaining({ message: expect.stringContaining("p2-c-HK") })]);
});
