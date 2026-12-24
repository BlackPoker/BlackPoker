/**
 * 援軍・追撃・未割当の切札（#757）を、対戦の画面で使う。始め方の画面から始めて、1つ戻す・再生でも同じように動くか。
 * 初期盤面設定の URL からは、置いた場面で同じように使えるか（初期盤面設定からの対戦には、1つ戻すと再生がない）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { GameLog } from "../../ui/game/GameLog";
import { MobileHeaderMenu } from "../../ui/game/MobileHeaderMenu";
import { PassAndPlayOverlay } from "../../ui/game/PassAndPlayOverlay";
import { MatchSetupScreen } from "../../ui/playtest/MatchSetupScreen";
import { ReplayViewerModal } from "../../ui/replay/ReplayViewerModal";
import { openPlaytest, textOf, useStoppedClock } from "../fixtures/extraOpening/playtestScreen";
import { codes } from "../rules-vnext/extraGame";
import { trumpsOf } from "../rules-vnext/extraPairs";
import { card, openScene, soldier } from "./extraStage9Play";

useStoppedClock();
afterEach(() => void vi.unstubAllGlobals());

/** 盤面の全部（札の順も） */
const boardOf = (players: any) => (["p1", "p2"] as const).map((k) => {
  const { field, life, grave, hand, fog } = players[k];
  return { field: field.map((u: any) => `${codes([u])} ${u.state} ${u.face}`), trumps: trumpsOf(players[k]), life: codes(life), grave: codes(grave), hand: codes(hand), fog: fog.length };
});

/** 2人とも、この切札を選んで、画面から始める。1枚目を表にして、先攻の最初の番まで進める */
async function openMatch(trump: string) {
  const s = await openPlaytest("?preview=mast");
  const setup = () => s.root.findByType(MatchSetupScreen).props as any;
  for (const change of [() => setup().onSelectEnvironment("official:mast-extra"), () => setup().onSelectMatchMode("humanVsHuman"), () => setup().onSeedModeChange("manual"), () => setup().onSeedInputChange("757")]) await s.call(change);
  for (const seat of ["p1", "p2"]) {
    if (seat === "p2") await s.press(s.buttons((id) => id.startsWith("proceed-p2"))[0], "Player B へ渡す");
    for (const [kind, labels] of [["trump", [trump, "♠A"]], ["scenario", ["♦K", "♦7", "♥9"]], ["rare", ["Joker"]]] as const) {
      for (const label of labels) await s.press(s.buttons((id, n) => id === `${kind}-candidate-card` && n.props["aria-label"] === label)[0], label);
      await s.press(s.buttons((id) => id === `confirm-${kind}-button`)[0], `${kind} の決定`);
    }
  }
  await s.press(s.buttons((id) => id === "start-match-button")[0], "対戦開始");
  const handOver = async () => {
    for (let i = 0; i < 5 && s.root.findAllByType(PassAndPlayOverlay).length > 0; i++) await s.call(() => s.root.findByType(PassAndPlayOverlay).props.onReady());
  };
  await handOver();
  const panel = () => s.root.findAll((n) => n.props.request?.patterns && n.props.onSubmit)[0].props;
  const send = async (index: number) => {
    const { request, onSubmit } = panel();
    if (index < 0) throw new Error(`選べない（${request.source.type}）`);
    await s.call(() => onSubmit({ decisionId: request.decisionId, stateVersion: request.stateVersion, selectedPatternRef: index }));
    await handOver();
  };
  for (let i = 0; i < 2; i++) await send(0);
  const first = panel().request.playerId as "p1" | "p2";
  const pass = () => send(panel().request.patterns.findIndex((p: any) => p.kind === "PASS"));
  return {
    ...s, first, send, pass,
    request: () => panel().request,
    players: () => s.root.findAll((n) => n.props.players?.p2?.life)[0].props.players,
    play: (action: string) => {
      const { catalog, patterns } = panel().request;
      return send(patterns.findIndex((p: any) => p.kind === "ACTION" && catalog.actions[p.actionSelectionRef].actionId === action));
    },
    undo: async () => {
      await s.press(s.buttons((_, n) => n.props["aria-label"] === "1つ前の判断に戻る")[0], "1つ戻る");
      await handOver();
    },
    /** 再生の画面を開いて、最後の判断の後の盤面と、画面の文を返す */
    replay: async () => {
      await s.call(() => s.root.findByType(MobileHeaderMenu).props.onOpenReplayViewer());
      const viewer = s.root.findByType(ReplayViewerModal);
      const [range] = viewer.findAll((n) => n.type === "input" && n.props.type === "range");
      await s.call(() => range.props.onChange({ target: { value: String(range.props.max) } }));
      return { players: viewer.findAll((n) => n.props.players?.p2?.life)[0].props.players, text: textOf(viewer) };
    },
  };
}

describe("始め方の画面から始めて使う", () => {
  it("援軍：選んだ1枚が場に出て、残りは一番下へ。1つ戻すと、選ぶ前に戻り、別の札を選べる。再生でも同じ盤面になる", async () => {
    const s = await openMatch("♥2");
    await s.play("action.setBulwark");
    while (s.request().playerId !== s.first || s.request().source.type !== "ACTION_REQUEST" || s.request().observation.stageRequests.length > 0) {
      await (s.request().source.type === "ACTION_REQUEST" ? s.pass() : s.send(0));
    }
    await s.play("action.summonReinforcement");
    while (s.request().source.type !== "EFFECT_RESOLUTION") await s.pass();
    expect(s.request().playerId).toBe(s.first);

    const before = boardOf(s.players());
    const mine = () => s.players()[s.first];
    const [top, next] = codes(mine().life);
    await s.send(0);
    expect([codes(mine().field).includes(top), codes(mine().life).at(-1)]).toEqual([true, next]);
    await s.undo();
    expect(boardOf(s.players())).toEqual(before);
    await s.send(1);
    expect([codes(mine().field).includes(next), codes(mine().life).at(-1)]).toEqual([true, top]);

    const live = boardOf(s.players());
    const { players, text } = await s.replay();
    expect(text).not.toMatch(/エラー|未実装|できません|乖離/);
    expect(boardOf(players)).toEqual(live);
  });

  it("追撃：アタックがステージに積まれ、追撃が裏向きになる。1つ戻すと、使う前に戻る。再生でも同じ盤面になる", async () => {
    const s = await openMatch("♥5");
    const before = boardOf(s.players());
    await s.play("action.pursuit");
    expect(trumpsOf(s.players()[s.first])).toEqual(["-H5", "-SA"]);
    expect(s.request().observation.stageRequests.map((r: any) => r.actionId)).toEqual(["action.attack"]);
    const live = boardOf(s.players());
    await s.undo();
    expect(boardOf(s.players())).toEqual(before);
    await s.play("action.pursuit");
    expect(boardOf(s.players())).toEqual(live);
    const { players, text } = await s.replay();
    expect(text).not.toMatch(/エラー|未実装|できません|乖離/);
    expect(boardOf(players)).toEqual(live);
  });
});

describe("初期盤面設定から始めて使う", () => {
  const up = (code: string) => ({ card: card(code), face: "up" as const });
  const down = (code: string) => ({ card: card(code), face: "down" as const });

  it("援軍：札を選んでいる間、2人で見る記録に、見た札の名前は出ない", async () => {
    const bulwark = { componentId: "character.bulwark", cards: [card("S5")], state: "charge" as const, face: "down" as const };
    const s = await openScene({ trumps: [up("H2")], field: [bulwark], hand: [card("D3")] }, { hand: [card("D4")] });
    await s.play("action.summonReinforcement");
    while (s.request().source.type !== "EFFECT_RESOLUTION") {
      await s.pass();
      await s.handOver();
    }
    const names = codes(s.players().p1.life).slice(0, 2).map((c) => `${{ S: "♠", H: "♥", D: "♦", C: "♣", J: "★" }[c[0]]}${c.slice(1)}`);
    const logs = s.root.findAllByType(GameLog)[0].props.logs.map((l: any) => l.message).join("\n");
    for (const n of names) expect(logs).not.toMatch(new RegExp(`${n}(?!\\d)`));
    await s.send(0);
    await s.handOver();
    expect(codes(s.players().p1.field)).toHaveLength(2);
  });

  it("追撃：自分の兵士がチャージ状態になり、アタックが積まれて、追撃が裏向きになる", async () => {
    const s = await openScene({ trumps: [up("H5")], field: [{ ...soldier("S5"), state: "drive" }, soldier("S6")], hand: [card("D3")] }, { hand: [card("D4")] });
    await s.play("action.pursuit");
    await s.handOver();
    expect([s.players().p1.field.map((u: any) => u.state), trumpsOf(s.players().p1)]).toEqual([["charge", "charge"], ["-H5"]]);
  });

  it("未割当の切札：表の札は、名前とカードが両者に見え、詳細に、能力もアクションもないことが出る。相手の伏せた札は「裏切札」とだけ出る", async () => {
    const joker = { card: { ...card("JJoker"), occurrence: 1 }, face: "up" as const };
    const s = await openScene({ trumps: [up("S6"), down("SQ")], hand: [card("D3")] }, { trumps: [joker, down("HQ")], hand: [card("D4")] });
    const zone = (seat: string) => s.root.findAll((n) => n.type === "div" && n.props["data-testid"] === `player-board-trumps-${seat}`)[0];
    const trumps = (seat: string) => zone(seat).findAll((n) => n.type === "button" && String(n.props["data-testid"]).startsWith("trump-card-"));
    const labels = (seat: string) => trumps(seat).map((n) => n.props["aria-label"]);
    expect([labels("p1"), labels("p2")]).toEqual([["未割当の切札 ♠6", "裏切札 ♠Q 表にすると 未割当の切札"], ["未割当の切札 ★J", "裏切札"]]);
    await s.call(() => trumps("p1")[0].props.onClick());
    expect(textOf(s.root.findAll((n) => n.type === "div" && n.props["data-testid"] === "trump-detail")[0])).toContain("能力も、使えるアクションもありません。");
  });
});
