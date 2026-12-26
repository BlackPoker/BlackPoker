import { afterAll, beforeAll } from "vitest";
import { loadRegulationCatalogForBrowser } from "../../../engine/regulation/BrowserRegulationLoader";
import { PRE_GAME_CARD_KINDS, PreGameCardKind } from "../../../engine/regulation/PreGameCardKinds";
import { pickBySeed } from "../../../engine/regulation/PreGameCardSelection";
import { PRE_GAME_CARD_PANELS } from "../../../ui/playtest/preGameCardPanels";

/** 試しに足す種類：Q を2枚、裏向きのユニットの形で、切札の置き場に置く */
const trialKind = {
  field: "trialSelections",
  label: "試しの札",
  englishLabel: "Trial Card",
  countField: "trialCount",
  zone: "trumps",
  toZoneEntry: (card, seat) => ({ unitId: `trial-${seat}-${card.id}`, face: "down", cards: [card] }),
  isSelectable: (card, components) => components.length > 0 && card.rank === "Q",
  pickAutomatically: (args) => pickBySeed({ ...args, label: "試しの札", seedLabel: "trial-auto" }),
  usedInScenario: false,
} as unknown as PreGameCardKind;

/** この試験の間だけ、種類の表と画面の表に1行ずつ足す */
export function useTrialKind() {
  const kinds = PRE_GAME_CARD_KINDS as unknown as PreGameCardKind[];
  const panels = PRE_GAME_CARD_PANELS as Record<string, any>;
  beforeAll(() => {
    kinds.unshift(trialKind);
    panels.trialSelections = { ...PRE_GAME_CARD_PANELS.rareCardSelections, testId: "trial", purpose: "試しの札にするカード" };
  });
  afterAll(() => {
    kinds.shift();
    delete panels.trialSelections;
  });
}

/** ストラテジーのフレームに、試しの札2枚を足したもの */
export function createTrialCatalog() {
  const original = loadRegulationCatalogForBrowser();
  const strategy = original.frames.get("strategy")!;
  const frame = { ...strategy, setup: { ...strategy.setup, trialCount: 2 } };
  return { frame, catalog: { ...original, frames: new Map([...original.frames, ["strategy", frame]]) } };
}
