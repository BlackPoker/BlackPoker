import { DecisionRequest } from "../../domain/decision/DecisionRequest";
import { DecisionResponse } from "../../domain/decision/DecisionResponse";
import { SemanticFingerprintCalculator } from "../ai/SemanticFingerprintCalculator";
import { DecisionPolicy } from "./DecisionPolicy";

/** 今のターンに、アクションをリクエストしたときの依頼と、リクエストしたアクション */
interface Requested {
  readonly request: Readonly<DecisionRequest>;
  readonly actionId: string;
  fingerprint?: string;
}

const wrappedPolicies = new WeakSet<DecisionPolicy>();

function actionIdAt(request: Readonly<DecisionRequest>, index: number): string | undefined {
  const ref = request.patterns[index]?.actionSelectionRef;
  return ref === undefined ? undefined : request.catalog.actions[ref].actionId;
}

/** 違う盤面を、早く見分けるための数。同じになったときだけ、指紋で全部を比べる */
function glanceAt({ observation, patterns }: Readonly<DecisionRequest>): string {
  return [patterns.length, ...observation.players.flatMap((p) => [p.lifeDisplay, p.handCount, p.graveCount])].join();
}

/**
 * AI が、同じことを繰り返して終わらなくなるのを防ぐ（#739）。
 *
 * アクションを選ぶとき、同じターンの、同じ盤面・同じ選択肢の判断に戻ってきていたら、
 * 前にそこでリクエストしたアクションを候補から外して、AI に選び直させる。戻るたびに候補が減るので、必ず先へ進む。
 * 「同じ」は、そのプレイヤーに見えるものだけで比べる。
 *
 * - 外すのは、選んだ手だけでなく、同じアクションの手を全部。キーユニットや対象だけを変えた手を残すと、組み合わせを全部試すまで終わらない。
 * - パスと、効果の中で選ぶことは外さない。ステージが空のときはパスできないので、繰り返しには、必ずアクションのリクエストが入る。
 * - 外すと何も残らないときは、外さない。同じ依頼をもう一度渡されたときは、同じ手を返す。
 */
export function withoutRepeats(policy: DecisionPolicy): DecisionPolicy {
  if (wrappedPolicies.has(policy)) return policy;
  let turn = "";
  let requested: Requested[] = [];

  /** AI に見せる候補の番号。外すものがなければ undefined */
  const findCandidates = (request: Readonly<DecisionRequest>): number[] | undefined => {
    if (request.source?.type !== "ACTION_REQUEST") return undefined;
    const thisTurn = `${request.matchId}:${request.observation.turnCount}`;
    if (thisTurn !== turn) [turn, requested] = [thisTurn, []];

    const alike = requested.filter((r) => r.request.decisionId !== request.decisionId && glanceAt(r.request) === glanceAt(request));
    if (alike.length === 0) return undefined;
    const fingerprint = SemanticFingerprintCalculator.computeDrsf3(request);
    const repeated = new Set(
      alike
        .filter((r) => (r.fingerprint ??= SemanticFingerprintCalculator.computeDrsf3(r.request)) === fingerprint)
        .map((r) => r.actionId)
    );
    const rest = [...request.patterns.keys()].filter((i) => !repeated.has(actionIdAt(request, i) ?? ""));
    return rest.length > 0 && rest.length < request.patterns.length ? rest : undefined;
  };

  // 名前・種類・設定は、もとの AI のものがそのまま見える。decide は choose を呼ぶので、choose だけを包む
  const wrapped: DecisionPolicy = Object.assign(Object.create(policy), {
    choose(request: Readonly<DecisionRequest>): DecisionResponse {
      const candidates = findCandidates(request);
      const shown = candidates ? { ...request, patterns: candidates.map((i) => request.patterns[i]) } : request;
      const response = policy.choose(shown);
      const actionId = actionIdAt(shown, response.selectedPatternRef);
      if (request.source?.type === "ACTION_REQUEST" && actionId) requested.push({ request, actionId });
      return candidates ? { ...response, selectedPatternRef: candidates[response.selectedPatternRef] } : response;
    },
  });
  wrappedPolicies.add(wrapped);
  return wrapped;
}
