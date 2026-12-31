/**
 * 「カードを押して遊ぶ」の計算。エンジンが渡す「今できる手」の一覧（DecisionRequest）を、押した所で絞り込むだけで、
 * ルール、記録、AI には触らない。押す所は、アクションの名前でなく、定義（キーカード、効果の初めの命令、起動条件の切札）から決める。
 */
import type { TargetSelection } from "../../domain/decision/DecisionCatalog";
import type { DecisionRequest } from "../../domain/decision/DecisionRequest";
import type { CardView } from "../../domain/decision/PlayerObservation";
import { effectStepsOf, getPresentationRules } from "../../engine/session/playtest/PresentationRules";
import { AttackerBlockMap, canAssignBlocker, findExactMatchPatternRef, isBlockAssignmentRequest } from "../decision/blockAssignmentUtils";
import { requiredUnitsOf } from "../decision/AttackerSelectionEditor";
import { cardSearchOf, isUnitOrderRequest, nameSearchZone } from "../decision/EffectChoiceNote";
import { BULWARKS, FIELD, PACK_TOKEN, PressToken, RARE_TOKEN, STAGE } from "../table/tablePress";

type Request = Readonly<DecisionRequest>;

/** 今できる手の1つ */
export interface PressMove {
  /** エンジンに渡す答えの番号 */
  readonly ref: number;
  readonly actionId: string;
  readonly name: string;
  readonly cost: string;
  readonly isImmediate: boolean;
  /** 始めるときに押すもの。どれか1組を押す。押す所がなければ空（場のボタンのアクションと、一覧からだけ選べる手） */
  readonly starts: readonly (readonly PressToken[])[];
  /** 札の行き先。なければ、押した後に小さな窓で名前を選ぶ */
  readonly place?: PressToken;
  readonly target?: PressToken;
  readonly pays: readonly Pay[];
  /** 押した札を、解決するときに選ぶか（防壁設置とオープン）。今の答えには入らない */
  readonly asksLater: boolean;
}
export type PayHow = "discard" | "drive" | "sacrifice";
export interface Pay {
  readonly token: PressToken;
  readonly how: PayHow;
}

/** 押す人の、手札と切札 */
export interface PressSeat {
  readonly handIds: readonly string[];
  readonly trumps: readonly { readonly unitId: string; readonly componentId?: string; readonly face?: string }[];
}

/** 卓に出している、1人分の盤面（PlayerBoardViewModel）のうち、ここで使うもの */
export interface PressSide {
  readonly playerKey: string;
  readonly handCards: readonly { readonly cardInstanceId?: string }[];
  readonly fieldUnits: readonly { readonly unitId: string }[];
  readonly trumps?: PressSeat["trumps"];
}
export const seatOf = ({ handCards, trumps = [] }: PressSide): PressSeat => ({ handIds: handCards.flatMap((c) => c.cardInstanceId ?? []), trumps });

/** 盤面で押せる所の全部。相手の手札は、中身が見えないので入れない */
export function boardTokens(bottom: PressSide, top: PressSide, requests: readonly { readonly id: string }[]): ReadonlySet<PressToken> {
  const sides = [bottom, top];
  return new Set([
    ...seatOf(bottom).handIds.map((id) => `card:${id}`),
    ...sides.flatMap((side) => [...side.fieldUnits, ...(side.trumps ?? [])]).map((u) => `unit:${u.unitId}`),
    ...requests.map((r) => `req:${r.id}`),
    ...sides.map((side) => `player:${side.playerKey}`),
  ]);
}

/** 場のボタンで始めるアクション。キーカードも、キーユニットも、切札もない */
export const BUTTON_ACTIONS: readonly string[] = ["action.attack", "action.end"];

const within = (a: readonly string[], b: readonly string[]) => a.every((x) => b.includes(x));
export const isSameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && within(a, b);

/** 起動条件に書いてある「この切札が表であること」の、切札の名前 */
function trumpsIn(condition: unknown): string[] {
  if (!condition || typeof condition !== "object") return [];
  return Object.entries(condition).flatMap(([key, value]) => (key === "activeComponent" ? [value.component] : trumpsIn(value)));
}

function targetToken(target?: TargetSelection): PressToken | undefined {
  switch (target?.targetType) {
    case "unit": return `unit:${target.targetUnitId}`;
    case "request": return `req:${target.targetRequestId}`;
    case "player": return `player:${target.targetPlayerKey}`;
    default: return undefined;
  }
}

/** 今できる手の全部に、どこを押せば始まるかと、行き先を付ける */
export function movesOf({ catalog, patterns }: Request, me: PressSeat): PressMove[] {
  return patterns.flatMap((p, ref): PressMove[] => {
    if (p.actionSelectionRef === undefined) return [];
    const { actionId, actionName, cost = "", speed } = catalog.actions[p.actionSelectionRef];
    const keyCards = catalog.cardSelections[p.keyCardSelectionRef ?? -1]?.cardIds ?? [];
    const keyUnits = catalog.unitSelections[p.keyUnitSelectionRef ?? -1]?.unitIds ?? [];
    const pay = catalog.costPayments[p.costPaymentRef ?? -1];
    const target = targetToken(catalog.targetSelections[p.targetSelectionRef ?? -1]);
    const action = getPresentationRules().actions.find((a) => a.id === actionId);
    const [firstStep, firstArgs] = effectStepsOf(actionId)[0] ?? [];
    const isFromHand = keyCards.length > 0 && within(keyCards, me.handIds);
    const hasNoKey = keyCards.length === 0 && keyUnits.length === 0;
    const setsHandCard = hasNoKey && firstStep === "selectCards" && firstArgs.zone === "hand" && !firstArgs.player && /^summon/.test(action?.type ?? "");
    const opensTrump = hasNoKey && firstStep === "selectTrump" && firstArgs.turnTo === "up";

    const discards = pay?.discardedCardIds ?? [];
    const starts = (): PressToken[][] => {
      if (BUTTON_ACTIONS.includes(actionId)) return [];
      if (isFromHand) return [keyCards.map((id) => `card:${id}`)];
      if (keyCards.length > 0 || action?.type === "rareCardOperation") return [[RARE_TOKEN]];
      if (keyUnits.length > 0) return [keyUnits.map((id) => `unit:${id}`)];
      // 防壁にする札は、コストで捨てる札と別のもの
      if (setsHandCard) return me.handIds.filter((id) => !discards.includes(id)).map((id) => [`card:${id}`]);
      if (opensTrump) return me.trumps.filter((t) => t.face === "down").map((t) => [`unit:${t.unitId}`]);
      if (action?.type === "packOperation") return [[PACK_TOKEN]];
      const names = trumpsIn(action?.activationCondition);
      return me.trumps.filter((t) => t.face === "up" && names.includes(t.componentId ?? "")).map((t) => [`unit:${t.unitId}`]);
    };
    const place = (): PressToken | undefined => {
      if (setsHandCard) return BULWARKS;
      if (isFromHand) return target ?? (/^summon/.test(action?.type ?? "") ? FIELD : STAGE);
      return keyUnits.length > 0 ? target : undefined;
    };
    return [{
      ref, actionId, name: actionName, cost: cost.replace(/\$/g, ""), isImmediate: speed === "immediate", starts: starts(), place: place(), target, asksLater: setsHandCard || opensTrump,
      pays: [
        ...(pay?.drivenBulwarkUnitIds ?? []).map((id): Pay => ({ token: `unit:${id}`, how: "drive" })),
        ...(pay?.sacrificedUnitIds ?? []).map((id): Pay => ({ token: `unit:${id}`, how: "sacrifice" })),
        ...discards.map((id): Pay => ({ token: `card:${id}`, how: "discard" })),
      ],
    }];
  });
}

const perAction = (moves: readonly PressMove[]): PressMove[] => moves.filter((m, i) => moves.findIndex((x) => x.actionId === m.actionId) === i);
const isStartedBy = (move: PressMove, picked: readonly PressToken[]) => move.starts.some((s) => isSameSet(s, picked));

/** 押したものだけで始まる手の、行き先。行き先ごとに、アクションを1つずつ */
export function placesOf(moves: readonly PressMove[], picked: readonly PressToken[]): Map<PressToken, PressMove[]> {
  const places = new Map<PressToken, PressMove[]>();
  if (picked.length === 0) return places;
  for (const move of moves) if (move.place && isStartedBy(move, picked)) places.set(move.place, [...(places.get(move.place) ?? []), move]);
  return new Map([...places].map(([token, list]) => [token, perAction(list)]));
}

/** 押したものだけで始まる手のうち、行き先がなく、名前で選ぶもの（切札、パック、レアカードなど） */
export const menuOf = (moves: readonly PressMove[], picked: readonly PressToken[]): PressMove[] =>
  picked.length === 0 ? [] : perAction(moves.filter((m) => !m.place && isStartedBy(m, picked)));

/** 続けて押すと、2枚以上で始まる手になる所。何も押していなければ、始められる所の全部 */
export const nextStarts = (moves: readonly PressMove[], picked: readonly PressToken[]): Set<PressToken> =>
  new Set(moves.flatMap((m) => m.starts.filter((s) => within(picked, s)).flat()).filter((t) => !picked.includes(t)));

/** もう1枚か2枚押すと始まるアクションの名前 */
export const moreNames = (moves: readonly PressMove[], picked: readonly PressToken[]): string[] =>
  picked.length === 0 ? [] : [...new Set(moves.filter((m) => m.starts.some((s) => s.length > picked.length && within(picked, s))).map((m) => m.name))];

/** アクションを決めた後の、次にすること */
export type MoveStage =
  | { readonly kind: "pay"; readonly how: PayHow; readonly left: number; readonly lit: ReadonlySet<PressToken> }
  | { readonly kind: "target"; readonly lit: ReadonlySet<PressToken> }
  | { readonly kind: "done"; readonly move: PressMove }
  | { readonly kind: "none" };

export interface MoveChoice {
  readonly actionId: string;
  readonly picked: readonly PressToken[];
  readonly paid: readonly PressToken[];
  readonly target?: PressToken;
}

/** 決めたことに合う手。行き先を先に押していれば、それに合う払い方だけが残る */
export const matchingMoves = (moves: readonly PressMove[], { actionId, picked, paid, target }: MoveChoice): PressMove[] =>
  moves.filter((m) => m.actionId === actionId && isStartedBy(m, picked) && within(paid, m.pays.map((p) => p.token)) && (!target || m.target === target));

/** 払い方が1通りなら聞かない。対象のユニットは、1つしかなくても押してもらう（うっかり防止） */
export function stageOf(moves: readonly PressMove[], choice: MoveChoice): MoveStage {
  const rest = matchingMoves(moves, choice);
  if (rest.length === 0) return { kind: "none" };
  const payKey = (m: PressMove) => m.pays.map((p) => p.token).sort().join();
  if (new Set(rest.map(payKey)).size > 1) {
    const { paid } = choice;
    // どの払い方にも入っている札は、聞かなくても決まっている
    const isShared = (token: PressToken) => rest.every((m) => m.pays.some((p) => p.token === token));
    const open = rest.flatMap((m) => m.pays).filter((p) => !paid.includes(p.token) && !isShared(p.token));
    const { how } = open[0];
    const left = rest[0].pays.filter((p) => p.how === how && !paid.includes(p.token) && !isShared(p.token)).length;
    return { kind: "pay", how, left, lit: new Set(open.filter((p) => p.how === how).map((p) => p.token)) };
  }
  const targets = new Set(rest.flatMap((m) => m.target ?? []));
  if (targets.size > 1 || (!choice.target && [...targets].some((t) => t.startsWith("unit:")))) return { kind: "target", lit: targets };
  return { kind: "done", move: rest[0] };
}

/** 途中で選ぶときの、答えの1つ。tokens は、盤面で押すもの */
export interface PressItem {
  readonly ref: number;
  readonly tokens: readonly PressToken[];
  readonly label: string;
  readonly cards: readonly CardView[];
}

export function itemsOf(request: Request): PressItem[] {
  const { catalog, patterns } = request;
  // 墓地の一番上の選択は、答えに札の中身が付いていない。本人に見えている墓地から探す
  const graves = request.observation.players.flatMap((p) => p.grave).flatMap((e): readonly CardView[] => ("cards" in e ? e.cards ?? [] : [e as CardView]));
  return patterns.map((p, ref): PressItem => {
    const order = catalog.orderSelections?.[p.orderSelectionRef ?? -1];
    if (order) return { ref, tokens: isUnitOrderRequest(request) ? order.orderedIds.slice(-1).map((id) => `unit:${id}`) : [], label: order.summary ?? "この順番", cards: [] };
    const effect = catalog.effectSelections[p.effectSelectionRef ?? -1];
    const token = targetToken(effect?.targetSelection);
    const kind = effect?.selectionType === "card" || effect?.selectionType === "unit" ? effect.selectionType : undefined;
    const values = effect?.selectedValues ?? [];
    return {
      ref,
      tokens: token ? [token] : kind ? values.map((v) => `${kind}:${v}`) : [],
      label: cardSearchOf(request) ? nameSearchZone(request, values[0]) : effect?.summary || values.join("、") || "選ばない",
      cards: effect?.cards ?? (kind === "card" ? graves.filter((c) => values.includes(c.cardInstanceId!)) : []),
    };
  });
}

/** 今、何に答えるところか */
export type PressQuestion =
  | { readonly kind: "start"; readonly moves: readonly PressMove[]; readonly passRef?: number }
  | { readonly kind: "block"; readonly attackers: readonly string[]; readonly blockers: readonly string[] }
  /** 盤面に見えている札を押して選ぶ。isOne は、どの答えも1つだけ選ぶもの。required は、必ず選ぶもの（アタックするときの巨人） */
  | { readonly kind: "pick"; readonly items: readonly PressItem[]; readonly isOne: boolean; readonly required: readonly PressToken[] }
  /** 盤面に見えていないものがあるので、小さな窓に並べる */
  | { readonly kind: "window"; readonly items: readonly PressItem[] };

const unique = (ids: readonly string[]) => [...new Set(ids)];

/** onBoard は、盤面で押せる所の全部 */
export function questionOf(request: Request, me: PressSeat, onBoard: ReadonlySet<PressToken>): PressQuestion {
  if (request.source.type === "ACTION_REQUEST") {
    const passRef = request.patterns.findIndex((p) => p.kind === "PASS");
    return { kind: "start", moves: movesOf(request, me), ...(passRef >= 0 && { passRef }) };
  }
  if (isBlockAssignmentRequest(request)) {
    const assignments = request.catalog.effectSelections.flatMap((e) => e.assignments ?? []);
    const { attackerUnitIds, candidateBlockerUnitIds } = request.blockAssignmentStreamMeta ?? {};
    return { kind: "block", attackers: attackerUnitIds ?? unique(assignments.map((a) => a.sourceUnitId)), blockers: candidateBlockerUnitIds ?? unique(assignments.flatMap((a) => a.selectedUnitIds)) };
  }
  const items = itemsOf(request);
  const isOnBoard = items.some((i) => i.tokens.length > 0) && items.every((i) => i.tokens.every((t) => onBoard.has(t)));
  const required = requiredUnitsOf(request).map((id): PressToken => `unit:${id}`);
  return isOnBoard ? { kind: "pick", items, isOne: required.length === 0 && items.every((i) => i.tokens.length === 1), required } : { kind: "window", items };
}

/** 選んでいる途中の様子 */
export interface PressDraft {
  readonly picked: readonly PressToken[];
  /** アクションが2つ以上残った行き先。小さな窓で、名前を選ぶ */
  readonly place?: PressToken;
  readonly actionId?: string;
  readonly paid: readonly PressToken[];
  readonly target?: PressToken;
  readonly blocks: AttackerBlockMap;
  /** 今は使えない札を押した */
  readonly isMiss?: boolean;
}
export const EMPTY_DRAFT: PressDraft = { picked: [], paid: [], blocks: {} };
/** 選び始めの様子。必ず選ぶものは、初めから選んである */
export const firstDraft = (question?: PressQuestion): PressDraft => (question?.kind === "pick" && question.required.length > 0 ? { ...EMPTY_DRAFT, picked: question.required } : EMPTY_DRAFT);

/** 押した後の様子。answer があれば、それをエンジンに渡す。move は、アクションを始めるときの手 */
export interface PressResult {
  readonly draft: PressDraft;
  readonly answer?: { readonly ref: number; readonly move?: PressMove };
}

const toggled = (list: readonly PressToken[], token: PressToken) => (list.includes(token) ? list.filter((t) => t !== token) : [...list, token]);
const unassigned = (blocks: AttackerBlockMap, blocker: string): AttackerBlockMap => Object.fromEntries(Object.entries(blocks).map(([a, list]) => [a, list.filter((b) => b !== blocker)]));
/** 今の組み方に足して、このブロッカーを、どれかのアタッカーに付けられるか */
const canBlock = (request: Request, attackers: readonly string[], blocks: AttackerBlockMap, blocker: string): boolean =>
  attackers.some((a) => canAssignBlocker(blocks, a, blocker, request.catalog.effectSelections, request.blockAssignmentStream));
const blocksOf = (attackers: readonly string[], blocks: AttackerBlockMap): AttackerBlockMap => Object.fromEntries(attackers.map((a) => [a, blocks[a] ?? []]));

/** アクションを決める。もう聞くことがなければ、答えになる */
export function chooseMove(question: PressQuestion, draft: PressDraft, move: PressMove): PressResult {
  return settle(question, { ...draft, place: undefined, actionId: move.actionId, target: move.place && move.place === move.target ? move.target : undefined });
}
function settle(question: PressQuestion, draft: PressDraft): PressResult {
  if (question.kind !== "start" || !draft.actionId) return { draft };
  const stage = stageOf(question.moves, { ...draft, actionId: draft.actionId });
  if (stage.kind === "done") return { draft, answer: { ref: stage.move.ref, move: stage.move } };
  return { draft: stage.kind === "none" ? EMPTY_DRAFT : draft };
}

/** 今、押すと進む所 */
export function litTokens(request: Request, question: PressQuestion, draft: PressDraft): ReadonlySet<PressToken> {
  switch (question.kind) {
    case "start": {
      if (!draft.actionId) return nextStarts(question.moves, draft.picked);
      const stage = stageOf(question.moves, { ...draft, actionId: draft.actionId });
      return stage.kind === "pay" || stage.kind === "target" ? stage.lit : new Set();
    }
    case "block": {
      const { effectSelections } = request.catalog;
      const held = draft.picked[0]?.slice("unit:".length);
      if (!held) return new Set(question.blockers.filter((b) => !Object.values(draft.blocks).some((list) => list.includes(b)) && canBlock(request, question.attackers, draft.blocks, b)).map((b) => `unit:${b}`));
      return new Set(question.attackers.filter((a) => canAssignBlocker(unassigned(draft.blocks, held), a, held, effectSelections, request.blockAssignmentStream)).map((a) => `unit:${a}`));
    }
    case "pick":
      return new Set(question.items.filter((i) => within(draft.picked, i.tokens)).flatMap((i) => i.tokens).filter((t) => !draft.picked.includes(t)));
    case "window":
      return new Set();
  }
}

/** 選んである所 */
export const chosenTokens = (draft: PressDraft): ReadonlySet<PressToken> =>
  new Set([...draft.picked, ...draft.paid, ...(draft.target ? [draft.target] : []), ...Object.values(draft.blocks).flat().map((id) => `unit:${id}`)]);

/** 1か所押す。何も起きないなら undefined */
export function pressToken(request: Request, question: PressQuestion, draft: PressDraft, token: PressToken): PressResult | undefined {
  const lit = litTokens(request, question, draft);
  const base: PressDraft = { ...draft, isMiss: undefined };
  switch (question.kind) {
    case "start": {
      const { moves } = question;
      if (draft.actionId) {
        if (draft.paid.includes(token)) return { draft: { ...base, paid: toggled(draft.paid, token) } };
        if (!lit.has(token)) return undefined;
        const { kind } = stageOf(moves, { ...draft, actionId: draft.actionId });
        return settle(question, kind === "pay" ? { ...base, paid: [...draft.paid, token] } : { ...base, target: token });
      }
      const here = placesOf(moves, draft.picked).get(token);
      // 押した札そのものが行き先でもあるとき（自分を対象にする交渉）は、押し直しただけかもしれないので、窓で確かめる
      if (here) return here.length === 1 && !draft.picked.includes(token) ? chooseMove(question, base, here[0]) : { draft: { ...base, place: token } };
      const picks = (picked: readonly PressToken[]): PressResult => ({ draft: { ...base, place: undefined, picked } });
      if (draft.picked.includes(token)) return picks(toggled(draft.picked, token));
      if (lit.has(token)) return picks([...draft.picked, token]);
      if (nextStarts(moves, []).has(token)) return picks([token]); // 一緒には使えない札なら、そちらに選び直す
      return token.startsWith("card:") ? { draft: { ...EMPTY_DRAFT, isMiss: true } } : undefined;
    }
    case "block": {
      const id = token.slice("unit:".length);
      const { attackers, blockers } = question;
      const held = draft.picked[0]?.slice("unit:".length);
      const assign = (blocker: string, attacker: string): PressResult => {
        const rest = unassigned(draft.blocks, blocker);
        return { draft: { ...base, picked: [], blocks: { ...rest, [attacker]: [...(rest[attacker] ?? []), blocker] } } };
      };
      if (held && lit.has(token)) return assign(held, id);
      if (!blockers.includes(id)) return undefined;
      if (held === id || Object.values(draft.blocks).some((list) => list.includes(id))) return { draft: { ...base, picked: [], blocks: unassigned(draft.blocks, id) } };
      return attackers.length > 1 ? { draft: { ...base, picked: [token] } } : assign(id, attackers[0]);
    }
    case "pick": {
      if (question.isOne) {
        const item = question.items.find((i) => i.tokens[0] === token);
        return item && { draft, answer: { ref: item.ref } };
      }
      if (question.required.includes(token)) return undefined;
      return lit.has(token) || draft.picked.includes(token) ? { draft: { ...base, picked: toggled(draft.picked, token) } } : undefined;
    }
    case "window":
      return undefined;
  }
}

/** 「これで決める」を押したときの答え。今の選び方では決められなければ undefined */
export function confirmRef(request: Request, question: PressQuestion, draft: PressDraft): number | undefined {
  if (question.kind === "block") return findExactMatchPatternRef(blocksOf(question.attackers, draft.blocks), request.catalog.effectSelections, request.blockAssignmentStream) ?? undefined;
  if (question.kind === "pick") return question.items.find((i) => isSameSet(i.tokens, draft.picked))?.ref;
  return undefined;
}
