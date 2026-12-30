import React from "react";
import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import { GameLog, LogEntry } from "../../ui/game/GameLog";

describe("GameLog Scroll & Readability Tests", () => {
  describe("DOM Order and Chronological Integrity", () => {
    it("ログのDOM要素順序はlogs配列と同じ（インデックス0が最古、末尾が最新）であること", () => {
      const mockLogs: LogEntry[] = [
        {
          id: "log-1",
          seq: 1,
          level: "action",
          message: "プレイヤーAが突撃を指示した",
          timestamp: "12:00:01",
        },
        {
          id: "log-2",
          seq: 2,
          level: "event",
          message: "兵士①が相手の防壁へ攻撃した",
          timestamp: "12:00:05",
        },
        {
          id: "log-3",
          seq: 3,
          level: "info",
          message: "防壁が1枚破壊された",
          timestamp: "12:00:10",
        },
      ];

      const html = renderToString(React.createElement(GameLog, { logs: mockLogs }));

      const pos1 = html.indexOf("プレイヤーAが突撃を指示した");
      const pos2 = html.indexOf("兵士①が相手の防壁へ攻撃した");
      const pos3 = html.indexOf("防壁が1枚破壊された");

      expect(pos1).toBeGreaterThan(-1);
      expect(pos2).toBeGreaterThan(-1);
      expect(pos3).toBeGreaterThan(-1);

      // 古い順（時系列順）でレンダリングされていること（配列の逆順ソートは禁止）
      expect(pos1).toBeLessThan(pos2);
      expect(pos2).toBeLessThan(pos3);
    });

    it("空のログの場合、'ログはありません' が表示されること", () => {
      const html = renderToString(React.createElement(GameLog, { logs: [] }));
      expect(html).toContain("ログはありません");
    });
  });

  describe("Flexbox and Mobile Layout Style Contract", () => {
    it("GameLog の外側コンテナに min-h-0 および h-full が設定されていること", () => {
      const html = renderToString(React.createElement(GameLog, { logs: [] }));
      expect(html).toContain("min-h-0");
      expect(html).toContain("h-full");
    });

    it("GameLog のスクロールコンテナに overflow-y-auto, min-h-0, flex-1 が設定されていること", () => {
      const html = renderToString(React.createElement(GameLog, { logs: [] }));
      expect(html).toContain("overflow-y-auto");
      expect(html).toContain("flex-1");
      expect(html).toContain("data-testid=\"game-log-scroll-container\"");
    });
  });
});
