import type { RulePackage } from "../../../domain/rules/RulePackage";
import { loadRulePackageForBrowser } from "../../rules/BrowserRuleLoader";

let loaded: RulePackage | undefined;

/**
 * 画面と記録が、名前や効果の文を引くためのルールの定義。初めて要るときに1回だけ読む。
 * 切札やフォグの名前を画面に書くと、カードが増えるたびに画面を直すことになるので、必ずここから引く。
 */
export function getPresentationRules(): RulePackage {
  return (loaded ??= loadRulePackageForBrowser());
}
