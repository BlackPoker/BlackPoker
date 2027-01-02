/** 対戦の画面で、誘発を処理する順番を選ぶ所（#745）。公式の文は source/core/core.rst の [5-D-2] */
import { afterEach, expect, it, vi } from "vitest";
import { useStoppedClock } from "../fixtures/extraOpening/playtestScreen";
import { card, openScene } from "../ui/extraStage9Play";

useStoppedClock();
afterEach(() => void vi.unstubAllGlobals()); // openScene が替えた window を、ほかの試験に残さない

it("「墓地の一番上を自動で選ぶ」設定でも、誘発を処理する順番は聞かれて、選んだほうから処理する", async () => {
  const reanimator = { componentId: "character.reanimator", cards: ["SJ", "H5"].map(card), state: "charge" as const, face: "up" as const };
  const s = await openScene({ field: [reanimator], grave: ["S9", "C7"].map(card) }, {}, "auto");
  const names = () => s.request().catalog.effectSelections.map((e) => e.summary!);
  const trumps = () => s.players().p1.trumps.flatMap((unit: any) => unit.cards.map((c: any) => `${c.suit}${c.rank}`));
  await s.play("action.reincarnationSummon");
  await s.send(names().findIndex((name) => name.includes("7")));
  expect([s.request().source.type, s.request().playerId, names()]).toEqual(["TRIGGER_ORDER", "p1", ["世代交代", "リアニメーター再生"]]);
  const { hand } = s.players().p1;
  await s.send(names().indexOf("リアニメーター再生"));
  expect([trumps(), s.request().source.type]).toEqual([["SJ"], "ACTION_REQUEST"]);
  expect(s.players().p1.hand.length).toBe(hand.length + 1); // 後から、世代交代で引いた1枚
});
