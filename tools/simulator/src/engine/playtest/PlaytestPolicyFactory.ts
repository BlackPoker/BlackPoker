import { DecisionPolicy, FirstLegalPolicy, RandomPolicy } from "../simulation/DecisionPolicy";
import { PlaytestConservativePolicy } from "./PlaytestConservativePolicy";
import { SeededRandom } from "../random/RandomSource";
import { GenomePolicy } from "../ai/GenomePolicy";
import { DecisionDNACodec } from "../ai/DecisionDNACodec";
import { createManualGenericGenomeDNA } from "../ai/BaselinePolicies";
import { createEvolutionG1BestPolicy, EVOLUTION_G1_BEST_SUPPORTED_REGULATION_ID } from "../ai/EvolutionDNALoader";
import {
  createGen8ChampionCandidatePolicy,
  loadAndValidateGen8ChampionCandidateDNA,
  GEN8_CHAMPION_CANDIDATE_SUPPORTED_REGULATION_ID,
} from "../ai/Gen8DNALoader";
import { Gen9TacticalPrototypePolicy } from "../ai/Gen9TacticalPrototypePolicy";
import {
  Gen9LearnableTacticalPolicy,
  fromV6DNA,
  R4_PRESET_TACTICAL_WEIGHTS,
  TACTICAL_FEATURE_ENCODER_VERSION_V72,
  TACTICAL_FEATURE_ENCODER_VERSION_V73,
} from "../ai/Gen9LearnableTacticalPolicy";
import { GenericTacticalEvaluator } from "../rules/GenericTacticalEvaluator";
import { RulePackage } from "../../domain/rules/RulePackage";
import { COST_DIAGNOSTIC_WEIGHTS } from "../ai/CostFeatureDiagnosticEngine";
import { BatchSimulationRunner } from "../simulation/BatchSimulationRunner";
import { withoutRepeats } from "../simulation/withoutRepeats";
import { PlaytestPolicyId, PlaytestSeatControllers } from "./PlaytestSeatController";
import { withDefaultChoices } from "./withDefaultChoices";
import { withGradualBlocks } from "./withGradualBlocks";
import { withoutCostOnlyActions } from "./withoutCostOnlyActions";
import { DecisionDNA } from "../../domain/ai/DecisionDNATypes";
import extraStudentJson from "../../data/ai/extra-student.json";
import packStudentJson from "../../data/ai/pack-student.json";

export const GEN9_R4_V72_SUPPORTED_REGULATION_ID = "standard-pack";
export const GEN9_COST_PREVIEW_V73_SUPPORTED_REGULATION_ID = "standard-pack";
export const GEN9_R4_V72B_SUPPORTED_REGULATION_ID = "standard-pack";
export const GEN9_COST_V73B_SUPPORTED_REGULATION_ID = "standard-pack";
export const GEN9_R4_V72C_SUPPORTED_REGULATION_ID = "standard-pack";
export const GEN9_COST_V73C_SUPPORTED_REGULATION_ID = "standard-pack";
export const PACK_STUDENT_SUPPORTED_REGULATION_ID = "standard-pack";
export const EXTRA_STUDENT_SUPPORTED_REGULATION_ID = "mast-extra";

/**
 * Playtest UI 用 AI Policy ファクトリ。
 * 既存の Baseline Policy 実装を再利用し、決定論的 Seed Derivation（BatchSimulationRunner.deriveSeed）を適用します。
 */
export class PlaytestPolicyFactory {
  /**
   * 指定 seat および matchSeed に対するシード値を決定論的に導出
   * ※ BatchSimulationRunner.deriveSeed() を再利用して同一計算を保証
   */
  public static derivePolicySeed(matchSeed: number, seat: string): number {
    if (typeof matchSeed !== "number" || !Number.isFinite(matchSeed)) {
      throw new Error(`Invalid matchSeed for policy seed derivation: ${matchSeed}`);
    }
    return BatchSimulationRunner.deriveSeed(matchSeed, 0, seat);
  }

  /**
   * Policy ID に応じた DecisionPolicy インスタンスを生成。同じターンに同じ手を繰り返さないようにして返す
   */
  public static createPolicy(
    policyId: PlaytestPolicyId,
    matchSeed: number | undefined,
    seat: string,
    regulationId?: string,
    rulePackage?: RulePackage
  ): DecisionPolicy {
    return withoutRepeats(withDefaultChoices(this.createBasePolicy(policyId, matchSeed, seat, regulationId, rulePackage)));
  }

  private static createBasePolicy(
    policyId: PlaytestPolicyId,
    matchSeed: number | undefined,
    seat: string,
    regulationId?: string,
    rulePackage?: RulePackage
  ): DecisionPolicy {
    switch (policyId) {
      case "playtestConservative":
        return new PlaytestConservativePolicy();

      case "firstLegal":
        return new FirstLegalPolicy(false);

      case "seededRandom": {
        if (matchSeed === undefined || typeof matchSeed !== "number" || !Number.isFinite(matchSeed)) {
          throw new Error(
            `SeededRandom policy requires a valid match seed. (Core Battle does not define a match seed; please select an Official Regulation or use a deterministic policy)`
          );
        }
        const seed = this.derivePolicySeed(matchSeed, seat);
        return new RandomPolicy(new SeededRandom(seed), `SeededRandom-${seat}`);
      }

      case "manualGenericGenome": {
        const manualDNA = createManualGenericGenomeDNA();
        return new GenomePolicy(manualDNA, "ManualGenericGenome");
      }

      case "zeroGenome": {
        const zeroDNA = DecisionDNACodec.createZeroDecisionDNA({
          id: "playtest-zero-genome-v1",
          name: "ZeroGenome",
        });
        return new GenomePolicy(zeroDNA, "ZeroGenome");
      }

      case "evolution-g1-best": {
        if (regulationId !== EVOLUTION_G1_BEST_SUPPORTED_REGULATION_ID) {
          throw new Error(
            `Evolution g1 Best AI は公式レギュレーション ${EVOLUTION_G1_BEST_SUPPORTED_REGULATION_ID} 専用です (現在の環境: ${regulationId ?? "undefined"})`
          );
        }
        return createEvolutionG1BestPolicy();
      }

      case "gen8-champion-candidate": {
        if (regulationId !== GEN8_CHAMPION_CANDIDATE_SUPPORTED_REGULATION_ID) {
          throw new Error(
            `Gen 8 Champion Candidate AI は公式レギュレーション ${GEN8_CHAMPION_CANDIDATE_SUPPORTED_REGULATION_ID} 専用です (現在の環境: ${regulationId ?? "undefined"})`
          );
        }
        return createGen8ChampionCandidatePolicy();
      }

      case "gen9-r4-v72": {
        if (regulationId !== GEN9_R4_V72_SUPPORTED_REGULATION_ID) {
          throw new Error(
            `Gen 9 R4 戦術AI は公式レギュレーション ${GEN9_R4_V72_SUPPORTED_REGULATION_ID} 専用です (現在の環境: ${regulationId ?? "undefined"})`
          );
        }
        const dna = loadAndValidateGen8ChampionCandidateDNA();
        const evaluator = rulePackage ? new GenericTacticalEvaluator(rulePackage) : undefined;
        return new Gen9TacticalPrototypePolicy(
          dna,
          "Gen 9 R4 — 戦術AI",
          evaluator,
          TACTICAL_FEATURE_ENCODER_VERSION_V72,
          "legacy"
        );
      }

      case "gen9-cost-preview-v73": {
        if (regulationId !== GEN9_COST_PREVIEW_V73_SUPPORTED_REGULATION_ID) {
          throw new Error(
            `Gen 9 v7.3 コスト評価AI（実験版）は公式レギュレーション ${GEN9_COST_PREVIEW_V73_SUPPORTED_REGULATION_ID} 専用です (現在の環境: ${regulationId ?? "undefined"})`
          );
        }
        const dna = loadAndValidateGen8ChampionCandidateDNA();
        const weights = [...R4_PRESET_TACTICAL_WEIGHTS];
        weights[20] = COST_DIAGNOSTIC_WEIGHTS[0];
        weights[21] = COST_DIAGNOSTIC_WEIGHTS[1];
        weights[22] = COST_DIAGNOSTIC_WEIGHTS[2];
        weights[23] = COST_DIAGNOSTIC_WEIGHTS[3];
        const genome = fromV6DNA(dna, weights);
        const evaluator = rulePackage ? new GenericTacticalEvaluator(rulePackage) : undefined;
        return new Gen9LearnableTacticalPolicy(
          genome,
          "Gen 9 v7.3 — コスト評価AI（実験版）",
          evaluator,
          TACTICAL_FEATURE_ENCODER_VERSION_V73,
          "legacy"
        );
      }

      case "gen9-r4-v72b": {
        if (regulationId !== GEN9_R4_V72B_SUPPORTED_REGULATION_ID) {
          throw new Error(
            `Gen 9 R4 戦術AI (v7.2b 完成版) は公式レギュレーション ${GEN9_R4_V72B_SUPPORTED_REGULATION_ID} 専用です (現在の環境: ${regulationId ?? "undefined"})`
          );
        }
        const dna = loadAndValidateGen8ChampionCandidateDNA();
        const evaluator = rulePackage ? new GenericTacticalEvaluator(rulePackage) : undefined;
        return new Gen9TacticalPrototypePolicy(
          dna,
          "Gen 9 R4 — 戦術AI (v7.2b 完成版)",
          evaluator,
          TACTICAL_FEATURE_ENCODER_VERSION_V72,
          "improved"
        );
      }

      case "gen9-cost-v73b": {
        if (regulationId !== GEN9_COST_V73B_SUPPORTED_REGULATION_ID) {
          throw new Error(
            `Gen 9 v7.3b コスト評価AI (完成版) は公式レギュレーション ${GEN9_COST_V73B_SUPPORTED_REGULATION_ID} 専用です (現在の環境: ${regulationId ?? "undefined"})`
          );
        }
        const dna = loadAndValidateGen8ChampionCandidateDNA();
        const weights = [...R4_PRESET_TACTICAL_WEIGHTS];
        weights[20] = COST_DIAGNOSTIC_WEIGHTS[0];
        weights[21] = COST_DIAGNOSTIC_WEIGHTS[1];
        weights[22] = COST_DIAGNOSTIC_WEIGHTS[2];
        weights[23] = COST_DIAGNOSTIC_WEIGHTS[3];
        const genome = fromV6DNA(dna, weights);
        const evaluator = rulePackage ? new GenericTacticalEvaluator(rulePackage) : undefined;
        return new Gen9LearnableTacticalPolicy(
          genome,
          "Gen 9 v7.3b — コスト評価AI (完成版)",
          evaluator,
          TACTICAL_FEATURE_ENCODER_VERSION_V73,
          "improved"
        );
      }

      case "gen9-r4-v72c": {
        if (regulationId !== GEN9_R4_V72C_SUPPORTED_REGULATION_ID) {
          throw new Error(
            `Gen 9 R4 実戦品質改善AI (v7.2c) は公式レギュレーション ${GEN9_R4_V72C_SUPPORTED_REGULATION_ID} 専用です (現在の環境: ${regulationId ?? "undefined"})`
          );
        }
        const dna = loadAndValidateGen8ChampionCandidateDNA();
        const evaluator = rulePackage ? new GenericTacticalEvaluator(rulePackage) : undefined;
        return new Gen9TacticalPrototypePolicy(
          dna,
          "Gen 9 R4 — 実戦品質改善AI (v7.2c)",
          evaluator,
          TACTICAL_FEATURE_ENCODER_VERSION_V72,
          "v7.2c"
        );
      }

      case "gen9-cost-v73c": {
        if (regulationId !== GEN9_COST_V73C_SUPPORTED_REGULATION_ID) {
          throw new Error(
            `Gen 9 v7.3c コスト・実戦改善AI (v7.3c) は公式レギュレーション ${GEN9_COST_V73C_SUPPORTED_REGULATION_ID} 専用です (現在の環境: ${regulationId ?? "undefined"})`
          );
        }
        const dna = loadAndValidateGen8ChampionCandidateDNA();
        const weights = [...R4_PRESET_TACTICAL_WEIGHTS];
        weights[20] = COST_DIAGNOSTIC_WEIGHTS[0];
        weights[21] = COST_DIAGNOSTIC_WEIGHTS[1];
        weights[22] = COST_DIAGNOSTIC_WEIGHTS[2];
        weights[23] = COST_DIAGNOSTIC_WEIGHTS[3];
        const genome = fromV6DNA(dna, weights);
        const evaluator = rulePackage ? new GenericTacticalEvaluator(rulePackage) : undefined;
        return new Gen9LearnableTacticalPolicy(
          genome,
          "Gen 9 v7.3c — コスト・実戦改善AI (v7.3c)",
          evaluator,
          TACTICAL_FEATURE_ENCODER_VERSION_V73,
          "v7.2c"
        );
      }

      case "pack-student": {
        if (regulationId !== PACK_STUDENT_SUPPORTED_REGULATION_ID) {
          throw new Error(
            `対戦で育てた AI は公式レギュレーション ${PACK_STUDENT_SUPPORTED_REGULATION_ID} 専用です (現在の環境: ${regulationId ?? "undefined"})`
          );
        }
        return withGradualBlocks(new GenomePolicy(packStudentJson as DecisionDNA, undefined, true));
      }

      case "extra-student": {
        if (regulationId !== EXTRA_STUDENT_SUPPORTED_REGULATION_ID) {
          throw new Error(
            `エクストラの練習相手は公式レギュレーション ${EXTRA_STUDENT_SUPPORTED_REGULATION_ID} 専用です (現在の環境: ${regulationId ?? "undefined"})`
          );
        }
        // 重みは extra-student.json を差し替えるだけで替わる。形と大きさは GenomePolicy が調べる。名前は、重みの metadata のもの
        return withoutCostOnlyActions(withGradualBlocks(new GenomePolicy(extraStudentJson as DecisionDNA, undefined, true)));
      }

      default: {
        const exhaustiveCheck: never = policyId;
        throw new Error(`Unknown PlaytestPolicyId: ${exhaustiveCheck}`);
      }
    }
  }

  /**
   * SeatControllers 定義に従い、POLICY が指定された席の DecisionPolicy インスタンスマップを生成
   */
  public static createPoliciesForMatch(
    seatControllers: PlaytestSeatControllers,
    matchSeed?: number,
    regulationId?: string,
    rulePackage?: RulePackage
  ): Record<string, DecisionPolicy> {
    const policies: Record<string, DecisionPolicy> = {};

    if (seatControllers.p1.kind === "POLICY") {
      policies.p1 = this.createPolicy(seatControllers.p1.policyId, matchSeed, "p1", regulationId, rulePackage);
    }

    if (seatControllers.p2.kind === "POLICY") {
      policies.p2 = this.createPolicy(seatControllers.p2.policyId, matchSeed, "p2", regulationId, rulePackage);
    }

    return policies;
  }
}
