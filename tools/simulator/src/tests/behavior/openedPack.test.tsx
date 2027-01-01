/**
 * パックは、開封すると裏返り、墓地のように、一番上の1枚が表で見える。相手にも見える（もりくまの裁定、2027-01-02）。
 * ほかの中身を知ってよいのは、持ち主だけ（公式ルールの公開レベルの表、source/common/public-level.csv）
 */
import React from "react";
import TestRenderer, { act as render } from "react-test-renderer";
import { describe, expect, it } from "vitest";
import { DecisionFeatureEncoder } from "../../engine/ai/DecisionFeatureEncoder";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { PlayerBoard } from "../../ui/game/PlayerBoard";
import { PlayerObservationPresenter } from "../../ui/game/PlayerObservationPresenter";
import type { GameSession } from "../../engine/session/GameSession";
import { cardName } from "../../ui/table/PlayingCard";
import { TableBoard } from "../../ui/table/TableBoard";
import { act, board, extraGame, extraRules, pass, refresh, submit, toFoesTurn, waiting } from "../rules-vnext/extraGame";

const other = (key: string) => (key === "p1" ? "p2" : "p1");

const seenBy = (session: GameSession, viewer: string) => ObservationFactory.createObservation(session.state, viewer, { components: extraRules.components });
const sideSeenBy = (session: GameSession, viewer: string) => (key: string) =>
  PlayerObservationPresenter.buildPlayerViewModel(key, seenBy(session, viewer), session.state, viewer as any);

/** viewer から見た卓で、owner のパックに見えている札（裏なら「裏向きカード」）と、読み上げの名前 */
function packOn(session: GameSession, viewer: string, owner: string) {
  const side = sideSeenBy(session, viewer);
  let renderer!: TestRenderer.ReactTestRenderer;
  render(() => void (renderer = TestRenderer.create(<TableBoard top={side(other(viewer))} bottom={side(viewer)} hasTrumpZone />)));
  const packs = renderer.root.findAll((n) => n.type === "button" && /のパック/.test(n.props["aria-label"] ?? "")); // 奥、手前の順
  const pack = packs[viewer === owner ? 1 : 0];
  const cards = pack.findAll((n) => n.type === "svg").map((n) => n.props["aria-label"]);
  return { cards, name: pack.props["aria-label"] as string };
}

/** 今の番の人がパックを開封して、初めの札を手札に加える。開封した人の名前を返す */
const openPack = (session: GameSession): "p1" | "p2" => {
  const me = session.state.turnPlayer as "p1" | "p2";
  act(session, { action: "action.packOpen" });
  while (waiting(session).source.type === "ACTION_REQUEST") pass(session);
  submit(session, 0);
  expect(session.state.players[me].pack!.opened).toBe(true);
  return me;
};
const lastCard = ({ cards }: any) => cardName(cards[cards.length - 1]);

describe("卓のパック", () => {
  it("未開封の間は、持ち主にも裏だけが見える", () => {
    const { session, myKey } = board({});
    expect(packOn(session, myKey, myKey)).toEqual({ cards: ["裏向きカード"], name: expect.stringMatching(/未開封$/) });
  });

  it("開封すると、持ち主には、一番下だった札が表で上に見える。ほかの札がなくなっても、上の札は変わらない", () => {
    const { session, me, myKey } = board({});
    const bottom = lastCard(me.pack);
    openPack(session);
    expect(packOn(session, myKey, myKey)).toEqual({ cards: [bottom], name: expect.stringContaining(`開封済 一番上は ${bottom}`) });
    me.pack.cards.splice(0, 3);
    me.pack.count = me.pack.cards.length;
    expect(packOn(session, myKey, myKey).cards).toEqual([bottom]);
    me.pack.cards.pop(); // 魔王召喚などで、上の札そのものを取り出したら、その下の札が見える
    expect(packOn(session, myKey, myKey).cards).toEqual([lastCard(me.pack)]);
  });

  it("上に見える札は、対戦ごとに違う（始めに混ぜた並びで決まる）", () => {
    const tops = [1, 2, 3, 4, 5, 6].map((seed) => {
      const session = extraGame(seed);
      const me = openPack(session);
      return packOn(session, me, me).cards[0];
    });
    expect(new Set(tops).size).toBeGreaterThan(3);
  });

  it("相手が開封したパックも、一番上の1枚だけが、持ち主に見えるのと同じ表で見える。ほかの札は、画面に渡ってもこない", () => {
    const { session, me, myKey, foeKey } = board({});
    const sent = () => JSON.stringify(seenBy(session, foeKey).players.find((p) => p.playerId === myKey)!.pack);
    const isSent = (c: any) => sent().includes(c.id);
    expect(me.pack.cards.filter(isSent)).toEqual([]); // 未開封の間は、1枚も渡らない
    openPack(session);
    expect(packOn(session, foeKey, myKey)).toEqual(packOn(session, myKey, myKey));
    expect(me.pack.cards.filter(isSent).map(cardName)).toEqual([lastCard(me.pack)]);
    expect(packOn(session, foeKey, foeKey).cards).toEqual(["裏向きカード"]); // 自分の、まだ開けていないパック
  });

  it("前からある盤面と、パックの窓でも、相手が開封したパックの一番上が見える。未開封なら見えない", () => {
    const { session, me, myKey, foeKey } = board({});
    const look = () => {
      let renderer!: TestRenderer.ReactTestRenderer;
      render(() => void (renderer = TestRenderer.create(<PlayerBoard playerKey={myKey} viewModel={sideSeenBy(session, foeKey)(myKey)} />)));
      const textOf = (node: TestRenderer.ReactTestInstance): string => node.children.map((c) => (typeof c === "string" ? c : textOf(c))).join("");
      const button = renderer.root.findAll((n) => n.type === "button" && textOf(n).includes("PACK"))[0];
      const onBoard = textOf(button);
      render(() => button.props.onClick());
      return { onBoard, inWindow: textOf(renderer.root).slice(textOf(renderer.root).indexOf(" のパック")) };
    };
    const top = lastCard(me.pack);
    expect(look().onBoard + look().inWindow).not.toContain(top);
    openPack(session);
    expect(look().onBoard).toMatch(/開封済/);
    expect(look().onBoard).toContain(top);
    expect(look().inWindow).toContain(top);
    expect(look().inWindow).toContain("ほかは非公開");
  });

  it("相手のパックの一番上が何でも、対戦 AI に渡る数は同じ", () => {
    const b = board({});
    openPack(b.session);
    toFoesTurn(b);
    const look = () => {
      const request = refresh(b.session);
      expect(request.playerId).toBe(b.foeKey);
      const { context, patterns } = DecisionFeatureEncoder.encode(request);
      return [context.values, patterns.map((p) => p.values)];
    };
    const before = look();
    const { cards } = b.me.pack;
    cards.unshift(cards.pop());
    expect(packOn(b.session, b.foeKey, b.myKey).cards).toEqual([lastCard(b.me.pack)]);
    expect(look()).toEqual(before);
  });

  it("開封して空になったら、置く場所の枠だけになる", () => {
    const { session, me, myKey } = board({});
    openPack(session);
    Object.assign(me.pack, { cards: [], count: 0 });
    expect(packOn(session, myKey, myKey).cards).toEqual([]);
  });
});
