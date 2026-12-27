import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { PixelSprite } from "./PixelSprite";
import { SpriteKind, spriteKindOf, SpriteUnit } from "./sprites";

interface CardFace {
  readonly suit?: string;
  readonly rank?: string | number;
}

export interface StandingUnit extends SpriteUnit {
  readonly unitId: string;
  readonly owner: string;
  readonly cards?: readonly CardFace[];
}

interface Spot {
  readonly x: number;
  readonly y: number;
  readonly kind: SpriteKind;
  readonly owner: string;
  readonly cards: readonly CardFace[];
}

const FADE_MS = 1000;

/** 見えている墓地に、そのユニットの札があるか。手札やライフへ戻ったものと、見えない墓地では false */
export function isInGrave(cards: readonly CardFace[], grave: readonly CardFace[]): boolean {
  return cards.length > 0 && cards.every((c) => c.suit !== undefined && grave.some((g) => g.suit === c.suit && String(g.rank) === String(c.rank)));
}

/** 前にいて、今はいないユニットの場所 */
export function goneSpots(before: ReadonlyMap<string, Spot>, now: ReadonlySet<string>): Spot[] {
  return [...before].filter(([unitId]) => !now.has(unitId)).map(([, spot]) => spot);
}

/**
 * 場を離れたユニットのキャラクターを消す。墓地に置かれたと画面で分かるものは墓地へ飛ばし、ほかは、いた所で消す。
 * units には、相手が伏せたユニットを入れない。その ID は並びの番号で、1つ離れると後ろがずれるので、どれが離れたのかは分からない。
 * epoch が変わったとき（1つ戻した、見る人が替わった）は、消えた演出を出さない。
 */
export const LeavingSprites: React.FC<{
  units: readonly StandingUnit[];
  /** 席ごとの、画面に見えている墓地の札 */
  graves: Readonly<Record<string, readonly CardFace[]>>;
  epoch: string;
}> = ({ units, graves, epoch }) => {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef<{ epoch: string; spots: Map<string, Spot>; graves: Readonly<Record<string, readonly CardFace[]>> } | null>(null);
  const [gone, setGone] = useState<{ readonly key: number; readonly spots: readonly (Spot & { readonly toGrave?: { readonly x: number; readonly y: number } })[] }>({ key: 0, spots: [] });

  useLayoutEffect(() => {
    const table = ref.current?.parentElement;
    if (!ref.current || !table) return;
    const origin = ref.current.getBoundingClientRect();
    const centerOf = (e: Element | null | undefined) => {
      const r = e?.getBoundingClientRect();
      return r && { x: r.x + r.width / 2 - origin.x, y: r.y + r.height / 2 - origin.y };
    };
    const places = new Map([...table.querySelectorAll<HTMLElement>("[data-anchor^='unit:']")].map((e) => [e.dataset.anchor!.slice(5), e]));
    const spots = new Map<string, Spot>();
    for (const unit of units) {
      const center = centerOf(places.get(unit.unitId));
      if (center) spots.set(unit.unitId, { ...center, kind: spriteKindOf(unit), owner: unit.owner, cards: unit.cards ?? [] });
    }
    const left = (last.current?.epoch === epoch ? goneSpots(last.current.spots, new Set(units.map((u) => u.unitId))) : []).map((spot) => {
      // 前から墓地に見えている札は、数えない。Joker は2枚あるので、手札に戻ったのに、もう1枚を見て墓地へ飛ばさないように
      const isBuried = isInGrave(spot.cards, graves[spot.owner] ?? []) && !isInGrave(spot.cards, last.current?.graves[spot.owner] ?? []);
      const grave = isBuried ? centerOf(table.querySelector(`[data-testid="table-grave-${spot.owner}"]`)) : undefined;
      return { ...spot, ...(grave && { toGrave: { x: grave.x - spot.x, y: grave.y - spot.y } }) };
    });
    if (left.length > 0) setGone((prev) => ({ key: prev.key + 1, spots: left }));
    else if (last.current && last.current.epoch !== epoch) setGone((prev) => (prev.spots.length > 0 ? { key: prev.key + 1, spots: [] } : prev));
    last.current = { epoch, spots, graves };
  });

  useEffect(() => {
    if (gone.spots.length === 0) return;
    const timer = setTimeout(() => setGone((prev) => ({ key: prev.key, spots: [] })), FADE_MS);
    return () => clearTimeout(timer);
  }, [gone]);

  return (
    <div ref={ref} className="bp-leaving" aria-hidden="true">
      {gone.spots.map((spot, i) => (
        <span
          key={`${gone.key}-${i}`}
          className={`bp-leaving-sprite ${spot.toGrave ? "bp-leaving-to-grave" : ""}`}
          style={{ left: spot.x, top: spot.y, ...(spot.toGrave && { "--to-x": `${spot.toGrave.x}px`, "--to-y": `${spot.toGrave.y}px` }) } as React.CSSProperties}
        >
          <PixelSprite kind={spot.kind} pose="stand" owner={spot.owner} />
        </span>
      ))}
    </div>
  );
};
