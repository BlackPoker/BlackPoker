import type { ActionDefinition, RulePackage } from "../../../domain/rules/RulePackage";
import { loadRulePackageForBrowser } from "../../rules/BrowserRuleLoader";

let loaded: RulePackage | undefined;

/**
 * 画面と記録が、名前や効果の文を引くためのルールの定義。初めて要るときに1回だけ読む。
 * 切札やフォグの名前を画面に書くと、カードが増えるたびに画面を直すことになるので、必ずここから引く。
 */
export function getPresentationRules(): RulePackage {
  return (loaded ??= loadRulePackageForBrowser());
}

/** そのアクションだけを出す画面の、公式の効果の文。「効果の内容は「○○」を参照。」とだけ書いてあれば、参照先の名前と文を続ける（参照先も並ぶ切札の詳細では、使わない） */
export function effectTextOf({ text }: ActionDefinition): string | undefined {
  const referredName = text?.effect?.match(/^効果の内容は「(.+)」を参照。$/)?.[1];
  const referred = referredName && getPresentationRules().actions.find((a) => a.name === referredName)?.text?.effect;
  return referred ? `${text!.effect}\n${referredName}：${referred}` : text?.effect;
}

/** アクションの効果の命令を、[名前, 引数] で順に並べる。if などの枝の中も入れる */
export function effectStepsOf(actionId: string): readonly [string, any][] {
  const walk = (steps: any[] = []): [string, any][] =>
    steps.flatMap((step) => Object.entries<any>(step).flatMap(([name, args]) => [[name, args] as [string, any], ...walk(args?.then), ...walk(args?.else)]));
  return walk(getPresentationRules().actions.find((a) => a.id === actionId)?.effect);
}
