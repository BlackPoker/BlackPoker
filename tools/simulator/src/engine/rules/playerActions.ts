import { ActionDefinition } from "../../domain/rules/RulePackage";

/**
 * プレイヤーのアクションの一覧を返す、ただ1つの入口（#722）。
 *
 * 公式ルールでは、アクションの定義はプレイヤーごとに持つ（source/core/core.rst「オーナー」）。
 * 誘発の判定と、自分から起こすアクションの候補は、必ずここから一覧を取る。
 *
 * 今は、2人で共通の一覧を返す。プレイヤーごとに分けるときは、この関数の中だけを直す。
 */
export function getPlayerActions(
  playerKey: string,
  source: { readonly state: any; readonly actions?: readonly ActionDefinition[] }
): readonly ActionDefinition[] {
  return source.actions ?? [];
}
