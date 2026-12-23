import { describe, it, expect } from "vitest";
import { SemanticFingerprintCalculator } from "../../engine/ai/SemanticFingerprintCalculator";

/**
 * 旧版の指紋（pof1、drsf1）は、フォグの2枚目を観測に入れる前（c32bd508f）と同じ値のまま（#718）。
 * 下の値は、同じ観測と依頼を、c32bd508f の SemanticFingerprintCalculator に渡して計算したもの。
 * 2枚目に番号を付けると、その後に出てくる札の番号がずれて、値が変わる。
 */
const card = (cardInstanceId: string, suit: string, rank: string, value: number) => ({ visibility: "KNOWN", cardInstanceId, suit, rank, value, faceUp: true });
const [H3, H7] = [card("p1-c-H3", "H", "3", 3), card("p1-c-H7", "H", "7", 7)];
const soldier = (unitId: string, c: any) => ({ unitId, kind: "一般兵", componentId: "character.soldier", state: "charge", face: "up", cards: [c], labels: ["攻撃", "防御"] });
const player = (playerId: string, rest: object) => ({
  playerId, name: playerId, isViewer: playerId === "p1", lifeCount: 5, lifeDisplay: "5", handCount: 0, handCards: [], field: [], fog: [], trumps: [],
  graveCount: 0, grave: [], canViewFullGrave: playerId === "p1", ...rest,
});

/** p1 のフォース（♡3・♡7）の後に、番号の付く札が続く観測 */
const observation = (secondCard: boolean): any => ({
  viewerPlayerId: "p1", turnPlayerId: "p1", chancePlayerId: "p1", focusPlayerId: "p1", turnCount: 3,
  players: [
    player("p1", {
      handCount: 1, handCards: [card("p1-c-D5", "D", "5", 5)], field: [soldier("unit-p1-1", card("p1-c-S6", "S", "6", 6))],
      fog: [{ fogId: "fog-p1-5", componentId: "fog.force", card: H3, cards: secondCard ? [H3, H7] : [H3], bindings: { target: "self.soldiers", amount: 10 }, ownerPlayerId: "p1" }],
    }),
    player("p2", { field: [soldier("unit-p2-2", card("p2-c-C8", "C", "8", 8))], graveCount: 1, graveTopCard: card("p2-c-D2", "D", "2", 2), grave: [card("p2-c-D2", "D", "2", 2)] }),
  ],
  stageRequestRefs: [], stageRequests: [], recentEvents: [],
});

const request = (secondCard: boolean): any => ({
  decisionId: "d-1", matchId: "m-1", stateVersion: 9, playerId: "p1", source: { type: "ACTION_REQUEST" }, observation: observation(secondCard),
  catalog: {
    actions: [{ actionId: "action.twist", name: "ツイスト", speed: "normal", timing: "quick" }], cardSelections: [{ cardIds: ["p1-c-D5"], displayCodes: ["♢5"] }], unitSelections: [],
    costPayments: [], targetSelections: [{ targetDefinitionId: "target", targetType: "unit", targetUnitId: "unit-p2-2", displayName: "一般兵" }], effectSelections: [], orderSelections: [],
  },
  patterns: [{ patternId: "a", kind: "ACTION", actionSelectionRef: 0, keyCardSelectionRef: 0, targetSelectionRef: 0 }, { patternId: "PASS", kind: "PASS" }],
});

const POF1 = "pof1-d26bb1fb07bb4ccf56d2aa769e146525c2086e3331bdd76c6e57f2f22e18b939";
const DRSF1 = "drsf1-1e9c945ee429666ceed77f53d8adcda6ee0492d151f0f4d2e53a1b785eb09f78";

describe("フォグに2枚の札があっても、旧版の指紋は変わらない (#718)", () => {
  it.each([[true, "2枚"], [false, "1枚"]])("c32bd508f で計算した値と同じ（cards が %s: %s）", (secondCard) => {
    expect([SemanticFingerprintCalculator.computePof1(observation(secondCard)), SemanticFingerprintCalculator.computeDrsf1(request(secondCard))]).toEqual([POF1, DRSF1]);
  });

  it("今の版の指紋は、2枚目を見分ける", () => {
    expect(SemanticFingerprintCalculator.computePof3(observation(true))).not.toBe(SemanticFingerprintCalculator.computePof3(observation(false)));
    expect(SemanticFingerprintCalculator.computeDrsf3(request(true))).not.toBe(SemanticFingerprintCalculator.computeDrsf3(request(false)));
  });
});
