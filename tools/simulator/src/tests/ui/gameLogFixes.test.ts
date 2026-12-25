import { describe, it, expect } from "vitest";
import { ViewerAwareGameEventFormatter } from "../../engine/session/playtest/ViewerAwareGameEventFormatter";
import { ActionFeedbackComposer } from "../../engine/session/playtest/ActionFeedbackComposer";
import { act, clearField, passAll, putUnit, refresh, setHand, submit, waiting } from "../rules-vnext/extraGame";
import { battle, game } from "./gameLogSupport";

const NONE = { p1: [], p2: [] };
const pass = (session: any) => submit(session, waiting(session).patterns.findIndex((p) => p.kind === "PASS"));
const flashes = (g: ReturnType<typeof game>) => g.log.flashes.map((f) => `${f.detailBadge} ${f.mainText} ${f.subText ?? ""}`).join("\n");

describe("対戦の記録の不具合（#734、実装計画の順7）", () => {
  describe("10枚以上のライフは、持ち主のほかには「10枚以上」とだけ出す（common-etc.rst：10枚以上の場合「10枚以上です」と答える）", () => {
    const players = (life: number) => ({ p1: { name: "Player A", life: Array(life).fill({}), hand: [], field: [], grave: [] }, p2: { name: "Player B", life: [], hand: [], field: [], grave: [] } });
    const damage = (before: number, after: number, viewer?: "p1" | "p2") =>
      ViewerAwareGameEventFormatter.formatStateTransition({ players: players(before) }, { players: players(after) }, viewer);
    const shuffle = (cardCount: number, viewer?: "p1" | "p2") =>
      ViewerAwareGameEventFormatter.formatCanonicalEvents([{ type: "zone.shuffled", playerId: "p1", zone: "life", cardCount } as any], { players: players(1) }, viewer).map((e) => e.message);

    it.each([[undefined], ["p2"]] as const)("見る人が %s のとき", (viewer) => {
      expect(damage(15, 10, viewer).map((e) => e.message)).toEqual(["[DAMAGE] Player A に 5 ダメージ！ (残りライフ: 10枚以上)"]);
      expect(damage(15, 10, viewer)[0].remainingLifeDisplay).toBe("10枚以上");
      expect(damage(15, 9, viewer)[0].message).toContain("(残りライフ: 9枚)");
      expect(shuffle(16, viewer)).toEqual(["[シャッフル] Player A がライフ (10枚以上) をシャッフルしました"]);
      expect(shuffle(9, viewer)).toEqual(["[シャッフル] Player A がライフ (9枚) をシャッフルしました"]);
    });

    it("自分のライフは、自分には正確に出る", () => {
      expect(damage(15, 10, "p1")[0].message).toContain("(残りライフ: 10枚)");
      expect(shuffle(16, "p1")[0]).toContain("(16枚)");
    });
  });

  it("ダメージ判定の行に、英雄やエースの名前と★Jokerを出す", () => {
    const g = game(NONE);
    for (const p of [g.mine, g.theirs]) clearField(p);
    battle(g, ["HQ", "SA", "C7"].map((c) => putUnit(g.mine, c)), [putUnit(g.theirs, "D8"), putUnit(g.theirs, "JJoker"), undefined]);
    for (const lines of [g.log.both, g.log.p1, g.log.p2]) {
      const judged = lines.filter((l) => l.startsWith("[DAMAGE_JUDGE]"));
      expect(judged).toEqual([
        `[DAMAGE_JUDGE] (1) ${g.name[g.me]} の英雄 [♡Q] vs ${g.name[g.foe]} の一般兵 [♢8]`,
        `[DAMAGE_JUDGE] (2) ${g.name[g.me]} のエース [♠A] vs ${g.name[g.foe]} の魔術士 [★Joker]`,
        `[DAMAGE_JUDGE] (3) ${g.name[g.me]} の一般兵 [♣7] は未ブロック (攻撃サイズ: 7)`,
      ]);
    }
  });

  it("防壁判定の行に、英語を混ぜない", () => {
    const g = game(NONE);
    for (const p of [g.mine, g.theirs]) clearField(p);
    battle(g, ["S6", "C5"].map((c) => putUnit(g.mine, c)), ["-D7", "-H5"].map((c) => putUnit(g.theirs, c)));
    expect(g.log.both.filter((l) => l.startsWith("[BULWARK_JUDGE]"))).toEqual(["[BULWARK_JUDGE] 防壁判定: 防壁数字 7 不一致", "[BULWARK_JUDGE] 防壁判定: 防壁数字 5 一致"]);
  });

  describe("効果を発揮しなかったリクエスト（common-action.rst「対象条件を確認」）", () => {
    it("対象を失ったら、そう出す", () => {
      const g = game(NONE);
      clearField(g.mine);
      const target = putUnit(g.mine, "S6");
      setHand(g.mine, ["H3", "H2"]);
      setHand(g.theirs, ["S9", "D2"]);
      refresh(g.session);
      act(g.session, { action: "action.up", target: target.unitId });
      pass(g.session);
      act(g.session, { action: "action.down", target: target.unitId }); // 先に解決して、対象の兵士が墓地へ行く
      passAll(g.session);
      for (const lines of [g.log.both, g.log.p1, g.log.p2]) {
        expect(lines.filter((l) => l.startsWith("[RESOLVE]"))).toEqual([
          `[RESOLVE] 「ダウン」が解決されました (発動者: ${g.name[g.foe]}、対象: ${g.name[g.me]} の 一般兵 ♠6)`,
          `[RESOLVE] 「アップ」は対象を失い、効果を発揮せずに解決されました (発動者: ${g.name[g.me]}、対象: ${g.name[g.me]} の 一般兵 ♠6)`,
        ]);
      }
      expect(flashes(g)).toContain(`不発 ${g.name[g.me]}「アップ」 対象を失い、効果を発揮せずに解決されました`);
    });

    it.each([["割り切れない死の槍", "C7", true], ["割り切れる死の槍", "C6", false]] as const)("%s", (_, body, isSkipped) => {
      const g = game(NONE);
      clearField(g.theirs);
      const target = putUnit(g.theirs, body);
      setHand(g.mine, ["S2", "D3"]);
      refresh(g.session);
      act(g.session, { action: "action.deathLance", target: target.unitId });
      passAll(g.session);
      // キーカードが2枚なので、効果の後で墓地の一番上を選び、それから解決が終わる。理由は、解決が終わったときに書く
      expect(g.log.both.filter((l) => l.startsWith("[RESOLVE]"))).toEqual([
        `[RESOLVE] 「死の槍」${isSkipped ? "は対象のサイズを♢の数字で割り切れず、効果を発揮せずに解決されました" : "が解決されました"} (発動者: ${g.name[g.me]}、対象: ${g.name[g.foe]} の 一般兵 ♣${body[1]})`,
      ]);
      expect(flashes(g).includes("割り切れず")).toBe(isSkipped);
    });

    it.each([["数字が足りないカウンター", "C5", true], ["数字が足りるカウンター", "C9", false]] as const)("%s", (_, key, isSkipped) => {
      const g = game(NONE);
      clearField(g.theirs);
      const target = putUnit(g.theirs, "C2");
      setHand(g.mine, ["S6", "H3"]);
      setHand(g.theirs, [key, "D2"]);
      refresh(g.session);
      act(g.session, { action: "action.down", target: target.unitId });
      pass(g.session);
      act(g.session, { action: "action.counter" });
      passAll(g.session);
      expect(g.log.both.includes(`[RESOLVE] 「カウンター」はキーカードの数字が足りず、効果を発揮せずに解決されました (発動者: ${g.name[g.foe]}、対象: ${g.name[g.me]} の「ダウン」)`)).toBe(isSkipped);
      expect(g.log.both.includes(`[CANCELLED] ${g.name[g.me]} の「ダウン」が無効化されました`)).toBe(!isSkipped);
    });
  });

  it("即時のアクションは、ステージから除いたと書かない。積まれていたものは、これまでどおり書く", () => {
    const g = game({ p1: ["-SA"], p2: ["-SA"] });
    clearField(g.theirs);
    const target = putUnit(g.theirs, "C9");
    const [s2, s3, h2, h3] = setHand(g.mine, ["S2", "S3", "H2", "H3", "H4", "H5"]);
    refresh(g.session);
    act(g.session, { action: "action.down", target: target.unitId, key: s2.id, discard: h2.id });
    act(g.session, { action: "action.down", target: target.unitId, key: s3.id, discard: h3.id });
    act(g.session, { action: "action.quickOpen" }); // 即時。ステージには、ダウンが2件ある
    passAll(g.session);
    const removed = g.log.both.filter((l) => l.startsWith("[STAGE]"));
    expect(removed).toEqual(["[STAGE] Stage TOP から「ダウン」を除去 (残りStage: 1件 - 「ダウン」)"]);
    expect(g.log.both.join("\n")).toContain("「クイックオープン」が解決されました");
  });

  it("対象変更：何から何に変わったかを出す。見えない札の名前は出さない", () => {
    const g = game(NONE);
    clearField(g.theirs);
    const [first, second] = ["C9", "D8"].map((c) => putUnit(g.theirs, c));
    setHand(g.mine, ["S2", "H2"]);
    setHand(g.theirs, ["C4", "C6"]);
    refresh(g.session);
    act(g.session, { action: "action.down", target: first.unitId });
    pass(g.session);
    act(g.session, { action: "action.changeTarget" });
    passAll(g.session, (q) => Math.max(0, q.patterns.findIndex((p) => (q.catalog.effectSelections?.[p.effectSelectionRef!] as any)?.targetSelection?.targetUnitId === second.unitId)));
    for (const lines of [g.log.both, g.log.p1, g.log.p2]) {
      expect(lines.filter((l) => l.startsWith("[対象変更]"))).toEqual([
        `[対象変更] ${g.name[g.me]} の「ダウン」の対象が変わりました: ${g.name[g.foe]} の 一般兵 ♣9 → ${g.name[g.foe]} の 一般兵 ♢8`,
      ]);
    }
    expect(flashes(g)).toContain(`対象変更 「ダウン」の対象: ${g.name[g.foe]} の 一般兵 ♣9 → ${g.name[g.foe]} の 一般兵 ♢8`);
  });

  it("対象が伏せた防壁なら、2人で見る記録と相手の記録に、札の名前を出さない", () => {
    const state = { players: { p1: { name: "Player A", life: [], hand: [], grave: [], field: ["a", "b"].map((unitId, i) => ({ unitId, componentId: "character.bulwark", kind: "防壁", face: "down", state: "charge", cards: [{ id: `x${i}`, suit: "H", rank: 7 + i }] })) }, p2: { name: "Player B", life: [], hand: [], grave: [], field: [] } } };
    const target = (unitId: string) => ({ type: "unit", unitId, kind: "防壁", componentId: "character.bulwark" });
    const event: any = { type: "request.target.changed", requestId: "req-1", actionRef: "action.destroyBulwark", controller: "p2", previousTarget: target("a"), newTarget: target("b") };
    for (const viewer of [undefined, "p2", "p1"] as const) {
      expect(ViewerAwareGameEventFormatter.formatStateTransition(state, state, viewer, [event]).map((e) => e.message)).toEqual([
        "[対象変更] Player B の「防壁破壊」の対象が変わりました: Player A の 防壁① → Player A の 防壁②",
      ]);
    }
  });
});
