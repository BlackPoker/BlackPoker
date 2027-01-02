import type { DecisionRequest } from "../../domain/decision/DecisionRequest";
import type { DecisionResponse } from "../../domain/decision/DecisionResponse";
import { findDefaultPattern } from "../../domain/decision/defaultPattern";
import type { DecisionPolicy } from "../simulation/DecisionPolicy";

/**
 * 選ばないでおくと、どう進むかが決まっている判断（墓地の一番上の選び直し、誘発を処理する順番）は、AI に聞かずに、そのとおりに進める（#738・#745）。
 *
 * 今の AI は、この2つを聞かれない対戦で作ったので、聞くと、覚えていない判断を点の偶然で決め、乱数も余分に使って、ほかの手まで変わる。
 * 手の強さを人が決めているのではないので、この2つを聞かれる対戦で新しく育てた AI は、これで包まずに、自分で選ばせる
 * （docs/ai/AI_PHILOSOPHY.md の 10.1。学習で使う SimulationRunner は、包んでいない AI に聞く）。
 */
export function withDefaultChoices(policy: DecisionPolicy): DecisionPolicy {
  // 名前・種類・設定は、もとの AI のものがそのまま見える。decide は choose を呼ぶので、choose だけを包む
  return Object.assign(Object.create(policy), {
    choose(request: Readonly<DecisionRequest>): DecisionResponse {
      const selectedPatternRef = findDefaultPattern(request);
      if (selectedPatternRef === undefined) return policy.choose(request);
      return { decisionId: request.decisionId, stateVersion: request.stateVersion, selectedPatternRef };
    },
  });
}
