import { PlayerKey } from "../../domain/decision/DecisionSource";

/**
 * 対戦モード種別:
 * - "humanVsHuman": 従来の同一画面パス＆プレイ方式
 * - "humanVsAi": 人間対AIポリシー方式
 */
export type PlaytestMatchMode = "humanVsHuman" | "humanVsAi";

/**
 * Playtest UIで選択可能な既存AI Policy ID
 */
export type PlaytestPolicyId =
  | "playtestConservative"
  | "firstLegal"
  | "seededRandom"
  | "manualGenericGenome"
  | "zeroGenome"
  | "evolution-g1-best"
  | "gen8-champion-candidate"
  | "gen9-r4-v72"
  | "gen9-cost-preview-v73"
  | "gen9-r4-v72b"
  | "gen9-cost-v73b"
  | "gen9-r4-v72c"
  | "gen9-cost-v73c"
  | "pack-student"
  | "extra-student";

/**
 * UI表示用メタデータ
 */
export interface PlaytestPolicyOption {
  readonly id: PlaytestPolicyId;
  readonly label: string;
  readonly description: string;
  /** 公式レギュレーションなど、決定論的 Seed が定義されている環境でのみ有効 */
  readonly requiresSeed?: boolean;
  /** 対応レギュレーションID一覧 (未指定の場合は全環境対応) */
  readonly supportedRegulationIds?: readonly string[];
  /** 対応する形式を選んだら、初めからこの AI を選んでおく */
  readonly isInitialChoice?: boolean;
  /** 進化AI詳細メタデータ (UI表示用) */
  readonly evolutionDetails?: {
    readonly generation: string;
    readonly baselineRecord: string;
    readonly dnaSchema: string;
    readonly humanPerformance: string;
    readonly disclaimer: string;
  };
}

/** 画面を開いたときに選んである AI */
export const DEFAULT_PLAYTEST_POLICY_ID: PlaytestPolicyId = "playtestConservative";

export const PLAYTEST_POLICY_OPTIONS: readonly PlaytestPolicyOption[] = [
  {
    id: "playtestConservative",
    label: "Conservative (Playtest推奨)",
    description: "手札を温存しながら基本行動を行う、動作確認向けの決定論的AI",
  },
  {
    id: "firstLegal",
    label: "FirstLegal (Baseline)",
    description: "最初の合法手を常に選択する決定論的ベースライン",
  },
  {
    id: "seededRandom",
    label: "SeededRandom (Baseline)",
    description: "PRNGによる擬似乱数選択（DNA不使用・Official環境専用）",
    requiresSeed: true,
  },
  {
    id: "manualGenericGenome",
    label: "ManualGenericGenome (Experimental)",
    description: "手動設計された固定重みによるベースライン（※進化・学習済みDNAではありません）",
  },
  {
    id: "zeroGenome",
    label: "ZeroGenome (Debug)",
    description: "全特徴量重み0の基準値（DNA重みなしのデバッグ用）",
  },
  {
    id: "evolution-g1-best",
    label: "Evolution g1 Best (Experimental)",
    description: "進化学習で生成されたGenome AI。Baseline内で9勝1敗。対人戦の強さは未検証です。",
    supportedRegulationIds: ["light-entry16"],
    evolutionDetails: {
      generation: "g1",
      baselineRecord: "9勝1敗",
      dnaSchema: "v6",
      humanPerformance: "未評価",
      disclaimer: "※「9勝1敗」は同一世代母集団内での実験戦績であり、対人戦での一般的な強さを保証するものではありません。",
    },
  },
  {
    id: "gen8-champion-candidate",
    label: "Gen 8 Champion Candidate（正式Holdout検証済み）",
    description: "スタンダード＋パック向け進化AI。Gen 7との正式Holdout 240試合で147勝93敗。人間との対戦品質は評価中。",
    supportedRegulationIds: ["standard-pack"],
    evolutionDetails: {
      generation: "Gen 8 (g0-ind7-cross7)",
      baselineRecord: "正式Holdout 240試合 147勝93敗 (勝率61.25%, 95% CI [55.22%, 67.28%])",
      dnaSchema: "v6",
      humanPerformance: "評価中",
      disclaimer: "※正式Holdout 240試合でGen 7に統計的優位性 (p = 0.0001663) を確立。人間対戦における戦術の自然さ・操作感は現在評価中です。",
    },
  },
  {
    id: "gen9-r4-v72",
    label: "Gen 9 R4 — 戦術AI",
    description: "攻撃・防御・Counter・PASSを戦術的に判断するGen9 AI。Gen8 Championとの検証対戦60試合で41勝19敗。人間との対戦での強さは未検証です。",
    supportedRegulationIds: ["standard-pack"],
    evolutionDetails: {
      generation: "Gen 9 R4 (v7.2)",
      baselineRecord: "Gen8 Championとの検証対戦 60試合 41勝19敗 (勝率68.3%, 95% CI [55.8%, 78.7%])",
      dnaSchema: "v7.2",
      humanPerformance: "未検証",
      disclaimer: "※Gen8 Championとの検証対戦60試合で41勝19敗を記録。人間との対戦における強さや自然さは未検証です。",
    },
  },
  {
    id: "gen9-cost-preview-v73",
    label: "Gen 9 v7.3 — コスト評価AI（実験版）",
    description: "最新のコスト支払い特徴量を使用する実験版。Jokerや高ランクカードの廃棄、ユニット犠牲、ライフ支払いを評価します。固定診断重みを使用しており、学習済みの最強AIではありません。",
    supportedRegulationIds: ["standard-pack"],
    evolutionDetails: {
      generation: "Gen 9 v7.3 (コスト評価プレビュー)",
      baselineRecord: "コスト支払い特徴量識別可能率 93.55% (固定診断重み適用)",
      dnaSchema: "v7.3",
      humanPerformance: "未検証",
      disclaimer: "※固定診断重みを使用した実験版であり、学習済みの最適重みではありません。最強AIと誤認しないでください。",
    },
  },
  {
    id: "gen9-r4-v72b",
    label: "Gen 9 R4 — 戦術AI (v7.2b 完成版)",
    description: "自滅攻撃の回避、能動攻撃魔法の評価を追加したGen9完成版戦術AI。人間との自然な対戦向けに調整されています。",
    supportedRegulationIds: ["standard-pack"],
    evolutionDetails: {
      generation: "Gen 9 R4 (v7.2b 完成版)",
      baselineRecord: "犬死攻撃完全回避・直接攻撃魔法評価対応",
      dnaSchema: "v7.2b",
      humanPerformance: "Playtest推奨",
      disclaimer: "※Work 5-7B/R1で行動品質を改善した完成版AIです。",
    },
  },
  {
    id: "gen9-cost-v73b",
    label: "Gen 9 v7.3b — コスト評価AI (完成版)",
    description: "コスト支払い評価に加え、自滅攻撃回避・攻撃魔法評価を統合した24次元完成版AI。",
    supportedRegulationIds: ["standard-pack"],
    evolutionDetails: {
      generation: "Gen 9 v7.3b (完成版)",
      baselineRecord: "コスト支払い特徴量93.55%識別 + 犬死攻撃回避",
      dnaSchema: "v7.3b",
      humanPerformance: "Playtest推奨",
      disclaimer: "※コスト支払い特徴量と最新の行動品質改善を統合した実験・完成版です。",
    },
  },
  {
    id: "gen9-r4-v72c",
    label: "Gen 9 R4 — 実戦品質改善AI (v7.2c)",
    description: "不利な犬死ブロックの抑制と、アタッカー選択時の兵士温存を統合した実戦品質改善版AI。",
    supportedRegulationIds: ["standard-pack"],
    evolutionDetails: {
      generation: "Gen 9 R4 (v7.2c 実戦改善版)",
      baselineRecord: "犬死ブロック回避 + 兵士温存戦術統合",
      dnaSchema: "v7.2c",
      humanPerformance: "Playtest推奨",
      disclaimer: "※実戦プレイテストのフィードバックに基づき、守備ブロック判断と兵士温存を改善した最新AIです。",
    },
  },
  {
    id: "gen9-cost-v73c",
    label: "Gen 9 v7.3c — コスト・実戦改善AI (v7.3c)",
    description: "コスト評価に加え、不利ブロック抑制・兵士温存戦術を統合した24次元実戦品質改善版AI。",
    supportedRegulationIds: ["standard-pack"],
    evolutionDetails: {
      generation: "Gen 9 v7.3c (実戦改善版)",
      baselineRecord: "24次元コスト評価 + 不利ブロック回避 + 兵士温存",
      dnaSchema: "v7.3c",
      humanPerformance: "Playtest推奨",
      disclaimer: "※コスト支払い特徴量と最新のブロック・兵士温存改善を統合した最新AIです。",
    },
  },
  {
    id: "pack-student",
    label: "対戦で育てた AI",
    description:
      "AI どうしの対戦の、勝ち負けから育てた AI。v7.3c に1,000試合で793勝しました。人が相手のときの強さは測っていません。",
    supportedRegulationIds: ["standard-pack"],
  },
  {
    id: "extra-student",
    label: "エクストラの練習相手（試作）",
    description:
      "動作確認と練習の相手。この形式の自分どうしの対戦の、勝ち負けから育てた AI。先攻なら、最初のターンに勝つこともあります。人が相手のときの強さは測っていません。",
    supportedRegulationIds: ["mast-extra"],
    isInitialChoice: true,
  },
];

/** その形式で使える AI か */
export function isPolicyForRegulation(policyId: PlaytestPolicyId, regulationId: string | null): boolean {
  const supported = PLAYTEST_POLICY_OPTIONS.find((option) => option.id === policyId)?.supportedRegulationIds;
  return !supported || (regulationId !== null && supported.includes(regulationId));
}

/** 形式を選び直したあとの AI。その形式に、初めから選んでおく AI があれば、それにする。なければ、選んでいた AI のまま */
export function choosePolicyForRegulation(current: PlaytestPolicyId, regulationId: string | null): PlaytestPolicyId {
  const initial = PLAYTEST_POLICY_OPTIONS.filter((option) => option.isInitialChoice);
  const own = initial.find((option) => regulationId !== null && option.supportedRegulationIds?.includes(regulationId));
  if (own) return own.id;
  // ほかの形式のために選んであった AI は、持ち越さない
  return initial.some((option) => option.id === current) ? DEFAULT_PLAYTEST_POLICY_ID : current;
}

/** 別の画面（形式は from）で選んだ AI を、形式が to の画面で受け取る。同じ形式ならそのまま、違えば、形式を選び直したときと同じに決める */
export function receivePolicy(policyId: PlaytestPolicyId, from: string | null, to: string | null): PlaytestPolicyId {
  return from === to ? policyId : choosePolicyForRegulation(policyId, to);
}

/**
 * 各席（p1, p2）のコントローラー定義
 */
export type PlaytestSeatController =
  | {
      readonly kind: "HUMAN";
    }
  | {
      readonly kind: "POLICY";
      readonly policyId: PlaytestPolicyId;
    };

/**
 * 対戦における全席のコントローラーマッピング
 */
export interface PlaytestSeatControllers {
  readonly p1: PlaytestSeatController;
  readonly p2: PlaytestSeatController;
}

/**
 * 対戦モードに応じた Human Seat の正規化
 * Human vs AI では先攻・後攻はライフトップ比較により自動決定され、
 * Human 側の席は常に "p1" に正規化されます。
 * Human vs Human では指定された席（デフォルト "p1"）をそのまま維持します。
 */
export function normalizeHumanSeatForMode(
  mode: PlaytestMatchMode,
  humanSeat: "p1" | "p2" = "p1"
): "p1" | "p2" {
  return mode === "humanVsAi" ? "p1" : humanSeat;
}

/**
 * 対戦モード・人間席・AI Policy ID から SeatControllers を構築
 */
export function createSeatControllers(
  mode: PlaytestMatchMode,
  humanSeat: PlayerKey = "p1",
  policyId: PlaytestPolicyId = "firstLegal"
): PlaytestSeatControllers {
  if (mode === "humanVsHuman") {
    return {
      p1: { kind: "HUMAN" },
      p2: { kind: "HUMAN" },
    };
  }

  // humanVsAi
  if (humanSeat === "p2") {
    return {
      p1: { kind: "POLICY", policyId },
      p2: { kind: "HUMAN" },
    };
  }

  // デフォルト: p1 = Human, p2 = AI
  return {
    p1: { kind: "HUMAN" },
    p2: { kind: "POLICY", policyId },
  };
}

/**
 * 指定プレイヤー席が人間かどうかを判定
 */
export function isHumanSeat(seatControllers: PlaytestSeatControllers, playerId: string): boolean {
  if (playerId === "p1") return seatControllers.p1.kind === "HUMAN";
  if (playerId === "p2") return seatControllers.p2.kind === "HUMAN";
  return false;
}

/**
 * 人間プレイヤーの席ID（"p1" | "p2"）を取得（Human vs AI モード用。Human vs Human の場合は null）
 */
export function getHumanPlayerId(seatControllers: PlaytestSeatControllers): PlayerKey | null {
  const p1Human = seatControllers.p1.kind === "HUMAN";
  const p2Human = seatControllers.p2.kind === "HUMAN";
  if (p1Human && !p2Human) return "p1";
  if (!p1Human && p2Human) return "p2";
  return null;
}

/**
 * 指定席に設定された Policy ID を取得（POLICY でない場合は null）
 */
export function getPolicyIdForSeat(
  seatControllers: PlaytestSeatControllers,
  playerId: string
): PlaytestPolicyId | null {
  if (playerId === "p1" && seatControllers.p1.kind === "POLICY") return seatControllers.p1.policyId;
  if (playerId === "p2" && seatControllers.p2.kind === "POLICY") return seatControllers.p2.policyId;
  return null;
}
