import { RulePackage, ComponentDefinition } from "../../domain/rules/RulePackage";
import { iterateZoneCards } from "../../domain/rules/PlayerZones";
import {
  CardDefinition,
  FrameDefinition,
  RegulationDefinition,
  SetupOutcome,
} from "../../domain/regulation/RegulationDefinition";
import {
  executeFirstPlayerDetermination,
  applyGameStart,
  isFirstPlayerDeterminationExhausted,
  isGameStartDrawLifeExhausted,
} from "../session/setup/commonSetupProcedures";
import { hasOpening, prepareOpening, presetSoldierUnitId } from "../session/setup/OpeningCoordinator";
import { SeededRandom, RandomSource } from "../random/RandomSource";
import { PlayerKey } from "../../domain/decision/DecisionSource";
import { getOpponentPlayerKey } from "../rules/playerUtils";
import { rankToValue, matchesRank } from "../rules/cardUtils";
import { SimulatorDeckProfileResolver, SimulatorDeckProfile } from "./SimulatorDeckProfileResolver";
import { PRE_GAME_SEATS, PreGameSeat, PreGameSelections } from "./PreGameCardKinds";
import { reservePreGameCards, ReservedPreGameCards } from "./PreGameMatchSelections";

export interface InGameCard {
  readonly id: string;
  readonly suit: "S" | "H" | "D" | "C" | "J";
  readonly rank: string;
  readonly value: number;
}

export interface OfficialRegulationSetupOptions extends PreGameSelections {
  readonly matchId?: string;
  readonly playerNames?: {
    readonly p1?: string;
    readonly p2?: string;
  };
  readonly deckProfile?: SimulatorDeckProfile;
}

import {
  deriveSeed,
  shuffleCards,
  shuffleDeterministic,
  deriveRuntimeShuffleSeed,
} from "../random/DeterministicShuffle";
export { deriveSeed, shuffleCards, shuffleDeterministic, deriveRuntimeShuffleSeed };

/**
 * 候補カードが、選択中の公式 RulePackage 内で「プリセット兵士として適格」な Component に適合するか判定します。
 */
export function findMatchingPresetSoldierComponent(
  card: InGameCard,
  components: readonly ComponentDefinition[]
): ComponentDefinition | undefined {
  return components.find((comp) => {
    if (comp.type !== "character") return false;
    if (comp.properties?.eligibleAsPresetSoldier !== true) return false;

    // unitCondition のカード枚数およびランク条件を検証
    const cond = comp.unitCondition;
    if (!cond || !cond.cards) return false;

    // プリセット兵士は 1枚構成
    if (cond.cards.count !== undefined && cond.cards.count !== 1) return false;
    if (cond.cards.minCount !== undefined && cond.cards.minCount > 1) return false;

    if (cond.cards.rank) {
      return matchesRank(card.rank, card.value, cond.cards.rank);
    }

    return true;
  });
}

/**
 * カード保存則（16枚が全領域で完全保存、消失・重複なし）を検証します。
 */
export function verifyCardConservation(
  playerKey: PlayerKey,
  player: any,
  expectedDeck: readonly CardDefinition[],
  stateOrAdditionalCards?: any
): void {
  const cards: InGameCard[] = Array.from(iterateZoneCards(player), ({ card }) => card);

  // Stage Key Cards (リクエスト中に一時保持されているカード)
  if (stateOrAdditionalCards) {
    if (Array.isArray(stateOrAdditionalCards)) {
      cards.push(...stateOrAdditionalCards);
    } else if (stateOrAdditionalCards.stage && Array.isArray(stateOrAdditionalCards.stage.requests)) {
      for (const req of stateOrAdditionalCards.stage.requests) {
        if (req.controller === playerKey && Array.isArray(req.keyCards)) {
          cards.push(...req.keyCards);
        }
      }
    }
  }

  if (cards.length !== expectedDeck.length) {
    throw new Error(
      `Card conservation violated for ${playerKey}: expected ${expectedDeck.length} cards, but found ${cards.length}`
    );
  }

  // ID 一意性チェック
  const idSet = new Set<string>();
  for (const c of cards) {
    if (idSet.has(c.id)) {
      throw new Error(`Duplicate card identity detected for ${playerKey}: card ID ${c.id}`);
    }
    idSet.add(c.id);
  }

  // suit + rank マルチセット突合
  const getMultisetKey = (c: { suit: string; rank: string }) => `${c.suit.toUpperCase()}-${String(c.rank).toUpperCase()}`;
  const expectedKeys = expectedDeck.map(getMultisetKey).sort();
  const actualKeys = cards.map(getMultisetKey).sort();

  if (expectedKeys.join(",") !== actualKeys.join(",")) {
    throw new Error(
      `Card multiset mismatch for ${playerKey}: expected [${expectedKeys.join(",")}], actual [${actualKeys.join(",")}]`
    );
  }
}

/**
 * ブラウザ環境・Node.js環境双方から安全に利用可能な公式レギュレーション初期盤面セットアップ。
 * （fs/path 等の Node.js 依存を一切含みません）
 */
export class OfficialRegulationMatchSetup {
  public static findMatchingPresetSoldierComponent = findMatchingPresetSoldierComponent;
  public static verifyCardConservation = verifyCardConservation;

  /**
   * 共通プリセットや先攻決定を行う前の、初期ゾーン配分完了時点の GameState ドラフトを構築します。
   * Strategy Frame 等の配分検証（Pack 14, Rare 1, Life 32, Hand 7）に利用可能です。
   */
  public static setupDraftZones(
    regulation: RegulationDefinition,
    frame: FrameDefinition,
    matchSeed: number,
    options?: OfficialRegulationSetupOptions,
    components: readonly ComponentDefinition[] = []
  ): any {
    const matchId = options?.matchId || `match-official-${matchSeed}`;
    const p1Name = options?.playerNames?.p1 || "Player A";
    const p2Name = options?.playerNames?.p2 || "Player B";

    // 1. デッキプロファイル解決 (SSOT) から P1, P2 のデッキを生成 (ID 一意化)
    const deckProfile = options?.deckProfile ?? SimulatorDeckProfileResolver.resolveDeckProfile(frame, regulation.id);
    const expectedDeck = deckProfile.cards;

    const buildDeck = (playerKey: PlayerKey): InGameCard[] => {
      const occurrenceMap = new Map<string, number>();
      return expectedDeck.map((c) => {
        const key = `${c.suit}-${c.rank}`;
        const occ = occurrenceMap.get(key) ?? 0;
        occurrenceMap.set(key, occ + 1);
        const occSuffix = occ > 0 ? `#${occ}` : "";
        return {
          id: `${playerKey}-c-${c.suit}${c.rank}${occSuffix}`,
          suit: c.suit,
          rank: c.rank,
          value: c.value !== undefined ? c.value : rankToValue(c.rank),
        };
      });
    };

    // 2. 対戦の前に選んだ札を、シャッフルの前にデッキから取り分ける
    const reserve = (seat: PreGameSeat): ReservedPreGameCards =>
      reservePreGameCards({
        rules: { setup: frame.setup, deckProfile, components },
        selections: options ?? {},
        seat,
        rawDeck: buildDeck(seat),
      });
    const reservedCards = { p1: reserve("p1"), p2: reserve("p2") };

    // 3. 独立した乱数ストリームで Seeded Shuffle (P1, P2 それぞれ独立)
    const p1Rng = new SeededRandom(deriveSeed(matchSeed, "p1-deck"));
    const p2Rng = new SeededRandom(deriveSeed(matchSeed, "p2-deck"));

    const p1Shuffled = shuffleCards(reservedCards.p1.remainingDeck, p1Rng);
    const p2Shuffled = shuffleCards(reservedCards.p2.remainingDeck, p2Rng);

    // 4. 初期配置 (Pack & Life)
    let p1Pack: any = undefined;
    let p2Pack: any = undefined;
    let p1Life: InGameCard[];
    let p2Life: InGameCard[];

    if (frame.setup.packCount !== undefined && frame.setup.packCount > 0) {
      const p1PackCards = p1Shuffled.slice(0, frame.setup.packCount);
      const p2PackCards = p2Shuffled.slice(0, frame.setup.packCount);
      p1Pack = { count: p1PackCards.length, opened: false, cards: p1PackCards };
      p2Pack = { count: p2PackCards.length, opened: false, cards: p2PackCards };
      p1Life = p1Shuffled.slice(frame.setup.packCount);
      p2Life = p2Shuffled.slice(frame.setup.packCount);
    } else {
      p1Life = p1Shuffled;
      p2Life = p2Shuffled;
    }

    // Setup Draft 時点ではゲーム開始情報を確定させず、未開始状態 (Pregame State) とする
    const state: any = {
      stateVersion: 1,
      version: 1,
      matchId,
      matchSeed,
      regulationId: regulation.id,
      formatId: regulation.formatId,
      frameId: regulation.frameId,
      turnPlayer: undefined,
      chancePlayer: undefined,
      focusPlayer: undefined,
      turnCount: 0,
      actionCount: 0,
      stage: { requests: [] },
      requestBuffer: { requests: [], history: [] },
      players: {
        p1: {
          name: p1Name,
          life: p1Life,
          hand: [],
          field: [],
          grave: [],
          fog: [],
          trumps: [],
          pack: p1Pack,
          rareCards: [],
        },
        p2: {
          name: p2Name,
          life: p2Life,
          hand: [],
          field: [],
          grave: [],
          fog: [],
          trumps: [],
          pack: p2Pack,
          rareCards: [],
        },
      },
    };

    // 5. 最初の手札と、選んだ札を置く
    // 選んだ札のうち手札に入る分だけ、ライフから引く枚数を減らす（ストラテジーなら、7枚のうち3枚）
    for (const seat of PRE_GAME_SEATS) {
      const player = state.players[seat];
      const { reserved } = reservedCards[seat];
      const chosenHandCount = reserved
        .filter(({ kind }) => kind.zone === "hand")
        .reduce((count, { cards }) => count + cards.length, 0);
      for (let i = chosenHandCount; i < frame.setup.initialHandCount; i++) {
        player.hand.push(player.life.shift());
      }
      for (const { kind, cards } of reserved) {
        player[kind.zone].push(...cards.map((card, index) => kind.toZoneEntry?.(card, seat, index) ?? card));
      }
    }

    return state;
  }

  /**
   * 公式ゲーム開始手順（公式ルール第9.1.2版 3.9 & 8.3.1.1）を実行し、ゲーム初期状態を構築します。
   */
  public static setupMatch(
    regulation: RegulationDefinition,
    frame: FrameDefinition,
    rulePackage: RulePackage,
    matchSeed: number,
    options?: OfficialRegulationSetupOptions
  ): SetupOutcome {
    const deckProfile = options?.deckProfile ?? SimulatorDeckProfileResolver.resolveDeckProfile(frame, regulation.id);
    const expectedDeck = deckProfile.cards;

    const state = OfficialRegulationMatchSetup.setupDraftZones(
      regulation,
      frame,
      matchSeed,
      options,
      rulePackage.components
    );
    const p1 = state.players.p1;
    const p2 = state.players.p2;

    // 5. 共通プリセット (3.9.1)
    for (const playerKey of ["p1", "p2"] as const) {
      const player = state.players[playerKey];

      // 5-1. 防壁プリセット (裏向き, enteredFieldBeforeGame = true)
      if (player.life.length === 0) {
        const winner = getOpponentPlayerKey(playerKey, state);
        return {
          type: "TERMINAL",
          winner,
          loser: playerKey,
          reason: `プリセット防壁配置中に ${player.name} のライフが枯渇しました`,
        };
      }
      const bulwarkCard = player.life.shift();
      player.field.push({
        unitId: `bw-${playerKey}-preset`,
        kind: "防壁",
        componentId: "character.bulwark",
        state: "charge",
        face: "down",
        cards: [bulwarkCard],
        labels: ["防御"],
        enteredFieldBeforeGame: true,
        enteredFieldTurn: 0,
        enteredTurn: 0,
      });

      // 5-2. 兵士プリセット (RulePackage の eligibleAsPresetSoldier 属性を持つ Component に適合するか検証)
      let soldierPlaced = false;
      let discardIndex = 0;
      while (!soldierPlaced) {
        if (player.life.length === 0) {
          // 公式ルール上の敗北（技術的エラーではない）
          const winner = getOpponentPlayerKey(playerKey, state);
          return {
            type: "TERMINAL",
            winner,
            loser: playerKey,
            reason: `プリセット兵士配置中に ${player.name} のライフが枯渇しました`,
          };
        }

        const candidateCard = player.life.shift();
        const matchedComp = findMatchingPresetSoldierComponent(candidateCard, rulePackage.components);

        if (matchedComp) {
          const kind = matchedComp.display?.kind || matchedComp.name || "兵士";
          const labels = matchedComp.properties?.labels || matchedComp.display?.labels || ["攻撃", "防御"];

          player.field.push({
            unitId: presetSoldierUnitId(playerKey),
            kind,
            componentId: matchedComp.id,
            state: "charge",
            face: frame.setup.preset?.soldierFace ?? "up",
            cards: [candidateCard],
            labels: [...labels],
            enteredFieldBeforeGame: true,
            enteredFieldTurn: 0,
            enteredTurn: 0,
          });
          soldierPlaced = true;
        } else {
          // 不適格カードは墓地へ送り再試行 (決定論的 ID 生成)
          player.grave.push({
            unitId: `unit-preset-discard-${playerKey}-${discardIndex}`,
            id: candidateCard.id,
            suit: candidateCard.suit,
            rank: candidateCard.rank,
            value: candidateCard.value,
            kind: "墓地カード",
            cards: [candidateCard],
            labels: [],
          });
          player.graveTopCardId = candidateCard.id;
          discardIndex++;
        }
      }
    }

    // 6. 先攻決定 (3.9.2 共通プロシージャ)
    const determination = executeFirstPlayerDetermination(p1, p2);
    if (isFirstPlayerDeterminationExhausted(determination)) {
      return {
        type: "RULE_UNSPECIFIED",
        reasonCode: determination.reasonCode,
        reason: determination.reason,
        exhaustedPlayers: determination.exhaustedPlayers,
      };
    }

    // 7. ゲーム開始 (3.9.3 共通プロシージャ)
    // 先攻から順に表にするものがあるフレームでは、始める前で止め、続きは GameSession が進める。先攻のライフが足りないときは、ここで止まる
    const opens = hasOpening(frame.setup) && state.players[determination.firstPlayer].life.length > 0;
    if (opens) prepareOpening(state, determination.firstPlayer, frame.setup);
    const gameStart = opens ? undefined : applyGameStart(state, determination.firstPlayer);
    if (gameStart && isGameStartDrawLifeExhausted(gameStart)) {
      return {
        type: "RULE_UNSPECIFIED",
        reasonCode: gameStart.reasonCode,
        reason: gameStart.reason,
        exhaustedPlayers: gameStart.exhaustedPlayers,
        affectedPlayer: gameStart.affectedPlayer,
      };
    }

    // 8. カード保存則検証
    verifyCardConservation("p1", p1, expectedDeck);
    verifyCardConservation("p2", p2, expectedDeck);

    return {
      type: "READY",
      state,
      firstPlayer: determination.firstPlayer,
    };
  }
}
