import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { findPlayerZone, iterateZoneCards, PLAYER_ZONES, PlayerZone } from "../../domain/rules/PlayerZones";
import { isCardInGameZones } from "../../engine/rules/cardUtils";
import { ActionActivationConditionEvaluator } from "../../engine/rules/ActionActivationConditionEvaluator";
import { CommandContext, CommandRegistry } from "../../engine/rules/CommandRegistry";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";
import { MatchLogRecorder, normalizeCardLocation } from "../../engine/log/MatchLogRecorder";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { StateHasher } from "../../engine/simulation/StateHasher";
import { CycleStateFingerprint } from "../../engine/diagnostics/CycleStateFingerprint";
import { SemanticFingerprintCalculator } from "../../engine/ai/SemanticFingerprintCalculator";
import { DecisionFeatureEncoder } from "../../engine/ai/DecisionFeatureEncoder";
import { extractKnownCardDetails } from "../../engine/ai/CardSelectionDiagnosticEngine";
import { verifyCardConservation } from "../../engine/regulation/OfficialRegulationMatchSetup";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { createCoreBattlePresetState } from "../../engine/session/playtest/createCoreBattlePlaytest";
import { validatePlaytestPreset } from "../../engine/session/playtest/validatePlaytestPreset";
import { startMatchAttempt, OFFICIAL_ENV_PREFIX } from "../../engine/playtest/PlaytestEnvironmentController";
import { compileScenarioDefinitionV1 } from "../../engine/scenario/ScenarioCompiler";
import type { CardOccurrenceSelection } from "../../engine/regulation/SimulatorDeckProfileResolver";
import { languageSchema } from "../../cli/bpLanguage/schema";

/**
 * 置き場の一覧（PLAYER_ZONES）と、置き場を回る処理のつき合わせ（#719 の To-Be 1・2）。
 *
 * 置き場を1つ足したら、ここが落ちる。落ちた処理を直すか、見なくてよい理由を except に書く。
 */
const rulePackage = loadRulePackageForBrowser();
const catalog = loadRegulationCatalogForBrowser();
const CARD = { id: "test-card", suit: "C", rank: "9", value: 9 };
const OTHER = { id: "test-other", suit: "C", rank: "8", value: 8 };

/** カードを置く場所。フォグはカードを2枚持てるので、2枚目も1つの場所として数える */
type Place = PlayerZone["key"] | "fogSecondCard";
const PUT: Record<Place, (player: any) => void> = {
  life: (p) => p.life.push(CARD),
  hand: (p) => p.hand.push(CARD),
  field: (p) =>
    p.field.push({ unitId: "test-unit", componentId: "character.soldier", face: "up", state: "charge", cards: [CARD] }),
  fog: (p) => p.fog.push({ fogId: "test-fog", componentId: "fog.up", card: CARD, cards: [CARD], bindings: {} }),
  fogSecondCard: (p) => p.fog[0].cards.push(CARD),
  grave: (p) => p.grave.push(CARD),
  pack: (p) => p.pack.cards.push(CARD),
  rareCards: (p) => p.rareCards.push(CARD),
  trumps: (p) => p.trumps.push({ unitId: "test-trump", componentId: "trump.fortress", face: "up", cards: [CARD] }),
};
const PLACES: Place[] = [...PLAYER_ZONES.map((zone) => zone.key), "fogSecondCard"];

const emptyPlayer = (): any => ({
  life: [],
  hand: [],
  field: [],
  fog: [],
  grave: [],
  pack: { opened: true, cards: [] },
  rareCards: [],
  trumps: [],
});

/** p1 のその場所にだけ CARD がある盤面と、ない盤面（2枚目のフォグを見るときは、どちらにも1枚目のフォグを置く） */
function createStates(place: Place) {
  const create = (): any => {
    const state = {
      stateVersion: 1,
      turnPlayer: "p1",
      nonTurnPlayer: "p2",
      players: { p1: emptyPlayer(), p2: emptyPlayer() },
      stage: { requests: [], history: [] },
      requestBuffer: { requests: [], history: [] },
    };
    if (place === "fogSecondCard") {
      state.players.p1.fog.push({ fogId: "test-fog", componentId: "fog.up", card: OTHER, cards: [OTHER], bindings: {} });
    }
    return state;
  };
  const before = create();
  const after = create();
  PUT[place](after.players.p1);
  return { before, after };
}

const zoneOf = (place: Place) => PLAYER_ZONES.find((zone) => zone.key === (place === "fogSecondCard" ? "fog" : place))!;

/** p1 の CARD が入っている「並んでいるもの」（カード、ユニット、フォグ）に、目印を足した盤面 */
function markEntry(state: any, mark: Record<string, string>) {
  const copy = JSON.parse(JSON.stringify(state));
  const found = [...iterateZoneCards(copy.players.p1)].find(({ card }) => card.id === CARD.id)!;
  Object.assign(found.entry, mark);
  return copy;
}

/** CARD と、それが入ったユニットを、手の候補が指している判断 */
function decisionFor(state: any, viewer: "p1" | "p2", refs: Record<string, number> = {}): any {
  return {
    decisionId: "zones",
    stateVersion: 1,
    playerId: viewer,
    source: { type: "ACTION_REQUEST" },
    observation: ObservationFactory.createObservation(state, viewer),
    patterns: [{ kind: "ACTION", ...refs }],
    catalog: {
      actions: [],
      cardSelections: [{ cardIds: [CARD.id], displayCodes: ["C9"] }],
      unitSelections: [{ unitIds: ["test-unit"], displayNames: [] }, { unitIds: ["test-trump"], displayNames: [] }],
      costPayments: [],
      targetSelections: [],
      effectSelections: [],
      orderSelections: [],
    },
  };
}
const patternValues = (state: any, viewer: "p1" | "p2", refs: Record<string, number>) =>
  JSON.stringify(DecisionFeatureEncoder.encode(decisionFor(state, viewer, refs)).patterns);

interface Walker {
  /** その場所のカードを見ているか */
  readonly sees: (before: any, after: any, place: Place) => boolean;
  /** 見ていない場所と、その理由。見るように直したら、ここから消す */
  readonly except?: Partial<Record<Place, string>>;
}

const NO_UNITS = "キャラクターや切札のユニットを置く場所ではない";
const WITHOUT_UNITS: Walker["except"] = {
  life: NO_UNITS,
  hand: NO_UNITS,
  fog: NO_UNITS,
  fogSecondCard: NO_UNITS,
  grave: NO_UNITS,
  pack: NO_UNITS,
  rareCards: NO_UNITS,
};
const DETAIL_ONLY = "診断の表示だけに使う。見つからないカードの名前は、手の候補の一覧（displayCodes）から出る";

const WALKERS: Record<string, Walker> = {
  "カードを探す（isCardInGameZones）": {
    sees: (before, after) => !isCardInGameZones(CARD.id, before) && isCardInGameZones(CARD.id, after),
  },
  "カードの枚数の確認（verifyCardConservation）": {
    sees: (_before, after, place) => {
      const deck: any[] = place === "fogSecondCard" ? [OTHER, CARD] : [CARD];
      verifyCardConservation("p1", after.players.p1, deck);
      expect(() => verifyCardConservation("p1", after.players.p1, deck.slice(0, -1))).toThrow();
      return true;
    },
  },
  "初めの盤面の、重なったカードの点検（validatePlaytestPreset）": {
    sees: (_before, after) => {
      after.players.p1.hand.push(CARD);
      return validatePlaytestPreset(after, rulePackage).errors.some((e) => e.includes(`${CARD.id} が重複`));
    },
  },
  "盤面のハッシュ（StateHasher）": {
    sees: (before, after) => StateHasher.hash(before) !== StateHasher.hash(after),
  },
  "循環の検出（CycleStateFingerprint）": {
    sees: (before, after) => CycleStateFingerprint.compute(before) !== CycleStateFingerprint.compute(after),
  },
  "持ち主から見た盤面（ObservationFactory）": {
    sees: (_before, after) =>
      JSON.stringify(ObservationFactory.createObservation(after, "p1").players).includes(CARD.id),
    except: { life: "ライフは、持ち主にも枚数しか見えない" },
  },
  "AI の盤面の指紋（computeSgf2）": {
    sees: (before, after) =>
      SemanticFingerprintCalculator.computeSgf2(before) !== SemanticFingerprintCalculator.computeSgf2(after),
  },
  "AI の観測の指紋（computePof3）": {
    sees: (before, after) => {
      const [a, b] = [before, after].map((state) =>
        SemanticFingerprintCalculator.computePof3(ObservationFactory.createObservation(state, "p1"))
      );
      return a !== b;
    },
  },
  "起動条件の枚数（zoneCount）": {
    sees: (before, after, place) => {
      const count = (state: any) =>
        ActionActivationConditionEvaluator.evaluate(
          { zoneCount: { zone: zoneOf(place).yaml, atLeast: 1 } } as any,
          { state, playerKey: "p1" }
        ).isLegal;
      return !count(before) && count(after);
    },
    except: { fogSecondCard: "フォグは、カードの枚数ではなくフォグの数を数える" },
  },
  "カードの公開（revealCard）が場所を探す": {
    sees: (_before, after, place) => {
      const registry = new CommandRegistry();
      const logRecorder = new MatchLogRecorder({ matchId: "zones" });
      const context: CommandContext = { state: after, playerKey: "p1", logRecorder };
      registry.execute("revealCard", { card: CARD.id }, context);
      const event: any = logRecorder.getEvents().find((e) => e.type === "card.revealed");
      return event?.suit === CARD.suit && event.fromZone === zoneOf(place).yaml;
    },
  },
  "誘発の条件（activeComponent）が見る置き場": {
    sees: (_before, after, place) => {
      const state = markEntry(after, { componentId: "test.component", face: "up" });
      const activeComponent = { relation: "self", zone: zoneOf(place).yaml, component: "test.component", face: "up" };
      const action: any = {
        id: "action.test",
        type: "triggered",
        request: { trigger: "triggered", speed: "immediate" },
        triggerCondition: { event: "actionResolved", condition: { actionId: "action.end", activeComponent } },
      };
      const event = { type: "actionResolved", payload: { actionId: "action.end", playerKey: "p1" } };
      new CommandRegistry().triggerResolver.resolveTriggers(event as any, { state, playerKey: "p1", actions: [action] });
      return state.requestBuffer.requests.some((r: any) => r.controller === "p1");
    },
  },
  "めくったカードに付ける番号の、重なりよけ（takeUntilLegacyCard）": {
    sees: (_before, after) => {
      const unitId = `unit-grave-p1-seq-0-v1-${OTHER.id}-revealed`;
      const state = markEntry(after, { unitId });
      state.players.p1.life.unshift({ ...OTHER, id: `${OTHER.id}-revealed` }, { id: "test-ace", suit: "C", rank: "A", value: 1 });
      new CommandRegistry().execute("takeUntilLegacyCard", {}, { state, playerKey: "p1" });
      return state.players.p1.grave.at(-1).unitId === `${unitId}#2`;
    },
  },
  "AI の特徴（盤面。持ち主から）": {
    sees: (before, after) => {
      const [a, b] = [before, after].map((s) => DecisionFeatureEncoder.encodeContextOnly(decisionFor(s, "p1")).join());
      return a !== b;
    },
    except: { fogSecondCard: "フォグの数を数える" },
  },
  "AI の特徴（盤面。相手から）": {
    sees: (before, after) => {
      const [a, b] = [before, after].map((s) => DecisionFeatureEncoder.encodeContextOnly(decisionFor(s, "p2")).join());
      return a !== b;
    },
    except: { fogSecondCard: "フォグの数を数える" },
  },
  "AI の特徴（手の候補が指すカード）": {
    sees: (before, after) => {
      const refs = { keyCardSelectionRef: 0 };
      return patternValues(before, "p1", refs) !== patternValues(after, "p1", refs);
    },
    except: {
      life: "ライフは、持ち主にも枚数しか見えない",
      fogSecondCard: "フォグの1枚目だけを見る。足すと、AI の入力の値が変わる。別の Issue で直す",
    },
  },
  "AI の特徴（手の候補が指すユニット。持ち主からと、相手から）": {
    sees: (before, after) => {
      const seen = (["p1", "p2"] as const).flatMap((viewer) =>
        [0, 1].map((ref) => {
          const refs = { keyUnitSelectionRef: ref };
          return patternValues(before, viewer, refs) !== patternValues(after, viewer, refs);
        })
      );
      return (seen[0] || seen[1]) && (seen[2] || seen[3]);
    },
    except: WITHOUT_UNITS,
  },
  "AI の特徴（ブロックの割り当て。持ち主からと、相手から）": {
    sees: (_before, after) =>
      (["p1", "p2"] as const).every(
        (viewer) => DecisionFeatureEncoder.createBlockAssignmentEncoderContext(decisionFor(after, viewer)).allUnitsMap.size === 1
      ),
    except: WITHOUT_UNITS,
  },
  "AI の診断に出すカード（extractKnownCardDetails）": {
    sees: (_before, after) => extractKnownCardDetails(CARD.id, decisionFor(after, "p1")).suit === CARD.suit,
    except: { life: "ライフは、持ち主にも枚数しか見えない", fog: DETAIL_ONLY, fogSecondCard: DETAIL_ONLY, pack: DETAIL_ONLY, rareCards: DETAIL_ONLY },
  },
  "ログの場所の名前（normalizeCardLocation）": {
    sees: (_before, _after, place) => {
      const location: any = normalizeCardLocation(zoneOf(place).yaml, "p1");
      return location.kind === "zone" && location.zone === zoneOf(place).yaml;
    },
  },
};

/** 5つの置き場（ライフ、手札、場、フォグ、墓地）を全部書いているファイル＝置き場を回る処理があるファイル */
const WALKER_FILES: Record<string, string> = {
  "cli/scenarioRunner.ts": "確認用の場面と、その表示。遊ぶ盤面は作らない",
  "cli/v92BaselineEvidenceRunner.ts": "第9.2版の記録用の、決まった盤面。遊ぶ盤面は作らない",
  "engine/ai/SemanticFingerprintCalculator.ts": "上の表",
  "engine/decision/ObservationFactory.ts": "上の表",
  "engine/diagnostics/CycleStateFingerprint.ts": "上の表",
  "engine/regulation/OfficialRegulationMatchSetup.ts": "盤面を作る所",
  "engine/rules/ActionActivationConditionEvaluator.ts": "上の表",
  "engine/rules/commandHandlers.ts": "1つの命令が、決まった置き場だけを動かす。全部を回る所は PLAYER_ZONES を使う",
  "engine/scenario/ScenarioCompiler.ts": "盤面を作る所",
  "engine/session/playtest/createCoreBattlePlaytest.ts": "盤面を作る所",
  "engine/simulation/StateHasher.ts": "上の表",
};

const SRC = path.resolve(__dirname, "../..");
function readSources(dir: string): { file: string; text: string }[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "tests" ? [] : readSources(full);
    if (!/\.tsx?$/.test(entry.name)) return [];
    return [{ file: path.relative(SRC, full), text: fs.readFileSync(full, "utf-8") }];
  });
}

describe("プレイヤーの置き場の一覧（#719）", () => {
  describe.each(Object.entries(WALKERS))("%s", (_name, walker) => {
    it.each(PLACES)("%s", (place) => {
      expect(PUT[place], `${place} にカードを置く書き方を PUT に足す`).toBeDefined();
      const { before, after } = createStates(place);
      const reason = walker.except?.[place];
      expect(walker.sees(before, after, place), reason ?? "この置き場を見ていない").toBe(reason === undefined);
    });
  });

  it("全部の置き場のカードを、場所と一緒に1回ずつ返す（iterateZoneCards）", () => {
    for (const place of PLACES) {
      const found = [...iterateZoneCards(createStates(place).after.players.p1)].filter(({ card }) => card === CARD);
      expect(found.map(({ zone }) => zone.key)).toEqual([zoneOf(place).key]);
    }
    // カードを持たないユニット・フォグ・切札は、カードとして数えない
    const player = { field: [{ unitId: "u" }], fog: [{ fogId: "f" }], trumps: [{ componentId: "trump.fortress" }] };
    expect([...iterateZoneCards(player)]).toEqual([]);
  });

  describe("盤面を作る所は、一覧の置き場を全部作り、一覧にない置き場を作らない", () => {
    const NOT_ZONES = ["name", "graveTopCardId"];
    const check = (state: any, without: readonly string[] = []) => {
      for (const player of Object.values<any>(state.players)) {
        const keys = Object.keys(player).filter((key) => !NOT_ZONES.includes(key));
        expect(keys.sort()).toEqual(PLAYER_ZONES.map((z) => z.key).filter((key) => !without.includes(key)).sort());
      }
    };

    it("Core Battle", () => {
      // この盤面には、レギュレーションがなく、パックとレアカードを使わない
      check(createCoreBattlePresetState(), ["pack", "rareCards"]);
    });

    it.each([...catalog.regulations.keys()])("公式の準備：%s（始めと、40手進めた後）", (regulationId) => {
      const hand: CardOccurrenceSelection[] = [
        { suit: "S", rank: "A", occurrence: 0 },
        { suit: "S", rank: "2", occurrence: 0 },
        { suit: "S", rank: "3", occurrence: 0 },
      ];
      const outcome = startMatchAttempt({
        environmentId: `${OFFICIAL_ENV_PREFIX}${regulationId}`,
        seedInput: "42",
        scenarioHandSelections: regulationId.includes("strategy") ? { p1: hand, p2: hand } : undefined,
        catalog,
        fullRulePackage: rulePackage,
      });
      if (outcome.type !== "READY") throw new Error(`${outcome.type}: ${outcome.setupNotice.message}`);
      check(outcome.session.state);
      let step = outcome.initialStep;
      for (let i = 0; i < 40 && step.type !== "FINISHED"; i++) {
        step =
          step.type === "PROGRESSED"
            ? outcome.session.advance()
            : outcome.session.submitDecision({
                decisionId: step.request.decisionId,
                stateVersion: step.request.stateVersion,
                selectedPatternRef: (i * 7) % step.request.patterns.length,
              });
      }
      check(outcome.session.state);
    });

    it("シナリオ", () => {
      const result = compileScenarioDefinitionV1(
        {
          version: 1,
          environmentId: `${OFFICIAL_ENV_PREFIX}light-entry16`,
          seed: 42,
          turnPlayer: "p1",
          chancePlayer: "p1",
          turnCount: 1,
          players: {
            p1: { hand: [{ suit: "S", rank: "A" }], field: [], grave: [], life: { count: 15 } },
            p2: { hand: [{ suit: "S", rank: "3" }], field: [], grave: [], life: { count: 15 } },
          },
        },
        catalog,
        rulePackage
      );
      if (result.type !== "READY") throw new Error(JSON.stringify(result));
      check(result.state);
    });
  });

  it("BP言語の zone に書ける名前は、全部一覧にある", () => {
    const used = new Set<string>();
    const collect = (node: any, inZone: boolean) => {
      if (!node || typeof node !== "object") return;
      if (inZone && Array.isArray(node.enum)) node.enum.forEach((name: string) => used.add(name));
      for (const [key, value] of Object.entries(node)) collect(value, inZone || /zone$/i.test(key));
    };
    collect(languageSchema, false);
    // request は、置き場ではなくリクエストが預かっているカード
    used.delete("request");
    expect([...used].sort()).toEqual(PLAYER_ZONES.map((zone) => zone.yaml).sort());
  });

  it("置き場を回る処理のあるファイルは、全部この試験で見ている", () => {
    const five = ["life", "hand", "field", "fog", "grave"];
    const files = readSources(SRC)
      .filter(({ text }) => five.every((zone) => new RegExp(`[.]${zone}\\b|\\b${zone}:`).test(text)))
      .map(({ file }) => file);
    expect(files.sort(), "新しいファイルは、上の表に足すか、PLAYER_ZONES を使う形にする").toEqual(Object.keys(WALKER_FILES).sort());
  });

  describe("切札の置き場の名前", () => {
    it("YAML の trump と、盤面の trumps が、同じ置き場を指す", () => {
      expect(findPlayerZone("trump")).toBe(findPlayerZone("trumps"));
      expect(findPlayerZone("trump")?.key).toBe("trumps");
      expect(findPlayerZone("deck")).toBeUndefined();
    });

    it("前の名前（players.*.trump）を読む所も、書く所もない。名前に s を足して引く所もない", () => {
      const old = readSources(SRC).filter(({ text }) => /\.trump\b|\["trump"\]|\btrump: \[|\$\{[^}]*\}s`\]/.test(text));
      // 前の診断データを、読むときに直す所だけ
      expect(old.map(({ file }) => file)).toEqual(["engine/replay/legacyDiagnosticData.ts"]);
    });

    it("切札が0枚なら、置き場が空でも、なくても、盤面のハッシュは同じ", () => {
      const state = createCoreBattlePresetState();
      const without = createCoreBattlePresetState();
      delete without.players.p1.trumps;
      delete without.players.p2.trumps;
      expect(StateHasher.hash(without)).toBe(StateHasher.hash(state));
      expect(CycleStateFingerprint.compute(without)).toBe(CycleStateFingerprint.compute(state));
    });
  });
});
