/**
 * マスター＋エクストラの対戦を、公式の始め方（切札を選ぶ → 先攻から順に表にする）で始める、試験だけの部品。
 *
 * 今フレームに入っている表切札は2枚だけなので、両者が同じ組になり、「相手の裏切札が文に出た」ことを見分けられない。
 * 漏れを調べる試験では、`withMoreTrumps` で、能力のない表切札を定義として足す（コードは直さない）。
 */
import { DecisionRequest } from "../../../domain/decision/DecisionRequest";
import { loadRegulationCatalogForBrowser } from "../../../engine/regulation/BrowserRegulationLoader";
import { startMatchAttempt } from "../../../engine/playtest/PlaytestEnvironmentController";
import { loadRulePackageForBrowser } from "../../../engine/rules/BrowserRuleLoader";
import { GameSession, GameSessionStep } from "../../../engine/session/GameSession";
import { addTrumps } from "./moreTrumps";

export const catalog = loadRegulationCatalogForBrowser();
export const fullRulePackage = loadRulePackageForBrowser();
export const extraFrame = catalog.frames.get("extra")!;

export const card = (suit: string, rank: string, occurrence = 0) => ({ suit, rank, occurrence }) as any;

/** 表切札を4枚足した、カタログとルール */
export const withMoreTrumps = () => addTrumps(catalog, fullRulePackage);

/** 両者が選ぶ札。切札のほかは、重ならない決まった札 */
export const chooseCards = (p1: readonly any[], p2: readonly any[]) => ({
  trumpSelections: { p1, p2 },
  scenarioHandSelections: {
    p1: [card("D", "K"), card("D", "7"), card("H", "8")],
    p2: [card("C", "K"), card("C", "7"), card("S", "8")],
  },
  rareCardSelections: { p1: [card("J", "Joker")], p2: [card("J", "Joker")] },
});
export const BOTH = [card("S", "A"), card("C", "9")];

export const attempt = (overrides: any = {}) =>
  startMatchAttempt({
    environmentId: "official:mast-extra",
    seedInput: "734",
    matchMode: "humanVsHuman",
    catalog,
    fullRulePackage,
    allowUnimplemented: true,
    ...chooseCards(BOTH, BOTH),
    ...overrides,
  } as any);

export function startExtra(overrides: any = {}) {
  const outcome = attempt(overrides);
  if (outcome.type !== "READY") throw new Error(outcome.setupNotice.message);
  return outcome;
}

export const waiting = (step: GameSessionStep): DecisionRequest => {
  if (step.type !== "WAITING_FOR_DECISION") throw new Error(`判断を待っていない: ${step.type}`);
  return step.request;
};

/** 種を変えて、先攻が first になる対戦を探す */
export function startWithFirst(first: "p1" | "p2", overrides: any = {}) {
  for (let seed = 1; seed < 60; seed++) {
    const outcome = attempt({ ...overrides, seedInput: String(seed) });
    if (outcome.type === "READY" && outcome.firstPlayer === first) return outcome;
  }
  throw new Error(`先攻が ${first} になる種が見つからない`);
}

export const submit = (session: GameSession, selectedPatternRef: number) => {
  const { decisionId, stateVersion } = waiting(session.advance());
  return session.submitDecision({ decisionId, stateVersion, selectedPatternRef });
};
