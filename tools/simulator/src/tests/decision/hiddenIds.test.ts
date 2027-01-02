import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";
import { startMatchAttempt } from "../../engine/playtest/PlaytestEnvironmentController";
import { SeededRandom } from "../../engine/random/RandomSource";
import { GameSession } from "../../engine/session/GameSession";
import { DecisionRequest } from "../../domain/decision/DecisionRequest";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { hideUnitIds, revealUnitIds } from "../../engine/decision/hiddenNames";
import { BattleRelationPresenter } from "../../ui/game/BattleRelationPresenter";
import { FogDetailPopover } from "../../ui/game/FogDetailPopover";
import { StageTargetPresenter } from "../../ui/game/StageTargetPresenter";
import { extraGame, extraRules, putTrump, putUnit, setHand, takeCard } from "../rules-vnext/extraGame";
import { allCardIds, cardIds, cardNamesIn, findLeaks, idsIn, requestText, shownByEffect, visibleCardIds, withOtherHiddenCards } from "./hiddenIdLeak";

const catalog = loadRegulationCatalogForBrowser();
const fullRulePackage = loadRulePackageForBrowser();
const JOKER = (occurrence: number) => [{ suit: "J", rank: "Joker", occurrence }];
const SCENARIO_HAND = [["D", "5"], ["C", "6"], ["J", "Joker"]].map(([suit, rank]) => ({ suit, rank, occurrence: 0 }));

const TRUMP_PAIRS = [["SA", "-C9"], ["-SA", "C9"], ["S4", "-DA"], ["DA", "-S5"], ["S5", "-D5"], ["D5", "-S4"], ["DA", "-SA"], ["S4", "-C9"],
  ["S2", "-H3"], ["D3", "-C4"], ["H3", "-S2"], ["C4", "-D3"],
  ["S7", "-C5"], ["H7", "-C8"], ["C8", "-D9"], ["C5", "-H7"], ["D9", "-S7"], ["C7", "-C5"], ["C8", "-H7"],
  ["S3", "-H8"], ["H8", "-D8"], ["D8", "-S3"], ["S3", "-H7"],
  ["SJ", "-HJ"], ["HJ", "-CJ"], ["CJ", "-SJ"], ["SJ", "-C8"], ["HJ", "-S2"], ["CJ", "-C4"], ["SJ", "-H7"],
  ["SK", "-HK"], ["HK", "-SK"], ["SK", "-D9"], ["HK", "-H7"], ["SK", "-S3"], ["HK", "-S7"],
  ["D4", "-H4"], ["C10", "-DJ"], ["DJ", "-D4"], ["H4", "-C10"], ["DJ", "-C5"], ["C10", "-D4"], ["D4", "-SJ"], ["DJ", "-H7"],
  ["H2", "-H5"], ["H5", "-H2"], ["H5", "-HK"], ["H2", "-S6"], ["S6", "-H2"], ["HQ", "-H5"]];

function start(regulationId: string, seed: number): GameSession {
  // 切札の組と、どちらを表にするかは、種で変える
  if (regulationId === "mast-extra") return extraGame(seed, { p1: TRUMP_PAIRS[seed % TRUMP_PAIRS.length], p2: TRUMP_PAIRS[(seed * 5 + 1) % TRUMP_PAIRS.length] });
  const outcome = startMatchAttempt({
    environmentId: `official:${regulationId}`,
    seedInput: String(seed),
    catalog,
    fullRulePackage,
    matchMode: "humanVsHuman",
    ...(/rare|strategy/.test(regulationId) ? { rareCardSelections: { p1: JOKER(1), p2: JOKER(1) } } : {}),
    ...(regulationId.includes("strategy") ? { scenarioHandSelections: { p1: SCENARIO_HAND, p2: SCENARIO_HAND } } : {}),
  } as any);
  if (outcome.type !== "READY") throw new Error(`開始できない: ${JSON.stringify((outcome as any).setupNotice)}`);
  return outcome.session!;
}

/** 使うアクションを散らして選ぶ（同じアクションの手が多くても、まずアクションを選んでから手を選ぶ） */
function choose(request: DecisionRequest, random: SeededRandom): number {
  if (request.patterns.length === 0) return Math.floor(random.next() * Math.min(request.blockAssignmentStream!.patternCount, 200));
  const byAction = new Map<string, number[]>();
  request.patterns.forEach((p, i) => {
    const key = p.actionSelectionRef !== undefined ? request.catalog.actions[p.actionSelectionRef].actionId : p.kind;
    byAction.set(key, [...(byAction.get(key) ?? []), i]);
  });
  const keys = [...byAction.keys()].flatMap((k) => (k === "action.end" ? [k] : [k, k, k, k]));
  const refs = byAction.get(keys[Math.floor(random.next() * keys.length)])!;
  return refs[Math.floor(random.next() * refs.length)];
}

const down = (unit: any) => unit.face === "down";

/** 盤面にあるユニットとフォグの ID を、置き場を決め打ちせずに全部集める */
const unitIds = (state: any): string[] =>
  Object.values<any>(state.players).flatMap((player) => Object.values<any>(player)).filter(Array.isArray).flat()
    .flatMap((entry: any) => [entry?.unitId, entry?.fogId]).filter(Boolean);

describe("見えない札の ID は、AI と画面に渡すデータに出ない (#718)", () => {
  it.each([
    ["light-pack", 6],
    ["standard-rarePack", 6],
    ["mast-strategy", 6],
    ["mast-extra", TRUMP_PAIRS.length],
  ])("%s の対戦を進め、両方の席で、依頼の全部と観測を調べる", (regulationId, matches) => {
    const leaks = new Set<string>();
    const seen = new Set<string>();
    for (let seed = 1; seed <= matches; seed++) {
      const session = start(regulationId, seed);
      const known = allCardIds(session.state);
      const random = new SeededRandom(seed);
      for (let step = session.advance(), n = 0; n < 250 && step.type === "WAITING_FOR_DECISION"; n++) {
        const { request } = step;
        findLeaks(session, request, known).forEach((leak) => leaks.add(leak));
        cardNamesIn(session, request).forEach((name) => leaks.add(`${request.source.type} の文: ${name}`));
        if (new Set(request.patterns.map((p) => p.patternId)).size !== request.patterns.length) leaks.add(`手の名前が重なっている: ${request.source.type}`);
        idsIn(unitIds(session.state), known).forEach((id) => leaks.add(`エンジンが付けたユニットの ID に札の ID が入っている: ${id}`));

        // 確かめたい場面を、両方の席で本当に通ったかを数える
        const me = request.playerId;
        const [, opponent] = Object.entries<any>(session.state.players).find(([k]) => k !== me)!;
        const mark = (what: string, hit: boolean) => hit && seen.add(`${me} ${what}`);
        mark("相手の手札がある", opponent.hand.length > 0);
        mark("相手の伏せた防壁がある", opponent.field.some(down));
        mark("相手のライフが10枚以上", opponent.life.length >= 10);
        mark("相手の伏せたキーカードがステージにある", session.state.stage.requests.some((r: any) => r.controller !== me && r.keyCards?.length > 0));
        mark("サーチの途中", session.resolvingRequest?.actionId === "action.search" && !!session.continuation);
        mark("相手のパックを開けた後", opponent.pack?.opened === true);
        mark("相手の裏切札がある", opponent.trumps.some(down));
        mark("相手の表切札がある", opponent.trumps.some((u: any) => !down(u)));
        step = session.submitDecision({ decisionId: request.decisionId, stateVersion: request.stateVersion, selectedPatternRef: choose(request, random) });
      }
    }
    expect([...leaks]).toEqual([]);
    const scenes = ["相手の手札がある", "相手の伏せた防壁がある", "相手のライフが10枚以上", "相手の伏せたキーカードがステージにある", "サーチの途中",
      ...(/pack/i.test(regulationId) ? ["相手のパックを開けた後"] : []),
      ...(/extra/.test(regulationId) ? ["相手の裏切札がある", "相手の表切札がある"] : [])];
    expect(["p1", "p2"].flatMap((p) => scenes.map((s) => `${p} ${s}`)).filter((s) => !seen.has(s))).toEqual([]);
  }, 120000);
});

/** 同じ手を選び、次の依頼を返す。相手の見えない札を入れ替えた写しでも同じ手を選び、次の依頼が同じかを調べる */
function submitBoth(session: GameSession, selectedPatternRef: number): { step: ReturnType<GameSession["advance"]>; compared?: string; same?: boolean } {
  const before = GameSession.fromSnapshot(JSON.parse(JSON.stringify(session.createSnapshot())), session.rulePackage);
  const submit = (s: GameSession) => {
    const { decisionId, stateVersion } = s.pendingDecision!;
    return s.submitDecision({ decisionId, stateVersion, selectedPatternRef });
  };
  const { playerId, patterns } = session.pendingDecision!;
  const isPass = patterns[selectedPatternRef]?.kind === "PASS";
  const step = submit(session);
  if (step.type !== "WAITING_FOR_DECISION") return { step };
  const viewer = step.request.playerId;
  if (playerId !== viewer && !isPass) return { step }; // 相手が選んだ手には、相手の札そのものが入っているので、写しでは同じ手にならない

  const { copy, swapped } = withOtherHiddenCards(before, viewer);
  // 入れ替えた札が、この手で見えるようになったか墓地へ動いたとき（ブロックした防壁のダメージ判定など）は、違って当たり前
  const shown = new Set([...visibleCardIds(session.state, viewer, session.resolvingRequest), ...shownByEffect(session), ...Object.values<any>(session.state.players).flatMap((p) => cardIds(p.grave))]);
  if (swapped.length < 2 || swapped.some((id) => shown.has(id))) return { step };
  const other = submit(copy);
  const same = other.type === "WAITING_FOR_DECISION" && requestText(other.request) === requestText(step.request);
  return { step, compared: step.request.source.type, same };
}

describe("相手の見えない札を入れ替えても、選ぶ人に渡す依頼の全部が1文字も変わらない (#718)", () => {
  it.each([["pro-rarePack", 4], ["standard-pack", 4], ["mast-strategy", 4], ["mast-extra", 4]])("%s の対戦を進め、1手ごとに入れ替えて比べる", (regulationId, matches) => {
    const compared: Record<string, number> = {};
    const different: string[] = [];
    for (let seed = 21; seed < 21 + matches; seed++) {
      const session = start(regulationId, seed);
      const random = new SeededRandom(seed);
      let step = session.advance();
      for (let n = 0; n < 200 && step.type === "WAITING_FOR_DECISION"; n++) {
        const result = submitBoth(session, choose(step.request, random));
        step = result.step;
        if (result.compared) compared[result.compared] = (compared[result.compared] ?? 0) + 1;
        if (result.same === false) different.push(`${seed} の ${n} 手目 ${result.compared}`);
      }
    }
    expect(different).toEqual([]);
    expect(compared.ACTION_REQUEST).toBeGreaterThan(100);
    expect(compared.EFFECT_RESOLUTION).toBeGreaterThan(10);
  }, 120000);

  it("対象変更：元のアクションを使った人の伏せた防壁の中身が、選ぶ人の一覧の文に出ない", () => {
    const { session, me, foe, real } = bulwarkScene();
    play(session, "action.destroyBulwark", fieldName(session, foe, real[1]));
    play(session, "PASS");
    play(session, "action.changeTarget");
    play(session, "PASS");
    const { request } = session.advance() as any;
    const { step, compared, same } = submitBoth(session, request.patterns.findIndex((p: any) => p.kind === "PASS"));
    if (step.type !== "WAITING_FOR_DECISION") throw new Error("判断を待っていない");
    expect(step.request.playerId).toBe(foe);
    expect([compared, same]).toEqual(["EFFECT_RESOLUTION", true]);
    expect(cardNamesIn(session, step.request)).toEqual([]);
    // 選ぶ人の場の防壁の中身は、選ぶ人には見せる
    const mine = session.state.players[me].field.find(down);
    const labels = step.request.catalog.targetSelections.map((t) => t.displayName);
    expect(labels.some((l) => l!.includes("防壁") && l!.includes("["))).toBe(true);
    expect(step.request.catalog.targetSelections.find((t) => t.targetUnitId === fieldName(session, me, mine.unitId))!.displayName).not.toContain("[");
  });
});

/**
 * 手番のプレイヤー me が「防壁破壊」、相手 foe が「対象変更」と「帰還」を使える場面。
 * foe の場には、伏せた防壁が3枚ある（開始時の1枚と、ここで足す2枚）。
 * 足す2枚の ID には、わざと札の ID を入れてある。エンジンが付ける ID には入らないが、もし入っていても、渡す前に隠れることを確かめる。
 */
function bulwarkScene() {
  const session = start("pro-rarePack", 3);
  const first = session.advance();
  if (first.type !== "WAITING_FOR_DECISION") throw new Error("開始できない");
  const { state } = session;
  const me = first.request.playerId;
  const foe = me === "p1" ? "p2" : "p1";
  const take = (player: string, suit: string, n: number) => {
    const { life } = state.players[player];
    return life.filter((c: any) => c.suit === suit && c.rank !== "Joker" && c.value <= 9).slice(0, n)
      .map((c: any) => life.splice(life.indexOf(c), 1)[0]);
  };
  const bulwark = (card: any) => ({
    unitId: `unit-${foe}-character.bulwark-${card.id}-1`, kind: "防壁", componentId: "character.bulwark", state: "charge", face: "down",
    cards: [card], labels: ["防御"], enteredTurn: 0, enteredFieldTurn: 0, enteredFieldBeforeGame: true,
  });
  const cards = take(foe, "S", 2);
  state.players[foe].field.push(...cards.map(bulwark));
  state.players[me].hand.push(...take(me, "H", 1), ...take(me, "D", 1));
  state.players[foe].hand.push(...take(foe, "C", 2));
  session.pendingDecision = undefined; // 手札と場を変えたので、選択肢を作り直す
  return { session, me, foe, cards, real: state.players[foe].field.filter(down).map((u: any) => u.unitId) as string[] };
}

/** アクションと対象を指定して選ぶ。対象の名前は、依頼に出ているものをそのまま使う */
function play(session: GameSession, actionId: string, targetUnitId?: string) {
  const step = session.advance();
  if (step.type !== "WAITING_FOR_DECISION") throw new Error("判断を待っていない");
  const { request } = step;
  const { actions, targetSelections, effectSelections } = request.catalog;
  const ref = request.patterns.findIndex((p) => {
    const target = p.effectSelectionRef !== undefined ? effectSelections[p.effectSelectionRef].targetSelection : targetSelections[p.targetSelectionRef!];
    const action = p.actionSelectionRef !== undefined ? actions[p.actionSelectionRef].actionId : p.kind;
    return action === actionId && (targetUnitId === undefined || target?.targetUnitId === targetUnitId);
  });
  if (ref < 0) throw new Error(`手がない: ${actionId} ${targetUnitId} ${JSON.stringify(targetSelections)}`);
  return session.submitDecision({ decisionId: request.decisionId, stateVersion: request.stateVersion, selectedPatternRef: ref });
}

const fieldName = (session: GameSession, player: string, unitId: string) =>
  `hidden-${player}-field-${session.state.players[player].field.findIndex((u: any) => u.unitId === unitId)}`;

describe("隠した名前の作り方 (#718)", () => {
  it("名前は、持ち主・置き場・並びの番号だけで決まる。相手の見えない札を入れ替えても、観測は1文字も変わらない", () => {
    const { session, me, foe } = bulwarkScene();
    const before = ObservationFactory.createObservation(session.state, me);
    const player = session.state.players[foe];
    // 相手の手札と伏せた防壁の中身を、相手のライフの札と入れ替える（防壁の ID も、入れ替えた札のものになる）
    const swap = (card: any) => player.life.splice(0, 1, card)[0];
    player.hand = player.hand.map(swap);
    player.field.filter(down).forEach((u: any) => {
      const card = swap(u.cards[0]);
      u.unitId = u.unitId.replace(u.cards[0].id, card.id);
      u.cards = [card];
    });
    expect(ObservationFactory.createObservation(session.state, me)).toEqual(before);

    const view = before.players.find((p) => p.playerId === foe)!;
    expect(view.handCards.map((c: any) => c.opaqueCardId)).toEqual(player.hand.map((_: any, i: number) => `hidden-${foe}-hand-${i}`));
    const index = player.field.findIndex(down);
    expect(view.field[index]).toMatchObject({ unitId: `hidden-${foe}-field-${index}`, cards: [{ opaqueCardId: `hidden-${foe}-field-${index}-0` }] });
  });

  it("持ち主には、自分の伏せた防壁の本当の ID をそのまま見せる", () => {
    const { session, foe, real } = bulwarkScene();
    const own = ObservationFactory.createObservation(session.state, foe).players.find((p) => p.playerId === foe)!;
    expect(own.field.map((u) => u.unitId)).toEqual(expect.arrayContaining(real));
  });

  it.each(["trump", "trumps", "まだない置き場"])("置き場「%s」に伏せたユニットも、置き場の名前を書き足さずに隠れる", (zone) => {
    const { session, me, foe, cards } = bulwarkScene();
    const { state } = session;
    const player = state.players[foe];
    const unit = player.field.pop();
    player[zone] = [{ ...unit, face: "up", unitId: "表のユニット" }, unit];
    state.players[me].fog = [{ fogId: "fog-1", componentId: "fog.down", bindings: { target: unit.unitId } }];

    expect(visibleCardIds(state, me).has(cards[1].id)).toBe(zone.startsWith("trump")); // 表にした写しの分。知らない置き場は、見えない札として調べる
    player[zone].shift();
    expect(visibleCardIds(state, me).has(cards[1].id)).toBe(false);
    expect(idsIn(ObservationFactory.createObservation(state, me), [cards[1].id])).toEqual([]);

    const hidden = hideUnitIds({ patternId: `pat-x-${unit.unitId}`, targetUnitId: unit.unitId }, state, me);
    expect(hidden).toEqual({ patternId: `pat-x-hidden-${foe}-${zone}-0`, targetUnitId: `hidden-${foe}-${zone}-0` });
    expect(revealUnitIds(hidden, state)).toEqual({ patternId: `pat-x-${unit.unitId}`, targetUnitId: unit.unitId });
    expect(hideUnitIds({ targetUnitId: unit.unitId }, state, foe)).toEqual({ targetUnitId: unit.unitId });
  });

  it("ほかの ID の一部に当たっても置き換えない（u-1 と u-10）", () => {
    const state = { players: { p1: {}, p2: { field: [{ unitId: "u-1", face: "down", cards: [] }, { unitId: "u-10", face: "up", cards: [] }] } } };
    expect(hideUnitIds(["u-1", "u-10", "pat-u-1", "pat-u-10", "u-1_u-10"], state, "p1"))
      .toEqual(["hidden-p2-field-0", "u-10", "pat-hidden-p2-field-0", "pat-u-10", "hidden-p2-field-0_u-10"]);
  });
});

describe("隠した名前で選んでも、エンジンは正しいユニットに直す (#718)", () => {
  it.each([0, 1, 2])("防壁破壊：3枚の伏せた防壁のうち、選んだ1枚（%i 枚目）だけが場を離れる", (n) => {
    const { session, me, foe, real } = bulwarkScene();
    play(session, "action.destroyBulwark", fieldName(session, foe, real[n]));

    const [request] = session.state.stage.requests;
    expect(request.targets[0].unitId).toBe(real[n]);
    expect(request.sourcePatternId).toContain(real[n]); // エンジンの中の記録は、これまでどおり本当の ID
    expect(ObservationFactory.createObservation(session.state, foe).stageRequests[0].target?.targetUnitId).toBe(real[n]);
    expect(ObservationFactory.createObservation(session.state, me).stageRequests[0].target?.targetUnitId).toBe(fieldName(session, foe, real[n]));

    play(session, "PASS");
    play(session, "PASS");
    expect(session.state.players[foe].field.filter(down).map((u: any) => u.unitId)).toEqual(real.filter((id) => id !== real[n]));
  });

  it("防壁破壊：選ぶ前に保存して再開しても、同じ名前で同じユニットに当たる", () => {
    const { session, foe, real } = bulwarkScene();
    session.advance();
    const resumed = GameSession.fromSnapshot(JSON.parse(JSON.stringify(session.createSnapshot())), session.rulePackage);
    play(resumed, "action.destroyBulwark", fieldName(session, foe, real[1]));
    expect(resumed.state.stage.requests[0].targets[0].unitId).toBe(real[1]);
  });

  it("対象変更：選んでいる途中で保存して再開しても、対象が変わる", () => {
    const { session, me, foe, real } = bulwarkScene();
    const mine = session.state.players[me].field.find(down).unitId;
    play(session, "action.destroyBulwark", fieldName(session, foe, real[1]));
    play(session, "PASS");
    play(session, "action.changeTarget");
    play(session, "PASS");
    play(session, "PASS");
    const resumed = GameSession.fromSnapshot(JSON.parse(JSON.stringify(session.createSnapshot())), session.rulePackage);
    play(resumed, "EFFECT_SELECTION", fieldName(session, me, mine));
    expect(resumed.state.stage.requests[0].targets[0].unitId).toBe(mine);
  });

  it("対象変更：効果の途中の選択でも正しく直る", () => {
    const { session, me, foe, real } = bulwarkScene();
    const mine = session.state.players[me].field.find(down).unitId;
    play(session, "action.destroyBulwark", fieldName(session, foe, real[1]));
    play(session, "PASS");
    play(session, "action.changeTarget");
    play(session, "PASS");
    const step = play(session, "PASS");
    expect(step.type === "WAITING_FOR_DECISION" && step.request.playerId).toBe(foe);

    play(session, "EFFECT_SELECTION", fieldName(session, me, mine));
    expect(session.state.stage.requests[0].targets[0].unitId).toBe(mine);
  });

  it("対象にした防壁が帰還で手札に戻ったら、対象の ID からも中身は分からない", () => {
    const { session, me, foe, cards, real } = bulwarkScene();
    play(session, "action.destroyBulwark", fieldName(session, foe, real[1]));
    play(session, "PASS");
    play(session, "action.unsummons", real[1]);
    play(session, "PASS");
    play(session, "PASS");

    expect(session.state.players[foe].hand.map((c: any) => c.id)).toContain(cards[0].id);
    const seen = ObservationFactory.createObservation(session.state, me);
    expect(idsIn(seen, [cards[0].id])).toEqual([]);
    expect(seen.stageRequests[0].target?.targetUnitId).toBe("hidden-gone-0");
  });

  it("対象にしたユニットが分裂して場を離れても、分裂した後のユニットの ID は変えない", () => {
    const { session, me, foe, real } = bulwarkScene();
    play(session, "action.destroyBulwark", fieldName(session, foe, real[1]));
    const player = session.state.players[foe];
    const index = player.field.findIndex((u: any) => u.unitId === real[1]);
    player.field[index] = { ...player.field[index], unitId: `${real[1]}-split-x`, face: "up" };
    const seen = ObservationFactory.createObservation(session.state, me);
    expect(seen.players.find((p) => p.playerId === foe)!.field[index].unitId).toBe(`${real[1]}-split-x`);
    expect(seen.stageRequests[0].target?.targetUnitId).toBe("hidden-gone-0");
  });

  it("画面のステージの欄は、見えない防壁が対象でも、盤面と同じ番号で表示する", () => {
    const { session, me, foe, real } = bulwarkScene();
    play(session, "action.destroyBulwark", fieldName(session, foe, real[2]));
    const { state } = session;
    const units = BattleRelationPresenter.buildPresentationMap(state, ObservationFactory.createObservation(state, me));
    const label = (viewer: string, map: typeof units) =>
      [...StageTargetPresenter.buildStageTargetPresentation(hideUnitIds(state.stage.requests, state, viewer), map, viewer).requestTargetLabels.values()];
    expect(label(me, units)).toEqual([["相手 防壁③"]]);
    expect(label(foe, BattleRelationPresenter.buildPresentationMap(state, ObservationFactory.createObservation(state, foe)))).toEqual([["自分 防壁③"]]);
  });
});

describe("フォースのフォグの対象は「自分の兵士全て」で、ユニットの ID ではない (#718)", () => {
  /** マスターの対戦を、選べる手だけで進め、フォースが解決した所で止める */
  function forceScene() {
    for (let seed = 1; seed <= 20; seed++) {
      const session = start("mast-strategy", seed);
      const random = new SeededRandom(seed);
      let step = session.advance();
      for (let n = 0; n < 200 && step.type === "WAITING_FOR_DECISION"; n++) {
        const owner = Object.keys(session.state.players).find((k) => session.state.players[k].fog.some((f: any) => f.componentId === "fog.force"));
        if (owner) return { session, owner };
        const { request } = step;
        const find = (id: string) => request.patterns.findIndex((p) => p.actionSelectionRef !== undefined && request.catalog.actions[p.actionSelectionRef].actionId === id);
        const wanted = ["action.force", "action.setBulwark"].map(find).find((ref) => ref >= 0);
        const selectedPatternRef = wanted ?? choose(request, random);
        step = session.submitDecision({ decisionId: request.decisionId, stateVersion: request.stateVersion, selectedPatternRef });
      }
    }
    throw new Error("フォースを使う対戦がない");
  }

  it("両方の席の観測に、そのまま出る。場を離れたユニットの ID は、これまでどおり隠す", () => {
    const { session, owner } = forceScene();
    const { state } = session;
    state.players[owner].fog.push({ fogId: "fog-1", componentId: "fog.up", bindings: { target: "場にいないユニット", amount: 1 } });
    for (const viewer of Object.keys(state.players)) {
      const fog = ObservationFactory.createObservation(state, viewer).players.find((p) => p.playerId === owner)!.fog;
      expect(fog.map((f) => f.bindings!.target).slice(-2)).toEqual(["self.soldiers", "hidden-gone-0"]);
    }
  });

  it("フォグの詳細の画面に「自分の兵士全て」と出る", () => {
    const { session, owner } = forceScene();
    const player = ObservationFactory.createObservation(session.state, owner).players.find((p) => p.playerId === owner)!;
    const html = renderToString(createElement(FogDetailPopover, { playerKey: owner, playerName: player.name, fogs: player.fog, onClose: () => {} }));
    expect(html).toContain("自分の兵士全て");
    expect(html).not.toContain("#iers");
  });
});

describe("漏れを調べる道具の見まちがい (#734)", () => {
  it("徴募：めくった札は、どの置き場にもない間も「見えている札」。相手の伏せた札と同じ名前でも、漏れと数えない", () => {
    const session = extraGame(1);
    const me = (session.advance() as any).request.playerId as string;
    const foe = me === "p1" ? "p2" : "p1";
    const { players } = session.state;
    setHand(players[me], ["D2", "D3", "C5", "C6"]);
    players[me].life.unshift(...["SK", "HK", "SQ", "HQ"].map((code) => takeCard(players[me], code)));
    setHand(players[foe], ["SK", "DK"]);
    putUnit(players[me], "-S7"); // コスト BB の2体目
    session.pendingDecision = undefined; // 手札とライフを変えたので、選択肢を作り直す
    play(session, "action.recruit");
    let request = (session.advance() as any).request as DecisionRequest;
    while (request.source.type === "ACTION_REQUEST") {
      play(session, "PASS");
      request = (session.advance() as any).request;
    }

    // 本人が、めくった4枚（♠K など）をライフの一番下へ戻す順を選んでいる。相手の手札にも♠K がある
    expect([request.playerId, (request.source as any).effectStepId]).toEqual([me, "recruitUnitsFromLife"]);
    expect(requestText(request)).toMatch(/[♠♤]K/);
    expect(cardNamesIn(session, request)).toEqual([]);
    expect(findLeaks(session, request, allCardIds(session.state))).toEqual([]);

    // 本当の漏れは、今までどおり見つける（めくっていない、相手の手札の♦K）
    const leaking = { ...request, catalog: { ...request.catalog, targetSelections: [{ targetType: "unit", displayName: "相手の [♦K]" }] } } as any;
    expect(cardNamesIn(session, leaking)).toEqual(["[♦♢]K"]);
  });
});

describe("伏せた切札が何かを、リクエストの番号などから知られない (#757)", () => {
  // 誘発の条件に使う切札：内乱、反撃（要塞）、革命、幻影、充足、手札補充、魔王。♠4 は、誘発に関係しない
  const HIDDEN = ["C5", "C9", "SA", "H7", "D9", "C7", "SK"];
  /** その切札で使えるようになる、誘発するアクション（暴動、反撃など） */
  const TRIGGERED = extraRules.actions.filter((a) => a.triggerCondition?.condition?.activeComponent);
  /** 相手の裏切札だけを変えた対戦を、始めから同じ手で進めて、私に渡る依頼を集める */
  const requestsToMe = (hidden: string, seed: number) => {
    const session = extraGame(1, { p1: [], p2: [] });
    const { players, turnPlayer: me } = session.state;
    const foeKey = me === "p1" ? "p2" : "p1";
    const [mine, foe] = [players[me], players[foeKey]];
    setHand(mine, ["S9", "D2", "D3", "H3", "C2"]);
    setHand(foe, ["S8", "D6", "D8", "H6", "C3"]);
    // 比べる札は、どれもライフの一番下に置く。引くカードは変わらない
    const compared = ["S4", ...HIDDEN].map((c) => takeCard(foe, c));
    foe.life.push(...compared);
    [["S5", "-D5"], ["H2", `-${hidden}`]].forEach((pair, i) => pair.forEach((spec, j) => putTrump([mine, foe][i], spec, `trump-${i}-${j}`)));
    session.pendingDecision = undefined;
    const comparedInLife = compared.filter((c) => foe.life.some((l: any) => l.id === c.id));

    // 相手の切札が表なら誘発する出来事が、本当に起きたか
    const happened = new Set<string>();
    const resolver = session.registry.triggerResolver as any;
    const resolveTriggers = resolver.resolveTriggers.bind(resolver);
    resolver.resolveTriggers = (event: any, context: any) => {
      TRIGGERED.filter((a) => resolver.findTriggerMatches(a, event, context, foeKey).length > 0).forEach((a) => happened.add(a.id));
      resolveTriggers(event, context);
    };

    const random = new SeededRandom(seed);
    const seen: string[] = [];
    let step = session.advance();
    // 比べる札がライフの上に出てくる前に止める（援軍がライフの一番下へ戻す札の分、枚数が残っていても上に出てくる）
    const isBelowTop = (c: any) => foe.life.findIndex((l: any) => l.id === c.id) > 2;
    for (let n = 0; n < 300 && comparedInLife.every(isBelowTop) && step.type === "WAITING_FOR_DECISION"; n++) {
      const { request } = step;
      if (request.playerId === me) seen.push(requestText(request));
      const actionOf = (ref: number) => request.catalog.actions[request.patterns[ref]?.actionSelectionRef!]?.actionId;
      let ref = choose(request, random);
      // ライフを見るサーチと、裏切札を表にするアクションは、違って当たり前なので使わない
      while (["action.search", "action.open", "action.quickOpen"].includes(actionOf(ref))) ref = choose(request, random);
      step = session.submitDecision({ decisionId: request.decisionId, stateVersion: request.stateVersion, selectedPatternRef: ref });
    }
    return { seen, happened };
  };

  it("相手の裏切札だけを変えて、始めから同じ手で進めても、私に渡る依頼は1文字も変わらない", () => {
    const happened = new Set<string>();
    const different: string[] = [];
    for (let seed = 1; seed <= 8; seed++) {
      const base = requestsToMe("S4", seed);
      base.happened.forEach((a) => happened.add(a));
      expect(base.seen.length).toBeGreaterThan(20);
      for (const hidden of HIDDEN) {
        const { seen } = requestsToMe(hidden, seed);
        const at = base.seen.findIndex((text, i) => text !== seen[i]);
        if (at >= 0) different.push(`${hidden}：種 ${seed} の、私の ${at + 1} 回目の依頼`);
      }
    }
    expect(different).toEqual([]);
    expect([...happened].sort()).toEqual(TRIGGERED.map((a) => a.id).sort());
    expect(TRIGGERED).toHaveLength(HIDDEN.length);
  }, 120_000);
});
