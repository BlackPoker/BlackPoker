/** 誘発を処理する順番を選んだこと（#745）が、対戦の記録に残る。公式の文は source/core/core.rst の [5-D-2] */
import { expect, it } from "vitest";
import { act, refresh, setGrave, submit, unitOf, waiting } from "../rules-vnext/extraGame";
import { choose, pairBoard } from "../rules-vnext/extraPairs";

it("リアニメーターを墓地へ移し、世代交代と再生のどちらを先にするかを選ぶと、対戦の記録に「聞いた」と「答えた」が組で残る", () => {
  const { session, me, myKey } = pairBoard({ field: ["SJ+H5"] });
  setGrave(me, "C7");
  refresh(session);
  act(session, { action: "action.reincarnationSummon", target: unitOf(me, "H5").unitId });
  choose(session, "C7");
  submit(session, 0); // 一緒に墓地へ移った2枚から、一番上
  submit(session, 0); // ♣7 を取り出した後の、一番上の選び直し
  const { decisionId, source } = waiting(session);
  expect(source.type).toBe("TRIGGER_ORDER");
  submit(session, 1);
  const events = session.getMatchLog().events.filter((e: any) => e.decisionId === decisionId);
  expect(events).toMatchObject([
    { type: "decision.requested", playerId: myKey, source: "TRIGGER_ORDER", legalPatternCount: 2 },
    { type: "decision.responded", playerId: myKey },
  ]);
});
