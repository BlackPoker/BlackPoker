import { CommandContext } from "./CommandRegistry";
import { getOpponentPlayerKey } from "./playerUtils";
import type { GrantLabelAbility } from "../../domain/rules/RulePackage";
import { matchesSuit } from "./cardUtils";
import { getCharacterType, isSoldierType } from "./characterUtils";
import { resolveTrumpComponent } from "./trumpUtils";

export interface PreventDamageAbility {
  target?: string;
  source?: {
    requestController?: string;
    keyCardsIncludeSuit?: string;
  };
  condition?: {
    exists?: {
      zone?: string;
      controller?: string;
      componentType?: string;
    };
  };
}

/**
 * ゲーム状態における能力効果（フォグの sizeModifier 等）の集計・計算を行います。
 */
export class AbilityEvaluator {
  /**
   * ユニットに適用されているすべてのフォグ（全プレイヤーの fog 領域）の amount 累積値を反映したサイズ計算を行います。
   * Fog の所有者が誰であるかに関わらず、bindings.target === unit.unitId の Fog を合算します。
   * もとのサイズは、部品の定義に数（properties.size。リアニメーターの 11 など）があればそれ、なければカードの数字の合計です。
   */
  calculateUnitSize(unit: any, stateOrPlayer?: any, components?: readonly any[]): number {
    if (!unit) return 0;
    const fixedSize = components?.find((c: any) => c.id === unit.componentId)?.properties?.size;
    const cardsSum = unit.cards ? unit.cards.reduce((sum: number, c: any) => sum + (c.value || 0), 0) : 0;
    let size = typeof fixedSize === "number" ? fixedSize : cardsSum;

    if (stateOrPlayer) {
      if (stateOrPlayer.players && typeof stateOrPlayer.players === "object") {
        // state 全体の全プレイヤーの fog を走査
        for (const p of Object.values<any>(stateOrPlayer.players)) {
          if (p && Array.isArray(p.fog)) {
            for (const fog of p.fog) {
              if (!fog.bindings) continue;
              // 1. 単一ユニットターゲット
              if (fog.bindings.target === unit.unitId) {
                size += fog.bindings.amount || 0;
              }
              // 2. 自軍全兵士ターゲット (フォース等)
              else if (fog.bindings.target === "self.soldiers" || fog.bindings.allSoldiers === true) {
                const isOwner = p.field?.some((u: any) => u.unitId === unit.unitId);
                if (isOwner && isSoldierType(unit, components as any)) {
                  size += fog.bindings.amount || 0;
                }
              }
            }
          }
        }
      } else if (Array.isArray(stateOrPlayer.fog)) {
        // 単一 player オブジェクトの場合のフォールバック
        for (const fog of stateOrPlayer.fog) {
          if (!fog.bindings) continue;
          if (fog.bindings.target === unit.unitId) {
            size += fog.bindings.amount || 0;
          } else if (fog.bindings.target === "self.soldiers" || fog.bindings.allSoldiers === true) {
            const isOwner = stateOrPlayer.field?.some((u: any) => u.unitId === unit.unitId);
            if (isOwner && isSoldierType(unit, components as any)) {
              size += fog.bindings.amount || 0;
            }
          }
        }
      }
    }

    return size;
  }

  /**
   * 効果のダメージを受けないプレイヤーを返す。効果を発揮する直前に1回だけ呼ぶ（要塞）。
   * 効果の途中で場や切札が変わっても、この結果は変わらない。
   */
  findDamagePreventedPlayers(context: CommandContext): string[] {
    return Object.keys(context.state?.players ?? {}).filter((key) => this.shouldPreventDamage({ ...context, targetPlayerKey: key }));
  }

  /**
   * ダメージを受ける側がダメージを無効化できるかを、今の盤面で判定します。
   */
  shouldPreventDamage(context: CommandContext): boolean {
    const action = context.currentAction;
    if (!action) return false;

    // ダメージ対象プレイヤーの解決 (targetPlayerKey があればそれ、無ければ playerKey の対戦相手)
    const targetPlayerKey = context.targetPlayerKey || getOpponentPlayerKey(context.playerKey, context.state);
    const targetPlayer = context.state.players?.[targetPlayerKey];
    if (!targetPlayer) return false;

    const componentsList = context.components || [];

    // findActiveAbilities を利用して対象プレイヤーの有効な preventDamage 能力一覧を取得
    const activeAbilities = this.findActiveAbilities<PreventDamageAbility>(
      "preventDamage",
      context.state,
      componentsList,
      targetPlayerKey
    );

    for (const entry of activeAbilities) {
      const pd = entry.ability;
      if (!pd) continue;

      // target の評価
      if (pd.target !== "self") continue;

      // source の評価
      if (pd.source) {
        const { requestController, keyCardsIncludeSuit } = pd.source;

        // requestController: opponent
        if (requestController === "opponent") {
          const opponentPlayerKey = getOpponentPlayerKey(targetPlayerKey, context.state);
          if (context.playerKey !== opponentPlayerKey) continue;
        }

        // keyCardsIncludeSuit: spade
        if (keyCardsIncludeSuit === "spade") {
          const actualCards = context.keyCards && context.keyCards.length > 0
            ? context.keyCards
            : context.keyCard ? [context.keyCard] : [];
          const hasSpade = actualCards.some(
            (c: any) => c.suit === "S" || c.suit?.toLowerCase() === "spade"
          );
          if (!hasSpade) continue;
        }
      }

      // condition.exists の評価
      if (pd.condition && pd.condition.exists) {
        const { zone, controller, componentType } = pd.condition.exists;

        if (zone === "field" && controller === "self") {
          const existsMatch = targetPlayer.field?.some((u: any) => {
            if (!u.componentId) return false;
            if (componentType === "character") {
              if (u.componentId.startsWith("character.")) return true;
              const uDef = componentsList.find((c: any) => c.id === u.componentId);
              return uDef && uDef.type === "character";
            }
            return u.componentId === componentType;
          });

          if (!existsMatch) continue;
        }
      }

      // すべての条件を満たした場合、ダメージを無効化
      return true;
    }

    return false;
  }

  /**
   * 今のアクションの効果で、キャラクターをこの向きにできないか（喪失）。どちらのプレイヤーの能力でも、全てのプレイヤーに効く。
   * どのアクションの、どの向きを止めるかは、能力 preventStateChange に書いてある。
   */
  isStateChangePrevented(targetState: string, { state, components, currentAction }: CommandContext): boolean {
    return this.findActiveAbilities("preventStateChange", state, components).some(
      ({ ability }) => ability.actionId === currentAction?.id && ability.state === targetState
    );
  }

  /** ユニットを表向きにできないか（クローズのフォグなど）。付いているフォグが、能力 preventFaceUp を持っているかで決まる */
  isFaceUpPrevented(unit: any, state: any, components: readonly any[] = []): boolean {
    const fogs = Object.values<any>(state?.players ?? {}).flatMap((player) => player?.fog ?? []);
    return fogs.some(
      (fog) =>
        fog.bindings?.target === unit.unitId &&
        components.find((c) => c.id === fog.componentId)?.abilities?.some((a: any) => a.preventFaceUp?.target === "binding.target")
    );
  }

  /**
   * ユニットが、今、自分の表切札などから与えられているラベル（スラッシュなど）。
   * ユニットには書き足さず、見るたびに求める。切札が裏になる・墓地へ移ると、その瞬間になくなる。
   */
  findGrantedLabels(unit: any, state: any, components: readonly any[] = []): string[] {
    const owner = Object.keys(state?.players ?? {}).find((key) => state.players[key]?.field?.some((u: any) => u.unitId === unit?.unitId));
    if (!owner) return [];
    const labels = this.findActiveAbilities<GrantLabelAbility>("grantLabel", state, components, owner)
      .filter(({ ability: { target } }) =>
        getCharacterType(unit, components) === target.characterType && unit.cards?.some((card: any) => matchesSuit(card.suit, target.suit)))
      .map(({ ability }) => ability.label);
    return [...new Set(labels)];
  }

  /**
   * 盤面上の全プレイヤーまたは特定プレイヤーの有効な表向きコンポーネントから、
   * 指定した能力キー（例: "damageJudgeModifier" や "grantAbility"）を持つ能力定義リストを取得します。
   */
  findActiveAbilities<T = any>(
    abilityKey: string,
    state: any,
    components: readonly any[] = [],
    playerKey?: string,
    options?: { zones?: readonly ("field" | "trumps")[] }
  ): { playerKey: string; instance: any; ability: T }[] {
    const results: { playerKey: string; instance: any; ability: T }[] = [];
    if (!state?.players) return results;

    const targetPlayers = playerKey
      ? [playerKey]
      : Object.keys(state.players);

    const checkTrump = !options?.zones || options.zones.includes("trumps");
    const checkField = !options?.zones || options.zones.includes("field");

    for (const pKey of targetPlayers) {
      const player = state.players[pKey];
      if (!player) continue;

      const active: { inst: any; compDef: any }[] = [];
      if (checkTrump) {
        for (const inst of player.trumps ?? []) {
          if (inst.face === "up") active.push({ inst, compDef: resolveTrumpComponent(inst, components) });
        }
      }
      if (checkField) {
        for (const inst of player.field ?? []) {
          if (inst.face !== undefined && inst.face !== "up") continue;
          const compId = inst.componentId || inst.id;
          if (compId) active.push({ inst, compDef: components.find((c: any) => c.id === compId) });
        }
      }

      for (const { inst, compDef } of active) {
        for (const abilityDef of compDef?.abilities ?? []) {
          if (abilityDef[abilityKey]) {
            results.push({
              playerKey: pKey,
              instance: inst,
              ability: abilityDef[abilityKey],
            });
          }
        }
      }
    }

    return results;
  }

  /**
   * 特定の matchup（例: "soldierVsSoldiers"）に対する damageJudgeModifier ルール（例: "revolution"）が有効かを判定
   */
  hasDamageJudgeModifier(
    matchup: string,
    rule: string,
    state: any,
    components: readonly any[] = []
  ): boolean {
    const modifiers = this.findActiveAbilities("damageJudgeModifier", state, components);
    return modifiers.some(
      (m) => m.ability.matchup === matchup && m.ability.rule === rule
    );
  }

  /**
   * 特定のユニット/コンポーネント instance 自身の ComponentDefinition から、
   * 指定した能力キー（例: "damageJudgeModifier"）を持つ能力定義リストを取得します。
   */
  findComponentAbilities<T = any>(
    instance: any,
    abilityKey: string,
    components: readonly any[] = []
  ): T[] {
    if (!instance) return [];
    const compId = instance.componentId || instance.id;
    if (!compId) return [];

    const compDef = components.find((c: any) => c.id === compId);
    if (!compDef || !compDef.abilities) return [];

    const results: T[] = [];
    for (const abilityDef of compDef.abilities) {
      if (abilityDef[abilityKey]) {
        results.push(abilityDef[abilityKey]);
      }
    }
    return results;
  }

  /**
   * 特定のユニット自身が、指定した matchup（例: "soldierVsBulwark"）に対する
   * damageJudgeModifier ルール（例: "preserveAttackerOnMatchedBulwark"）を持っているかを判定します。
   */
  hasUnitDamageJudgeModifier(
    unit: any,
    matchup: string,
    rule: string,
    components: readonly any[] = []
  ): boolean {
    const modifiers = this.findComponentAbilities<any>(unit, "damageJudgeModifier", components);
    return modifiers.some(
      (m) => m.matchup === matchup && m.rule === rule
    );
  }
}
