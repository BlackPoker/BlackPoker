import React from "react";
import { PreGameCardSetupPanel, PreGameCardSetupPanelProps } from "./PreGameCardSetupPanel";

export interface ScenarioHandSetupPanelProps
  extends Omit<PreGameCardSetupPanelProps, "field" | "count" | "excluded" | "isSelectable"> {
  /** 必要シナリオ手札枚数 */
  readonly scenarioHandCount: number;
}

/** シナリオ手札を選ぶ欄（共通の欄を、シナリオ手札で使う） */
export const ScenarioHandSetupPanel: React.FC<ScenarioHandSetupPanelProps> = ({ scenarioHandCount, ...props }) => (
  <PreGameCardSetupPanel {...props} field="scenarioHandSelections" count={scenarioHandCount} />
);
