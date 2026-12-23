/** 分かりにくい表示の直し（#752 の4）の、画面の分。記録の分は extraStage9Log.test.ts */
import { readFileSync } from "node:fs";
import React from "react";
import TestRenderer from "react-test-renderer";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { GameSession } from "../../engine/session/GameSession";
import { TrumpZone } from "../../ui/game/TrumpZone";
import { UnitCard } from "../../ui/game/UnitCard";
import { code } from "../rules-vnext/extraGame";
import { pairBoard, strategistRules } from "../rules-vnext/extraPairs";

const official = parse(readFileSync(new URL("../../../../actionlist/original/act-frame.yaml", import.meta.url), "utf8"));
const officialActs: any[] = official.actList.flatMap((g: any) => g.acts ?? []);
const textOf = (node: any): string => (typeof node === "string" ? node : (node.children ?? []).map(textOf).join(""));
const observe = (session: GameSession, viewer: string) => ObservationFactory.createObservation(session.state, viewer, { components: session.rulePackage.components });
const playerOf = (session: GameSession, viewer: string, owner: string) => observe(session, viewer).players.find((p) => p.playerId === owner)!;

describe("誘発する切札の詳細に、いつ誘発するかが、公式の文のまま出る", () => {
  /** 切札の札（"C7"）と、その切札で誘発するアクション */
  const triggers = strategistRules.components.filter((c) => c.type === "trump" && c.unitCondition?.face === "up").flatMap((c) => {
    const { suit, rank } = c.unitCondition!.cards;
    return (c.actions ?? []).flatMap((id) => {
      const action = strategistRules.actions.find((a) => a.id === id);
      return action?.request?.trigger === "triggered" ? [{ card: `${suit[0].toUpperCase()}${rank}`, name: action.name }] : [];
    });
  });
  const detailOf = (session: GameSession, viewer: string, owner: string) => {
    const screen = TestRenderer.create(<TrumpZone playerKey={owner} playerName="" trumps={playerOf(session, viewer, owner).trumps} fogs={[]} />);
    TestRenderer.act(() => screen.root.findByProps({ "data-testid": "trump-card-0" }).props.onClick());
    return textOf(screen.root.findByProps({ "data-testid": "trump-detail" }));
  };

  it("誘発する切札は11枚（♢J 策士も数える）", () => {
    expect(triggers.map((t) => t.card).sort()).toEqual(["C5", "C7", "C9", "CJ", "D9", "DJ", "H7", "HJ", "SA", "SJ", "SK"].sort());
  });

  it.each(triggers.map((t) => [t.name, t.card] as const))("%s（%s）：誘発条件の後に、効果の文が続く。相手の伏せた切札では、どちらも出ない", (name, card) => {
    const { actTriggerCond, actEffect } = officialActs.find((a) => a.actName === name);
    const open = pairBoard({ trumps: [card] });
    for (const viewer of [open.myKey, open.foeKey]) expect(detailOf(open.session, viewer, open.myKey)).toContain(`${name}誘発条件：${actTriggerCond}${actEffect}`);
    const hidden = pairBoard({ trumps: [`-${card}`] });
    expect(detailOf(hidden.session, hidden.myKey, hidden.myKey)).toContain(`誘発条件：${actTriggerCond}`);
    expect(detailOf(hidden.session, hidden.foeKey, hidden.myKey)).not.toMatch(/誘発条件|誘発する/);
  });

  it("魔王の詳細の「魔王の囁き」にも出る。もとの切札は場に出ていて、切札の詳細では読めない", () => {
    const { session, myKey } = pairBoard({ field: ["SK+CK"] });
    const [unit] = playerOf(session, myKey, myKey).field;
    const screen = TestRenderer.create(<UnitCard unit={unit} />);
    TestRenderer.act(() => screen.root.findByProps({ "data-testid": `unit-card-${unit.unitId}` }).props.onClick());
    const whisper = officialActs.find((a) => a.actName === "魔王の囁き");
    expect(textOf(screen.root.findByProps({ "data-testid": "unit-detail-rules" }))).toContain(`魔王の囁き（誘発）誘発条件：${whisper.actTriggerCond}${whisper.actEffect}`);
  });

  it("誘発しないアクションには、誘発条件を書かない", () => {
    const { session, myKey } = pairBoard({ trumps: ["S5"] });
    expect(detailOf(session, myKey, myKey)).not.toContain("誘発条件");
    expect(code(session.state.players[myKey].trumps[0].cards[0])).toBe("S5");
  });
});
