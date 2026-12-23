import React, { useState } from "react";
import type { DecisionRequest } from "../../domain/decision/DecisionRequest";
import type { CardView as CardInfo } from "../../domain/decision/PlayerObservation";
import { formatCardDisplay, formatOfficialSuitSymbol, isJokerCard } from "../../engine/rules/cardUtils";
import { CardView } from "../game/CardView";

type KnownCard = Extract<CardInfo, { visibility: "KNOWN" }>;

/** 選べる札の組の1つ。ref は、エンジンに渡す答え（またはコスト）の番号。cardIds が空なら「選ばない」 */
export interface HandCardOption {
  readonly ref: number;
  readonly cardIds: readonly string[];
}

const nameOf = (card: KnownCard): string => (isJokerCard(card) ? "★J" : formatCardDisplay(card).replace(/[♡♢]/g, (suit) => formatOfficialSuitSymbol(suit)));
const isSameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));

/**
 * 組の一覧（9枚から2枚なら36行）の代わりに、手札から1枚ずつ選べるか。
 * どの組も自分の手札だけで、同じ枚数（2枚以上。ほかに「選ばない」があってもよい）のときだけ。選べる札を、手札の順で返す。
 */
export function findPickableHand(request: Readonly<DecisionRequest>, options: readonly HandCardOption[]): readonly KnownCard[] | undefined {
  const sizes = new Set(options.map((o) => o.cardIds.length).filter((n) => n > 0));
  if (options.length < 2 || sizes.size !== 1 || [...sizes][0] < 2) return undefined;
  const hand = (request.observation?.players?.find((p) => p.playerId === request.playerId)?.handCards ?? []).filter((c): c is KnownCard => c.visibility === "KNOWN");
  const ids = new Set(options.flatMap((o) => o.cardIds));
  const cards = hand.filter((c) => ids.has(c.cardInstanceId));
  return cards.length === ids.size ? cards : undefined;
}

export interface HandCardPickerProps {
  readonly cards: readonly KnownCard[];
  readonly options: readonly HandCardOption[];
  readonly selectedRef: number | null;
  /** 枚数がそろったら、その組の番号。そろうまでは null */
  readonly onChange: (ref: number | null) => void;
}

export const HandCardPicker: React.FC<HandCardPickerProps> = ({ cards, options, selectedRef, onChange }) => {
  const [picked, setPicked] = useState<readonly string[]>(() => options.find((o) => o.ref === selectedRef)?.cardIds ?? []);
  const none = options.find((o) => o.cardIds.length === 0);
  const count = Math.max(...options.map((o) => o.cardIds.length));
  const isNone = none !== undefined && selectedRef === none.ref;

  const change = (next: readonly string[]) => {
    setPicked(next);
    onChange(next.length > 0 ? options.find((o) => isSameSet(o.cardIds, next))?.ref ?? null : null);
  };
  /** まだ足せる札だけ押せる（選んだ札と一緒に入っている組がある） */
  const canAdd = (id: string) => options.some((o) => o.cardIds.includes(id) && picked.every((p) => o.cardIds.includes(p)));

  return (
    <div className="space-y-1.5" data-testid="hand-card-picker">
      <div className="text-[11px] font-mono font-bold text-zinc-700 flex items-center justify-between gap-2" data-testid="hand-pick-count">
        <span>手札をタップして選びます。もう一度タップすると外れます。</span>
        <span className="shrink-0 text-zinc-950">{`${picked.length} / ${count}枚`}</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {cards.map((card) => {
          const id = card.cardInstanceId;
          const isPicked = picked.includes(id);
          return (
            <button
              key={id}
              type="button"
              data-testid={`hand-pick-card-${id}`}
              aria-label={nameOf(card)}
              aria-pressed={isPicked}
              disabled={!isPicked && !canAdd(id)}
              onClick={() => change(isPicked ? picked.filter((p) => p !== id) : [...picked, id])}
              className={`relative min-w-[44px] min-h-[44px] flex items-center justify-center rounded border p-1 transition active:scale-95 disabled:opacity-40 ${
                isPicked ? "border-zinc-950 bg-zinc-950 ring-1 ring-zinc-950 shadow" : "border-zinc-300 bg-white hover:border-zinc-500"
              }`}
            >
              <CardView card={card} size="md" />
              {isPicked && <span className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-zinc-950 text-white border border-white text-[10px] font-black flex items-center justify-center">✓</span>}
            </button>
          );
        })}
      </div>
      {none && (
        <button
          type="button"
          aria-pressed={isNone}
          onClick={() => { setPicked([]); onChange(none.ref); }}
          className={`rounded border px-3 min-h-[44px] text-xs font-mono font-bold transition ${isNone ? "border-zinc-950 bg-zinc-950 text-white" : "border-zinc-300 bg-white text-zinc-900 hover:border-zinc-500"}`}
        >
          選ばない
        </button>
      )}
    </div>
  );
};
