/** 卓のパックは、開封すると裏返り、中の1枚が表で上に見える。中身を知ってよいのは持ち主だけ（公式ルールの公開レベルの表、source/common/public-level.csv） */
import React from "react";
import TestRenderer, { act as render } from "react-test-renderer";
import { describe, expect, it } from "vitest";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { PlayerObservationPresenter } from "../../ui/game/PlayerObservationPresenter";
import type { GameSession } from "../../engine/session/GameSession";
import { cardName } from "../../ui/table/PlayingCard";
import { TableBoard } from "../../ui/table/TableBoard";
import { act, board, extraGame, extraRules, pass, submit, waiting } from "../rules-vnext/extraGame";

const other = (key: string) => (key === "p1" ? "p2" : "p1");

/** viewer から見た卓で、owner のパックに見えている札（裏なら「裏向きカード」）と、読み上げの名前 */
function packOn(session: GameSession, viewer: string, owner: string) {
  const observation = ObservationFactory.createObservation(session.state, viewer, { components: extraRules.components });
  const side = (key: string) => PlayerObservationPresenter.buildPlayerViewModel(key, observation, session.state, viewer as any);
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
  });

  it("上に見える札は、対戦ごとに違う（始めに混ぜた並びで決まる）", () => {
    const tops = [1, 2, 3, 4, 5, 6].map((seed) => {
      const session = extraGame(seed);
      const me = openPack(session);
      return packOn(session, me, me).cards[0];
    });
    expect(new Set(tops).size).toBeGreaterThan(3);
  });

  it("相手が開封したパックは、裏のまま。中身は、画面に渡ってもこない", () => {
    const { session, myKey, foeKey } = board({});
    openPack(session);
    expect(packOn(session, foeKey, myKey)).toEqual({ cards: ["裏向きカード"], name: expect.stringMatching(/開封済$/) });
    const seen = ObservationFactory.createObservation(session.state, foeKey, { components: extraRules.components });
    expect(seen.players.find((p) => p.playerId === myKey)!.pack!.cards).toEqual([]);
  });

  it("開封して空になったら、置く場所の枠だけになる", () => {
    const { session, me, myKey } = board({});
    openPack(session);
    Object.assign(me.pack, { cards: [], count: 0 });
    expect(packOn(session, myKey, myKey).cards).toEqual([]);
  });
});
