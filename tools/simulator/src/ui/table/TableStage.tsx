import React, { useMemo } from "react";
import type { ActionRequest } from "../../domain/rules/RulePackage";
import { PLAYER_NAMES, SeatTag, seatWord, useSeatViewer, withSeatTargetWords } from "../anime/seat";
import { RichCardText } from "../common/RichCardText";
import { costText } from "../game/StagePanel";
import { getStageRequestDisplayIndex, StageTargetPresenter } from "../game/StageTargetPresenter";
import { cardsText } from "../game/TrumpPresenter";
import { PlayingCard } from "./PlayingCard";
import { MarkLabel, markClass, pressProps, PressZone, STAGE, TablePress } from "./tablePress";
import type { BattleRelationMap } from "./tableTypes";

export interface TableStageProps {
  readonly requests: readonly ActionRequest[];
  readonly waitingRequest?: ActionRequest;
  readonly highlightedRequestId?: string | null;
  readonly battleRelationMap?: BattleRelationMap;
  readonly viewerPlayerId: string;
  /** アニメーションモード。viewer は、画面を見ている人 */
  readonly anime?: { readonly viewer?: string };
  /** 「カードを押して遊ぶ」 */
  readonly press?: TablePress;
}

/** ステージ。キーカードは、場の札と見分けられるように傾けて置く（公式ルール「ステージの置き方」）。先に解決するものから左に並べる */
export const TableStage: React.FC<TableStageProps> = ({ requests, waitingRequest, highlightedRequestId, battleRelationMap, viewerPlayerId, anime, press }) => {
  const seatViewer = useSeatViewer();
  const viewer = anime?.viewer ?? seatViewer;
  const { requestTargetLabels, targetedRequestIds } = useMemo(
    () => StageTargetPresenter.buildStageTargetPresentation(requests, battleRelationMap, viewerPlayerId, waitingRequest),
    [requests, battleRelationMap, viewerPlayerId, waitingRequest]
  );
  const newestFirst = [...requests].reverse();
  const rows = waitingRequest ? [waitingRequest, ...newestFirst] : newestFirst;

  return (
    <section className="bp-stage" data-testid="stage-panel" aria-label="ステージ">
      {rows.length === 0 ? (
        press?.marks?.has(STAGE) ? <PressZone press={press} token={STAGE} /> : <div className="bp-stage-empty" data-testid="stage-panel-empty">ステージ</div>
      ) : (
        <div className={`bp-stage-row ${rows.length > 2 ? "bp-stage-many" : ""}`} data-testid="stage-panel-requests">
          {requests.length > 1 && <span className="bp-tag bp-stage-count">{requests.length}件</span>}
          {/* 次に置くリクエストは、先に解決するので、いちばん左 */}
          <PressZone press={press} token={STAGE} />
          {rows.map((req) => {
            const isWaiting = req === waitingRequest;
            const { isTop, label } = isWaiting ? { isTop: false, label: "処理待ち" } : getStageRequestDisplayIndex(requests.indexOf(req), requests.length);
            const isOwn = req.controller === viewerPlayerId;
            const keyCards: readonly any[] = req.keyCards ?? [];
            const playerName = PLAYER_NAMES[req.controller === "p1" ? "p1" : "p2"];
            const pressed = pressProps(press, `req:${req.id}`, req.action?.name || req.actionId);
            const mark = press?.marks?.get(`req:${req.id}`);
            const targets = requestTargetLabels.get(req.id)?.map((label) => withSeatTargetWords(label, viewer));
            return (
              <div
                key={req.id}
                data-testid={isWaiting ? "stage-panel-waiting" : `table-request-${req.id}`}
                className={`bp-request ${isTop ? "bp-request-top" : ""} ${isWaiting ? "bp-request-waiting" : ""} ${highlightedRequestId === req.id ? "bp-selected" : ""}${mark ? ` ${markClass(mark)}` : ""}`}
                {...{ ...pressed, "data-anchor": undefined }} // 印は、矢印と同じ所（札か、題の板）に付いている
              >
                <MarkLabel mark={mark} />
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
                    {anime || viewer ? <SeatTag playerKey={req.controller}>{seatWord(req.controller, playerName, viewer)}</SeatTag> : playerName}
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
