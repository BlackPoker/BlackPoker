import type { TargetSelection } from "../../domain/decision/DecisionCatalog";
import type { PlayerKey } from "../../domain/decision/DecisionSource";
import type { ComponentDefinition } from "../../domain/rules/RulePackage";
import { PlaytestTargetPresenter } from "../../engine/decision/PlaytestTargetPresenter";
import { getUnitDisplayName } from "../../engine/rules/characterUtils";
import type { PlaytestPresentationEvent } from "../../engine/session/playtest/PlaytestPresentationEvent";
import { cardsText } from "../game/TrumpPresenter";
import { seatWord, withSeatWords } from "./seat";
import { SpriteKind, spriteKindOf, SpritePose } from "./sprites";

/** 演出に出す札。見えない札は、裏向き */
export type SceneCard = { readonly suit: string; readonly rank: string } | { readonly visibility: "HIDDEN" };

/** 演出に出すキャラクターと、起きたこと */
export interface SceneFigure {
  readonly kind: SpriteKind;
  readonly owner: string;
  readonly pose: SpritePose;
  readonly change: "enter" | "leave" | "sleep" | "wake" | "up" | "down" | "fight";
  /** サイズの増減（例: "+5"） */
  readonly note?: string;
}

/** 1回の演出。request は使ったとき、effect は解決したとき、cancel は打ち消したとき */
export interface AnimeScene {
  readonly id: string;
  readonly kind: "request" | "effect" | "cancel" | "damage" | "draw" | "turn";
  readonly actor?: string;
  /** アクションを使った人の呼び方（「あなた」「相手」か、名前） */
  readonly actorName?: string;
  readonly title: string;
  readonly lines: readonly string[];
  readonly cards: readonly SceneCard[];
  /** 使ったばかりか。手元から札が飛んでくる */
  readonly isPlayed: boolean;
  /** 打ち消されたリクエスト */
  readonly cancelled: readonly { readonly name: string; readonly owner: string; readonly cards: readonly SceneCard[] }[];
  readonly figures: readonly SceneFigure[];
  /** 解決したリクエスト。hasResult が false なら、書くことがない解決で、先に結果を見せていれば省く */
  readonly resolved?: { readonly requestId: string; readonly hasResult: boolean };
}

export interface AnimeSceneSource {
  readonly events: readonly PlaytestPresentationEvent[];
  readonly prevState: any;
  readonly nextState: any;
  /** 画面を見ている人。2人で1つの画面を使うときは undefined で、2人とも見てよいものだけを出す */
  readonly viewer?: PlayerKey;
  /** 画面に出た（出る）盤面。相手のキーカードは、ここのステージで見えているものだけを表にする */
  readonly shownStates: readonly any[];
  readonly components: readonly ComponentDefinition[];
}

const MAX_FIGURES = 3;
const PLAYERS = ["p1", "p2"] as const;
const stageOf = (state: any): readonly any[] => state?.stage?.requests ?? [];
const historyOf = (state: any): readonly any[] => state?.stage?.history ?? [];
const idOf = (request: any): string => request.id ?? request.requestId;
const actionNameOf = (request: any): string => request.action?.name ?? request.actionId;
const nameOfPlayer = (state: any, key: string): string => state?.players?.[key]?.name ?? (key === "p1" ? "Player A" : "Player B");

/** ドローやブロックのように、だれも選ばずに起きる基本のアクション。使ったことは見せず、結果があるときだけ見せる */
const isAutomatic = (request: any): boolean => request.action?.type === "basic" && request.action?.request?.trigger === "triggered";

/**
 * 1回の遷移で起きたことを、演出にする。材料は、画面の短い知らせ（ActionFeedbackComposer）と同じ、見る人ごとに作られた出来事。
 * アクションの名前で分けず、盤面に起きたことだけから決めるので、アクションが増えても、ここは変わらない。
 */
export function composeAnimeScenes({ events: recorded, prevState, nextState, viewer, shownStates, components }: AnimeSceneSource): AnimeScene[] {
  const onScreen = new Set(shownStates.flatMap(stageOf).map(idOf));
  const wasStaged = new Set(stageOf(prevState).map(idOf));
  // 墓地の一番上にする札を選ぶ間は、結果が先に出て、「解決した」の記録は次の遷移になる。結果が出たときに、解決したものとして見せる
  const isChoosingGraveTop = (state: any): boolean => (state?.pendingGraveTopSelections?.length ?? 0) > 0;
  const known = new Set([...stageOf(nextState), ...historyOf(nextState)].map(idOf));
  const top = stageOf(nextState).at(-1);
  const isTopWorking = top && wasStaged.has(idOf(top)) && isChoosingGraveTop(nextState) &&
    recorded.some((e) => e.kind === "REQUEST_CANCELLED" || e.kind === "UNIT_DEFEATED") &&
    !recorded.some((e) => e.kind === "ACTION_RESOLVED" || e.kind === "COST_PAID");
  const working = [...stageOf(prevState).filter((r) => !known.has(idOf(r))), ...(isTopWorking ? [top] : [])];
  const events = [
    ...recorded,
    ...working.map((r): PlaytestPresentationEvent => ({
      id: `effect-${idOf(r)}`,
      kind: "ACTION_RESOLVED",
      stateVersion: nextState?.stateVersion ?? 0,
      message: "",
      level: "event",
      requestId: idOf(r),
      actorPlayerId: r.controller,
      actorName: nameOfPlayer(nextState, r.controller),
      actionName: actionNameOf(r),
      targetRequestId: r.targets?.find((t: any) => t?.type === "request")?.requestId,
    })),
  ];
  const resolved = [...historyOf(nextState).slice(historyOf(prevState).length), ...working];
  const requestOf = (id: string | undefined) => resolved.find((r) => idOf(r) === id);

  const cardsOf = (request: any): SceneCard[] =>
    (request?.keyCards ?? []).map((card: any): SceneCard =>
      request.controller === viewer || onScreen.has(idOf(request)) ? { suit: card.suit, rank: String(card.rank ?? "") } : { visibility: "HIDDEN" }
    );
  const unitsOf = (state: any, owner: string): readonly any[] => state?.players?.[owner]?.field ?? [];
  const findUnit = (unitId: string | undefined) => {
    for (const state of [nextState, prevState]) for (const owner of PLAYERS) {
      const unit = unitsOf(state, owner).find((u) => u.unitId === unitId);
      if (unit) return { unit, owner, field: unitsOf(state, owner) };
    }
    return undefined;
  };
  const labelOf = ({ unit, owner, field }: NonNullable<ReturnType<typeof findUnit>>) =>
    [`${nameOfPlayer(nextState, owner)} の`, getUnitDisplayName(unit, field), unit.face === "down" ? "" : cardsText(unit.cards)].filter(Boolean).join(" ");
  const figure = (unitId: string | undefined, change: SceneFigure["change"], note?: string): SceneFigure[] => {
    const found = findUnit(unitId);
    const pose: SpritePose = change === "sleep" ? "sleep" : change === "fight" ? "fight" : "stand";
    return found ? [{ kind: spriteKindOf(found.unit), owner: found.owner, pose, change, ...(note && { note }) }] : [];
  };
  const targetText = (request: any): string[] =>
    (request.targets ?? []).flatMap((t: any) => {
      if (t?.type === "request") {
        const target = [...stageOf(nextState), ...historyOf(nextState)].find((r) => idOf(r) === t.requestId);
        return target ? [`→ ${nameOfPlayer(nextState, target.controller)} の「${actionNameOf(target)}」`] : [];
      }
      if (t?.type !== "unit" && t?.type !== "player") return [];
      const selection = { targetType: t.type, targetUnitId: t.unitId, targetPlayerKey: t.targetPlayerKey } as TargetSelection;
      return [`→ ${PlaytestTargetPresenter.formatTarget(selection, prevState, viewer ?? ("shared" as PlayerKey), components).primaryLabel}`];
    });

  interface Draft extends AnimeScene { readonly lines: string[]; readonly figures: SceneFigure[]; readonly request?: any; readonly isHalfway?: boolean }
  const scenes: Draft[] = [];
  const add = (scene: Partial<Draft> & Pick<Draft, "id" | "kind" | "title">): Draft => {
    const draft: Draft = { lines: [], cards: [], isPlayed: false, cancelled: [], figures: [], ...scene };
    scenes.push(draft);
    return draft;
  };

  const cancels = events.filter((e) => e.kind === "REQUEST_CANCELLED");
  const isCancelledBy = (cancel: PlaytestPresentationEvent, by: PlaytestPresentationEvent) => by.kind === "ACTION_RESOLVED" && by.targetRequestId !== undefined && by.targetRequestId === cancel.requestId;
  /** 打ち消した人とされた人のどちらかが、見ている人なら、その人から見た言い方にする。だれが打ち消したか分からなければ、されたことだけを書く */
  const cancelText = (cancel: PlaytestPresentationEvent, by?: string): string => {
    const name = `「${cancel.actionName}」`;
    if (viewer && by === viewer && cancel.actorPlayerId !== viewer) return `相手の${name}を打ち消した`;
    const isSuffered = !by || (viewer && by !== viewer && cancel.actorPlayerId === viewer);
    return `${cancel.actorName ? `${cancel.actorName} の` : ""}${name}${isSuffered ? "が打ち消された" : "を打ち消した"}`;
  };
  const cancelledOf = (cancel: PlaytestPresentationEvent) => {
    const request = requestOf(cancel.requestId);
    return { name: cancel.actionName ?? "リクエスト", owner: cancel.actorPlayerId ?? "p1", cards: cardsOf(request) };
  };

  /** 結果の言葉と絵。結果として書かない出来事は undefined */
  const resultOf = (ev: PlaytestPresentationEvent): { line: string; figures: SceneFigure[] } | undefined => {
    if (ev.kind === "UNIT_STATE_CHANGED") {
      if (findUnit(ev.unitId)?.unit.battle?.role) return undefined; // アタックで横になったことは、「アタック」の行で書く
      const isSleep = ev.toState === "drive";
      return { line: `${ev.unitLabel} が${isSleep ? "寝た（ドライブ状態）" : "起きた（チャージ状態）"}`, figures: figure(ev.unitId, isSleep ? "sleep" : "wake") };
    }
    if (ev.kind === "UNIT_DEFEATED" && ev.unitId) return { line: `${ev.unitLabel} が墓地へ`, figures: figure(ev.unitId, "leave") };
    return ev.flash && { line: ev.flash.text, figures: ev.unitId && ev.flash.isMain ? figure(ev.unitId, "enter") : [] };
  };

  /** 今、解決しているアクションの場面。続く出来事を、その結果として書く */
  let current: Draft | undefined;
  /** 解決の前に書かれた結果。選んだユニットが墓地へ行くときなどは、解決より先に書かれる */
  let early: NonNullable<ReturnType<typeof resultOf>>[] = [];
  let isPaying = false;
  for (const ev of events) {
    isPaying = ev.kind === "COST_PAID" || (isPaying && ev.kind === "UNIT_STATE_CHANGED");
    if (isPaying) continue; // コストで寝た防壁などは、盤面の絵で分かる
    if (ev.kind === "TURN_CHANGED") {
      current = undefined;
      add({ id: ev.id, kind: "turn", title: `${ev.actorName ?? "次のプレイヤー"} のターン`, actor: ev.actorPlayerId });
    } else if (ev.kind === "REQUEST_CANCELLED") {
      if (events.some((e) => isCancelledBy(ev, e))) continue; // 打ち消したアクションの場面に、まとめて出す
      add({ id: ev.id, kind: "cancel", title: "打ち消し！", lines: [cancelText(ev)], cancelled: [cancelledOf(ev)] });
    } else if (ev.kind === "ACTION_RESOLVED") {
      const request = requestOf(ev.requestId);
      const hits = cancels.filter((c) => isCancelledBy(c, ev));
      const isPlayed = !wasStaged.has(ev.requestId ?? "") && !isChoosingGraveTop(prevState);
      current = add({
        id: ev.id,
        kind: hits.length > 0 ? "cancel" : "effect",
        actor: ev.actorPlayerId,
        actorName: ev.actorName,
        title: `${ev.actionName ?? "アクション"}${hits.length > 0 || isPlayed ? "！" : ""}`,
        lines: [...hits.map((c) => cancelText(c, ev.actorPlayerId)), ...(ev.flash ? [ev.flash.text] : [])],
        cards: cardsOf(request),
        isPlayed,
        cancelled: hits.map(cancelledOf),
        request,
      });
      for (const result of early) { current.lines.push(result.line); current.figures.push(...result.figures); }
      early = [];
    } else if (ev.kind === "DAMAGE") {
      const amount = ev.damageAmount ?? 0;
      add({ id: ev.id, kind: "damage", title: `${ev.actorName ?? "プレイヤー"} に ${amount} ダメージ！`, actor: ev.actorPlayerId, lines: [`残りライフ ${ev.remainingLifeDisplay ?? ""}`] });
    } else if (ev.kind === "DRAW") {
      const line = `${ev.actorName ?? "プレイヤー"} が ${ev.drawCount ?? 1}枚 ドロー`;
      if (current && !isAutomatic(current.request ?? {})) current.lines.push(line);
      else add({ id: ev.id, kind: "draw", title: line, actor: ev.actorPlayerId });
    } else {
      const result = resultOf(ev);
      if (!result) continue;
      if (current) { current.lines.push(result.line); current.figures.push(...result.figures); }
      else early.push(result);
    }
  }
  // 効果の途中で選ぶアクション（B・J）は、「解決した」の記録の前に、結果だけが何度か出る。選ぶたびに、そこまでの結果を見せる
  const halfway = stageOf(nextState).at(-1);
  if (halfway?.status === "resolving" && !scenes.some((s) => s.request && idOf(s.request) === idOf(halfway))) {
    const { controller } = halfway;
    add({
      id: `halfway-${idOf(halfway)}-${nextState?.stateVersion ?? 0}`,
      kind: "effect",
      actor: controller,
      actorName: nameOfPlayer(nextState, controller),
      title: actionNameOf(halfway),
      lines: early.map((result) => result.line),
      figures: early.flatMap((result) => result.figures),
      cards: cardsOf(halfway),
      request: halfway,
      isHalfway: true,
    });
  }

  // 出来事の行に書かれないこと（フォグ、伏せて出た防壁、アタックとブロック）は、前と後の盤面を比べて、解決したアクションの場面に足す
  const main = [...scenes].reverse().find((s) => s.request && !isAutomatic(s.request)) ?? [...scenes].reverse().find((s) => s.request);
  if (main) {
    for (const owner of PLAYERS) {
      const oldFogs = new Set((prevState?.players?.[owner]?.fog ?? []).map((f: any) => f.fogId));
      for (const fog of nextState?.players?.[owner]?.fog ?? []) {
        const amount = fog.bindings?.amount;
        if (oldFogs.has(fog.fogId) || typeof amount !== "number") continue;
        const found = findUnit(fog.bindings?.target);
        const note = `${amount >= 0 ? "+" : "−"}${Math.abs(amount)}`;
        main.lines.push(`${found ? labelOf(found) : `${nameOfPlayer(nextState, owner)} の兵士全て`} のサイズ ${note}`);
        main.figures.push(...figure(fog.bindings?.target, amount >= 0 ? "up" : "down", note));
      }
      const before = new Map(unitsOf(prevState, owner).map((u) => [u.unitId, u]));
      const hidden = unitsOf(nextState, owner).filter((u) => u.face === "down" && !before.has(u.unitId));
      if (hidden.length > 0) {
        main.lines.push(`${nameOfPlayer(nextState, owner)} の防壁が ${hidden.length}枚 増えた`);
        main.figures.push(...hidden.flatMap((u) => figure(u.unitId, "enter")));
      }
      for (const [role, word] of [["attacker", "アタック"], ["blocker", "ブロック"]] as const) {
        const started = unitsOf(nextState, owner).filter((u) => u.battle?.role === role && before.get(u.unitId)?.battle?.role !== role);
        if (started.length === 0) continue;
        main.lines.push(`${nameOfPlayer(nextState, owner)} の ${started.length}体が${word}`);
        main.figures.push(...started.flatMap((u) => figure(u.unitId, "fight")));
      }
    }
  }

  // ステージに積まれた、新しいリクエスト
  for (const request of stageOf(nextState)) {
    if (wasStaged.has(idOf(request)) || isAutomatic(request)) continue;
    const actor = request.controller as string;
    add({ id: `request-${idOf(request)}`, kind: "request", actor, actorName: nameOfPlayer(nextState, actor), title: `${actionNameOf(request)}！`, lines: targetText(request), cards: cardsOf(request), isPlayed: true });
  }

  // どちらの人のことかが分かるように、名前を、見ている人から見た呼び方に替える。アクションの名前には触れない
  const names = Object.fromEntries(PLAYERS.map((key) => [key, nameOfPlayer(nextState, key)]));
  const speak = (text: string) => withSeatWords(text, names, viewer);
  return scenes
    .filter((s) => s.kind !== "effect" || s.lines.length > 0 || !s.request || (s.request.action?.type !== "basic" && !s.isHalfway))
    .map(({ request, isHalfway, ...scene }) => ({
      ...scene,
      ...(scene.actorName && scene.actor && { actorName: seatWord(scene.actor, scene.actorName, viewer) }),
      ...(!request && scene.kind !== "request" && { title: speak(scene.title) }),
      ...(request && { resolved: { requestId: idOf(request), hasResult: scene.lines.length > 0 } }),
      lines: scene.kind === "effect" && scene.lines.length === 0 ? ["解決した"] : [...new Set(scene.lines.map(speak))],
      figures: scene.figures.slice(0, MAX_FIGURES),
    }));
}
