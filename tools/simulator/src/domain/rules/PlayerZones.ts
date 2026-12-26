/**
 * プレイヤーのカードの置き場の一覧。置き場の名前の対応も、ここだけに書く。
 *
 * 置き場を足すときは、ここに1行足す。見ていない処理が残っていれば
 * `src/tests/architecture/playerZones.test.ts` が落ちる。
 */
export const PLAYER_ZONES = [
  { key: "life", yaml: "life", label: "ライフ" },
  { key: "hand", yaml: "hand", label: "手札" },
  { key: "field", yaml: "field", label: "場" },
  { key: "fog", yaml: "fog", label: "フォグ" },
  { key: "grave", yaml: "grave", label: "墓地" },
  { key: "pack", yaml: "pack", label: "パック" },
  { key: "rareCards", yaml: "rare", label: "レアカード置き場" },
  { key: "trumps", yaml: "trump", label: "切札の置き場" },
] as const;

/**
 * - `key`：盤面（`state.players[プレイヤー]`）の中の名前
 * - `yaml`：BP言語（YAML の `zone`）とログの中の名前
 */
export type PlayerZone = (typeof PLAYER_ZONES)[number];

/** `trump` と `trumps` のどちらの名前からでも、置き場を引く。置き場の名前でなければ undefined */
export function findPlayerZone(name: string): PlayerZone | undefined {
  return PLAYER_ZONES.find((zone) => zone.yaml === name || zone.key === name);
}

/** 置き場に並んでいるもの（カード、ユニット、フォグ）。置き場がなければ空 */
export function getZoneEntries(player: any, zone: PlayerZone): readonly any[] {
  const entries = zone.key === "pack" ? player?.pack?.cards : player?.[zone.key];
  return Array.isArray(entries) ? entries : [];
}

/** 並んでいるもの1つに入っている物理カード */
function getEntryCards(entry: any): readonly any[] {
  if (Array.isArray(entry?.cards)) return entry.cards.filter(Boolean);
  if (entry?.card) return [entry.card];
  // カードを持たないユニットやフォグは、カードではない
  if (!entry || entry.unitId || entry.fogId || entry.componentId) return [];
  return [entry];
}

/** プレイヤーの全部の置き場の物理カードを、順に返す */
export function* iterateZoneCards(player: any): Generator<{ card: any; zone: PlayerZone; entry: any }> {
  for (const zone of PLAYER_ZONES) {
    for (const entry of getZoneEntries(player, zone)) {
      for (const card of getEntryCards(entry)) yield { card, zone, entry };
    }
  }
}
