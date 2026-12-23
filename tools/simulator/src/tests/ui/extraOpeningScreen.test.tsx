/**
 * マスター＋エクストラを、画面から始めて1ターン目に入るまで（#734 段2の順4・7・9）。
 * 切札は、両者が違う組を選べるように、試験用の表切札を定義として足してある（`moreTrumps.ts`）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { MobileHeaderMenu } from "../../ui/game/MobileHeaderMenu";
import { PassAndPlayOverlay } from "../../ui/game/PassAndPlayOverlay";
import { StagePanel } from "../../ui/game/StagePanel";
import { ReplayViewerModal } from "../../ui/replay/ReplayViewerModal";
import { MatchSetupScreen } from "../../ui/playtest/MatchSetupScreen";
import { idsIn } from "../decision/hiddenIdLeak";
import { openPlaytest, textOf, useMoreTrumpsOnScreen } from "../fixtures/extraOpening/playtestScreen";

useMoreTrumpsOnScreen();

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
    /** 対戦の中の、両者の札の全部（画面の部品に渡っている値から読む） */
    players: () => root.findAll((node) => node.props.players?.p2?.life)[0].props.players,
  };
  return api;
}
type Screen = Awaited<ReturnType<typeof open>>;

const PICKS: Record<"p1" | "p2", { trump: [string, string]; scenario: string[]; rare: string }> = {
  p1: { trump: ["♠A", "♥2"], scenario: ["♦K", "♦7", "♥8"], rare: "Joker" },
  p2: { trump: ["♣9", "♦3"], scenario: ["♣K", "♣7", "♠8"], rare: "Joker" },
};
/** 表にする切札と、伏せたままにする切札 */
const OPENED = { p1: "革命", p2: "要塞" };
const SECRET = {
  p1: { id: "p1-c-H2", name: "こだま", suit: "H", rank: "2", label: /♥\s*2(?!\d)|\bH[-.]?2\b/ },
  p2: { id: "p2-c-D3", name: "いなずま", suit: "D", rank: "3", label: /♦\s*3(?!\d)|\bD[-.]?3\b/ },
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
  const s = await open("?preview=mast", isDesktop);
  await s.call(() => s.setup().onSelectEnvironment("official:mast-extra"));
  await s.call(() => s.setup().onSelectMatchMode(mode));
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
    const p1 = s.players().p1;
    if ((p1.field.find((u: any) => u.unitId.startsWith("soldier"))!.face === "up") === (first === "p1")) return seed;
  }
  throw new Error("種が見つからない");
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("画面から始めて、1ターン目に入る", () => {
  it("?preview= を付けない画面には、エクストラも切札の欄も出ない", async () => {
    const s = await open("");
    expect(s.setup().environmentOptions.map((o: any) => o.id)).not.toContain("official:mast-extra");
    for (const { id } of s.setup().environmentOptions) {
      await s.call(() => s.setup().onSelectEnvironment(id));
      expect(s.screen()).not.toMatch(/切札|trump/i);
    }
  });

  it("選べる切札は、フレームにある表切札だけ。選び終わるまで始められず、理由が出る。先に選んだ札は、後の欄で選べない", async () => {
    const s = await open("?preview=mast");
    await s.call(() => s.setup().onSelectEnvironment("official:mast-extra"));
    expect(s.candidates("trump").sort()).toEqual(["♠A", "♣9", "♥2", "♦3", "♣4", "♠5"].sort());
    expect(s.canStart()).toBe(false);
    expect(textOf(s.root.findByProps({ "data-testid": "setup-warning-text" }))).toMatch(/切札の選択を完了してください/);
    // 公式の順：切札 → 手札 → レアカード
    expect([s.candidates("scenario"), s.candidates("rare")]).toEqual([[], []]);
    await s.pick("trump", "♠A");
    await s.pick("trump", "♥2");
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
          // 「♥2」という表記は、同じ札が自分に見えているときだけは、出ていてよい
          const labelLeaks = !canSee(s.players(), holder, SECRET[foe]) && SECRET[foe].label.test(text);
          if (labelLeaks || text.includes(SECRET[foe].name) || idsIn(text, [SECRET[foe].id]).length > 0) seen.push(`${where}: ${holder} の画面に ${foe} の伏せた切札`);
          return text;
        };
        await s.handOver();
        // 先攻：相手（後攻）はまだ何も表にしていない
        expect(s.options().map(textOf).join()).toContain(OPENED[first]);
        expect(check(first, "先攻の選択")).not.toContain(OPENED[second]);
        await s.openTrump(OPENED[first]);
        await s.handOver();
        // 後攻：先攻が表にした兵士と切札が見える
        expect(canSee(s.players(), second, SECRET[first])).toBe(false); // 表記まで調べられる場面になっている
        const text = check(second, "後攻の選択");
        const opponent = textOf(s.root.findByProps({ "data-testid": "setup-selection-opponent" }));
        expect(opponent).toContain(OPENED[first]);
        const soldier = s.players()[first].field.find((u: any) => u.unitId.startsWith("soldier"));
        expect(opponent).toContain(soldier.cards[0].rank);
        expect(text).toContain("後攻");
        // 対戦の履歴にも、先攻の兵士と切札の両方が出る
        const name = first === "p1" ? "Player A" : "Player B";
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
        await s.handOver();
        // 1ターン目
        check(first, "1ターン目");
        expect(s.options()).toHaveLength(0);
        for (const seat of ["p1", "p2"] as const) expect(s.players()[seat].trumps.map((u: any) => u.face)).toEqual(["up", "down"]);
        expect(s.players()[first].hand).toHaveLength(8);
        expect(seen).toEqual([]);
      });
    }
  }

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
    expect([params.get("env"), params.get("tr1"), params.get("tr2")]).toEqual(["official:mast-extra", "S.A.0,H.2.0", "C.9.0,D.3.0"]);
    expect(url).not.toMatch(/D\.7|H\.8|S\.8|C\.7/);
    expect(params.get("preview")).toBe("mast"); // ないと、開いた人の画面に形式が出ない

    const opened = await open(`?${params}`);
    expect(opened.setup().confirmedTrumpSelections).toMatchObject({
      p1: [{ suit: "S", rank: "A" }, { suit: "H", rank: "2" }], p2: [{ suit: "C", rank: "9" }, { suit: "D", rank: "3" }],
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
    const last = viewer.findAll((n) => n.type === "input" && n.props.type === "range")[0];
    await s.call(() => last.props.onChange({ target: { value: String(last.props.max) } }));
    expect(inViewer()).toEqual(live);
    // 誘発したものの処理を待っているリクエストを、対戦の画面と再生の画面の両方で、ステージの部品に渡している（中身は waitingRequest.test.tsx）
    expect(s.root.findAllByType(StagePanel).map((n) => "waitingRequest" in n.props)).toEqual([true, true]);
    expect(textOf(viewer)).toMatch(/FOCUS:\s*Player [AB]/);
  });
});
