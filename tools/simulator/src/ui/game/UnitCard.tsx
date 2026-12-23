import React, { useState } from "react";
import { CardView } from "./CardView";
import { MultiCardUnitStack } from "./MultiCardUnitStack";
import { UnitDetailModal } from "./UnitDetailModal";
import type { UnitBattleDisplayInfo } from "./BattleRelationPresenter";
import { getUnitDisplayName } from "../../engine/rules/characterUtils";
import { formatCardCode, formatOfficialSuitSymbol, isJokerCard, isRedSuit } from "../../engine/rules/cardUtils";
import { RichCardText } from "../common/RichCardText";
import { cardsText, unitMarks } from "./TrumpPresenter";


export interface UnitCardProps {
  unit: any;
  field?: readonly any[];
  fogs?: readonly any[];
  showCardDetails?: boolean;
  isBulwark?: boolean;
  isFaceDown?: boolean;
  selectionMarker?: {
    badge: string; // "①", "②" 等
    isSelected: boolean;
  };
  battleDisplayInfo?: UnitBattleDisplayInfo;
  onClick?: () => void;
}

export const UnitCard: React.FC<UnitCardProps> = ({
  unit,
  field = [],
  fogs,
  showCardDetails = true,
  isBulwark: propIsBulwark,
  isFaceDown: propIsFaceDown,
  selectionMarker,
  battleDisplayInfo,
  onClick,
}) => {
  const isBulwark = propIsBulwark ?? (unit.componentId === "character.bulwark" || unit.kind === "防壁");
  const isFaceDown = propIsFaceDown ?? (unit.face === "down");
  const isDrive = unit.state === "drive";
  const battleRole = battleDisplayInfo?.role || unit.battle?.role;
  const unitDisplayName = getUnitDisplayName(unit, field);
  const [showDetailModal, setShowDetailModal] = useState(false);

  // サイズ合計の計算（兵士のみ）
  const isHiddenFromViewer = isFaceDown && !showCardDetails;
  const baseSize = Array.isArray(unit.cards) && !isHiddenFromViewer
    ? unit.cards.reduce((sum: number, c: any) => sum + (c.value || 0), 0)
    : 0;

  // Engine の calculateUnitSize 結果 (currentSize) や unit.size があればそれを優先
  const unitSizeVal = unit.currentSize !== undefined ? unit.currentSize : unit.size;
  const displaySize = unitSizeVal !== undefined
    ? unitSizeVal
    : (isHiddenFromViewer ? "?" : baseSize);

  // 防壁の記載数字（本人には見える、相手には秘匿）
  const bulwarkRank = Array.isArray(unit.cards) && unit.cards.length > 0 && !isHiddenFromViewer
    ? unit.cards[0].rank || unit.cards[0].code || ""
    : "";

  const isClickable = !!onClick && !!selectionMarker;

  const handleClick = () => {
    if (isClickable) {
      onClick?.();
    } else {
      setShowDetailModal(true);
    }
  };

  // 防壁の位置番号 (B①, B②...)
  const bulwarkPos = battleDisplayInfo?.bulwarkPosition;
  const bulwarkPosBadge = bulwarkPos ? `B${bulwarkPos}` : "B";

  // モバイル表示用: 1枚目カードのフォーマット
  const primaryCard = Array.isArray(unit.cards) && unit.cards.length > 0 ? unit.cards[0] : null;
  let primaryCardSuit: string | null = null;
  let primaryCardRank: string | null = null;
  let isPrimaryCardRed = false;
  let mobileCardFallback = "—";
  if (isHiddenFromViewer) {
    mobileCardFallback = "🂠";
  } else if (primaryCard) {
    const isJoker = isJokerCard(primaryCard);
    primaryCardSuit = isJoker ? "★" : formatOfficialSuitSymbol(primaryCard.suit);
    primaryCardRank = isJoker ? "J" : (primaryCard.rank !== undefined ? String(primaryCard.rank) : "");
    isPrimaryCardRed = !isJoker && isRedSuit(primaryCard.suit);
  }
  // 表切札などから与えられているラベル（<スラッシュ> など）、対象にできないこと、この兵士だけのアクション（転生召喚など）
  const abilityMarks: string[] = [...(unit.grantedLabels ?? []).map((label: string) => `<${label}>`), ...(isBulwark || isHiddenFromViewer ? [] : unitMarks(unit))];
  const grantedLabels = abilityMarks.length > 0 && (
    <div data-testid="unit-granted-labels" className="w-full my-0.5 flex flex-wrap items-center justify-center gap-0.5">
      {abilityMarks.map((mark) => (
        <span key={mark} className="text-[8.5px] lg:text-[9.5px] font-bold leading-tight px-1 rounded border border-zinc-500 bg-white text-zinc-950 whitespace-nowrap">
          {mark}
        </span>
      ))}
    </div>
  );
  const extraCardCount = Array.isArray(unit.cards) && unit.cards.length > 1 ? unit.cards.length - 1 : 0;
  // スートの違う2枚組は、どちらのスートの兵士でもあるので、2枚目も札の名前で出す。装備兵は枚数だけ
  const otherSuitCards = isHiddenFromViewer ? "" : cardsText((unit.cards ?? []).slice(1).filter((c: any) => c.suit !== primaryCard.suit));

  return (
    <div
      onClick={handleClick}
      title={`Debug ID: ${unit.unitId}`}
      data-testid={`unit-card-${unit.unitId}`}
      className={`relative shrink-0 flex flex-col items-center p-1 rounded ${isBulwark && !isDrive ? "border-2" : "border"} transition-all select-none min-w-[76px] lg:min-w-[96px] ${
        isClickable
          ? "cursor-pointer hover:border-zinc-950 hover:scale-[1.02] active:scale-[0.98]"
          : "cursor-pointer lg:cursor-default"
      } ${
        selectionMarker?.isSelected
          ? "bg-zinc-100 border-zinc-950 ring-2 ring-zinc-950 shadow-md"
          : selectionMarker
          ? "bg-zinc-50 border-zinc-600 ring-1 ring-zinc-600"
          : isBulwark
          ? isDrive
            ? "bg-zinc-100 border-dashed border-zinc-400 opacity-75 text-zinc-700"
            : "bg-zinc-50 border-zinc-800 shadow-sm text-zinc-950"
          : isDrive
          ? "bg-zinc-100 border-zinc-300 opacity-80"
          : "bg-white border-zinc-300 shadow-sm"
      }`}
    >
      {/* 選択・候補インジケーター (番号バッジ ①, ②... & 選択時は ✓ を併記)。名前に重ならないように、上のふちに載せる。下の端を札の余白 (p-1) に合わせ、高さは PlayerBoard の列の上のあきと、折り返した列の間に収まる16px */}
      {selectionMarker && (
        <div className="absolute bottom-full left-0 translate-y-1 z-20">
          <span
            className={`flex items-center justify-center px-1 min-w-[18px] lg:min-w-[22px] min-h-[16px] leading-none rounded-full text-[10px] lg:text-xs font-mono font-black shadow-md border-2 ${
              selectionMarker.isSelected
                ? "bg-zinc-950 text-white border-white ring-1 ring-zinc-950"
                : "bg-white text-zinc-950 border-zinc-700"
            }`}
          >
            {selectionMarker.badge ? (
              selectionMarker.isSelected ? (
                <span>{selectionMarker.badge}✓</span>
              ) : (
                <span>{selectionMarker.badge}</span>
              )
            ) : selectionMarker.isSelected ? (
              "✓"
            ) : null}
          </span>
        </div>
      )}

      {/* ===================== DESKTOP 表示 (lg:以上) ===================== */}
      <div className="hidden lg:flex flex-col items-center w-full">
        {/* ユニット種別 & 状態バッジ */}
        <div className="flex items-center justify-between w-full mb-0.5 gap-1">
          {isBulwark ? (
            <div className="flex items-center gap-1">
              <span
                className="bg-zinc-950 text-white font-mono font-black text-[10px] px-1.5 py-0.5 rounded shadow-sm flex items-center gap-1 uppercase tracking-wider"
                title={bulwarkPos ? `防壁配置: ライフ側から ${bulwarkPos}` : undefined}
              >
                <span>{bulwarkPosBadge}</span>
                <span>防壁</span>
              </span>
            </div>
          ) : (
            <span className="text-[10px] font-mono font-black px-1.5 py-0.5 rounded flex items-center gap-1 uppercase tracking-wider bg-zinc-100 text-zinc-800 border border-zinc-300">
              <span>{unitDisplayName}</span>
            </span>
          )}

          <span
            className={`text-[10px] font-mono font-bold px-1.5 py-0.2 rounded border ${
              isDrive
                ? "bg-zinc-100 text-zinc-500 border-zinc-300"
                : "bg-zinc-950 text-white border-zinc-950 font-black"
            }`}
          >
            {isDrive ? "DRIVE" : "CHARGE"}
          </span>
        </div>

        {/* バトルロールマーカー */}
        {battleRole === "attacker" && (
          <div className="w-full bg-zinc-950 text-white text-[10px] font-mono font-black text-center py-0.5 rounded mb-0.5 shadow-sm flex items-center justify-center gap-1 border border-zinc-950">
            <span>ATTACK 攻撃中</span>
            {battleDisplayInfo?.blockedByHumanLabels && battleDisplayInfo.blockedByHumanLabels.length > 0 && (
              <span className="bg-white text-zinc-950 px-1 rounded text-[9px] font-mono font-bold">
                ← <RichCardText text={battleDisplayInfo.blockedByHumanLabels.join(" ")} />
              </span>
            )}
          </div>
        )}
        {battleRole === "blocker" && (
          <div className="w-full bg-zinc-100 text-zinc-950 text-[10px] font-mono font-black text-center py-0.5 rounded mb-0.5 shadow-sm flex items-center justify-center gap-1 border border-zinc-400">
            <span>BLOCK 防御中</span>
            {battleDisplayInfo?.targetHumanLabel && (
              <span className="bg-zinc-950 text-white px-1 rounded text-[9px] font-mono font-bold">
                → <RichCardText text={battleDisplayInfo.targetHumanLabel} />
              </span>
            )}
          </div>
        )}

        {/* カード本体表示 (CHARGE/DRIVE共通スロット: 56px×50px、DRIVE時はrotate-90 & scale-90で上下膨張・重なりを防止) */}
        <div
          data-testid="unit-card-visual-slot"
          className={`flex flex-col items-center justify-center w-[56px] min-h-[50px] transition-transform duration-200 ${
            isDrive ? "rotate-90 scale-90 my-0" : "my-0"
          }`}
        >
          <MultiCardUnitStack
            cards={Array.isArray(unit.cards) ? unit.cards : []}
            faceDown={isFaceDown && !showCardDetails}
            isDrive={isDrive}
            onOpenDetail={() => setShowDetailModal(true)}
            isSelecting={isClickable}
          />
        </div>

        {grantedLabels}

        {/* Fog 表示 */}
        {!isBulwark && fogs && fogs.length > 0 && (
          <div className="w-full my-0.5 flex flex-wrap items-center justify-center gap-0.5">
            {fogs.slice(0, 3).map((f, idx) => {
              const amount = f.bindings?.amount || 0;
              const isUp = amount > 0;
              const cardCode = f.card?.code || (f.card?.suit && f.card?.rank ? `${f.card.suit}${f.card.rank}` : "");
              const formattedCard = formatCardCode(cardCode);
              const ownerLabel = f.ownerPlayerId === "p1" ? "A" : f.ownerPlayerId === "p2" ? "B" : "";

              return (
                <span
                  key={f.fogId || idx}
                  className="text-[8px] font-mono font-medium px-1 py-0 rounded bg-zinc-100 border border-zinc-200 text-zinc-600 inline-flex items-center gap-0.5"
                  title={`Fog: ${isUp ? "アップ" : "ダウン"} (${amount >= 0 ? `+${amount}` : amount}) ${ownerLabel ? `by Player ${ownerLabel}` : ""}`}
                  data-testid="fog-chip"
                >
                  <span>{`${isUp ? "↑" : "↓"}${Math.abs(amount)}`}</span>
                  {formattedCard && <span className="text-zinc-500 font-normal">[<RichCardText text={formattedCard} />]</span>}
                </span>
              );
            })}
            {fogs.length > 3 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowDetailModal(true);
                }}
                className="text-[8px] font-mono px-1 py-0 rounded bg-zinc-200/80 text-zinc-600 hover:bg-zinc-300"
                title="他Fogの詳細を表示"
              >
                {`+${fogs.length - 3}`}
              </button>
            )}
          </div>
        )}

        {/* 下部情報表示: 兵士にはSIZE、防壁には防壁数字を表示 */}
        <div className="mt-0.5 pt-0.5 border-t border-zinc-200 w-full flex items-center justify-between text-[11px] font-mono leading-none">
          {isBulwark ? (
            <>
              <span className="text-zinc-500 text-[10px] font-bold">防壁数字:</span>
              <span className="font-black text-zinc-950 text-xs">
                {isHiddenFromViewer ? "?" : bulwarkRank || "—"}
              </span>
            </>
          ) : (
            <>
              <span className="text-zinc-500 text-[10px] font-bold">SIZE:</span>
              <span className="font-black text-zinc-950 text-xs">
                {isHiddenFromViewer ? "?" : displaySize}
              </span>
            </>
          )}
        </div>
      </div>

      {/* ===================== COMPACT 要約表示 (lg:未満) ===================== */}
      <div className="flex lg:hidden flex-col w-full justify-between gap-0.5">
        {/* 1行目: 識別子 + 状態(↑/→) */}
        <div className="flex items-center justify-between w-full gap-0.5">
          {isBulwark ? (
            <div className="flex items-center gap-0.5 truncate">
              <span
                className="bg-zinc-950 text-white font-mono font-black text-[9.5px] px-1 py-0.2 rounded shadow-sm shrink-0"
                title={bulwarkPos ? `防壁配置: ライフ側から ${bulwarkPos}` : undefined}
              >
                {bulwarkPosBadge}
              </span>
              <span className="text-[9.5px] font-bold text-zinc-900 font-sans">防壁</span>
            </div>
          ) : (
            <div className="flex items-center gap-0.5 truncate">
              <span className="text-[9.5px] font-bold text-zinc-900 font-sans truncate">
                {unitDisplayName}
              </span>
            </div>
          )}

          <span
            className={`text-[8.5px] font-mono font-bold px-1 py-0.2 rounded shrink-0 ${
              isDrive
                ? "bg-zinc-100 text-zinc-500 border border-zinc-300"
                : "bg-zinc-950 text-white font-black"
            }`}
            title={isDrive ? "Drive (→)" : "Charge (↑)"}
          >
            {isDrive ? "→" : "↑"}
          </span>
        </div>

        {/* バトルロール表示 (モバイル) */}
        {battleRole === "attacker" && (
          <div className="w-full bg-zinc-950 text-white text-[9px] font-mono font-black text-center py-0.2 rounded my-0.5">
            {battleDisplayInfo?.blockedByHumanLabels && battleDisplayInfo.blockedByHumanLabels.length > 0 ? (
              <span>ATK ← <RichCardText text={battleDisplayInfo.blockedByHumanLabels.join(" ")} /></span>
            ) : "ATK 攻撃中"}
          </div>
        )}
        {battleRole === "blocker" && (
          <div className="w-full bg-zinc-100 border border-zinc-400 text-zinc-950 text-[9px] font-mono font-black text-center py-0.2 rounded my-0.5">
            {battleDisplayInfo?.targetHumanLabel ? (
              <span>BLK → <RichCardText text={battleDisplayInfo.targetHumanLabel} /></span>
            ) : "BLK 防御中"}
          </div>
        )}

        {/* 2行目: カードスート/数字 + SIZE (相手の伏せ防壁は非表示にして1行に圧縮) */}
        {!(isBulwark && isHiddenFromViewer) && (
          <div className={`flex items-center justify-between w-full mt-0.5 pt-0.5 border-t border-zinc-200 text-[10.5px] font-mono${otherSuitCards ? " gap-1" : ""}`}>
            <div className="flex items-center gap-0.5">
              {primaryCardSuit && primaryCardRank ? (
                <span className="text-zinc-950 text-[14px] inline-flex items-center bp-card-board">
                  <span className={`bp-card-suit text-[20px] ${isPrimaryCardRed ? "text-[#a22041] bp-card-suit-red" : ""}`}>{primaryCardSuit}</span>
                  <span className="bp-card-rank font-bold">{primaryCardRank}</span>
                </span>
              ) : (
                <span className="font-bold text-zinc-950 text-[14px]">
                  {mobileCardFallback}
                </span>
              )}
              {extraCardCount > 0 && !isHiddenFromViewer && (
                <span className={`font-mono bg-zinc-100 px-0.5 rounded border border-zinc-300 ${otherSuitCards ? "text-[11px] font-bold text-zinc-950" : "text-[7.5px] text-zinc-500"}`}>
                  {otherSuitCards ? <RichCardText text={`+${otherSuitCards}`} /> : `+${extraCardCount}`}
                </span>
              )}
            </div>

            {!isBulwark && (
              <div className="flex items-center gap-0.5">
                <span className="text-[8.5px] text-zinc-400 font-bold">S:</span>
                <span className="font-black text-zinc-950 text-[11.5px]">
                  {isHiddenFromViewer ? "?" : displaySize}
                </span>
              </div>
            )}
          </div>
        )}

        {grantedLabels}

        {/* Fog サマリー (モバイル) */}
        {!isBulwark && fogs && fogs.length > 0 && (
          <div className="mt-0.5 flex items-center justify-end gap-0.5 text-[7.5px] font-mono text-zinc-500">
            {fogs.slice(0, 2).map((f, idx) => {
              const amount = f.bindings?.amount || 0;
              return (
                <span key={idx} className="bg-zinc-100 px-0.5 rounded border border-zinc-200">
                  {`${amount >= 0 ? "↑" : "↓"}${Math.abs(amount)}`}
                </span>
              );
            })}
            {fogs.length > 2 && <span>+{fogs.length - 2}</span>}
          </div>
        )}
      </div>

      {/* 複数枚構成/詳細モーダル */}
      <UnitDetailModal
        isOpen={showDetailModal}
        onClose={() => setShowDetailModal(false)}
        unit={unit}
        unitDisplayName={unitDisplayName}
        isBulwark={isBulwark}
        isDrive={isDrive}
        displaySize={displaySize}
        bulwarkRank={bulwarkRank}
        showCardDetails={showCardDetails}
        isFaceDown={isFaceDown}
        fogs={fogs}
      />
    </div>
  );
};


