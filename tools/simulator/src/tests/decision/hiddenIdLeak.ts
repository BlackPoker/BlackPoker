import { GameSession } from "../../engine/session/GameSession";
import { DecisionRequest } from "../../domain/decision/DecisionRequest";
import { ObservationFactory } from "../../engine/decision/ObservationFactory";
import { resolveKeyCardVisibilityOnRequest } from "../../engine/rules/keyCardUtils";
import { StateHasher } from "../../engine/simulation/StateHasher";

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
  // 開封したパックは裏返すので、一番上の1枚だけは、墓地のように相手にも見える（もりくまの裁定、2027-01-02）
  pack: { owner: (_, p) => p.pack?.opened === true, opponent: (card, p) => p.pack?.opened === true && card === p.pack.cards[p.pack.cards.length - 1] },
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
    // 「一番上から2枚」（援軍）なら、見せるのはその枚数だけ
    return new Set(zones.flatMap((z: string) => cardIds(state.players[key][z]).slice(0, args.top)));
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

/**
 * 見えない札が、ID ではなく文（「♠9」「[♠9]」など）で出ていないかを調べる。見えている札と同じマークと数字のものは、区別できないので調べない。
 * 相手のキーカードは調べない。ステージの対象の文に出る「Key: ♠9」を相手に見せるかどうかは、もりくまの判断待ち（#718）。
 */
export function cardNamesIn(session: GameSession, request: DecisionRequest): string[] {
  const { state, resolvingRequest, resolvingContext } = session;
  const requests = [...(state.stage?.requests ?? []), ...(resolvingRequest ? [resolvingRequest] : [])];
  const visible = new Set([...visibleCardIds(state, request.playerId, resolvingRequest), ...shownByEffect(session)]);
  const name = (card: any) => `${({ S: "[♠♤]", H: "[♥♡]", D: "[♦♢]", C: "[♣♧]" } as any)[card.suit]}${card.rank}`;
  // 効果の途中で、どの置き場からも離れている札（徴募でめくった札）も調べる。見てよいかは、置き場の札と同じく visible で決める
  const held = cards(resolvingContext?.selections?._recruitExcessCards);
  const all = [...Object.values<any>(state.players).flatMap(cards), ...held].filter((c) => "SHDC".includes(c.suit));
  const known = new Set([...all.filter((c) => visible.has(c.id)), ...requests.flatMap((r) => r.keyCards ?? [])].map(name));
  const text = requestText(request);
  return [...new Set(all.map(name))].filter((n) => !known.has(n) && new RegExp(`${n}(?![0-9])`).test(text));
}

/** 札（id とマークを持つもの）を、入れ子の中まで全部集める */
function cards(value: any): any[] {
  if (!value || typeof value !== "object") return [];
  if (typeof value.id === "string" && value.suit !== undefined && !Array.isArray(value.cards)) return [value];
  return Object.values(value).flatMap(cards);
}

/** 選ぶ人に渡すものの全部を、比べられる文字列にする（判断ごとに変わる decisionId を除く）。ブロックの割り当てが後から返す手と文も入れる */
export function requestText(request: DecisionRequest): string {
  const { decisionId: _, ...rest } = request;
  const stream = request.blockAssignmentStream;
  const later: unknown[] = [];
  for (let i = 0; stream && i < Math.min(stream.patternCount, 30); i++) later.push(stream.instantiatePatternAt(i));
  return JSON.stringify([rest, later]);
}

/**
 * viewer から見えない相手の札を入れ替えた写しを作る。入れ替えるのは、手札・伏せたユニット（場と切札）・ライフの下の3枚・開けていないパック・レアカード。
 * 伏せたユニットの ID も、並べたときの順が逆になる別の ID に付け替える。viewer に渡すものが、どちらかに頼っていれば、写しで変わる。
 * 相手のキーカードは入れ替えない（見せるかどうかは、もりくまの判断待ち。#718）。
 */
export function withOtherHiddenCards(session: GameSession, viewer: string): { copy: GameSession; swapped: string[] } {
  const snapshot = JSON.parse(JSON.stringify(session.createSnapshot()));
  const { players } = snapshot.gameState;
  const foe = players[Object.keys(players).find((k) => k !== viewer)!];
  const down = [...foe.field, ...foe.trumps].filter((u: any) => u.face === "down");
  const own = [foe.hand, down.flatMap((u: any) => u.cards), foe.life.slice(-3), foe.pack?.opened ? [] : foe.pack?.cards ?? [], foe.rareCards ?? []].flat() as any[];
  const faces = own.map(({ face: _face, ...card }) => card);
  const byId = new Map(own.map((card, i) => [card.id, faces[(i + 1) % faces.length]]));
  const unitIds = new Map<string, string>(down.map((u: any, i: number) => [u.unitId, `unit-swapped-${99 - i}`]));
  const walk = (value: any): any => {
    // unit-p1-2 を付け替えるときに、unit-p1-23 を書き換えない
    if (typeof value === "string") return [...unitIds].reduce((text, [from, to]) => text.replace(new RegExp(`${escape(from)}(?![0-9])`, "g"), to), value);
    if (!value || typeof value !== "object") return value;
    if (Array.isArray(value)) return value.map(walk);
    const copy = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v)]));
    return typeof value.id === "string" && value.suit !== undefined && byId.has(value.id) ? { ...copy, ...byId.get(value.id) } : copy;
  };
  snapshot.gameState = walk(snapshot.gameState);
  snapshot.session = walk(snapshot.session);
  snapshot.gameStateHash = StateHasher.hash(snapshot.gameState);
  return { copy: GameSession.fromSnapshot(snapshot, session.rulePackage), swapped: [...byId.keys()] };
}
