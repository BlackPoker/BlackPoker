import { ComponentDefinition } from "../../domain/rules/RulePackage";
import { isJokerCard, matchesRank, matchesSuit, rankToValue } from "./cardUtils";

/**
 * ユニットが「キャラクター (character)」コンポーネントであるかを判定します。
 * ComponentDefinition が存在する場合はその type === "character" を正とします。
 */
export function isCharacterComponent(unit: any, components: readonly ComponentDefinition[] = []): boolean {
  if (!unit) return false;

  const compDef = components.find((c) => c.id === unit.componentId);
  if (compDef) {
    return compDef.type === "character";
  }

  // --- Legacy compatibility fallback ---
  // ComponentDefinition が取得できない旧テスト/モック環境用のフォールバック
  const compId = unit.componentId || "";
  return compId.startsWith("character.") || compId.startsWith("char.") || unit.kind !== undefined;
}

/**
 * ユニットが指定されたラベル（例: "攻撃", "防御"）を持っているかを判定します。
 * 日英表記の揺れ（"攻撃"/"attack", "防御"/"defense"）を統一的に解決します。
 */
export function hasUnitLabel(
  unit: any,
  targetLabel: string,
  components: readonly ComponentDefinition[] = []
): boolean {
  if (!unit) return false;

  const compDef = components.find((c) => c.id === unit.componentId);

  const rawLabels: string[] = [
    ...(compDef?.properties?.labels || []),
    ...(compDef?.display?.labels || []),
    ...((compDef as any)?.labels || []),
    ...(unit.labels || []),
  ];


  const normalizedTarget = targetLabel.toLowerCase();
  const isAttackTarget = normalizedTarget === "攻撃" || normalizedTarget === "attack";
  const isDefenseTarget = normalizedTarget === "防御" || normalizedTarget === "defense";

  for (const label of rawLabels) {
    const l = label.toLowerCase();
    if (l === normalizedTarget) return true;
    if (isAttackTarget && (l === "攻撃" || l === "attack")) return true;
    if (isDefenseTarget && (l === "防御" || l === "defense")) return true;
  }

  return false;
}

/**
 * ユニットの意味的な characterType（"soldier", "bulwark" 等）を取得します。
 * ComponentDefinition が存在する場合は、その properties.characterType を正とします。
 */
export function getCharacterType(unit: any, components: readonly ComponentDefinition[] = []): string {
  if (!unit) return "";

  const compDef = components.find((c) => c.id === unit.componentId);

  // 1. ComponentDefinition の properties.characterType を最優先
  if (compDef) {
    if (compDef.properties?.characterType) {
      return compDef.properties.characterType;
    }
    // ComponentDefinition が存在するが characterType が未定義の場合は空文字
    // （定義があるにもかかわらず ID 文字列等から勝手に推測補完しない）
    return "";
  }

  // 2. ユニットの直接プロパティ
  if (unit.properties?.characterType) {
    return unit.properties.characterType;
  }

  // --- Legacy compatibility fallback ---
  // ComponentDefinition が存在しない旧環境用のフォールバック
  const kind = unit.kind || "";
  if (
    kind === "一般兵" ||
    kind === "兵士" ||
    kind === "soldier" ||
    kind === "英雄" ||
    kind === "hero" ||
    kind === "エース" ||
    kind === "ace" ||
    kind === "魔術士" ||
    kind === "magician" ||
    kind === "装備兵" ||
    kind === "armedSoldier"
  ) {
    return "soldier";
  }
  if (kind === "防壁" || kind === "bulwark") {
    return "bulwark";
  }

  const compId = unit.componentId || "";
  if (
    compId === "character.soldier" ||
    compId === "character.hero" ||
    compId === "character.ace" ||
    compId === "character.magician" ||
    compId === "character.armedSoldier" ||
    compId.includes("soldier") ||
    compId.endsWith(".soldier")
  ) {
    return "soldier";
  }
  if (compId.includes("bulwark") || compId.endsWith(".bulwark")) {
    return "bulwark";
  }

  return kind || compId;
}

const CIRCLE_NUMBERS = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩"];

/**
 * 盤面（field）内における防壁の識別番号（①, ②, ③...）のインデックスを取得します。
 * ライフ側（field 配列のインデックス順）に 0, 1, 2... と番号付けされます。
 */
export function getBulwarkIndexInField(unit: any, field: readonly any[] = []): number {
  if (!unit || !Array.isArray(field)) return -1;
  let count = 0;
  for (const u of field) {
    const isBw = u.componentId === "character.bulwark" || u.kind === "防壁" || getCharacterType(u) === "bulwark";
    if (isBw) {
      if (u.unitId === unit.unitId) {
        return count;
      }
      count++;
    }
  }
  return -1;
}

/**
 * 防壁の表示名（例: "防壁①", "防壁②"）を取得します。
 */
export function getBulwarkDisplayName(unit: any, field: readonly any[] = []): string {
  const idx = getBulwarkIndexInField(unit, field);
  if (idx >= 0 && idx < CIRCLE_NUMBERS.length) {
    return `防壁${CIRCLE_NUMBERS[idx]}`;
  }
  return "防壁";
}

/**
 * ユニットの統一表示名を取得します。
 * 防壁の場合は盤面配置順に応じた防壁番号（防壁①、防壁②等）、兵士の場合は種類名を返します。
 */
export function getUnitDisplayName(
  unit: any,
  field: readonly any[] = [],
  options?: { includeSize?: boolean }
): string {
  if (!unit) return "不明なユニット";
  const charType = getCharacterType(unit);
  if (charType === "bulwark" || unit.kind === "防壁" || unit.componentId === "character.bulwark") {
    return getBulwarkDisplayName(unit, field);
  }
  const kindName = unit.kind || "兵士";
  if (options?.includeSize && unit.currentSize !== undefined) {
    return `${kindName}(サイズ:${unit.currentSize})`;
  }
  return kindName;
}


/**
 * ユニットが「兵士タイプ」であるかを判定します。
 */
export function isSoldierType(unit: any, components: readonly ComponentDefinition[] = []): boolean {
  return getCharacterType(unit, components) === "soldier";
}

/**
 * ユニットが「防壁タイプ」であるかを判定します。
 */
export function isBulwarkType(unit: any, components: readonly ComponentDefinition[] = []): boolean {
  return getCharacterType(unit, components) === "bulwark";
}

/**
 * ユニットがアタッカー候補としての資格（charge状態、character、<攻撃>ラベル、召喚ターン制限）を満たすか判定します。
 */
export function isLegalAttackerCandidate(
  unit: any,
  components: readonly ComponentDefinition[] = [],
  currentTurn?: number
): boolean {
  if (!unit || unit.state !== "charge") return false;
  if (!isCharacterComponent(unit, components)) return false;
  if (!hasUnitLabel(unit, "攻撃", components)) return false;

  if (currentTurn !== undefined) {
    const isPreset = unit.enteredFieldBeforeGame === true || unit.enteredFieldTurn === 0 || unit.enteredTurn === 0;
    if (!isPreset) {
      const enteredThisTurn =
        unit.enteredFieldTurn === currentTurn ||
        (unit.enteredFieldTurn === undefined && unit.enteredTurn === currentTurn);
      if (enteredThisTurn && !hasHaste(unit, components)) {
        return false;
      }
    }
  }

  return true;
}

/**
 * ユニットがブロッカー候補としての資格（charge状態、character、<防御>ラベル）を満たすか判定します。
 */
export function isLegalBlockerCandidate(unit: any, components: readonly ComponentDefinition[] = []): boolean {
  if (!unit || unit.state !== "charge") return false;
  if (!isCharacterComponent(unit, components)) return false;
  return hasUnitLabel(unit, "防御", components);
}

/**
 * ユニットが「速攻 (haste)」能力を持っているかを判定します。
 */
export function hasHaste(unit: any, components: readonly ComponentDefinition[] = []): boolean {
  if (!unit) return false;
  const compDef = components.find((c) => c.id === unit.componentId);

  const rawAbilities: string[] = [
    ...(compDef?.properties?.labels || []),
    ...(compDef?.properties?.abilities || []),
    ...(compDef?.display?.labels || []),
    ...((compDef as any)?.labels || []),
    ...((compDef as any)?.abilities || []),
    ...(unit.abilities || []),
    ...(unit.labels || []),
  ];

  for (const ab of rawAbilities) {
    const l = String(ab).toLowerCase();
    if (l === "速攻" || l === "haste" || l === "quickattack" || l === "<速攻>") return true;
  }
  return false;
}

/**
 * ユニット情報（カード群、表裏、配置ゾーン、コンポーネント種別）が
 * コンポーネント定義（ComponentDefinition）の zone, type および unitCondition に合致するか判定します。
 *
 * 判定順序:
 * 1. compDef.zone === zone（コンポーネント定義のトップレベル）
 * 2. compDef.type === componentType（コンポーネント定義のトップレベル）
 * 3. compDef.unitCondition の評価:
 *    - face: 'up' | 'down'
 *    - cards.count: exact カード枚数
 *    - cards.minCount: 最小カード枚数 (例: 装備兵)
 *    - cards.maxCount: 最大カード枚数 (将来拡張用)
 *    - cards.rank: ランク条件 (構成カード全枚数が合致することを要求)
 *      - expectedRank === "Joker": isJokerCard(card)
 *      - その他: matchesRank(card.rank, card.value, expectedRank)
 *    - cards.suit: スート条件 (構成カード全枚数が合致することを要求)
 *    - cards.each: カード1枚ごとに違う条件 (例: リアニメーターの「♠J と ♡2〜10」)。枚数も同じで、1枚ずつ別の条件に当てはまること。並びは問わない
 *    - cards.sameSuit: 全部同じスート (例: 装備兵の「同じスートを2枚以上」)
 */
export function matchesUnitCondition(
  component: ComponentDefinition,
  params: {
    readonly cards: readonly any[];
    readonly face?: "up" | "down" | string;
    readonly zone?: string;
    readonly componentType?: string;
  }
): boolean {
  const { cards, face = "up", zone = "field", componentType = "character" } = params;

  // 1. トップレベル zone 判定
  if (component.zone && component.zone !== zone) {
    return false;
  }

  // 2. トップレベル type (componentType) 判定
  if (componentType && component.type !== componentType) {
    return false;
  }

  const cond = component.unitCondition;
  if (!cond) {
    return false;
  }

  // 3. face 条件判定
  if (cond.face !== undefined && cond.face !== face) {
    return false;
  }

  // 4. cards 条件判定
  if (cond.cards) {
    const cardCond = cond.cards;
    const cardCount = cards.length;

    // exact 枚数
    if (cardCond.count !== undefined && cardCount !== cardCond.count) {
      return false;
    }

    // 最小枚数
    if (cardCond.minCount !== undefined && cardCount < cardCond.minCount) {
      return false;
    }

    // 最大枚数
    if (cardCond.maxCount !== undefined && cardCount > cardCond.maxCount) {
      return false;
    }

    // rank・suit 条件（全部のカードに同じ条件）
    if (cardCond.rank !== undefined || cardCond.suit !== undefined) {
      if (cardCount === 0 || !cards.every((c) => matchesCardCondition(c, cardCond))) return false;
    }

    if (cardCond.sameSuit && !cards.every((c) => c && matchesSuit(c.suit, cards[0].suit))) return false;
    if (cardCond.each && !matchesEachCondition(cards, cardCond.each)) return false;
  }

  return true;
}

/** カード1枚が、数字（rank）とスート（suit）の条件に当てはまるか */
function matchesCardCondition(card: any, { rank, suit }: { readonly rank?: unknown; readonly suit?: any }): boolean {
  if (!card) return false;
  if (suit !== undefined && !matchesSuit(card.suit, suit)) return false;
  if (rank === undefined) return true;
  const expectedRank = String(rank);
  if (expectedRank.toLowerCase() === "joker") return isJokerCard(card);
  // Joker は 2..10, J..K, A など通常ランクには合致しない
  if (isJokerCard(card)) return false;
  const cRank = card.rank !== undefined ? String(card.rank) : "";
  return matchesRank(cRank, card.value !== undefined ? card.value : rankToValue(cRank), expectedRank);
}

/** カードを1枚ずつ、別々の条件に割り当てられるか */
export function matchesEachCondition(cards: readonly any[], conditions: readonly any[]): boolean {
  if (cards.length !== conditions.length) return false;
  if (cards.length === 0) return true;
  const [first, ...rest] = conditions;
  return cards.some((card, i) => matchesCardCondition(card, first) && matchesEachCondition(cards.filter((_, j) => j !== i), rest));
}

/**
 * 当てはまる定義の全部。`unitCondition.otherwise` のもの（未割当の切札）は、ほかに当てはまるものがないときだけ返す。
 * 1つの定義だけを見る `matchesUnitCondition` では、ほかの定義に当てはまるかが分からない。何のユニットかを決めるときは、こちらを使う。
 */
export function findMatchingComponents(components: readonly ComponentDefinition[], params: Parameters<typeof matchesUnitCondition>[1]): ComponentDefinition[] {
  const matching = components.filter((component) => matchesUnitCondition(component, params));
  const own = matching.filter((component) => !component.unitCondition?.otherwise);
  return own.length > 0 ? own : matching;
}

/**
 * 盤面に配置されるユニット情報から、合致する ComponentDefinition を厳格に解決します。
 * 
 * 制約:
 * - 0件 match: fail-closed 例外をスロー (勝手なフォールバック禁止)
 * - 2件以上 match: 曖昧性エラーとして fail-closed 例外をスロー (先頭採用禁止)
 * - 厳密に 1件 match の場合のみその ComponentDefinition を返却
 */
export function resolveComponentForUnit(params: {
  readonly cards: readonly any[];
  readonly face?: "up" | "down" | string;
  readonly zone?: string;
  readonly components: readonly ComponentDefinition[];
  readonly componentType?: string;
}): ComponentDefinition {
  const { cards, face = "up", zone = "field", components, componentType = "character" } = params;

  if (!Array.isArray(components) || components.length === 0) {
    throw new Error("resolveComponentForUnit: コンポーネント定義一覧が空または無効です (fail-closed)");
  }

  const matching = findMatchingComponents(components, { cards, face, zone, componentType });

  if (matching.length === 0) {
    const cardSummary = cards.map((c) => `${c?.suit || ""}${c?.rank || ""}`).join(", ");
    throw new Error(
      `resolveComponentForUnit: 条件に一致するコンポーネント定義が存在しません (cards: [${cardSummary}] (${cards.length}枚), face: '${face}', zone: '${zone}') (fail-closed)`
    );
  }

  if (matching.length > 1) {
    const matchedIds = matching.map((c) => c.id).join(", ");
    throw new Error(
      `resolveComponentForUnit: 複数のコンポーネント定義が同時に一致しました (曖昧性エラー: [${matchedIds}]) (fail-closed)`
    );
  }

  return matching[0];
}



