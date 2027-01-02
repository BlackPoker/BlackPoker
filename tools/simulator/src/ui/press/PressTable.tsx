/** 「カードを押して遊ぶ」の卓。中では、選ぶ欄と同じ「今できる手」から1つを選び、同じ送り方で渡すだけ（計算は pressPlan.ts） */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { DecisionRequest } from "../../domain/decision/DecisionRequest";
import { effectTextOf, getPresentationRules } from "../../engine/session/playtest/PresentationRules";
import { SeatText } from "../anime/seat";
import { RichCardText } from "../common/RichCardText";
import { buildUnitSetSelectionModel, describeInvalidSet, describeRequiredUnits, describeUnitParts, emptySelectionWarning, sumUnits } from "../decision/AttackerSelectionEditor";
import { describeWhatToChoose, EffectChoiceNote, isOpponentsEffect, isUnitOrderRequest, nameChoiceUnit, nameTargetUnit, RequiredFirstNote, targetUnitOf, UnitOrderProgress } from "../decision/EffectChoiceNote";
import { cardName, PlayingCard } from "../table/PlayingCard";
import type { TableLink } from "../table/TableArrows";
import { TableBoard, TableBoardProps } from "../table/TableBoard";
import { PACK_TOKEN, PressMark, PressToken, RARE_TOKEN } from "../table/tablePress";
import type { OpenDetail } from "../table/tableTypes";
import "./press.css";
import { boardTokens, BUTTON_ACTIONS, chooseMove, chosenTokens, confirmRef, firstDraft, isSameSet, litTokens, menuOf, moreNames, nextStarts, PayHow, placesOf, PressDraft, PressItem, PressMove, PressQuestion, PressResult, pressToken, questionOf, seatOf, stageOf } from "./pressPlan";

export interface PressAnswer {
  readonly ref: number;
  /** リクエストした後、続けて PASS するか（選ぶ欄の「リクエスト＆PASS」と同じ） */
  readonly autoPass: boolean;
  /** 解決するときに選ぶことになる、もう押してある札（防壁設置とオープン） */
  readonly laterToken?: PressToken;
}

export interface PressTableProps {
  readonly board: TableBoardProps;
  /** 今、自分が答える依頼。相手の番と、一覧で選んでいる間は省く */
  readonly request?: Readonly<DecisionRequest>;
  /** 依頼の名前。エラーで受け付けられなかった後は、同じ依頼でも変えて、もう一度選べるようにする */
  readonly attempt: string;
  /** ほかの窓が開いている */
  readonly isPaused?: boolean;
  /** 相手が動いている */
  readonly isWaiting?: boolean;
  /** 前に押した札。今の依頼の答えになるなら、もう一度は聞かない */
  readonly laterToken?: PressToken;
  /** 空振りや、自分が受けるダメージの知らせ */
  readonly warn: (move: PressMove) => string | undefined;
  readonly onAnswer: (answer: PressAnswer) => void;
  /** 選ぶ欄。省くと、開いたり閉じたりするボタンを出さない */
  readonly list?: { readonly isOpen: boolean; readonly onToggle: () => void };
  readonly onUndo: () => void;
  readonly canUndo: boolean;
}

const COST_NAMES: Readonly<Record<string, string>> = { B: "防壁", D: "手札", L: "ライフ", S: "キャラクター" };
const HOW: Readonly<Record<PayHow, string>> = { discard: "捨てる手札", drive: "ドライブする防壁", sacrifice: "墓地へ移すキャラクター" };

/** コストの記号を言葉にする。例: BL → 防壁1・ライフ1 */
export const costWords = (cost: string): string =>
  [...new Set(cost)].flatMap((k) => (k === "C" ? "この札をドライブ" : COST_NAMES[k] ? `${COST_NAMES[k]}${[...cost].filter((x) => x === k).length}` : [])).join("・");

/** 押す所の近くに出す窓。近くの札は、位置を測って決める（測れなければ、いつもの所） */
const PressWindow: React.FC<{ near?: PressToken; title: string; className?: string; children: React.ReactNode }> = ({ near, title, className = "", children }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<React.CSSProperties>();
  useLayoutEffect(() => {
    const table = ref.current?.parentElement;
    const card = near && table?.querySelector?.(`[data-anchor="${near}"]`);
    if (!ref.current || !table || !card) return setAt(undefined);
    const [box, base, own] = [card, table, ref.current].map((el) => el.getBoundingClientRect());
    const center = box.left + box.width / 2 - base.left;
    const above = box.top - base.top - own.height - 10;
    setAt({ left: Math.min(Math.max(center, own.width / 2 + 8), base.width - own.width / 2 - 8), top: above >= 8 ? above : Math.min(box.bottom - base.top + 10, base.height - own.height - 8), bottom: "auto" });
  }, [near]);
  return (
    <div ref={ref} role="dialog" aria-label={title} data-testid="press-window" className={`bp-press-window ${className}`} style={at}>
      {children}
    </div>
  );
};

export const PressTable: React.FC<PressTableProps> = ({ board, request, attempt, isPaused = false, isWaiting = false, laterToken, warn, onAnswer, list, onUndo, canUndo }) => {
  const { bottom, top, requests = [], anime } = board;
  const isPlaying = Boolean(anime?.playing);
  const question = useMemo(() => request && questionOf(request, seatOf(bottom), boardTokens(bottom, top, requests)), [request, bottom, top, requests]);

  // 選んでいる途中の様子は、その依頼の間だけ使う。依頼が替われば、初めから
  const [stored, setStored] = useState<{ readonly attempt: string; readonly draft: PressDraft; readonly warned?: { readonly text: string; readonly answer: PressAnswer } }>();
  const { draft, warned } = stored?.attempt === attempt ? stored : { draft: firstDraft(question), warned: undefined };
  const setDraft = (next: PressDraft) => setStored({ attempt, draft: next });
  const clear = () => setStored(undefined);

  // 同じ依頼に2度答えない（続けて2回押したとき）
  const answered = useRef<string>();
  const send = (answer: PressAnswer) => {
    if (answered.current === attempt) return;
    answered.current = attempt;
    onAnswer(answer);
  };
  const apply = (result: PressResult | undefined) => {
    if (!result) return;
    if (isPlaying) anime!.onSkipAll(); // 選び始めたら、残りの演出は待たない
    const { move, ref } = result.answer ?? {};
    if (ref === undefined) return setDraft(result.draft);
    const answer: PressAnswer = { ref, autoPass: move !== undefined && !move.isImmediate, ...(move?.asksLater && { laterToken: result.draft.picked[0] }) };
    const text = move && warn(move);
    if (text) setStored({ attempt, draft: result.draft, warned: { text, answer } });
    else send(answer);
  };
  const press = (token: PressToken) => {
    if (request && question) apply(pressToken(request, question, draft, token));
  };

  // もう押してある札が答えになるなら、聞かずに進む
  const known = question?.kind === "pick" ? question.items.find((i) => laterToken !== undefined && isSameSet(i.tokens, [laterToken])) : undefined;
  useEffect(() => {
    if (known && !isPaused && !isPlaying) send({ ref: known.ref, autoPass: false });
  }, [known, isPaused, isPlaying, attempt]);

  useEffect(() => {
    if (typeof window === "undefined" || isPaused) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.isComposing) clear();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isPaused, attempt]);

  const isAsking = Boolean(request && question && !known);
  const places = question?.kind === "start" && !draft.actionId ? placesOf(question.moves, draft.picked) : new Map<PressToken, PressMove[]>();
  const marks = useMemo((): ReadonlyMap<PressToken, PressMark> => {
    const out = new Map<PressToken, PressMark>();
    if (!request || !question || !isAsking || warned) return out;
    const lit = litTokens(request, question, draft);
    const chosen = chosenTokens(draft);
    const isIdle = question.kind === "start" && !draft.actionId;
    // 使えるかどうかは、押すまで書かない。どの手札も押せる形にして、使えない札は、押したときに知らせる
    if (isIdle) for (const { cardInstanceId } of bottom.handCards) out.set(`card:${cardInstanceId}`, { isQuiet: true });
    // 選び直しのための、始められる所（何か押した後も押せる）
    if (isIdle) for (const token of nextStarts(question.moves, [])) out.set(token, { isQuiet: true });
    // ブロックに出す札も、相手を押すまでは選び直せる
    if (question.kind === "block" && draft.picked.length > 0) for (const token of litTokens(request, question, { ...draft, picked: [] })) out.set(token, { isQuiet: true });
    for (const token of lit) if (!isIdle || draft.picked.length > 0) out.set(token, { isSoft: isIdle });
    // 枠が太くなるだけでは分かりにくいので、選んだ札は形でも見せる。アタッカーは決めた後と同じ形に、ほかは ✓（ブロックは矢印で結ぶ）
    for (const token of chosen) out.set(token, { isOn: true, ...(question.kind === "pick" && (isAttackRequest(request) ? { isAttacker: true } : { label: "✓" })) });
    for (const [token, moves] of places) {
      const [move] = moves;
      out.set(token, { label: moves.map((m) => m.name).join("／"), note: token.startsWith("zone:") && moves.length === 1 ? costWords(move.cost) : undefined });
    }
    return out;
  }, [request, question, draft, warned, isAsking, bottom]);

  const links = useMemo(() => Object.entries(draft.blocks).flatMap(([attacker, blockers]) => blockers.map((blocker): TableLink => ({ from: `unit:${blocker}`, to: `unit:${attacker}`, kind: "block" }))), [draft.blocks]);

  const overlay = (open: OpenDetail) => {
    if (isWaiting) return <div className="bp-press-side"><span className="bp-press-wait" role="status">相手の番</span></div>;
    return (
      <>
        {/* 真ん中に出る窓は、演出が終わってから */}
        {isAsking && request && question && !(isPlaying && question.kind === "window") && (
          <Asking {...{ request, question, draft, warned: warned?.text, board, open, clear, places }}
            onUse={() => warned && send(warned.answer)}
            onChoose={(move) => apply(chooseMove(question, draft, move))}
            onAnswer={(ref) => send({ ref, autoPass: false })}
            onStart={(move) => apply({ draft, answer: { ref: move.ref, move } })}
          />
        )}
        <div className="bp-press-tools">
          <button type="button" onClick={onUndo} disabled={!canUndo} title={canUndo ? "直前の操作を取り消します" : "戻せる操作はありません"}>↶ 1つ戻る</button>
          {list && <button type="button" onClick={list.onToggle} aria-pressed={list.isOpen}>{list.isOpen ? "カードで選ぶ" : "一覧から選ぶ"}</button>}
        </div>
      </>
    );
  };

  // 一覧を開いている間は、盤面の印と矢印も、設定がオフのときと同じに戻す
  return <TableBoard {...board} press={{ ...(!list?.isOpen && { marks, links }), onPress: press, overlay }} />;
};

/** アタッカーを選ぶところか */
const isAttackRequest = ({ source }: Readonly<DecisionRequest>): boolean => source.type === "EFFECT_RESOLUTION" && source.sourceActionId === "action.attack";

interface AskingProps {
  readonly request: Readonly<DecisionRequest>;
  readonly question: PressQuestion;
  readonly draft: PressDraft;
  readonly warned?: string;
  readonly board: TableBoardProps;
  readonly places: ReadonlyMap<PressToken, readonly PressMove[]>;
  readonly open: OpenDetail;
  readonly clear: () => void;
  readonly onUse: () => void;
  readonly onChoose: (move: PressMove) => void;
  readonly onAnswer: (ref: number) => void;
  /** 場のボタンのアクション */
  readonly onStart: (move: PressMove) => void;
}

/** 自分が答える番に、卓に重ねるもの：場のボタン、次に押す所の案内、小さな窓 */
const Asking: React.FC<AskingProps> = ({ request, question, draft, warned, board, places, open, clear, onUse, onChoose, onAnswer, onStart }) => {
  const { bottom } = board;
  const { source } = request;
  const isAttack = isAttackRequest(request);
  const nameOf = (token: PressToken): string => {
    const card = bottom.handCards.find((c) => `card:${c.cardInstanceId}` === token);
    return card ? cardName(card) : "この札";
  };
  const cancel = <button type="button" className="bp-press-cancel" onClick={clear}>やめる</button>;

  if (question.kind === "window") return <ChoiceWindow request={request} items={question.items} owner={bottom.playerKey} onAnswer={onAnswer} />;

  if (question.kind === "start") {
    const { moves, passRef } = question;
    const menu = draft.actionId ? [] : draft.place ? places.get(draft.place) ?? [] : menuOf(moves, draft.picked);
    const stage = draft.actionId ? stageOf(moves, { ...draft, actionId: draft.actionId }) : undefined;
    const name = moves.find((m) => m.actionId === draft.actionId)?.name;
    const more = draft.actionId ? [] : moreNames(moves, draft.picked);
    /** 押した切札や兵士を、大きく見る。押すと選ぶことになるので、ここからも開けるようにする */
    const [unitId] = draft.picked.flatMap((t) => (t.startsWith("unit:") ? t.slice("unit:".length) : []));
    const isTrump = bottom.trumps?.some((t) => t.unitId === unitId);
    const detail = draft.picked[0] === PACK_TOKEN ? { kind: "pack" as const, playerKey: bottom.playerKey } : unitId && { kind: isTrump ? "trump" as const : "unit" as const, playerKey: bottom.playerKey, unitId };
    const look = detail && <button type="button" className="bp-press-cancel" onClick={() => open(detail)}>くわしく見る</button>;
    const guide = stage?.kind === "pay" ? `${name}：${HOW[stage.how]}を${stage.left > 1 ? `、あと${stage.left}枚` : ""}押す`
      : stage?.kind === "target" ? `${name}：どれに使うか、札を押す`
      : draft.isMiss ? "この札は、今は使えません"
      : places.size > 0 ? `${nameOf(draft.picked[0])}：行き先を押す`
      : draft.picked.length > 0 && menu.length === 0 ? "一緒に使う札を押す"
      : "";
    return (
      <>
        {draft.picked.length === 0 && !warned && (
          <div className="bp-press-side" data-testid="press-buttons">
            {BUTTON_ACTIONS.flatMap((id) => moves.find((m) => m.actionId === id) ?? []).map((m) => (
              <button key={m.actionId} type="button" className={`bp-press-big ${m.actionId === "action.attack" ? "bp-press-strong" : ""}`} onClick={() => onStart(m)}>{m.name}</button>
            ))}
            {passRef !== undefined && <button type="button" className="bp-press-big" title="Pキーを押してもパスできます" onClick={() => onAnswer(passRef)}>パス</button>}
          </div>
        )}
        {!warned && draft.picked.length === 0 && <div className="bp-press-required"><RequiredFirstNote request={request} /></div>}
        {warned && (
          <PressWindow near={draft.picked[0]} title="確かめ">
            <p><RichCardText text={warned} /></p>
            <button type="button" className="bp-press-choice" onClick={onUse}><b>使う</b></button>
            {cancel}
          </PressWindow>
        )}
        {!warned && menu.length > 0 && (
          <PressWindow key={draft.place ?? draft.picked.join()} near={draft.place ?? draft.picked[0]} title="アクションを選ぶ">
            {menu.map((m) => (
              <button key={m.actionId} type="button" className="bp-press-choice" onClick={() => onChoose(m)}><b>{m.name}</b>{m.cost && <small>{costWords(m.cost)}</small>}</button>
            ))}
            {look}
            {cancel}
          </PressWindow>
        )}
        {!warned && guide && menu.length === 0 && (
          <Guide>
            <span>{guide}{more.length > 0 && <small>もう1枚押すと：{more.slice(0, 3).join("、")}{more.length > 3 && ` ほか${more.length - 3}つ`}</small>}</span>
            {draft.picked.length > 0 && <>{look}{cancel}</>}
          </Guide>
        )}
      </>
    );
  }

  const ref = confirmRef(request, question, draft);
  const isEmpty = question.kind === "block" ? !Object.values(draft.blocks).some((b) => b.length > 0) : draft.picked.length === 0;
  const isBlock = question.kind === "block";
  const canSkip = isEmpty && ref !== undefined;
  const button = isBlock ? (canSkip ? "ブロックしない" : "これでブロック") : isAttack ? (canSkip ? "アタックしない" : "これでアタック") : canSkip ? (isUnitOrderRequest(request) ? "並べ替えない" : "選ばない") : "これに決める";
  const action = source.type === "EFFECT_RESOLUTION" ? getPresentationRules().actions.find((a) => a.id === source.sourceActionId) : undefined;
  const guide = isBlock ? (draft.picked.length > 0 ? "ブロックする相手（アタッカー）を押す" : litTokens(request, question, draft).size > 0 ? "ブロックに出す札を押す" : "「これでブロック」を押す")
    : isAttack ? "アタックする兵士を押す"
    : `${isOpponentsEffect(request) ? "相手の" : ""}${action ? `${action.name}：` : ""}${describeWhatToChoose(request)?.replace("盤面をタップしても選べます。", "") ?? "札を押して選びます。"}`;
  const notes = isBlock ? blockNotes(request, draft) : notesFor(request, draft, ref !== undefined);
  const text = isBlock || isAttack || !action ? undefined : effectTextOf(action);
  return (
    <>
      {(isBlock || !question.isOne) && (
        <div className="bp-press-side" data-testid="press-buttons">
          <button type="button" className={`bp-press-big ${canSkip ? "" : "bp-press-strong"}`} disabled={ref === undefined} onClick={() => ref !== undefined && onAnswer(ref)}>{button}</button>
        </div>
      )}
      <Guide>
        <span>
          <RichCardText text={guide} />
          {isUnitOrderRequest(request) && <div className="bp-press-order"><UnitOrderProgress request={request} /></div>}
          {notes.map((note) => <small key={note}><RichCardText text={note} /></small>)}
          {text && <details><summary>公式の文</summary><RichCardText text={text} /></details>}
        </span>
      </Guide>
    </>
  );
};

/** ここまでのブロックの組。例: 相手の 一般兵 ♣6 ← 一般兵 ♥9 */
function blockNotes(request: Readonly<DecisionRequest>, { blocks }: PressDraft): string[] {
  const pairs = Object.entries(blocks).filter(([, blockers]) => blockers.length > 0);
  const name = (id: string) => nameChoiceUnit(request, id);
  return pairs.length === 0 ? [] : [...pairs.map(([attacker, blockers]) => `${name(attacker)} ← ${blockers.map(name).join(" + ")}`), "押した札をもう一度押すと、外れます"];
}

/** 途中で選ぶときに、決めるのに要ること。選ぶ欄と同じ計算から出す */
function notesFor(request: Readonly<DecisionRequest>, draft: PressDraft, canConfirm: boolean): string[] {
  const { source } = request;
  const ids = draft.picked.map((t) => t.slice("unit:".length));
  const isUnitSet = buildUnitSetSelectionModel(request).isUnitSetSelection;
  const { count, totalSize, target: sized } = sumUnits(request, ids);
  const target = targetUnitOf(request);
  const isEmpty = ids.length === 0;
  return [
    isAttackRequest(request) && !isEmpty && `${ids.map((id) => nameChoiceUnit(request, id)).join("、")} でアタック`,
    target && `対象：${nameTargetUnit(target, request)}`,
    isUnitSet && sized && `選んだ${count}体のサイズの合計：${totalSize}／対象のサイズ：${sized.currentSize ?? "?"}`,
    isUnitSet && describeUnitParts(request),
    source.type === "EFFECT_RESOLUTION" && source.requiredUnitIds?.length && describeRequiredUnits(request),
    isUnitSet && canConfirm && isEmpty && emptySelectionWarning(request),
    isUnitSet && !canConfirm && describeInvalidSet(request, ids),
  ].filter((note): note is string => Boolean(note));
}

const Guide: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="bp-press-guide" role="status" data-testid="press-guide">{children}</div>;

/** 盤面に見えていないものから選ぶ窓。札があれば絵で、なければ文で並べる */
const ChoiceWindow: React.FC<{ request: Readonly<DecisionRequest>; items: readonly PressItem[]; owner: string; onAnswer: (ref: number) => void }> = ({ request, items, owner, onAnswer }) => {
  const title = request.source.type === "ZONE_TOP_SELECTION" ? "墓地の一番上にする札を選ぶ" : request.source.type === "TRIGGER_ORDER" ? "先に処理するものを選ぶ" : "1つ選ぶ";
  return (
    <PressWindow title={title} className="bp-press-list">
      <p>{title}</p>
      <EffectChoiceNote request={request} />
      <div className="bp-press-items">
        {items.map(({ ref, label, cards }) => {
          const note = /（(.+)）$/.exec(label)?.[1]; // 例: 今のまま
          return cards.length > 0 ? (
            <button key={ref} type="button" className="bp-press-card" aria-label={label} onClick={() => onAnswer(ref)}>
              <span>{cards.map((card, i) => <PlayingCard key={i} card={card} owner={owner} />)}</span>
              {note && <small>{note}</small>}
            </button>
          ) : (
            <button key={ref} type="button" className="bp-press-choice" onClick={() => onAnswer(ref)}><b><SeatText text={label} /></b></button>
          );
        })}
      </div>
    </PressWindow>
  );
};
