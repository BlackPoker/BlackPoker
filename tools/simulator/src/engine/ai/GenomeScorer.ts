import { DecisionDNA, DecisionDNAExecutionError } from "../../domain/ai/DecisionDNATypes";
import {
  EncodedDecisionFeatures,
  CONTEXT_FEATURE_NAMES,
  PATTERN_FEATURE_NAMES,
} from "../../domain/ai/DecisionFeatureTypes";

/**
 * スコアリングされた単一合法手の結果
 */
export interface ScoredPattern {
  readonly patternRef: number;
  readonly kind: string;
  readonly logicalPatternKey?: string;
  readonly score: number;
}

/**
 * 単一特徴量の線形重み寄与
 */
export interface FeatureContribution {
  readonly index: number;
  readonly name: string;
  readonly value: number;
  readonly weight: number;
  readonly contribution: number;
}

/**
 * Context-Pattern 相互作用の寄与
 */
export interface InteractionContribution {
  readonly contextIndex: number;
  readonly contextName: string;
  readonly contextValue: number;
  readonly patternIndex: number;
  readonly patternName: string;
  readonly patternValue: number;
  readonly weight: number;
  readonly contribution: number;
}

/**
 * 合法手のスコア詳細内訳（デバッグ・分析用）
 */
export interface ScoreExplanation {
  readonly patternRef: number;
  readonly kind: string;
  readonly logicalPatternKey?: string;
  readonly totalScore: number;
  readonly linearScore: number;
  readonly interactionScore: number;
  readonly linearContributions: readonly FeatureContribution[];
  readonly interactionContributions: readonly InteractionContribution[];
}

/**
 * EncodedDecisionFeatures と DecisionDNA から、各合法手の評価値を計算する純粋関数スコアラー。
 *
 * 【Scoring Formula v1 (Linear + Bilinear Interaction)】
 * score(pattern) = Σ_j (w_j * p_j) + Σ_i Σ_j (M_ij * c_i * p_j)
 *
 * - c_i: Context Feature (i in 0..24)
 * - p_j: Pattern Feature (j in 0..56)
 * - w_j: Pattern Linear Weight (j in 0..56)
 * - M_ij: Context-Pattern Interaction Weight (Row-major: i * 57 + j)
 *
 * 【設計原則】
 * 1. Stateless / Pure Function: RNG や日付・内部可変状態を持たず、同一入力に対し完全に同一の出力を返します。
 * 2. Strict Determinism: 加算順序は pattern index 昇順、context index 昇順で固定されます。
 * 3. Finite Score Contract: 浮動小数点演算の結果が有限数 (Number.isFinite) でない場合は例外をスローします (サイレントクランプ禁止)。
 */
export class GenomeScorer {
  /**
   * 各 LegalPattern のスコアを計算
   */
  public static score(
    features: Readonly<EncodedDecisionFeatures>,
    dna: Readonly<DecisionDNA>
  ): ScoredPattern[] {
    if (dna.featureSchemaVersion !== features.featureSchemaVersion) {
      throw new DecisionDNAExecutionError(
        `FeatureSchemaVersion 不一致: DNA=${dna.featureSchemaVersion}, Features=${features.featureSchemaVersion}`
      );
    }

    const contextValues = features.context.values;
    const patterns = features.patterns;
    const pWeights = dna.patternWeights;
    const cpWeights = dna.contextPatternWeights;
    const pDim = dna.patternDimension;
    const cDim = dna.contextDimension;

    const results: ScoredPattern[] = [];

    for (let pIdx = 0; pIdx < patterns.length; pIdx++) {
      const pat = patterns[pIdx];
      const pValues = pat.values;

      let score = 0;

      // 1. Pattern Linear Weights: Σ_j w_j * p_j
      for (let j = 0; j < pDim; j++) {
        const p_j = pValues[j] ?? 0;
        const w_j = pWeights[j] ?? 0;
        score += w_j * p_j;
      }

      // 2. Context-Pattern Interaction: Σ_i Σ_j M_ij * c_i * p_j (Row-major 順序固定)
      for (let i = 0; i < cDim; i++) {
        const c_i = contextValues[i] ?? 0;
        if (c_i === 0) continue;

        const rowOffset = i * pDim;
        for (let j = 0; j < pDim; j++) {
          const p_j = pValues[j] ?? 0;
          if (p_j === 0) continue;

          const m_ij = cpWeights[rowOffset + j] ?? 0;
          score += m_ij * c_i * p_j;
        }
      }

      if (!Number.isFinite(score)) {
        throw new DecisionDNAExecutionError(
          `Pattern [ref: ${pat.patternRef}] のスコア演算結果が非有限数となりました: ${score}`
        );
      }

      results.push({
        patternRef: pat.patternRef,
        kind: pat.kind,
        logicalPatternKey: pat.logicalPatternKey,
        score,
      });
    }

    return results;
  }

  /**
   * 盤面の特徴と重みの掛け算を、先に1回だけ済ませた DNA（#755）。手ごとに同じ掛け算をくり返さないので、手が多いほど速い。
   * 足す順が変わるので、点の最後の桁が、済ませないときと変わることがある。
   */
  public static foldContext(contextValues: readonly number[], dna: Readonly<DecisionDNA>): DecisionDNA {
    const patternWeights = [...dna.patternWeights];
    contextValues.forEach((c_i, i) => {
      if (c_i === 0) return;
      for (let j = 0; j < patternWeights.length; j++) {
        patternWeights[j] += dna.contextPatternWeights[i * patternWeights.length + j] * c_i;
      }
    });
    return { ...dna, patternWeights, contextDimension: 0, contextPatternWeights: [] };
  }

  /**
   * 単一パターンの特徴量ベクトルに対するスコアを高速計算 (ストリーミング評価用)
   * 厳密な純粋関数、決定論、非有限数 Fail-Closed 契約を維持します。
   */
  public static scoreSinglePattern(
    contextValues: readonly number[],
    pValues: readonly number[],
    dna: Readonly<DecisionDNA>
  ): number {
    const pWeights = dna.patternWeights;
    const cpWeights = dna.contextPatternWeights;
    const pDim = dna.patternDimension;
    const cDim = dna.contextDimension;

    let score = 0;

    // 1. Pattern Linear Weights: Σ_j w_j * p_j
    for (let j = 0; j < pDim; j++) {
      const p_j = pValues[j] ?? 0;
      const w_j = pWeights[j] ?? 0;
      score += w_j * p_j;
    }

    // 2. Context-Pattern Interaction: Σ_i Σ_j M_ij * c_i * p_j (Row-major 順序固定)
    for (let i = 0; i < cDim; i++) {
      const c_i = contextValues[i] ?? 0;
      if (c_i === 0) continue;

      const rowOffset = i * pDim;
      for (let j = 0; j < pDim; j++) {
        const p_j = pValues[j] ?? 0;
        if (p_j === 0) continue;

        const m_ij = cpWeights[rowOffset + j] ?? 0;
        score += m_ij * c_i * p_j;
      }
    }

    if (!Number.isFinite(score)) {
      throw new DecisionDNAExecutionError(
        `単一パターンのスコア演算結果が非有限数となりました: ${score}`
      );
    }

    return score;
  }

  /**
   * 合法手のスコアを特徴量別に詳細分解して説明を生成する（デバッグ・分析用）
   */
  public static explainScore(
    features: Readonly<EncodedDecisionFeatures>,
    dna: Readonly<DecisionDNA>,
    targetPatternRef?: number
  ): ScoreExplanation[] {
    if (dna.featureSchemaVersion !== features.featureSchemaVersion) {
      throw new DecisionDNAExecutionError(
        `FeatureSchemaVersion 不一致: DNA=${dna.featureSchemaVersion}, Features=${features.featureSchemaVersion}`
      );
    }

    const contextValues = features.context.values;
    const patterns = features.patterns;
    const pWeights = dna.patternWeights;
    const cpWeights = dna.contextPatternWeights;
    const pDim = dna.patternDimension;
    const cDim = dna.contextDimension;

    const explanations: ScoreExplanation[] = [];

    for (let pIdx = 0; pIdx < patterns.length; pIdx++) {
      const pat = patterns[pIdx];
      if (targetPatternRef !== undefined && pat.patternRef !== targetPatternRef) {
        continue;
      }

      const pValues = pat.values;
      const linearContributions: FeatureContribution[] = [];
      const interactionContributions: InteractionContribution[] = [];

      let linearScore = 0;
      let interactionScore = 0;

      // 1. Pattern Linear Weights
      for (let j = 0; j < pDim; j++) {
        const p_j = pValues[j] ?? 0;
        const w_j = pWeights[j] ?? 0;
        const contrib = w_j * p_j;
        linearScore += contrib;

        if (contrib !== 0 || (p_j !== 0 && w_j !== 0)) {
          linearContributions.push({
            index: j,
            name: PATTERN_FEATURE_NAMES[j] ?? `p_${j}`,
            value: p_j,
            weight: w_j,
            contribution: contrib,
          });
        }
      }

      // 2. Context-Pattern Interaction
      for (let i = 0; i < cDim; i++) {
        const c_i = contextValues[i] ?? 0;
        if (c_i === 0) continue;

        const rowOffset = i * pDim;
        for (let j = 0; j < pDim; j++) {
          const p_j = pValues[j] ?? 0;
          if (p_j === 0) continue;

          const m_ij = cpWeights[rowOffset + j] ?? 0;
          const contrib = m_ij * c_i * p_j;
          interactionScore += contrib;

          if (contrib !== 0) {
            interactionContributions.push({
              contextIndex: i,
              contextName: CONTEXT_FEATURE_NAMES[i] ?? `c_${i}`,
              contextValue: c_i,
              patternIndex: j,
              patternName: PATTERN_FEATURE_NAMES[j] ?? `p_${j}`,
              patternValue: p_j,
              weight: m_ij,
              contribution: contrib,
            });
          }
        }
      }

      const totalScore = linearScore + interactionScore;

      // 寄与の絶対値降順でソート
      linearContributions.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
      interactionContributions.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));

      explanations.push({
        patternRef: pat.patternRef,
        kind: pat.kind,
        logicalPatternKey: pat.logicalPatternKey,
        totalScore,
        linearScore,
        interactionScore,
        linearContributions,
        interactionContributions,
      });
    }

    return explanations;
  }
}
