import React, { useEffect, useRef, useState } from "react";
import { DecisionRequest } from "../../domain/decision/DecisionRequest";
import { DecisionResponse } from "../../domain/decision/DecisionResponse";
import { UnitView } from "../../domain/decision/PlayerObservation";
import { formatCardLabel } from "../../engine/regulation/PreGameCardSelection";
import { OPEN_TRUMP_STEP_ID } from "../../engine/session/setup/OpeningCoordinator";
import { SeatText } from "../anime/seat";
import { RichCardText } from "../common/RichCardText";

export interface SetupSelectionPanelProps {
  readonly request: DecisionRequest;
  readonly onSubmit: (response: DecisionResponse) => void;
  readonly onUndo?: () => void;
  readonly canUndo?: boolean;
  readonly disabled?: boolean;
}

interface StepTexts {
  readonly title: string;
  readonly guide: string;
  readonly note?: string;
  readonly submit: string;
}

/** 何を選ぶか（stepId）ごとの文。ここにないものは、下の共通の文で出す */
const STEP_TEXTS: Readonly<Record<string, StepTexts>> = {
  [OPEN_TRUMP_STEP_ID]: {
    title: "表にする切札の選択",
    guide: "伏せた切札から、表にするものを選んでください:",
    note: "選ばなかった切札は、伏せたままゲームが始まります。",
    submit: "この切札を表にする",
  },
};
const DEFAULT_TEXTS: StepTexts = { title: "始める前の選択", guide: "1つ選んでください:", submit: "これに決める" };

const nameOf = (seat: string) => (seat === "p1" ? "Player A" : "Player B");

/** 相手の、表向きのユニット。観測には見えるものしか入っていないので、伏せたものは数えも書きもしない */
const describeFaceUp = (units: readonly UnitView[]): string[] =>
  units
    .filter((unit) => unit.face === "up")
    .map((unit) => {
      const cards = (unit.cards ?? []).flatMap((c) => (c.visibility === "KNOWN" ? [formatCardLabel(c.suit, c.rank)] : []));
      return `${unit.kind}（${cards.join("・")}）`;
    });

/** ゲームが始まる前の準備で選ぶ画面（SETUP_SELECTION）。エクストラで、先攻から順に、表にする切札を選ぶ */
export const SetupSelectionPanel: React.FC<SetupSelectionPanelProps> = ({ request, onSubmit, onUndo, canUndo, disabled }) => {
  const { decisionId, stateVersion, playerId, source, observation, patterns, catalog } = request;
  const [selected, setSelected] = useState<number | null>(null);
  const submittedRef = useRef(false);
  useEffect(() => {
    setSelected(null);
    submittedRef.current = false;
  }, [decisionId]);

  const texts = (source.type === "SETUP_SELECTION" && STEP_TEXTS[source.stepId]) || DEFAULT_TEXTS;
  const isFirst = observation.turnPlayerId === playerId;
  const opponent = observation.players.find((p) => !p.isViewer);
  const shown = opponent ? [...describeFaceUp(opponent.field), ...describeFaceUp(opponent.trumps)] : [];

  const submit = () => {
    if (selected === null || disabled || submittedRef.current) return;
    submittedRef.current = true;
    onSubmit({ decisionId, stateVersion, selectedPatternRef: selected });
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (selected === null || e.key !== "Enter" || e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable)) return;
      // 「1つ戻る」などのボタンの上では、そのボタンを押したことにする
      if (target?.tagName === "BUTTON" && target.getAttribute("role") !== "radio") return;
      e.preventDefault();
      submit();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  return (
    <div
      data-testid="setup-selection-panel"
      className="flex flex-col max-h-full min-h-0 rounded border border-zinc-200 bg-white p-2 sm:p-2.5 text-zinc-950 shadow-sm font-sans"
    >
      <div className="sticky top-0 z-10 bg-white flex items-center justify-between border-b border-zinc-200 pb-1.5 mb-2 shrink-0">
        <div>
          <span className="inline-block rounded bg-zinc-950 text-white px-1.5 py-0.2 text-[10px] font-mono font-black tracking-wider">
            始める前・{isFirst ? "先攻" : "後攻"}
          </span>
          <h2 className="text-sm font-bold mt-0.5 tracking-wide">
            <SeatText text={`${nameOf(playerId)} の${texts.title}`} />
          </h2>
        </div>
        {onUndo && (
          <button
            onClick={onUndo}
            disabled={!canUndo}
            title={canUndo ? "直前の操作を取り消します" : "戻せる操作はありません"}
            aria-label="1つ前の判断に戻る"
            className="rounded border border-zinc-300 bg-white hover:bg-zinc-100 disabled:opacity-40 disabled:hover:bg-white px-2.5 py-1 text-xs font-mono font-bold text-zinc-700 transition active:scale-95 shadow-sm flex items-center gap-1 shrink-0"
          >
            <span>↶</span>
            <span>1つ戻る</span>
          </button>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto lg:max-h-[46vh] pr-1 space-y-2">
        <div data-testid="setup-selection-opponent" className="rounded border border-zinc-200 bg-zinc-50 p-2 text-xs leading-relaxed">
          {shown.length > 0 && opponent ? (
            <>
              <div className="font-bold"><SeatText text={`先攻の ${nameOf(opponent.playerId)} が表にしたもの`} /></div>
              {shown.map((text, index) => (
                <div key={index}>
                  <RichCardText text={text} />
                </div>
              ))}
            </>
          ) : (
            <div>先攻なので、先に選びます。後攻は、表にしたものを見てから選びます。</div>
          )}
        </div>

        <div className="text-xs font-bold text-zinc-600">{texts.guide}</div>
        <div className="grid grid-cols-1 gap-1.5" role="radiogroup" aria-label={texts.title}>
          {patterns.map((pattern, index) => {
            const isSelected = selected === index;
            const label = catalog.effectSelections[pattern.effectSelectionRef ?? -1]?.summary ?? `選択肢 ${index + 1}`;
            return (
              <button
                key={pattern.patternId}
                type="button"
                role="radio"
                aria-checked={isSelected}
                data-testid="setup-selection-option"
                onClick={() => setSelected(index)}
                className={`min-h-[44px] rounded border p-2 text-left text-sm font-bold transition flex items-center gap-2 ${
                  isSelected
                    ? "border-zinc-950 bg-zinc-950 text-white shadow ring-1 ring-zinc-950"
                    : "border-zinc-300 bg-white hover:border-zinc-500 hover:bg-zinc-50"
                }`}
              >
                <span
                  aria-hidden
                  className={`w-4 h-4 rounded-full border flex items-center justify-center text-[10px] ${
                    isSelected ? "bg-white border-zinc-900 text-zinc-950 font-black" : "border-zinc-400 text-transparent"
                  }`}
                >
                  ✓
                </span>
                <RichCardText text={label} />
              </button>
            );
          })}
        </div>
        {texts.note && <div className="text-xs text-zinc-500">{texts.note}</div>}
      </div>

      <div className="shrink-0 sticky bottom-0 z-10 bg-white pt-1.5 mt-1.5 border-t border-zinc-200">
        <button
          type="button"
          data-testid="setup-selection-submit"
          onClick={submit}
          disabled={selected === null || disabled}
          className="w-full min-h-[44px] rounded bg-zinc-950 hover:bg-zinc-800 active:scale-[0.99] disabled:opacity-40 disabled:hover:bg-zinc-950 text-white font-bold shadow transition text-sm"
        >
          {texts.submit}
        </button>
      </div>
    </div>
  );
};
