/** 札と行き先を押して遊ぶ卓（#805）を開き、名前で押す、試験だけの部品 */
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import type { DecisionRequest } from "../../domain/decision/DecisionRequest";
import type { GameSession } from "../../engine/session/GameSession";
import { PlayerObservationPresenter } from "../../ui/game/PlayerObservationPresenter";
import { PressAnswer, PressTable, PressTableProps } from "../../ui/press/PressTable";
import { Node, textOf } from "../fixtures/extraOpening/playtestScreen";

export const event = { stopPropagation: () => {}, preventDefault: () => {}, currentTarget: { blur: () => {} } };
export const isHost = (n: Node) => typeof n.type === "string";
const byTestId = (root: Node, id: string) => root.findAll((n) => isHost(n) && n.props["data-testid"] === id);
/** 押せる所を、名前（data-anchor）で探す。押せない所にも、矢印のための名前が付いている */
export const spot = (root: Node, token: string): Node | undefined => {
  const [named] = root.findAll((n) => isHost(n) && n.props["data-anchor"] === token && n.props.onClick);
  if (named || !token.startsWith("req:")) return named;
  // ステージのリクエストの名前は、中の札か板に付いている
  return root.findAll((n) => isHost(n) && n.props.role === "button" && n.findAll((m) => isHost(m) && m.props["data-anchor"] === token).length > 0)[0];
};
export const labelOf = (root: Node, token: string) => textOf(spot(root, token)!.findAll((n) => isHost(n) && n.props["data-testid"] === "press-label")[0]);
export const buttons = (root: Node) => root.findAll((n) => n.type === "button" && !n.props.disabled);
export const button = (root: Node, name: string) => buttons(root).find((n) => textOf(n).startsWith(name) || n.props["aria-label"] === name);
/** 場のボタン（アタック、エンド、パス、これで決める） */
export const tableButtons = (root: Node) => byTestId(root, "press-buttons").flatMap((n) => buttons(n).map(textOf));
export const windowOf = (root: Node) => byTestId(root, "press-window")[0];
export const guideOf = (root: Node) => byTestId(root, "press-guide").map(textOf).join();

/** 今の判断を、押して選ぶ卓だけを出す。選んだ答えは answers に入る */
export function mountPress(session: GameSession, request: Readonly<DecisionRequest>, props: Partial<PressTableProps> = {}) {
  const me = request.playerId as "p1" | "p2";
  const view = (key: string) => PlayerObservationPresenter.buildPlayerViewModel(key, request.observation, session.state, me);
  const answers: PressAnswer[] = [];
  const board = { bottom: view(me), top: view(me === "p1" ? "p2" : "p1"), hasTrumpZone: true, requests: session.state.stage?.requests ?? [] } as unknown as PressTableProps["board"];
  const table = (more: Partial<PressTableProps> = {}) => (
    <PressTable board={board} request={request} attempt={request.decisionId} warn={() => undefined} onAnswer={(answer) => answers.push(answer)} onUndo={() => {}} canUndo={false} {...props} {...more} />
  );
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(table());
  });
  const { root } = renderer;
  const on = (node: Node | undefined, what: string, run: (node: Node) => void) => {
    if (!node) throw new Error(`押せない: ${what}`);
    act(() => run(node));
  };
  return {
    root, answers,
    update: (more: Partial<PressTableProps>) => act(() => renderer.update(table(more))),
    press: (token: string) => on(spot(root, token), token, (n) => n.props.onClick(event)),
    /** フォーカスを当てて、キーで押す */
    key: (token: string, key: string) => on(spot(root, token), token, (n) => n.props.onKeyDown({ ...event, key })),
    button: (name: string, within: Node = root) => on(button(within, name), name, (n) => n.props.onClick(event)),
    /** 小さな窓に並んだものを、順番で押す */
    item: (index: number) => on(windowOf(root).findAll((n) => n.type === "button")[index], `${index}`, (n) => n.props.onClick(event)),
    close: () => act(() => renderer.unmount()),
  };
}
