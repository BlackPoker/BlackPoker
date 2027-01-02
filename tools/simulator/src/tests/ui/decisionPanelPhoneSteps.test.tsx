/** スマホの選ぶ欄（#797）。選ぶたびに、次に選ぶ段が見える所まで送る。本物の画面での高さは、ブラウザで測った */
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DecisionPanel } from "../../ui/decision/DecisionPanel";
import { textOf } from "../fixtures/extraOpening/playtestScreen";
import { act as playAct, board, setGrave, waiting } from "../rules-vnext/extraGame";
import { pairBoard } from "../rules-vnext/extraPairs";

/** 直す前の欄の高さ（画面の高さ844のスマホ） */
const BOX = 131;
/** 段より上にある、知らせと帯の高さ。選び終わると、キーカードとコストの行が増えて、知らせが伸びる（兵士召喚で測った値） */
const ABOVE = { choosing: 114, done: 172 };

/** 欄の中に、今ある段を上から並べた、うその配置 */
function openPanel(request: any, isDesktop: boolean, heights: Record<string, number>, box = BOX) {
  vi.stubGlobal("window", {
    matchMedia: () => ({ matches: isDesktop, addEventListener: () => {}, removeEventListener: () => {} }),
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  let renderer!: TestRenderer.ReactTestRenderer;
  const body = { scrollTop: 0, clientHeight: box, getBoundingClientRect: () => ({ top: 0 }) };
  const present = () => ["key", "cost", "target"].filter((name) => renderer.root.findAllByProps({ "data-testid": `decision-step-${name}` }).length > 0);
  const above = () => (textOf(renderer.root).includes("[要選択]") ? ABOVE.choosing : ABOVE.done);
  const topOf = (name: string) => above() + present().slice(0, present().indexOf(name)).reduce((sum, n) => sum + heights[n], 0) - body.scrollTop;
  const createNodeMock = (element: React.ReactElement) => {
    const id: string = (element.props as any)["data-testid"] ?? "";
    if (id === "decision-panel-scroll-body") return body;
    const name = id.replace("decision-step-", "");
    return { offsetHeight: heights[name], getBoundingClientRect: () => ({ top: topOf(name) }) };
  };
  const onSubmit = vi.fn();
  act(() => { renderer = TestRenderer.create(<DecisionPanel request={request} onSubmit={onSubmit} />, { createNodeMock }); });
  const step = (name: string) => renderer.root.findByProps({ "data-testid": `decision-step-${name}` });
  return {
    body,
    onSubmit,
    present,
    shown: () => shownText(renderer.root, isDesktop),
    /** 欄の上から、段の上と下まで */
    where: (name: string) => [topOf(name), topOf(name) + heights[name]],
    action: (name: string) => act(() => renderer.root.findAll((n) => n.type === "button" && textOf(n).startsWith(name))[0].props.onClick()),
    /** 段の、at 番目の選択肢を押す */
    choose: (name: string, at = 0) => act(() => step(name).findAll((n) => n.type === "button" && !/選択し直す|取消|変更/.test(textOf(n)))[at].props.onClick()),
    /** 段の全部が、欄の中に見えているか */
    isShown: (name: string) => topOf(name) >= 0 && topOf(name) + heights[name] <= box,
    needs: (name: string) => textOf(step(name)).includes("[要選択]"),
    change: () => act(() => renderer.root.findAll((n) => n.type === "button" && n.props["aria-label"] === "アクションを変更する")[0].props.onClick()),
    submit: () => act(() => renderer.root.findAll((n) => n.type === "button" && textOf(n).startsWith("リクエスト＆PASS"))[0].props.onClick()),
    close: () => act(() => renderer.unmount()),
  };
}

/** その幅で見えている文。Tailwind の「hidden」と「lg:」（広い画面だけ）を読む */
function shownText(node: TestRenderer.ReactTestInstance, isDesktop: boolean): string {
  const classes = typeof node.type === "string" ? String(node.props.className ?? "").split(/\s+/) : [];
  const isHidden = isDesktop ? classes.includes("lg:hidden") || (classes.includes("hidden") && !classes.some((c) => /^lg:(flex|block|inline-block)$/.test(c))) : classes.includes("hidden");
  return isHidden ? "" : node.children.map((child) => (typeof child === "string" ? child : shownText(child, isDesktop))).join("");
}

function reanimateRequest() {
  const b = board({ hand: ["H5", "H6", "S3", "S4"], field: ["-H9", "-S8", "-D7"] }, { field: ["H10"] });
  setGrave(b.me, "C10", "D6", "C4");
  return waiting(b.session);
}

describe("スマホで、次に選ぶ段が見える", () => {
  afterEach(() => void vi.unstubAllGlobals());

  it("1枚選ぶ：兵士召喚を押すと、キーカードの段が全部見える。選んだら、リクエストできる", () => {
    const { session } = board({ hand: ["C7", "S7", "H6"], field: ["-H9"] }, { field: ["H10"] });
    const panel = openPanel(waiting(session), false, { key: 105, cost: 60, target: 60 });
    panel.action("兵士召喚");
    expect([panel.needs("key"), panel.isShown("key")]).toEqual([true, true]);
    panel.choose("key");
    panel.submit();
    expect(panel.onSubmit).toHaveBeenCalledTimes(1);
    panel.close();
  });

  it("2枚選んで、対象を選ぶ：1枚目、2枚目、対象の、どの段も全部見える", () => {
    const panel = openPanel(reanimateRequest(), false, { key: 102, cost: 60, target: 121 });
    panel.action("リアニメイト");
    expect([panel.needs("key"), panel.isShown("key")]).toEqual([true, true]);
    panel.body.scrollTop = 0; // 1枚目を選ぶ前に、自分で上へ戻していても
    panel.choose("key");
    expect([panel.needs("key"), panel.isShown("key")]).toEqual([true, true]);
    panel.choose("key");
    for (let i = 0; i < 2 && panel.present().includes("cost") && panel.needs("cost"); i++) {
      expect(panel.isShown("cost")).toBe(true);
      panel.choose("cost");
    }
    expect([panel.needs("target"), panel.isShown("target")]).toEqual([true, true]);
    panel.close();
  });

  it("下の行の札を選んで、上の知らせが伸びても、選んだ札の段が全部見える", () => {
    const { session } = board({ hand: ["C7", "S7", "H6", "H5", "D4", "H2"], field: ["-H9"] }, { field: ["H10"] });
    const panel = openPanel(waiting(session), false, { key: 105, cost: 60, target: 60 }, 232);
    panel.action("兵士召喚");
    expect(panel.body.scrollTop).toBe(0); // 初めから見えているので、動かさない
    panel.choose("key", 5);
    expect([panel.needs("key"), panel.isShown("key")]).toEqual([false, true]);
    panel.close();
  });

  it("選び終わった後に下へ送って、見えている札に選び直すと、その段が上から全部見える", () => {
    // 高さ664のスマホで測った値。欄184、一番下まで送ると206、段の上は172
    const { session } = board({ hand: ["C7", "S7", "H6", "H5", "D4", "H2"], field: ["-H9"] }, { field: ["H10"] });
    const panel = openPanel(waiting(session), false, { key: 105, cost: 57, target: 56 }, 184);
    panel.action("兵士召喚");
    panel.choose("key", 3);
    panel.body.scrollTop = 206;
    expect(panel.isShown("key")).toBe(false);
    panel.choose("key", 5);
    expect([panel.isShown("key"), panel.body.scrollTop]).toEqual([true, 172]);
    panel.close();
  });

  it("段が欄より高いときは、段の上から見せる。選んだ後は、見ている所から動かさない", () => {
    const panel = openPanel(reanimateRequest(), false, { key: 300, cost: 60, target: 121 });
    panel.action("リアニメイト");
    expect(panel.where("key")[0]).toBe(0);
    panel.close();
    const sword = board({ hand: ["C7", "S7", "H6"], field: ["-H9"] }, { field: ["H10"] });
    const tall = openPanel(waiting(sword.session), false, { key: 300, cost: 60, target: 60 });
    tall.action("兵士召喚");
    tall.body.scrollTop = 250; // 下の行の札まで、自分で送った
    tall.choose("key", 2);
    expect(tall.body.scrollTop).toBe(250);
    tall.close();
  });

  it("対象まで選んだ後に、選ぶ物のないアクションに替えたら、欄を動かさない", () => {
    const panel = openPanel(reanimateRequest(), false, { key: 102, cost: 60, target: 121 });
    panel.action("リアニメイト");
    for (const name of ["key", "key", "cost", "cost", "target"]) if (panel.needs(name)) panel.choose(name);
    expect(panel.needs("target")).toBe(false);
    panel.change();
    panel.body.scrollTop = 0;
    panel.action("防壁設置");
    expect([panel.present().includes("target"), panel.needs("target"), panel.body.scrollTop]).toEqual([true, false, 0]);
    panel.close();
  });

  it("スマホでは、キーボードの説明と、印と、済んだ見出しを出さず、選ぶ欄を広げる。PC では今までどおり出す", () => {
    const { session } = board({ hand: ["C7", "S7", "H6"], field: ["-H9"] }, { field: ["H10"] });
    for (const isDesktop of [false, true]) {
      const panel = openPanel(waiting(session), isDesktop, { key: 105, cost: 60, target: 60 });
      expect(panel.shown()).toContain("1. アクション");
      panel.action("兵士召喚");
      panel.choose("key");
      const shown = panel.shown();
      for (const extra of ["SHORTCUT", "DECISION", "未リクエスト", "1. アクション"]) expect([extra, shown.includes(extra)]).toEqual([extra, isDesktop]);
      expect(shown).toContain(isDesktop ? "設定完了：決定ボタンまたはEnterで送信できます" : "設定完了：下のボタンで送信できます");
      for (const needed of ["変更する", "リクエストのみ", "リクエスト＆PASS"]) expect(shown).toContain(needed);
      panel.close();
    }
  });

  it("相手の効果で選ぶ画面でも、スマホではキーボードの説明と印を出さない。PC では今までどおり出す", () => {
    const { session } = pairBoard({ field: ["CJ+S5"] }, { field: ["C5", "C6"] });
    playAct(session, { action: "action.knightSweep" });
    for (const isDesktop of [false, true]) {
      const panel = openPanel(waiting(session), isDesktop, {});
      for (const extra of ["SHORTCUT", "EFFECT SELECTION"]) expect([extra, panel.shown().includes(extra)]).toEqual([extra, isDesktop]);
      expect(panel.shown()).toContain("の「薙払」の効果");
      panel.close();
    }
  });

  it("PC の選ぶ欄は、今までどおり動かさない", () => {
    const panel = openPanel(reanimateRequest(), true, { key: 102, cost: 60, target: 121 });
    panel.action("リアニメイト");
    panel.choose("key");
    panel.choose("key");
    expect(panel.body.scrollTop).toBe(0);
    panel.close();
  });
});
