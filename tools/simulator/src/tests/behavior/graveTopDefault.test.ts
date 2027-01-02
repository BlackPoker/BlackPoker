/** 墓地の一番上の選び方は、初めは「自動」。前の版で、ほかの設定を変えただけで保存された「手動」も、自動にする。自分で選んだ手動は残す */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadPlaytestUserPreferences, PLAYTEST_PREFERENCES_STORAGE_KEY, resetPreferencesInMemoryForTesting, savePlaytestUserPreferences } from "../../ui/preferences/PlaytestUserPreferences";

describe("墓地の一番上の選び方の、初めの設定", () => {
  const stored = new Map<string, string>();
  const store = (prefs: object) => stored.set(PLAYTEST_PREFERENCES_STORAGE_KEY, JSON.stringify(prefs));
  /** 画面を閉じて、開き直す */
  const reopen = () => {
    resetPreferencesInMemoryForTesting();
    return loadPlaytestUserPreferences();
  };
  beforeEach(() => {
    stored.clear();
    vi.stubGlobal("window", { localStorage: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v) } });
  });
  afterEach(() => void vi.unstubAllGlobals());

  it("初めて開くと、自動", () => {
    expect(reopen().graveTopSelectionMode).toBe("auto");
  });

  it("前の版で、ほかの設定を変えて遊んでいても、自動になる。ほかの設定は残る", () => {
    store({ schemaVersion: 1, fontScale: "130%", graveTopSelectionMode: "manual", boardStyle: "list", pressCards: true });
    expect(reopen()).toEqual({ schemaVersion: 1, fontScale: "130%", graveTopSelectionMode: "auto", boardStyle: "list", pressCards: true });
  });

  it("手動を選ぶと、ほかの設定を変えて開き直しても、手動のまま。自動に戻すと、開き直しても自動", () => {
    savePlaytestUserPreferences({ ...reopen(), graveTopSelectionMode: "manual" });
    savePlaytestUserPreferences({ ...reopen(), fontScale: "150%" });
    expect(reopen()).toMatchObject({ graveTopSelectionMode: "manual", fontScale: "150%" });
    savePlaytestUserPreferences({ ...reopen(), graveTopSelectionMode: "auto" });
    expect(reopen().graveTopSelectionMode).toBe("auto");
  });
});
