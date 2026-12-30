import React from "react";

/**
 * アニメーションモードでの、プレイヤーの見分け方。
 * 色は、赤（p1）と青（p2）。呼び方は、見ている人が決まっていれば「あなた」と「相手」、
 * 2人で1つの画面を使うとき（viewer がない）は、名前のまま。
 */
export function seatWord(playerKey: string, name: string, viewer: string | undefined): string {
  return !viewer ? name : playerKey === viewer ? "あなた" : "相手";
}

/** 文の中のプレイヤーの名前を、呼び方に替える。「Player A の 一般兵」は「あなたの 一般兵」に、「→ Player B」は「→ 相手」になる */
export function withSeatWords(text: string, names: Readonly<Record<string, string>>, viewer: string | undefined): string {
  if (!viewer) return text;
  // 前と後ろが、空白か区切りの記号のときだけ替えるので、「♠A」のような札や、「」の中のアクションの名前には触れない。長い名前から見るのは、片方の名前がもう片方で始まるときのため
  return Object.entries(names)
    .sort(([, a], [, b]) => b.length - a.length)
    .reduce((line, [key, name]) => (name ? line.split(new RegExp(`(?<=^|[\\s、。:：（(])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[\\s、。:：）)])(?: (?=[ぁ-ん]))?`)).join(seatWord(key, name, viewer)) : line), text);
}

/** 席の色。team は地の色、deep は暗い色、light は線の色 */
export const SEAT_COLORS: Readonly<Record<string, { readonly team: string; readonly deep: string; readonly light: string }>> = {
  p1: { team: "#c23b52", deep: "#8a2338", light: "#e8707f" },
  p2: { team: "#3a72bd", deep: "#234c84", light: "#86b6ea" },
};

/** その人の色を、CSS の --team（地の色）、--team-deep（暗い色）、--team-light（線の色）にする */
export function teamStyle(playerKey: string): React.CSSProperties {
  const { team, deep, light } = SEAT_COLORS[playerKey] ?? SEAT_COLORS.p1;
  return { "--team": team, "--team-deep": deep, "--team-light": light } as React.CSSProperties;
}

/** その人の色の札に、呼び方を書く */
export const SeatTag: React.FC<{ playerKey: string; children: React.ReactNode }> = ({ playerKey, children }) => (
  <span className="bp-seat" data-seat={playerKey} style={teamStyle(playerKey)}>{children}</span>
);
