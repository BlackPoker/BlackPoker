import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RegulationRulePackageSelector } from "../../engine/regulation/RegulationRulePackageSelector";
import { MatchSetupScreen } from "../../ui/playtest/MatchSetupScreen";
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
  const pickBoth = async (screen: Screen, within = screen.root) => {
    await screen.pick("♠A", within);
    await screen.press("confirm-rare-button", within);
    await screen.press("proceed-p2-button", within);
    await screen.pick("♠K", within);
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
