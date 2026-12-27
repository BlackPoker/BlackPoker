import React from "react";
import { TEAMS } from "./spriteData";

/**
 * アニメーションモードでの、プレイヤーの見分け方。
 * 色は、キャラクターの服と同じ赤（p1）と青（p2）。呼び方は、見ている人が決まっていれば「あなた」と「相手」、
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

/** その人の色を、CSS の --team（地の色）、--team-deep（暗い色）、--team-light（線の色）にする */
export function teamStyle(playerKey: string): React.CSSProperties {
  const { T, t, L } = TEAMS[playerKey] ?? TEAMS.p1;
  return { "--team": T, "--team-deep": t, "--team-light": L } as React.CSSProperties;
}

/** その人の色の札に、呼び方を書く */
export const SeatTag: React.FC<{ playerKey: string; children: React.ReactNode }> = ({ playerKey, children }) => (
  <span className="bp-seat" data-seat={playerKey} style={teamStyle(playerKey)}>{children}</span>
);
