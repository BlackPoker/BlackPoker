/** 初期盤面設定で、2枚組の兵士（#746・#748）を場に置けること。公式：act-frame.yaml の chars（キー「♠Jと♡2〜10」「♠Kと♣K」など） */
import { describe, expect, it } from "vitest";
import { ScenarioDefinitionV1, ScenarioUnitV1 } from "../../domain/scenario/ScenarioTypes";
import { ScenarioCompiler } from "../../engine/scenario/ScenarioCompiler";
import { decodeScenarioDefinitionV1FromUrlParam, encodeScenarioDefinitionV1ToUrlParam } from "../../ui/scenario/ScenarioShareUrl";
import { catalog, fullRulePackage, waiting } from "../fixtures/extraOpening/extraMatch";

const unit = (kind: string, cards: string, face: "up" | "down" = "up"): ScenarioUnitV1 =>
  ({ componentId: `character.${kind}`, cards: cards.split("+").map((c) => ({ suit: c[0] as any, rank: c.slice(1) })), state: "charge", face });
const compile = (field: ScenarioUnitV1[], trumps: string[] = []) => {
  const definition: ScenarioDefinitionV1 = {
    version: 1, environmentId: "official:mast-extra", seed: 7, turnPlayer: "p1", chancePlayer: "p1", turnCount: 3,
    players: { p1: { hand: [], field, grave: [], trumps: trumps.map((t) => ({ card: { suit: t[0] as any, rank: t.slice(1) }, face: "up" })) }, p2: { hand: [], field: [unit("soldier", "C4")], grave: [] } },
  };
  const decoded = decodeScenarioDefinitionV1FromUrlParam(encodeScenarioDefinitionV1ToUrlParam(definition));
  if (!decoded.success) throw new Error(JSON.stringify(decoded));
  return ScenarioCompiler.compile(decoded.definition, catalog, fullRulePackage, { allowUnimplemented: true });
};
const errorOf = (field: ScenarioUnitV1[], trumps?: string[]) => {
  const result = compile(field, trumps);
  return result.type === "READY" ? undefined : JSON.stringify(result);
};

describe("2枚組の兵士を場に置く", () => {
  it.each([
    ["reanimator", "SJ+H5", "リアニメーター", "action.reincarnationSummon"],
    ["wallBreaker", "D10+HJ", "破砕士", "action.pulverize"],
    ["knight", "CJ+S2", "騎士", "action.knightSweep"],
  ])("%s（%s）。どちらの札が先でもよい。共有 URL で開いても、サイズ11で、キーユニットの能力が使える", (kind, cards, title, action) => {
    const result = compile([unit(kind, cards), unit("bulwark", "S9", "down")]);
    if (result.type !== "READY") throw new Error(JSON.stringify(result));
    const { catalog: options, observation } = waiting(result.session.advance());
    expect(observation.players.find((p) => p.playerId === "p1")!.field[0]).toMatchObject({ kind: title, currentSize: 11, labels: ["attack", "defense"] });
    expect(options.actions.map((a) => a.actionId)).toContain(action);
  });

  it.each([
    ["darklord", "CK+SK", "魔王", undefined],
    ["giant", "HK+DK", "巨人", [{ actionId: "action.attack", before: "action.end", unitIds: [expect.any(String)] }]],
  ])("%s（%s）も置ける。共有 URL で開いても、サイズ26。巨人は、エンドの前にアタックが要る", (kind, cards, title, requiredFirst) => {
    const result = compile([unit(kind, cards), unit("soldier", "S5")]);
    if (result.type !== "READY") throw new Error(JSON.stringify(result));
    const { catalog: options, observation, source } = waiting(result.session.advance());
    expect(observation.players.find((p) => p.playerId === "p1")!.field[0]).toMatchObject({ kind: title, currentSize: 26, labels: ["attack", "defense"] });
    expect([(source as any).requiredFirst, options.actions.some((a) => a.actionId === "action.end")]).toEqual([requiredFirst, requiredFirst === undefined]);
    expect(errorOf([unit(kind, "SK+HK")])).toContain("を1枚ずつ");
  });

  it("カードの組が公式のキーと違うもの、裏向き、枚数の違うものは、理由つきで断る", () => {
    for (const cards of ["SJ+D5", "SJ+HA", "SJ+HJ", "HJ+D5"]) expect(errorOf([unit("reanimator", cards)])).toContain("♠J と ♥2〜10 を1枚ずつ");
    expect(errorOf([unit("reanimator", "SJ")])).toContain("♠J と ♥2〜10 を1枚ずつ");
    expect(errorOf([unit("reanimator", "SJ+H5", "down")])).toContain("face");
  });

  it("装備兵は「同じスートを2枚以上」。スートの違う2枚は断る", () => {
    expect(errorOf([unit("armedSoldier", "S5+S9")])).toBeUndefined();
    expect(errorOf([unit("armedSoldier", "SJ+H5")])).toContain("全部同じスート");
  });

  it("同じ J を、切札と場の両方には置けない", () => {
    expect(errorOf([unit("reanimator", "SJ+H5")], ["SJ"])).toMatch(/SJ|♠J/);
  });

  it("♢J はまだフレームにないので（#673）、策士は置けない", () => {
    expect(errorOf([unit("strategist", "DJ+C5")])).toContain("strategist");
  });
});
