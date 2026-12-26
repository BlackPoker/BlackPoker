import React, { useMemo, useState } from "react";
import { PlaytestMatchMode } from "../../engine/playtest/PlaytestSeatController";
import {
  CardOccurrenceSelection,
  SimulatorDeckProfile,
} from "../../engine/regulation/SimulatorDeckProfileResolver";
import {
  enumerateCandidates,
  getSelectionKey,
  PreGameCardCandidate,
  toSelection,
} from "../../engine/regulation/PreGameCardSelection";
import {
  getPreGameCardKinds,
  PreGameSelectionField,
  SelectionsBySeat,
} from "../../engine/regulation/PreGameCardKinds";
import { formatOfficialSuitSymbol, isRedSuit } from "../../engine/rules/cardUtils";
import { PRE_GAME_CARD_PANELS } from "./preGameCardPanels";
import { PreGameCardSetup, PreGameCardSetupEntry, usePreGameCardSetup } from "./usePreGameCardSetup";

/** ほかの所で先に選んだ札。ここでは選べない */
interface ExcludedSelections {
  readonly label: string;
  readonly selections?: SelectionsBySeat;
}

const ownerNames = { p1: "Player A", p2: "Player B" } as const;

/** 選び終わった種類の表示。何を選んだかは、誰にも出さない（DOM にも入れない） */
const PickedCardsView: React.FC<{ readonly setup: PreGameCardSetup; readonly entry: PreGameCardSetupEntry }> = ({
  setup,
  entry,
}) => {
  const { kind, count } = entry;
  const { label, englishLabel } = kind;
  const panel = PRE_GAME_CARD_PANELS[kind.field];
  const { testId, colors } = panel;
  const isHumanVsHuman = setup.seats.length > 1;
  const isEveryonePicked = setup.seats.every((seat) => setup.hasPicked(entry, seat));
  const rows = isHumanVsHuman
    ? setup.seats.map((seat) => ({
        owner: `${ownerNames[seat]}:`,
        status: setup.hasPicked(entry, seat) ? `${label}選択済み` : "これから選択",
      }))
    : [
        { owner: "Player:", status: `${label}選択済み` },
        { owner: "AI:", status: "自動選択（非公開）" },
      ];
  return (
    <div
      data-testid={`${testId}-setup-${isEveryonePicked ? "completed" : "picked"}`}
      className={`p-4 rounded-xl border ${colors.card} flex flex-col gap-3 font-mono`}
    >
      <div className={`flex items-center justify-between border-b ${colors.line} pb-2`}>
        <div className="flex items-center gap-2">
          <span className={`${colors.strong} text-sm font-black`}>✓</span>
          <span className={`text-xs font-bold ${colors.heading}`}>
            {isEveryonePicked ? `${label}設定完了 (${englishLabel} Ready)` : `${ownerNames.p1} は${label}を選択済み`}
          </span>
        </div>
        <button
          type="button"
          data-testid={`reset-${testId}-button`}
          onClick={() => setup.reset(entry)}
          title={isHumanVsHuman ? "2人とも、初めから選び直します" : undefined}
          className="text-[11px] font-bold text-zinc-600 hover:text-zinc-950 px-2 py-1 rounded border border-zinc-300 bg-white hover:bg-zinc-50 transition min-h-[36px] cursor-pointer"
        >
          選択をやり直す
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
        {rows.map(({ owner, status }) => (
          <div key={owner} className={`p-2.5 rounded-lg ${colors.row} flex items-center justify-between`}>
            <span className="font-bold text-zinc-800">{owner}</span>
            <div className="flex items-center gap-1.5">
              <span className={`${colors.strong} font-bold`}>{status}</span>
              <span className={`text-[11px] ${colors.sub}`}>{`(${count}枚)`}</span>
            </div>
          </div>
        ))}
      </div>

      <p className={`text-[10px] ${colors.note} leading-relaxed`}>
        {`※${label}は${panel.afterConfirmed}。対戦相手の${label}は非公開情報として保護されています。`}
      </p>
    </div>
  );
};

/** Player B に画面を渡す案内。Player A の札は、一切出さない */
const HandoffView: React.FC<{ readonly setup: PreGameCardSetup; readonly entry: PreGameCardSetupEntry }> = ({
  setup,
  entry,
}) => {
  const panel = PRE_GAME_CARD_PANELS[entry.kind.field];
  const protectedNames = setup.entries.map(({ kind }) => PRE_GAME_CARD_PANELS[kind.field].protectedName).join("・");
  return (
    <div
      data-testid={`${panel.testId}-setup-handoff`}
      className="p-6 rounded-xl border border-amber-300 bg-amber-50 flex flex-col items-center justify-center gap-4 text-center font-mono"
    >
      <div className="w-12 h-12 rounded-full bg-amber-100 border border-amber-300 flex items-center justify-center text-xl">
        🔄
      </div>
      <div>
        <h3 className="text-sm sm:text-base font-black text-amber-950 mb-1">
          Player B に画面を渡してください
        </h3>
        <p className="text-xs text-amber-800 leading-relaxed max-w-md">
          {`Player A の${protectedNames}は保護されました。画面を Player B に渡し、準備ができたら進んでください。`}
        </p>
      </div>
      <button
        type="button"
        data-testid={panel.proceedTestId}
        onClick={setup.proceed}
        className="mt-2 px-6 py-2.5 bg-zinc-950 hover:bg-zinc-800 text-white font-bold text-xs rounded-xl shadow-md transition flex items-center justify-center min-h-[44px] cursor-pointer"
      >
        <span>Player B の選択へ進む</span>
      </button>
    </div>
  );
};

/** 1人が1種類の札を選ぶ */
const CardPicker: React.FC<{
  readonly entry: PreGameCardSetupEntry;
  readonly stepTitle: string;
  readonly deckProfile: SimulatorDeckProfile;
  readonly showsAiNote: boolean;
  /** この席が、ほかの種類で選んだ札 */
  readonly usedElsewhere: readonly { readonly label: string; readonly selections: readonly CardOccurrenceSelection[] }[];
  readonly onTouch: () => void;
  readonly onPick: (selections: readonly CardOccurrenceSelection[]) => void;
}> = ({ entry, stepTitle, deckProfile, showsAiNote, usedElsewhere, onTouch, onPick }) => {
  const { count, isSelectable, isPreferred } = entry;
  const { label } = entry.kind;
  const panel = PRE_GAME_CARD_PANELS[entry.kind.field];
  const { testId } = panel;

  const [selectedCandidateIds, setSelectedCandidateIds] = useState<string[]>([]);
  const isSelectionComplete = selectedCandidateIds.length === count;

  // 全候補カードの列挙 (SSOT)
  const candidates = useMemo(() => enumerateCandidates(deckProfile), [deckProfile]);

  // 候補カードのスート別グループ化
  const groupBySuit = (cards: readonly PreGameCardCandidate[]) => {
    const groups: { suit: string; label: string; cards: PreGameCardCandidate[] }[] = [
      { suit: "S", label: "スペード (♠)", cards: [] },
      { suit: "H", label: "ハート (♥)", cards: [] },
      { suit: "D", label: "ダイヤ (♦)", cards: [] },
      { suit: "C", label: "クラブ (♣)", cards: [] },
      { suit: "J", label: "ジョーカー (★)", cards: [] },
    ];
    for (const c of cards) {
      const g = groups.find((grp) => grp.suit === c.suit) || groups[4];
      g.cards.push(c);
    }
    return groups.filter((g) => g.cards.length > 0);
  };
  // 勧める札がある種類では、使ってよいほかの札を、後ろに分けて並べる。使えない札は、今までどおり先の並びに灰色で出す
  const isOther = (c: PreGameCardCandidate) => Boolean(panel.otherCardsTitle && isPreferred && !isPreferred(c) && (!isSelectable || isSelectable(c)));
  const mainGroups = groupBySuit(candidates.filter((c) => !isOther(c)));
  const others = candidates.filter(isOther);
  const otherGroups = groupBySuit(others);
  const chosenOthers = others.filter((c) => selectedCandidateIds.includes(c.id)).map((c) => c.displayLabel);

  // 選べない札と、その理由
  const unavailableReasons = new Map<string, string>();
  for (const candidate of candidates) {
    if (isSelectable && !isSelectable(candidate)) unavailableReasons.set(candidate.id, `${label}に使えないカード`);
  }
  for (const used of usedElsewhere) {
    for (const selection of used.selections) unavailableReasons.set(getSelectionKey(selection), `${used.label}で使用中`);
  }

  // トグル選択ハンドラ (選択済みは解除。1枚だけ選ぶときは置き換え、それ以外は上限の枚数まで)
  const handleToggleCandidate = (candidateId: string) => {
    if (unavailableReasons.has(candidateId)) return;
    onTouch();
    setSelectedCandidateIds((prev) => {
      if (prev.includes(candidateId)) return prev.filter((id) => id !== candidateId);
      if (count === 1) return [candidateId];
      return prev.length >= count ? prev : [...prev, candidateId];
    });
  };

  // 確定ハンドラ (選んだ順のまま渡す)
  const handleConfirm = () => {
    if (!isSelectionComplete) return;
    const selections = selectedCandidateIds.map((id) => toSelection(candidates.find((c) => c.id === id)!));
    setSelectedCandidateIds([]);
    onPick(selections);
  };

  const hint = panel.hint(selectedCandidateIds.length, count);

  /** 1つのスートの候補 */
  const renderGroup = (group: (typeof mainGroups)[number]) => (
    <div key={group.suit} className="flex flex-col gap-1">
      <div className="text-[10px] font-bold text-zinc-500">{group.label}</div>
      <div className="grid grid-cols-7 sm:grid-cols-13 gap-1">
        {group.cards.map((candidate) => {
          const isSelected = selectedCandidateIds.includes(candidate.id);
          const unavailableReason = unavailableReasons.get(candidate.id);
          const isUnavailable = unavailableReason !== undefined;
          const isRed = isRedSuit(candidate.suit);
          const isJoker = candidate.suit === "J";
          const suitSymbol = isJoker ? "★" : formatOfficialSuitSymbol(candidate.suit);

          return (
            <button
              key={candidate.id}
              type="button"
              data-testid={`${testId}-candidate-card`}
              disabled={isUnavailable}
              onClick={() => handleToggleCandidate(candidate.id)}
              aria-label={candidate.displayLabel}
              title={unavailableReason}
              className={`min-h-[44px] min-w-[36px] p-1 rounded-lg border text-xs font-bold transition flex flex-col items-center justify-center select-none ${
                isUnavailable
                  ? "bg-zinc-100 text-zinc-400 border-zinc-200 cursor-not-allowed opacity-40 shadow-none"
                  : isSelected
                  ? "bg-zinc-950 text-white border-zinc-950 shadow-md ring-2 ring-zinc-950 ring-offset-1 cursor-pointer"
                  : "bg-white hover:bg-zinc-100 text-zinc-900 border-zinc-200 shadow-sm cursor-pointer"
              }`}
            >
              <span
                className={`bp-card-suit text-[16px] leading-none ${
                  isUnavailable
                    ? "text-zinc-400"
                    : isSelected
                    ? "text-white"
                    : isRed
                    ? "text-[#a22041] bp-card-suit-red"
                    : "text-zinc-900"
                }`}
              >
                {suitSymbol}
              </span>
              <span
                className={`bp-card-rank text-[12px] font-bold leading-none ${
                  isUnavailable ? "text-zinc-400" : isSelected ? "text-white" : "text-zinc-900"
                }`}
              >
                {candidate.rank}
              </span>
              {candidate.occurrence > 0 && (
                <span className="text-[8px] font-sans opacity-75 leading-none mt-0.5">#{candidate.occurrence + 1}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
  return (
    <div
      data-testid={`${testId}-setup-panel`}
      className="p-4 rounded-xl border border-zinc-300 bg-zinc-50 flex flex-col gap-3 font-mono"
    >
      {/* ヘッダー */}
      <div className="flex items-center justify-between border-b border-zinc-200 pb-2">
        <div>
          <h3 className="text-xs sm:text-sm font-black text-zinc-950 flex items-center gap-1.5">
            <span>{panel.icon}</span>
            <span>{stepTitle}</span>
          </h3>
          <p className="text-[11px] text-zinc-600 mt-0.5">
            {`デッキから${panel.purpose}を${count}枚選んでください（非公開情報）`}
          </p>
        </div>
        {showsAiNote && (
          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-zinc-200 text-zinc-700">
            AI: 自動選択
          </span>
        )}
      </div>

      {/* カード選択候補グリッド */}
      <div className="flex flex-col gap-2.5 max-h-[300px] overflow-y-auto pr-1">
        {mainGroups.map(renderGroup)}
        {otherGroups.length > 0 && (
          <details data-testid={`${testId}-other-candidates`} className="rounded-lg border border-zinc-200 bg-white p-2">
            <summary className="py-2 cursor-pointer text-[11px] font-bold text-zinc-700">
              {panel.otherCardsTitle}
              {/* 畳んであっても、選んだ札が分かるように */}
              {chosenOthers.length > 0 && <span className="ml-1 text-zinc-950">{`選択中: ${chosenOthers.join("、")}`}</span>}
            </summary>
            <div className="mt-2 flex flex-col gap-2.5">{otherGroups.map(renderGroup)}</div>
          </details>
        )}
      </div>

      {/* アクションフッター */}
      <div className="pt-2 border-t border-zinc-200 flex items-center justify-between gap-3">
        <div className="text-[11px] text-zinc-600">
          <span className="font-bold text-zinc-900">
            {`選択中: ${selectedCandidateIds.length} / ${count} 枚`}
          </span>
          {hint && <span className="text-zinc-500 ml-2">{hint}</span>}
        </div>

        <button
          type="button"
          data-testid={`confirm-${testId}-button`}
          disabled={!isSelectionComplete}
          onClick={handleConfirm}
          className={`px-5 py-2 text-xs font-bold rounded-lg shadow-sm transition flex items-center justify-center min-h-[44px] cursor-pointer ${
            isSelectionComplete
              ? "bg-zinc-950 hover:bg-zinc-800 text-white"
              : "bg-zinc-200 text-zinc-400 cursor-not-allowed"
          }`}
        >
          <span>{`この${label}で確定`}</span>
        </button>
      </div>
    </div>
  );
};

/** 対戦の前に選ぶ札の、1つの種類の欄。順番は `usePreGameCardSetup` が決める */
export const PreGameCardSetupArea: React.FC<{
  readonly setup: PreGameCardSetup;
  readonly entry: PreGameCardSetupEntry;
  readonly deckProfile: SimulatorDeckProfile;
  readonly excluded?: readonly ExcludedSelections[];
}> = ({ setup, entry, deckProfile, excluded = [] }) => {
  const { turn, entries, seats } = setup;
  const { label, field } = entry.kind;
  const { testId } = PRE_GAME_CARD_PANELS[field];

  if (turn.type === "pick" && turn.entry.kind.field === field) {
    const { seat } = turn;
    const isHumanVsHuman = seats.length > 1;
    return (
      <CardPicker
        key={seat}
        entry={entry}
        stepTitle={
          isHumanVsHuman
            ? `${ownerNames[seat]}: ${label}選択 (${seats.indexOf(seat) + 1}/${seats.length})`
            : `${label}選択 (Player)`
        }
        deckProfile={deckProfile}
        showsAiNote={!isHumanVsHuman}
        usedElsewhere={[
          ...entries
            .filter((other) => other.kind.field !== field)
            .map((other) => ({ label: other.kind.label, selections: setup.getPicked(other, seat) ?? [] })),
          ...excluded.map((other) => ({ label: other.label, selections: other.selections?.[seat] ?? [] })),
        ]}
        onTouch={setup.touch}
        onPick={setup.pick}
      />
    );
  }
  if (turn.type === "handoff" && entry === entries[entries.length - 1]) {
    return <HandoffView setup={setup} entry={entry} />;
  }

  // 今の番の人がもう選んだ種類。まだなら、前の種類を選ぶまで待つ
  const isPicked = turn.type === "pick" ? setup.hasPicked(entry, turn.seat) : true;
  if (isPicked) return <PickedCardsView setup={setup} entry={entry} />;
  return (
    <div
      data-testid={`${testId}-setup-locked`}
      className="p-4 rounded-xl border border-dashed border-zinc-300 bg-zinc-50 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-zinc-500 font-mono text-xs"
    >
      <div className="flex items-center gap-2">
        <span className="text-zinc-400 text-sm">🔒</span>
        <span className="font-bold text-zinc-700">{`${label}設定はロックされています`}</span>
      </div>
      <span className="text-[11px] text-zinc-500">
        {`※先に${turn.type === "pick" ? turn.entry.kind.label : ""}の選択を完了してください`}
      </span>
    </div>
  );
};

export interface PreGameCardSetupPanelProps {
  /** 選ぶ種類 */
  readonly field: PreGameSelectionField;
  /** 選ぶ枚数 */
  readonly count: number;
  /** デッキプロファイル (SSOT) */
  readonly deckProfile: SimulatorDeckProfile;
  /** 対戦モード */
  readonly matchMode: PlaytestMatchMode;
  /** 確定済みの選択 */
  readonly confirmedSelections: SelectionsBySeat;
  /** ほかの種類で先に選んだ札。ここでは選べない */
  readonly excluded?: readonly ExcludedSelections[];
  /** 確定コールバック */
  readonly onConfirmSelections: (selections: SelectionsBySeat) => void;
  /** リセットコールバック */
  readonly onResetSelections: () => void;
}

/** 1つの種類だけを選ぶ欄（初期盤面設定で使う）。対戦の設定画面では、`PreGameCardSetupArea` を種類の数だけ並べる */
export const PreGameCardSetupPanel: React.FC<PreGameCardSetupPanelProps> = (props) => {
  const { field, count, deckProfile, matchMode, excluded } = props;
  const entry: PreGameCardSetupEntry = {
    kind: getPreGameCardKinds().find((kind) => kind.field === field)!,
    count,
    confirmed: props.confirmedSelections,
    onConfirm: props.onConfirmSelections,
    onReset: props.onResetSelections,
  };
  const setup = usePreGameCardSetup([entry], matchMode, deckProfile.id);
  return <PreGameCardSetupArea setup={setup} entry={entry} deckProfile={deckProfile} excluded={excluded} />;
};
