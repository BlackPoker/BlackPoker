import React from "react";
import { SeatText } from "../anime/seat";

export interface LogEntry {
  id: string;
  level: "info" | "event" | "action" | "trigger" | "system";
  message: string;
  timestamp: string;
  seq?: number;
  stateVersion?: number;
}

export interface GameLogProps {
  logs: LogEntry[];
  /** 今見ている人だけに見せる文（記録の id → 文）。閉じた形で出し、COPY には入れない */
  privateDetails?: ReadonlyMap<string, string>;
}

export const GameLog: React.FC<GameLogProps> = ({ logs = [], privateDetails }) => {
  const levelStyles = {
    info: "text-zinc-700 font-normal",
    event: "text-zinc-950 font-medium",
    action: "text-zinc-950 font-bold",
    trigger: "text-zinc-900 font-semibold",
    system: "text-zinc-500 italic",
  };

  const [copied, setCopied] = React.useState(false);
  const scrollContainerRef = React.useRef<HTMLDivElement>(null);
  /** 最新の行に付いていくか。人が上へ送って読んでいる間は false */
  const isFollowingRef = React.useRef(true);
  /** 人が読んでいる位置 */
  const readTopRef = React.useRef(0);
  /** 最後に位置を合わせたとき（か、人が動かしたとき）の、送った量と箱の高さ */
  const placedRef = React.useRef({ top: 0, height: 0 });
  const lineCountRef = React.useRef(0);

  /** 付いていく間は最新の行に、人が読んでいる間は読んでいた位置に合わせる */
  const place = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTop = isFollowingRef.current ? el.scrollHeight : readTopRef.current;
    placedRef.current = { top: el.scrollTop, height: el.clientHeight };
  };

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    // 上の選ぶ欄が出たり消えたりすると、箱の高さが変わり、ブラウザが送った量を丸めて scroll イベントを出す。人が動かしたのではないので、合わせ直す
    if (el.clientHeight !== placedRef.current.height) return place();
    if (Math.abs(el.scrollTop - placedRef.current.top) < 1) return; // place で動かしたもの
    // 最下部から48px以内を「最下部付近」と判定
    isFollowingRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 48;
    readTopRef.current = el.scrollTop;
    placedRef.current.top = el.scrollTop;
  };

  // 行が増えたら、付いていく。行が減ったら（1つ戻す）、読んでいた行はもうないので、付いていくのに戻す
  React.useEffect(() => {
    if (logs.length < lineCountRef.current) isFollowingRef.current = true;
    lineCountRef.current = logs.length;
    if (isFollowingRef.current) place();
  }, [logs]);

  // 箱の高さが変わったとき
  React.useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(place);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const handleCopy = () => {
    // 古い順（時系列順）を保ったままクリップボードにコピー
    const text = logs.map((l) => `[${l.timestamp}] ${l.seq ? `#${l.seq} ` : ""}${l.message}`).join("\n");
    if (typeof navigator !== "undefined" && navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(text);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="flex flex-col h-full min-h-0 p-2.5 bg-white rounded border border-zinc-200 shadow-sm font-sans">
      <div className="flex items-center justify-between border-b pb-1.5 mb-1.5 border-zinc-200 shrink-0">
        <div className="flex items-center gap-1.5 font-mono">
          <span className="text-xs font-bold text-zinc-950">
            LOG 対戦履歴
          </span>
          <span className="text-[10px] text-zinc-400 font-mono">
            ({logs.length})
          </span>
        </div>

        <button
          onClick={handleCopy}
          className="px-2 py-0.5 text-[10px] font-mono font-bold rounded bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border border-zinc-300 transition"
        >
          {copied ? "✓ COPIED" : "COPY"}
        </button>
      </div>

      {/* 上から順（時系列順: 過去→現在）に表示し、最下部までスクロール */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        data-testid="game-log-scroll-container"
        className="flex flex-col gap-1 overflow-y-auto min-h-0 flex-1 text-xs pr-1 font-mono"
      >
        {logs.length === 0 ? (
          <div className="text-center text-zinc-400 py-3 text-[11px] italic">ログはありません</div>
        ) : (
          logs.map((log) => (
            <div
              key={log.id}
              className="flex items-start gap-1.5 p-1 rounded bg-zinc-50 hover:bg-zinc-100 transition leading-snug border border-zinc-200"
            >
              <div className="flex items-center gap-1 text-[9px] text-zinc-400 font-mono shrink-0 mt-0.5">
                {log.seq !== undefined && (
                  <span className="text-zinc-600 font-bold">#{log.seq}</span>
                )}
                <span>{log.timestamp}</span>
              </div>
              <span className={`flex-1 break-words text-[11px] ${levelStyles[log.level] || levelStyles.info}`}>
                <SeatText text={log.message} />
                {privateDetails?.has(log.id) && (
                  <details data-testid="game-log-private-detail" className="mt-0.5 font-normal text-zinc-700">
                    <summary className="cursor-pointer text-zinc-500">見た札を開く（相手には出ません）</summary>
                    <SeatText text={privateDetails.get(log.id)!} />
                  </details>
                )}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
};



