import type { FogView, UnitView } from "../../domain/decision/PlayerObservation";
import type { UnitBattleDisplayInfo } from "../game/BattleRelationPresenter";

/** press は、「カードを押して遊ぶ」の印のとき。isQuiet なら、押せるが、光らせない */
export type SelectionMarker = { readonly badge: string; readonly isSelected: boolean; readonly press?: { readonly isQuiet?: boolean } };
export type SelectionMarkers = ReadonlyMap<string, SelectionMarker>;
export type BattleRelationMap = ReadonlyMap<string, UnitBattleDisplayInfo>;

/** 卓の札を押したときに開く窓 */
export type OpenedDetail =
  | { readonly kind: "unit" | "trump"; readonly playerKey: string; readonly unitId: string }
  | { readonly kind: "grave" | "pack" | "fog"; readonly playerKey: string };

export type OpenDetail = (detail: OpenedDetail) => void;

export const fogsOn = (fogs: readonly FogView[], unit: Pick<UnitView, "unitId">): FogView[] => fogs.filter((f) => f.bindings?.target === unit.unitId);
