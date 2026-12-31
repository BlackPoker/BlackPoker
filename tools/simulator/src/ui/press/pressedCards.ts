import type { DecisionRequest } from "../../domain/decision/DecisionRequest";
import type { CanonicalGameEvent } from "../../domain/log/CanonicalMatchLog";
import type { PressToken } from "../table/tablePress";

/** リクエストするときに押した札。防壁設置やオープンのように、どの札にするかを、解決するときに選ぶもの */
export interface PressedCard {
  readonly token: PressToken;
  readonly playerId: string;
  /** リクエストしたときの、記録の長さ。これより後の、最初の自分のリクエストが、その札のもの */
  readonly eventsFrom: number;
}

/** 今の選択が、前に札を押して出したリクエストのものなら、その札 */
export function pressedCardFor({ source }: Readonly<DecisionRequest>, pressed: readonly PressedCard[], events: readonly CanonicalGameEvent[]): PressToken | undefined {
  if (source.type !== "EFFECT_RESOLUTION") return undefined;
  return pressed.find(({ playerId, eventsFrom }) => {
    const created = events.slice(eventsFrom).find((e) => e.type === "request.created" && e.requester === playerId);
    return created?.type === "request.created" && created.requestId === source.sourceRequestRef;
  })?.token;
}
