import React from "react";
import { SelectionsBySeat } from "../../engine/regulation/PreGameCardKinds";
import { PreGameCardSetupPanel, PreGameCardSetupPanelProps } from "./PreGameCardSetupPanel";

export interface RareCardSetupPanelProps
  extends Omit<PreGameCardSetupPanelProps, "field" | "count" | "excluded" | "isSelectable"> {
  /** 必要レアカード枚数 */
  readonly rareCardCount: number;
  /** 排他除外カード（シナリオ手札で使用済みのカード） */
  readonly excludedSelections?: SelectionsBySeat;
}

/** レアカードを選ぶ欄（共通の欄を、レアカードで使う） */
export const RareCardSetupPanel: React.FC<RareCardSetupPanelProps> = ({
  rareCardCount,
  excludedSelections,
  ...props
}) => (
  <PreGameCardSetupPanel
    {...props}
    field="rareCardSelections"
    count={rareCardCount}
    excluded={excludedSelections && [{ label: "シナリオ手札", selections: excludedSelections }]}
  />
);
