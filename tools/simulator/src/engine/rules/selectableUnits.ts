import type { PlayerKey } from "../../domain/decision/DecisionSource";
import type { CommandContext } from "./CommandRegistry";
import { getCharacterType, hasHaste, hasUnitLabel, isCharacterComponent } from "./characterUtils";
import { getOpponentPlayerKey } from "./playerUtils";

/** 盤面から選択可能なユニット群を抽出します。args は `selectUnits` などの命令に書いたもの */
export function findSelectableUnits(args: any, context: Pick<CommandContext, "state" | "playerKey" | "components">, decisionPlayerKey?: PlayerKey): any[] {
  const relation = args.relation || "self";
  const condition = args.condition || {};

  // どちらの場からも選べるとき。自分の場、相手の場の順に並べる
  if (relation === "any") {
    return (["self", "opponent"] as const).flatMap((each) => findSelectableUnits({ ...args, relation: each }, context, decisionPlayerKey));
  }

  let playerKey: PlayerKey = context.playerKey;
  if (relation === "decisionPlayer") {
    playerKey = decisionPlayerKey || context.playerKey;
  } else if (relation === "opponent") {
    playerKey = getOpponentPlayerKey(context.playerKey, context.state);
  } else if (relation === "self") {
    playerKey = context.playerKey;
  }

  const player = context.state.players?.[playerKey];
  if (!player || !player.field) return [];

  return player.field.filter((unit: any) => {
    // 状態チェック (例: charge)
    if (condition.state && unit.state !== condition.state) return false;

    // ラベルチェック (例: 攻撃 / attack, 防御 / defense)
    if (condition.label) {
      const expectedLabels = Array.isArray(condition.label) ? condition.label : [condition.label];
      const hasLabel = expectedLabels.some((l: string) =>
        hasUnitLabel(unit, l, context.components)
      );
      if (!hasLabel) return false;
    }

    if (condition.characterType && getCharacterType(unit, context.components) !== condition.characterType) return false;

    // componentType チェック (例: character)
    if (condition.componentType === "character") {
      if (!isCharacterComponent(unit, context.components)) {
        return false;
      }
    } else if (condition.componentType) {
      const compId = unit.componentId || "";
      const compDef = context.components?.find((c: any) => c.id === compId);
      const matchType = compDef ? compDef.type === condition.componentType : compId.startsWith(`${condition.componentType}.`);
      if (!matchType) return false;
    }

    // 召喚酔いチェック (アタッカー指定時: このターン場に出たキャラクターは <速攻> を持たない限りアタッカー指定不可)
    // ※ プリセット配置 (enteredFieldBeforeGame === true) のユニットはゲーム開始前配置のため Turn 1 からアタック可能
    const isAttackerSelection = args.id === "attackers" || condition.canAttack === true;
    if (isAttackerSelection) {
      const currentTurn = context.state.turnCount ?? 1;
      const isPreset = unit.enteredFieldBeforeGame === true || unit.enteredFieldTurn === 0 || unit.enteredTurn === 0;
      if (!isPreset) {
        const enteredThisTurn = unit.enteredFieldTurn === currentTurn || (unit.enteredFieldTurn === undefined && unit.enteredTurn === currentTurn);
        if (enteredThisTurn && !hasHaste(unit, context.components)) {
          return false;
        }
      }
    }

    return true;
  });
}
