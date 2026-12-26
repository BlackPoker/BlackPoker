import type { FogView, UnitView } from "../../domain/decision/PlayerObservation";
import type { UnitBattleDisplayInfo } from "../game/BattleRelationPresenter";

export type SelectionMarkers = ReadonlyMap<string, { readonly badge: string; readonly isSelected: boolean }>;
export type BattleRelationMap = ReadonlyMap<string, UnitBattleDisplayInfo>;

/** 卓の札を押したときに開く窓 */
export type OpenedDetail =
  | { readonly kind: "unit" | "trump"; readonly playerKey: string; readonly unitId: string }
  | { readonly kind: "grave" | "pack" | "fog"; readonly playerKey: string };

export type OpenDetail = (detail: OpenedDetail) => void;

export const fogsOn = (fogs: readonly FogView[], unit: Pick<UnitView, "unitId">): FogView[] => fogs.filter((f) => f.bindings?.target === unit.unitId);
