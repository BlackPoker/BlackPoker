/**
 * 切札を置いたエクストラの盤面を作る、試験だけの部品。
 *
 * 始め方（2枚を選んで伏せ、先攻から順に1枚ずつ表にする）は使わず、ストラテジーの始め方で作った盤面の札から、
 * 切札にする札を抜いて置く。手札や場から抜いたときは、ライフの一番上の札で埋めるので、枚数は公式の始め方と同じ。
 */
import { loadRegulationCatalogForBrowser } from "../../engine/regulation/BrowserRegulationLoader";
import { RegulationRulePackageSelector } from "../../engine/regulation/RegulationRulePackageSelector";
import { loadRulePackageForBrowser } from "../../engine/rules/BrowserRuleLoader";
import { startMatchAttempt } from "../../engine/playtest/PlaytestEnvironmentController";
import { GameSession } from "../../engine/session/GameSession";
import { buildFieldUnitFromComponent } from "../../engine/rules/commandHandlers";
import { resolveComponentForUnit } from "../../engine/rules/characterUtils";
import { iterateZoneCards } from "../../domain/rules/PlayerZones";
import { DecisionRequest } from "../../domain/decision/DecisionRequest";

const catalog = loadRegulationCatalogForBrowser();
const fullRulePackage = loadRulePackageForBrowser();

export const extraRules = RegulationRulePackageSelector.selectRulePackage(
  fullRulePackage, catalog.formats.get("mast")!, catalog.regulations.get("mast-extra")!, catalog.frames.get("extra")!
);

/** 例: "SA"（表の♠A）、"-C9"（伏せた♣9） */
export type TrumpSpec = readonly string[];
export type Trumps = { readonly p1: TrumpSpec; readonly p2: TrumpSpec };

const BOTH_ORDERS: Trumps = { p1: ["SA", "-C9"], p2: ["C9", "-SA"] };

/** player の札を1枚、今ある置き場から抜く。ライフのほかから抜いたときは、ライフの一番上の札で埋める */
export function takeCard(player: any, code: string): any {
  const [suit, rank] = [code[0], code.slice(1)];
  for (const { card, zone, entry } of iterateZoneCards(player)) {
    if (card.suit !== suit || String(card.rank) !== rank || zone.key === "trumps") continue;
    const list = zone.key === "pack" ? player.pack.cards : entry === card ? player[zone.key] : entry.cards;
    const fill = zone.key === "life" ? [] : [player.life.pop()];
    list.splice(list.indexOf(card), 1, ...fill);
    // 先攻を決めるときに墓地に置いた札だったときは、一番上の札も入れ替える
    if (player.graveTopCardId === card.id) player.graveTopCardId = fill[0].id;
    return card;
  }
  throw new Error(`札がありません: ${code}`);
}

let nextTrump = 0;
/** 切札の置き場に1枚置く。何の切札かは書かない（表裏とカードから決まる） */
export function putTrump(player: any, spec: string, unitId = `test-trump-${++nextTrump}`): any {
  const face = spec.startsWith("-") ? "down" : "up";
  const unit = { unitId, face, cards: [takeCard(player, spec.replace("-", ""))] };
  player.trumps.push(unit);
  return unit;
}

/** 場に1体置く。前のターンからいたことにする（アタックできる）。例: "S5" は兵士、"-S5" は防壁 */
export function putUnit(player: any, spec: string, components = extraRules.components): any {
  const face = spec.startsWith("-") ? "down" : "up";
  const card = takeCard(player, spec.replace("-", ""));
  const { id } = resolveComponentForUnit({ cards: [card], face, zone: "field", componentType: "character", components });
  const unit = buildFieldUnitFromComponent({
    unitId: `test-unit-${++nextTrump}`, componentId: id, playerKey: player.name, card, face, components, turnCount: 0,
  });
  player.field.push(unit);
  return unit;
}

/** 手札を、この札だけにする（残りの手札は、ライフの一番下に入れる） */
export function setHand(player: any, codes: readonly string[]): any[] {
  const cards = codes.map((code) => takeCard(player, code));
  player.life.push(...player.hand);
  return (player.hand = cards);
}

/** 墓地を、この札だけにする（残りはライフの一番下へ）。最初の札が、墓地の一番上になる */
export function setGrave(player: any, ...cards: string[]): void {
  const grave = cards.map((c) => takeCard(player, c));
  player.life.push(...codes(player.grave).map((c) => takeCard(player, c)));
  player.grave = grave;
  player.graveTopCardId = grave[0]?.id;
}

/** 場を空にする（札は、ライフの一番下に入れる） */
export function clearField(player: any): void {
  player.life.push(...player.field.flatMap((u: any) => u.cards));
  player.field = [];
}

/** 切札を2枚ずつ置いた、始まったばかりの対戦 */
export function extraGame(seed = 1, trumps: Trumps = BOTH_ORDERS): GameSession {
  const hand = [["D", "5"], ["C", "6"], ["H", "K"]].map(([suit, rank]) => ({ suit, rank, occurrence: 0 }));
  const outcome = startMatchAttempt({
    environmentId: "official:mast-strategy", seedInput: String(seed), catalog, fullRulePackage, matchMode: "humanVsHuman",
    rareCardSelections: { p1: [{ suit: "J", rank: "Joker", occurrence: 1 }], p2: [{ suit: "J", rank: "Joker", occurrence: 1 }] },
    scenarioHandSelections: { p1: hand, p2: hand },
  } as any);
  if (outcome.type !== "READY") throw new Error(`開始できない: ${JSON.stringify((outcome as any).setupNotice)}`);
  const { state, matchId, matchSeed } = outcome.session!;
  for (const key of ["p1", "p2"] as const) trumps[key].forEach((spec, i) => putTrump(state.players[key], spec, `trump-${key}-${i}`));
  return new GameSession(state, extraRules, { matchId, matchSeed });
}

/** 今の判断の依頼を返す。判断を待っていなければ失敗 */
export function waiting(session: GameSession): DecisionRequest {
  const step = session.advance();
  if (step.type !== "WAITING_FOR_DECISION") throw new Error(`判断を待っていない: ${step.type}`);
  return step.request;
}

/** 今の依頼から、条件に合う選択肢の番号を探す。unit は、キーユニットの ID */
export function findPattern(request: DecisionRequest, want: { action: string; key?: string; target?: string; discard?: string; unit?: string }): number {
  const { catalog } = request;
  return request.patterns.findIndex((p) =>
    p.kind === "ACTION" &&
    catalog.actions[p.actionSelectionRef!].actionId === want.action &&
    (!want.key || catalog.cardSelections[p.keyCardSelectionRef!]?.cardIds.join("+") === want.key) &&
    (!want.target || catalog.targetSelections[p.targetSelectionRef!]?.targetUnitId === want.target) &&
    (!want.unit || catalog.unitSelections[p.keyUnitSelectionRef!]?.unitIds.join("+") === want.unit) &&
    (!want.discard || catalog.costPayments[p.costPaymentRef!]?.discardedCardIds.join("+") === want.discard));
}

export function submit(session: GameSession, selectedPatternRef: number): void {
  const { decisionId, stateVersion } = waiting(session);
  session.submitDecision({ decisionId, stateVersion, selectedPatternRef } as any);
}

/** アクションを1つリクエストする。選べなければ失敗 */
export function act(session: GameSession, want: Parameters<typeof findPattern>[1]): void {
  const index = findPattern(waiting(session), want);
  if (index < 0) throw new Error(`選べない: ${JSON.stringify(want)}`);
  submit(session, index);
}

export const isActionRequest = (session: GameSession) => waiting(session).source.type === "ACTION_REQUEST";

/** 途中の選択（墓地の一番上など）を、choose が返す番号（省くと 0）で進める。行動の番になったら止まる */
export function settle(session: GameSession, choose: (request: DecisionRequest) => number | undefined = () => 0): void {
  while (!isActionRequest(session)) submit(session, choose(waiting(session)) ?? 0);
}

/** ステージが空になるまで、2人ともパスする */
export function passAll(session: GameSession, choose?: Parameters<typeof settle>[1]): void {
  settle(session, choose);
  while (session.state.stage.requests.length > 0) {
    submit(session, waiting(session).patterns.findIndex((p) => p.kind === "PASS"));
    if (session.advance().type === "FINISHED") return;
    settle(session, choose);
  }
}

/** 盤面を試験で書き換えた後に、選択肢を作り直す */
export function refresh(session: GameSession): DecisionRequest {
  session.pendingDecision = undefined;
  return waiting(session);
}

export interface Side { trumps?: string[]; field?: string[]; hand?: string[] }
export interface Board { session: GameSession; me: any; foe: any; myKey: "p1" | "p2"; foeKey: "p1" | "p2" }

/** 今の番の人（me）と相手（foe）の、切札・場・手札をそろえる。書かなかったものは空にする */
export function board(mine: Side, theirs: Side = {}): Board {
  const session = extraGame(1, { p1: [], p2: [] });
  const myKey = session.state.turnPlayer as "p1" | "p2";
  const foeKey = myKey === "p1" ? "p2" : "p1";
  const set = (player: any, side: Side) => {
    clearField(player);
    for (const spec of side.trumps ?? []) putTrump(player, spec);
    for (const spec of side.field ?? []) putUnit(player, spec);
    setHand(player, side.hand ?? []);
    return player;
  };
  const me = set(session.state.players[myKey], mine);
  const foe = set(session.state.players[foeKey], theirs);
  refresh(session);
  return { session, me, foe, myKey, foeKey };
}

/** 例: "S5" */
export const code = (card: any): string => `${card.suit}${card.rank}`;

export const codes = (entries: any[]): string[] => entries.flatMap((e) => e.cards ?? [e]).map(code);
export const name = (unit: any) => codes([unit]).join("+");
export const fieldOf = (player: any): string[] => player.field.map(name);
export const unitOf = (player: any, card: string): any => player.field.find((u: any) => codes([u]).includes(card));
/** 装備兵にする */
export const arm = (player: any, card: string, more: string) => {
  const unit = unitOf(player, card);
  unit.cards.push(takeCard(player, more));
  Object.assign(unit, { componentId: "character.armedSoldier", kind: "装備兵" });
  return unit;
};
export const fog = (owner: any, target: any, amount: number, card: string) =>
  owner.fog.push({ id: `fog-${card}`, componentId: amount > 0 ? "fog.up" : "fog.down", card: takeCard(owner, card), bindings: { target: target.unitId, amount } });

/** 相手の番の、相手が何もしていないところまで進める */
export const toFoesTurn = ({ session, foeKey }: Board): void => {
  act(session, { action: "action.end" });
  passAll(session);
  if (session.state.turnPlayer !== foeKey) throw new Error("相手の番になっていない");
};

/** 手札のキーカードを札の名前で書いて、アクションを1つリクエストする */
export function play(session: GameSession, player: any, action: string, keys: readonly string[] = [], target?: string): void {
  const ids = keys.map((k) => player.hand.find((c: any) => code(c) === k).id);
  const { catalog, patterns } = waiting(session);
  const index = patterns.findIndex((p) =>
    p.kind === "ACTION" && catalog.actions[p.actionSelectionRef!].actionId === action &&
    ids.every((id) => catalog.cardSelections[p.keyCardSelectionRef!]?.cardIds.includes(id)) &&
    (!target || catalog.targetSelections[p.targetSelectionRef!]?.targetUnitId === target));
  if (index < 0) throw new Error(`選べない: ${action} ${keys}`);
  submit(session, index);
}

/** 今の番の人が、今リクエストできるか */
export const canPlay = (session: GameSession, action: string): boolean => findPattern(waiting(session), { action }) >= 0;

export function pass(session: GameSession): void {
  submit(session, waiting(session).patterns.findIndex((p) => p.kind === "PASS"));
}

/** 解決した（または無効になった）リクエスト */
export const resolved = (session: GameSession, id: string): any[] => (session.state.stage.history ?? []).filter((r: any) => r.actionId === id);

/** 途中で保存して、戻した対戦 */
export const saveAndLoad = (session: GameSession): GameSession =>
  GameSession.fromSnapshot(JSON.parse(JSON.stringify(session.createSnapshot())), extraRules);
