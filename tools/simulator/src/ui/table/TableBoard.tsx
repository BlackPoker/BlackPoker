import React, { useEffect, useMemo, useRef, useState } from "react";
import type { FogView } from "../../domain/decision/PlayerObservation";
import type { ActionRequest } from "../../domain/rules/RulePackage";
import { getUnitDisplayName } from "../../engine/rules/characterUtils";
import "../anime/anime.css";
import { AnimeCutIn } from "../anime/AnimeCutIn";
import type { PlayingScene } from "../anime/useAnimeQueue";
import { FogDetailPopover } from "../game/FogDetailPopover";
import type { PlayerBoardViewModel } from "../game/PlayerObservationPresenter";
import { describeTrump } from "../game/TrumpPresenter";
import { TrumpDetail } from "../game/TrumpZone";
import { UnitDetailModal } from "../game/UnitDetailModal";
import { describeUnitAppearance } from "../game/UnitPresenter";
import { GraveModal, PackModal } from "../game/ZoneModals";
import { PlayingCardDefs } from "./PlayingCard";
import "./table.css";
import { TableArrows, TableLink } from "./TableArrows";
import { TableSide } from "./TableSide";
import type { TablePress } from "./tablePress";
import { TableStage } from "./TableStage";
import { BattleRelationMap, fogsOn, OpenedDetail, SelectionMarker, SelectionMarkers } from "./tableTypes";

export interface TableBoardProps {
  /** 奥（相手側）と手前（自分側） */
  readonly top: PlayerBoardViewModel;
  readonly bottom: PlayerBoardViewModel;
  readonly hasTrumpZone?: boolean;
  /** 画面の高さに固定した欄の中か。違うときは、卓が自分で高さを持つ */
  readonly fitsPane?: boolean;
  readonly allPlayersFog?: readonly FogView[];
  readonly requests?: readonly ActionRequest[];
  readonly waitingRequest?: ActionRequest;
  readonly highlightedRequestId?: string | null;
  readonly unitSelectionMarkers?: SelectionMarkers;
  readonly battleRelationMap?: BattleRelationMap;
  readonly onUnitClick?: (unitId: string) => void;
  /** アニメーションモード。省くと、演出も、どちらの人かの札も描かない */
  readonly anime?: {
    readonly playing: PlayingScene | null;
    /** 画面を見ている人。2人で1つの画面を使うときは省く */
    readonly viewer?: string;
    readonly onSkip: () => void;
    readonly onSkipAll: () => void;
  };
  /** 「カードを押して遊ぶ」。省くと、卓に何も足さない */
  readonly press?: TablePress;
}

/** 押せる所のうち、ユニットと切札の分を、選ぶ欄の印と同じ形にする */
const unitMarkersOf = ({ marks }: TablePress): SelectionMarkers | undefined =>
  marks && new Map([...marks].flatMap(([token, { label = "", isOn = false, isQuiet, isAttacker }]): [string, SelectionMarker][] => (token.startsWith("unit:") ? [[token.slice("unit:".length), { badge: label, isSelected: isOn, press: { isQuiet, isAttacker } }]] : [])));

/** ステージの対象と、ブロックの相手。文でも出しているものを、線でも結ぶ */
export function tableLinks(requests: readonly ActionRequest[], relations?: BattleRelationMap): TableLink[] {
  const targets = requests.flatMap((req) =>
    (req.targets ?? []).flatMap((t): TableLink[] => {
      if (t?.type === "unit" && t.unitId) return [{ from: `req:${req.id}`, to: `unit:${t.unitId}`, kind: "target" }];
      if (t?.type === "request" && t.requestId) return [{ from: `req:${req.id}`, to: `req:${t.requestId}`, kind: "target" }];
      return [];
    })
  );
  const blocks = [...(relations?.values() ?? [])]
    .filter((info) => info.role === "blocker" && info.targetBadge && info.targetUnitId)
    .map((info): TableLink => ({ from: `unit:${info.unitId}`, to: `unit:${info.targetUnitId}`, kind: "block" }));
  return [...targets, ...blocks];
}

/**
 * デスクトップの盤面。実際の対戦のように、公式の配置図どおりにトランプを並べた卓。
 * 中身は一覧の盤面（PlayerBoard、StagePanel）と同じ ViewModel だけから描く。見えない札は、ここには来ない。
 */
export const TableBoard: React.FC<TableBoardProps> = ({
  top,
  bottom,
  hasTrumpZone = false,
  fitsPane = true,
  allPlayersFog = [],
  requests = [],
  waitingRequest,
  highlightedRequestId,
  unitSelectionMarkers,
  battleRelationMap,
  onUnitClick,
  anime,
  press,
}) => {
  const [opened, setOpened] = useState<OpenedDetail | null>(null);
  const close = () => setOpened(null);
  const links = useMemo(() => [...tableLinks(waitingRequest ? [...requests, waitingRequest] : requests, battleRelationMap), ...(press?.links ?? [])], [requests, waitingRequest, battleRelationMap, press?.links]);

  // 前に描いたことのあるユニット。最初の画面や視点の入れ替えでは動かさず、後から場に出たものだけを「置く」動きで見せる
  const seen = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    seen.current = new Set([...top.fieldUnits, ...bottom.fieldUnits].map((u) => u.unitId));
  });
  const isNewUnit = (unitId: string) => seen.current !== null && !seen.current.has(unitId);

  const pressMarkers = press && unitMarkersOf(press);
  const markers = pressMarkers ?? unitSelectionMarkers;
  const clickUnit = pressMarkers ? (unitId: string) => press!.onPress(`unit:${unitId}`) : onUnitClick;

  const side = (viewModel: PlayerBoardViewModel, isTop: boolean) => (
    <TableSide
      playerKey={viewModel.playerKey}
      viewModel={viewModel}
      isTop={isTop}
      hasTrumpZone={hasTrumpZone}
      allPlayersFog={allPlayersFog}
      markers={markers}
      battleRelationMap={battleRelationMap}
      onUnitClick={clickUnit}
      onOpen={setOpened}
      isNewUnit={isNewUnit}
      anime={anime}
      press={press}
    />
  );

  return (
    <>
      <div className={`bp-table ${fitsPane ? "" : "bp-table-tall"}`} data-testid="table-board">
        <PlayingCardDefs />
        <div className="bp-table-top">
          {side(top, true)}
          {side(bottom, false)}
          <TableStage requests={requests} waitingRequest={waitingRequest} highlightedRequestId={highlightedRequestId} battleRelationMap={battleRelationMap} viewerPlayerId={bottom.playerKey} anime={anime} press={press} />
          <TableArrows links={links} />
          {anime?.playing && <AnimeCutIn playing={anime.playing} bottomPlayer={bottom.playerKey} onSkip={anime.onSkip} onSkipAll={anime.onSkipAll} />}
          {press?.overlay(setOpened)}
        </div>
      </div>
      {opened && <OpenedWindow opened={opened} viewModel={opened.playerKey === top.playerKey ? top : bottom} allPlayersFog={allPlayersFog} battleRelationMap={battleRelationMap} onClose={close} />}
    </>
  );
};

/** 押した札の窓。中身は一覧の盤面と同じ部品 */
const OpenedWindow: React.FC<{
  opened: OpenedDetail;
  viewModel: PlayerBoardViewModel;
  allPlayersFog: readonly FogView[];
  battleRelationMap?: BattleRelationMap;
  onClose: () => void;
}> = ({ opened, viewModel, allPlayersFog, battleRelationMap, onClose }) => {
  switch (opened.kind) {
    case "grave":
      return <GraveModal viewModel={viewModel} onClose={onClose} />;
    case "pack":
      return viewModel.pack ? <PackModal playerName={viewModel.name} pack={viewModel.pack} onClose={onClose} /> : null;
    case "fog":
      return (
        <FogDetailPopover
          playerKey={viewModel.playerKey}
          playerName={viewModel.name}
          fogs={viewModel.fog}
          unitNumberMap={battleRelationMap}
          isViewer={viewModel.isViewer}
          onClose={onClose}
        />
      );
    case "trump": {
      const unit = viewModel.trumps?.find((u) => u.unitId === opened.unitId);
      return unit ? <TrumpDetail playerName={viewModel.name} trump={describeTrump(unit)} fogs={fogsOn(allPlayersFog, unit)} onClose={onClose} /> : null;
    }
    case "unit": {
      const unit = viewModel.fieldUnits.find((u) => u.unitId === opened.unitId);
      if (!unit) return null;
      const showCardDetails = viewModel.isViewer || unit.face !== "down";
      const { isBulwark, isDrive, isFaceDown, displaySize, bulwarkRank } = describeUnitAppearance(unit, showCardDetails);
      return (
        <UnitDetailModal
          isOpen
          onClose={onClose}
          unit={unit}
          unitDisplayName={getUnitDisplayName(unit, viewModel.fieldUnits as any)}
          isBulwark={isBulwark}
          isDrive={isDrive}
          displaySize={displaySize}
          bulwarkRank={bulwarkRank}
          showCardDetails={showCardDetails}
          isFaceDown={isFaceDown}
          fogs={fogsOn(allPlayersFog, unit)}
        />
      );
    }
  }
};
