import React from "react";
import { CardView } from "./CardView";
import { RichCardText } from "../common/RichCardText";
import { cardsText } from "./TrumpPresenter";

export interface MultiCardUnitStackProps {
  readonly cards: readonly any[];
  readonly faceDown?: boolean;
  readonly isDrive?: boolean;
  readonly onOpenDetail?: (e: React.MouseEvent) => void;
  /** 盤面から選んでいる途中か。札の絵を押したら、詳細を開かずに、選ぶ・外す（外側の UnitCard が受ける） */
  readonly isSelecting?: boolean;
}

/** スートの違うカードを合わせたユニットか（2枚組の兵士）。装備兵は、全部同じスート */
export const hasMixedSuits = (cards: readonly any[] = []): boolean => cards.some((c) => c.suit !== cards[0].suit);

/**
 * 複数枚カード構成ユニットの汎用スタック表示コンポーネント。
 * 1枚の場合は通常のコンパクト表示、2枚以上の場合はFan/Stack表示と枚数バッジを表示します。
 * カード枚数が10枚等に増えても、UnitCardの高さが比例して増大しないよう固定フットプリントを保ちます。
 */
export const MultiCardUnitStack: React.FC<MultiCardUnitStackProps> = ({
  cards = [],
  faceDown = false,
  isDrive = false,
  onOpenDetail,
  isSelecting = false,
}) => {
  const cardCount = cards.length;

  if (cardCount === 0) {
    return <div className="text-xs text-zinc-400 italic py-2">カードなし</div>;
  }

  // 1枚のみの場合: 従来の通常コンパクト表示
  if (cardCount === 1) {
    return (
      <div className="flex flex-col items-center justify-center">
        <CardView card={cards[0]} faceDown={faceDown} size="md" />
      </div>
    );
  }

  // 2枚以上の場合: スタック / ファン表示
  // 前面に cards[0] を完全に表示し、背後に1〜2枚のカード端をオフセット配置してスタック感を演出
  const hasSecondLayer = cardCount >= 2;
  const hasThirdLayer = cardCount >= 3;
  // スートの違う2枚組は、どちらのスートの兵士でもあるので、2枚目の札の名前が「♡10」でも読めるところまでずらす。その分、前の札を少し右に寄せる
  const isMixedSuit = !faceDown && hasMixedSuits(cards);

  return (
    <div className="flex flex-col items-center justify-center py-1">
      <div
        className="relative flex items-center justify-center cursor-pointer group"
        style={{
          width: "48px",
          height: "56px",
          left: isMixedSuit ? "6px" : undefined,
        }}
        onClick={(e) => {
          if (onOpenDetail && !isSelecting) {
            e.stopPropagation();
            onOpenDetail(e);
          }
        }}
        title={`複数枚構成ユニット (${cardCount}枚) - ${isSelecting ? "クリックで選択・解除" : "クリックで詳細を表示"}`}
        data-testid="multi-card-stack"
      >
        {/* 最背面レイヤー (3枚以上の場合) */}
        {hasThirdLayer && (
          <div
            className="absolute rounded border border-zinc-400 bg-zinc-200 shadow-xs pointer-events-none transition-transform group-hover:-translate-x-0.5 group-hover:-translate-y-0.5"
            style={{
              width: "40px",
              height: "52px",
              left: "-6px",
              top: "-4px",
              zIndex: 1,
            }}
          />
        )}

        {/* 中間レイヤー (2枚以上の場合) */}
        {hasSecondLayer && (
          <div
            className="absolute rounded border border-zinc-400 bg-zinc-100 shadow-xs pointer-events-none transition-transform group-hover:-translate-x-0.5 group-hover:-translate-y-0.5"
            style={{
              width: "40px",
              height: "52px",
              left: isMixedSuit ? "-26px" : "-3px",
              top: "-2px",
              zIndex: 2,
            }}
          >
            {/* 2枚目のスーツ・ランクがチラ見えする演出 */}
            {!faceDown && cards[1] && (
              <span className={`${isMixedSuit ? "block pt-0.5 text-[10px] text-zinc-950" : "text-[8px] text-zinc-500"} font-mono font-bold pl-0.5 leading-none`}>
                {isMixedSuit ? <RichCardText text={cardsText([cards[1]])} /> : cards[1].rank || ""}
              </span>
            )}
          </div>
        )}

        {/* 前面メインカード (cards[0]) */}
        <div className="relative z-10">
          <CardView card={cards[0]} faceDown={faceDown} size="md" />
        </div>

        {/* 枚数バッジ (×N) */}
        <div className="absolute -bottom-1 -right-2 z-20">
          <span
            className="px-1 py-0.2 rounded-full bg-zinc-950 text-white text-[9px] font-mono font-black border border-white shadow-sm"
            data-testid="multi-card-count-badge"
          >
            {`×${cardCount}`}
          </span>
        </div>
      </div>

      {/* 詳細確認ボタン (タップしやすい導線・ユニット選択イベント伝播を防止) */}
      {onOpenDetail && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenDetail(e);
          }}
          className="mt-1 px-1.5 py-0.2 text-[8px] font-mono font-bold rounded bg-zinc-100 hover:bg-zinc-200 active:bg-zinc-300 text-zinc-700 border border-zinc-300 transition flex items-center gap-0.5"
          title="カード構成の詳細を確認"
          data-testid="multi-card-detail-button"
        >
          <span>詳細</span>
        </button>
      )}
    </div>
  );
};
