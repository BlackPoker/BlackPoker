/** ステージにほかのリクエストが残っているときも、誘発を処理する順番を選ぶ（#745）。公式の文は source/core/core.rst の [5-D-2] */
import { describe, expect, it } from "vitest";
import { act, pass, refresh, setGrave, submit, unitOf, waiting } from "../rules-vnext/extraGame";
import { pairBoard, stage, trumpsOf } from "../rules-vnext/extraPairs";

/** 自分のアップに、相手がキルで応じて、自分のリアニメーターが墓地へ移る。世代交代とリアニメーター再生が誘発し、アップは、まだステージにある */
const killedInResponse = () => {
  const b = pairBoard({ field: ["SJ+H5", "C6"], hand: ["S8", "H9"] }, { hand: ["S6", "S7"] });
  setGrave(b.me, "C7", "D9");
  refresh(b.session);
  act(b.session, { action: "action.up", target: unitOf(b.me, "C6").unitId });
  pass(b.session);
  act(b.session, { action: "action.kill", target: unitOf(b.me, "SJ").unitId });
  for (let i = 0; i < 8 && waiting(b.session).source.type !== "TRIGGER_ORDER"; i++) {
    if (waiting(b.session).source.type === "ACTION_REQUEST") pass(b.session);
    else submit(b.session, 0); // 一緒に墓地へ移ったカードから、一番上
  }
  return b;
};

/** 画面に出る、選択肢の言葉 */
const options = (b: ReturnType<typeof killedInResponse>) => waiting(b.session).catalog.effectSelections.map((e) => e.summary);

describe("自分のアップに相手がキルで応じて、世代交代と再生が誘発した", () => {
  it("アップがステージに残っていても、どちらを先にするかを、自分が聞かれる。相手の手札は、選ぶ画面でも見えない", () => {
    const b = killedInResponse();
    const { source, playerId, observation } = waiting(b.session);
    expect([source.type, playerId, stage(b.session), options(b).sort()]).toEqual(["TRIGGER_ORDER", b.myKey, ["up"], ["リアニメーター再生", "世代交代"]]);
    expect(observation.viewerPlayerId).toBe(b.myKey);
    const foe = observation.players.find((p) => p.playerId === b.foeKey)!;
    expect(foe.handCards.filter((card: any) => card.visibility === "KNOWN")).toEqual([]);
  });

  it("再生を先に選ぶと、再生、世代交代の順に処理されて、アップは、まだステージにある", () => {
    const b = killedInResponse();
    submit(b.session, options(b).indexOf("リアニメーター再生"));
    expect(trumpsOf(b.me)).toEqual(["SJ"]);
    submit(b.session, 0); // ♠J を取り出した後の、墓地の一番上の選び直し
    expect(b.session.state.stage.history.map((r: any) => r.action.name).slice(-3)).toEqual(["キル", "リアニメーター再生", "世代交代"]);
    expect([waiting(b.session).source.type, stage(b.session)]).toEqual(["ACTION_REQUEST", ["up"]]);
  });
});
