import { GameSession } from "../../engine/session/GameSession";
import { DecisionRequest } from "../../domain/decision/DecisionRequest";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { resolveKeyCardVisibilityOnRequest } from "../../engine/rules/keyCardUtils";

/**
 * 見えない札の ID が、AI と画面に渡すデータに出ていないかを調べる道具。
 *
 * 「見てよい札」だけを下の表に書き、残りは全部「見えない札」として調べる。
 * 新しい置き場（配列でも、cards を持つ入れ物でもよい）を足して、表に何も書かなければ、その置き場の札は見えない札として扱われる。
 * 根拠は公式ルールの「公開レベル」（source/common/public-level.csv）。
 */

type Rule = (entry: any, owner: any) => boolean;
const never: Rule = () => false;
const always: Rule = () => true;
const faceUp: Rule = (unit) => unit?.face !== "down";

/** 置き場ごとに、持ち主が見てよい札と、相手が見てよい札 */
const VISIBLE: Record<string, { owner: Rule; opponent: Rule }> = {
  life: { owner: never, opponent: never },
  hand: { owner: always, opponent: never },
  field: { owner: always, opponent: faceUp },
  fog: { owner: always, opponent: always },
  grave: { owner: always, opponent: never }, // 一番上の1枚だけは、下の visibleCardIds で足す
  trump: { owner: always, opponent: faceUp },
  trumps: { owner: always, opponent: faceUp },
  pack: { owner: (_, p) => p.pack?.opened === true, opponent: never },
  rareCards: { owner: always, opponent: never },
};

/** 札（id とマークを持つもの）の ID を、入れ子の中まで全部集める */
export function cardIds(value: any): string[] {
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap(cardIds);
  if (typeof value.id === "string" && value.suit !== undefined && !Array.isArray(value.cards)) return [value.id];
  return Object.values(value).flatMap(cardIds);
}

/** 盤面にある全部の札の ID（積まれたリクエストのキーカードも入れる） */
export function allCardIds(state: any): Set<string> {
  return new Set([
    ...Object.values<any>(state.players).flatMap(cardIds),
    ...(state.stage?.requests ?? []).flatMap((r: any) => cardIds(r.keyCards)),
  ]);
}

/** viewer が今見てよい札の ID。resolving は、ステージに積まれずに解決している途中のリクエスト（サーチなどの即時アクション） */
export function visibleCardIds(state: any, viewer: string, resolving?: any): Set<string> {
  const ids = new Set<string>();
  const add = (v: any) => cardIds(v).forEach((id) => ids.add(id));
  for (const [key, player] of Object.entries<any>(state.players)) {
    for (const [zone, content] of Object.entries<any>(player)) {
      const rule = VISIBLE[zone]?.[key === viewer ? "owner" : "opponent"] ?? never;
      const entries = Array.isArray(content) ? content : Array.isArray(content?.cards) ? content.cards : [];
      for (const entry of entries) if (rule(entry, player)) add(entry);
    }
    if (player.graveTopCardId) ids.add(player.graveTopCardId);
  }
  for (const r of [...(state.stage?.requests ?? []), ...(resolving ? [resolving] : [])]) {
    if (r.controller === viewer || resolveKeyCardVisibilityOnRequest(r.action) === "public") add(r.keyCards);
  }
  return ids;
}

/**
 * 途中の効果が、選ぶ人に見せると決めている札の ID（サーチのライフ、ハンデスの相手の手札、パック、徴募でめくった札など）。
 * 依頼（DecisionRequest）の中身ではなく、ルールの定義（YAML）と盤面から求める。
 */
export function shownByEffect(session: GameSession): Set<string> {
  const { state, continuation, resolvingRequest, resolvingContext } = session;
  if (!continuation || !resolvingRequest) return new Set();
  const step = resolvingRequest.action?.effect?.[continuation.effectPath[0]] ?? {};
  const args = step.selectCards;
  if (args) {
    const who = args.candidatePlayer ?? args.sourcePlayer ?? args.player ?? args.chooser ?? "self";
    const opponent = who === "opponent" || who === "targetPlayer";
    const key = Object.keys(state.players).find((k) => (k !== resolvingRequest.controller) === opponent)!;
    const zones = (Array.isArray(args.zone) ? args.zone : [args.zone ?? "hand"]).map((z: string) => (z === "rare" ? "rareCards" : z));
    return new Set(zones.flatMap((z: string) => cardIds(state.players[key][z])));
  }
  // 徴募：めくった札のうち、ライフの一番下へ戻す順番を決めているもの
  if (step.recruitUnitsFromLife) return new Set(cardIds(resolvingContext?.selections?._recruitExcessCards));
  return new Set();
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** value を文字列にして、secrets の ID が出てくるものを返す（C1 と C10、1枚目と2枚目の Joker は区別する） */
export function idsIn(value: unknown, secrets: Iterable<string>): string[] {
  const text = JSON.stringify(value) ?? "";
  return [...secrets].filter((id) => text.includes(id) && new RegExp(`${escape(id)}(?![0-9A-Za-z#])`).test(text));
}

/**
 * 今の判断の依頼と、両方の席の観測に、見えない札の ID が出ていないかを調べる。
 * known は対戦の始めからの全部の札。どの置き場にも見つからなくなった札も、見えない札として調べるために渡す。
 */
export function findLeaks(session: GameSession, request: DecisionRequest, known: Set<string>): string[] {
  const leaks: string[] = [];
  const secretsFor = (viewer: string, shown = new Set<string>()) => {
    const visible = visibleCardIds(session.state, viewer, session.resolvingRequest);
    return [...known].filter((id) => !visible.has(id) && !shown.has(id));
  };
  const report = (where: string, value: unknown, secrets: string[]) => {
    for (const id of idsIn(value, secrets)) leaks.push(`${where}: ${id}`);
  };

  for (const viewer of Object.keys(session.state.players)) {
    const observation = ObservationFactory.createObservation(session.state, viewer, { currentRequest: session.resolvingRequest });
    report(`${viewer} の観測`, observation, secretsFor(viewer));
  }
  // 依頼は、観測・候補の一覧・対象の一覧・手の名前・もとのリクエストを、分けずに丸ごと調べる
  const { observation, ...rest } = request;
  report(`${request.playerId} への依頼の観測`, observation, secretsFor(request.playerId));
  report(`${request.playerId} への依頼の一覧`, rest, secretsFor(request.playerId, shownByEffect(session)));
  return leaks;
}
