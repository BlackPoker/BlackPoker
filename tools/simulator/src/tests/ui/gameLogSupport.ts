/** 対戦の画面と同じやり方で記録を作る、試験だけの部品 */
import { createUnaskedAnswerer, submitWithUnaskedChoices } from "../../engine/playtest/submitWithUnaskedChoices";
import { GameSession } from "../../engine/session/GameSession";
import { ViewerAwareGameEventFormatter } from "../../engine/session/playtest/ViewerAwareGameEventFormatter";
import { ActionFeedbackComposer, ActionFeedbackItem } from "../../engine/session/playtest/ActionFeedbackComposer";
import { PlaytestPresentationEvent } from "../../engine/session/playtest/PlaytestPresentationEvent";
import { act, extraGame, isActionRequest, refresh, submit, Trumps, waiting } from "../rules-vnext/extraGame";

const copy = (value: any) => JSON.parse(JSON.stringify(value));
type Log = Record<"both" | "p1" | "p2", string[]> & { events: PlaytestPresentationEvent[]; flashes: ActionFeedbackItem[] };

/** 「墓地の一番上を自動で選ぶ」設定の、人どうしの画面。自分で選ぶ設定の知らせは behavior/graveTopNotice.test.tsx */
const answerUnasked = createUnaskedAnswerer({ p1: { kind: "HUMAN" }, p2: { kind: "HUMAN" } }, {}, true);

/** 1つの判断ごとに、対戦の画面と同じやり方で、記録と、画面の上に出す知らせを作る。見る人は、2人とも・p1・p2 の3通り（知らせは2人とものとき） */
export function record(session: GameSession): Log {
  const log: Log = { both: [], p1: [], p2: [], events: [], flashes: [] };
  const original = session.submitDecision.bind(session);
  session.submitDecision = (response: any) => {
    const before = copy(session.state);
    const seen = session.logRecorder.getMatchLog().events.length;
    const { step } = submitWithUnaskedChoices({ submitDecision: original } as GameSession, response, answerUnasked);
    const after = copy(session.state);
    const all = session.logRecorder.getMatchLog().events, events = all.slice(seen);
    for (const viewer of ["both", "p1", "p2"] as const) {
      const shown = ViewerAwareGameEventFormatter.formatStateTransition(before, after, viewer === "both" ? undefined : viewer, events, all);
      log[viewer].push(...shown.map((e) => e.message));
      if (viewer !== "both") continue;
      log.events.push(...shown);
      log.flashes.push(...ActionFeedbackComposer.compose(shown));
    }
    return step;
  };
  return log;
}

/** 先攻が me、もう一方が foe。どちらの席が先攻でも同じ試験になるように、切札は2人とも同じ組で始める */
export function game(trumps: Trumps = { p1: ["-SA", "-C9"], p2: ["-SA", "-C9"] }) {
  const session = extraGame(1, trumps);
  const me = session.state.turnPlayer, foe = me === "p1" ? "p2" : "p1";
  const name = { [me]: session.state.players[me].name, [foe]: session.state.players[foe].name };
  return { session, me, foe, mine: session.state.players[me], theirs: session.state.players[foe], log: record(session), name } as const;
}

/** me がアタックし、attackers の i 番目を blocks[i] がブロックする。ダメージ判定の後の誘発まで進める */
export function battle(g: ReturnType<typeof game>, attackers: any[], blocks: (any | undefined)[]) {
  const { session } = g;
  refresh(session);
  act(session, { action: "action.attack" });
  for (let i = 0; i < 40 && (session.state.stage.requests.length > 0 || !isActionRequest(session)); i++) {
    const q: any = waiting(session);
    const { effectSelections } = q.catalog;
    if (q.source.type === "ACTION_REQUEST") submit(session, q.patterns.findIndex((p: any) => p.kind === "PASS"));
    else if (effectSelections[0]?.selectionType === "unit") {
      submit(session, q.patterns.findIndex((p: any) => effectSelections[p.effectSelectionRef].selectedValues.length === attackers.length));
    } else if (effectSelections.some((e: any) => e.assignments)) {
      submit(session, q.patterns.findIndex((p: any) => attackers.every((a, n) => {
        const chosen = effectSelections[p.effectSelectionRef].assignments?.find((x: any) => x.sourceUnitId === a.unitId)?.selectedUnitIds ?? [];
        return chosen.join() === (blocks[n]?.unitId ?? "");
      })));
    } else submit(session, 0);
    if (session.advance().type === "FINISHED") return;
  }
}
