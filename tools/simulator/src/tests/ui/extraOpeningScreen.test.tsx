/**
 * マスター＋エクストラを、画面から始めて1ターン目に入るまで（#734 段2の順4・7・9）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { GameLog } from "../../ui/game/GameLog";
import { GameStatusBar } from "../../ui/game/GameStatusBar";
import { PlayerBoard } from "../../ui/game/PlayerBoard";
import { MobileHeaderMenu } from "../../ui/game/MobileHeaderMenu";
import { PassAndPlayOverlay } from "../../ui/game/PassAndPlayOverlay";
import { StagePanel } from "../../ui/game/StagePanel";
import { TableBoard } from "../../ui/table/TableBoard";
import { ReplayViewerModal } from "../../ui/replay/ReplayViewerModal";
import { MatchSetupScreen } from "../../ui/playtest/MatchSetupScreen";
import { idsIn } from "../decision/hiddenIdLeak";
import { openPlaytest, textOf, useStoppedClock } from "../fixtures/extraOpening/playtestScreen";
import { OTHER_CARDS, TRUMP_CARDS } from "../fixtures/extraOpening/trumpCards";

useStoppedClock();

async function open(search: string, isDesktop = true) {
  const { root, buttons, press, call, screen, lastUrl } = await openPlaytest(search, isDesktop);
  const api = {
    root,
    screen,
    setup: () => root.findByType(MatchSetupScreen).props as any,
    call,
    pick: (kind: string, label: string) => press(buttons((id, n) => id === `${kind}-candidate-card` && n.props["aria-label"] === label)[0], `${kind} ${label}`),
    candidates: (kind: string) => buttons((id, n) => id === `${kind}-candidate-card` && !n.props.disabled).map((n) => n.props["aria-label"]),
    confirm: (kind: string) => press(buttons((id) => id === `confirm-${kind}-button`)[0], `confirm ${kind}`),
    proceed: () => press(buttons((id) => id.startsWith("proceed-p2"))[0], "Player B へ渡す"),
    start: () => press(buttons((id) => id === "start-match-button")[0], "対戦開始"),
    canStart: () => !buttons((id) => id === "start-match-button")[0].props.disabled,
    options: () => buttons((id) => id === "setup-selection-option"),
    /** 人どうしの対戦で、画面を次の人に渡す */
    handOver: () => call(() => root.findAllByType(PassAndPlayOverlay)[0]?.props.onReady()),
    async openTrump(name: string) {
      await press(api.options().find((n) => textOf(n).includes(name)), `切札 ${name}`);
      await press(buttons((id) => id === "setup-selection-submit")[0], "表にする");
    },
    undo: () => press(buttons((_, n) => n.props["aria-label"] === "1つ前の判断に戻る")[0], "1つ戻る"),
    share: async () => {
      await call(() => root.findByType(MobileHeaderMenu).props.onCopyShareUrl());
      return lastUrl()!;
    },
    /** 次の人に渡す画面の文 */
    overlay: () => textOf(root.findByType(PassAndPlayOverlay)),
    /** 盤面の上の帯と、両者の盤面の見出し */
    status: () => ({
      bar: textOf(root.findByType(GameStatusBar)),
      headers: root.findAllByProps({ "data-testid": "player-board-header" }).map(textOf),
    }),
    /** 対戦の中の、両者の札の全部（画面の部品に渡っている値から読む） */
    players: () => root.findAll((node) => node.props.players?.p2?.life)[0].props.players,
  };
  return api;
}
type Screen = Awaited<ReturnType<typeof open>>;

const PICKS: Record<"p1" | "p2", { trump: [string, string]; scenario: string[]; rare: string }> = {
  p1: { trump: ["♠A", "♠5"], scenario: ["♦K", "♦7", "♥8"], rare: "Joker" },
  p2: { trump: ["♣9", "♦5"], scenario: ["♣K", "♣7", "♠8"], rare: "Joker" },
};
/** 表にする切札と、伏せたままにする切札 */
const OPENED = { p1: "革命", p2: "要塞" };
const NAME = { p1: "Player A", p2: "Player B" };
const SECRET = {
  p1: { id: "p1-c-S5", name: "蘇生", suit: "S", rank: "5", label: /♠\s*5(?!\d)|\bS[-.]?5\b/ },
  p2: { id: "p2-c-D5", name: "喪失", suit: "D", rank: "5", label: /♦\s*5(?!\d)|\bD[-.]?5\b/ },
};
/** holder に見えている札（自分の手札・表の札・自分の場と切札、相手の表の札）に、その札と同じものがあるか */
const canSee = (players: any, holder: "p1" | "p2", { suit, rank }: { suit: string; rank: string }) =>
  Object.entries<any>(players).some(([seat, p]) =>
    [...(seat === holder ? p.hand : []), ...p.grave, ...[...p.field, ...p.trumps].flatMap((u: any) => (seat === holder || u.face === "up" ? u.cards : []))]
      .some((c: any) => c.suit === suit && c.rank === rank));

async function chooseFor(s: Screen, seat: "p1" | "p2") {
  for (const kind of ["trump", "scenario", "rare"] as const) {
    for (const label of [PICKS[seat][kind]].flat()) await s.pick(kind, label);
    await s.confirm(kind);
  }
}

/** 画面で全部選んで始める */
async function startFromScreen(seed: number, { isDesktop = true, mode = "humanVsHuman" } = {}) {
  const s = await open("", isDesktop);
  await s.call(() => s.setup().onSelectEnvironment("official:mast-extra"));
  await s.call(() => s.setup().onSelectMatchMode(mode));
  // 始め方だけを確かめるので、最初のターンに2枚目の切札を表にしない AI にする
  if (mode === "humanVsAi") await s.call(() => s.setup().onSelectPolicyId("playtestConservative"));
  await s.call(() => s.setup().onSeedModeChange("manual"));
  await s.call(() => s.setup().onSeedInputChange(String(seed)));
  await chooseFor(s, "p1");
  if (mode === "humanVsHuman") {
    await s.proceed();
    await chooseFor(s, "p2");
  }
  await s.start();
  return s;
}
/** 先攻が first になる種 */
async function seedFor(first: "p1" | "p2", options = {}): Promise<number> {
  for (let seed = 1; seed < 40; seed++) {
    const s = await startFromScreen(seed, options);
    await s.handOver(); // 渡すまで、盤面は画面にない
    const p1 = s.players().p1;
    if ((p1.field.find((u: any) => u.unitId.startsWith("soldier"))!.face === "up") === (first === "p1")) return seed;
  }
  throw new Error("種が見つからない");
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("画面から始めて、1ターン目に入る", () => {
  it("ふつうの画面でも、公開の前に配った ?preview=mast の画面でも、一覧の最後に「公式」と出る。切札の欄は、エクストラを選んだときだけ出る", async () => {
    for (const search of ["", "?preview=mast"]) {
      const s = await open(search);
      expect(s.setup().environmentOptions.at(-1)).toMatchObject({ id: "official:mast-extra", name: "マスター + エクストラ (公式)" });
      for (const { id } of s.setup().environmentOptions) {
        await s.call(() => s.setup().onSelectEnvironment(id));
        expect([id, /切札|trump/i.test(s.screen())]).toEqual([id, id === "official:mast-extra"]);
      }
    }
  });

  it("能力やアクションのある切札が先に並び、ほかの札は、その下の、畳んだ欄から選べる（#672）。選び終わるまで始められず、理由が出る。先に選んだ札は、後の欄で選べない", async () => {
    const s = await open("");
    await s.call(() => s.setup().onSelectEnvironment("official:mast-extra"));
    const others = s.root.findByProps({ "data-testid": "trump-other-candidates" });
    const cardsIn = (node: typeof others) => node.findAll((n) => n.type === "button" && n.props["data-testid"] === "trump-candidate-card" && !n.props.disabled).map((n) => n.props["aria-label"]);
    expect(cardsIn(others)).toEqual([...OTHER_CARDS.map((c) => c.label), "Joker", "Joker (#2)"]);
    expect(s.candidates("trump")).toEqual([...TRUMP_CARDS.map((c) => c.label), ...cardsIn(others)]);
    expect([others.type, others.props.open, textOf(others.findByType("summary"))]).toEqual(["details", undefined, "ほかのカード（表にしても、能力もアクションもない「未割当の切札」になります）"]);
    expect(s.root.findAllByProps({ "data-testid": "scenario-other-candidates" })).toEqual([]); // 手札とレアカードは、分けない
    // 欄を畳んでも、選んだ札が分かる
    await s.pick("trump", "♠6");
    expect(textOf(s.root.findByProps({ "data-testid": "trump-other-candidates" }).findByType("summary"))).toMatch(/選択中: ♠6$/);
    await s.pick("trump", "♠6");
    expect(s.canStart()).toBe(false);
    expect(textOf(s.root.findByProps({ "data-testid": "setup-warning-text" }))).toMatch(/切札の選択を完了してください/);
    // 公式の順：切札 → 手札 → レアカード
    expect([s.candidates("scenario"), s.candidates("rare")]).toEqual([[], []]);
    await s.pick("trump", "♠A");
    await s.pick("trump", "♠5");
    await s.confirm("trump");
    expect(s.candidates("scenario")).not.toContain("♠A");
    expect(s.candidates("scenario")).toContain("♣9");
  });

  for (const first of ["p1", "p2"] as const) {
    const second = first === "p1" ? "p2" : "p1";
    for (const isDesktop of [true, false]) {
      it(`先攻が ${first}、${isDesktop ? "パソコン" : "スマートフォン"}：先攻、後攻の順に選んで始まり、相手の伏せた切札は、画面のどこにも出ない`, async () => {
        const s = await startFromScreen(await seedFor(first), { isDesktop });
        const seen: string[] = [];
        /** 今の画面に、holder が見てはいけないものがないか。札の ID と、切札の名前で調べる */
        const check = (holder: "p1" | "p2", where: string) => {
          const foe = holder === "p1" ? "p2" : "p1";
          const text = s.screen();
          // 「♠5」という表記は、同じ札が自分に見えているときだけは、出ていてよい
          const labelLeaks = !canSee(s.players(), holder, SECRET[foe]) && SECRET[foe].label.test(text);
          if (labelLeaks || text.includes(SECRET[foe].name) || idsIn(text, [SECRET[foe].id]).length > 0) seen.push(`${where}: ${holder} の画面に ${foe} の伏せた切札`);
          return text;
        };
        /** まだ始まっていないので、ターンもチャンスもない。先攻と、今選ぶ人が分かる */
        const checkBeforeStart = (chooser: "p1" | "p2") => {
          const { bar, headers } = s.status();
          expect(bar).toContain("始める前");
          expect(bar).toContain(`先攻:${NAME[first]}`);
          expect(bar).toContain(`選ぶ人:${NAME[chooser]}`);
          for (const text of [bar, ...headers]) expect(text).not.toMatch(/TURN|CHANCE|FOCUS|手番/);
          for (const seat of ["p1", "p2"] as const) {
            for (const text of headers.filter((h) => h.includes(NAME[seat]))) expect(text).toContain(seat === first ? "先攻" : "後攻");
          }
        };
        expect(s.overlay()).toContain(`${NAME[first]} の、始める前の選択です`);
        expect(s.overlay()).not.toMatch(/チャンス|CHANCE/);
        await s.handOver();
        checkBeforeStart(first);
        // 先攻：相手（後攻）はまだ何も表にしていない
        expect(s.options().map(textOf).join()).toContain(OPENED[first]);
        expect(check(first, "先攻の選択")).not.toContain(OPENED[second]);
        await s.openTrump(OPENED[first]);
        await s.handOver();
        // 後攻：先攻が表にした兵士と切札が見える
        expect(canSee(s.players(), second, SECRET[first])).toBe(false); // 表記まで調べられる場面になっている
        const text = check(second, "後攻の選択");
        checkBeforeStart(second);
        const opponent = textOf(s.root.findByProps({ "data-testid": "setup-selection-opponent" }));
        expect(opponent).toContain(OPENED[first]);
        const soldier = s.players()[first].field.find((u: any) => u.unitId.startsWith("soldier"));
        expect(opponent).toContain(soldier.cards[0].rank);
        expect(text).toContain("後攻");
        // 対戦の履歴にも、先攻の兵士と切札の両方が出る
        const name = NAME[first];
        const { suit, rank } = soldier.cards[0];
        const symbol = { S: "♠", H: "♥", D: "♦", C: "♣", J: "" }[suit as string];
        expect(text.replace(/\uFE0E|♢/g, (c) => (c === "♢" ? "♦" : "")).replace(/♡/g, "♥")).toContain(`[カード公開] ${name} が場から ${symbol}${rank} を公開しました`);
        expect(text).toMatch(new RegExp(`\\[切札\\] ${name} の ${OPENED[first]} .{1,3} が表になりました`));
        // 表にする前に1つ戻して、選び直せる
        await s.undo();
        await s.handOver();
        check(first, "1つ戻した後");
        expect(s.players()[first].trumps.every((u: any) => u.face === "down")).toBe(true);
        await s.openTrump(OPENED[first]);
        await s.handOver();
        await s.openTrump(OPENED[second]);
        // 1ターン目
        expect(s.overlay()).toContain(`${NAME[first]} のチャンスです`);
        await s.handOver();
        check(first, "1ターン目");
        expect(s.status().bar).toMatch(new RegExp(`TURN1手番:${NAME[first]}.*CHANCE:${NAME[first]}.*FOCUS:${NAME[first]}`));
        expect(s.status().headers.join()).not.toMatch(/先攻|後攻/);
        // 履歴は、起きた順（1つ戻すと、それより前は消える）。先攻が1枚引くのは、後攻が切札を表にした後
        const kinds = s.root.findAllByType(GameLog)[0].props.logs.map((l: any) => /^\[(カード公開|切札|DRAW)\] (Player [AB])/.exec(l.message)).filter(Boolean).map((m: any) => `${m[1]} ${m[2]}`);
        expect(kinds).toEqual([`切札 ${NAME[first]}`, `カード公開 ${NAME[second]}`, `切札 ${NAME[second]}`, `DRAW ${NAME[first]}`]);
        expect(s.options()).toHaveLength(0);
        for (const seat of ["p1", "p2"] as const) expect(s.players()[seat].trumps.map((u: any) => u.face)).toEqual(["up", "down"]);
        expect(s.players()[first].hand).toHaveLength(8);
        expect(seen).toEqual([]);
      });
    }
  }

  it("「リクエスト＆PASS」の後の選択で1つ戻すと、残した PASS は消える。次に「リクエストのみ」で出したアクションは、PASS しない", async () => {
    const s = await startFromScreen(1);
    await s.call(() => s.root.findByType(MobileHeaderMenu).props.onSelectGraveTopSelectionMode("manual"));
    for (let i = 0; i < 2; i++) {
      await s.handOver();
      await s.openTrump(textOf(s.options()[0]));
    }
    await s.handOver();
    const panel = () => s.root.findAllByType(DecisionPanel)[0].props as any;
    const send = (selectedPatternRef: number, options?: { autoPass: boolean }) => {
      const { request: { decisionId, stateVersion }, onSubmit } = panel();
      return s.call(() => onSubmit({ decisionId, stateVersion, selectedPatternRef }, options));
    };
    const find = (actionId: string) => panel().request.patterns.findIndex((p: any) => p.kind === "ACTION" && panel().request.catalog.actions[p.actionSelectionRef].actionId === actionId);
    const { playerId } = panel().request;
    await send(find("action.quickOpen"), { autoPass: true });
    expect(panel().request.source.type).toBe("ZONE_TOP_SELECTION"); // コスト DD の2枚。PASS を残している
    await s.undo();
    await s.handOver();
    expect(panel().request.source.type).toBe("ACTION_REQUEST");
    await send(find("action.attack")); // ステージで解決を待つ。相手が何かする前に、自分で PASS するかを決められる
    expect(s.root.findAllByType(PassAndPlayOverlay).length).toBe(0); // 相手の番になっていない
    expect([panel().request.playerId, panel().request.source.type]).toEqual([playerId, "ACTION_REQUEST"]);
    expect(s.root.findAllByType(GameLog)[0].props.logs.filter((l: any) => l.message.startsWith("[AUTO_PASS]"))).toEqual([]);
  });

  it("AI との対戦：AI は自動で選び、AI の伏せた切札は画面に出ない（AI が先攻でも後攻でも）", async () => {
    const order = new Set<string>();
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const s = await startFromScreen(seed, { mode: "humanVsAi" });
      const aiOpened = () => s.players().p2.trumps.filter((u: any) => u.face === "up").length;
      const check = () => {
        const hidden = s.players().p2.trumps.filter((u: any) => u.face === "down").map((u: any) => u.cards[0].id);
        expect(hidden.length).toBeGreaterThan(0);
        expect(idsIn(s.screen(), hidden)).toEqual([]);
      };
      expect(s.options()).toHaveLength(2);
      order.add(aiOpened() ? "AI が先攻" : "AI が後攻");
      check();
      await s.openTrump("革命");
      check();
      expect(aiOpened()).toBe(1);
    }
    expect(order.size).toBe(2);
  });
});

describe("共有 URL と、再生", () => {
  it("共有 URL に切札が入り、開くと切札が選んだ状態になる。始めの手札3枚は、前から入らない", async () => {
    const s = await startFromScreen(7);
    const url = await s.share();
    const params = new URL(url).searchParams;
    expect([params.get("env"), params.get("tr1"), params.get("tr2")]).toEqual(["official:mast-extra", "S.A.0,S.5.0", "C.9.0,D.5.0"]);
    expect(url).not.toMatch(/D\.7|H\.8|S\.8|C\.7/);
    expect(params.get("preview")).toBeNull();

    const opened = await open(`?${params}`);
    expect(opened.setup().confirmedTrumpSelections).toMatchObject({
      p1: [{ suit: "S", rank: "A" }, { suit: "S", rank: "5" }], p2: [{ suit: "C", rank: "9" }, { suit: "D", rank: "5" }],
    });
    expect(opened.setup().confirmedScenarioHandSelections).toEqual({});
    expect(opened.canStart()).toBe(false);
  });

  it("対戦の途中から再生の画面を開くと、始め方の選択から順に、同じ盤面が出る", async () => {
    const s = await startFromScreen(7);
    await s.handOver();
    await s.openTrump(s.options().map(textOf).join().includes("革命") ? "革命" : "要塞");
    await s.handOver();
    await s.openTrump(s.options().map(textOf).join().includes("革命") ? "革命" : "要塞");
    await s.handOver();
    const live = s.players();
    await s.call(() => s.root.findByType(MobileHeaderMenu).props.onOpenReplayViewer());
    const viewer = s.root.findByType(ReplayViewerModal);
    expect(textOf(viewer)).not.toMatch(/エラー|未実装|できません|乖離/);
    const inViewer = () => viewer.findAll((n) => n.props.players?.p2?.life)[0]?.props.players;
    expect(inViewer()).toBeDefined();
    // 切札が0枚になっても欄が残るように、対戦の画面も再生の画面も、切札のある形式だと盤面に伝える（#752）
    const boards = s.root.findAllByType(TableBoard);
    expect(boards).toHaveLength(2); // 対戦の画面と、再生の画面（#740）
    expect(boards.map((b) => b.props.hasTrumpZone)).toEqual(boards.map(() => true));
    const last = viewer.findAll((n) => n.type === "input" && n.props.type === "range")[0];
    const goTo = (index: number) => s.call(() => last.props.onChange({ target: { value: String(index) } }));
    // 何番目を選んだかは、選んだ人の視点だけに出す（番号は、相手の伏せた札や手札の数で変わる）
    const chosen: string[] = [];
    for (const index of [1, 2]) {
      await goTo(index);
      for (const name of ["Player A", "Player B"]) {
        await s.call(() => viewer.findAll((n) => n.type === "button" && textOf(n) === `${name} 視点`)[0].props.onClick());
        const text = textOf(viewer);
        const [, chooser] = /Seq #\d+(Player [AB])/.exec(text)!;
        const isShown = [/選択パターン: #\d/, /(革命|要塞)（[♠♣]/].map((shown) => shown.test(text));
        expect(isShown).toEqual(chooser === name ? [true, true] : [false, false]);
        if (index === 1) {
          expect(textOf(viewer.findByType(GameStatusBar))).toContain("始める前"); // 再生でも、始まる前だと分かる
          chosen.push(chooser);
        }
      }
    }
    expect(chosen).toHaveLength(2);
    await s.call(() => viewer.findAll((n) => n.type === "button" && textOf(n) === "Player A 視点")[0].props.onClick());
    await goTo(last.props.max);
    expect(inViewer()).toEqual(live);
    // 再生の卓にも、対戦の卓と同じ中身を渡している。札を置き直すのは視点を替えたときだけで、手を進めただけでは置き直さない（#740）
    const drawn = (board: any) => ["top", "bottom", "hasTrumpZone", "allPlayersFog", "requests", "waitingRequest", "battleRelationMap"].map((name) => [name, board.props[name]]);
    const { top, bottom } = boards[0].props;
    const seeAs = (name: string) => s.call(() => viewer.findAll((n) => n.type === "button" && textOf(n) === `${name} 視点`)[0].props.onClick());
    await seeAs(bottom.name);
    const replayed = viewer.findByType(TableBoard);
    expect(drawn(replayed)).toEqual(drawn(boards[0]));
    await goTo(1);
    await goTo(last.props.max);
    expect(viewer.findByType(TableBoard) === replayed).toBe(true);
    await seeAs(top.name);
    expect(viewer.findByType(TableBoard) === replayed).toBe(false);
    expect(viewer.findByType(TableBoard).props.bottom.name).toBe(top.name);
    // 誘発したものの処理を待っているリクエストを、対戦の画面と再生の画面の両方で、ステージの部品に渡している（中身は waitingRequest.test.tsx）
    expect([...s.root.findAllByType(TableBoard), ...viewer.findAllByType(StagePanel)].map((n) => "waitingRequest" in n.props)).toEqual([true, true]);
    // 見た目を一覧にしても、対戦の画面から同じものを渡している（スマートフォンも、この一覧）
    await s.call(() => (s.root.findByType(MobileHeaderMenu).props as any).onSelectBoardStyle("list"));
    expect(s.root.findAllByType(PlayerBoard).map((b) => b.props.hasTrumpZone)).toEqual([true, true, true, true]);
    expect(s.root.findAllByType(StagePanel).map((n) => "waitingRequest" in n.props)).toEqual([true, true]);
    expect(textOf(viewer)).toMatch(/FOCUS:\s*Player [AB]/);
  });
});
