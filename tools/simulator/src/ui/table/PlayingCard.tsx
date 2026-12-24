import React from "react";
import logoSvg from "../../assets/blackpoker-logo.svg?raw";
import { formatOfficialSuitSymbol, isJokerCard, isRedSuit } from "../../engine/rules/cardUtils";

export interface PlayingCardProps {
  /** 見える札。省くか、中身を知らされていない札なら、裏向きに描く */
  readonly card?: any;
  readonly faceDown?: boolean;
  /** だれのデッキか。裏の模様が変わる */
  readonly owner?: string;
  readonly className?: string;
  readonly style?: React.CSSProperties;
}

const TOP = 31;
const BOTTOM = 109;
const [L, C, R] = [31, 50, 69];
const row = (rate: number) => TOP + (BOTTOM - TOP) * rate;
const pair = (rate: number): [number, number][] => [[L, row(rate)], [R, row(rate)]];
const middle = (rate: number): [number, number] => [C, row(rate)];

/** 数字の札のマークの並び（ふつうのトランプと同じ） */
const PIPS: Readonly<Record<string, readonly [number, number][]>> = {
  "2": [middle(0), middle(1)],
  "3": [middle(0), middle(0.5), middle(1)],
  "4": [...pair(0), ...pair(1)],
  "5": [...pair(0), middle(0.5), ...pair(1)],
  "6": [...pair(0), ...pair(0.5), ...pair(1)],
  "7": [...pair(0), middle(0.25), ...pair(0.5), ...pair(1)],
  "8": [...pair(0), middle(0.25), ...pair(0.5), middle(0.75), ...pair(1)],
  "9": [...pair(0), ...pair(1 / 3), middle(0.5), ...pair(2 / 3), ...pair(1)],
  "10": [...pair(0), middle(1 / 6), ...pair(1 / 3), ...pair(2 / 3), middle(5 / 6), ...pair(1)],
};

/** 絵札の冠（黒か赤）と飾り（金）。J は羽根つきの帽子、Q は玉の付いた冠、K は高い冠 */
const COURTS: Readonly<Record<string, { readonly crown: string; readonly gold: string }>> = {
  J: { crown: "M36 35 Q36 22 51 22 Q64 23 64 35 Z", gold: "M34 33 H66 V36.5 H34 Z M58 25 Q64 14 73 18 Q71 26 60 29 Z" },
  Q: { crown: "M37 34 L33 21 L43 28 L50 18 L57 28 L67 21 L63 34 Z", gold: "M36 33 H64 V36.5 H36 Z M33 18.5 a2.2 2.2 0 1 0 .1 0 Z M50 15.5 a2.2 2.2 0 1 0 .1 0 Z M67 18.5 a2.2 2.2 0 1 0 .1 0 Z" },
  K: { crown: "M36 34 L33 20 L41 27 L45 20 L50 26 L55 20 L59 27 L67 20 L64 34 Z", gold: "M35 33 H65 V36.5 H35 Z M48.8 16 H51.2 V18.8 H54 V21.2 H51.2 V25 H48.8 V21.2 H46 V18.8 H48.8 Z" },
};

const Suit: React.FC<{ x: number; y: number; size: number; flip?: boolean; children: string }> = ({ x, y, size, flip, children }) => (
  <text className="bp-card-suit" x={x} y={y} fontSize={size} textAnchor="middle" dominantBaseline="central" transform={flip ? `rotate(180 ${x} ${y})` : undefined}>
    {children}
  </text>
);

/** 上下が同じ絵を2つ描く。どちら側から見ても読める */
const BothEnds: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <>
    <g>{children}</g>
    <g transform="rotate(180 50 70)">{children}</g>
  </>
);

const Face: React.FC<{ card: any }> = ({ card }) => {
  if (isJokerCard(card)) {
    return (
      <>
        <BothEnds>
          {[..."JOKER"].map((ch, i) => (
            <text key={i} className="bp-card-rank" x={11} y={15 + i * 13} fontSize={14} textAnchor="middle" dominantBaseline="central">{ch}</text>
          ))}
        </BothEnds>
        <use href="#bp-table-logo" x={24} y={44} width={52} height={52} />
      </>
    );
  }
  const suit = formatOfficialSuitSymbol(card.suit);
  const rank = String(card.rank ?? "");
  const court = COURTS[rank];
  return (
    <>
      <BothEnds>
        <text className="bp-card-rank" x={13} y={17} fontSize={rank === "10" ? 21 : 25} textAnchor="middle" dominantBaseline="central" textLength={rank === "10" ? 19 : undefined}>{rank}</text>
        <Suit x={13} y={37} size={20}>{suit}</Suit>
      </BothEnds>
      {rank === "A" && <Suit x={50} y={70} size={64}>{suit}</Suit>}
      {PIPS[rank]?.map(([x, y], i) => <Suit key={i} x={x} y={y} size={24} flip={y > 70}>{suit}</Suit>)}
      {court && (
        <>
          <rect className="bp-court" x={25} y={13} width={50} height={114} rx={2} />
          <BothEnds>
            <path d="M27 70 Q28 55 44 54 L56 54 Q72 55 73 70 Z" />
            <path className="bp-court-gold" d="M44 54 L50 64 L56 54 L59 54.6 L50 70 L41 54.6 Z M27 68.6 H73 V70 H27 Z" />
            <use href="#bp-table-logo" x={38} y={34} width={24} height={24} />
            <path d={court.crown} />
            <path className="bp-court-gold" d={court.gold} />
            <Suit x={31.5} y={45} size={11}>{suit}</Suit>
          </BothEnds>
        </>
      )}
    </>
  );
};

/** 札の名前（♠6、★J）。裏向きなら空 */
export const cardName = (card: any): string => (isJokerCard(card) ? "★J" : `${formatOfficialSuitSymbol(card.suit)}${card.rank ?? ""}`);

const isKnown = (card: any) => Boolean(card) && card.visibility !== "HIDDEN" && Boolean(card.suit || card.code);

/** 本物のトランプの形の札。大きさは CSS の --card（カードの幅）で決まる */
export const PlayingCard: React.FC<PlayingCardProps> = ({ card, faceDown = false, owner = "p1", className = "", style }) => {
  const isUp = !faceDown && isKnown(card);
  const isRed = isUp && !isJokerCard(card) && isRedSuit(card.suit);
  return (
    <svg
      viewBox="0 0 100 140"
      role="img"
      aria-label={isUp ? cardName(card) : "裏向きカード"}
      data-face={isUp ? "up" : "down"}
      className={`bp-playing-card ${isRed ? "bp-red" : ""} ${className}`}
      style={style}
    >
      {isUp ? (
        <>
          <rect className="bp-paper" x={0.5} y={0.5} width={99} height={139} rx={6} />
          <Face card={card} />
        </>
      ) : (
        <use href={owner === "p2" ? "#bp-table-back-p2" : "#bp-table-back-p1"} />
      )}
    </svg>
  );
};

/** 公式のロゴの線。色を変えて使うので、画像でなく線として読む */
const LOGO_PATH = /\sd="([^"]+)"/.exec(logoSvg)?.[1] ?? "";

const Back: React.FC<{ id: string }> = ({ id }) => (
  <symbol id={id} viewBox="0 0 100 140">
    <g className={id}>
      <rect className="bp-back-edge" x={0.5} y={0.5} width={99} height={139} rx={6} />
      <rect className="bp-back-base" x={4} y={4} width={92} height={132} rx={4} />
      <rect fill={`url(#${id}-lattice)`} x={9} y={9} width={82} height={122} />
      <rect className="bp-back-line" x={6.5} y={6.5} width={87} height={127} rx={3} />
      <rect className="bp-back-line" x={9} y={9} width={82} height={122} rx={2} />
      <BothEnds>
        <path className="bp-back-line" d="M9 27 Q27 27 27 9 M9 21 Q21 21 21 9 M91 27 Q73 27 73 9 M91 21 Q79 21 79 9" />
        <circle className="bp-back-panel" cx={50} cy={40} r={18} />
        <circle className="bp-back-line" cx={50} cy={40} r={15.5} />
        <use className="bp-back-ink" href="#bp-table-logo" x={39} y={29} width={22} height={22} />
      </BothEnds>
      <path className="bp-back-panel" d="M50 60 L60 70 L50 80 L40 70 Z" />
      <path className="bp-back-line" d="M50 64 L56 70 L50 76 L44 70 Z" />
    </g>
  </symbol>
);

const BACK_IDS = ["bp-table-back-p1", "bp-table-back-p2"];

/** 卓に1つだけ置く、札の裏とロゴの元。どの札も、ここを写して描く */
export const PlayingCardDefs: React.FC = () => (
  <svg className="bp-card-defs" aria-hidden="true">
    <defs>
      {BACK_IDS.map((id) => (
        <pattern key={id} id={`${id}-lattice`} width={7} height={7} patternUnits="userSpaceOnUse" patternTransform="rotate(45 50 70)">
          <path className={`bp-back-lattice ${id}`} d="M0 3.5 H7 M3.5 0 V7" />
        </pattern>
      ))}
    </defs>
    <symbol id="bp-table-logo" viewBox="0 0 404 400">
      <path fillRule="evenodd" d={LOGO_PATH} />
    </symbol>
    {BACK_IDS.map((id) => <Back key={id} id={id} />)}
  </svg>
);
