import React, { useState, useMemo, useEffect } from "react";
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
  readonly excluded?: readonly { readonly label: string; readonly selections?: SelectionsBySeat }[];
  /** 使ってよい札。書かなければ、デッキのどの札でもよい */
  readonly isSelectable?: (candidate: PreGameCardCandidate) => boolean;
  /** 確定コールバック */
  readonly onConfirmSelections: (selections: SelectionsBySeat) => void;
  /** リセットコールバック */
  readonly onResetSelections: () => void;
}

type SetupStep = "p1_selecting" | "handoff" | "p2_selecting";

/** 対戦の前に、デッキから札を選ぶ欄。どの種類（シナリオ手札、レアカードなど）でも同じものを使う */
export const PreGameCardSetupPanel: React.FC<PreGameCardSetupPanelProps> = ({
  field,
  count,
  deckProfile,
  matchMode,
  confirmedSelections,
  excluded,
  isSelectable,
  onConfirmSelections,
  onResetSelections,
}) => {
  const { label, englishLabel } = getPreGameCardKinds().find((kind) => kind.field === field)!;
  const panel = PRE_GAME_CARD_PANELS[field];
  const { testId, colors } = panel;

  const [internalStep, setInternalStep] = useState<SetupStep>("p1_selecting");
  const [localP1Selection, setLocalP1Selection] = useState<CardOccurrenceSelection[]>([]);
  const [selectedCandidateIds, setSelectedCandidateIds] = useState<string[]>([]);

  const resetInternalState = () => {
    setInternalStep("p1_selecting");
    setLocalP1Selection([]);
    setSelectedCandidateIds([]);
  };

  // matchMode や枚数の変更時、内部状態を完全にリセット
  useEffect(resetInternalState, [matchMode, count]);

  // 外部からの confirmedSelections リセットを検知した場合も内部状態を初期化
  useEffect(() => {
    if (!confirmedSelections.p1 || confirmedSelections.p1.length === 0) resetInternalState();
  }, [confirmedSelections.p1]);

  // 全候補カードの列挙 (SSOT)
  const candidates = useMemo(() => enumerateCandidates(deckProfile), [deckProfile]);

  // 確定完了フラグ
  const isP1Confirmed = (confirmedSelections.p1?.length ?? 0) === count;
  const isP2Confirmed = matchMode === "humanVsAi" || (confirmedSelections.p2?.length ?? 0) === count;
  const isAllConfirmed = isP1Confirmed && isP2Confirmed;
  const isSelectionComplete = selectedCandidateIds.length === count;
  const isP2Step = matchMode === "humanVsHuman" && internalStep === "p2_selecting";

  // 候補カードのスート別グループ化
  const groupedCandidates = useMemo(() => {
    const groups: { suit: string; label: string; cards: PreGameCardCandidate[] }[] = [
      { suit: "S", label: "スペード (♠)", cards: [] },
      { suit: "H", label: "ハート (♥)", cards: [] },
      { suit: "D", label: "ダイヤ (♦)", cards: [] },
      { suit: "C", label: "クラブ (♣)", cards: [] },
      { suit: "J", label: "ジョーカー (★)", cards: [] },
    ];
    for (const c of candidates) {
      const g = groups.find((grp) => grp.suit === c.suit) || groups[4];
      g.cards.push(c);
    }
    return groups.filter((g) => g.cards.length > 0);
  }, [candidates]);

  // 今の席が選べない札と、その理由
  const unavailableReasons = useMemo(() => {
    const reasons = new Map<string, string>();
    for (const candidate of candidates) {
      if (isSelectable && !isSelectable(candidate)) reasons.set(candidate.id, `${label}に使えないカード`);
    }
    for (const other of excluded ?? []) {
      for (const selection of other.selections?.[isP2Step ? "p2" : "p1"] ?? []) {
        reasons.set(getSelectionKey(selection), `${other.label}で使用中`);
      }
    }
    return reasons;
  }, [candidates, isSelectable, excluded, isP2Step, label]);

  // トグル選択ハンドラ (選択済みは解除。1枚だけ選ぶときは置き換え、それ以外は上限の枚数まで)
  const handleToggleCandidate = (candidateId: string) => {
    if (unavailableReasons.has(candidateId)) return;
    setSelectedCandidateIds((prev) => {
      if (prev.includes(candidateId)) return prev.filter((id) => id !== candidateId);
      if (count === 1) return [candidateId];
      return prev.length >= count ? prev : [...prev, candidateId];
    });
  };

  // リセットハンドラ
  const handleReset = () => {
    resetInternalState();
    onResetSelections();
  };

  // 確定ハンドラ (選んだ順のまま渡す)
  const handleConfirm = () => {
    if (!isSelectionComplete) return;
    const selections = selectedCandidateIds.map((id) => toSelection(candidates.find((c) => c.id === id)!));
    setSelectedCandidateIds([]);
    if (isP2Step) {
      onConfirmSelections({ p1: localP1Selection, p2: selections });
    } else if (matchMode === "humanVsHuman") {
      setLocalP1Selection(selections);
      setInternalStep("handoff");
    } else {
      onConfirmSelections({ p1: selections });
    }
  };

  // Handoff 完了ハンドラ (Player B へ)
  const handleProceedToP2 = () => {
    setInternalStep("p2_selecting");
    setSelectedCandidateIds([]);
  };

  // 1. 全確定済み完了ビュー (プライバシー保護: カード情報は一切DOMに含まない)
  if (isAllConfirmed) {
    const rows =
      matchMode === "humanVsHuman"
        ? [
            { owner: "Player A:", status: `${label}選択済み` },
            { owner: "Player B:", status: `${label}選択済み` },
          ]
        : [
            { owner: "Player:", status: `${label}選択済み` },
            { owner: "AI:", status: "自動選択（非公開）" },
          ];
    return (
      <div
        data-testid={`${testId}-setup-completed`}
        className={`p-4 rounded-xl border ${colors.card} flex flex-col gap-3 font-mono`}
      >
        <div className={`flex items-center justify-between border-b ${colors.line} pb-2`}>
          <div className="flex items-center gap-2">
            <span className={`${colors.strong} text-sm font-black`}>✓</span>
            <span className={`text-xs font-bold ${colors.heading}`}>{`${label}設定完了 (${englishLabel} Ready)`}</span>
          </div>
          <button
            type="button"
            data-testid={`reset-${testId}-button`}
            onClick={handleReset}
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
  }

  // 2. Human vs Human: Handoff 画面 (プライバシー保護: P1のカード情報を一切表示しない)
  if (matchMode === "humanVsHuman" && internalStep === "handoff") {
    return (
      <div
        data-testid={`${testId}-setup-handoff`}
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
            {`Player A の${panel.protectedName}は保護されました。画面を Player B に渡し、準備ができたら進んでください。`}
          </p>
        </div>
        <button
          type="button"
          data-testid={panel.proceedTestId}
          onClick={handleProceedToP2}
          className="mt-2 px-6 py-2.5 bg-zinc-950 hover:bg-zinc-800 text-white font-bold text-xs rounded-xl shadow-md transition flex items-center justify-center min-h-[44px] cursor-pointer"
        >
          <span>Player B の選択へ進む</span>
        </button>
      </div>
    );
  }

  // 3. 選択画面 (P1 selecting or P2 selecting)
  const stepTitle = isP2Step
    ? `Player B: ${label}選択 (2/2)`
    : matchMode === "humanVsHuman"
    ? `Player A: ${label}選択 (1/2)`
    : `${label}選択 (Player)`;
  const hint = panel.hint(selectedCandidateIds.length, count);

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
        {matchMode === "humanVsAi" && (
          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-zinc-200 text-zinc-700">
            AI: 自動選択
          </span>
        )}
      </div>

      {/* カード選択候補グリッド */}
      <div className="flex flex-col gap-2.5 max-h-[300px] overflow-y-auto pr-1">
        {groupedCandidates.map((group) => (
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
        ))}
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
