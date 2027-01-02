/** AI との対戦で、アクションを使った人から見た「対戦相手」を、あなたから見た言葉にする（#799） */
import React from "react";
import TestRenderer from "react-test-renderer";
import { describe, expect, it } from "vitest";
import { ActionFeedbackComposer, ActionFeedbackItem } from "../../engine/session/playtest/ActionFeedbackComposer";
import type { PlaytestPresentationEvent } from "../../engine/session/playtest/PlaytestPresentationEvent";
import { ViewerAwareGameEventFormatter } from "../../engine/session/playtest/ViewerAwareGameEventFormatter";
import { AnimeCutIn } from "../../ui/anime/AnimeCutIn";
import { AnimeScene, composeAnimeScenes } from "../../ui/anime/animeScenes";
import { SeatViewerProvider } from "../../ui/anime/seat";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { ActionFeedbackFlash } from "../../ui/game/ActionFeedbackFlash";
import { GameLog } from "../../ui/game/GameLog";
import { GameStatusBar } from "../../ui/game/GameStatusBar";
import { textOf } from "../fixtures/extraOpening/playtestScreen";
import { act, Board, extraRules, passAll, play, waiting } from "../rules-vnext/extraGame";
import { pairBoard } from "../rules-vnext/extraPairs";

type Viewer = "p1" | "p2" | undefined;
const copy = (value: any) => JSON.parse(JSON.stringify(value));

/** 見る人 viewer の画面。viewer がなければ、2人で使う画面 */
function show(viewer: Viewer, element: React.ReactElement): string {
  let screen!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => { screen = TestRenderer.create(<SeatViewerProvider value={viewer}>{element}</SeatViewerProvider>); });
  const text = textOf(screen.root);
  TestRenderer.act(() => screen.unmount());
  return text;
}

/** run の間に起きたことから、画面と同じやり方で、対戦ログ・上の知らせ・「EVENT」・演出を作る。不発を書いた所だけを返す */
function fizzleOnScreen({ session }: Board, viewer: Viewer, run: () => void) {
  const events: PlaytestPresentationEvent[] = [];
  const flashes: ActionFeedbackItem[] = [];
  const scenes: AnimeScene[] = [];
  const original = session.submitDecision.bind(session);
  session.submitDecision = (response: any) => {
    const prevState = copy(session.state);
    const seen = session.logRecorder.getMatchLog().events.length;
    const step = original(response);
    const nextState = copy(session.state);
    const all = session.logRecorder.getMatchLog().events;
    const shown = ViewerAwareGameEventFormatter.formatStateTransition(prevState, nextState, viewer, all.slice(seen), all);
    events.push(...shown);
    flashes.push(...ActionFeedbackComposer.compose(shown));
    scenes.push(...composeAnimeScenes({ events: shown, prevState, nextState, viewer, shownStates: [prevState, nextState], components: extraRules.components }));
    return step;
  };
  run();
  const isFizzle = (text = "") => text.includes("効果を発揮せずに");
  const [event] = events.filter((e) => isFizzle(e.message));
  const [flash] = flashes.filter((f) => isFizzle(f.subText));
  const [scene] = scenes.filter((s) => s.lines.some(isFizzle));
  const { state } = session;
  return {
    message: event.message,
    log: show(viewer, <GameLog logs={[{ id: "1", level: "event", message: event.message, timestamp: "" }]} />),
    flash: show(viewer, <ActionFeedbackFlash item={flash} />),
    event: show(viewer, <GameStatusBar turnPlayer={state.turnPlayer} chancePlayer={state.chancePlayer} turnCount={1} players={state.players} latestEventMessage={event.message} />),
    scene: show(viewer, <AnimeCutIn playing={{ scene, duration: 1000 } as any} bottomPlayer={viewer ?? "p1"} onSkip={() => {}} onSkipAll={() => {}} />),
  };
}

/** 内乱を使った後の手札は、使った人が2枚、もう一方が1枚。条件に合わなくても、リクエストはできる */
const civilWar = () => pairBoard({ trumps: ["C5"], field: ["-S6"], hand: ["C9", "S2", "S3"] }, { hand: ["H2"] });
const useCivilWar = ({ session, me }: Board) => { play(session, me, "action.civilWar", ["C9"]); passAll(session); };
/** 相手の場に、キャラクターがいない */
const sweep = () => pairBoard({ field: ["CJ+S5"] });
const useSweep = ({ session }: Board) => act(session, { action: "action.knightSweep" });

describe("不発の理由の「対戦相手」が、だれのことか分かる", () => {
  for (const [name, start, use, reason] of [
    ["内乱", civilWar, useCivilWar, "手札のほうが少なく"],
    ["薙払", sweep, useSweep, "キャラクターがいないため"],
  ] as const) {
    it(`AI が${name}を使って不発になると、理由に「あなたの${reason}」と出る（対戦ログ、上の知らせ、EVENT、演出）`, () => {
      const b = start();
      const shown = fizzleOnScreen(b, b.foeKey, () => use(b));
      expect(shown.log).toContain(`「${name}」は あなたの${reason}、効果を発揮せずに解決されました (発動者: 相手)`);
      expect(shown.event).toContain(`「${name}」は あなたの${reason}、効果を発揮せずに解決されました (発動者: 相手)`);
      expect(shown.flash).toContain(`相手「${name}」`);
      for (const text of [shown.flash, shown.scene]) expect(text).toContain(`あなたの${reason}、効果を発揮せずに解決されました`);
      for (const text of [shown.log, shown.flash, shown.event, shown.scene]) expect(text).not.toContain("対戦相手");
    });

    it(`あなたが${name}を使って不発になると、理由に「相手の${reason}」と出る`, () => {
      const b = start();
      const shown = fizzleOnScreen(b, b.myKey, () => use(b));
      expect(shown.log).toContain(`「${name}」は 相手の${reason}、効果を発揮せずに解決されました (発動者: あなた)`);
      for (const text of [shown.flash, shown.scene]) expect(text).toContain(`相手の${reason}、効果を発揮せずに解決されました`);
      for (const text of [shown.log, shown.flash, shown.event, shown.scene]) expect(text).not.toContain("対戦相手");
    });

    it(`2人で使う画面の${name}と、残る記録の文は、今のまま`, () => {
      const b = start();
      const shown = fizzleOnScreen(b, undefined, () => use(b));
      expect(shown.message).toBe(`[RESOLVE] 「${name}」は対戦相手の${reason}、効果を発揮せずに解決されました (発動者: ${b.me.name})`);
      for (const text of [shown.log, shown.event]) expect(text).toContain(shown.message);
      for (const text of [shown.flash, shown.scene]) expect(text).toContain(`対戦相手の${reason}、効果を発揮せずに解決されました`);
    });
  }
});

describe("相手のアクションの効果で、あなたが選ぶ画面", () => {
  const noteOf = (mode: "AI" | "2人") => {
    const b = pairBoard({ field: ["CJ+S5"] }, { field: ["C5", "C6"] });
    act(b.session, { action: "action.knightSweep" });
    expect(waiting(b.session).playerId).toBe(b.foeKey);
    const text = show(mode === "AI" ? b.foeKey : undefined, <DecisionPanel request={waiting(b.session)} onSubmit={() => {}} />);
    return { text, user: b.me.name };
  };

  it("AI の薙払であなたの兵士を選ぶとき、「相手の」は1回だけ出る", () => {
    const { text } = noteOf("AI");
    expect(text).toContain("相手の「薙払」の効果");
    expect(text).not.toContain("相手のアクション");
  });

  it("2人で使う画面では、今のまま「相手のアクション」の札も出る", () => {
    const { text, user } = noteOf("2人");
    expect(text).toContain(`${user} の「薙払」の効果相手のアクション`);
  });
});
