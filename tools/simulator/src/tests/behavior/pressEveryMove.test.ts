import { describe, expect, it } from "vitest";
import type { DecisionRequest } from "../../domain/decision/DecisionRequest";
import type { PlayerKey } from "../../domain/decision/DecisionSource";
import { startMatchAttempt } from "../../engine/playtest/PlaytestEnvironmentController";
import { PlaytestPolicyFactory } from "../../engine/playtest/PlaytestPolicyFactory";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { selectPreGameCardsAutomatically } from "../../engine/regulation/PreGameMatchSelections";
import { RegulationRulePackageSelector } from "../../engine/regulation/RegulationRulePackageSelector";
import { RegulationValidator } from "../../engine/regulation/RegulationValidator";
import { SimulatorDeckProfileResolver } from "../../engine/regulation/SimulatorDeckProfileResolver";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";
import type { GameSession } from "../../engine/session/GameSession";
import { PlayerObservationPresenter } from "../../ui/game/PlayerObservationPresenter";
import { mountPress, tableButtons, windowOf } from "../ui/pressScreen";
import { boardTokens, BUTTON_ACTIONS, chooseMove, confirmRef, firstDraft, menuOf, PressQuestion, PressResult, pressToken, questionOf, seatOf, stageOf } from "../../ui/press/pressPlan";

const catalog = loadRegulationCatalogForBrowser();
const fullRulePackage = loadRulePackageForBrowser();

function start(regulationId: string, seed: number) {
  const { format, regulation, frame } = RegulationValidator.validateRegulation(catalog, regulationId);
  const rules = RegulationRulePackageSelector.selectRulePackage(fullRulePackage, format!, regulation!, frame!);
  const picks = selectPreGameCardsAutomatically({ setup: frame!.setup, deckProfile: SimulatorDeckProfileResolver.resolveDeckProfile(frame!, regulationId), components: rules.components, matchSeed: seed });
  const match = startMatchAttempt({ environmentId: `official:${regulationId}`, seedInput: String(seed), catalog, fullRulePackage, matchMode: "humanVsAi", ...picks });
  if (match.type !== "READY") throw new Error(match.setupNotice?.message);
  const players = { p1: PlaytestPolicyFactory.createPolicy("seededRandom", seed, "p1", regulationId, rules), p2: PlaytestPolicyFactory.createPolicy("seededRandom", seed + 1, "p2", regulationId, rules) };
  return { session: match.session, first: match.initialStep, players };
}

/** 画面と同じ材料から、今、何に答えるところかを作る */
function ask(session: GameSession, request: Readonly<DecisionRequest>) {
  const me = request.playerId as PlayerKey;
  const view = (key: string) => PlayerObservationPresenter.buildPlayerViewModel(key, request.observation, session.state, me);
  const [bottom, top] = [view(me), view(me === "p1" ? "p2" : "p1")];
  return { question: questionOf(request, seatOf(bottom), boardTokens(bottom, top, session.state.stage?.requests ?? [])), bottom };
}

/** 押した順番。token は札や行き先、name は小さな窓か場のボタンの名前、item は窓に並んだものの順番 */
const CONFIRM = "（決める）";
type Step = { readonly token: string } | { readonly name: string } | { readonly item: number };

/** ref の手を選ぶつもりで、押せる所だけを押していき、決まった答えと、押した順番を返す。押す所がなければ undefined */
function answerByPressing(request: Readonly<DecisionRequest>, question: PressQuestion, ref: number): { got: number | undefined; steps: Step[] } | undefined {
  const steps: Step[] = [];
  const done = (got: number | undefined) => ({ got, steps });
  const press = (result: PressResult, token: string): PressResult => {
    steps.push({ token });
    const next = pressToken(request, question, result.draft, token);
    if (!next || next.draft.isMiss) throw new Error(`押せない: ${token}`);
    return next;
  };
  let now: PressResult = { draft: firstDraft(question) };
  if (question.kind === "start") {
    if (ref === question.passRef) return steps.push({ name: "パス" }), done(ref);
    const move = question.moves.find((m) => m.ref === ref)!;
    if (BUTTON_ACTIONS.includes(move.actionId)) return steps.push({ name: move.name }), done(question.moves.find((m) => m.actionId === move.actionId)!.ref);
    if (move.starts.length === 0) return undefined;
    for (const token of move.starts[0]) now = press(now, token);
    if (move.place) {
      now = press(now, move.place);
      if (now.draft.place) {
        steps.push({ name: move.name });
        now = chooseMove(question, now.draft, move);
      }
    } else {
      expect(menuOf(question.moves, now.draft.picked).map((m) => m.actionId)).toContain(move.actionId);
      steps.push({ name: move.name });
      now = chooseMove(question, now.draft, move);
    }
    for (let i = 0; i < 12 && !now.answer; i++) {
      const stage = stageOf(question.moves, { ...now.draft, actionId: move.actionId });
      if (stage.kind !== "pay" && stage.kind !== "target") throw new Error(`止まった: ${move.name}`);
      const next = stage.kind === "target" ? move.target : move.pays.map((p) => p.token).find((t) => stage.lit.has(t));
      now = press(now, next!);
    }
    return done(now.answer?.ref);
  }
  if (question.kind === "window") return steps.push({ item: question.items.findIndex((i) => i.ref === ref) }), done(ref);
  if (question.kind === "block") {
    for (const { sourceUnitId, selectedUnitIds } of request.catalog.effectSelections[request.patterns[ref].effectSelectionRef!].assignments ?? []) {
      for (const blocker of selectedUnitIds) {
        now = press(now, `unit:${blocker}`);
        if (now.draft.picked.length > 0) now = press(now, `unit:${sourceUnitId}`);
      }
    }
    steps.push({ name: CONFIRM });
    return done(confirmRef(request, question, now.draft));
  }
  for (const token of question.items.find((i) => i.ref === ref)!.tokens) if (!now.draft.picked.includes(token)) now = press(now, token); // 必ず選ぶものは、初めから選んである
  if (!now.answer) steps.push({ name: CONFIRM });
  return done(now.answer?.ref ?? confirmRef(request, question, now.draft));
}

/** 同じ順番で、本物の卓の部品を押し、渡された答えを返す */
function pressOnTable(session: GameSession, request: Readonly<DecisionRequest>, steps: readonly Step[]): number | undefined {
  const t = mountPress(session, request);
  for (const step of steps) {
    if ("token" in step) t.press(step.token);
    else if ("item" in step) t.item(step.item);
    else t.button(step.name === CONFIRM ? tableButtons(t.root)[0] : step.name, windowOf(t.root) ?? t.root);
  }
  t.close();
  return t.answers[0]?.ref;
}

/** 遊ぶ人から見て同じ手か（番号だけが違う、同じ組み合わせがあってもよい） */
const meaning = ({ catalog: c, patterns }: Readonly<DecisionRequest>, ref: number | undefined) => {
  const p = patterns[ref ?? -1];
  return p && JSON.stringify([p.kind, c.actions[p.actionSelectionRef ?? -1]?.actionId, c.cardSelections[p.keyCardSelectionRef ?? -1], c.unitSelections[p.keyUnitSelectionRef ?? -1], c.costPayments[p.costPaymentRef ?? -1], c.targetSelections[p.targetSelectionRef ?? -1], c.effectSelections[p.effectSelectionRef ?? -1], c.orderSelections?.[p.orderSelectionRef ?? -1]]);
};

describe("今できる手は、どれも、盤面を押して選べる", () => {
  it.each(["light-entry16", "standard-pack", "pro-rarePack", "mast-strategy", "mast-extra"])("%s", (regulationId) => {
    const seen = { start: 0, block: 0, pick: 0, window: 0 };
    const actions = new Set<string>();
    /** 画面でも押したもの。アクションと、押した所の種類の組ごとに1回ずつ */
    const onTable = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const { session, first, players } = start(regulationId, seed);
      for (let step = first, n = 0; step.type === "WAITING_FOR_DECISION" && n < 400; n++) {
        const { request } = step;
        if (request.source.type !== "SETUP_SELECTION") {
          const { question, bottom } = ask(session, request);
          // 手が多いときは、間を空けて選ぶ
          const stride = Math.max(1, Math.floor(request.patterns.length / 12));
          for (let ref = (seed + n) % stride; ref < request.patterns.length; ref += stride) {
            const answer = answerByPressing(request, question, ref);
            const { actionSelectionRef } = request.patterns[ref];
            const action = request.catalog.actions[actionSelectionRef ?? -1]?.actionId;
            if (!answer) {
              // 押す札がない手だけは、一覧から選ぶ（防壁設置の、1枚だけの手札をコストで捨てる手も）
              const { discardedCardIds = [] } = request.catalog.costPayments[request.patterns[ref].costPaymentRef ?? -1] ?? {};
              const hasNothing = /setBulwark$/i.test(action) ? bottom.handCards.every((c) => discardedCardIds.includes(c.cardInstanceId!)) : /open$/i.test(action) && !bottom.trumps?.some((t) => t.face === "down");
              expect(hasNothing, `${regulationId} ${seed}-${n} ${action}`).toBe(true);
            } else {
              expect(meaning(request, answer.got), `${regulationId} ${seed}-${n} ${action}`).toBe(meaning(request, ref));
              const way = [action ?? question.kind, ...answer.steps.map((s) => ("token" in s ? s.token.replace(/^(card|unit|req|player):.*/, "$1") : "窓"))].join(">");
              if (!onTable.has(way)) {
                onTable.add(way);
                expect(meaning(request, pressOnTable(session, request, answer.steps)), `画面 ${regulationId} ${seed}-${n} ${way}`).toBe(meaning(request, ref));
              }
            }
            if (action) actions.add(action);
            seen[question.kind]++;
          }
        }
        step = session.submitDecision(players[request.playerId as PlayerKey].choose(request));
      }
    }
    expect(seen.start).toBeGreaterThan(500);
    expect(Math.min(seen.block, seen.pick, seen.window)).toBeGreaterThan(0);
    expect(actions.size).toBeGreaterThan(10);
    expect(onTable.size).toBeGreaterThan(actions.size);
  }, 240_000);
});
