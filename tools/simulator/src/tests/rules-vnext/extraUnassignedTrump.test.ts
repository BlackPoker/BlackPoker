/**
 * 表切札のスクリプトがない札を切札にしたときの「未割当の切札」（#757）。
 *
 * 作者の答えは docs/work7a_extra_frame_rule_questions.md の Q-002 と、#672 の「作者が確認した設計意図」：
 * Joker を入れて、どのカードでも切札に選べる。スクリプトのない札も、表向きなら表切札（能力・アクション・ラベルなし）。
 * クローズと切札破壊の対象にできる。切札破壊が効くのは、キーカードとスートと数字が同じときだけ。
 * 個別の切札が足されたら、その札は未割当の対象から外れる。
 */
import { describe, expect, it } from "vitest";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { enumerateCandidates } from "../../engine/regulation/PreGameCardSelection";
import { getPreGameCardKinds } from "../../engine/regulation/PreGameCardKinds";
import { selectPreGameCardsAutomatically } from "../../engine/regulation/PreGameMatchSelections";
import { SimulatorDeckProfileResolver } from "../../engine/regulation/SimulatorDeckProfileResolver";
import { resolveComponentForUnit } from "../../engine/rules/characterUtils";
import { getPlayerActions } from "../../engine/rules/playerActions";
import { getTrumpFaceUpComponent, resolveTrumpComponent } from "../../engine/rules/trumpUtils";
import { ScenarioCompiler } from "../../engine/scenario/ScenarioCompiler";
import { ScenarioDefinitionV1 } from "../../domain/scenario/ScenarioTypes";
import { buildPlaytestShareUrl, parsePlaytestShareUrl } from "../../ui/playtest/PlaytestShareUrl";
import { decodeScenarioDefinitionV1FromUrlParam, encodeScenarioDefinitionV1ToUrlParam } from "../../ui/scenario/ScenarioShareUrl";
import { idsIn } from "../decision/hiddenIdLeak";
import { attempt, BOTH, card, catalog, chooseCards, extraFrame, fullRulePackage, startExtra } from "../fixtures/extraOpening/extraMatch";
import { OTHER_CARDS, TRUMP_CARDS } from "../fixtures/extraOpening/trumpCards";
import { act, board, codes, extraRules, passAll, play, refresh, resolved, settle, submit, waiting } from "./extraGame";
import { trumpsOf } from "./extraPairs";

const { components } = extraRules;
const toCard = (code: string) => (code === "JJoker" ? card("J", "Joker") : card(code[0], code.slice(1)));
const resolve = (code: string, face: "up" | "down") => resolveTrumpComponent({ face, cards: [toCard(code)] }, components);
const OTHERS = [...OTHER_CARDS.map((c) => c.code), "JJoker"];
const unassigned = components.find((c) => c.id === "trump.unassignedTrump")!;

describe("未割当の切札の定義", () => {
  it("名前は「未割当の切札」。能力・アクション・ラベルがない", () => {
    expect([unassigned.name, unassigned.type, unassigned.zone, unassigned.text?.ability]).toEqual(["未割当の切札", "trump", "trump", "なし"]);
    expect([unassigned.abilities ?? [], unassigned.actions ?? [], unassigned.properties?.labels ?? []]).toEqual([[], [], []]);
  });

  it("表向きなら、スクリプトのない札（Joker も）は全部「未割当の切札」、ある札は、それぞれの切札になる。裏向きなら、どれも「裏切札」", () => {
    expect(OTHERS.map((c) => resolve(c, "up")?.id)).toEqual(OTHERS.map(() => "trump.unassignedTrump"));
    expect(TRUMP_CARDS.map((c) => resolve(c.code, "up")?.name)).toEqual(TRUMP_CARDS.map((c) => c.name));
    expect([...OTHERS, ...TRUMP_CARDS.map((c) => c.code)].map((c) => resolve(c, "down")?.id)).toEqual(Array.from({ length: 53 }, () => "trump.secretTrump"));
  });

  it("条件に、札の名前を並べていない。個別の切札の定義を足すと、その札は未割当から外れる。並べる順は関係ない", () => {
    expect(unassigned.unitCondition).toEqual({ cards: { count: 1 }, face: "up", otherwise: true });
    const added: any = { id: "trump.test", name: "試し", type: "trump", zone: "trump", unitCondition: { cards: { count: 1, suit: "spade", rank: "6" }, face: "up" } };
    for (const list of [[...components, added], [added, ...components]]) {
      expect(getTrumpFaceUpComponent({ cards: [toCard("S6")] }, list)?.id).toBe("trump.test");
      expect(resolveComponentForUnit({ cards: [toCard("S6")], face: "up", zone: "trump", componentType: "trump", components: list }).id).toBe("trump.test");
      expect(getTrumpFaceUpComponent({ cards: [toCard("SQ")] }, list)?.id).toBe("trump.unassignedTrump");
    }
  });

  it("場のキャラクターには関係ない。未割当の切札があっても、2つ以上に当てはまる切札は、今までどおりエラーで止まる", () => {
    expect(resolveComponentForUnit({ cards: [toCard("S6")], face: "up", components }).id).toBe("character.soldier");
    const twice = [...components, { ...components.find((c) => c.id === "trump.revolution")!, id: "trump.other" }];
    expect(() => resolveTrumpComponent({ face: "up", cards: [toCard("SA")] }, twice)).toThrow(/複数のコンポーネント/);
  });
});

describe("切札に選べる札", () => {
  const deckProfile = SimulatorDeckProfileResolver.resolveDeckProfile(extraFrame, "mast-extra");
  const kind = getPreGameCardKinds().find((k) => k.field === "trumpSelections")!;

  it("Joker を入れて、デッキのどの札でも選べる", () => {
    const all = enumerateCandidates(deckProfile);
    expect(all.length).toBeGreaterThanOrEqual(53);
    expect(all.filter((c) => !kind.isSelectable || kind.isSelectable(c, components))).toEqual(all);
  });

  it("自動で選ぶとき（AI の席、大量の対戦）は、今までどおり、スクリプトのある札だけから選ぶ", () => {
    const named = new Set(TRUMP_CARDS.map((c) => c.code));
    for (let matchSeed = 1; matchSeed <= 300; matchSeed++) {
      const { trumpSelections } = selectPreGameCardsAutomatically({ setup: extraFrame.setup!, deckProfile, components, matchSeed });
      for (const seat of ["p1", "p2"] as const) expect(trumpSelections![seat]!.filter((c) => !named.has(`${c.suit}${c.rank}`))).toEqual([]);
    }
  });

  /** Joker は2枚あり、1枚はレアカードにするので、もう1枚を切札にする */
  const spare = (code: string) => (code === "JJoker" ? card("J", "Joker", 1) : toCard(code));

  it.each([["S6", "未割当の切札（♠6）"], ["JJoker", "未割当の切札（Joker）"]])("%s を選んで始め、表にして、対戦を進められる", (code, summary) => {
    const { session } = startExtra(chooseCards([spare(code), card("S", "A")], [spare(code), card("S", "A")]));
    for (let i = 0; i < 2; i++) {
      expect(waiting(session).catalog.effectSelections.map((e) => e.summary)).toEqual([summary, "革命（♠A）"]);
      submit(session, 0);
    }
    const request = waiting(session);
    expect(request.source.type).toBe("ACTION_REQUEST");
    for (const { trumps } of request.observation.players) expect(resolveTrumpComponent(trumps[0] as any, components)?.id ?? trumps[0].face).toBe("trump.unassignedTrump");
  });

  it("共有 URL と、初期盤面設定でも使える。同じ盤面になる", () => {
    const selections = chooseCards([toCard("S6"), spare("JJoker")], BOTH);
    const url = buildPlaytestShareUrl("https://example.test/playtest/?preview=mast", { environmentId: "official:mast-extra", mode: "humanVsHuman", seedInput: "7", ...selections }, catalog);
    const parsed = parsePlaytestShareUrl(url, catalog) as any;
    expect([parsed.kind, parsed.config.trumpSelections]).toEqual(["READY", selections.trumpSelections]);
    expect(attempt(selections).type).toBe("READY");

    const side = (...trumps: [string, "up" | "down"][]) => ({ hand: [], field: [], grave: [], trumps: trumps.map(([code, face]) => ({ card: { suit: code[0] as any, rank: code.slice(1), ...(code === "JJoker" && { occurrence: 1 }) }, face })) });
    const definition: ScenarioDefinitionV1 = {
      version: 1, environmentId: "official:mast-extra", seed: 7, turnPlayer: "p1", chancePlayer: "p1", turnCount: 3,
      players: { p1: side(["S6", "up"], ["JJoker", "down"]), p2: side(["JJoker", "up"], ["HQ", "down"]) },
    };
    const decoded = decodeScenarioDefinitionV1FromUrlParam(encodeScenarioDefinitionV1ToUrlParam(definition));
    if (!decoded.success) throw new Error(JSON.stringify(decoded));
    const [before, after] = [definition, decoded.definition].map((d) => ScenarioCompiler.compile(d, catalog, fullRulePackage, { allowUnimplemented: true }));
    if (before.type !== "READY" || after.type !== "READY") throw new Error(JSON.stringify([before, after]));
    expect([trumpsOf(before.state.players.p1), trumpsOf(before.state.players.p2)]).toEqual([["S6", "-JJoker"], ["JJoker", "-HQ"]]);
    expect(after.state).toEqual(before.state);
    expect(waiting(before.session).source.type).toBe("ACTION_REQUEST");
  });
});

describe("未割当の切札と、アクション", () => {
  it("使えるアクションは増えない", () => {
    const names = (trumps: string[]) => {
      const { session, myKey } = board({ trumps });
      return getPlayerActions(myKey, { state: session.state, actions: extraRules.actions, components }).map((a) => a.id);
    };
    expect(names(["S6", "JJoker"])).toEqual(names([]));
  });

  it.each(["S6", "JJoker"])("%s：クローズの対象にでき、裏になる。このターンが終わるまで、オープンしても表にならない", (code) => {
    const { session, me } = board({ trumps: [code], field: ["-C10", "-C9"], hand: ["DQ", "D4"] });
    play(session, me, "action.close", ["DQ"], me.trumps[0].unitId);
    passAll(session);
    expect([trumpsOf(me), me.fog.length]).toEqual([[`-${code}`], 1]);
    act(session, { action: "action.open" });
    settle(session);
    expect(trumpsOf(me)).toEqual([`-${code}`]);
  });

  it("裏の札は、オープンで未割当の切札になる", () => {
    const { session, me } = board({ trumps: ["-S6"], field: ["-C10", "-C9"] });
    act(session, { action: "action.open" });
    settle(session);
    expect([trumpsOf(me), resolveTrumpComponent(me.trumps[0], components)?.id]).toEqual([["S6"], "trump.unassignedTrump"]);
  });

  it("切札破壊の対象にできる。効くのは、キーカードとスートと数字が同じときだけ。Joker には効かない", () => {
    const destroy = (trump: string, key: string) => {
      const { session, me, foe } = board({ trumps: [trump], field: ["-C10"], hand: [] }, { hand: [], field: ["-D10"] });
      foe.hand.push({ ...toCard(key), id: `${session.state.players.p1 === foe ? "p1" : "p2"}-key`, value: 6 });
      act(session, { action: "action.end" });
      passAll(session);
      refresh(session);
      play(session, foe, "action.trumpDestroy", [key], me.trumps[0].unitId);
      passAll(session);
      expect(resolved(session, "action.trumpDestroy")).toHaveLength(1);
      return [trumpsOf(me), codes(me.grave).includes(trump)];
    };
    expect(destroy("S6", "S6")).toEqual([[], true]);
    expect(destroy("S6", "C6")).toEqual([["S6"], false]);
    expect(destroy("S6", "S8")).toEqual([["S6"], false]);
    expect(destroy("JJoker", "S6")).toEqual([["JJoker"], false]);
  });
});

describe("未割当の切札の札が、伏せてある間に相手へ漏れないこと", () => {
  it("相手の観測に、札の名前も ID も、未割当かどうかも出ない", () => {
    const seen = (code: string) => {
      const { session, me, foeKey } = board({ trumps: [`-${code}`] });
      const observation = ObservationFactory.createObservation(session.state, foeKey, { components });
      expect(idsIn(observation, [me.trumps[0].cards[0].id])).toEqual([]);
      const { unitId: _, ...trump } = observation.players.find((p) => p.playerId !== foeKey)!.trumps[0] as any;
      return trump;
    };
    expect(seen("S6")).toEqual(seen("SA"));
    expect(seen("JJoker")).toEqual(seen("SA"));
  });
});
