import React, { useState, useMemo } from "react";
import type { ActionRequest } from "../../domain/rules/RulePackage";
import type { UnitBattleDisplayInfo } from "./BattleRelationPresenter";
import { StageTargetPresenter, getStageRequestDisplayIndex } from "./StageTargetPresenter";
import { SeatText, useSeatViewer, withSeatTargetWords } from "../anime/seat";
import { RichCardText } from "../common/RichCardText";
import { repeatCostMarks } from "../../engine/session/playtest/costNames";
import { cardsText } from "./TrumpPresenter";

export interface StagePanelProps {
  requests: any[];
  highlightedRequestId?: string | null;
  battleRelationMap?: ReadonlyMap<string, UnitBattleDisplayInfo> | Map<string, UnitBattleDisplayInfo>;
  viewerPlayerId?: string;
  /** 誘発したものの処理が終わるのを待っているリクエスト（waitingRequestFor で作る）。まだステージにはない */
  waitingRequest?: ActionRequest;
}

/** 払ったコストの文。2枚以上まとめて捨てた札は、払った人のほかには枚数だけ（相手に見えるのは、墓地の一番上の1枚だけ） */
export function costText(req: any, viewerPlayerId?: string): string {
  const discarded = req.selectedCostPayment?.discardedCardIds ?? [];
  const summary: string | undefined = req.paidCostSummary || req.selectedCostPayment?.summary;
  if (!summary) return req.cost ? `Cost: ${req.cost}` : "Cost: なし";
  const isHidden = discarded.length > 1 && viewerPlayerId !== undefined && viewerPlayerId !== req.controller;
  const shown = isHidden ? summary.replace(/(\$D \()[^)]*( 破棄\))/, `$1${discarded.length}枚$2`) : summary;
  return `Cost: ${repeatCostMarks(shown, req.selectedCostPayment)}`;
}

export const StagePanel: React.FC<StagePanelProps> = ({
  requests = [],
  highlightedRequestId,
  battleRelationMap,
  viewerPlayerId,
  waitingRequest,
}) => {
  const [showAllMobile, setShowAllMobile] = useState(false);
  const seatViewer = useSeatViewer();

  // Pure StageTargetPresentation を生成 (UnitTarget, RequestTarget, targetedRequestIds)
  const stagePresentation = useMemo(() => {
    return StageTargetPresenter.buildStageTargetPresentation(requests, battleRelationMap, viewerPlayerId, waitingRequest);
  }, [requests, battleRelationMap, viewerPlayerId, waitingRequest]);

  // LIFO: 末尾 (TOP) から先頭 (BOTTOM) へ逆順に表示。処理待ちのリクエストは、この後で一番上に積まれるので、いちばん上に出す
  const reversedRequests = requests.slice().reverse();
  const rows = waitingRequest ? [waitingRequest, ...reversedRequests] : reversedRequests;

  return (
    <div
      data-testid="stage-panel"
      className={`flex flex-col p-1.5 lg:p-2 rounded border border-zinc-200 bg-white shadow-sm font-sans ${
        rows.length === 0 ? "lg:flex-row lg:items-center lg:justify-between lg:py-1.5" : ""
      }`}
    >
      <div
        className={`flex items-center justify-between border-b pb-1 lg:pb-1.5 mb-1 border-zinc-200 ${
          rows.length === 0 ? "lg:border-b-0 lg:pb-0 lg:mb-0" : ""
        }`}
      >
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-mono font-black text-zinc-950 tracking-wider">
            STAGE (LIFO)
          </span>
          <span className="text-[10px] px-1.5 py-0.2 rounded font-mono font-bold bg-zinc-100 text-zinc-700 border border-zinc-300">
            {requests.length} 件
          </span>
          {waitingRequest && (
            <span className="text-[10px] px-1.5 py-0.2 rounded font-mono font-bold bg-white text-zinc-700 border border-dashed border-zinc-500">
              処理待ち 1 件
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {requests.length > 1 && (
            <button
              onClick={() => setShowAllMobile(!showAllMobile)}
              className="lg:hidden text-[10px] font-mono font-bold text-zinc-600 hover:text-zinc-950 bg-zinc-100 hover:bg-zinc-200 px-1.5 py-0.5 rounded border border-zinc-300"
            >
              {showAllMobile ? "TOPのみ表示" : `全${requests.length}件表示`}
            </button>
          )}
          <span className="text-[10px] text-zinc-500 font-mono hidden lg:inline">
            ※ 上 (TOP) から順に解決
          </span>
        </div>
      </div>

      {rows.length === 0 ? (
        <div
          data-testid="stage-panel-empty"
          className="flex items-center justify-center py-0.5 text-xs text-zinc-400 font-mono"
        >
          ステージは空です (全員PASSで次の処理へ)
        </div>
      ) : (
        <div
          data-testid="stage-panel-requests"
          className="flex flex-col gap-1 max-h-28 xl:max-h-36 overflow-y-auto pr-0.5"
        >
          {rows.map((req, rowIdx) => {
            const isWaiting = req === waitingRequest;
            const revIdx = waitingRequest ? rowIdx - 1 : rowIdx;
            const origIdx = requests.length - 1 - revIdx;
            const { isTop, label: stageBadgeLabel } = isWaiting
              ? { isTop: false, label: "処理待ち" }
              : getStageRequestDisplayIndex(origIdx, requests.length);
            const isHighlighted = Boolean(highlightedRequestId && req.id === highlightedRequestId);
            const isTargetRelationRelevant = stagePresentation.targetedRequestIds.has(req.id);
            // Mobile では展開されていない場合、TOP、ハイライト対象、または別リクエストからのターゲット対象以外は折りたたむ
            const isHiddenOnMobile =
              !isWaiting && !isTop && !isHighlighted && !isTargetRelationRelevant && !showAllMobile;

            const actionName = req.action?.name || req.actionId;
            const controllerName = req.controller === "p1" ? "Player A" : "Player B";

            // Key カードの整形
            const keyCodes = Array.isArray(req.keyCards) && req.keyCards.length > 0
              ? cardsText(req.keyCards, ", ")
              : undefined;

            // コスト表示の判定
            const costLabel = costText(req, viewerPlayerId);

            // ターゲット情報の整形 (StageTargetPresenter 由来)
            const targetLabels = stagePresentation.requestTargetLabels.get(req.id);
            const targetStr = targetLabels && targetLabels.length > 0 ? targetLabels.map((label) => withSeatTargetWords(label, seatViewer)).join(", ") : undefined;
            const statusText = isWaiting ? "WAITING" : (req.status || "pending").toUpperCase();

            let borderAndBgClass = "bg-white border-zinc-200 text-zinc-800";
            if (isWaiting) {
              borderAndBgClass = "bg-white border-dashed border-zinc-500 text-zinc-800";
            } else if (isHighlighted) {
              borderAndBgClass = "bg-zinc-100 border-2 border-zinc-950 shadow-md ring-2 ring-zinc-950 text-zinc-950";
            } else if (isTop) {
              borderAndBgClass = "bg-zinc-50 border-zinc-950 shadow-sm ring-1 ring-zinc-950 text-zinc-950";
            }

            return (
              <div
                key={req.id || revIdx}
                data-testid={isWaiting ? "stage-panel-waiting" : undefined}
                className={`flex flex-col p-1 sm:p-1.5 rounded border transition-all ${
                  isHiddenOnMobile ? "hidden lg:flex" : "flex"
                } ${borderAndBgClass}`}
              >
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {isHighlighted && (
                      <span className="bg-zinc-950 text-white font-mono text-[9px] font-black px-1.5 py-0.5 rounded shadow-sm">
                        TARGETED
                      </span>
                    )}
                    {isTargetRelationRelevant && (
                      <span
                        className="bg-zinc-900 text-white border border-zinc-700 font-mono text-[9px] font-black px-1.5 py-0.5 rounded shadow-sm"
                        title="別のアクションから対象として指定されています"
                      >
                        TARGET
                      </span>
                    )}
                    <span
                      className={`text-[9px] font-mono font-black px-1.5 py-0.5 rounded ${
                        isTop
                          ? "bg-zinc-950 text-white shadow-sm"
                          : "bg-zinc-100 text-zinc-700 border border-zinc-300"
                      }`}
                    >
                      {stageBadgeLabel}
                    </span>
                    <span className="text-xs font-bold text-zinc-950 tracking-wide">
                      {actionName}
                    </span>
                    <span className="text-[10px] text-zinc-400 font-mono hidden sm:inline">
                      (ID: {req.id})
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 font-mono text-[10px] shrink-0">
                    <span className="text-zinc-600">
                      <SeatText text={controllerName} />
                    </span>
                    <span
                      className={`font-bold px-1 py-0.2 rounded border ${
                        req.status === "resolving"
                          ? "bg-zinc-950 text-white border-zinc-950 font-black animate-pulse"
                          : "bg-zinc-100 text-zinc-600 border-zinc-300"
                      }`}
                    >
                      {statusText}
                    </span>
                  </div>
                </div>

                {/* 詳細メタデータ行 (Key, Cost, Target) */}
                <div className="mt-1 pt-1 border-t border-zinc-200 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] text-zinc-600 font-mono">
                  {keyCodes && (
                    <span className="flex items-center gap-1">
                      <span className="text-zinc-500 font-bold">Key:</span>
                      <span className="font-bold text-zinc-950 bg-zinc-100 px-1 py-0.2 rounded border border-zinc-300">
                        <RichCardText text={keyCodes} />
                      </span>
                    </span>
                  )}
                  <span className="flex items-center gap-1">
                    <span className="font-bold text-zinc-800"><RichCardText text={costLabel} /></span>
                  </span>
                  {targetStr && (
                    <span className="flex items-center gap-1">
                      <span className="text-zinc-500 font-bold">Target:</span>
                      <span className="text-zinc-800"><RichCardText text={targetStr} /></span>
                    </span>
                  )}
                </div>
                {isWaiting && (
                  <div className="mt-0.5 text-[10px] text-zinc-600">先に誘発したものの処理が終わるのを待っています</div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

