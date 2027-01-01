import React, { useState } from "react";
import type { FogView, UnitView } from "../../domain/decision/PlayerObservation";
import { getUnitDisplayName } from "../../engine/rules/characterUtils";
import { RichCardText } from "../common/RichCardText";
import type { UnitBattleDisplayInfo } from "../game/BattleRelationPresenter";
import { cardsText, fogCards, unitMarks } from "../game/TrumpPresenter";
import { describeUnitAppearance } from "../game/UnitPresenter";
import { PlayingCard } from "./PlayingCard";
import { CARD_HEIGHT, handPlacedTilt, stackStep, unitWidth } from "./tableLayout";
import { MarkLabel } from "./tablePress";
import type { SelectionMarker } from "./tableTypes";

export interface TableUnitProps {
  readonly unit: UnitView;
  readonly field: readonly UnitView[];
  readonly fogs: readonly FogView[];
  /** 伏せた札の中身を見てよいか（持ち主の画面） */
  readonly showCardDetails: boolean;
  readonly marker?: SelectionMarker;
  readonly battle?: UnitBattleDisplayInfo;
  readonly owner: string;
  /** 手で置いたような傾きの元。置き場所が変わらない間は、同じ傾きにする */
  readonly tiltName: string;
  /** 今、場に置かれたばかりか。描き始めの1回だけ見る */
  readonly isNew?: boolean;
  readonly onSelect?: () => void;
  readonly onOpen: () => void;
}

const byCard = (length: number): string => `calc(var(--card) * ${Number(length.toFixed(3))})`;

/** 選ぶ番号の印。番号のない切札は、選んだときの ✓ だけ */
export const SelectionBadge: React.FC<{ marker: SelectionMarker }> = ({ marker }) =>
  marker.press ? <MarkLabel mark={{ label: marker.badge }} /> : marker.badge || marker.isSelected ? (
    <span className={`bp-badge ${marker.isSelected ? "bp-badge-on" : ""}`} data-testid="table-selection-badge">{`${marker.badge}${marker.isSelected ? "✓" : ""}`}</span>
  ) : null;

/** 場のユニット。チャージは縦、ドライブは横、伏せた札は裏向きに置く */
export const TableUnit: React.FC<TableUnitProps> = ({ unit, field, fogs, showCardDetails, marker, battle, owner, tiltName, isNew = false, onSelect, onOpen }) => {
  const [animatesIn] = useState(isNew);
  const { isBulwark, isFaceDown, isHidden, displaySize, ...appearance } = describeUnitAppearance(unit, showCardDetails);
  const isAttacker = Boolean(marker?.press?.isAttacker);
  const isDrive = appearance.isDrive || isAttacker; // アタッカーは、ドライブして指定する
  const cards = unit.cards ?? [];
  const step = stackStep(cards.length);
  const spread = step * Math.max(0, cards.length - 1);
  const name = getUnitDisplayName(unit as any, field as any);
  const known = isHidden ? "" : cardsText(cards);
  const role = isAttacker ? "attacker" : battle?.role ?? unit.battle?.role;
  const marks = [...(unit.grantedLabels ?? []).map((label) => `<${label}>`), ...(isBulwark || isHidden ? [] : unitMarks(unit))];
  const isSelectable = Boolean(marker && onSelect);
  const title = isBulwark ? `防壁${battle?.bulwarkPosition ?? ""}` : name;
  const printedSize = cards.reduce((sum, c) => sum + ("value" in c ? c.value || 0 : 0), 0);
  const sizeChange = typeof displaySize === "number" && !isBulwark ? Math.sign(displaySize - printedSize) : 0;
  const act = isSelectable ? onSelect! : onOpen;
  // 3つからは札を省いて、兵士の札の数字を隠さない。札はフォグの置き場所と「詳細」に出る
  const showsFogCards = fogs.length < 3;
  const chips = fogs.flatMap((f) => {
    const amount: number | undefined = f.bindings?.amount;
    return amount === undefined ? [] : [{ isUp: amount >= 0, text: `${amount >= 0 ? "↑" : "↓"}${Math.abs(amount)}`, card: cardsText(fogCards(f)) }];
  });
  const roleText = role === "attacker" ? "アタック" : role === "blocker" ? `ブロック${battle?.targetHumanLabel ? ` → ${battle.targetHumanLabel}` : ""}` : "";

  return (
    <div
      role="button"
      tabIndex={0}
      data-testid={`unit-card-${unit.unitId}`}
      data-anchor={`unit:${unit.unitId}`}
      data-state={isDrive ? "drive" : "charge"}
      aria-label={[title, known, isBulwark ? "" : `サイズ${isHidden ? "?" : displaySize}`, isDrive ? "ドライブ状態" : "チャージ状態", ...chips.map((c) => `${c.text} ${c.card}`), ...marks, roleText, marker?.press && marker.badge].filter(Boolean).join(" ")}
      aria-pressed={isSelectable ? marker!.isSelected : undefined}
      className={`bp-unit ${animatesIn ? "bp-new" : ""} ${isSelectable && !marker!.press?.isQuiet ? `bp-selectable${marker!.press ? " bp-lit" : ""}` : ""} ${marker?.isSelected ? "bp-selected" : ""} ${role ? `bp-role-${role}` : ""}`}
      style={{ width: byCard(unitWidth(cards.length, isDrive)), height: byCard(CARD_HEIGHT) }}
      onClick={(e) => {
        e.currentTarget.blur(); // 押した札にフォーカスを残さない。残すと、次の Enter（決定）が、この札を押したことになる
        act();
      }}
      onKeyDown={(e) => {
        // 選んでいる間の Enter は、画面の「Enter = 決定」に渡す。選ぶのは Space
        if (e.key !== " " && (e.key !== "Enter" || isSelectable)) return;
        e.preventDefault();
        e.stopPropagation();
        act();
      }}
    >
      <div
        className="bp-unit-cards"
        data-testid="unit-card-visual-slot"
        style={{ width: byCard(1 + spread), height: byCard(CARD_HEIGHT), transform: `translate(-50%, -50%) rotate(${((isDrive ? 90 : 0) + handPlacedTilt(tiltName)).toFixed(2)}deg)` }}
      >
        {/* cards[0] がキーカード。いちばん手前に置き、2枚目からは後ろから角の数字を出す */}
        {cards.map((card, i) => {
          const place: React.CSSProperties = { left: byCard(spread - step * i), top: byCard(-0.05 * i), zIndex: cards.length - i };
          if (!isFaceDown || isHidden) return <PlayingCard key={i} card={isHidden ? undefined : card} owner={owner} style={place} />;
          return (
            <div key={i} className="bp-peek" style={place}>
              <PlayingCard faceDown owner={owner} />
              <PlayingCard card={card} owner={owner} className="bp-peek-face" />
            </div>
          );
        })}
      </div>

      {marker && <SelectionBadge marker={marker} />}

      {roleText && (
        <div className="bp-label bp-role">
          <span className="bp-tag bp-tag-role"><RichCardText text={roleText} /></span>
        </div>
      )}

      <div className="bp-label bp-caption" style={{ bottom: byCard(isDrive ? 0.08 : -0.12) }}>
        {marks.length > 0 && (
          <span className="bp-tags" data-testid="unit-granted-labels">
            {marks.map((mark) => <span key={mark} className="bp-tag bp-tag-mark">{mark}</span>)}
          </span>
        )}
        {chips.length > 0 && (
          <span className="bp-tags bp-chips">
            {chips.map((c, i) => (
              <span key={i} data-testid="fog-chip" className={`bp-tag ${c.isUp ? "bp-up" : "bp-down"}`}>{c.text}{showsFogCards && c.card && <span className="bp-tag-card"><RichCardText text={c.card} /></span>}</span>
            ))}
          </span>
        )}
        <span className="bp-tag">
          <span>{title}</span>
          {isBulwark ? known && <span className="bp-tag-card"><RichCardText text={known} /></span> : <b className={sizeChange > 0 ? "bp-up" : sizeChange < 0 ? "bp-down" : ""}>{isHidden ? "?" : displaySize}</b>}
        </span>
        {isSelectable && cards.length > 1 && !isHidden && (
          <button type="button" className="bp-tag bp-tag-button" data-testid="multi-card-detail-button" onKeyDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onOpen(); }}>
            詳細
          </button>
        )}
      </div>
    </div>
  );
};
