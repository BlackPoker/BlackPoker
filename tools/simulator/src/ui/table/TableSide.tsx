import React from "react";
import type { FogView, UnitView } from "../../domain/decision/PlayerObservation";
import { FOG_GROUP_TARGETS } from "../../domain/rules/FogTargets";
import { SeatTag, seatWord, useSeatViewer, useSeatWords } from "../anime/seat";
import { RichCardText } from "../common/RichCardText";
import type { PlayerBoardViewModel } from "../game/PlayerObservationPresenter";
import { cardsText, describeFog, describeTrump, fogCards } from "../game/TrumpPresenter";
import { trumpLabel } from "../game/TrumpZone";
import { isBulwarkUnit } from "../game/UnitPresenter";
import { graveTopLabel } from "../game/ZoneModals";
import { cardName, PlayingCard } from "./PlayingCard";
import { fanCards, fogAngle, fogStep, handPlacedTilt, handRoom, PACK, pileLayers, RARE, rowScale, rowWidth, sideRooms, TABLE_WIDTH, TRUMP_PEEK, TRUMP_STEP, unitWidth } from "./tableLayout";
import { BULWARKS, FIELD, MarkLabel, markClass, PACK_TOKEN, PressMark, pressProps, PressZone, RARE_TOKEN, TablePress } from "./tablePress";
import { BattleRelationMap, fogsOn, OpenDetail, SelectionMarkers } from "./tableTypes";
import { SelectionBadge, TableUnit } from "./TableUnit";

export interface TableSideProps {
  readonly playerKey: string;
  readonly viewModel: PlayerBoardViewModel;
  readonly isTop: boolean;
  readonly hasTrumpZone: boolean;
  readonly allPlayersFog: readonly FogView[];
  readonly markers?: SelectionMarkers;
  readonly battleRelationMap?: BattleRelationMap;
  readonly onUnitClick?: (unitId: string) => void;
  readonly onOpen: OpenDetail;
  /** 直前まで場になかったユニットか */
  readonly isNewUnit: (unitId: string) => boolean;
  /** アニメーションモード。viewer は、画面を見ている人 */
  readonly anime?: { readonly viewer?: string };
  /** 「カードを押して遊ぶ」 */
  readonly press?: TablePress;
}

const len = (length: number): string => `calc(var(--c) * ${Number(length.toFixed(3))})`;

/** 卓の真ん中の線から、兵士の列（とライフ）、防壁の列（と墓地）の上まで */
const SOLDIER_TOP = 0.82;
const BULWARK_TOP = 2.46;

const Label: React.FC<{ children: React.ReactNode; className?: string; style?: React.CSSProperties }> = ({ children, className = "", style }) => (
  <div className={`bp-label ${className}`} style={style}>
    <span className="bp-tag">{children}</span>
  </div>
);

/** 山札の厚み。下の札のふちを影で重ねる */
const pileShadow = (layers: number): string =>
  Array.from({ length: layers }, (_, i) => `${len(0.008 * (i + 1))} ${len(0.012 * (i + 1))} 0 ${i % 2 === 0 ? "#cfc8ba" : "#8d8577"}`)
    .concat(`${len(0.05)} ${len(0.09)} ${len(0.12)} rgba(0,0,0,.55)`)
    .join(", ");

/** 札の束（ライフ、墓地、パック）。0枚なら、置く場所の枠だけ */
const Pile: React.FC<{ count: number | undefined; card?: any; owner: string; name: string }> = ({ count, card, owner, name }) =>
  count === 0 ? (
    <div className="bp-empty">{name}</div>
  ) : (
    <PlayingCard card={card} faceDown={!card} owner={owner} style={{ boxShadow: pileShadow(pileLayers(count)) }} />
  );

/** 卓の片側。自分側の向きで組み立て、相手側は全体を180度回す（公式の配置図と同じ） */
export const TableSide: React.FC<TableSideProps> = ({ playerKey, viewModel, isTop, hasTrumpZone, allPlayersFog, markers, battleRelationMap, onUnitClick, onOpen, isNewUnit, anime, press }) => {
  const seatViewer = useSeatViewer();
  const viewer = anime?.viewer ?? seatViewer;
  const say = useSeatWords();
  const { fieldUnits, isViewer, handCount, handCards, pack, rareCount = 0 } = viewModel;
  const fog: readonly FogView[] = viewModel.fog ?? [];
  const trumps = viewModel.trumps ?? [];
  const showsTrumpZone = hasTrumpZone || trumps.length > 0;
  const soldiers = (fieldUnits as readonly UnitView[]).filter((u) => !isBulwarkUnit(u));
  const bulwarks = (fieldUnits as readonly UnitView[]).filter(isBulwarkUnit);
  const widthOf = (units: readonly UnitView[]) => rowWidth(units.map((u) => unitWidth(u.cards?.length ?? 1, u.state === "drive" || Boolean(markers?.get(u.unitId)?.press?.isAttacker))));
  const rooms = sideRooms({ hasTrumpZone: showsTrumpZone, hasPack: Boolean(pack), fogCount: fog.length });
  const soldierWidth = Math.min(widthOf(soldiers), rooms.soldiers);
  const bulwarkWidth = Math.min(widthOf(bulwarks), rooms.bulwarks);
  const fan = fanCards(handCount, handRoom(bulwarkWidth, rooms.fieldRight));
  const rareCard = viewModel.canViewRareCards ? viewModel.rareCards?.[0] : undefined;
  const graveTop = graveTopLabel(viewModel);
  // 開封したパックは裏返すので、一番下だった札が上に見える。始めに混ぜてあるので、どの札になるかは運しだい。未開封のパックと相手のパックは、中身が届かないので、裏のまま
  const packTop = pack?.cards[pack.cards.length - 1];
  // 場の枠は、フォグの枠の右まで。ユニットが増えたら、並んだ分だけ左へ広げる
  const zoneLeft = Math.min(rooms.fogLeft + 1.35, TABLE_WIDTH - rooms.fieldRight - Math.max(soldierWidth, bulwarkWidth) - 0.12);
  const showsFogZone = fog.length > 0 || zoneLeft >= rooms.fogLeft + 1.25;
  // フォグの名前は、兵士の名札に重ならない幅で折り返す
  const fogNameRoom = TABLE_WIDTH - rooms.fieldRight - soldierWidth - rooms.fogLeft - 0.2;

  /** 相手の伏せたユニットの ID は、場の中の番号だけ。前のユニットが離れるとずれるので、同じユニットかは分からない */
  const isAnonymous = (unit: UnitView) => !isViewer && unit.face === "down";

  const row = (units: readonly UnitView[], top: number, room: number, testId: string) => (
    <div className="bp-row" data-testid={testId} style={{ right: len(rooms.fieldRight), top: len(top), "--card": len(rowScale(widthOf(units), room)) } as React.CSSProperties}>
      {units.map((unit, i) => (
        <TableUnit
          key={unit.unitId}
          unit={unit}
          field={fieldUnits}
          fogs={fogsOn(allPlayersFog, unit)}
          showCardDetails={isViewer || unit.face !== "down"}
          marker={markers?.get(unit.unitId)}
          battle={battleRelationMap?.get(unit.unitId)}
          owner={playerKey}
          isNew={!isAnonymous(unit) && isNewUnit(unit.unitId)}
          tiltName={isAnonymous(unit) ? `${testId}${i}` : unit.unitId}
          onSelect={onUnitClick ? () => onUnitClick(unit.unitId) : undefined}
          onOpen={() => onOpen({ kind: "unit", playerKey, unitId: unit.unitId })}
        />
      ))}
    </div>
  );

  /** フォグの札と、名札に出すこと。フォースのように対象を取らないものは、傾けない（公式ルール「フォグの置き方」） */
  const fogs = fog.map((f, i) => {
    const { target, amount } = f.bindings ?? {};
    const isOwn = [...fieldUnits, ...trumps].some((u) => u.unitId === target);
    // 「自分の兵士全て」の自分は、フォグの持ち主。相手のフォグでは、持ち主の名前で書く（FogDetailPopover と同じ）
    const groupName = FOG_GROUP_TARGETS.get(target)?.replace(/^自分の/, isViewer ? "自分の" : say(`${viewModel.name} の`));
    return {
      key: f.fogId || i,
      cards: fogCards(f),
      owner: f.ownerPlayerId ?? playerKey,
      side: !target || groupName ? "none" as const : isOwn ? "own" as const : "opponent" as const,
      name: describeFog(f)?.name ?? (amount === undefined ? "フォグ" : amount > 0 ? "アップ" : "ダウン"),
      amount: amount === undefined ? "" : `${amount >= 0 ? "↑" : "↓"}${Math.abs(amount)}`,
      targetName: groupName ?? battleRelationMap?.get(target)?.targetLabel ?? battleRelationMap?.get(target)?.humanLabel ?? "",
    };
  });

  /** 手前の人だけが押す所（パック、レアカード） */
  const ownMark = (token: string): PressMark | undefined => (isTop ? undefined : press?.marks?.get(token));
  const lifeMark = press?.marks?.get(`player:${playerKey}`);
  /** 札を置く所。並んでいる札のすぐ左に、空いている幅だけ */
  const zoneStyle = (rowRight: number, top: number, left: number): React.CSSProperties => {
    const right = rooms.fieldRight + rowRight + (rowRight > 0 ? 0.14 : 0);
    return { right: len(right), top: len(top), width: len(Math.min(2.4, Math.max(1.3, TABLE_WIDTH - right - left))) };
  };
  const handRight = 0.62 + (fan[fan.length - 1]?.x ?? 0) + 1;

  return (
    <section
      data-testid={`player-board-${playerKey}`}
      aria-label={say(`${viewModel.name} の場`)}
      className={`bp-side ${isTop ? "bp-side-top" : "bp-side-bottom"} ${viewModel.isChancePlayer ? "bp-side-chance" : ""}`}
    >
      {/* 場とフォグの枠（公式の配置図の点線） */}
      <div className="bp-zone" style={{ left: len(zoneLeft), right: len(rooms.fieldRight - 0.12), top: len(SOLDIER_TOP - 0.14), bottom: len(0.3) }}><span>場</span></div>
      {showsFogZone && <div className="bp-zone" style={{ left: len(rooms.fogLeft), width: len(1.25), top: len(SOLDIER_TOP - 0.14), height: len(1.65) }}><span>フォグ</span></div>}

      {/* 切札。横向きでライフの下に差し込み、端を場の側に出す。ボタンは、下の札とライフに隠れない、見えている所だけ */}
      <div data-testid={`player-board-trumps-${playerKey}`}>
        {trumps.map((unit, i) => {
          const trump = describeTrump(unit);
          const marker = markers?.get(unit.unitId);
          const isSelectable = Boolean(marker && onUnitClick);
          const chips = fogsOn(allPlayersFog, unit);
          const isCovered = i < trumps.length - 1;
          return (
            <button
              key={i}
              type="button"
              data-testid={`trump-card-${i}`}
              data-anchor={`unit:${unit.unitId}`}
              data-face={trump.isFaceUp ? "up" : "down"}
              aria-label={trumpLabel(trump)}
              className={`bp-spot bp-trump ${isSelectable && !marker!.press?.isQuiet ? "bp-selectable" : ""} ${marker?.isSelected ? "bp-selected" : ""}`}
              style={{ right: len(1.15), top: len(SOLDIER_TOP + i * TRUMP_STEP), width: len(TRUMP_PEEK), height: len(isCovered ? TRUMP_STEP : 1), zIndex: i + 1 }} // 名前が、隣の兵士の札に隠れないように、場の札より上
              onClick={() => (isSelectable ? onUnitClick!(unit.unitId) : onOpen({ kind: "trump", playerKey, unitId: unit.unitId }))}
            >
              <PlayingCard card={trump.isFaceUp ? trump.cards[0] : undefined} owner={playerKey} />
              {marker && <SelectionBadge marker={marker} />}
              <span className={`bp-label bp-trump-name ${isCovered ? "bp-trump-name-up" : ""}`}>
                {trump.isFaceUp ? (
                  <span className="bp-tag">{trump.name} <span className="bp-tag-card"><RichCardText text={trump.cardText} /></span></span>
                ) : (
                  <>
                    <span className="bp-tag">{trump.cardText ? <>伏 <span className="bp-tag-card"><RichCardText text={trump.cardText} /></span></> : "裏切札"}</span>
                    {trump.faceUpName && <span className="bp-tag bp-tag-small">表なら {trump.faceUpName}</span>}
                  </>
                )}
                {chips.map((f, n) => <span key={n} data-testid="trump-fog" className="bp-tag bp-tag-mark">{describeFog(f)?.name ?? "フォグ"} <RichCardText text={cardsText(fogCards(f))} /></span>)}
              </span>
            </button>
          );
        })}
      </div>

      <div className={`bp-spot bp-life ${markClass(lifeMark)}`.trim()} style={{ right: len(0.15), top: len(SOLDIER_TOP) }} {...pressProps(press, `player:${playerKey}`, say(`${viewModel.name} のライフ`))}>
        <MarkLabel mark={lifeMark} />
        <Pile count={viewModel.lifeCount} owner={playerKey} name="ライフ" />
        <Label className="bp-pile-name bp-edge-name">ライフ <b>{viewModel.lifeDisplay}</b></Label>
      </div>

      <button type="button" className="bp-spot bp-grave" data-testid={`table-grave-${playerKey}`} aria-label={say(`${viewModel.name} の墓地${viewModel.graveCount === undefined ? "" : ` ${viewModel.graveCount}枚`}`)} style={{ right: len(0.15), top: len(BULWARK_TOP) }} onClick={() => onOpen({ kind: "grave", playerKey })}>
        <div style={{ transform: `rotate(${handPlacedTilt(`${playerKey}${viewModel.graveCount}`).toFixed(2)}deg)` }}>
          <Pile count={viewModel.graveCount} card={viewModel.graveTopCard} owner={playerKey} name="墓地" />
        </div>
        <Label className="bp-pile-name bp-edge-name">墓地 {viewModel.graveCount !== undefined && <b>{viewModel.graveCount}</b>}{graveTop && <span className="bp-tag-card"><RichCardText text={graveTop} /></span>}</Label>
      </button>

      <div data-testid="player-board-field-section">
        {row(soldiers, SOLDIER_TOP, rooms.soldiers, "player-board-soldier-row")}
        {row(bulwarks, BULWARK_TOP, rooms.bulwarks, "player-board-bulwark-row")}
      </div>
      {!isTop && <PressZone press={press} token={FIELD} style={zoneStyle(soldierWidth, SOLDIER_TOP + 0.04, rooms.fogLeft)} />}
      {!isTop && <PressZone press={press} token={BULWARKS} style={zoneStyle(bulwarkWidth, BULWARK_TOP + 0.04, handRight)} />}

      {/* フォグ。札は重ねてずらし、名前は重ならないように、1つずつ縦に並べる */}
      {fogs.length > 0 && (
        <button
          type="button"
          className="bp-spot bp-fog"
          data-testid={`table-fog-${playerKey}`}
          aria-label={say(`${viewModel.name} のフォグ ${fogs.map((f) => `${f.name} ${f.amount} ${cardsText(f.cards)}${f.targetName && ` → ${f.targetName}`}`).join("、")}`)}
          style={{ left: len(rooms.fogLeft + 0.25), top: len(SOLDIER_TOP + 0.15) }}
          onClick={() => onOpen({ kind: "fog", playerKey })}
        >
          {fogs.map((f, i) => (
            <div key={f.key} className="bp-fog-cards" style={{ left: len(i * fogStep(fogs.length)), top: len((i % 2) * 0.1), transform: `rotate(${fogAngle(f.side)}deg)` }}>
              {f.cards.map((card, n) => (
                <PlayingCard key={n} card={card} owner={f.owner} style={{ left: `calc(var(--card) * ${0.27 * n})`, zIndex: f.cards.length - n }} />
              ))}
            </div>
          ))}
          <span className="bp-label bp-fog-names" style={{ maxWidth: len(fogNameRoom) }}>
            {fogs.map((f) => (
              <span key={f.key} className="bp-tag">
                {f.name}
                {f.amount && <b className={f.amount.startsWith("↓") ? "bp-down" : "bp-up"}>{f.amount}</b>}
                <span className="bp-tag-card"><RichCardText text={cardsText(f.cards)} /></span>
                {f.targetName && <span className="bp-fog-target">→ <RichCardText text={f.targetName} /></span>}
              </span>
            ))}
          </span>
        </button>
      )}

      {rareCount > 0 && (
        <div className={`bp-spot bp-rare ${markClass(ownMark(RARE_TOKEN))}`.trim()} aria-label={`レアカード ${rareCount}枚`} style={{ left: len(RARE.left), top: len(RARE.top) }} {...(ownMark(RARE_TOKEN) && pressProps(press, RARE_TOKEN, `レアカード ${rareCount}枚`))}>
          <div style={{ transform: `rotate(${RARE.angle}deg)` }}>
            {rareCard ? (
              <div className="bp-peek">
                <PlayingCard faceDown owner={playerKey} />
                <PlayingCard card={rareCard} owner={playerKey} className="bp-peek-face" />
              </div>
            ) : (
              <PlayingCard faceDown owner={playerKey} />
            )}
          </div>
          <Label className="bp-rare-name">レア {rareCard ? <span className="bp-tag-card"><RichCardText text={cardsText([rareCard])} /></span> : <b>{rareCount}</b>}</Label>
        </div>
      )}

      {pack && (
        <button type="button" className={`bp-spot bp-pack ${markClass(ownMark(PACK_TOKEN))}`.trim()} data-anchor={ownMark(PACK_TOKEN) && PACK_TOKEN} aria-label={say(`${viewModel.name} のパック ${pack.count}枚 ${pack.opened ? "開封済" : "未開封"}${packTop ? ` 一番上は ${cardName(packTop)}` : ""}`)} style={{ left: len(PACK.left), top: len(PACK.top) }} onClick={() => (ownMark(PACK_TOKEN) ? press!.onPress(PACK_TOKEN) : onOpen({ kind: "pack", playerKey }))}>
          <div style={{ transform: `rotate(${PACK.angle}deg)` }}>
            <Pile count={pack.count} card={packTop} owner={playerKey} name="パック" />
          </div>
          <Label className={`bp-pack-name ${packTop ? "bp-pack-name-low" : ""}`.trim()}>パック <b>{pack.count}</b> {pack.opened ? "開封済" : "未開封"}</Label>
        </button>
      )}

      {/* 手札。自分の手札は表、相手の手札は裏向きで枚数だけ */}
      <div className="bp-hand" data-testid={isViewer ? "player-board-hand-section" : `table-hand-back-${playerKey}`} aria-label={`手札 ${handCount}枚`}>
        {fan.map(({ x, y, angle }, i) => {
          const card = isViewer ? handCards[i] : undefined;
          const token = `card:${card?.cardInstanceId}`;
          return (
            <div key={card?.cardInstanceId ?? i} className={`bp-hand-card ${markClass(ownMark(token))}`.trim()} {...(ownMark(token) && pressProps(press, token, `手札 ${cardsText([card])}`))} style={{ left: len(x), top: len(y), transform: `rotate(${angle.toFixed(2)}deg)` }}>
              <PlayingCard card={card} faceDown={!card || Boolean(card.faceDown)} owner={playerKey} />
            </div>
          );
        })}
        <Label className="bp-hand-name">手札 <b>{handCount}</b></Label>
      </div>

      <div className={`bp-label bp-plate ${viewer ? "bp-plate-seated" : ""}`.trim()} data-testid="player-board-header">
        {(anime || viewer) && <SeatTag playerKey={playerKey}>{seatWord(playerKey, viewModel.name, viewer)}</SeatTag>}
        {(!anime || viewer) && <span className="bp-plate-name">{viewModel.name}</span>}
        <span className="bp-plate-key">{playerKey.toUpperCase()}</span>
        {viewModel.openingOrder && <span className="bp-plate-mark">{viewModel.openingOrder}</span>}
        {viewModel.isTurnPlayer && <span className="bp-plate-mark">TURN</span>}
        {viewModel.isChancePlayer && <span className="bp-plate-mark bp-plate-chance">CHANCE</span>}
        {viewModel.isFocusPlayer && <span className="bp-plate-mark bp-plate-focus">FOCUS</span>}
      </div>
    </section>
  );
};
