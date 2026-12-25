import React, { useMemo, useState } from "react";
import { CardDefinition } from "../../domain/regulation/RegulationDefinition";
import { ComponentDefinition } from "../../domain/rules/RulePackage";
import { ScenarioCardRefV1, ScenarioTrumpV1 } from "../../domain/scenario/ScenarioTypes";
import { formatCardLabel } from "../../engine/regulation/PreGameCardSelection";
import { getTrumpFaceUpComponent, isNamedTrumpCard } from "../../engine/rules/trumpUtils";
import { RichCardText } from "../common/RichCardText";

interface ScenarioTrumpEditorProps {
  readonly trumps: readonly ScenarioTrumpV1[];
  /** フレームが決める、切札の枚数の上限 */
  readonly maxCount: number;
  readonly deckCards: readonly CardDefinition[];
  /** 選んだ形式で使うコンポーネント定義の全部 */
  readonly components: readonly ComponentDefinition[];
  readonly onChange: (trumps: readonly ScenarioTrumpV1[]) => void;
}

const keyOf = ({ suit, rank }: ScenarioCardRefV1) => `${suit}${rank}`;

/**
 * 切札の置き場に置く札を決める欄。
 * 置ける札は、フレームに入っている切札の定義から決まる。切札が増えても、ここは変わらない。
 * 能力やアクションのある切札を先に、未割当の切札になる札を後に、分けて並べる。
 */
export const ScenarioTrumpEditor: React.FC<ScenarioTrumpEditorProps> = ({
  trumps,
  maxCount,
  deckCards,
  components,
  onChange,
}) => {
  const [selectedKey, setSelectedKey] = useState("");
  const [selectedFace, setSelectedFace] = useState<ScenarioTrumpV1["face"]>("up");

  /** 切札にできる札と、表にしたときの切札の名前 */
  const trumpNames = useMemo(() => {
    const names = new Map<string, { readonly card: ScenarioCardRefV1; readonly name: string; readonly isNamed: boolean }>();
    for (const { suit, rank, value } of deckCards) {
      const card = { suit, rank, value };
      const component = getTrumpFaceUpComponent({ cards: [card] }, components);
      if (component) names.set(keyOf(card), { card: { suit, rank }, name: component.name, isNamed: isNamedTrumpCard(card, components) });
    }
    return names;
  }, [deckCards, components]);
  const secretName = components.find((c) => c.type === "trump" && c.unitCondition?.face === "down")?.name ?? "裏向き";

  // Joker は、デッキに2枚ある
  const countOf = (cards: readonly ScenarioCardRefV1[], key: string) => cards.filter((c) => keyOf(c) === key).length;
  const candidates = [...trumpNames].filter(([key]) => countOf(trumps.map((t) => t.card), key) < countOf(deckCards, key));
  const groups = [
    { label: "能力やアクションのある切札", cards: candidates.filter(([, { isNamed }]) => isNamed) },
    { label: "ほかのカード（未割当の切札）", cards: candidates.filter(([, { isNamed }]) => !isNamed) },
  ].filter(({ cards }) => cards.length > 0);
  const selected = candidates.find(([key]) => key === selectedKey) ?? groups[0]?.cards[0];

  return (
    <div
      data-testid="scenario-trump-editor"
      className="p-4 bg-zinc-50 rounded-xl border border-zinc-200 flex flex-col gap-3 font-mono text-xs"
    >
      <span className="font-bold text-zinc-800">
        切札 (Trump: {trumps.length} / {maxCount}枚)
      </span>
      <p className="text-[11px] text-zinc-600">
        対戦の途中の場面なので、{maxCount}枚より少なくても始められます。
      </p>

      {trumps.length < maxCount && selected ? (
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5">
            <span className="text-zinc-500 font-bold">Card:</span>
            <select
              value={selected[0]}
              onChange={(e) => setSelectedKey(e.target.value)}
              className="p-1.5 rounded border border-zinc-300 bg-white font-bold"
            >
              {groups.map(({ label, cards }) => (
                <optgroup key={label} label={label}>
                  {cards.map(([key, { card, name }]) => (
                    <option key={key} value={key}>
                      {`${formatCardLabel(card.suit, card.rank)} ${name}`}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-zinc-500 font-bold">Face:</span>
            <select
              value={selectedFace}
              onChange={(e) => setSelectedFace(e.target.value as ScenarioTrumpV1["face"])}
              className="p-1.5 rounded border border-zinc-300 bg-white font-bold"
            >
              <option value="up">表 (Up)</option>
              <option value="down">裏 (Down)</option>
            </select>
          </label>
          <button
            type="button"
            onClick={() => onChange([...trumps, { card: selected[1].card, face: selectedFace }])}
            className="px-3 py-1.5 bg-zinc-950 text-white hover:bg-zinc-800 rounded font-bold shadow-sm"
          >
            + 切札に置く
          </button>
        </div>
      ) : (
        <p className="text-[11px] text-zinc-600">
          {trumps.length < maxCount ? "ほかに置ける切札はありません。" : `${maxCount}枚置きました。替えるときは、× で外してください。`}
        </p>
      )}

      {trumps.length === 0 ? (
        <span className="text-zinc-500 italic text-[11px]">指定なし</span>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {trumps.map((trump, index) => {
            const label = formatCardLabel(trump.card.suit, trump.card.rank);
            const name = trumpNames.get(keyOf(trump.card))?.name ?? "切札にできない札";
            return (
              <span
                key={`${keyOf(trump.card)}-${index}`}
                data-testid="scenario-trump"
                className={`inline-flex items-center gap-1.5 px-2 py-1 border rounded font-bold ${
                  trump.face === "up"
                    ? "bg-white border-zinc-400 text-zinc-900"
                    : "bg-zinc-200 border-zinc-400 border-dashed text-zinc-700"
                }`}
              >
                <RichCardText text={label} />
                <span>{trump.face === "up" ? ` ${name}` : ` ${secretName}（表にすると ${name}）`}</span>
                <button
                  type="button"
                  aria-label={`切札 ${label} を外す`}
                  onClick={() => onChange(trumps.filter((_, i) => i !== index))}
                  className="-my-1 -mr-1 px-1.5 py-1 text-zinc-500 hover:text-red-600 font-bold"
                >
                  ×
                </button>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
};
