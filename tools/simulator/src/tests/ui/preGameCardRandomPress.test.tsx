/**
 * 対戦の前に札を選ぶ画面で、どの順でボタンを押しても、相手の選んだ札が出ないこと（#734）。
 *
 * 札の名前を探すのではなく、同じ順で押す画面を3つ並べて比べる。
 * - 基準
 * - A が選ぶ札だけが違う画面：A 以外が見る場面で、基準と1文字も違わなければ、A の札は出ていない
 * - B が選ぶ札だけが違う画面：B 以外が見る場面で、同じように調べる
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { MobileHeaderMenu } from "../../ui/game/MobileHeaderMenu";
import { MatchSetupScreen } from "../../ui/playtest/MatchSetupScreen";
import { ScenarioBuilderModal } from "../../ui/scenario/ScenarioBuilderModal";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { extraFrame } from "../fixtures/extraOpening/extraMatch";
import { buildPlaytestShareUrl } from "../../ui/playtest/PlaytestShareUrl";
import { Node, openPlaytest, passTime, textOf, useStoppedClock } from "../fixtures/extraOpening/playtestScreen";

useStoppedClock();

type World = Awaited<ReturnType<typeof openPlaytest>>;
type Phase = "A" | "B" | "渡す画面" | "選ぶ欄なし" | "AI";

const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const setup = (w: World) => w.root.findByType(MatchSetupScreen);
const builder = (w: World) => w.root.findByType(ScenarioBuilderModal);
const isBuilderOpen = (w: World) => builder(w).props.isOpen;
/** 手前にある画面。初期盤面設定にも、レアカードを選ぶ同じ欄がある */
const front = (w: World) => (isBuilderOpen(w) ? builder(w) : setup(w));
const buttons = (w: World, match: (id: string, node: Node) => boolean) =>
  front(w).findAll((n) => n.type === "button" && match(n.props["data-testid"] ?? "", n));
const phaseOf = (w: World): Phase => {
  const text = textOf(front(w));
  if (buttons(w, (id) => id.startsWith("proceed-p2")).length > 0) return "渡す画面";
  return (text.match(/Player (A|B): [^"]+?選択 \(\d/)?.[1] as Phase) ?? (/選択 \(Player\)/.test(text) ? "AI" : "選ぶ欄なし");
};

const ENVIRONMENTS = ["official:mast-extra", "official:mast-extra", "official:pro-rarePack", "official:mast-strategy"];

const card = (suit: string, rank: string) => ({ suit, rank, occurrence: 0 }) as any;
/** 始めの形。prefilled があれば、その札の入った共有 URL を開いて始める。B と、A・B の札だけが違うもの */
const trumps = (x: any[]) => ({ trumpSelections: x }) as any, rares = (x: any) => ({ rareCardSelections: [x] }) as any;
const STARTS: { environment: string; a: [any, any]; b: [any, any] }[] = [
  { environment: "official:mast-extra", a: [{}, {}], b: [{}, {}] },
  { environment: "official:mast-extra", a: [rares(card("C", "8")), rares(card("H", "J"))], b: [rares(card("D", "K")), rares(card("S", "6"))] },
  { environment: "official:mast-extra", a: [trumps([card("S", "A"), card("S", "4")]), trumps([card("D", "A"), card("S", "5")])], b: [trumps([card("C", "9"), card("D", "5")]), trumps([card("S", "5"), card("S", "4")])] },
];
const urlFor = ({ environment, a, b }: (typeof STARTS)[number], index: number) => {
  const [p1, p2] = [a[index === 1 ? 1 : 0], b[index === 2 ? 1 : 0]];
  const fields = Object.keys(p1);
  if (fields.length === 0) return "?preview=mast";
  const selections = Object.fromEntries(fields.map((f) => [f, { p1: p1[f], p2: p2[f] }]));
  const url = buildPlaytestShareUrl("https://example.test/playtest/?preview=mast", { environmentId: environment, mode: "humanVsHuman", seedInput: "7", ...selections } as any, loadRegulationCatalogForBrowser());
  return new URL(url).search;
};

/** 押し方。world ごとに同じことをする。押せないときは何もしない */
const PRESSES: Record<string, { weight: number; press: (w: World, dice: number, cards: number) => Promise<unknown> | undefined }> = {
  選ぶ: {
    weight: 12,
    press: (w, _dice, cards) => {
      const free = buttons(w, (id, n) => id.endsWith("-candidate-card") && !n.props.disabled && !n.props.className.includes("ring-offset-1"));
      return free.length > 0 ? w.press(free[Math.floor(cards * free.length)], "札") : undefined;
    },
  },
  選んだ札を外す: {
    weight: 1,
    press: (w) => {
      const [chosen] = buttons(w, (id, n) => id.endsWith("-candidate-card") && n.props.className.includes("ring-offset-1"));
      return chosen && w.press(chosen, "選んだ札");
    },
  },
  確定する: { weight: 9, press: (w) => first(w, (id) => id.startsWith("confirm-")) },
  受け取る: { weight: 9, press: (w) => first(w, (id) => id.startsWith("proceed-p2")) },
  やり直す: { weight: 0.7, press: (w, dice) => first(w, (id) => id.startsWith("reset-"), dice) },
  "Human vs Human": { weight: 0.7, press: (w) => mode(w, "Human vs Human") },
  "Human vs AI": { weight: 0.3, press: (w) => mode(w, "Human vs AI") },
  形式: { weight: 0.5, press: (w, dice) => isBuilderOpen(w) ? undefined : w.call(() => (setup(w).props as any).onSelectEnvironment(ENVIRONMENTS[Math.floor(dice * ENVIRONMENTS.length)])) },
  共有する: { weight: 0.7, press: (w) => w.call(() => (w.root.findAllByType(MobileHeaderMenu)[0]?.props ?? (setup(w).props as any)).onCopyShareUrl()) },
  初期盤面設定を開く: { weight: 0.7, press: (w) => w.call(() => (setup(w).props as any).onOpenScenarioBuilder()) },
  初期盤面を共有する: {
    weight: 1.5,
    press: (w) => {
      if (!isBuilderOpen(w)) return undefined;
      const [button] = builder(w).findAll((n) => n.type === "button" && /この初期盤面を共有/.test(textOf(n)));
      return button && !button.props.disabled ? w.press(button, "この初期盤面を共有") : undefined;
    },
  },
  初期盤面設定を閉じる: { weight: 4, press: (w) => (isBuilderOpen(w) ? w.call(() => builder(w).props.onClose()) : undefined) },
};
const first = (w: World, match: (id: string) => boolean, dice = 0) => {
  const found = buttons(w, (id, n) => match(id) && !n.props.disabled);
  return found.length > 0 ? w.press(found[Math.floor(dice * found.length)], "ボタン") : undefined;
};
const mode = (w: World, text: string) => isBuilderOpen(w) ? undefined : w.press(setup(w).findAll((n) => n.type === "button" && textOf(n).includes(text))[0], text);

/** 始めに違う所と、その前の札の名前 */
const firstDifference = (a: string, b: string) => {
  const [x, y] = [a.split("\n"), b.split("\n")];
  const at = x.findIndex((line, i) => line !== y[i]);
  const near = x.slice(0, at).reverse().find((line) => /^(aria-label|data-testid)=/.test(line));
  return `${near} の近く: ${x[at]?.slice(-100)} ≠ ${y[at]?.slice(-100)}`;
};

/**
 * 初期盤面設定の中の、比べないもの（初期盤面設定は、両者の盤面を並べて書く画面で、直すのは別の作業）。
 * - 対戦の ID：選んだ札から計算した番号が付く。札の名前は読めない
 * - 札の重なりの知らせ：手で書いた盤面と、中で選んだレアカードが重なると、その札の名前が出る
 */
const comparable = (screen: string) =>
  screen.replace(/match-scenario-[\w-]+/g, "対戦の ID").replace(/DUPLICATE_CARD[\s\S]*?割り当てられています。/g, "");

/** でたらめに押し続けて、見つかった漏れを返す */
async function pressRandomly(seed: number, presses: number) {
  const next = random(seed);
  const open = async (search: string) => {
    const w = await openPlaytest(search);
    if (search === "?preview=mast") {
      await w.call(() => (setup(w).props as any).onSelectEnvironment("official:mast-extra"));
      await w.call(() => (setup(w).props as any).onSelectMatchMode("humanVsHuman"));
      await w.call(() => (setup(w).props as any).onSeedModeChange("manual"));
      await w.call(() => (setup(w).props as any).onSeedInputChange("7"));
    }
    return w;
  };
  let worlds: World[] = [];
  for (const index of [0, 1, 2]) worlds.push(await open(urlFor(STARTS[seed % STARTS.length], index)));
  const leaks: string[] = [];
  const visited: Record<string, number> = {};
  const trail: string[] = [];
  let phase: Phase = "A";
  /** 今、画面を見ている人 */
  let viewers = "A";
  const names = Object.keys(PRESSES);
  const total = names.reduce((sum, name) => sum + PRESSES[name].weight, 0);

  for (let i = 0; i < presses && leaks.length === 0; i++) {
    const [dice, cards, otherCards, reopen] = [next(), next(), next(), next()];
    let pick = next() * total;
    const name = names.find((n) => (pick -= PRESSES[n].weight) <= 0) ?? names[0];
    // 共有 URL を開き直す
    const reopened = reopen < 0.04 && worlds.every((w) => w.lastUrl());
    if (reopened) {
      const urls = worlds.map((w) => new URL(w.lastUrl()!).search);
      worlds.forEach((w) => w.close());
      worlds = [];
      for (const url of urls) worlds.push(await open(url));
    } else {
      for (const [index, w] of worlds.entries()) {
        const differs = (index === 1 && phase === "A") || (index === 2 && phase === "B");
        await PRESSES[name].press(w, dice, differs ? otherCards : cards);
      }
    }
    await passTime(700); // 知らせが消えるのは、どの画面も同じとき
    trail.push(reopened ? "共有 URL を開く" : name);
    const phases = worlds.map(phaseOf);
    expect(new Set(phases).size, `${seed}: ${trail.join(" → ")}: ${phases}`).toBe(1);
    // 渡す画面を通らずに番が替わったら、前から見ていた人も、その画面を見る。
    // 共有 URL は、Player A が開いたことにする（URL そのものに、切札とレアカードが読める形で入っている）
    const before = reopened ? "A" : phase === "渡す画面" && name === "受け取る" ? "" : viewers;
    phase = phases[0];
    if (phase === "A" || phase === "B") viewers = phase;
    else if (!(phase === "選ぶ欄なし" && isBuilderOpen(worlds[0]))) viewers = "AB"; // 初期盤面設定を開いただけなら、見る人は変わらない
    const seenBy = before + viewers;
    visited[phase] = (visited[phase] ?? 0) + 1;
    if (isBuilderOpen(worlds[0])) visited["初期盤面設定"] = (visited["初期盤面設定"] ?? 0) + 1;

    const [base, otherA, otherB] = worlds.map((w) => comparable(w.screen()));
    const report = (owner: string, other: string) =>
      base !== other && leaks.push(`種${seed} ${phase}（${before}→${viewers}）に ${owner} の札: ${trail.slice(-8).join(" → ")}: ${firstDifference(base, other)}`);
    if (seenBy.includes("B")) report("A", otherA);
    if (seenBy.includes("A")) report("B", otherB);
  }
  worlds.forEach((w) => w.close());
  return { leaks, visited };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("対戦の前に札を選ぶ画面で、でたらめにボタンを押す", () => {
  // いつも動かすのは、直しを1つずつ外したときに、漏れを見つけた種（7・82：usePreGameCardSetup の key、80：同じ所で、切札が先に入っているとき、16・49：対戦設定に見せる札、
  // 38・39：初期盤面設定を開いたときの作り直し）。たくさん押すときは RANDOM_PRESS_WALKS=300 のように回数を渡す
  const walks = Number(process.env.RANDOM_PRESS_WALKS ?? 0);
  const seeds = walks > 0 ? Array.from({ length: walks }, (_, i) => i + 1) : [7, 16, 38, 39, 49, 80, 82];
  const PRESS_COUNT = 60;
  it(`${seeds.length} 回、${PRESS_COUNT} 個ずつ押しても、相手の選んだ札（切札を含む）は、相手の見る画面に出ない`, async () => {
    const leaks: string[] = [];
    const visited: Record<string, number> = {};
    // フレームの切札が、全部選べる（足りないと、違う札を選べず、調べたことにならない）
    const trumps = extraFrame.components!.filter((id) => id.startsWith("trump.") && id !== "trump.secretTrump");
    expect(trumps.length).toBeGreaterThanOrEqual(28);
    const trial = await openPlaytest("?preview=mast");
    await trial.call(() => (setup(trial).props as any).onSelectEnvironment("official:mast-extra"));
    expect(buttons(trial, (id, n) => id === "trump-candidate-card" && !n.props.disabled)).toHaveLength(trumps.length);
    trial.close();

    for (const seed of seeds) {
      const walk = await pressRandomly(seed, PRESS_COUNT);
      leaks.push(...walk.leaks);
      for (const [name, n] of Object.entries(walk.visited)) visited[name] = (visited[name] ?? 0) + n;
    }
    if (walks > 0) console.log("VISITED", JSON.stringify(visited), "LEAKS", leaks.length, "\n" + leaks.join("\n"));
    expect(leaks).toEqual([]);
    // どの場面も通っている
    for (const name of ["A", "B", "渡す画面", "選ぶ欄なし", "初期盤面設定"]) expect(visited[name], name).toBeGreaterThan(0);
  }, 600_000);
});
