/** 再生の画面の「直前の判断」の文から、相手に見えない札が分からないこと（#734 段2） */
import { describe, it, expect } from "vitest";
import { describeReplayedDecision } from "../../ui/replay/replayedDecisionLabel";
import { act, extraGame, refresh, setHand, waiting } from "../rules-vnext/extraGame";

describe("再生の画面の、直前の判断", () => {
  it("防壁設置で伏せた札の名前は、選んだ人の視点にだけ出る", () => {
    const session = extraGame(1);
    const me = session.state.turnPlayer as "p1" | "p2";
    setHand(session.state.players[me], ["H3", "D7"]);
    refresh(session);
    const label = (request: any, viewer: "p1" | "p2", ref: number) => describeReplayedDecision({ entry: { response: { selectedPatternRef: ref } }, request } as any, viewer);
    const first = waiting(session);
    const ref = first.patterns.findIndex((p) => first.catalog.actions[p.actionSelectionRef!]?.actionId === "action.setBulwark");
    expect((["p1", "p2"] as const).map((viewer) => label(first, viewer, ref))).toEqual(["防壁設置", "防壁設置"]);
    act(session, { action: "action.setBulwark" });
    const request = waiting(session);
    expect(request.patterns.map((_, i) => label(request, me, i)).join()).toMatch(/♡3.*♢7/);
    expect(new Set(request.patterns.map((_, i) => label(request, me === "p1" ? "p2" : "p1", i)))).toEqual(new Set(["効果・対象選択"]));
  });
});
