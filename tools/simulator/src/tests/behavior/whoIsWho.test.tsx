/** AI との対戦で、「あなた」と「相手」が、本当にその人を指しているか（#799） */
import React from "react";
import TestRenderer from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { SeatViewerProvider } from "../../ui/anime/seat";
import { MobileDecisionDock } from "../../ui/decision/MobileDecisionDock";
import { BattleRelationPresenter } from "../../ui/game/BattleRelationPresenter";
import { GameStatusBar } from "../../ui/game/GameStatusBar";
import { PlayerObservationPresenter } from "../../ui/game/PlayerObservationPresenter";
import { MatchSetupScreen } from "../../ui/playtest/MatchSetupScreen";
import { TableBoard } from "../../ui/table/TableBoard";
import { Node, openPlaytest, passTime, textOf, useStoppedClock } from "../fixtures/extraOpening/playtestScreen";
import { Board, board, extraRules, fog, setGrave, takeCard, unitOf } from "../rules-vnext/extraGame";

const click = (node: Node) => TestRenderer.act(() => node.props.onClick({ stopPropagation: () => {}, currentTarget: { blur: () => {} } }));
const buttonsOf = (root: Node, match: (text: string) => boolean) =>
  root.findAll((n) => n.type === "button" && match([textOf(n), n.props["aria-label"], n.props["data-testid"]].join(" ")));

describe("スマホで、AI と対戦している間", () => {
  useStoppedClock();
  afterEach(() => void vi.unstubAllGlobals());

  /** 「手番」「CHANCE」「FOCUS」の横に出ている言葉 */
  const shownOn = (bar: Node) => /手番:(.+)CHANCE:(.+)FOCUS:(.+)EVENT/.exec(textOf(bar))?.slice(1);
  const wordOf = (key: string) => ({ p1: "あなた", p2: "相手", system: "Rule System (SYSTEM)" })[key];

  it("手番、CHANCE、FOCUS に、その人が出る。あなたが選ぶとき、下の帯に「あなた」と出る", async () => {
    vi.stubGlobal("crypto", { getRandomValues: (buffer: Uint32Array) => buffer.fill(7919), randomUUID: () => "uuid" });
    const s = await openPlaytest("", false);
    const setup = () => s.root.findByType(MatchSetupScreen).props as any;
    await s.call(() => setup().onSelectEnvironment("official:standard-pack"));
    await s.call(() => setup().onSelectMatchMode("humanVsAi"));
    await s.press(s.buttons((id) => id === "start-match-button")[0], "対戦開始");
    const seen = new Set<string>();
    for (let i = 0; i < 30 && !(seen.has("あなた,あなた,相手") && seen.has("相手,あなた,相手")); i++) {
      const bar = s.root.findByType(GameStatusBar);
      const { turnPlayer, chancePlayer, focusPlayer } = bar.props as any;
      expect(shownOn(bar)).toEqual([turnPlayer, chancePlayer, focusPlayer].map(wordOf));
      seen.add(shownOn(bar)!.join());
      const [dock] = s.root.findAllByType(MobileDecisionDock);
      if (!dock) {
        await passTime(1000);
        continue;
      }
      expect(textOf(dock)).toMatch(/^あなた /);
      const [pass] = buttonsOf(dock, (text) => text.startsWith("PASS"));
      const [end] = buttonsOf(s.root, (text) => text.startsWith("エンド"));
      if (pass) await s.press(pass, "PASS");
      else if (end) {
        await s.press(end, "エンド");
        await s.press(buttonsOf(s.root, (text) => text.startsWith("リクエスト＆PASS"))[0], "リクエスト＆PASS");
      } else {
        // 捨てる札などの途中の選択は、一番上のものにする
        const { onSubmit, request } = dock.props as any;
        await s.call(() => onSubmit({ decisionId: request.decisionId, stateVersion: request.stateVersion, selectedPatternRef: 0 }));
      }
    }
    // 3つを取り違えると分かる所（手番と CHANCE が違う、CHANCE と FOCUS が違う）まで進んだ
    expect([...seen]).toEqual(expect.arrayContaining(["あなた,あなた,相手", "相手,あなた,相手"]));
  });
});

describe("始める前の選択", () => {
  it("先攻と、今選ぶ人に、その人が出る", () => {
    for (const [first, chooser, shown] of [["p2", "p1", "先攻:相手選ぶ人:あなた"], ["p1", "p2", "先攻:あなた選ぶ人:相手"]]) {
      let screen!: TestRenderer.ReactTestRenderer;
      TestRenderer.act(() => {
        screen = TestRenderer.create(<SeatViewerProvider value="p1"><GameStatusBar turnPlayer={first} chancePlayer={first} openingPlayer={chooser} turnCount={1} players={{}} /></SeatViewerProvider>);
      });
      expect(textOf(screen.root)).toContain(shown);
      TestRenderer.act(() => screen.unmount());
    }
  });
});

describe("盤面の札を押して開く窓", () => {
  /** 見る人 viewer の卓。viewer がなければ、2人で使う画面 */
  function openTable({ session, myKey, foeKey }: Board, viewer: string | undefined) {
    const observation = ObservationFactory.createObservation(session.state, myKey, { components: extraRules.components });
    const side = (owner: string) => PlayerObservationPresenter.buildPlayerViewModel(owner, observation, session.state, myKey);
    let screen!: TestRenderer.ReactTestRenderer;
    TestRenderer.act(() => {
      screen = TestRenderer.create(
        <SeatViewerProvider value={viewer}>
          <TableBoard top={side(foeKey)} bottom={side(myKey)} hasTrumpZone allPlayersFog={observation.players.flatMap((p) => p.fog)} battleRelationMap={BattleRelationPresenter.buildPresentationMap(session.state, observation)} />
        </SeatViewerProvider>
      );
    });
    const { root } = screen;
    /** owner の盤面の、match に合う所を押して、開いた窓の文を読んで、閉じる */
    return (owner: string, match: (text: string) => boolean) => {
      const before = textOf(root);
      const onBoard = root.findAll((n) => n.type === "section" && n.props["data-testid"] === `player-board-${owner}`)[0];
      click(onBoard.findAll((n) => typeof n.type === "string" && n.props.onClick && match([n.props["aria-label"], n.props["data-testid"]].join(" ")))[0]);
      const opened = textOf(root).slice(before.length);
      click(buttonsOf(root, (text) => /閉じる|✕/.test(text)).pop()!);
      expect(textOf(root)).toBe(before);
      return opened;
    };
  }

  function start() {
    const b = board({ field: ["S5"], trumps: ["SA"] }, { field: ["H9"], trumps: ["C9"] });
    setGrave(b.me, "D2");
    setGrave(b.foe, "D3");
    fog(b.me, unitOf(b.me, "S5"), 3, "H3");
    fog(b.foe, unitOf(b.me, "S5"), -4, "S4");
    // 相手のフォース。対象は「相手の兵士全て」
    const cards = [takeCard(b.foe, "H3"), takeCard(b.foe, "D8")];
    b.foe.fog.push({ id: "fog-force", componentId: "fog.force", card: cards[0], cards, bindings: { target: "self.soldiers", amount: 11 } });
    return b;
  }

  function windowsOf(b: Board, viewer: string | undefined) {
    const open = openTable(b, viewer);
    return Object.fromEntries(([["me", b.myKey], ["foe", b.foeKey]] as const).map(([who, owner]) => [who, {
      grave: open(owner, (text) => text.includes("table-grave")),
      pack: open(owner, (text) => /のパック/.test(text)),
      trump: open(owner, (text) => text.includes("trump-card-0")),
      fog: open(owner, (text) => text.includes("table-fog")),
      unit: open(owner, (text) => text.includes("unit-card")),
    }]));
  }

  it("AI との対戦では、墓地、パック、切札、フォグ、ユニットの窓に、持ち主と使った人が「あなた」「相手」で出る", () => {
    const b = start();
    const { me, foe } = windowsOf(b, b.myKey);
    for (const [shown, who, other] of [[me, "あなた", "相手"], [foe, "相手", "あなた"]] as const) {
      expect(shown.grave).toMatch(new RegExp(`^${who}の墓地`));
      expect(shown.pack).toMatch(new RegExp(`^${who}のパック`));
      expect(shown.trump).toMatch(new RegExp(`^${who}の切札`));
      expect(shown.fog).toMatch(new RegExp(`^FOG${who}の FOG 詳細.*作成者:${who}`));
      expect(shown.fog).not.toContain(`作成者:${other}`);
    }
    expect(foe.fog).toContain("対象:相手の兵士全て");
    expect(me.unit).toMatch(/アップ.*by あなた.*ダウン.*by 相手/);
    expect(JSON.stringify([me, foe])).not.toMatch(/Player [AB]/);
  });

  it("2人で使う画面の窓は、今の名前のまま", () => {
    const b = start();
    const { me, foe } = windowsOf(b, undefined);
    for (const [shown, { name }] of [[me, b.me], [foe, b.foe]] as const) {
      expect([shown.grave, shown.pack, shown.trump].map((text) => text.slice(0, name.length + 2))).toEqual([`${name} の`, `${name} の`, `${name} の`]);
      expect(shown.fog).toMatch(new RegExp(`^FOG${name} の FOG 詳細.*作成者:${name}`));
    }
    expect(foe.fog).toContain(`対象:${b.foe.name} の兵士全て`);
    expect(me.unit).toMatch(new RegExp(`アップ.*by ${b.me.name}.*ダウン.*by ${b.foe.name}`));
  });
});
