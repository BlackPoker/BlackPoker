import React from "react";

/**
 * プレイヤーの見分け方。色は、赤（p1）と青（p2）。呼び方は、見ている人が決まっていれば「あなた」と「相手」、
 * 2人で1つの画面を使うとき（viewer がない）は、名前のまま。
 */
export function seatWord(playerKey: string, name: string, viewer: string | undefined): string {
  return !viewer ? name : playerKey === viewer ? "あなた" : "相手";
}

/**
 * 文を、名前の所で分ける。偶数番目が文、奇数番目がプレイヤーの名前。
 * 前と後ろが、空白か区切りの記号（後ろは「の」と、アクションの「 も）のときだけ名前と見るので、「♠A」のような札や、「」の中のアクションの名前には触れない。
 * 名前の後ろの空白は、ひらがなが続くなら名前と一緒に取る。「自分 Player A の」「相手 Player B の」の、自分・相手も一緒に取る（「あなた」「相手」と重なる）。名前の後ろの (P1)、(p2) も取る
 */
function splitAtNames(text: string, names: readonly string[]): string[] {
  // 長い名前から見るのは、片方の名前がもう片方で始まるときのため
  const anyName = names.filter(Boolean).sort((a, b) => b.length - a.length).map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  if (!anyName) return [text];
  // 前の記号は、後読み (?<=) でなく、取り出して文に戻す。後読みは、古い iPhone の Safari（16.4 より前）で動かない
  const parts = text.split(new RegExp(`(^|[\\s、。:：（(【])(?:(?:自分|相手) )?(${anyName})(?: \\([pP][12]\\))?(?=$|[\\s、。:：）)】「の])(?: (?=[ぁ-ん]))?`));
  const out: string[] = [];
  for (let i = 0; i < parts.length; i += 3) out.push(parts[i] + (parts[i + 1] ?? ""), ...parts.slice(i + 2, i + 3));
  return out;
}

/**
 * 不発の理由（内乱、薙払）の「対戦相手の」を、その人の名前にする。アクションを使った人から見た言葉なので、
 * 見ている人から見た「相手」と並べると、別の人に読める。使った人は、渡された user か、文の終わりの「発動者: Player B」から分かる
 */
function nameOpponent(text: string, names: readonly string[], user = text.match(/発動者: ([^、)]+)/)?.[1]): string {
  const opponent = user && names.includes(user) && names.find((name) => name !== user);
  return opponent ? text.replace(/対戦相手の/g, (_, at: number) => `${at > 0 ? " " : ""}${opponent} の`) : text;
}

/** 文の中のプレイヤーの名前を、呼び方に替える。「Player A の 一般兵」は「あなたの 一般兵」に、「→ Player B」は「→ 相手」になる。user は、アクションを使った人の名前 */
export function withSeatWords(text: string, names: Readonly<Record<string, string>>, viewer: string | undefined, user?: string): string {
  if (!viewer) return text;
  const keyOf = new Map(Object.entries(names).map(([key, name]) => [name, key]));
  return splitAtNames(nameOpponent(text, Object.values(names), user), Object.values(names)).map((part, i) => (i % 2 ? seatWord(keyOf.get(part)!, part, viewer) : part)).join("");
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

/** エンジンが文に書く、プレイヤーの名前 */
export const PLAYER_NAMES: Readonly<Record<string, string>> = { p1: "Player A", p2: "Player B" };

/** 画面を見ている人。AI との対戦だけ決まる。2人で1つの画面を使う対戦、対戦の再生、始める前の画面では undefined */
const SeatViewerContext = React.createContext<string | undefined>(undefined);
export const SeatViewerProvider = SeatViewerContext.Provider;
export const useSeatViewer = (): string | undefined => React.useContext(SeatViewerContext);

/** 文の中の名前を、見ている人からの呼び方に替える関数。替えるのは画面に出す文だけ（記録や診断データには使わない） */
export function useSeatWords(): (text: string) => string {
  const viewer = useSeatViewer();
  return React.useCallback((text: string) => withSeatWords(text, PLAYER_NAMES, viewer), [viewer]);
}

/** ステージの対象の文を替える。使った人を「相手」と書くので、対象の「自分」は、使った人のことにも読める。「あなた」にそろえる */
export const withSeatTargetWords = (label: string, viewer: string | undefined): string =>
  viewer ? withSeatWords(label, PLAYER_NAMES, viewer).replace(/^自分 /, "あなたの ").replace(/^相手 /, "相手の ") : label;

/** 文の中の名前を、その人の色の札にして書く。見ている人が決まっていなければ、文のまま。user は、アクションを使った人の名前 */
export const SeatText: React.FC<{ text: string; user?: string }> = ({ text, user }) => {
  const viewer = useSeatViewer();
  if (!viewer) return <>{text}</>;
  const names = Object.values(PLAYER_NAMES);
  const keyOf = (name: string) => (name === PLAYER_NAMES.p1 ? "p1" : "p2");
  return (
    <>
      {splitAtNames(nameOpponent(text, names, user), names).map((part, i) =>
        i % 2 ? <SeatTag key={i} playerKey={keyOf(part)}>{seatWord(keyOf(part), part, viewer)}</SeatTag> : part
      )}
    </>
  );
};
