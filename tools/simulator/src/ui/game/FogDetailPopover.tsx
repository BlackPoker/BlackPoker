import React from "react";
import { SeatText, useSeatWords } from "../anime/seat";
import { RichCardText } from "../common/RichCardText";
import { FOG_GROUP_TARGETS } from "../../domain/rules/FogTargets";
import { cardsText, describeFog, fogCards } from "./TrumpPresenter";

export interface FogDetailPopoverProps {
  playerKey: string;
  playerName: string;
  fogs: readonly any[];
  unitNumberMap?: ReadonlyMap<string, { badge: string; label: string }>;
  /** 見ている人のフォグか。省くと、見ている人のフォグとして出す */
  isViewer?: boolean;
  onClose: () => void;
}

export const FogDetailPopover: React.FC<FogDetailPopoverProps> = ({
  playerKey,
  playerName,
  fogs,
  unitNumberMap,
  isViewer = true,
  onClose,
}) => {
  const say = useSeatWords();
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 font-sans">
      <div className="w-full max-w-md bg-white border border-zinc-300 rounded shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-center justify-between px-3.5 py-2.5 bg-zinc-100 border-b border-zinc-200 text-zinc-950">
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-mono font-bold bg-zinc-200 border border-zinc-300 px-1 py-0.2 rounded text-zinc-800">FOG</span>
            <h3 className="font-bold text-xs tracking-wide text-zinc-950">
              <SeatText text={`${playerName} の FOG 詳細 (${fogs.length}件)`} />
            </h3>
          </div>

          <button
            onClick={onClose}
            className="w-6 h-6 flex items-center justify-center rounded bg-zinc-200 hover:bg-zinc-300 text-zinc-700 font-mono text-xs transition"
          >
            ✕
          </button>
        </div>

        <div className="p-3 max-h-96 overflow-y-auto space-y-1.5 font-mono">
          {fogs.length === 0 ? (
            <div className="text-center py-6 text-xs text-zinc-400 italic">
              現在配置されている Fog はありません
            </div>
          ) : (
            fogs.map((f, idx) => {
              const amount: number | undefined = f.bindings?.amount; // サイズを変えないフォグ（クローズ）にはない
              const isUp = (amount ?? 0) > 0;
              const name = describeFog(f)?.name ?? (isUp ? "アップ" : "ダウン");
              const formattedCard = cardsText(fogCards(f));
              const targetUnitId = f.bindings?.target;
              const targetUnitInfo = targetUnitId ? unitNumberMap?.get(targetUnitId) : undefined;
              const ownerName = f.ownerPlayerId === "p1" ? "Player A" : (f.ownerPlayerId === "p2" ? "Player B" : f.ownerPlayerId || playerName);
              // 「自分の兵士全て」の自分は、フォグの持ち主。相手のフォグでは、見ている人のことに読めないように、持ち主の名前で書く
              const groupLabel = FOG_GROUP_TARGETS.get(targetUnitId)?.replace(/^自分の/, isViewer ? "自分の" : `${ownerName} の`);
              const missingLabel = !targetUnitId ? "未指定" : unitNumberMap ? "場を離れたユニット" : `#${targetUnitId.slice(-4)}`;
              const targetLabel = groupLabel ?? targetUnitInfo?.label ?? missingLabel;

              return (
                <div
                  key={f.fogId || idx}
                  className="p-2 rounded border border-zinc-200 bg-zinc-50 flex flex-col gap-1 text-zinc-900"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-xs flex items-center gap-1">
                      <span>{`${amount === undefined ? "" : isUp ? "↑ " : "↓ "}${name}`}</span>
                      {formattedCard && (
                        <span className="bg-white px-1 py-0.2 rounded text-[10px] border border-zinc-300 text-zinc-950 font-bold">
                          <RichCardText text={formattedCard} />
                        </span>
                      )}
                    </span>
                    {amount !== undefined && (
                      <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-zinc-950 text-white">
                        SIZE {amount >= 0 ? `+${amount}` : amount}
                      </span>
                    )}
                  </div>

                  <div className="text-[10px] text-zinc-600 grid grid-cols-2 gap-2 pt-1 border-t border-zinc-200">
                    <div>
                      <span className="text-zinc-400 font-bold block text-[9px]">対象:</span>
                      <span className="font-semibold text-zinc-900"><RichCardText text={say(targetLabel)} /></span>
                    </div>
                    <div>
                      <span className="text-zinc-400 font-bold block text-[9px]">作成者:</span>
                      <span className="font-semibold text-zinc-900"><SeatText text={ownerName} /></span>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="p-2 bg-zinc-50 border-t border-zinc-200 text-center">
          <button
            onClick={onClose}
            className="w-full py-1.5 rounded bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-mono font-bold transition"
          >
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
};

