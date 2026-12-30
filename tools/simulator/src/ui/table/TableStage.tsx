import React, { useMemo } from "react";
import type { ActionRequest } from "../../domain/rules/RulePackage";
import { SeatTag, seatWord, withSeatWords } from "../anime/seat";
import { RichCardText } from "../common/RichCardText";
import { costText } from "../game/StagePanel";
import { getStageRequestDisplayIndex, StageTargetPresenter } from "../game/StageTargetPresenter";
import { cardsText } from "../game/TrumpPresenter";
import { PlayingCard } from "./PlayingCard";
import type { BattleRelationMap } from "./tableTypes";

export interface TableStageProps {
  readonly requests: readonly ActionRequest[];
  readonly waitingRequest?: ActionRequest;
  readonly highlightedRequestId?: string | null;
  readonly battleRelationMap?: BattleRelationMap;
  readonly viewerPlayerId: string;
  /** アニメーションモード。viewer は、画面を見ている人 */
  readonly anime?: { readonly viewer?: string };
}

const PLAYER_NAMES = { p1: "Player A", p2: "Player B" } as const;

/** ステージ。キーカードは、場の札と見分けられるように傾けて置く（公式ルール「ステージの置き方」）。先に解決するものから左に並べる */
export const TableStage: React.FC<TableStageProps> = ({ requests, waitingRequest, highlightedRequestId, battleRelationMap, viewerPlayerId, anime }) => {
  const { requestTargetLabels, targetedRequestIds } = useMemo(
    () => StageTargetPresenter.buildStageTargetPresentation(requests, battleRelationMap, viewerPlayerId, waitingRequest),
    [requests, battleRelationMap, viewerPlayerId, waitingRequest]
  );
  const newestFirst = [...requests].reverse();
  const rows = waitingRequest ? [waitingRequest, ...newestFirst] : newestFirst;

  return (
    <section className="bp-stage" data-testid="stage-panel" aria-label="ステージ">
      {rows.length === 0 ? (
        <div className="bp-stage-empty" data-testid="stage-panel-empty">ステージ</div>
      ) : (
        <div className={`bp-stage-row ${rows.length > 2 ? "bp-stage-many" : ""}`} data-testid="stage-panel-requests">
          {requests.length > 1 && <span className="bp-tag bp-stage-count">{requests.length}件</span>}
          {rows.map((req) => {
            const isWaiting = req === waitingRequest;
            const { isTop, label } = isWaiting ? { isTop: false, label: "処理待ち" } : getStageRequestDisplayIndex(requests.indexOf(req), requests.length);
            const isOwn = req.controller === viewerPlayerId;
            const keyCards: readonly any[] = req.keyCards ?? [];
            const playerName = PLAYER_NAMES[req.controller === "p1" ? "p1" : "p2"];
            // 使った人を「相手」と書くので、対象の「自分」は、使った人のことにも読める。「あなた」にそろえる
            const targets = requestTargetLabels.get(req.id)?.map((label) => (anime?.viewer ? withSeatWords(label, PLAYER_NAMES, anime.viewer).replace(/^自分 /, "あなたの ").replace(/^相手 /, "相手の ") : label));
            return (
              <div
                key={req.id}
                data-testid={isWaiting ? "stage-panel-waiting" : `table-request-${req.id}`}
                className={`bp-request ${isTop ? "bp-request-top" : ""} ${isWaiting ? "bp-request-waiting" : ""} ${highlightedRequestId === req.id ? "bp-selected" : ""}`}
              >
                {keyCards.length > 0 && (
                  <div className="bp-request-cards" data-anchor={`req:${req.id}`}>
                    <div style={{ transform: `rotate(${isOwn ? 32 : 212}deg)` }}>
                      {keyCards.slice(0, 3).map((card, i) => (
                        <PlayingCard key={i} card={card} owner={req.controller} style={{ left: `calc(var(--card) * ${-0.27 * i})`, zIndex: 3 - i }} />
                      ))}
                    </div>
                  </div>
                )}
                <div className="bp-plaque" data-anchor={keyCards.length > 0 ? undefined : `req:${req.id}`}>
                  <div className="bp-plaque-head">
                    <span className="bp-order">{label}</span>
                    <b>{req.action?.name || req.actionId}</b>
                    {targetedRequestIds.has(req.id) && <span className="bp-order bp-order-target">対象</span>}
                  </div>
                  <div>
                    {anime ? <SeatTag playerKey={req.controller}>{seatWord(req.controller, playerName, anime.viewer)}</SeatTag> : playerName}
                    {req.status === "resolving" ? "（解決中）" : ""}
                    {keyCards.length > 0 && <> <RichCardText text={cardsText(keyCards, ", ")} /></>}
                  </div>
                  <div><RichCardText text={costText(req, viewerPlayerId).replace(/^Cost: (コスト(?=なし))?/, "コスト: ")} /></div>
                  {targets && <div className="bp-plaque-target">→ <RichCardText text={targets.join("、")} /></div>}
                  {isWaiting && <div>先に誘発したものの処理が終わるのを待っています</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
