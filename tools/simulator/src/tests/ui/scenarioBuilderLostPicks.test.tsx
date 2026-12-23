/** 初期盤面設定を開いて選びかけの札が消えたときの知らせと、その後の共有 URL（#736） */
import { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isSelectionComplete, PreGameSelections } from "../../engine/regulation/PreGameCardKinds";
import { CardOccurrenceSelection } from "../../engine/regulation/SimulatorDeckProfileResolver";
import { MatchSetupScreen } from "../../ui/playtest/MatchSetupScreen";
import { openPlaytest, textOf } from "./playtestScreen";

type Screen = Awaited<ReturnType<typeof openPlaytest>>;
const NOTICE = "初期盤面設定を開いたので、選びかけの札は消えました。もう一度選んでください。";
const card = (suit: CardOccurrenceSelection["suit"], rank: string): CardOccurrenceSelection => ({ suit, rank, occurrence: 0 });
const RARE = { p1: [card("S", "A")], p2: [card("S", "K")] };

const setup = (screen: Screen) => screen.root.findByType(MatchSetupScreen);
const notices = (screen: Screen) => setup(screen).findAllByProps({ role: "status" }).filter((n) => typeof n.type === "string").map(textOf);
const visitBuilder = async (screen: Screen) => {
  await screen.click(() => setup(screen).props.onOpenScenarioBuilder());
  await screen.closeModal();
};
async function open(regulation: string, mode = "humanVsHuman", search = "") {
  const screen = await openPlaytest(`https://example.test/playtest/${search}`);
  if (!search) await act(async () => setup(screen).props.onSelectEnvironment(`official:${regulation}`));
  await act(async () => setup(screen).props.onSelectMatchMode(mode));
  return screen;
}
const pickHands = async (screen: Screen, cards: string[]) => {
  for (const label of cards) await screen.pick(label, setup(screen));
  await screen.press("confirm-scenario-button", setup(screen));
};
const cardsIn = (url: string) => ["rc1", "rc2"].map((key) => new URL(url).searchParams.get(key));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("選びかけの札が消えたら、わけを知らせる", () => {
  it.each([
    ["1枚押しただけ", (s: Screen) => s.pick("♦2", setup(s))],
    ["1つの種類を選び終わった所", (s: Screen) => pickHands(s, ["♦2", "♦3", "♦4"])],
  ])("人どうし、%s。もう一度選び始めると消える", async (_, choose) => {
    const screen = await open("mast-strategy");
    await choose(screen);
    expect(notices(screen)).toEqual([]);
    await visitBuilder(screen);
    expect(notices(screen)).toEqual([NOTICE]);
    await visitBuilder(screen); // もう一度開いて閉じても、残る
    expect(notices(screen)).toEqual([NOTICE]);
    await screen.pick("♦5", setup(screen));
    expect(notices(screen)).toEqual([]);
    screen.unmount();
  });

  it("人対 AI でも、押しただけの札は消えるので知らせる。選び終わった種類は残る", async () => {
    const screen = await open("mast-strategy", "humanVsAi");
    await pickHands(screen, ["♦2", "♦3", "♦4"]);
    await visitBuilder(screen);
    expect(notices(screen)).toEqual([]);
    expect(setup(screen).props.confirmedScenarioHandSelections.p1).toHaveLength(3);
    await screen.pick("♠A", setup(screen));
    await visitBuilder(screen);
    expect(notices(screen)).toEqual([NOTICE]);
    screen.unmount();
  });

  it("何も選んでいないときと、2人とも選び終わっているときは、出ない（選び終わった札は残る）。形式を替えると消える", async () => {
    const screen = await open("pro-rarePack");
    await visitBuilder(screen);
    expect(notices(screen)).toEqual([]);
    await screen.pick("♠A", setup(screen));
    await visitBuilder(screen);
    expect(notices(screen)).toEqual([NOTICE]);
    await act(async () => setup(screen).props.onSelectEnvironment("official:standard-rarePack"));
    expect(notices(screen)).toEqual([]);

    await act(async () => setup(screen).props.onConfirmRareCardSelections(RARE));
    await visitBuilder(screen);
    expect(notices(screen)).toEqual([]);
    expect(setup(screen).props.confirmedRareCardSelections).toEqual(RARE);
    screen.unmount();
  });
});

describe("初期盤面設定の後の共有 URL は、画面に見えている選択と同じ", () => {
  it("画面で未選択に戻った札は入れない", async () => {
    const screen = await open("mast-strategy");
    // 共有 URL などから、レアカードだけが先に入っているとき
    await act(async () => setup(screen).props.onConfirmRareCardSelections(RARE));
    await screen.share();
    expect(cardsIn(screen.lastUrl())).toEqual(["S.A.0", "S.K.0"]);
    await visitBuilder(screen);
    expect(setup(screen).props.confirmedRareCardSelections).toEqual({});
    await screen.share();
    expect(cardsIn(screen.lastUrl())).toEqual([null, null]);
    expect(notices(screen)).toEqual([NOTICE]);
    screen.unmount();
  });

  it("画面に選択済みと出ている札は、今までどおり入る", async () => {
    const screen = await open("pro-rarePack");
    await act(async () => setup(screen).props.onConfirmRareCardSelections(RARE));
    await visitBuilder(screen);
    await screen.share();
    expect(cardsIn(screen.lastUrl())).toEqual(["S.A.0", "S.K.0"]);
    screen.unmount();
  });
});

it("選び終わっているかは、その形式で選ぶ種類だけで決める。選ばない種類（0枚）に札が残っていても、選び終わっている", () => {
  const picked: PreGameSelections = { rareCardSelections: RARE };
  const both = { ...picked, scenarioHandSelections: { p1: [card("D", "2")] } };
  expect(isSelectionComplete(picked, { rareCardCount: 1 })).toBe(true);
  expect(isSelectionComplete(both, { rareCardCount: 1, scenarioHandCount: 0 })).toBe(true);
  expect(isSelectionComplete(both, { rareCardCount: 1, scenarioHandCount: 1 })).toBe(false);
  expect(isSelectionComplete({}, undefined)).toBe(true);
});
