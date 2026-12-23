import React, { useState } from "react";
import { CardView } from "./CardView";
import { UnitCard } from "./UnitCard";
import { hasMixedSuits } from "./MultiCardUnitStack";
import { FogDetailPopover } from "./FogDetailPopover";
import { PlayerZoneStrip, ZoneSummaryItem } from "./PlayerZoneStrip";
import { TrumpZone } from "./TrumpZone";
import { PlayerBoardViewModel } from "./PlayerObservationPresenter";
import type { UnitBattleDisplayInfo } from "./BattleRelationPresenter";
import { formatCardDisplay, formatOfficialSuitSymbol, isJokerCard } from "../../engine/rules/cardUtils";
import { RichCardText } from "../common/RichCardText";

export interface PlayerBoardProps {
  readonly playerKey: string;
  readonly viewModel: PlayerBoardViewModel;
  /** 切札のある形式か。切札が0枚でも、切札の欄を出す（場の幅が変わらない） */
  readonly hasTrumpZone?: boolean;
  readonly allPlayersFog?: readonly any[];
  readonly unitSelectionMarkers?: Map<string, { badge: string; isSelected: boolean }>;
  readonly battleRelationMap?: Map<string, UnitBattleDisplayInfo>;
  readonly onUnitClick?: (unitId: string) => void;
  readonly position?: "top" | "bottom";
  readonly initialShowGraveModal?: boolean;
}

/**
 * プレイヤー盤面コンポーネント。
 * 通常盤面の入力は PlayerBoardViewModel のみを唯一の正とし、Raw GameState へのフォールバックは行いません。
 */
export const PlayerBoard: React.FC<PlayerBoardProps> = ({
  playerKey,
  viewModel,
  hasTrumpZone = false,
  allPlayersFog = [],
  unitSelectionMarkers,
  battleRelationMap,
  onUnitClick,
  position = "bottom",
  initialShowGraveModal = false,
}) => {
  const [showGraveModal, setShowGraveModal] = useState(initialShowGraveModal);
  const [showFogModal, setShowFogModal] = useState(false);
  const [showPackModal, setShowPackModal] = useState(false);

  // 全ての表示情報は ViewModel のみを正とする (fail-closed)
  const name = viewModel.name;
  const isTurnPlayer = viewModel.isTurnPlayer;
  const isChancePlayer = viewModel.isChancePlayer;
  const isFocusPlayer = viewModel.isFocusPlayer;
  const lifeDisplay = viewModel.lifeDisplay;
  const handCards = viewModel.handCards || [];
  const handCount = viewModel.handCount;
  const fieldUnits = viewModel.fieldUnits || [];
  const graveCards = viewModel.graveCards || [];
  const graveCount = viewModel.graveCount;
  const playerFog = viewModel.fog || [];
  const trumps = viewModel.trumps || [];
  const showsTrumpZone = hasTrumpZone || trumps.length > 0;
  const isViewer = viewModel.isViewer;
  const canViewFullGrave = viewModel.canViewFullGrave ?? isViewer;
  const pack = viewModel.pack;

  // 墓地トップカードの表示用バッジ
  let graveTopText = "";
  if (viewModel.graveTopCard) {
    if (isJokerCard(viewModel.graveTopCard)) {
      graveTopText = "★J";
    } else {
      graveTopText = formatCardDisplay(viewModel.graveTopCard);
    }
  }
  const graveTopBadge = graveTopText ? (
    <span>
      TOP: <RichCardText text={graveTopText} />
    </span>
  ) : undefined;

  // ZoneStrip 用アイテム（切札は、公式の場の図に合わせて、場の右端に出す）
  const zoneItems: ZoneSummaryItem[] = [
    {
      id: "fog",
      label: "FOG",
      count: playerFog.length,
      onClick: () => setShowFogModal(true),
    },
    {
      id: "grave",
      label: "墓地",
      count: graveCount,
      badge: graveTopBadge,
      onClick: () => setShowGraveModal(true),
    },
  ];

  if (pack) {
    zoneItems.push({
      id: "pack",
      label: "PACK",
      count: pack.count,
      badge: pack.opened ? "開封済" : "未開封",
      onClick: () => setShowPackModal(true),
    });
  }

  if (viewModel.rareCount !== undefined && viewModel.rareCount > 0) {
    let rareBadge: React.ReactNode = undefined;
    if (viewModel.canViewRareCards && viewModel.rareCards && viewModel.rareCards.length > 0) {
      const rareCard = viewModel.rareCards[0];
      const cardText =
        rareCard.suit === "J" || rareCard.rank === "Joker"
          ? "★J"
          : formatCardDisplay(rareCard);
      if (cardText) {
        rareBadge = <RichCardText text={cardText} />;
      }
    }

    zoneItems.push({
      id: "rare",
      label: "RARE",
      count: viewModel.rareCount,
      badge: rareBadge,
    });
  }

  // フィールドユニットの兵士・防壁分離
  const soldierUnits = fieldUnits.filter(
    (u: any) => u.componentId !== "character.bulwark" && u.kind !== "防壁"
  );
  const bulwarkUnits = fieldUnits.filter(
    (u: any) => u.componentId === "character.bulwark" || u.kind === "防壁"
  );

  const renderUnitCard = (unit: any) => {
    const unitFogs = allPlayersFog.filter(
      (f: any) => f.bindings && f.bindings.target === unit.unitId
    );

    return (
      <UnitCard
        key={unit.unitId}
        unit={unit}
        field={fieldUnits}
        fogs={unitFogs}
        showCardDetails={isViewer || unit.face !== "down"}
        selectionMarker={unitSelectionMarkers?.get(unit.unitId)}
        battleDisplayInfo={battleRelationMap?.get(unit.unitId)}
        onClick={onUnitClick ? () => onUnitClick(unit.unitId) : undefined}
      />
    );
  };

  // 狭い画面では、選ぶ印を札の上のふちに載せる。印のある列だけ、その高さをあける
  const rowTop = (units: readonly any[]) => (units.some((u) => unitSelectionMarkers?.has(u.unitId)) ? "pt-3" : "pt-0.5");

  // 兵士列 (センター寄せ / 多数時は左端見切れなくスクロール可能)
  // 切札の置き場があると、その分だけ列が狭い。スートの違う2枚組の兵士は、幅が広い。どちらかがあるときは、広い画面では折り返す
  const wrapsSoldiers = showsTrumpZone || soldierUnits.some((u: any) => hasMixedSuits(u.cards));
  const soldierRow = soldierUnits.length > 0 ? (
    <div data-testid="player-board-soldier-row" className="relative flex flex-col">
      <div className="text-[9px] font-mono font-bold text-zinc-500 hidden lg:flex items-center justify-end lg:absolute lg:top-0.5 lg:right-0.5 lg:z-10 pointer-events-none bg-zinc-50/90 rounded leading-none">
        <span>{`兵士 (${soldierUnits.length}体)`}</span>
      </div>
      <div className={`p-0.5 ${rowTop(soldierUnits)} lg:p-1 lg:pt-3.5 rounded bg-zinc-50 border border-zinc-200 overflow-x-auto no-scrollbar`}>
        <div className={`flex gap-0.5 lg:gap-1.5 items-center justify-center min-w-full w-max ${wrapsSoldiers ? "lg:w-auto lg:flex-wrap" : ""}`}>
          {soldierUnits.map((u: any) => renderUnitCard(u))}
        </div>
      </div>
    </div>
  ) : null;

  // 防壁列 (外側・センター寄せ / ライフ側から ①, ②... / 多数時は左端見切れなくスクロール可能)
  // 画面表示を左→右で見ると [③] [②] [①] となり ① がライフ側(右端)
  const bulwarkRow = bulwarkUnits.length > 0 ? (
    <div data-testid="player-board-bulwark-row" className="relative flex flex-col">
      <div className="text-[9px] font-mono font-bold text-zinc-500 hidden lg:flex items-center justify-end lg:absolute lg:top-0.5 lg:right-0.5 lg:z-10 pointer-events-none bg-zinc-50/90 rounded leading-none tracking-tighter">
        <span>{`防壁 (${bulwarkUnits.length}体・ライフ側 →)`}</span>
      </div>
      <div className={`p-0.5 ${rowTop(bulwarkUnits)} lg:p-1 lg:pt-3.5 rounded bg-zinc-50 border border-zinc-200 overflow-x-auto no-scrollbar`}>
        <div className="flex gap-0.5 lg:gap-1.5 items-center justify-center min-w-full w-max">
          {[...bulwarkUnits].reverse().map((u: any) => renderUnitCard(u))}
        </div>
      </div>
    </div>
  ) : null;

  const fieldRows = (
    <div className={showsTrumpZone ? "flex-1 min-w-0 flex flex-col gap-1" : "flex flex-col gap-1"} data-testid={`player-board-field-rows-${position}`}>
      {fieldUnits.length === 0 ? (
        <div className="flex items-center justify-center w-full text-xs text-zinc-400 italic py-1.5 rounded bg-zinc-50 border border-zinc-200">
          ユニットなし
        </div>
      ) : position === "top" ? (
        // Top (奥/相手側): 外側に防壁、中央(下)に兵士
        <>
          {bulwarkRow}
          {soldierRow}
        </>
      ) : (
        // Bottom (手前/操作側): 中央(上)に兵士、外側(下)に防壁
        <>
          {soldierRow}
          {bulwarkRow}
        </>
      )}
    </div>
  );

  return (
    <div
      data-testid={`player-board-${playerKey}`}
      className={`flex flex-col p-1 lg:p-1.5 rounded border transition-all ${
        isChancePlayer
          ? "bg-white border-zinc-950 shadow-md ring-2 ring-zinc-950"
          : isTurnPlayer
          ? "bg-white border-zinc-500 shadow-sm"
          : "bg-white border-zinc-200"
      }`}
    >
      {/* 1. プレイヤーサマリーヘッダー & ZoneStrip 統合バー (PlayerSummary + ZoneStrip) */}
      <div
        data-testid="player-board-header"
        className="flex flex-wrap items-center justify-between border-b pb-1 mb-1 border-zinc-200 gap-1"
      >
        <div className="flex items-center gap-1.5">
          <span className="text-[12.5px] lg:text-xs font-bold text-zinc-950 tracking-wide">
            {name}
          </span>
          <span className="text-[9.5px] lg:text-[9px] font-mono font-bold px-1 py-0.2 rounded bg-zinc-100 text-zinc-700 border border-zinc-300">
            {(playerKey || viewModel.playerKey || "").toUpperCase()}
          </span>
          {viewModel.openingOrder && (
            <span className="text-[9.5px] lg:text-[9px] font-bold px-1.5 py-0.2 rounded bg-zinc-200 text-zinc-900 border border-zinc-400">
              {viewModel.openingOrder}
            </span>
          )}
          {isTurnPlayer && (
            <span className="text-[9.5px] lg:text-[9px] font-mono font-black px-1.5 py-0.2 rounded bg-zinc-200 text-zinc-900 border border-zinc-400">
              TURN
            </span>
          )}
          {isChancePlayer && (
            <span className="text-[9.5px] lg:text-[9px] font-mono font-black px-1.5 py-0.2 rounded bg-zinc-950 text-white shadow-sm">
              CHANCE
            </span>
          )}
          {isFocusPlayer && (
            <span className="text-[9.5px] lg:text-[9px] font-mono font-black px-1.5 py-0.2 rounded bg-white text-zinc-950 border-2 border-zinc-950 shadow-sm">
              FOCUS
            </span>
          )}
        </div>

        {/* Zone Strip (Fog, 墓地, PACK, RARE) + ライフ & 手札サマリー */}
        <div className="flex flex-wrap items-center gap-1.5 font-mono ml-auto">
          <PlayerZoneStrip items={zoneItems} className="!py-0 !mb-0" />

          <div className="flex items-center gap-1 bg-zinc-100 px-1.5 lg:px-2 py-0 lg:py-0.5 rounded border border-zinc-300 text-zinc-950 min-h-[22px] lg:min-h-[24px]">
            <span className="text-[10.5px] lg:text-[10px] font-bold text-zinc-500">LIFE:</span>
            <span className="text-[12.5px] lg:text-xs font-black text-zinc-950">{lifeDisplay}</span>
          </div>

          <div className="flex items-center gap-1 bg-zinc-100 px-1.5 lg:px-2 py-0 lg:py-0.5 rounded border border-zinc-300 text-zinc-950 min-h-[22px] lg:min-h-[24px]">
            <span className="text-[10.5px] lg:text-[10px] font-bold text-zinc-500">HAND:</span>
            <span className="text-[12.5px] lg:text-xs font-black text-zinc-950">{handCount}</span>
          </div>
        </div>
      </div>

      {/* Fog 詳細モーダル (公開情報) */}
      {showFogModal && (
        <FogDetailPopover
          playerKey={playerKey}
          playerName={name}
          fogs={playerFog}
          unitNumberMap={battleRelationMap}
          isViewer={isViewer}
          onClose={() => setShowFogModal(false)}
        />
      )}

      {/* 墓地一覧モーダル（自分の墓地: 全件、相手の墓地: 公開トップのみ） */}
      {showGraveModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in">
          <div className="w-full max-w-md bg-white border border-zinc-300 rounded-lg p-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-200 pb-2 mb-3">
              <h3 className="text-sm font-bold text-zinc-950 font-serif">
                {name} の墓地 ({canViewFullGrave ? `${graveCount}枚` : "公開情報"})
              </h3>

              <button
                onClick={() => setShowGraveModal(false)}
                className="w-7 h-7 flex items-center justify-center rounded bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-sm font-mono transition active:scale-95 min-h-[32px] min-w-[32px]"
              >
                ✕
              </button>
            </div>

            {!canViewFullGrave ? (
              <div className="flex flex-col gap-2 p-2 bg-zinc-50 rounded border border-zinc-200">
                <div className="text-xs text-zinc-600 font-mono">
                  {`総枚数: `}<span className="font-bold text-zinc-950">{`${graveCount} 枚`}</span>{`（相手の墓地全体は非公開）`}
                </div>
                {graveCount === 0 ? (
                  <div className="text-xs text-zinc-400 italic py-2">墓地は空です</div>
                ) : viewModel.graveTopCard ? (
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-zinc-700 font-mono">
                      墓地トップ（公開）: <RichCardText text={graveTopText} />
                    </span>
                    <CardView card={viewModel.graveTopCard} size="sm" />
                  </div>
                ) : (
                  <div className="text-xs text-zinc-500 font-mono py-1">
                    墓地トップ情報を表示できません
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5 max-h-60 overflow-y-auto p-2 bg-zinc-50 rounded border border-zinc-200">
                {graveCards.length > 0 ? (
                  graveCards.map((c: any, i: number) => (
                    <CardView key={c.id || i} card={c} size="sm" />
                  ))
                ) : (
                  <div className="text-xs text-zinc-500 italic py-4 w-full text-center">墓地は空です</div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {showPackModal && pack && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg p-4 max-w-sm w-full shadow-xl">
            <div className="flex justify-between items-center mb-3">
              <h3 className="font-bold text-sm text-zinc-900 font-mono">
                {`${name} のパック (${pack.opened ? "開封済" : "未開封"})`}
              </h3>
              <button
                onClick={() => setShowPackModal(false)}
                className="text-zinc-500 hover:text-zinc-800 text-xs px-2 py-1 rounded bg-zinc-100"
              >
                閉じる
              </button>
            </div>

            {!pack.canViewCards ? (
              <div className="flex flex-col gap-2 p-2 bg-zinc-50 rounded border border-zinc-200">
                <div className="text-xs text-zinc-600 font-mono">
                  {`総枚数: `}<span className="font-bold text-zinc-950">{`${pack.count} 枚`}</span>
                  {!pack.opened ? "（未開封のため非公開）" : "（相手のパックの中身は非公開）"}
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5 max-h-60 overflow-y-auto p-2 bg-zinc-50 rounded border border-zinc-200">
                {pack.cards.length > 0 ? (
                  pack.cards.map((c: any, i: number) => (
                    <CardView key={c.id || c.cardInstanceId || i} card={c} size="sm" />
                  ))
                ) : (
                  <div className="text-xs text-zinc-500 italic py-4 w-full text-center">パックは空です</div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3. フィールド (Units) - 兵士列 / 防壁列の分離 */}
      <div className="mb-0.5 lg:mb-1" data-testid="player-board-field-section">
        <div className="text-[9.5px] lg:text-[9px] font-mono font-bold uppercase tracking-wider text-zinc-500 mb-0.5 leading-none flex items-center justify-between">
          <span>FIELD (ユニット: {fieldUnits.length}体)</span>
        </div>

        {!showsTrumpZone ? (
          fieldRows
        ) : (
          <div className="flex gap-1 items-stretch">
            {fieldRows}
            <TrumpZone
              playerKey={playerKey}
              playerName={name}
              trumps={trumps}
              fogs={allPlayersFog}
              unitSelectionMarkers={unitSelectionMarkers}
              onUnitClick={onUnitClick}
            />
          </div>
        )}
      </div>

      {/* 4. 手札 (Hand) - 自分手札のみカード内容表示 (相手手札はHeader HANDカウントのみ表示) */}
      {isViewer && (
        <div data-testid="player-board-hand-section">
          <div className="text-[9.5px] lg:text-[9px] font-mono font-bold uppercase tracking-wider text-zinc-500 mb-0.5 leading-none flex items-center justify-between">
            <span>HAND (手札: {handCount}枚)</span>
          </div>

          <div className="flex gap-1 lg:gap-1.5 min-h-[36px] lg:min-h-[54px] p-1 rounded bg-zinc-50 border border-zinc-200 items-center overflow-x-auto no-scrollbar">
            {handCards.length > 0 ? (
              handCards.map((card: any, idx: number) => (
                <CardView
                  key={card.id || card.cardInstanceId || idx}
                  card={card}
                  faceDown={Boolean(card.faceDown)}
                  size="md"
                  inPlayerBoard={true}
                />
              ))
            ) : (
              <div className="text-xs text-zinc-400 italic py-1 pl-1">手札なし</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
