import React, { useState } from "react";
import type { FogView, UnitView } from "../../domain/decision/PlayerObservation";
import { SeatText } from "../anime/seat";
import { RichCardText } from "../common/RichCardText";
import { CardView } from "./CardView";
import { cardsText, describeFog, describeTrump, fogCards, RuleText, TrumpDescription } from "./TrumpPresenter";

export interface TrumpZoneProps {
  readonly playerKey: string;
  readonly playerName: string;
  readonly trumps: readonly UnitView[];
  readonly fogs: readonly FogView[];
  readonly unitSelectionMarkers?: ReadonlyMap<string, { badge: string; isSelected: boolean }>;
  readonly onUnitClick?: (unitId: string) => void;
}

/**
 * 切札の置き場。公式の場の図のとおり、ライフ（この盤面では右）のすぐ隣に縦に並べる。
 * 名前・能力の文・フォグの名前は、全部ルールの定義から引く。
 */
export const TrumpZone: React.FC<TrumpZoneProps> = ({ playerKey, playerName, trumps, fogs, unitSelectionMarkers, onUnitClick }) => {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const opened = openIndex === null ? undefined : trumps[openIndex];
  const fogsOf = (unit: UnitView) => fogs.filter((f) => f.bindings?.target === unit.unitId);

  return (
    <div data-testid={`player-board-trumps-${playerKey}`} className="shrink-0 w-[84px] lg:w-[104px] flex flex-col rounded bg-zinc-50 border border-zinc-300 p-0.5 lg:p-1">
      <div className="text-[9.5px] lg:text-[9px] font-mono font-bold text-zinc-500 leading-none text-center py-0.5">切札</div>
      <div className="flex flex-col gap-1 justify-center flex-1">
        {trumps.length === 0 && <div className="text-xs text-zinc-400 italic text-center">0枚</div>}
        {trumps.map((unit, i) => {
          const marker = unitSelectionMarkers?.get(unit.unitId);
          const select = marker && onUnitClick;
          return (
            <TrumpCard
              key={i}
              index={i}
              trump={describeTrump(unit)}
              fogs={fogsOf(unit)}
              marker={marker}
              onClick={() => (select ? select(unit.unitId) : setOpenIndex(i))}
            />
          );
        })}
      </div>
      {opened && <TrumpDetail playerName={playerName} trump={describeTrump(opened)} fogs={fogsOf(opened)} onClose={() => setOpenIndex(null)} />}
    </div>
  );
};

/** 読み上げの文。相手の裏切札では「裏切札」だけになる */
export function trumpLabel(trump: TrumpDescription): string {
  return [trump.name, trump.cardText, trump.faceUpName && `表にすると ${trump.faceUpName}`].filter(Boolean).join(" ");
}

const TrumpCard: React.FC<{
  index: number;
  trump: TrumpDescription;
  fogs: readonly FogView[];
  marker?: { badge: string; isSelected: boolean };
  onClick: () => void;
}> = ({ index, trump, fogs, marker, onClick }) => {
  const border = marker
    ? marker.isSelected
      ? "bg-zinc-100 border-zinc-950 ring-2 ring-zinc-950 shadow-md"
      : "bg-zinc-50 border-zinc-600 ring-1 ring-zinc-600"
    : trump.isFaceUp
    ? "bg-white border-zinc-800 shadow-sm"
    : "bg-zinc-200 border-dashed border-zinc-500";

  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={`trump-card-${index}`}
      data-face={trump.isFaceUp ? "up" : "down"}
      aria-label={trumpLabel(trump)}
      className={`relative w-full flex flex-col items-center gap-0.5 p-0.5 rounded border transition active:scale-[0.98] ${border}`}
    >
      <span className="w-full text-center text-[10px] lg:text-[11px] font-bold leading-tight text-zinc-950 break-words">{trump.name}</span>
      <span className="relative w-full flex flex-col items-center gap-0.5">
        {/* 選ぶ印は、名前に重ならないように、札の絵の左に置く */}
        {marker && (
          <span
            className={`absolute top-1/2 -translate-y-1/2 -left-1 z-20 flex items-center justify-center px-0.5 min-w-[18px] min-h-[16px] leading-none rounded-full text-[10px] font-mono font-black shadow-md border-2 ${
              marker.isSelected ? "bg-zinc-950 text-white border-white ring-1 ring-zinc-950" : "bg-white text-zinc-950 border-zinc-700"
            }`}
          >
            {`${marker.badge}${marker.isSelected ? "✓" : ""}`}
          </span>
        )}
        {trump.isFaceUp ? (
          trump.cards.map((c, i) => <CardView key={i} card={c} size="sm" />)
        ) : (
          <span className="flex items-center gap-1">
            <CardView faceDown size="sm" />
            {trump.cardText && <span className="text-zinc-700"><RichCardText text={trump.cardText} /></span>}
          </span>
        )}
      </span>
      {trump.faceUpName && <span className="text-[9px] leading-tight text-zinc-600">{`表にすると ${trump.faceUpName}`}</span>}
      {fogs.map((f, i) => (
        <span
          key={i}
          data-testid="trump-fog"
          title={describeFog(f)?.text}
          className="max-w-full text-[9px] leading-tight px-1 rounded bg-white border border-zinc-400 text-zinc-700 inline-flex flex-wrap items-center justify-center gap-0.5"
        >
          <span>{describeFog(f)?.name ?? "フォグ"}</span>
          <RichCardText text={cardsText(fogCards(f))} />
        </span>
      ))}
    </button>
  );
};

/** 切札の詳細。能力の文と、付いているフォグの文を出す */
export const TrumpDetail: React.FC<{ playerName: string; trump: TrumpDescription; fogs: readonly FogView[]; onClose: () => void }> = ({
  playerName,
  trump,
  fogs,
  onClose,
}) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" data-testid="trump-detail">
    <div className="w-full max-w-sm max-h-[85vh] overflow-y-auto bg-white border border-zinc-300 rounded-lg p-4 shadow-2xl flex flex-col gap-2 text-xs text-zinc-900">
      <div className="flex items-center justify-between border-b border-zinc-200 pb-2">
        <h3 className="text-sm font-bold"><SeatText text={`${playerName} の切札`} /></h3>
        <button type="button" onClick={onClose} className="min-w-[32px] min-h-[32px] rounded bg-zinc-100 hover:bg-zinc-200" aria-label="閉じる">
          ✕
        </button>
      </div>
      <div className="font-bold text-sm">
        <RichCardText text={`${trump.name} ${trump.cardText}`.trim()} />
      </div>
      {!trump.isFaceUp && (
        <p className="text-zinc-600">
          {trump.faceUpName ? `伏せてあるので、中身は相手には見えません。表にすると「${trump.faceUpName}」になります。` : "伏せてあります。中身は持ち主だけが見られます。"}
        </p>
      )}
      <RuleList items={trump.rules} />
      {fogs.length > 0 && (
        <>
          <div className="font-mono font-bold text-zinc-500">付いているフォグ</div>
          <RuleList items={fogs.map((f) => ({ name: `${describeFog(f)?.name ?? "フォグ"} ${cardsText(fogCards(f))}`.trim(), text: describeFog(f)?.text }))} />
        </>
      )}
    </div>
  </div>
);

export const RuleList: React.FC<{ items: readonly RuleText[] }> = ({ items }) => (
  <>
    {items.map((item, i) => (
      <div key={i} className="rounded border border-zinc-200 bg-zinc-50 p-2">
        <div className="font-bold"><RichCardText text={item.name} /></div>
        {item.trigger && <div className="mt-0.5 text-zinc-700">誘発条件：{item.trigger}</div>}
        {item.text && <div className="mt-0.5 text-zinc-700 whitespace-pre-line">{item.text}</div>}
      </div>
    ))}
  </>
);
