import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScenarioDefinitionV1, ScenarioPlayerV1 } from "../../domain/scenario/ScenarioTypes";
import { RegulationRulePackageSelector } from "../../engine/regulation/RegulationRulePackageSelector";
import { MatchSetupScreen } from "../../ui/playtest/MatchSetupScreen";
import { encodeScenarioDefinitionV1ToUrlParam } from "../../ui/scenario/ScenarioShareUrl";
import { openPlaytest, textOf } from "./playtestScreen";

type Screen = Awaited<ReturnType<typeof openPlaytest>>;

/** 初期盤面設定の中に見えているもの全部。文のほか、title や data-* も入る */
function visible(node: TestRenderer.ReactTestInstance): string {
  const own = Object.entries(node.props).filter(([, v]) => typeof v === "string").map(([k, v]) => `${k}=${v}`);
  return [...own, ...node.children.map((child) => (typeof child === "string" ? child : visible(child)))].join(" ");
}
const inModal = (screen: Screen) =>
  screen.modal().findAll((n) => typeof n.type === "string", { deep: false }).map(visible).join(" ");
/** 初期盤面設定の中のボタンを押す */
const press = (screen: Screen, name: string) => screen.press(name, screen.modal());
const setup = (screen: Screen) => screen.root.findByType(MatchSetupScreen);
const openBuilder = (screen: Screen) => act(async () => setup(screen).props.onOpenScenarioBuilder());
const chooseMode = (screen: Screen, value: string) =>
  act(async () => screen.modal().findAllByProps({ name: "scenarioMatchMode", value })[0].props.onChange());

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("始められない形式を選んだまま、初期盤面設定を開いたとき (#734)", () => {
  const breakRegulation = (id: string) => {
    const select = RegulationRulePackageSelector.selectRulePackage.bind(RegulationRulePackageSelector);
    vi.spyOn(RegulationRulePackageSelector, "selectRulePackage").mockImplementation((full, format, regulation, frame) =>
      select(full, format, regulation, regulation?.id === id ? { ...frame!, actions: ["action.missing"] } : frame)
    );
  };
  const startButton = (screen: Screen) => screen.modal().findAll((n) => n.type === "button" && textOf(n) === "初期盤面で対戦開始")[0];
  const chooseRegulation = (screen: Screen, value: string) =>
    act(async () => screen.modal().findAllByType("select")[0].props.onChange({ target: { value } }));

  it("画面は残り、わけを出して、始めるボタンは押せない。ほかの形式に替えれば始められる", async () => {
    breakRegulation("mast-strategy");
    const screen = await openPlaytest("https://example.test/playtest/");
    await act(async () => setup(screen).props.onSelectEnvironment("official:mast-strategy"));
    await openBuilder(screen);

    const alert = textOf(screen.modal().findByProps({ role: "alert" }));
    expect(alert).toContain("「マスター + ストラテジー」は、必要な定義がそろっていないため始められません。ほかの対戦環境を選んでください。");
    expect(alert).toContain("action.missing");
    expect(startButton(screen).props.disabled).toBe(true);
    // どのタブを開いても落ちない
    for (const tab of ["Player A (P1)", "Player B (P2)", "基本設定・共有"]) await press(screen, tab);

    await chooseRegulation(screen, "official:pro-rarePack");
    expect(screen.modal().findAllByProps({ role: "alert" })).toHaveLength(0);
    expect(startButton(screen).props.disabled).toBe(false);
    // 開いたまま、始められない形式に替えても、同じ
    await chooseRegulation(screen, "official:mast-strategy");
    expect(textOf(screen.modal().findByProps({ role: "alert" }))).toContain("action.missing");
    screen.unmount();
  });
});

describe("人どうしで選んだレアカードは、初期盤面設定の P1・P2 のタブに出ない (#734)", () => {
  const SETTINGS = "基本設定・共有";
  const RARE = /[♠S][^ ,/]?[AK]\b/;
  const summary = (screen: Screen) => textOf(screen.modal().findByProps({ "data-testid": "scenario-builder-tab-rare-summary" }));
  /** 選び終わっていないときは、タブの名前に「!」が付く */
  const toSettings = async (screen: Screen) => {
    const [tab] = screen.modal().findAll((n) => n.type === "button" && textOf(n).startsWith(SETTINGS));
    await act(async () => tab.props.onClick());
  };
  const tabs = async (screen: Screen) => {
    const seen: string[] = [];
    for (const tab of ["Player A (P1)", "Player B (P2)"]) {
      await press(screen, tab);
      seen.push(summary(screen));
    }
    await toSettings(screen);
    return [...seen, inModal(screen)];
  };
  /** 人どうしで、A が ♠A、B が ♠K を選ぶ */
  const pickBoth = async (screen: Screen, within = screen.root, [a, b] = ["♠A", "♠K"]) => {
    await screen.pick(a, within);
    await screen.press("confirm-rare-button", within);
    await screen.press("proceed-p2-button", within);
    await screen.pick(b, within);
    await screen.press("confirm-rare-button", within);
  };
  const openRarePack = async () => {
    const screen = await openPlaytest("https://example.test/playtest/");
    await act(async () => setup(screen).props.onSelectEnvironment("official:pro-rarePack"));
    return screen;
  };

  it("対戦設定で2人が選んでから開いたとき。モードを替えても、閉じて開き直しても出ない", async () => {
    const screen = await openRarePack();
    await pickBoth(screen);
    await openBuilder(screen);
    expect(screen.modal().props.initialRareCardSelections).toEqual({
      p1: [{ suit: "S", rank: "A", occurrence: 0 }],
      p2: [{ suit: "S", rank: "K", occurrence: 0 }],
    });
    const check = async () => {
      for (const text of await tabs(screen)) expect(text).not.toMatch(RARE);
      await press(screen, "Player A (P1)");
      expect(summary(screen)).toContain("P1: 選択済み / P2: 選択済み");
      await toSettings(screen);
    };
    await check();
    await chooseMode(screen, "humanVsAi");
    await check();
    // 共有すると、選んだ札とモードが後ろの画面に渡り、開き直したときに戻ってくる
    await press(screen, "この初期盤面を共有");
    await screen.closeModal();
    await openBuilder(screen);
    expect(screen.modal().props.initialMode).toBe("humanVsAi");
    await check();
    screen.unmount();
  });

  const chooseEnvironment = (screen: Screen, value: string) =>
    act(async () => screen.modal().findAllByType("select")[0].props.onChange({ target: { value } }));

  it.each([
    ["選択をやり直してから", (screen: Screen) => press(screen, "reset-rare-button")],
    ["レアカードのない形式に替えてから", (screen: Screen) => chooseEnvironment(screen, "official:light-pack")],
  ])("人対 AI に替えて共有し、%s閉じて、開き直したとき", async (_, clear) => {
    const screen = await openRarePack();
    await pickBoth(screen);
    await openBuilder(screen);
    await chooseMode(screen, "humanVsAi");
    await press(screen, "この初期盤面を共有");
    await clear(screen);
    await screen.closeModal();
    await openBuilder(screen);
    expect(screen.modal().props.initialRareCardSelections.p2).toEqual([{ suit: "S", rank: "K", occurrence: 0 }]);
    for (const text of await tabs(screen)) expect(text).not.toMatch(RARE);
    await press(screen, "Player A (P1)");
    expect(summary(screen)).toContain("P1: 選択済み / P2: 選択済み");
    screen.unmount();
  });

  it.each(Array.from({ length: 24 }, (_, n) => n + 1))("でたらめに操作しても、人どうしで選んだ札だけが違う2つの画面は、同じに見える（%i）", async (seed) => {
    const OPERATIONS: ((screen: Screen) => Promise<unknown>)[] = [
      (s) => chooseMode(s, "humanVsAi"),
      (s) => chooseMode(s, "humanVsHuman"),
      (s) => press(s, "この初期盤面を共有"),
      (s) => press(s, "reset-rare-button"),
      (s) => chooseEnvironment(s, "official:light-pack"),
      (s) => chooseEnvironment(s, "official:pro-rarePack"),
      (s) => chooseEnvironment(s, "official:standard-rarePack"),
      async (s) => { await s.closeModal(); await openBuilder(s); },
      // 選び直しの途中なら、1枚選んで確定する（人どうしなら、画面を渡す所まで）
      async (s) => { await s.pick("♥5", s.modal()); await press(s, "confirm-rare-button"); },
      (s) => press(s, "proceed-p2-button"),
      (s) => press(s, "Player A (P1)"),
      (s) => press(s, "Player B (P2)"),
      toSettings,
      toSettings,
    ];
    // 比べるのは、設定のタブと、P1・P2 のタブの帯。共有すると P1・P2 のタブに並ぶ、自動で補った札は、レアカードを除いて
    // 決まるので違ってよい。それで変わる検証の欄（試合の番号、重なった札の場所）も比べない（重なりの文は、下の別の試験で見る）
    const look = (screen: Screen) => {
      const all = inModal(screen).replace(/バリデーション[^]*?キャンセル/, "");
      if (!all.includes("カード / ユニット追加")) return all;
      return screen.modal().findAllByProps({ "data-testid": "scenario-builder-tab-rare-summary" }).map(textOf).join();
    };
    const run = async (cards: [string, string]) => {
      const screen = await openRarePack();
      await pickBoth(screen, screen.root, cards);
      await openBuilder(screen);
      const looks = [look(screen)];
      let x = seed * 7919;
      for (let n = 0; n < 60; n++) {
        x = (Math.imul(x, 1103515245) + 12345) >>> 0;
        const index = (x >>> 8) % OPERATIONS.length;
        // 今は押せないものは、飛ばす
        const done = await OPERATIONS[index](screen).then(() => "", (error) => `（押せない：${error.message}）`);
        looks.push(`${index} ${done}\n${look(screen)}`);
      }
      screen.unmount();
      return looks;
    };
    const [first, second] = [await run(["♠A", "♠K"]), await run(["♦7", "♣8"])];
    second.forEach((text, n) => expect(text, `${n}番目の操作の後`).toBe(first[n]));
  });

  it("初期盤面設定の中で、画面を渡して選び直したとき", async () => {
    const screen = await openRarePack();
    await openBuilder(screen);
    await press(screen, "reset-rare-button");
    await pickBoth(screen, screen.modal());
    for (const text of await tabs(screen)) expect(text).not.toMatch(RARE);
    screen.unmount();
  });

  it("人対 AI で自分が選んだ札は見える。そのまま人どうしに替えると、相手にも見える画面なので出さない", async () => {
    const screen = await openRarePack();
    await act(async () => setup(screen).props.onSelectMatchMode("humanVsAi"));
    await openBuilder(screen);
    await press(screen, "reset-rare-button");
    await screen.pick("♠A", screen.modal());
    await press(screen, "confirm-rare-button");
    await press(screen, "Player A (P1)");
    expect(summary(screen)).toContain("P1: ♠A / P2: 未選択");
    await toSettings(screen);
    await chooseMode(screen, "humanVsHuman");
    for (const text of await tabs(screen)) expect(text).not.toMatch(RARE);
    screen.unmount();
  });

  /** 下の検証の欄に出ている文 */
  const validation = (screen: Screen) => {
    const texts = screen.modal().findAllByType("li").map(textOf);
    return texts.filter((text) => text.startsWith("["));
  };
  /** カードを選ぶ欄で札を選び、ボタンを押す */
  const add = async (screen: Screen, card: { suit: string; rank: string }, button = "+ 手札に追加") => {
    // 欄の順は、対戦レギュレーション、スート、ランク
    for (const [index, value] of [[1, card.suit], [2, card.rank]] as const) {
      await act(async () => screen.modal().findAllByType("select")[index].props.onChange({ target: { value } }));
    }
    await press(screen, button);
  };

  it.each([
    ["対戦設定で選んだとき", async (screen: Screen) => { await pickBoth(screen); await openBuilder(screen); }],
    ["初期盤面設定の中で選んだとき", async (screen: Screen) => {
      await openBuilder(screen);
      await press(screen, "reset-rare-button");
      await pickBoth(screen, screen.modal());
    }],
  ])("置いた札が重なったときのエラーにも、選んだレアカードの名前や、どの札かは出ない（%s）", async (_, choose) => {
    const screen = await openRarePack();
    await choose(screen);
    // B のレアカードは ♠K。手札・場・墓地の、どこで重なっても、同じ文だけが出る
    for (const button of ["+ 手札に追加", "+ フィールドにユニット配置", "+ 墓地に追加"]) {
      await press(screen, "Player B (P2)");
      await add(screen, { suit: "H", rank: "2" }, button);
      await add(screen, { suit: "S", rank: "K" }, button);
      expect(validation(screen)).toEqual([
        "[DUPLICATE_CARD] players.p2: 置いた札が、対戦の前に選んだレアカードと重なっています。置いた札を替えるか、レアカードを選び直してください。",
      ]);
      // 外せば、また始められる
      for (let n = 0; n < 2; n++) {
        const remove = screen.modal().findAll((node) => node.type === "button" && /^(×|削除)$/.test(textOf(node)));
        await act(async () => remove[0].props.onClick());
      }
      expect(validation(screen)).toEqual([]);
    }
    screen.unmount();
  });

  it("自分で同じ札を2か所に置いたときと、既定のレアカードと重なったときは、前と同じ文が出る", async () => {
    const screen = await openRarePack();
    await pickBoth(screen);
    await openBuilder(screen);
    await press(screen, "Player B (P2)");
    await add(screen, { suit: "H", rank: "2" });
    await add(screen, { suit: "H", rank: "2" }, "+ 墓地に追加");
    expect(validation(screen)).toEqual([
      '[DUPLICATE_CARD] players.p2.grave[0]: カード "H2" の全物理カード (1枚) は同一プレイヤー内で既に割り当てられています。',
    ]);
    screen.unmount();

    const byDefault = await openRarePack();
    await openBuilder(byDefault);
    await press(byDefault, "Player A (P1)");
    for (let n = 0; n < 2; n++) await add(byDefault, { suit: "J", rank: "Joker" });
    expect(validation(byDefault).join()).toContain('カード "JJoker" の全物理カード (2枚) は同一プレイヤー内で既に割り当てられています。');
    byDefault.unmount();
  });

  it("だれも選んでいないときの既定の札は、前と同じように出る", async () => {
    const screen = await openRarePack();
    await openBuilder(screen);
    await press(screen, "Player A (P1)");
    expect(summary(screen)).toContain("P1: ★Joker / P2: ★Joker");
    // 共有して開き直しても、選んだことにはならない
    await toSettings(screen);
    await press(screen, "この初期盤面を共有");
    await screen.closeModal();
    await openBuilder(screen);
    await press(screen, "Player A (P1)");
    expect(summary(screen)).toContain("P1: ★Joker / P2: ★Joker");
    screen.unmount();
  });

  it("この画面で自分が置いた札は、どちらのプレイヤーの分も見える", async () => {
    const screen = await openRarePack();
    await openBuilder(screen);
    for (const tab of ["Player A (P1)", "Player B (P2)"]) {
      await press(screen, tab);
      await press(screen, "+ 手札に追加");
      expect(textOf(screen.modal())).toContain("手札 (Hand: 1枚)");
    }
    screen.unmount();
  });
});

describe("その形式にない置き場の設定は、使わないことを知らせる (#734)", () => {
  const card = (suit: "S" | "H", rank: string) => ({ suit, rank });
  const open = (environmentId: string, p1: ScenarioPlayerV1, p2: ScenarioPlayerV1 = {}) => {
    const definition: ScenarioDefinitionV1 = {
      version: 1, environmentId, seed: 7, turnPlayer: "p1", chancePlayer: "p1", players: { p1, p2 },
    };
    return openPlaytest(`https://example.test/playtest/?preview=all&scenario=${encodeScenarioDefinitionV1ToUrlParam(definition)}`);
  };
  const notices = (screen: Screen) => screen.modal().findAllByProps({ "data-testid": "scenario-unused-zones" }).map(textOf);
  const chooseRegulation = (screen: Screen, value: string) =>
    act(async () => screen.modal().findAllByType("select")[0].props.onChange({ target: { value } }));
  const TRUMPS = { trumps: [{ card: card("S", "A"), face: "down" as const }] };
  const sentence = (zones: string) => `この対戦レギュレーションには${zones}がないため、${zones}の設定は使わずに始めます。`;

  it.each([
    ["切札のない形式に、切札", "official:light-pack", TRUMPS, "切札"],
    ["パックのない形式に、パックの枚数", "official:light-entry16", { pack: { count: 3 } }, "パック"],
    ["パックのない形式に、パックの札", "official:light-entry16", { pack: { cards: [card("S", "A")] } }, "パック"],
    ["切札もパックもない形式に、両方", "official:light-entry16", { ...TRUMPS, pack: { opened: true } }, "切札とパック"],
  ])("%sを書いた URL を開いたとき。どちらのプレイヤーに書いても出る", async (_, environmentId, player, zones) => {
    const both: [ScenarioPlayerV1, ScenarioPlayerV1][] = [[player, {}], [{}, player]];
    for (const [p1, p2] of both) {
      const screen = await open(environmentId, p1, p2);
      expect(notices(screen)).toEqual([sentence(zones)]);
      // その置き場のある形式に替えれば、消える
      await chooseRegulation(screen, "official:mast-extra");
      expect(notices(screen)).toEqual([]);
      screen.unmount();
    }
  });

  it("使わない設定がなければ、出ない", async () => {
    const screen = await open("official:light-entry16", { hand: [card("S", "A")], pack: { count: 0 } });
    expect(notices(screen)).toEqual([]);
    screen.unmount();
  });
});
