import type { LoggedTargetUnit } from "../../domain/log/CanonicalMatchLog";
import type { ComponentDefinition } from "../../domain/rules/RulePackage";
import { getCharacterType, getUnitDisplayName } from "../rules/characterUtils";
import { resolveTrumpComponent } from "../rules/trumpUtils";
import { findPlacedUnit } from "../rules/unitLookup";

/** リクエストの対象のユニットの、今の名前。対戦の記録に残す。対象がユニットでないときと、もう場にも切札の置き場にもないときは undefined */
export function describeTargetForLog(targets: readonly any[] | undefined, state: any, components: readonly ComponentDefinition[] = []): LoggedTargetUnit | undefined {
  const placed = findPlacedUnit(state, targets?.[0]?.unitId);
  if (!placed) return undefined;
  const { unit, ownerKey, zone } = placed;
  const name = zone === "trump" ? (resolveTrumpComponent(unit, components)?.name ?? "切札") : getUnitDisplayName(unit, state.players[ownerKey].field);
  const isPublic = unit.face !== "down" && (zone === "trump" || getCharacterType(unit) === "soldier");
  return { playerId: ownerKey, name, ...(isPublic && { cardCode: unit.cards.map((c: any) => `${c.suit}${c.rank}`).join("+") }) };
}
