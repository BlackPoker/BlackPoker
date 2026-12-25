/**
 * 途中で保存して戻すとき、前の命令の結果（ifResult が見るもの）も残ること（#736 の申し送り）。
 *
 * リアニメイトは、対象を墓地に移せたかを見てから、選んだカードを場に出す。装備兵を移すと、間に墓地の一番上の選択が入る。
 */
import { expect, it } from "vitest";
import { board, code, pass, play, refresh, saveAndLoad, settle, submit, takeCard, waiting } from "./extraGame";

it("リアニメイトで墓地の一番上を選ぶ途中に保存して戻しても、選んだカードが場に出る", () => {
  const { session, me, myKey } = board({ field: ["H4"], hand: ["S3", "H5"] });
  me.field[0].cards.push(takeCard(me, "H6"));
  Object.assign(me.field[0], { componentId: "character.armedSoldier", kind: "装備兵" });
  me.grave = [takeCard(me, "S9")];
  me.graveTopCardId = me.grave[0].id;
  refresh(session);

  play(session, me, "action.reanimate", ["S3", "H5"], me.field[0].unitId);
  pass(session);
  pass(session);
  submit(session, 0); // 墓地の♠9
  expect(waiting(session).source).toMatchObject({ type: "ZONE_TOP_SELECTION" });
  expect(me.field).toEqual([]); // 装備兵が墓地に移り、一番上を選んでいる

  const after = [session, saveAndLoad(session)].map((s) => {
    submit(s, 0);
    settle(s);
    return s.state.players[myKey].field.map((u: any) => [u.kind, u.cards.map(code)]);
  });
  expect(after[0]).toEqual([["一般兵", ["S9"]]]);
  expect(after[1]).toEqual(after[0]);
});
