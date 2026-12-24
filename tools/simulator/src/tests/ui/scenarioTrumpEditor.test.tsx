/** 初期盤面設定で、切札を置く欄（#734 段2の順8） */
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { MatchSetupScreen } from "../../ui/playtest/MatchSetupScreen";
import { decodeScenarioDefinitionV1FromUrlParam } from "../../ui/scenario/ScenarioShareUrl";
import { openPlaytest, textOf } from "./playtestScreen";

type Screen = Awaited<ReturnType<typeof openPlaytest>>;
const P1 = "Player A (P1)";
const P2 = "Player B (P2)";

/** 切札のない形式の全部 */
const catalog = loadRegulationCatalogForBrowser();
const WITHOUT_TRUMPS = [...catalog.regulations.values()]
  .filter(({ frameId }) => !catalog.frames.get(frameId)!.setup.trumpCount)
  .map(({ id }) => `official:${id}`);

const press = (screen: Screen, name: string) => screen.press(name, screen.modal());
/** レアカードのある形式では、タブの名前の後ろに印が付く */
const openSettings = (screen: Screen) =>
  act(async () => screen.modal().findAll((n) => n.type === "button" && textOf(n).startsWith("基本設定・共有"))[0].props.onClick());
const editors = (screen: Screen) => screen.modal().findAllByProps({ "data-testid": "scenario-trump-editor" });
const placed = (screen: Screen) =>
  screen.modal().findAllByProps({ "data-testid": "scenario-trump" }).map((n) => textOf(n).replace("×", ""));
const options = (node: TestRenderer.ReactTestInstance) => node.findAllByType("option").map(textOf);
const selects = (screen: Screen) => editors(screen)[0].findAllByType("select");
const choose = (screen: Screen, index: number, label: string) =>
  act(async () => {
    const option = selects(screen)[index].findAllByType("option").find((o) => textOf(o) === label)!;
    selects(screen)[index].props.onChange({ target: { value: option.props.value } });
  });
const place = async (screen: Screen, card: string, face: string) => {
  await choose(screen, 0, card);
  await choose(screen, 1, face);
  await press(screen, "+ 切札に置く");
};
const openBuilder = async (environmentId: string) => {
  const screen = await openPlaytest("https://example.test/playtest/?preview=all");
  const setup = () => screen.root.findByType(MatchSetupScreen);
  await act(async () => setup().props.onSelectEnvironment(environmentId));
  await act(async () => setup().props.onOpenScenarioBuilder());
  return screen;
};
const shared = (screen: Screen) => {
  const decoded = decodeScenarioDefinitionV1FromUrlParam(new URL(screen.lastUrl()).searchParams.get("scenario")!);
  if (!decoded.success) throw new Error("共有 URL が読めません");
  return decoded.definition.players;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

/** act-frame.yaml の切札のうち、♠A のほかの、今ある分（#734・#736・#739・#741・#743・#746・#748） */
const REST = ["♠2 スラッシュ", "♠3 ドレイン", "♠4 威圧", "♠5 蘇生", "♠7 瞬殺", "♠J リアニメーター", "♠K 魔王", "♥3 誘惑", "♥4 休戦", "♥7 ファントム", "♥8 救済", "♥J 破砕士", "♥K 巨人", "♦A 防壁追加", "♦3 交渉", "♦4 相殺", "♦5 喪失", "♦8 修繕", "♦9 充足", "♦J 策士", "♣4 スイッチ", "♣5 内乱", "♣7 手札補充", "♣8 リセット", "♣9 要塞", "♣10 悪あがき", "♣J 騎士"];

describe("切札を置く欄", () => {
  it("切札のない形式は7つ", () => expect(WITHOUT_TRUMPS).toHaveLength(7));

  it.each(WITHOUT_TRUMPS)(
    "切札のない形式（%s）では、出さない", async (environmentId) => {
      const screen = await openBuilder(environmentId);
      expect(screen.modal().findAllByType("select")[0].props.value).toBe(environmentId);
      for (const tab of [P1, P2]) {
        await press(screen, tab);
        expect(editors(screen)).toHaveLength(0);
        expect(textOf(screen.modal())).not.toContain("切札");
      }
      screen.unmount();
    }
  );

  it("どちらのプレイヤーにも、カードと表裏を選んで置ける。置ける札は、フレームに入っている切札だけ", async () => {
    const screen = await openBuilder("official:mast-extra");
    await press(screen, P1);
    expect(textOf(editors(screen)[0])).toContain("切札 (Trump: 0 / 2枚)");
    expect(options(selects(screen)[0])).toEqual(["♠A 革命", ...REST]);
    expect(options(selects(screen)[1])).toEqual(["表 (Up)", "裏 (Down)"]);

    await place(screen, "♠A 革命", "表 (Up)");
    // もう置いた切札は、選べる札から外れる
    expect(options(selects(screen)[0])).toEqual(REST);
    await press(screen, P2);
    await place(screen, "♣9 要塞", "裏 (Down)");
    await place(screen, "♠A 革命", "表 (Up)");
    expect(placed(screen)).toEqual(["♣9 裏切札（表にすると 要塞）", "♠A 革命"]);
    // 決められた枚数に達したら、選ぶ欄はなくなる
    expect(selects(screen)).toHaveLength(0);
    expect(textOf(editors(screen)[0])).toContain("2枚置きました。替えるときは、× で外してください。");

    await press(screen, P1);
    expect(placed(screen)).toEqual(["♠A 革命"]);
    await openSettings(screen);
    await press(screen, "この初期盤面を共有");
    expect(shared(screen).p1.trumps).toEqual([{ card: { suit: "S", rank: "A" }, face: "up" }]);
    expect(shared(screen).p2.trumps).toEqual([
      { card: { suit: "C", rank: "9" }, face: "down" },
      { card: { suit: "S", rank: "A" }, face: "up" },
    ]);
    screen.unmount();
  });

  it("外すボタンで外せる。置かなければ、共有 URL に切札の項目は入らない", async () => {
    const screen = await openBuilder("official:mast-extra");
    await press(screen, P1);
    await place(screen, "♣9 要塞", "裏 (Down)");
    await act(async () => screen.modal().findByProps({ "aria-label": "切札 ♣9 を外す" }).props.onClick());
    expect(placed(screen)).toEqual([]);
    await openSettings(screen);
    await press(screen, "この初期盤面を共有");
    expect([shared(screen).p1, shared(screen).p2].some((p) => "trumps" in p)).toBe(false);
    screen.unmount();
  });

  it("手札と同じ札を置いたら、わけを出して、始めるボタンは押せない", async () => {
    const screen = await openBuilder("official:mast-extra");
    await press(screen, P1);
    await press(screen, "+ 手札に追加"); // はじめは ♠A
    await place(screen, "♠A 革命", "裏 (Down)");
    expect(textOf(screen.modal())).toContain("[DUPLICATE_CARD]");
    const [begin] = screen.modal().findAll((n) => n.type === "button" && textOf(n) === "初期盤面で対戦開始");
    expect(begin.props.disabled).toBe(true);
    screen.unmount();
  });

  it("共有 URL を開くと、置いた切札が欄に戻る。始めると、その場面になる。切札のない形式に替えると消え、戻すと出る", async () => {
    const from = await openBuilder("official:mast-extra");
    await press(from, P1);
    await place(from, "♠A 革命", "裏 (Down)");
    await press(from, P2);
    await place(from, "♣9 要塞", "表 (Up)");
    await openSettings(from);
    await press(from, "この初期盤面を共有");
    const url = from.lastUrl();
    from.unmount();

    const screen = await openPlaytest(url);
    await press(screen, P1);
    expect(placed(screen)).toEqual(["♠A 裏切札（表にすると 革命）"]);
    await press(screen, P2);
    expect(placed(screen)).toEqual(["♣9 要塞"]);

    await openSettings(screen);
    const environment = (value: string) =>
      act(async () => screen.modal().findAllByType("select")[0].props.onChange({ target: { value } }));
    await environment("official:pro-strategy");
    await press(screen, P1);
    expect(editors(screen)).toHaveLength(0);
    const begin = () => screen.modal().findAll((n) => n.type === "button" && textOf(n) === "初期盤面で対戦開始")[0];
    expect(begin().props.disabled).toBe(false);
    await openSettings(screen);
    await environment("official:mast-extra");

    await press(screen, "初期盤面で対戦開始");
    await screen.handOver();
    // 始め方の画面（兵士と切札を表にする選択）は出ずに、置いた場面になる
    expect(screen.root.findAllByProps({ "data-testid": "setup-selection-panel" })).toHaveLength(0);
    const { p1, p2 } = screen.players();
    expect([p1, p2].map((p: any) => p.trumps.map((u: any) => u.face))).toEqual([["down"], ["up"]]);
    screen.unmount();
  });
});
