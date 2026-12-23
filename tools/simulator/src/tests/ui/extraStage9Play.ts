/** 場面を決めた URL で対戦の画面を開き、札の名前で進める、試験だけの部品（#752） */
import { act } from "react-test-renderer";
import type { DecisionRequest } from "../../domain/decision/DecisionRequest";
import type { ScenarioPlayerV1 } from "../../domain/scenario/ScenarioTypes";
import { PassAndPlayOverlay } from "../../ui/game/PassAndPlayOverlay";
import { ScenarioBuilderModal } from "../../ui/scenario/ScenarioBuilderModal";
import { encodeScenarioDefinitionV1ToUrlParam } from "../../ui/scenario/ScenarioShareUrl";
import { MobileHeaderMenu } from "../../ui/game/MobileHeaderMenu";
import { openPlaytest, textOf } from "../fixtures/extraOpening/playtestScreen";

/** 例: "SA" */
export const card = (code: string) => ({ suit: code[0], rank: code.slice(1) }) as any;
/** 場の一般兵。例: "S5" */
export const soldier = (code: string) => ({ componentId: "character.soldier", cards: [card(code)], state: "charge" as const, face: "up" as const });

/** 対戦を、この場面から始める。どちらの番かは p1。人どうし。aiSeed を書くと、p2 は、その種でランダムに選ぶ AI */
export async function openScene(p1: ScenarioPlayerV1, p2: ScenarioPlayerV1 = {}, graveTop: "auto" | "manual" = "manual", isDesktop = true, aiSeed?: number) {
  const definition = { version: 1 as const, environmentId: "official:mast-extra", seed: aiSeed ?? 7, turnPlayer: "p1" as const, chancePlayer: "p1" as const, players: { p1, p2 } };
  const mode = aiSeed === undefined ? "" : `&bpv=1&env=${definition.environmentId}&seed=${aiSeed}&mode=humanVsAi&human=p1&policy=seededRandom`;
  const s = await openPlaytest(`?preview=all${mode}&scenario=${encodeScenarioDefinitionV1ToUrlParam(definition)}`, isDesktop);
  const begin = s.root.findByType(ScenarioBuilderModal).findAll((n) => n.type === "button" && textOf(n) === "初期盤面で対戦開始")[0];
  await s.press(begin, "初期盤面で対戦開始");
  await s.call(() => s.root.findByType(MobileHeaderMenu).props.onSelectGraveTopSelectionMode(graveTop));
  const isWaiting = () => s.root.findAllByType(PassAndPlayOverlay).length > 0;
  /** 次の人に渡す。渡してすぐ、墓地の一番上が自動で決まって、また渡すことがあるので、渡し終わるまで続ける */
  const handOver = async () => {
    for (let i = 0; i < 5 && isWaiting(); i++) await s.call(() => s.root.findByType(PassAndPlayOverlay).props.onReady());
  };
  await handOver();
  // 狭い画面では、下の帯（MobileDecisionDock）が、選択肢の画面と同じものを受け取っている
  const panel = () => s.root.findAll((n) => n.props.request?.patterns && n.props.onSubmit)[0].props as { request: DecisionRequest; onSubmit: (response: any, options?: any) => void };
  const send = async (index: number, options?: { autoPass?: boolean }) => {
    const { request, onSubmit } = panel();
    if (index < 0) throw new Error(`選べない（${request.source.type}）`);
    await s.call(() => onSubmit({ decisionId: request.decisionId, stateVersion: request.stateVersion, selectedPatternRef: index }, options));
  };
  return {
    ...s, isWaiting, handOver, send,
    /** 今の対戦の途中で、同じ場面の新しい対戦に替える */
    startAgain: async () => {
      await s.call(() => s.root.findByType(ScenarioBuilderModal).props.onStartScenario(definition));
      await handOver();
    },
    request: () => panel().request,
    /** アクションをリクエストする。autoPass は「リクエスト＆PASS」 */
    play: (action: string, options?: { autoPass?: boolean }) => {
      const { catalog, patterns } = panel().request;
      return send(patterns.findIndex((p) => p.kind === "ACTION" && catalog.actions[p.actionSelectionRef!].actionId === action), options);
    },
    pass: () => send(panel().request.patterns.findIndex((p) => p.kind === "PASS")),
    /** 効果の途中の選択で、値（領域の名前や札の ID）を選ぶ */
    choose: (...values: string[]) => {
      const { catalog, patterns } = panel().request;
      return send(patterns.findIndex((p) => catalog.effectSelections[p.effectSelectionRef!]?.selectedValues?.join() === values.join()));
    },
    players: () => s.root.findAll((n) => n.props.players?.p2?.life)[0].props.players,
    act,
  };
}
