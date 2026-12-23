import { RegulationCatalog } from "../../../domain/regulation/RegulationDefinition";
import { ComponentDefinition, RulePackage } from "../../../domain/rules/RulePackage";

const MORE: readonly [code: string, suit: string, rank: string, name: string][] = [
  ["H2", "heart", "2", "こだま"], ["D2", "diamond", "2", "いなずま"], ["C3", "club", "3", "かげろう"], ["S6", "spade", "6", "はやて"],
];

/** エクストラのフレームに、能力のない表切札を4枚足す。足すのは定義だけで、コードは直さない */
export function addTrumps(catalog: RegulationCatalog, fullRulePackage: RulePackage) {
  const added = MORE.map(([code, suit, rank, name]) => ({
    id: `trump.test${code}`, name, type: "trump", zone: "trump",
    unitCondition: { cards: { count: 1, suit, rank }, face: "up" },
    actions: [], abilities: [],
  })) as unknown as ComponentDefinition[];
  const extra = catalog.frames.get("extra")!;
  const frame = { ...extra, components: [...extra.components!, ...added.map((c) => c.id)] };
  return {
    frame,
    catalog: { ...catalog, frames: new Map([...catalog.frames, ["extra", frame]]) } as RegulationCatalog,
    fullRulePackage: { ...fullRulePackage, components: [...fullRulePackage.components, ...added] } as RulePackage,
  };
}
