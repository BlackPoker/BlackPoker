import React from "react";
import type { KnownCardView, PackView } from "../../domain/decision/PlayerObservation";
import { formatCardDisplay, isJokerCard } from "../../engine/rules/cardUtils";
import { SeatText } from "../anime/seat";
import { RichCardText } from "../common/RichCardText";
import { CardView } from "./CardView";
import type { PlayerBoardViewModel } from "./PlayerObservationPresenter";

/** 1枚の札の文 */
export const cardLabel = (card: KnownCardView): string => (isJokerCard(card) ? "★J" : formatCardDisplay(card));

/** 墓地の一番上の札の文。なければ空 */
export function graveTopLabel(viewModel: PlayerBoardViewModel): string {
  const top = viewModel.graveTopCard;
  return top ? cardLabel(top) : "";
}

/** 墓地の窓。自分の墓地は全部、相手の墓地は一番上の1枚だけを出す */
export const GraveModal: React.FC<{ viewModel: PlayerBoardViewModel; onClose: () => void }> = ({ viewModel, onClose }) => {
  const { name, graveCount } = viewModel;
  const graveCards = viewModel.graveCards || [];
  const canViewFullGrave = viewModel.canViewFullGrave ?? viewModel.isViewer;
  const graveTopText = graveTopLabel(viewModel);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in">
      <div className="w-full max-w-md bg-white border border-zinc-300 rounded-lg p-4 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-200 pb-2 mb-3">
          <h3 className="text-sm font-bold text-zinc-950 font-serif">
            <SeatText text={`${name} の墓地 (${canViewFullGrave ? `${graveCount}枚` : "公開情報"})`} />
          </h3>

          <button
            onClick={onClose}
            className="w-7 h-7 flex items-center justify-center rounded bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-sm font-mono transition active:scale-95 min-h-[32px] min-w-[32px]"
          >
            ✕
          </button>
        </div>

        {!canViewFullGrave ? (
          <div className="flex flex-col gap-2 p-2 bg-zinc-50 rounded border border-zinc-200">
            <div className="text-xs text-zinc-600 font-mono">
              相手の墓地は、一番上の1枚だけ公開
            </div>
            {graveCount === 0 ? (
              <div className="text-xs text-zinc-400 italic py-2">墓地は空です</div>
            ) : viewModel.graveTopCard ? (
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-zinc-700 font-mono">
                  墓地トップ（公開）: <RichCardText text={graveTopText} />
                </span>
                <CardView card={viewModel.graveTopCard} size="sm" />
              </div>
            ) : (
              <div className="text-xs text-zinc-500 font-mono py-1">
                墓地トップ情報を表示できません
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap gap-1.5 max-h-60 overflow-y-auto p-2 bg-zinc-50 rounded border border-zinc-200">
            {graveCards.length > 0 ? (
              graveCards.map((c: any, i: number) => (
                <CardView key={c.id || i} card={c} size="sm" />
              ))
            ) : (
              <div className="text-xs text-zinc-500 italic py-4 w-full text-center">墓地は空です</div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

/** パックの窓。持ち主には中身の全部、相手には、開封した後の一番上の1枚だけを出す */
export const PackModal: React.FC<{ playerName: string; pack: PackView; onClose: () => void }> = ({ playerName, pack, onClose }) => (
  <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
    <div className="bg-white rounded-lg p-4 max-w-sm w-full shadow-xl">
      <div className="flex justify-between items-center mb-3">
        <h3 className="font-bold text-sm text-zinc-900 font-mono">
          <SeatText text={`${playerName} のパック (${pack.opened ? "開封済" : "未開封"})`} />
        </h3>
        <button
          onClick={onClose}
          className="text-zinc-500 hover:text-zinc-800 text-xs px-2 py-1 rounded bg-zinc-100"
        >
          閉じる
        </button>
      </div>

      {!pack.canViewCards ? (
        <div className="flex flex-col gap-2 p-2 bg-zinc-50 rounded border border-zinc-200">
          <div className="text-xs text-zinc-600 font-mono">
            {`総枚数: `}<span className="font-bold text-zinc-950">{`${pack.count} 枚`}</span>
            {!pack.opened ? "（未開封のため非公開）" : "（一番上の1枚だけ公開。ほかは非公開）"}
          </div>
          {pack.topCard && <CardView card={pack.topCard} size="sm" />}
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5 max-h-60 overflow-y-auto p-2 bg-zinc-50 rounded border border-zinc-200">
          {pack.cards.length > 0 ? (
            pack.cards.map((c: any, i: number) => (
              <CardView key={c.id || c.cardInstanceId || i} card={c} size="sm" />
            ))
          ) : (
            <div className="text-xs text-zinc-500 italic py-4 w-full text-center">パックは空です</div>
          )}
        </div>
      )}
    </div>
  </div>
);
