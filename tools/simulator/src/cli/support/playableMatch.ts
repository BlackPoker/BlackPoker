import * as path from "path";
import { DecisionRequest } from "../../domain/decision/DecisionRequest";
import { loadRulePackageFromDirectory } from "../../engine/rules/RuleLoader";
import { GameSession, GameSessionStep } from "../../engine/session/GameSession";
import { createCoreBattlePresetState } from "../../engine/session/playtest/createCoreBattlePlaytest";
import { getPlaytestRulePackage } from "../../engine/rules/RulePackageSelector";
import { hideUnitIds } from "../../engine/decision/hiddenNames";

const colors = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  cyan: "\x1b[36m",
  red: "\x1b[31m",
  magenta: "\x1b[35m",
};

function header(text: string) {
  console.log(`\n${colors.bold}${colors.cyan}================================================================================${colors.reset}`);
  console.log(`${colors.bold}${colors.cyan}  ${text}${colors.reset}`);
  console.log(`${colors.bold}${colors.cyan}================================================================================${colors.reset}`);
}

function subHeader(text: string) {
  console.log(`\n${colors.bold}${colors.yellow}--- ${text} ---${colors.reset}`);
}

function findActionPatternIndex(req: any, actionId: string): number {
  return req.patterns.findIndex((p: any) => {
    if (p.actionSelectionRef === undefined) return false;
    const act = req.catalog.actions[p.actionSelectionRef];
    return act?.actionId === actionId;
  });
}

function findPassPatternIndex(req: any): number {
  return req.patterns.findIndex((p: any) => p.kind === "PASS");
}

/** 次の判断を取り出す。判断を待っていなければ、対戦が途中で止まっているので、次にするはずだった手（place）を書いて不合格にする */
function nextRequest(step: GameSessionStep, place: string): DecisionRequest {
  if (step.type === "WAITING_FOR_DECISION") return step.request;
  const result = step.type === "FINISHED" ? `（勝者 ${step.result.winner}、${step.result.reason}）` : "";
  throw new Error(`対戦が途中で止まりました。止まった所：「${place}」の前。対戦の状態：${step.type}${result}`);
}

import { validatePlaytestPreset } from "../../engine/session/playtest/validatePlaytestPreset";
import { MatchSetupCoordinator } from "../../engine/session/setup/MatchSetupCoordinator";

export async function runPlayableMatch() {
  header("CORE BATTLE PLAYTEST MATCH CHECK (rules-vnext / GameSession / Decision)");

  const rulesDir = path.resolve(__dirname, "../../data/rules-vnext");
  const fullPackage = await loadRulePackageFromDirectory(rulesDir);
  const rulePackage = getPlaytestRulePackage(fullPackage);

  const rawState = createCoreBattlePresetState();

  // プリセットの整合性バリデーション
  const validation = validatePlaytestPreset(rawState, fullPackage);
  if (!validation.valid) {
    console.error(`${colors.red}[VALIDATION ERROR] Preset が不正です:${colors.reset}`, validation.errors);
    process.exit(1);
  }
  console.log(`${colors.green}[PRESET VALIDATION OK] ${rawState.presetId} の整合性を確認しました。${colors.reset}`);

  // 公式ゲーム開始手順 (先攻決定・公開カード墓地送り・先攻1枚ドロー)
  const setupResult = MatchSetupCoordinator.setupMatch(rawState);
  console.log(`${colors.cyan}[SETUP] 先攻決定 Round 1: Player A (${setupResult.rounds[0].p1Card.suit}${setupResult.rounds[0].p1Card.rank}) vs Player B (${setupResult.rounds[0].p2Card.suit}${setupResult.rounds[0].p2Card.rank}) -> ${setupResult.firstPlayer === "p1" ? "Player A" : "Player B"} 先攻${colors.reset}`);
  console.log(`${colors.cyan}[SETUP] 公開カードを墓地へ送り、先攻がライフから1枚引いてゲーム開始${colors.reset}`);

  const session = new GameSession(setupResult.state, rulePackage);
  const state = session.state;

  console.log(`初期プリセット: ${setupResult.state.presetId}`);
  console.log(`Player A (p1) Life: ${setupResult.state.players.p1.life.length}枚, Field: ${setupResult.state.players.p1.field.length}体, Grave: ${setupResult.state.players.p1.grave.length}枚, Hand: ${setupResult.state.players.p1.hand.length}枚`);
  console.log(`Player B (p2) Life: ${setupResult.state.players.p2.life.length}枚, Field: ${setupResult.state.players.p2.field.length}体, Grave: ${setupResult.state.players.p2.grave.length}枚, Hand: ${setupResult.state.players.p2.hand.length}枚`);

  // =========================================================================
  // Turn 1
  // =========================================================================
  subHeader("Turn 1: Player A の手番");
  let step = session.advance();
  console.log(`[DECISION] Player A の手番アクション選択`);

  const reqAtk1 = nextRequest(step, "Turn 1：Player A がアタックをリクエスト");

  // Attack リクエスト
  const atkIdx = findActionPatternIndex(reqAtk1, "action.attack");
  step = session.submitDecision({
    decisionId: reqAtk1.decisionId,
    stateVersion: reqAtk1.stateVersion,
    selectedPatternRef: atkIdx,
  });
  console.log(`[REQUEST] Player A が アタック をリクエスト`);

  // PASS / PASS
  const reqPass1 = nextRequest(step, "Turn 1：Player A がアタックにパス");
  step = session.submitDecision({
    decisionId: reqPass1.decisionId,
    stateVersion: reqPass1.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqPass1),
  });

  const reqPass2 = nextRequest(step, "Turn 1：Player B がアタックにパス");
  step = session.submitDecision({
    decisionId: reqPass2.decisionId,
    stateVersion: reqPass2.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqPass2),
  });

  // アタッカー選択
  console.log(`[EFFECT] Player A が全アタッカー (兵士2体) を選択`);
  const reqAtkSel1 = nextRequest(step, "Turn 1：Player A がアタックの兵士を選ぶ");
  const selectAllAtkPattern = reqAtkSel1.patterns.findIndex((p: any) => {
    const sel = reqAtkSel1.catalog.effectSelections[p.effectSelectionRef!];
    return Array.isArray(sel?.selectedValues) && sel.selectedValues.includes("soldier-p1-1") && sel.selectedValues.includes("soldier-p1-2");
  });
  step = session.submitDecision({
    decisionId: reqAtkSel1.decisionId,
    stateVersion: reqAtkSel1.stateVersion,
    selectedPatternRef: selectAllAtkPattern,
  });

  // Block 誘発 & PASS/PASS
  console.log(`[TRIGGER] ブロックが誘発し Stage に積載`);
  const reqBlockPass1 = nextRequest(step, "Turn 1：Player A がブロックにパス");
  step = session.submitDecision({
    decisionId: reqBlockPass1.decisionId,
    stateVersion: reqBlockPass1.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqBlockPass1),
  });

  const reqBlockPass2 = nextRequest(step, "Turn 1：Player B がブロックにパス");
  step = session.submitDecision({
    decisionId: reqBlockPass2.decisionId,
    stateVersion: reqBlockPass2.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqBlockPass2),
  });

  // ブロッカー選択
  console.log(`[EFFECT] Player B がブロッカー (兵士1体) を選択して割り当て`);
  const reqBlockSel1 = nextRequest(step, "Turn 1：Player B がブロックの兵士を選ぶ");
  const blockAssignmentPattern = reqBlockSel1.patterns.findIndex((p: any) => {
    const sel = reqBlockSel1.catalog.effectSelections[p.effectSelectionRef!];
    return (
      Array.isArray(sel?.assignments) &&
      sel.assignments.some((a: any) => a.sourceUnitId === "soldier-p1-1" && a.selectedUnitIds.includes("soldier-p2-1")) &&
      sel.assignments.some((a: any) => a.sourceUnitId === "soldier-p1-2" && a.selectedUnitIds.length === 0)
    );
  });
  step = session.submitDecision({
    decisionId: reqBlockSel1.decisionId,
    stateVersion: reqBlockSel1.stateVersion,
    selectedPatternRef: blockAssignmentPattern,
  });

  // DamageJudge 誘発 & PASS/PASS
  console.log(`[TRIGGER] ダメージ判定が誘発し Stage に積載`);
  const reqDjPass1 = nextRequest(step, "Turn 1：Player A がダメージ判定にパス");
  step = session.submitDecision({
    decisionId: reqDjPass1.decisionId,
    stateVersion: reqDjPass1.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqDjPass1),
  });

  const reqDjPass2 = nextRequest(step, "Turn 1：Player B がダメージ判定にパス");
  step = session.submitDecision({
    decisionId: reqDjPass2.decisionId,
    stateVersion: reqDjPass2.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqDjPass2),
  });
  console.log(`[RESOLVE] ダメージ判定解決: 兵士相打ち & 未ブロック兵士により Player B に 5ダメージ (残りLife: ${state.players.p2.life.length}枚)`);

  // 複数枚ダメージによる墓地TOP選択 (p2 が被ダメージ5枚からTOPを選択)
  if (step.type === "WAITING_FOR_DECISION" && (step.request.source as any)?.type === "ZONE_TOP_SELECTION") {
    console.log(`[DECISION] Player B が被ダメージ5枚から墓地TOPを選択`);
    step = session.submitDecision({
      decisionId: step.request.decisionId,
      stateVersion: step.request.stateVersion,
      selectedPatternRef: 0,
    });
  }

  // End リクエスト
  const reqEnd1 = nextRequest(step, "Turn 1：Player A がエンドをリクエスト");
  const endIdx1 = findActionPatternIndex(reqEnd1, "action.end");
  step = session.submitDecision({
    decisionId: reqEnd1.decisionId,
    stateVersion: reqEnd1.stateVersion,
    selectedPatternRef: endIdx1,
  });

  const reqEndPass1 = nextRequest(step, "Turn 1：Player A がエンドにパス");
  step = session.submitDecision({
    decisionId: reqEndPass1.decisionId,
    stateVersion: reqEndPass1.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqEndPass1),
  });

  const reqEndPass2 = nextRequest(step, "Turn 1：Player B がエンドにパス");
  step = session.submitDecision({
    decisionId: reqEndPass2.decisionId,
    stateVersion: reqEndPass2.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqEndPass2),
  });
  console.log(`[RESOLVE] エンド解決 -> ターン交代`);

  // =========================================================================
  // Turn 2
  // =========================================================================
  subHeader("Turn 2: Player B の手番 (チャージ即時解決 -> ドロー積載 -> ツイスト割り込み)");
  console.log(`[TRIGGER] チャージ即時解決 (Player B のキャラクターが charge 状態へ)`);
  console.log(`[TRIGGER] ドローが Stage に積載 (チャンス: Player A)`);

  // Quick ツイスト
  const reqTwist = nextRequest(step, "Turn 2：Player B がツイストをリクエスト");
  const twistPatternIdx = reqTwist.patterns.findIndex((p: any) => {
    if (p.actionSelectionRef === undefined) return false;
    const act = reqTwist.catalog.actions[p.actionSelectionRef];
    if (act?.actionId !== "action.twist") return false;
    const target =
      p.targetSelectionRef !== undefined ? reqTwist.catalog.targetSelections[p.targetSelectionRef] : undefined;
    // 選ぶ人に見えない防壁は、依頼の中では隠した名前になっている
    return target?.targetUnitId === hideUnitIds("bw-p1", state, reqTwist.playerId);
  });
  step = session.submitDecision({
    decisionId: reqTwist.decisionId,
    stateVersion: reqTwist.stateVersion,
    selectedPatternRef: twistPatternIdx,
  });
  console.log(`[QUICK] Player A が ドロー に対して Quick アクション「ツイスト」で割り込み！`);

  // Twist 解決
  const reqTwistPass1 = nextRequest(step, "Turn 2：Player B がツイストにパス");
  step = session.submitDecision({
    decisionId: reqTwistPass1.decisionId,
    stateVersion: reqTwistPass1.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqTwistPass1),
  });

  const reqTwistPass2 = nextRequest(step, "Turn 2：Player A がツイストにパス");
  step = session.submitDecision({
    decisionId: reqTwistPass2.decisionId,
    stateVersion: reqTwistPass2.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqTwistPass2),
  });
  const reqTwistState = nextRequest(step, "Turn 2：Player B がツイストの状態を選ぶ");
  step = session.submitDecision({
    decisionId: reqTwistState.decisionId,
    stateVersion: reqTwistState.stateVersion,
    selectedPatternRef: reqTwistState.patterns.findIndex(
      (p) => reqTwistState.catalog.effectSelections[p.effectSelectionRef!]?.selectedValues?.[0] === "drive"
    ),
  });
  console.log(`[RESOLVE] ツイストが先に解決 (LIFO順序)。Player A が選んだドライブ状態になる`);

  // Draw 解決
  const reqDrawPass1 = nextRequest(step, "Turn 2：Player B がドローにパス");
  step = session.submitDecision({
    decisionId: reqDrawPass1.decisionId,
    stateVersion: reqDrawPass1.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqDrawPass1),
  });

  const reqDrawPass2 = nextRequest(step, "Turn 2：Player A がドローにパス");
  step = session.submitDecision({
    decisionId: reqDrawPass2.decisionId,
    stateVersion: reqDrawPass2.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqDrawPass2),
  });
  console.log(`[RESOLVE] ドロー解決: Player B が 2枚ドロー (残りLife: ${state.players.p2.life.length}枚, 手札: ${state.players.p2.hand.length}枚)`);

  // End
  const reqEnd2 = nextRequest(step, "Turn 2：Player B がエンドをリクエスト");
  const endIdx2 = findActionPatternIndex(reqEnd2, "action.end");
  step = session.submitDecision({
    decisionId: reqEnd2.decisionId,
    stateVersion: reqEnd2.stateVersion,
    selectedPatternRef: endIdx2,
  });

  const reqEndPass3 = nextRequest(step, "Turn 2：Player B がエンドにパス");
  step = session.submitDecision({
    decisionId: reqEndPass3.decisionId,
    stateVersion: reqEndPass3.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqEndPass3),
  });

  const reqEndPass4 = nextRequest(step, "Turn 2：Player A がエンドにパス");
  step = session.submitDecision({
    decisionId: reqEndPass4.decisionId,
    stateVersion: reqEndPass4.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqEndPass4),
  });

  // =========================================================================
  // Turn 3
  // =========================================================================
  subHeader("Turn 3: Player A の手番 (決着)");
  // Draw 解決
  const reqDrawPass3 = nextRequest(step, "Turn 3：Player A がドローにパス");
  step = session.submitDecision({
    decisionId: reqDrawPass3.decisionId,
    stateVersion: reqDrawPass3.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqDrawPass3),
  });

  const reqDrawPass4 = nextRequest(step, "Turn 3：Player B がドローにパス");
  step = session.submitDecision({
    decisionId: reqDrawPass4.decisionId,
    stateVersion: reqDrawPass4.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqDrawPass4),
  });

  // Attack
  const reqAtk3 = nextRequest(step, "Turn 3：Player A がアタックをリクエスト");
  const atkIdx3 = findActionPatternIndex(reqAtk3, "action.attack");
  step = session.submitDecision({
    decisionId: reqAtk3.decisionId,
    stateVersion: reqAtk3.stateVersion,
    selectedPatternRef: atkIdx3,
  });

  const reqAtkPass1 = nextRequest(step, "Turn 3：Player A がアタックにパス");
  step = session.submitDecision({
    decisionId: reqAtkPass1.decisionId,
    stateVersion: reqAtkPass1.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqAtkPass1),
  });

  const reqAtkPass2 = nextRequest(step, "Turn 3：Player B がアタックにパス");
  step = session.submitDecision({
    decisionId: reqAtkPass2.decisionId,
    stateVersion: reqAtkPass2.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqAtkPass2),
  });

  // アタッカー選択
  const reqAtkSel2 = nextRequest(step, "Turn 3：Player A がアタックの兵士を選ぶ");
  const selectAtk2Pattern = reqAtkSel2.patterns.findIndex((p: any) => {
    const sel = reqAtkSel2.catalog.effectSelections[p.effectSelectionRef!];
    return Array.isArray(sel?.selectedValues) && sel.selectedValues.includes("soldier-p1-2");
  });
  step = session.submitDecision({
    decisionId: reqAtkSel2.decisionId,
    stateVersion: reqAtkSel2.stateVersion,
    selectedPatternRef: selectAtk2Pattern,
  });

  // Block PASS/PASS
  const reqBlockPass3 = nextRequest(step, "Turn 3：Player A がブロックにパス");
  step = session.submitDecision({
    decisionId: reqBlockPass3.decisionId,
    stateVersion: reqBlockPass3.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqBlockPass3),
  });

  const reqBlockPass4 = nextRequest(step, "Turn 3：Player B がブロックにパス");
  step = session.submitDecision({
    decisionId: reqBlockPass4.decisionId,
    stateVersion: reqBlockPass4.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqBlockPass4),
  });

  // ブロックなし選択
  const reqBlockSel2 = nextRequest(step, "Turn 3：Player B がブロックの兵士を選ぶ");
  const selectNoBlockPattern = reqBlockSel2.patterns.findIndex((p: any) => {
    const sel = reqBlockSel2.catalog.effectSelections[p.effectSelectionRef!];
    return Array.isArray(sel?.assignments) && sel.assignments.every((a: any) => a.selectedUnitIds.length === 0);
  });
  step = session.submitDecision({
    decisionId: reqBlockSel2.decisionId,
    stateVersion: reqBlockSel2.stateVersion,
    selectedPatternRef: selectNoBlockPattern,
  });

  // DamageJudge PASS/PASS
  const reqDjPass3 = nextRequest(step, "Turn 3：Player A がダメージ判定にパス");
  step = session.submitDecision({
    decisionId: reqDjPass3.decisionId,
    stateVersion: reqDjPass3.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqDjPass3),
  });

  const reqDjPass4 = nextRequest(step, "Turn 3：Player B がダメージ判定にパス");
  step = session.submitDecision({
    decisionId: reqDjPass4.decisionId,
    stateVersion: reqDjPass4.stateVersion,
    selectedPatternRef: findPassPatternIndex(reqDjPass4),
  });

  subHeader("対戦結果");
  console.log(`Player B ライフ: ${state.players.p2.life.length}枚`);
  if (step.type === "FINISHED") {
    const winnerName = state.players[step.result.winner || ""]?.name || step.result.winner;
    console.log(`\n${colors.bold}${colors.green}★ 勝者: ${winnerName} (${step.result.winner}) ★${colors.reset}`);
    console.log(`終了理由: ${step.result.reason}`);
    console.log(`\n${colors.bold}${colors.green}[SUCCESS] 1戦通しの全コアフロー (Attack, Block, DamageJudge, End, Charge, Draw, Quick, 勝敗判定) が正常に完走しました。${colors.reset}`);
  } else {
    throw new Error(`ゲームが FINISHED に到達しませんでした (type: ${step.type})`);
  }
}

