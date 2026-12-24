/**
 * 能力やアクションのある切札（act-frame.yaml の切札のうち、今ある分）の、どの2枚の組でも、同じように始めて遊べること。
 * 未割当の切札（#672）は、相手のもう1枚と、最後の1組で確かめる。公式：frame.yaml のエクストラ「始め方」。切札は1人2枚。
 */
import { describe, expect, it } from "vitest";
import { iterateZoneCards } from "../../domain/rules/PlayerZones";
import { SeededRandom } from "../../engine/random/RandomSource";
import { RandomPolicy } from "../../engine/simulation/DecisionPolicy";
import { StateHasher } from "../../engine/simulation/StateHasher";
import { GameSession } from "../../engine/session/GameSession";
import { reconstructMatch } from "../../engine/replay/ReplayReconstructionService";
import { pickPreGameSelections } from "../../engine/regulation/PreGameCardKinds";
import { selectPreGameCardsAutomatically } from "../../engine/regulation/PreGameMatchSelections";
import { SimulatorDeckProfileResolver } from "../../engine/regulation/SimulatorDeckProfileResolver";
import { ScenarioCompiler } from "../../engine/scenario/ScenarioCompiler";
import { ScenarioDefinitionV1 } from "../../domain/scenario/ScenarioTypes";
import { buildPlaytestShareUrl, parsePlaytestShareUrl } from "../../ui/playtest/PlaytestShareUrl";
import { decodeScenarioDefinitionV1FromUrlParam, encodeScenarioDefinitionV1ToUrlParam } from "../../ui/scenario/ScenarioShareUrl";
import { card, catalog, chooseCards, extraFrame, fullRulePackage, startExtra, waiting } from "../fixtures/extraOpening/extraMatch";
import { TRUMP_CARDS } from "../fixtures/extraOpening/trumpCards";
import { extraRules } from "../rules-vnext/extraGame";

const TRUMPS = TRUMP_CARDS.map((t) => t.code);
const PAIRS = TRUMPS.flatMap((a, i) => TRUMPS.slice(i + 1).map((b) => [a, b] as const));
/** 能力もアクションもない札どうし */
const UNASSIGNED = ["S6", "HQ"] as const;
const toCard = (code: string) => card(code[0], code.slice(1));
/** 相手には、重ならない組を持たせる */
const otherPair = (pair: readonly string[]) => TRUMPS.filter((t) => !pair.includes(t)).slice(0, 2);
const codes = (session: GameSession, seat: "p1" | "p2") => session.state.players[seat].trumps.map((u: any) => `${u.cards[0].suit}${u.cards[0].rank}`);

it("調べる組は、フレームにある個別の切札30枚の、全部の組", () => {
  expect(TRUMPS).toHaveLength(30);
  const selectable = extraRules.components.filter((c) => c.type === "trump" && c.unitCondition?.face === "up" && !c.unitCondition.otherwise).map((c) => `${c.unitCondition!.cards.suit[0].toUpperCase()}${c.unitCondition!.cards.rank}`);
  expect([...TRUMPS].sort()).toEqual(selectable.sort());
});

describe.each([...PAIRS, UNASSIGNED])("%s と %s", (...pair) => {
  const foePair = otherPair(pair);
  const selections = chooseCards(pair.map(toCard), foePair.map(toCard));

  it("始めて40手進めても、札が全部あり、途中で保存しても、もう一度再生しても、同じ盤面になる", () => {
    const { session, activeMatch } = startExtra(selections);
    expect([codes(session, "p1"), codes(session, "p2")]).toEqual([[...pair], foePair]);
    const policy = new RandomPolicy(new SeededRandom(736));
    const transcript: any[] = [];
    let restored: GameSession | undefined;
    for (let step = session.advance(); step.type === "WAITING_FOR_DECISION" && transcript.length < 40; step = session.advance()) {
      if (transcript.length === 20) restored = GameSession.fromSnapshot(JSON.parse(JSON.stringify(session.createSnapshot())), session.rulePackage);
      const { decisionId, stateVersion, playerId } = step.request;
      const response = { ...policy.choose(step.request), decisionId, stateVersion };
      session.submitDecision(response);
      if (restored) {
        const request = waiting(restored.advance());
        restored.submitDecision({ ...response, decisionId: request.decisionId, stateVersion: request.stateVersion });
      }
      transcript.push({ seq: transcript.length + 1, actor: "human", playerId, decisionId, stateVersion, response });
    }
    const hash = StateHasher.hash(session.state);
    expect(StateHasher.hash(restored!.state)).toBe(hash);
    const replayed = reconstructMatch({
      environmentId: activeMatch.environmentId, seed: activeMatch.seed, ...pickPreGameSelections(activeMatch),
      transcript, decisionCount: transcript.length, catalog, fullRulePackage, expectedRulePackage: activeMatch.rulePackage, allowUnimplemented: true,
    } as any);
    if (replayed.status !== "SUCCESS") throw new Error(JSON.stringify(replayed));
    expect(StateHasher.hash(replayed.session.state)).toBe(hash);
    for (const seat of ["p1", "p2"]) {
      const onStage = [...(session.state.stage?.requests ?? []), ...(session.resolvingRequest ? [session.resolvingRequest] : [])]
        .filter((r: any) => r.controller === seat).flatMap((r: any) => r.keyCards ?? []);
      const ids = new Set([...[...iterateZoneCards(session.state.players[seat])].map((c) => c.card), ...onStage].map((c: any) => c.id));
      expect(ids.size).toBe(54);
    }
  });

  it("共有 URL で開くと、同じ組を選んだ状態になる", () => {
    const url = buildPlaytestShareUrl("https://example.test/playtest/?preview=mast", { environmentId: "official:mast-extra", mode: "humanVsHuman", seedInput: "7", ...selections }, catalog);
    const parsed = parsePlaytestShareUrl(url, catalog) as any;
    expect(parsed.kind).toBe("READY");
    expect(parsed.config.trumpSelections).toEqual(selections.trumpSelections);
  });

  it("初期盤面設定で、表でも裏でも置け、共有 URL で開いても同じ盤面になる", () => {
    const side = (trumps: readonly string[]) => ({
      hand: [], field: [], grave: [],
      trumps: trumps.map((t, i) => ({ card: { suit: t[0] as any, rank: t.slice(1) }, face: i === 0 ? ("up" as const) : ("down" as const) })),
    });
    const definition: ScenarioDefinitionV1 = {
      version: 1, environmentId: "official:mast-extra", seed: 7, turnPlayer: "p1", chancePlayer: "p1", turnCount: 3, players: { p1: side(pair), p2: side(foePair) },
    };
    const decoded = decodeScenarioDefinitionV1FromUrlParam(encodeScenarioDefinitionV1ToUrlParam(definition));
    if (!decoded.success) throw new Error(JSON.stringify(decoded));
    const [before, after] = [definition, decoded.definition].map((d) => ScenarioCompiler.compile(d, catalog, fullRulePackage, { allowUnimplemented: true }));
    if (before.type !== "READY" || after.type !== "READY") throw new Error(JSON.stringify([before, after]));
    expect(codes(before.session, "p1")).toEqual([...pair]);
    expect(after.state).toEqual(before.state);
    expect(waiting(before.session.advance()).source.type).toBe("ACTION_REQUEST");
  });
});

it("自動で選ぶとき（AI の席、大量の対戦）は、種によって、能力やアクションのある切札の、どの組にもなる。未割当の切札は選ばない", () => {
  const context = { setup: extraFrame.setup!, deckProfile: SimulatorDeckProfileResolver.resolveDeckProfile(extraFrame, "mast-extra"), components: extraRules.components };
  const seen = { p1: new Set<string>(), p2: new Set<string>() };
  for (let matchSeed = 1; matchSeed <= PAIRS.length * 13; matchSeed++) {
    const { trumpSelections } = selectPreGameCardsAutomatically({ ...context, matchSeed });
    for (const seat of ["p1", "p2"] as const) seen[seat].add(trumpSelections![seat]!.map((c) => `${c.suit}${c.rank}`).sort().join());
  }
  const all = PAIRS.map((pair) => [...pair].sort().join()).sort();
  expect([[...seen.p1].sort(), [...seen.p2].sort()]).toEqual([all, all]);
});
