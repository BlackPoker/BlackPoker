import { describe, it, expect } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { hideUnitIds } from "../../engine/decision/hiddenNames";
import { GameSession } from "../../engine/session/GameSession";
import { waitingRequestFor } from "../../engine/session/playtest/waitingRequest";
import { BattleRelationPresenter } from "../../ui/game/BattleRelationPresenter";
import { StagePanel } from "../../ui/game/StagePanel";
import { act, clearField, extraGame, isActionRequest, putUnit, refresh, submit, takeCard, waiting } from "../rules-vnext/extraGame";

/** 装備兵（♠6＋♠A）を S で払ってレア召喚する。♠A で世代交代が誘発し、先に墓地の一番上を選ぶ */
function rareSummonWithNextGeneration() {
  const session = extraGame(1, { p1: [], p2: [] });
  const me = session.state.turnPlayer;
  const mine = session.state.players[me];
  clearField(mine);
  const unit = putUnit(mine, "S6");
  unit.cards.push(takeCard(mine, "SA"));
  Object.assign(unit, { componentId: "character.armedSoldier", kind: "装備兵" });
  // レア召喚は、ライフが9枚以下のときだけできる
  mine.grave.push(...mine.life.splice(9).map((card: any, i: number) => ({ unitId: `test-grave-${i}`, kind: "ダメージ", cards: [card], labels: [] })));
  mine.graveTopCardId = mine.grave.at(-1).cards[0].id;
  refresh(session);
  act(session, { action: "action.rareSummon" });
  return { session, me };
}

const stage = (session: GameSession, viewer: string, waitingRequest = waitingRequestFor(session, viewer)) => {
  const observation = ObservationFactory.createObservation(session.state, viewer, { components: session.rulePackage.components });
  return renderToStaticMarkup(
    <StagePanel
      requests={hideUnitIds(session.state.stage.requests as any[], session.state, viewer)}
      battleRelationMap={BattleRelationPresenter.buildPresentationMap(session.state, observation)}
      viewerPlayerId={viewer}
      waitingRequest={waitingRequest}
    />
  ).replace(/<[^>]*>/g, "");
};

describe("誘発したものの処理を待っているリクエスト（#734）", () => {
  it("レア召喚＋世代交代で墓地の一番上を選ぶ間、両方の席のステージの所に、待っているレア召喚が出る", () => {
    const { session } = rareSummonWithNextGeneration();
    expect(waiting(session).source.type).toBe("ZONE_TOP_SELECTION");
    expect(session.state.stage.requests).toEqual([]); // エンジンのステージには、まだない
    for (const viewer of ["p1", "p2"]) {
      const shown = stage(session, viewer);
      expect(shown).toContain("処理待ち");
      expect(shown).toContain("レア召喚");
      expect(shown).toContain("待っています");
      expect(shown).toContain("Key:★J"); // レア召喚のキーカードは完全公開（act-frame.yaml の注）
      expect(shown).toContain("Cost: $S (装備兵 ♠6+♠A 墓地)"); // 表の兵士なので、どちらの席でも札まで見える
      expect(shown).not.toContain("ステージは空です");
    }
  });

  it("選び終わると、待っているものはなくなり、ふつうにステージに積まれる", () => {
    const { session } = rareSummonWithNextGeneration();
    for (let i = 0; i < 10 && !isActionRequest(session); i++) submit(session, 0);
    expect(session.waitingRequest).toBeUndefined();
    for (const viewer of ["p1", "p2"]) {
      const shown = stage(session, viewer);
      expect(shown).not.toContain("処理待ち");
      expect(shown).toMatch(/TOP.*レア召喚/);
    }
  });

  it("AI に渡す観測は変わらない", () => {
    const { session } = rareSummonWithNextGeneration();
    for (const viewer of ["p1", "p2"]) {
      const observation = ObservationFactory.createObservation(session.state, viewer);
      expect(observation.stageRequests).toEqual([]);
      expect(JSON.stringify(observation)).not.toContain("rareSummon");
    }
  });

  it("まとめて捨てたコストは、払った人のほかには枚数だけ出る", () => {
    const { session, me } = rareSummonWithNextGeneration();
    const discarded = { ...session.waitingRequest!, paidCostSummary: "$D (♡2, ♡3 破棄)", selectedCostPayment: { discardedCardIds: ["a", "b"] } } as any;
    const foe = me === "p1" ? "p2" : "p1";
    expect(stage(session, me, discarded)).toContain("$DD (♥2, ♥3 破棄)");
    expect(stage(session, foe, discarded)).toContain("$DD (2枚 破棄)");
    expect(stage(session, foe, discarded)).not.toMatch(/♡|♥/);
  });
});
