import React, { useEffect, useRef } from "react";

export interface PassAndPlayOverlayProps {
  targetPlayerName: string;
  targetPlayerKey: string;
  /** 始める前の選択（まだターンもチャンスもない）で渡すとき */
  isBeforeStart?: boolean;
  onReady: () => void;
  onReturnToSetup?: () => void;
}

export const PassAndPlayOverlay: React.FC<PassAndPlayOverlayProps> = ({
  targetPlayerName,
  targetPlayerKey,
  isBeforeStart = false,
  onReady,
  onReturnToSetup,
}) => {
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    // ボタンにフォーカス
    buttonRef.current?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      // 背面へのキーイベント伝播を完全に遮断
      e.stopPropagation();

      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onReady();
      }
    };

    if (typeof window !== "undefined") {
      window.addEventListener("keydown", handleKeyDown, { capture: true });
      return () => {
        window.removeEventListener("keydown", handleKeyDown, { capture: true });
      };
    }
  }, [onReady]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md p-4 font-sans"
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="flex flex-col items-center max-w-md w-full p-6 bg-white rounded border border-zinc-300 text-center shadow-2xl animate-in fade-in zoom-in-95 duration-200"
        role="dialog"
        aria-modal="true"
      >
        <div className="w-12 h-12 rounded-full bg-zinc-950 flex items-center justify-center text-xs font-mono font-black text-white mb-3 shadow-sm">
          {isBeforeStart ? "SETUP" : "CHANCE"}
        </div>

        <h2 className="text-lg font-bold text-zinc-950 mb-1.5 tracking-wide">
          {isBeforeStart ? `${targetPlayerName} の、始める前の選択です` : `${targetPlayerName} のチャンスです`}
        </h2>
        <p className="text-xs text-zinc-600 mb-5 leading-relaxed">
          画面を <span className="font-bold text-zinc-950 font-mono">{targetPlayerName} ({targetPlayerKey.toUpperCase()})</span> に渡してください。<br />
          準備ができたら下のボタン（または <kbd className="px-1.5 py-0.5 bg-zinc-100 border border-zinc-300 rounded text-[11px] font-mono text-zinc-800">Enter</kbd>）を押してください。
        </p>

        <button
          ref={buttonRef}
          onClick={onReady}
          className="w-full py-3 px-6 bg-zinc-950 hover:bg-zinc-800 active:scale-95 text-white font-bold rounded shadow transition-all text-sm font-mono focus:ring-2 focus:ring-zinc-950 focus:outline-none min-h-[48px]"
        >
          準備完了 (操作画面を表示)
        </button>
        {onReturnToSetup && (
          <button
            type="button"
            data-testid="pass-and-play-return-to-setup"
            onClick={onReturnToSetup}
            className="mt-3 text-xs underline text-zinc-600 hover:text-zinc-950 min-h-[44px]"
          >
            対戦を中断して対戦設定に戻る
          </button>
        )}
      </div>
    </div>
  );
};


