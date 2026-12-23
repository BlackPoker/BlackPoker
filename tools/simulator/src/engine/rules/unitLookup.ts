import { PlayerKey } from "../../domain/decision/DecisionSource";

/** 対象に選べる場所に置いてあるユニット */
export interface PlacedUnit {
  readonly unit: any;
  readonly ownerKey: PlayerKey;
  readonly zone: "field" | "trump";
}

/**
 * 対象に選べる場所（場と、切札の置き場）のユニットを、プレイヤーごとに、並んでいる順で全部返す。
 * 対象を探す所は、必ずここを使う。別々に書くと、置き場を足したときに見落とす。
 */
export function listPlacedUnits(state: any): PlacedUnit[] {
  return Object.entries<any>(state?.players ?? {}).flatMap(([key, player]) => {
    const ownerKey = key as PlayerKey;
    return [
      ...(player?.field ?? []).map((unit: any) => ({ unit, ownerKey, zone: "field" as const })),
      ...(player?.trumps ?? []).map((unit: any) => ({ unit, ownerKey, zone: "trump" as const })),
    ];
  });
}

export function findPlacedUnit(state: any, unitId: string | undefined): PlacedUnit | undefined {
  return unitId ? listPlacedUnits(state).find(({ unit }) => unit?.unitId === unitId) : undefined;
}
