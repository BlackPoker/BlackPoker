/** 対戦の画面で、墓地から取り出した後に、一番上を選び直す所（#738）。公式の文は source/common/common-etc.rst の「墓地の一番上のカードの扱い」 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ScenarioPlayerV1 } from "../../domain/scenario/ScenarioTypes";
import { GameLog } from "../../ui/game/GameLog";
import { MobileHeaderMenu } from "../../ui/game/MobileHeaderMenu";
import { passTime, useStoppedClock } from "../fixtures/extraOpening/playtestScreen";
import { card, openScene, soldier } from "../ui/extraStage9Play";
import { textOf } from "../ui/playtestScreen";

type Scene = Awaited<ReturnType<typeof openScene>>;
const buttons = (s: Scene) => s.root.findAll((n) => n.type === "button");
const logs = (s: Scene): string[] => s.root.findAllByType(GameLog)[0].props.logs.map((l: any) => l.message);
const decide = (s: Scene) => s.press(buttons(s).find((b) => textOf(b).startsWith("決定して解決する"))!, "決定して解決する");

/** 墓地から札を取り出すアクションをリクエストして、どの札にするかを聞かれるところまで */
const request = async (action: string, mine: ScenarioPlayerV1, graveTop: "auto" | "manual") => {
  const s = await openScene(mine, {}, graveTop);
  await s.play(action);
  for (let i = 0; i < 4 && s.request().source.type === "ACTION_REQUEST"; i++) {
    await s.handOver();
    await s.pass();
    await s.handOver();
  }
  expect(s.request().source.type).toBe("EFFECT_RESOLUTION");
  return s;
};
const bulwark = { componentId: "character.bulwark", cards: [card("H2")], state: "charge", face: "down" } as const;
/** 蘇生。キーカードがないので、選んだ一番上が、そのまま残る */
const resurrect = () => request("action.resurrection", { trumps: [{ card: card("S5"), face: "up" }], field: [bulwark], grave: ["S9", "DQ", "C7"].map(card) }, "manual");
/** ♠3 と ♡4 で、♣5 を対象にリアニメイト。解決の終わりに、キーカードの2枚が、墓地の一番上に乗る */
const reanimate = (graveTop: "auto" | "manual") => request("action.reanimate", { hand: ["S3", "H4"].map(card), field: [soldier("C5")], grave: ["S9", "DQ", "C7"].map(card) }, graveTop);

describe("墓地から、一番上でないカードを場に出した後の画面", () => {
  useStoppedClock();
  afterEach(() => void vi.unstubAllGlobals()); // openScene が替えた window を、ほかの試験に残さない

  it("蘇生：続けて一番上の選び直しになり、今の一番上が初めから選んである。「決定して解決する」を押すだけで、そのまま進む", async () => {
    const s = await resurrect();
    await s.press(buttons(s).find((b) => textOf(b).includes("9]"))!, "♠9");
    await decide(s);
    expect(s.request().source).toMatchObject({ type: "ZONE_TOP_SELECTION", playerId: "p1", reason: "CARD_REMOVED" });
    expect(textOf(s.root)).toMatch(/選択中: ?墓地TOPを選択: \[[^\]]+\]（今のまま）/);
    await decide(s);
    expect(s.request().source.type).toBe("ACTION_REQUEST");
  });

  it("蘇生：選び直しを聞かれている間に、設定を「自動で選ぶ」に替えると、今の一番上のまま進む。選んでいないので、ログに「自動選択しました」とは出ない", async () => {
    const s = await resurrect();
    await s.press(buttons(s).find((b) => textOf(b).includes("9]"))!, "♠9");
    await decide(s);
    expect(s.request().source).toMatchObject({ type: "ZONE_TOP_SELECTION", reason: "CARD_REMOVED" });
    const top = () => s.request().observation.players.find((p) => p.playerId === "p1")!.graveTopCard;
    const before = top();
    expect(before).toMatchObject({ visibility: "KNOWN" });
    const autoLogs = () => logs(s).filter((m) => m.startsWith("[AUTO_GRAVE_TOP"));
    await s.call(() => s.root.findByType(MobileHeaderMenu).props.onSelectGraveTopSelectionMode("auto"));
    await passTime(1000);
    await s.handOver();
    expect([s.request().source.type, top(), autoLogs()]).toEqual(["ACTION_REQUEST", before, []]);
  });

  it("リアニメイト：選び直しを聞かれて、そのすぐ後に、キーカード2枚のどちらを一番上にするかも聞かれる", async () => {
    const s = await reanimate("manual");
    await s.press(buttons(s).find((b) => textOf(b).includes("Q]"))!, "♢Q");
    await decide(s);
    expect(s.request().source).toMatchObject({ type: "ZONE_TOP_SELECTION", reason: "CARD_REMOVED" });
    await decide(s);
    expect(s.request().source).toMatchObject({ type: "ZONE_TOP_SELECTION", reason: "MULTI_CARD_GRAVE_MOVE" });
  });

  it("「墓地の一番上を自動で選ぶ」設定なら、止まらずに進み、ログには、キーカードの分だけが「自動選択しました」と出る", async () => {
    const s = await reanimate("auto");
    await s.send(s.request().catalog.effectSelections.findIndex((e) => e.summary!.includes("Q")));
    await s.handOver();
    expect(s.request().source.type).toBe("ACTION_REQUEST");
    expect(logs(s).filter((m) => m.startsWith("[AUTO_GRAVE_TOP"))).toEqual([expect.stringMatching(/^\[AUTO_GRAVE_TOP\] Player A の墓地TOPにカード \[(♠3|♡4)\] を自動選択しました$/)]);
  });
});
