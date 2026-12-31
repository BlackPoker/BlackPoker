import React, { useEffect, useMemo, useRef, useState } from "react";
import { DecisionRequest } from "../../domain/decision/DecisionRequest";
import { RichCardText } from "../common/RichCardText";
import { getPresentationRules } from "../../engine/session/playtest/PresentationRules";
import { isOneUnitRequest, nameChoiceUnit, targetUnitOf } from "./EffectChoiceNote";

export interface AttackerSelectionEditorProps {
  request: DecisionRequest;
  unitNumberMap: Map<string, { badge: string; label: string; fullLabel?: string; unitView: any }>;
  onExactPatternRefChange: (patternRef: number | null) => void;
  lastBoardUnitClick?: { unitId: string; seq: number } | null;
}

function makeSetKey(ids: readonly string[]): string {
  return [...ids].sort().join(",");
}

/**
 * 合法パターンがユニット集合の選択（アタッカー選択等）として一意に表現できるかを判定し、
 * 候補ユニットID一覧と「ソート済みID集合キー -> patternRef」マップを返す。
 */
export function buildUnitSetSelectionModel(request: Readonly<DecisionRequest>): {
  isUnitSetSelection: boolean;
  candidateUnitIds: string[];
  patternMap: Map<string, number>;
} {
  if (
    request.source?.type !== "EFFECT_RESOLUTION" ||
    (request.source.sourceActionId !== "action.attack" && !request.source.unitChoice) ||
    isOneUnitRequest(request)
  ) {
    return { isUnitSetSelection: false, candidateUnitIds: [], patternMap: new Map() };
  }

  const effs = request.catalog.effectSelections || [];
  if (request.patterns.length === 0 || effs.length === 0) {
    return { isUnitSetSelection: false, candidateUnitIds: [], patternMap: new Map() };
  }

  const candidateSet = new Set<string>();
  const patternMap = new Map<string, number>();

  for (let i = 0; i < request.patterns.length; i++) {
    const p = request.patterns[i];
    if (p.effectSelectionRef === undefined) {
      return { isUnitSetSelection: false, candidateUnitIds: [], patternMap: new Map() };
    }
    const eff = effs[p.effectSelectionRef];
    if (!eff || (eff.selectionType !== "unit" && eff.selectionType !== "target")) {
      return { isUnitSetSelection: false, candidateUnitIds: [], patternMap: new Map() };
    }
    const ids = eff.selectedValues ?? [];
    for (const id of ids) {
      candidateSet.add(id);
    }
    const key = makeSetKey(ids);
    if (patternMap.has(key)) {
      return { isUnitSetSelection: false, candidateUnitIds: [], patternMap: new Map() };
    }
    patternMap.set(key, i);
  }

  return {
    isUnitSetSelection: candidateSet.size > 0,
    candidateUnitIds: Array.from(candidateSet),
    patternMap,
  };
}

/** 必ず選ぶユニット（アタックするときの巨人） */
export const requiredUnitsOf = ({ source }: Readonly<DecisionRequest>): readonly string[] => (source.type === "EFFECT_RESOLUTION" && source.requiredUnitIds) || [];

export const describeRequiredUnits = (request: Readonly<DecisionRequest>): string => `${requiredUnitsOf(request).map((id) => nameChoiceUnit(request, id)).join("、")} は、能力で必ず選びます。外せません。`;

/** 何体・合計サイズがいくつか。多くて分けて聞くときは、前に選んだものも入れる。missing は、あと何体選ばなければならないか */
export function sumUnits(request: Readonly<DecisionRequest>, selectedIds: readonly string[]) {
  const unitChoice = request.source.type === "EFFECT_RESOLUTION" ? request.source.unitChoice : undefined;
  const units = (request.observation?.players ?? []).flatMap((p) => p.field);
  const chosenIds = [...(unitChoice?.chosenUnitIds ?? []), ...selectedIds];
  return {
    count: chosenIds.length,
    totalSize: chosenIds.reduce((sum, id) => sum + (units.find((u) => u.unitId === id)?.currentSize ?? 0), 0),
    target: unitChoice && targetUnitOf(request),
    missing: unitChoice ? unitChoice.min - chosenIds.length : 0,
  };
}

/** 今の組では決められないときの説明 */
export function describeInvalidSet(request: Readonly<DecisionRequest>, selectedIds: readonly string[]): string {
  const unitChoice = request.source.type === "EFFECT_RESOLUTION" ? request.source.unitChoice : undefined;
  return unitChoice && unitChoice.laterCount === 0 && sumUnits(request, selectedIds).missing > 0
    ? `${unitChoice.min}体以上を選んでください。`
    : "この組み合わせはルール上選択できません。別の組み合わせを選択してください。";
}

/** 多くて分けて聞くときの説明 */
export function describeUnitParts({ source }: Readonly<DecisionRequest>): string | undefined {
  const choice = source.type === "EFFECT_RESOLUTION" ? source.unitChoice : undefined;
  if (!choice || (choice.laterCount === 0 && choice.chosenUnitIds.length === 0)) return undefined;
  return `数が多いので、分けて選びます（前に選んだのは ${choice.chosenUnitIds.length}体、この後で選ぶのは ${choice.laterCount}体の中から）。`;
}

/** だれも選ばずに決めると、どうなるか。使える回数に限りがあるアクションなら、その分を使うことも書く（効果でリクエストされた追撃のアタックは、使わない） */
export function emptySelectionWarning({ source, observation }: Readonly<DecisionRequest>): string {
  const choice = source.type === "EFFECT_RESOLUTION" ? source.unitChoice : undefined;
  if (choice && choice.laterCount > 0) return "0体のまま決定すると、この中からは選ばずに、残りを選ぶ画面へ進みます。";
  if (choice && choice.chosenUnitIds.length > 0) return `0体のまま決定すると、前に選んだ${choice.chosenUnitIds.length}体だけに決まります。`;
  const action = getPresentationRules().actions.find((a) => source.type === "EFFECT_RESOLUTION" && a.id === source.sourceActionId);
  const { scope, max } = action?.request?.usageLimit ?? {};
  const isByEffect = source.type === "EFFECT_RESOLUTION" && observation?.stageRequests?.some((r) => r.requestId === source.sourceRequestRef && r.requestedByActionId);
  const used = scope === "turn" && max === 1 && !isByEffect ? "1ターンに1回までなので、このターンはもう使えません。" : "";
  return `0体のまま決定すると、だれも選ばずに「${action?.name ?? "アクション"}」を解決します。${used}`;
}

export const AttackerSelectionEditor: React.FC<AttackerSelectionEditorProps> = ({
  request,
  unitNumberMap,
  onExactPatternRefChange,
  lastBoardUnitClick,
}) => {
  const { candidateUnitIds, patternMap } = useMemo(
    () => buildUnitSetSelectionModel(request),
    [request]
  );

  const unitChoice = request.source.type === "EFFECT_RESOLUTION" ? request.source.unitChoice : undefined;

  // 最初の合法パターンは、必ず選ぶユニットだけの組なので、初めから選んである。外せない
  const requiredIds = requiredUnitsOf(request);

  // 初期選択: 空集合が合法なら空集合、そうでなければ最初の合法パターン。数を選ぶ画面では、勝手に選んでおかない
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    if (patternMap.has("") || unitChoice) return [];
    const firstEffRef = request.patterns[0]?.effectSelectionRef;
    const firstEff =
      firstEffRef !== undefined ? request.catalog.effectSelections?.[firstEffRef] : undefined;
    return [...(firstEff?.selectedValues ?? [])];
  });

  const lastProcessedSeqRef = useRef<number>(lastBoardUnitClick?.seq ?? 0);

  // 選択集合に対応する patternRef を親へ通知
  useEffect(() => {
    const key = makeSetKey(selectedIds);
    const ref = patternMap.get(key) ?? null;
    onExactPatternRefChange(ref);
  }, [selectedIds, patternMap, onExactPatternRefChange]);

  // 盤面ユニットタップ連動
  useEffect(() => {
    if (!lastBoardUnitClick || lastBoardUnitClick.seq === lastProcessedSeqRef.current) return;
    lastProcessedSeqRef.current = lastBoardUnitClick.seq;
    const clickedId = lastBoardUnitClick.unitId;
    if (!candidateUnitIds.includes(clickedId) || requiredIds.includes(clickedId)) return;

    setSelectedIds((prev) =>
      prev.includes(clickedId) ? prev.filter((id) => id !== clickedId) : [...prev, clickedId]
    );
  }, [lastBoardUnitClick, candidateUnitIds]);

  const toggleUnit = (unitId: string) => {
    if (requiredIds.includes(unitId)) return;
    setSelectedIds((prev) =>
      prev.includes(unitId) ? prev.filter((id) => id !== unitId) : [...prev, unitId]
    );
  };

  const canSelectAll = patternMap.has(makeSetKey(candidateUnitIds));
  const canClearAll = requiredIds.length > 0 ? selectedIds.length > requiredIds.length : patternMap.has("") || (unitChoice !== undefined && selectedIds.length > 0);

  const handleSelectAll = () => {
    if (canSelectAll) {
      setSelectedIds([...candidateUnitIds]);
    }
  };

  const handleClearAll = () => {
    if (canClearAll) {
      setSelectedIds([...requiredIds]);
    }
  };

  const isCurrentValid = patternMap.has(makeSetKey(selectedIds));

  const units = (request.observation?.players ?? []).flatMap((p) => p.field);
  const { count, totalSize, target } = sumUnits(request, selectedIds);
  const parts = describeUnitParts(request);

  return (
    <div data-testid="attacker-selection-editor" className="space-y-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="text-[11px] font-mono font-bold text-zinc-700">
          選択中: <span className="text-zinc-950 font-black">{selectedIds.length}体</span>
          <span className="text-zinc-400 ml-1">/ {candidateUnitIds.length}体</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleSelectAll}
            disabled={!canSelectAll}
            className="rounded border border-zinc-300 bg-white hover:bg-zinc-100 disabled:opacity-40 px-2 py-1 text-[11px] font-mono font-bold text-zinc-800 transition active:scale-95"
          >
            全選択
          </button>
          <button
            type="button"
            onClick={handleClearAll}
            disabled={!canClearAll}
            className="rounded border border-zinc-300 bg-white hover:bg-zinc-100 disabled:opacity-40 px-2 py-1 text-[11px] font-mono font-bold text-zinc-800 transition active:scale-95"
          >
            全解除
          </button>
        </div>
      </div>

      {parts && <div data-testid="unit-choice-parts" className="text-[11px] font-mono text-zinc-700">{parts}</div>}

      {target && (
        <div data-testid="unit-choice-total" className="rounded border border-zinc-300 bg-white p-2 text-xs font-mono text-zinc-900 flex flex-wrap gap-x-4 gap-y-1">
          <span>選んだ {count}体のサイズの合計: <strong className="text-sm">{totalSize}</strong></span>
          <span>対象のサイズ: <strong className="text-sm">{target.currentSize ?? "?"}</strong></span>
        </div>
      )}

      {isCurrentValid && selectedIds.length === 0 && (
        <div data-testid="empty-selection-warning" className="text-[11px] font-mono text-amber-700 font-bold">
          {emptySelectionWarning(request)}
        </div>
      )}

      {requiredIds.length > 0 && (
        <div data-testid="required-units-note" className="text-[11px] font-mono font-bold text-zinc-950">
          <RichCardText text={describeRequiredUnits(request)} />
        </div>
      )}

      <div className="text-[10px] font-mono text-zinc-500">
        盤面の兵士または下記をタップして選択・解除してください
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
        {candidateUnitIds.map((unitId) => {
          const info = unitNumberMap.get(unitId);
          const isSelected = selectedIds.includes(unitId);
          const isRequired = requiredIds.includes(unitId);
          // 自分のユニットだけなので、「自分 Player A の」を付けず、種類と札だけを書く。数を選ぶ画面は、番号の代わりにサイズを出す
          const found = units.find((u) => u.unitId === unitId);
          const unit = unitChoice && found;
          const label = found ? nameChoiceUnit(request, unitId) : info?.label || unitId;

          return (
            <button
              key={unitId}
              type="button"
              onClick={() => toggleUnit(unitId)}
              data-testid={`attacker-unit-btn-${unitId}`}
              aria-pressed={isSelected}
              disabled={isRequired}
              className={`rounded border p-2 text-left transition flex items-center justify-between gap-2 min-h-[42px] ${
                isSelected
                  ? "border-zinc-950 bg-zinc-950 text-white shadow ring-1 ring-zinc-950"
                  : "border-zinc-300 bg-white text-zinc-900 hover:border-zinc-500 hover:bg-zinc-50"
              }`}
            >
              <div className="flex items-center gap-2 font-mono min-w-0">
                <span
                  className={`w-4 h-4 rounded-full border flex items-center justify-center text-[10px] shrink-0 ${
                    isSelected
                      ? "bg-white border-zinc-900 text-zinc-950 font-black"
                      : "border-zinc-400 text-transparent"
                  }`}
                >
                  ✓
                </span>
                {!unit && info?.badge && (
                  <span
                    className={`px-1 py-0.2 rounded text-[10px] font-bold shrink-0 ${
                      isSelected ? "bg-zinc-800 text-zinc-100" : "bg-zinc-100 text-zinc-700"
                    }`}
                  >
                    {info.badge}
                  </span>
                )}
                <span className="font-bold text-xs min-w-0">
                  <RichCardText text={label} />
                </span>
              </div>
              {isRequired && <span className="shrink-0 rounded bg-white px-1 text-[10px] font-bold text-zinc-950">必ず選ぶ</span>}
              {unit && <span className="shrink-0 text-[10px] font-mono">サイズ {unit.currentSize ?? "?"}</span>}
            </button>
          );
        })}
      </div>

      {!isCurrentValid && (
        <div data-testid="invalid-selection" className="text-[11px] font-mono text-red-600 font-bold">
          {describeInvalidSet(request, selectedIds)}
        </div>
      )}
    </div>
  );
};
