/** アニメーションモード（#792）。アクションの演出と、どちらの人かの札 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TestRenderer, { act } from "react-test-renderer";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { hideUnitIds } from "../../engine/decision/hiddenNames";
import type { GameSession } from "../../engine/session/GameSession";
import { ViewerAwareGameEventFormatter } from "../../engine/session/playtest/ViewerAwareGameEventFormatter";
import { AnimeCutIn } from "../../ui/anime/AnimeCutIn";
import { AnimeScene, composeAnimeScenes } from "../../ui/anime/animeScenes";
import * as animeScenes from "../../ui/anime/animeScenes";
import { SEAT_COLORS, seatWord, withSeatWords } from "../../ui/anime/seat";
import { AnimeQueueController, CROWDED, sceneDuration, useAnimeQueue } from "../../ui/anime/useAnimeQueue";
import { ActionFeedbackFlash } from "../../ui/game/ActionFeedbackFlash";
import { BattleRelationPresenter } from "../../ui/game/BattleRelationPresenter";
import { MobileHeaderMenu } from "../../ui/game/MobileHeaderMenu";
import { PassAndPlayOverlay } from "../../ui/game/PassAndPlayOverlay";
import { PlayerObservationPresenter } from "../../ui/game/PlayerObservationPresenter";
import { MatchSetupScreen } from "../../ui/playtest/MatchSetupScreen";
import { resetPreferencesInMemoryForTesting, savePlaytestUserPreferences, validateAndNormalizePreferences } from "../../ui/preferences/PlaytestUserPreferences";
import { TableBoard } from "../../ui/table/TableBoard";
import { openPlaytest, passTime, useStoppedClock } from "../fixtures/extraOpening/playtestScreen";
import { board, extraGame, extraRules, pass, play, settle, submit, unitOf } from "../rules-vnext/extraGame";
import { pairBoard } from "../rules-vnext/extraPairs";

/** いつも同じ順の、でたらめな数 */
const randomOf = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

/** 手を1つ、でたらめに選ぶ。先にアクションの種類を選ぶので、対象の多いアクションに偏らない */
function chooseAny(request: any, random: () => number): number {
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
  const kindOf = (p: any): string => (p.kind === "ACTION" ? request.catalog.actions[p.actionSelectionRef].actionId : p.kind);
  if (request.patterns.length === 0) return 0;
  const kind = pick([...new Set<string>(request.patterns.map(kindOf))]);
  return pick(request.patterns.map((p: any, at: number) => (kindOf(p) === kind ? at : -1)).filter((at: number) => at >= 0));
}

const ANIME: NonNullable<React.ComponentProps<typeof TableBoard>["anime"]> = { playing: null, onSkip: () => {}, onSkipAll: () => {} };
const copy = (value: any) => JSON.parse(JSON.stringify(value));

function html(session: GameSession, viewer: string, anime?: typeof ANIME): string {
  const observation = ObservationFactory.createObservation(session.state, viewer, { components: extraRules.components });
  const side = (owner: string) => PlayerObservationPresenter.buildPlayerViewModel(owner, observation, session.state, viewer as any);
  return renderToStaticMarkup(
    <TableBoard
      top={side(viewer === "p1" ? "p2" : "p1")}
      bottom={side(viewer)}
      hasTrumpZone
      allPlayersFog={observation.players.flatMap((p) => p.fog)}
      requests={hideUnitIds(session.state.stage.requests as any[], session.state, viewer)}
      battleRelationMap={BattleRelationPresenter.buildPresentationMap(session.state, observation)}
      anime={anime}
    />
  );
}

/** run の間の1つ1つの判断から、画面と同じやり方で、見る人 viewer の演出を作る */
function scenesOf(session: GameSession, viewer: "p1" | "p2" | undefined, run: () => void): AnimeScene[] {
  const scenes: AnimeScene[] = [];
  const original = session.submitDecision.bind(session);
  session.submitDecision = (response: any) => {
    const prevState = copy(session.state);
    const seen = session.logRecorder.getMatchLog().events.length;
    const step = original(response);
    const nextState = copy(session.state);
    const all = session.logRecorder.getMatchLog().events;
    const events = ViewerAwareGameEventFormatter.formatStateTransition(prevState, nextState, viewer, all.slice(seen), all);
    scenes.push(...composeAnimeScenes({ events, prevState, nextState, viewer, shownStates: [prevState, nextState], components: extraRules.components }));
    return step;
  };
  run();
  session.submitDecision = original;
  return scenes;
}
const scene = (over: Partial<AnimeScene> = {}): AnimeScene => ({ id: "s", kind: "effect", title: "アップ", lines: [], cards: [], isPlayed: false, cancelled: [], ...over });

describe("どちらの人か", () => {
  it("オフなら、今までの卓と同じ。オンにしても、演出の間のほかは、どちらの人かの札が増えるだけで、カードは変わらない", () => {
    const { session, me, myKey } = pairBoard({ field: ["S5", "-H9", "SJ+H5"], trumps: ["-CA"] }, { field: ["H9", "-S8"] });
    unitOf(me, "S5").state = "drive";
    const off = html(session, myKey);
    expect(off).not.toMatch(/bp-(cutin|seat|plate-seated)/);
    const on = html(session, myKey, ANIME);
    expect(on.match(/bp-seat/g)).toHaveLength(2);
    expect(on.replace(/<span class="bp-seat"[^>]*>(.*?)<\/span>/g, '<span class="bp-plate-name">$1</span>')).toBe(off);
  });

  it("どちらの人かが、名札とステージで分かる。見る人が決まっていれば「あなた」「相手」、2人で使う画面では名前。色は人で決まり、席で変わらない", () => {
    const { session, me, foe, myKey, foeKey } = board({ field: ["S5"], hand: ["H3", "C2"] }, { field: ["D6"] });
    play(session, me, "action.up", ["H3"], unitOf(me, "S5").unitId);
    const seats = (viewer: string, anime: typeof ANIME) => {
      const markup = html(session, viewer, anime);
      for (const [, key, style] of markup.matchAll(/data-seat="(\w+)" style="([^"]*)"/g)) expect(style).toContain(SEAT_COLORS[key].team);
      return { markup, tags: [...markup.matchAll(/data-seat="(\w+)"[^>]*>(.*?)</g)].map(([, key, word]) => [key, word]) };
    };
    // 奥の名札、手前の名札、ステージのリクエストの順
    const mine = seats(myKey, { ...ANIME, viewer: myKey });
    expect(mine.tags).toEqual([[foeKey, "相手"], [myKey, "あなた"], [myKey, "あなた"]]);
    expect(mine.markup).toContain(`bp-plate-name">${me.name}<`); // 記録の「Player A」と結べるように、元の名前も残す
    expect(mine.markup).toMatch(/→ <span class="">あなたの 一般兵/);
    const theirs = seats(foeKey, { ...ANIME, viewer: foeKey });
    expect(theirs.tags).toEqual([[myKey, "相手"], [foeKey, "あなた"], [myKey, "相手"]]);
    expect(theirs.markup).toMatch(/→ <span class="">相手の 一般兵/);
    const shared = seats(myKey, ANIME);
    expect(shared.tags).toEqual([[foeKey, foe.name], [myKey, me.name], [myKey, me.name]]);
    expect(shared.markup).not.toContain("あなた");
  });
});

describe("アクションの演出", () => {
  /** me がアップを使い、foe がカウンターで打ち消す */
  const countered = (viewer?: "myKey" | "foeKey") => {
    const b = board({ field: ["S5"], hand: ["H3", "S9"] }, { hand: ["C7", "D9"] });
    const scenes = scenesOf(b.session, viewer ? b[viewer] : undefined, () => {
      play(b.session, b.me, "action.up", ["H3"], unitOf(b.me, "S5").unitId);
      pass(b.session);
      play(b.session, b.foe, "action.counter", ["C7"]);
      pass(b.session);
      pass(b.session);
      settle(b.session);
    });
    return { ...b, scenes };
  };

  it("カウンターは、使ったときと、打ち消したときに出る。何を打ち消したかが、見る人に合わせた言葉で分かる", () => {
    const words = { myKey: "あなたの「アップ」が打ち消された", foeKey: "相手の「アップ」を打ち消した" };
    for (const viewer of ["myKey", "foeKey"] as const) {
      const { scenes, me, foeKey } = countered(viewer);
      expect(scenes.map((s) => [s.kind, s.title])).toEqual([["request", "アップ！"], ["request", "カウンター！"], ["cancel", "カウンター！"]]);
      expect(scenes[1].lines).toEqual([`→ ${viewer === "myKey" ? "あなた" : "相手"}の「アップ」`]);
      expect(scenes.map((s) => s.actorName)).toEqual(viewer === "myKey" ? ["あなた", "相手", "相手"] : ["相手", "あなた", "あなた"]);
      expect(JSON.stringify(scenes)).not.toContain(me.name);
      const cancel = scenes[2];
      expect(cancel.lines).toEqual([words[viewer]]);
      expect(cancel.actor).toBe(foeKey);
      expect(cancel.cards).toEqual([{ suit: "C", rank: "7" }]);
      expect(cancel.cancelled).toMatchObject([{ name: "アップ", owner: foeKey === "p1" ? "p2" : "p1", cards: [{ suit: "H", rank: "3" }] }]);
    }
    const shared = countered();
    expect(shared.scenes[2].lines).toEqual([`${shared.me.name} の「アップ」を打ち消した`]);
    expect(shared.scenes.map((s) => s.actorName)).toEqual([shared.me.name, shared.foe.name, shared.foe.name]);
  });

  it("打ち消しの場面には、アクションの名前、結果、打ち消された札とバツ印が描かれる。演出は、卓の上に出る", () => {
    const { session, scenes, foeKey, myKey } = countered("foeKey");
    expect(html(session, myKey, { ...ANIME, playing: { scene: scenes[2], duration: 1700 } })).toContain('data-testid="anime-cutin"');
    expect(html(session, myKey, ANIME)).not.toContain('data-testid="anime-cutin"');
    const markup = renderToStaticMarkup(<AnimeCutIn playing={{ scene: scenes[2], duration: 1700 }} bottomPlayer={foeKey} onSkip={() => {}} onSkipAll={() => {}} />);
    expect(markup).toContain("カウンター！");
    expect(markup).toContain("相手の「アップ」を打ち消した");
    expect(markup).toContain("bp-cutin-cross");
    expect(markup.match(/data-face="up"/g)).toHaveLength(2);
    expect(markup).toContain("bp-cutin-own");
    expect(renderToStaticMarkup(<AnimeCutIn playing={{ scene: scenes[2], duration: 1700 }} bottomPlayer={myKey} onSkip={() => {}} onSkipAll={() => {}} />)).toContain("bp-cutin-foe");
  });

  it("アップとダウンは、対象とサイズの増減が分かる。サイズが0以下になれば、墓地へ", () => {
    const { session, me, foe, myKey } = board({ field: ["S5"], hand: ["H3", "C2", "S9", "C3"] }, { field: ["D6"], hand: ["D9"] });
    const use = (action: string, key: string, unit: any) => scenesOf(session, myKey, () => { play(session, me, action, [key], unit.unitId); pass(session); pass(session); settle(session); });
    const up = use("action.up", "H3", unitOf(me, "S5")).at(-1)!;
    expect(up).toMatchObject({ kind: "effect", title: "アップ" });
    expect(up.lines).toEqual(["あなたの 一般兵 ♠5 のサイズ +3"]);
    const down = use("action.down", "S9", unitOf(foe, "D6")).at(-1)!;
    expect(down).toMatchObject({ kind: "effect", title: "ダウン" });
    expect(down.lines[0]).toMatch(/^相手の 一般兵 [♢♦]6 が墓地へ/);
  });

  it("アクションの結果は、記録で解決より先に書かれていても、そのアクションの場面に出す。コストでドライブ状態にしたことは、結果に書かない", () => {
    const { session, me, foe, myKey, foeKey } = board({ field: ["S5", "-H9"] }, { field: ["-S8", "D6"] });
    const prevState = copy(session.state);
    const [killed, paid] = [unitOf(foe, "D6"), unitOf(me, "H9")];
    foe.field = foe.field.filter((u: any) => u !== killed);
    paid.state = "drive";
    session.state.stage.history = [...(session.state.stage.history ?? []), { id: "r1", controller: myKey, actionId: "action.x", action: { name: "薙払", type: "ability" }, keyCards: [] }];
    const event = (over: object) => ({ id: JSON.stringify(over), message: "", ...over }) as any;
    const scenes = composeAnimeScenes({
      prevState, nextState: copy(session.state), viewer: foeKey, shownStates: [], components: extraRules.components,
      events: [
        event({ kind: "COST_PAID" }), event({ kind: "UNIT_STATE_CHANGED", unitId: paid.unitId, unitLabel: "防壁①", toState: "drive" }),
        event({ kind: "UNIT_DEFEATED", unitId: killed.unitId, unitLabel: "一般兵 ♦6" }), event({ kind: "ACTION_RESOLVED", requestId: "r1", actionName: "薙払", actorPlayerId: myKey }),
      ],
    });
    expect(scenes).toMatchObject([{ title: "薙払！", lines: ["一般兵 ♦6 が墓地へ"] }]);
  });

  it("効果でユニットの向きが変わったら、ドライブ状態かチャージ状態になったと書く", () => {
    const { session, me, myKey } = board({ field: ["S5"] }, {});
    const { unitId } = unitOf(me, "S5");
    const state = copy(session.state);
    const lines = (toState: string) => composeAnimeScenes({
      prevState: state, nextState: state, viewer: myKey, shownStates: [], components: extraRules.components,
      events: [{ kind: "ACTION_RESOLVED", id: "a", message: "", actionName: "ツイスト", actorPlayerId: myKey }, { kind: "UNIT_STATE_CHANGED", id: "b", message: "", unitId, unitLabel: `${me.name} の 一般兵 ♠5`, toState }] as any,
    })[0].lines;
    expect([lines("drive"), lines("charge")]).toEqual([["あなたの 一般兵 ♠5 がドライブ状態になった"], ["あなたの 一般兵 ♠5 がチャージ状態になった"]]);
  });

  it("場に出た防壁は枚数、アタックとブロックは体数を書く。伏せた防壁の中身は、だれが見ても書かない", () => {
    const { session, me, myKey, foeKey } = board({ field: ["S5"] }, { field: ["D6"] });
    const prevState = copy(session.state);
    session.state.stage.history = [...(session.state.stage.history ?? []), { id: "r1", controller: myKey, actionId: "action.x", action: { name: "防壁設置", type: "normal" }, keyCards: [] }];
    const scenesWith = (rank: string, viewer: "p1" | "p2" | undefined) => {
      const nextState = copy(session.state);
      const [mine, foes] = [nextState.players[myKey].field, nextState.players[foeKey].field];
      mine.push({ ...copy(mine[0]), unitId: "new", componentId: "character.bulwark", face: "down", cards: [{ suit: "C", rank }] });
      mine[0].battle = { role: "attacker" };
      foes[0].battle = { role: "blocker" };
      return composeAnimeScenes({ events: [{ kind: "ACTION_RESOLVED", id: "a", message: "", requestId: "r1", actionName: "防壁設置", actorPlayerId: myKey } as any], prevState, nextState, viewer, shownStates: [prevState, nextState], components: extraRules.components });
    };
    const lines = [...scenesWith("8", myKey)[0].lines].sort();
    expect(lines).toEqual(["あなたの 1体がアタック", "あなたの防壁が 1枚 増えた", "相手の 1体がブロック"].sort());
    expect(scenesWith("8", undefined)[0].lines).toContain(`${me.name} の防壁が 1枚 増えた`);
    for (const viewer of [myKey, foeKey, undefined]) expect(scenesWith("K", viewer)).toEqual(scenesWith("8", viewer));
  });

  // 上: 使った札を置くとき。下: 打ち消された札を置くときで、カウンターは、まだステージにある
  it.each([[0], [1]])("墓地の一番上を選ぶ間に、打ち消しと解決の記録が分かれても、演出は1回にまとまる（%i）", (staged) => {
    const { session, myKey } = board({}, {});
    const request = (id: string, name: string, targets: object[] = []) => ({ id, controller: myKey, actionId: name, action: { name, type: "normal" }, keyCards: [{ id, suit: "S", rank: "2" }], targets, status: "requested" });
    const [supply, counter] = [request("r1", "防壁補充"), request("r2", "カウンター", [{ type: "request", requestId: "r1" }])];
    const at = (requests: object[], history: object[], more = {}) => ({ ...copy(session.state), stage: { requests, history }, ...more });
    const event = (over: object) => ({ id: JSON.stringify(over), message: "", actorPlayerId: myKey, ...over }) as any;
    const states = [at([supply, counter], []), at([counter].slice(0, staged), [supply], { pendingGraveTopSelections: [{}] }), at([], [supply, counter])];
    const step = (i: number, events: any[]) => composeAnimeScenes({ events, prevState: states[i], nextState: states[i + 1], shownStates: states, components: extraRules.components });
    const first = step(0, [event({ kind: "REQUEST_CANCELLED", requestId: "r1", actionName: "防壁補充" })]);
    const second = step(1, [event({ kind: "ACTION_RESOLVED", requestId: "r2", targetRequestId: "r1", actionName: "カウンター" })]);
    expect(first).toMatchObject([{ kind: "cancel", title: "カウンター！", cancelled: [{ name: "防壁補充" }] }]);
    const queue = new AnimeQueueController();
    queue.enqueue([...first, ...second]);
    expect(queue.getWaitingCount()).toBe(0);
    queue.reset(); // 1つ戻して、もう一度解決したら、また見せる
    queue.enqueue(second);
    expect(queue.getPlaying()?.scene.title).toBe("カウンター");
    queue.dispose();
  });

  it("相手がステージに積まずに使った札は、伏せたまま出す。ステージに見えている札は、表で出す", () => {
    const { session, me, myKey, foeKey } = board({ field: ["S5"], hand: ["H3", "S9"] }, {});
    const prevState = copy(session.state);
    play(session, me, "action.up", ["H3"], unitOf(me, "S5").unitId);
    const nextState = copy(session.state);
    const cards = (viewer: "p1" | "p2", shownStates: any[]) => composeAnimeScenes({ events: [], prevState, nextState, viewer, shownStates, components: extraRules.components })[0].cards;
    expect(cards(foeKey, [prevState, nextState])).toEqual([{ suit: "H", rank: "3" }]);
    expect(cards(foeKey, [prevState])).toEqual([{ visibility: "HIDDEN" }]);
    expect(cards(myKey, [prevState])).toEqual([{ suit: "H", rank: "3" }]);
    const hidden = scene({ cards: cards(foeKey, [prevState]), actor: myKey });
    const markup = renderToStaticMarkup(<AnimeCutIn playing={{ scene: hidden, duration: 1000 }} bottomPlayer={foeKey} onSkip={() => {}} onSkipAll={() => {}} />);
    expect(markup).toContain('data-face="down"');
    expect(markup).not.toMatch(/data-face="up"|♡|♥/);
  });

  it("ダメージ、ドロー、ターンの場面も、だれのことかが言葉と色で分かる", () => {
    const { session, myKey, foeKey, me, foe } = board({}, {});
    const state = copy(session.state);
    const event = (kind: string, key: string, over: object) => ({ id: kind + key, kind, message: "", actorPlayerId: key, actorName: state.players[key].name, ...over }) as any;
    const titles = (viewer: "p1" | "p2" | undefined) => composeAnimeScenes({
      prevState: state, nextState: state, viewer, shownStates: [], components: extraRules.components,
      events: [event("DAMAGE", foeKey, { damageAmount: 2, remainingLifeDisplay: "8" }), event("TURN_CHANGED", foeKey, {}), event("DRAW", myKey, { drawCount: 2 })],
    });
    expect(titles(myKey).map((s) => [s.title, s.actor])).toEqual([["相手に 2 ダメージ！", foeKey], ["相手のターン", foeKey], ["あなたが 2枚 ドロー", myKey]]);
    expect(titles(myKey)[0].lines).toEqual(["残りライフ 8"]);
    expect(titles(undefined).map((s) => s.title)).toEqual([`${foe.name} に 2 ダメージ！`, `${foe.name} のターン`, `${me.name} が 2枚 ドロー`]);
    for (const s of titles(myKey)) {
      const markup = renderToStaticMarkup(<AnimeCutIn playing={{ scene: s, duration: 1000 }} bottomPlayer={myKey} onSkip={() => {}} onSkipAll={() => {}} />);
      expect(markup).toContain(`--team:${SEAT_COLORS[s.actor!].team}`);
      expect(markup).toContain(s.actor === myKey ? "bp-cutin-own" : "bp-cutin-foe");
    }
  });

  it("効果の途中で選ぶアクション（B・J）は、選ぶたびに、そこまでの結果を見せる。後の「解決した」は出さない", () => {
    const { session, me, myKey, foeKey } = board({ field: ["-S5"], hand: ["SA", "HJ"] }, { field: ["-D6"] });
    const queue = new AnimeQueueController();
    const shown: Array<[string, string[]]> = [];
    let hiddenHalfway = 0;
    let prevState = copy(session.state);
    let seen = session.logRecorder.getMatchLog().events.length;
    const show = (viewer: "p1" | "p2") => {
      const nextState = copy(session.state);
      const log = session.logRecorder.getMatchLog().events;
      // 画面に出ていないアクションなら、相手には、途中の場面でもキーカードを見せない
      const foeEvents = ViewerAwareGameEventFormatter.formatStateTransition(prevState, nextState, foeKey, log.slice(seen), log);
      const unseen = composeAnimeScenes({ events: foeEvents, prevState, nextState, viewer: foeKey, shownStates: [], components: extraRules.components });
      hiddenHalfway += unseen.filter((s) => s.id.startsWith("halfway-")).length;
      expect(unseen.flatMap((s) => s.cards).every((card) => "visibility" in card)).toBe(true);
      const events = ViewerAwareGameEventFormatter.formatStateTransition(prevState, nextState, viewer, log.slice(seen), log);
      const scenes = composeAnimeScenes({ events, prevState, nextState, viewer, shownStates: [prevState, nextState], components: extraRules.components });
      queue.enqueue(scenes);
      while (queue.getPlaying()) { const { scene } = queue.getPlaying()!; shown.push([scene.title, [...scene.lines]]); queue.skip(); }
      [prevState, seen] = [nextState, log.length];
      return scenes;
    };
    play(session, me, "action.bj", ["SA", "HJ"]);
    show(myKey);
    pass(session);
    pass(session);
    const life = (key: string) => (key === "p1" ? "Player A" : "Player B");
    const [halfway] = show(myKey);
    expect(halfway).toMatchObject({ kind: "effect", title: "B・J", actor: myKey, actorName: "あなた", resolved: { hasResult: true } });
    expect(halfway.lines).toEqual([expect.stringMatching(/^あなたがライフから \S+ を公開しました$/)]);
    expect(halfway.lines.join()).not.toContain(life(foeKey));
    for (let i = 0; i < 6 && session.state.stage.requests.length > 0; i++) { submit(session, 0); show(myKey); }
    expect(shown.filter(([title]) => title === "B・J").length).toBeGreaterThan(2); // ヒットするたびに出る
    expect(shown.flatMap(([, lines]) => lines)).not.toContain("解決した");
    expect(hiddenHalfway).toBeGreaterThan(1);
  });

  it("でたらめな対戦で、出来事に付いた短い知らせの文（flash）は、どれも演出に出る", () => {
    const trumps = ["-C9", "-DQ", "-S10", "-H2", "-C7", "-DA", "-SK", "-CQ", "-S2", "-H8", "-D3", "-CJ"];
    for (let seed = 1; seed <= 12; seed++) {
      const random = randomOf(seed);
      const trump = () => trumps[Math.floor(random() * trumps.length)];
      const session = extraGame(seed, { p1: ["SA", trump()], p2: ["HK", trump()] });
      for (let i = 0; i < 120; i++) {
        const step: any = session.advance();
        if (step.type !== "WAITING_FOR_DECISION") break;
        const prevState = copy(session.state);
        const seen = session.logRecorder.getMatchLog().events.length;
        session.submitDecision({ decisionId: step.request.decisionId, stateVersion: step.request.stateVersion, selectedPatternRef: chooseAny(step.request, random) });
        const nextState = copy(session.state);
        const log = session.logRecorder.getMatchLog().events;
        const events = ViewerAwareGameEventFormatter.formatStateTransition(prevState, nextState, undefined, log.slice(seen), log);
        const words = composeAnimeScenes({ events, prevState, nextState, viewer: undefined, shownStates: [prevState, nextState], components: extraRules.components }).flatMap((s) => [s.title, ...s.lines]);
        for (const { flash } of events) if (flash) expect(words.join("\n")).toContain(flash.text);
      }
    }
  });

  it("プレイヤーを対象に取るアクションでも、だれが対象かを、見る人に合わせて書く", () => {
    const { session, me, foe, myKey, foeKey } = board({ hand: ["D3", "C4", "S9", "S2"], field: ["-S5"] }, { hand: ["H9", "D9"], field: ["D6"] });
    const prevState = copy(session.state);
    play(session, me, "action.handeth", ["D3", "C4"]);
    const nextState = copy(session.state);
    const target = (viewer: "p1" | "p2" | undefined) => ({
      scene: composeAnimeScenes({ events: [], prevState, nextState, viewer, shownStates: [prevState, nextState], components: extraRules.components })[0].lines,
      stage: html(session, viewer ?? myKey, { ...ANIME, viewer }).match(/bp-plaque-target">→ <span class="">([^<]*)</)?.[1],
    });
    expect(target(myKey)).toEqual({ scene: ["→ 相手"], stage: "相手" });
    expect(target(foeKey)).toEqual({ scene: ["→ あなた"], stage: "あなた" });
    expect(target(undefined)).toEqual({ scene: [`→ ${foe.name}`], stage: foe.name });
  });

  it("だれが打ち消したか分からないときは、されたことだけを書き、どちらの側も指さない", () => {
    const { session, myKey, foeKey, me } = board({}, {});
    const state = copy(session.state);
    const scenesFor = (viewer: "p1" | "p2" | undefined) => composeAnimeScenes({
      prevState: state, nextState: state, viewer, shownStates: [], components: extraRules.components,
      events: [{ id: "c", kind: "REQUEST_CANCELLED", message: "", requestId: "r1", actionName: "装備", actorPlayerId: myKey, actorName: me.name } as any],
    });
    expect([myKey, foeKey, undefined].map((viewer) => scenesFor(viewer)[0].lines)).toEqual([["あなたの「装備」が打ち消された"], ["相手の「装備」が打ち消された"], [`${me.name} の「装備」が打ち消された`]]);
    for (const bottomPlayer of [myKey, foeKey]) {
      const markup = renderToStaticMarkup(<AnimeCutIn playing={{ scene: scenesFor(myKey)[0], duration: 1000 }} bottomPlayer={bottomPlayer} onSkip={() => {}} onSkipAll={() => {}} />);
      expect(markup).not.toMatch(/bp-cutin-(own|foe)|--team|bp-seat/);
    }
  });

  it("呼び方に替えるのは、空白か区切りの記号にはさまれた名前だけ。札やアクションの名前には触れない", () => {
    expect(seatWord("p1", "Player A", "p1")).toBe("あなた");
    expect(seatWord("p1", "Player A", "p2")).toBe("相手");
    expect(seatWord("p1", "Player A", undefined)).toBe("Player A");
    expect(withSeatWords("A の エース ♠A が、A+ の 一般兵 ♣5 を「A+」", { p1: "A", p2: "A+" }, "p1")).toBe("あなたの エース ♠A が、相手の 一般兵 ♣5 を「A+」");
    const players = { p1: "Player A", p2: "Player B" };
    for (const [text, words] of [
      ["「カウンター」の対象: Player A: アップ → Player B: クローズ", "「カウンター」の対象: 相手: アップ → あなた: クローズ"],
      ["Player A の 革命、Player B の 休戦 が、「投擲」のダメージを防ぎました", "相手の 革命、あなたの 休戦 が、「投擲」のダメージを防ぎました"],
      ["Player B のライフから 2枚が墓地へ。差の 3 点のダメージを Player A が受けます", "あなたのライフから 2枚が墓地へ。差の 3 点のダメージを 相手が受けます"],
    ]) expect(withSeatWords(text, players, "p2")).toBe(words);
    expect(withSeatWords("Player A の 防壁", { p1: "Player A", p2: "Player B" }, undefined)).toBe("Player A の 防壁");
  });

  it("帯を押すと次へ、Esc で全部飛ばす", () => {
    const keys: ((e: any) => void)[] = [];
    const removed: unknown[] = [];
    vi.stubGlobal("window", { addEventListener: (_: string, f: any) => keys.push(f), removeEventListener: (_: string, f: any) => removed.push(f) });
    const [onSkip, onSkipAll] = [vi.fn(), vi.fn()];
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => void (renderer = TestRenderer.create(<AnimeCutIn playing={{ scene: scene(), duration: 1000 }} bottomPlayer="p1" onSkip={onSkip} onSkipAll={onSkipAll} />)));
    act(() => renderer.root.findByType("button").props.onClick());
    expect([onSkip.mock.calls.length, onSkipAll.mock.calls.length]).toEqual([1, 0]);
    keys.at(-1)!({ key: "Enter" }); // 決定のキーとは、ぶつからない
    keys.at(-1)!({ key: "Escape" });
    expect([onSkip.mock.calls.length, onSkipAll.mock.calls.length]).toEqual([1, 1]);
    act(() => renderer.unmount());
    expect(removed).toEqual(keys);
    vi.unstubAllGlobals();
  });
});

describe("演出の待ち行列", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const many = (count: number, kind: AnimeScene["kind"] = "effect") => Array.from({ length: count }, (_, i) => scene({ id: `${kind}-${i}`, kind }));

  it("順に見せ、たまっているほど早く進む。飛ばす、やめる、止めておくができる", () => {
    expect(sceneDuration(scene(), 0)).toBeGreaterThan(sceneDuration(scene(), 3));
    expect(sceneDuration(scene({ kind: "cancel" }), 0)).toBeLessThan(2000);
    const queue = new AnimeQueueController();
    const now = () => queue.getPlaying()?.scene.id;
    queue.enqueue(many(3));
    expect(now()).toBe("effect-0");
    vi.advanceTimersByTime(queue.getPlaying()!.duration);
    expect(now()).toBe("effect-1");
    queue.skip();
    expect(now()).toBe("effect-2");
    queue.setPaused(true);
    vi.advanceTimersByTime(60_000);
    expect(now()).toBeUndefined();
    queue.setPaused(false);
    expect(now()).toBe("effect-2"); // 止める前に見せていたものから、やり直す
    queue.enqueue(many(2));
    queue.clear();
    expect([now(), queue.getWaitingCount()]).toEqual([undefined, 0]);
    vi.advanceTimersByTime(60_000);
    expect(now()).toBeUndefined();
  });

  it("画面を閉じたら、時計を残さない", () => {
    let controller!: AnimeQueueController;
    const Screen = () => { controller = useAnimeQueue().controller; return null; };
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => void (renderer = TestRenderer.create(<Screen />)));
    act(() => controller.enqueue(many(3)));
    expect(vi.getTimerCount()).toBe(1);
    act(() => renderer.unmount());
    expect([vi.getTimerCount(), controller.getPlaying(), controller.getWaitingCount()]).toEqual([0, null, 0]);
  });

  it("混みすぎたら、ドローとターンの演出を省く。全部見ても、20秒はかからない", () => {
    const queue = new AnimeQueueController();
    queue.enqueue([...many(4, "draw"), ...many(40)]);
    expect(queue.getWaitingCount()).toBeGreaterThan(CROWDED);
    let ms = 0;
    while (queue.getPlaying()) {
      expect(queue.getPlaying()!.scene.kind).toBe("effect");
      ms += queue.getPlaying()!.duration;
      vi.advanceTimersByTime(queue.getPlaying()!.duration);
    }
    expect(ms).toBeLessThan(20_000);
  });
});

describe("設定と対戦の画面", () => {
  useStoppedClock();
  afterEach(() => void vi.unstubAllGlobals());

  async function start(options: { isDesktop?: boolean; reducedMotion?: boolean; mode?: string; anime?: boolean } = {}) {
    resetPreferencesInMemoryForTesting();
    if (options.anime) savePlaytestUserPreferences(validateAndNormalizePreferences({ schemaVersion: 1, animeMode: true }));
    const s = await openPlaytest("", options.isDesktop ?? true, options.reducedMotion);
    const setup = () => s.root.findByType(MatchSetupScreen).props as any;
    await s.call(() => setup().onSelectEnvironment("official:standard-pack"));
    await s.call(() => setup().onSelectMatchMode(options.mode ?? "humanVsAi"));
    await s.call(() => setup().onStartMatch());
    const menu = () => s.root.findByType(MobileHeaderMenu).props as any;
    const board = () => s.root.findByType(TableBoard).props as any;
    return { ...s, menu, board, flash: () => s.root.findByType(ActionFeedbackFlash).props.item };
  }

  it("初めはオフ。設定・メニューでオンとオフを切り替えられる", async () => {
    expect(validateAndNormalizePreferences({ schemaVersion: 1 }).animeMode ?? false).toBe(false);
    expect(validateAndNormalizePreferences({ schemaVersion: 1, animeMode: "yes" }).animeMode ?? false).toBe(false);
    expect(validateAndNormalizePreferences({ schemaVersion: 1, animeMode: true }).animeMode).toBe(true);
    const s = await start();
    expect([s.menu().animeMode, s.board().anime]).toEqual([false, undefined]);
    await s.call(() => s.menu().onSelectAnimeMode(true));
    expect(s.menu().animeMode).toBe(true);
    expect(s.board().anime.viewer).toBe(s.board().bottom.playerKey);
    await s.call(() => s.menu().onSelectAnimeMode(false));
    expect([s.menu().animeMode, s.board().anime]).toEqual([false, undefined]);
  });

  it("一覧の盤面と狭い画面では、切り替えを出さない", async () => {
    const s = await start();
    await s.call(() => s.menu().onSelectBoardStyle("list"));
    expect(s.menu().onSelectAnimeMode).toBeUndefined();
    expect((await start({ isDesktop: false })).menu().onSelectAnimeMode).toBeUndefined();
  });

  /** エンドまで進めて、何か起きるようにする */
  const pressEnd = async (s: Awaited<ReturnType<typeof start>>, isEnough = () => false) => {
    for (let i = 0; i < 20 && !isEnough(); i++) {
      const { onSubmit, request } = s.root.findAll((n) => typeof n.props.onSubmit === "function" && n.props.request)[0].props;
      const at = request.patterns.findIndex((p: any) => p.kind === "ACTION" && request.catalog.actions[p.actionSelectionRef].actionId === "action.end");
      const pass = request.patterns.findIndex((p: any) => p.kind === "PASS");
      await s.call(() => onSubmit({ decisionId: request.decisionId, stateVersion: request.stateVersion, selectedPatternRef: Math.max(at, pass, 0) }));
      if (at >= 0) return;
    }
  };

  it("オンの間は、短い知らせの代わりに演出が出る。1つ戻すと、演出は残らない", async () => {
    const s = await start({ mode: "humanVsHuman" });
    await s.call(() => s.menu().onTogglePassAndPlay(false));
    const handOver = s.root.findAllByType(PassAndPlayOverlay)[0];
    if (handOver) await s.call(() => (handOver.props as any).onReady());
    await s.call(() => s.menu().onSelectAnimeMode(true));
    await pressEnd(s);
    expect(s.board().anime.playing.scene.title).toBe("エンド！");
    expect(s.flash()).toBeNull();
    const undo = s.root.findAll((n) => typeof n.props.onUndo === "function")[0].props.onUndo;
    await s.call(() => undo());
    expect(s.board().anime.playing).toBeNull();
  });

  /** でたらめに count 回、判断する。1つ決めるごとに、演出を順に見る */
  const playOn = async (s: Awaited<ReturnType<typeof start>>, seed: number, count: number, onScene: (scene: AnimeScene) => void, onScreen: () => void = () => {}) => {
    const random = randomOf(seed);
    for (let i = 0; i < count; i++) {
      const panel = s.root.findAll((n) => typeof n.props.onSubmit === "function" && n.props.request?.patterns)[0];
      if (!panel) return;
      const { onSubmit, request } = panel.props;
      await s.call(() => onSubmit({ decisionId: request.decisionId, stateVersion: request.stateVersion, selectedPatternRef: chooseAny(request, random) }, { autoPass: random() < 0.5 }));
      onScreen();
      for (let n = 0; n < 40 && s.root.findAllByType(TableBoard)[0]?.props.anime?.playing; n++) {
        onScene(s.board().anime.playing.scene);
        await passTime(s.board().anime.playing.duration);
      }
    }
  };

  it("AI との対戦では、名札も演出も「あなた」と「相手」。相手の札を表で出してよいのは、画面に出た盤面のステージに見えていたときだけ", async () => {
    const words = new Set<string>();
    const composed = vi.spyOn(animeScenes, "composeAnimeScenes"); // 画面が演出を作るときに渡したものを見る
    let openings = 0;
    for (const seed of [1, 2, 3]) {
      vi.stubGlobal("crypto", { getRandomValues: (buffer: Uint32Array) => buffer.fill(seed * 7919), randomUUID: () => "uuid" });
      composed.mockClear();
      const s = await start({ anime: true });
      openings += composed.mock.calls.length; // 相手が先攻なら、始めの番を見せる
      expect(s.board().anime.viewer).toBe(s.board().bottom.playerKey);
      const { playerKey } = s.board().bottom;
      const onStage = new Set<string>();
      await playOn(s, seed, 25, (sc) => {
        if (sc.actorName) words.add(`${sc.actor === playerKey} ${sc.actorName}`);
        expect([sc.title, ...sc.lines].join(" ")).not.toMatch(/Player [AB]/);
        const id = sc.resolved?.requestId ?? sc.id.replace(/^request-/, "");
        if (sc.actor !== playerKey && sc.cards.some((card) => !("visibility" in card))) expect([...onStage]).toContain(id);
      }, () => s.root.findAllByType(TableBoard)[0]?.props.requests.forEach((r: any) => onStage.add(r.id)));
      expect(composed.mock.calls.length).toBeGreaterThan(5);
      for (const [source] of composed.mock.calls) {
        expect(source.viewer).toBe(playerKey);
        expect(source.shownStates).not.toContain(source.nextState); // 途中の盤面は、画面に出ていない
      }
      await s.close();
    }
    expect([...words].sort()).toEqual(["false 相手", "true あなた"]);
    expect(openings).toBeGreaterThan(0);
    composed.mockRestore();
  });

  it("2人で1つの画面を使うときは、「あなた」と書かない。画面を渡す間は演出を止め、受け取ってから見せる", async () => {
    const s = await start({ mode: "humanVsHuman" });
    const overlay = () => s.root.findAllByType(PassAndPlayOverlay)[0]?.props as any;
    if (overlay()) await s.call(() => overlay().onReady());
    await s.call(() => s.menu().onSelectAnimeMode(true));
    expect(s.board().anime.viewer).toBeUndefined();
    await pressEnd(s);
    for (let i = 0; i < 5 && !overlay(); i++) await pressEnd(s, () => Boolean(overlay()));
    expect(s.root.findAllByType(TableBoard)).toHaveLength(0);
    await passTime(60_000);
    await s.call(() => overlay().onReady());
    expect(s.board().anime.playing).not.toBeNull();
    expect(s.board().anime.playing.scene).toMatchObject({ title: "エンド！", actorName: expect.stringMatching(/^Player [AB]$/) });
  });

  it("次の手を決めると、前の演出は残らない。Esc のときの全部飛ばすも、画面で効く", async () => {
    const s = await start();
    await s.call(() => s.menu().onSelectAnimeMode(true));
    const playing = () => s.board().anime.playing;
    for (let i = 0; i < 6 && !playing(); i++) await pressEnd(s, () => playing() !== null);
    const { id } = playing().scene;
    await pressEnd(s);
    expect(playing()?.scene.id).not.toBe(id);
    for (let i = 0; i < 6 && !playing(); i++) await pressEnd(s, () => playing() !== null);
    expect(playing()).not.toBeNull();
    await s.call(() => s.board().anime.onSkipAll());
    expect(playing()).toBeNull();
    await passTime(60_000);
    expect(playing()).toBeNull();
  });

  it("動きを減らす設定なら、演出は出さず、今までの短い知らせを出す", async () => {
    const s = await start({ reducedMotion: true });
    await s.call(() => s.menu().onSelectAnimeMode(true));
    expect(s.board().anime.viewer).toBe(s.board().bottom.playerKey); // どちらの人かの札は出る
    for (let i = 0; i < 5 && !s.flash(); i++) await pressEnd(s, () => s.flash() !== null);
    expect(s.flash()).not.toBeNull();
    expect(s.board().anime.playing).toBeNull();
  });
});
