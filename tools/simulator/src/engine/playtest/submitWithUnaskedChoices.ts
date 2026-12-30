import { findDefaultPattern, isGraveTopReselection } from "../../domain/decision/defaultPattern";
import type { DecisionRequest } from "../../domain/decision/DecisionRequest";
import type { DecisionResponse } from "../../domain/decision/DecisionResponse";
import type { GameSession, GameSessionStep } from "../session/GameSession";
import type { DecisionPolicy, PolicyDescriptor } from "../simulation/DecisionPolicy";
import { isHumanSeat, type PlaytestSeatControllers } from "./PlaytestSeatController";

/** 画面に出さずに答えた判断。policy は、AI の席のとき */
export interface UnaskedDecision {
  readonly request: DecisionRequest;
  readonly response: DecisionResponse;
  readonly policy?: PolicyDescriptor;
}

/** 画面に出さずに答える判断なら、その答え。人に聞く判断なら undefined */
export type UnaskedAnswerer = (request: DecisionRequest) => UnaskedDecision | undefined;

/**
 * 選ばないでおくと、どう進むかが決まっている判断（墓地の一番上の選び直し、誘発を処理する順番）のうち、画面に出さないものに答える。
 * - AI の席：その AI が選ぶ
 * - 人の席：墓地の一番上を自動で選ぶ設定なら、選び直しは、今の一番上のまま
 */
export function createUnaskedAnswerer(seats: PlaytestSeatControllers, policies: Record<string, DecisionPolicy>, keepsGraveTop = false): UnaskedAnswerer {
  return (request) => {
    const selectedPatternRef = findDefaultPattern(request);
    if (selectedPatternRef === undefined) return undefined;
    if (isHumanSeat(seats, request.playerId)) {
      return keepsGraveTop && isGraveTopReselection(request)
        ? { request, response: { decisionId: request.decisionId, stateVersion: request.stateVersion, selectedPatternRef } }
        : undefined;
    }
    const policy = policies[request.playerId];
    return policy && { request, response: policy.choose(request), policy: policy.descriptor };
  };
}

/**
 * 判断を1つ送り、続けて来る、画面に出さない判断にも答えて、次の判断まで進める（#738・#745）。
 *
 * 記録の行・知らせ・演出は、1回に送って起きたことから作る。画面に出さない判断を別に送ると、だれも何も選んでいないのに、
 * 1つの解決の知らせが2つに分かれる。
 */
export function submitWithUnaskedChoices(session: GameSession, response: DecisionResponse, answer: UnaskedAnswerer): { step: GameSessionStep; unasked: UnaskedDecision[] } {
  const unasked: UnaskedDecision[] = [];
  let step = session.submitDecision(response);
  for (;;) {
    const decision = step.type === "WAITING_FOR_DECISION" ? answer(step.request) : undefined;
    if (!decision) return { step, unasked };
    unasked.push(decision);
    step = session.submitDecision(decision.response);
  }
}
