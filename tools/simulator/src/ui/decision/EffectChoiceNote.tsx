import React from "react";
import type { DecisionRequest } from "../../domain/decision/DecisionRequest";
import type { CardView, UnitView } from "../../domain/decision/PlayerObservation";
import { findPlayerZone } from "../../domain/rules/PlayerZones";
import { formatCardDisplay, formatOfficialSuitSymbol } from "../../engine/rules/cardUtils";
import { getUnitDisplayName, isBulwarkType } from "../../engine/rules/characterUtils";
import { effectStepsOf, effectTextOf, getPresentationRules } from "../../engine/session/playtest/PresentationRules";
import { SeatText, useSeatViewer } from "../anime/seat";
import { RichCardText } from "../common/RichCardText";
import { useMediaQuery } from "../hooks/useMediaQuery";

type Request = Readonly<DecisionRequest>;

const fieldsOf = (request: Request): readonly UnitView[] => (request.observation?.players ?? []).flatMap((p) => p.field);

/** 効果を行っているリクエスト（ステージにあるものか、即時のもの） */
function sourceRequestOf(request: Request) {
  const { source, observation } = request;
  if (source?.type !== "EFFECT_RESOLUTION") return undefined;
  return [observation?.effectSourceRequest, ...(observation?.stageRequests ?? [])].find((r) => r?.requestId === source.sourceRequestRef);
}

/** 相手のリクエストの効果の途中か */
export const isOpponentsEffect = (request: Request): boolean => (sourceRequestOf(request)?.controller ?? request.playerId) !== request.playerId;

/** 効果を行っているリクエストが対象にしているユニット（瞬殺の、対象の兵士）。切札や、もう場にないものは undefined */
export function targetUnitOf(request: Request): UnitView | undefined {
  const targetUnitId = sourceRequestOf(request)?.target?.targetUnitId;
  return targetUnitId ? fieldsOf(request).find((u) => u.unitId === targetUnitId) : undefined;
}

/** 選ぶ画面に出す、自分のユニットの名前（例: 防壁① ♠5） */
export const nameOwnUnit = (unit: UnitView, field: readonly UnitView[]): string => `${getUnitDisplayName(unit, field)} ${unit.cards.map(formatCardDisplay).join("+")}`.trim();

/** 効果の対象のユニット（例: ♠9（一般兵））。相手のものには「相手の」を付け、相手の伏せた防壁の札は書かない */
export function nameTargetUnit(unit: UnitView, request: Request): string {
  const owner = request.observation?.players.find((p) => p.field.includes(unit));
  const name = getUnitDisplayName(unit, owner?.field);
  const cards = unit.cards.filter((c) => c.visibility === "KNOWN").map(formatCardDisplay).join("+");
  return `${owner?.playerId === request.playerId ? "" : "相手の "}${cards ? `${cards}（${name}）` : name}`;
}

/** 場のユニットを並べる順を選んでいるか（幻影） */
export const isUnitOrderRequest = ({ source }: Request): boolean => source?.type === "EFFECT_RESOLUTION" && source.effectStepId === "selectUnitOrder";

/** 並べる順を選ぶユニット（場の順） */
const orderedUnitsOf = (request: Request): readonly UnitView[] => {
  const ids = new Set((request.catalog.orderSelections ?? []).flatMap((o) => o.orderedIds));
  return fieldsOf(request).filter((u) => ids.has(u.unitId));
};

/** 選ぶ画面に出す、ユニットの名前。相手のものには「相手の」を付け、伏せてあれば札を書かない（例: 相手の 防壁① ） */
export function nameChoiceUnit(request: Request, unitId: string): string {
  const owner = request.observation?.players.find((p) => p.field.some((u) => u.unitId === unitId));
  const unit = owner?.field.find((u) => u.unitId === unitId);
  if (!owner || !unit) return unitId;
  if (owner.playerId === request.playerId) return nameOwnUnit(unit, owner.field);
  return `相手の ${unit.face === "down" ? getUnitDisplayName(unit, owner.field) : nameOwnUnit(unit, owner.field)}`;
}

/** だれの場のユニットから選ぶか */
function describeChoiceFields(request: Request): string {
  const ids = new Set((request.catalog.effectSelections ?? []).flatMap((e) => e.selectedValues ?? []));
  const owners = (request.observation?.players ?? []).filter((p) => p.field.some((u) => ids.has(u.unitId))).map((p) => (p.playerId === request.playerId ? "自分" : "相手"));
  return owners.length > 1 ? "両方のプレイヤー" : owners[0] ?? "自分";
}

/** ユニットを1体だけ選んでいるか（ドレイン、破砕士召喚）。数を選ぶ画面（AttackerSelectionEditor）でなく、ふつうの一覧から選ぶ */
export const isOneUnitRequest = ({ source }: Request): boolean => source?.type === "EFFECT_RESOLUTION" && source.unitChoice?.max === 1;

/** 札を1枚探していて、次に見る領域を選んでいるか（魔王召喚、巨人召喚） */
export const cardSearchOf = ({ source }: Request) => (source?.type === "EFFECT_RESOLUTION" ? source.search : undefined);

const zoneLabel = (zone: string): string => findPlayerZone(zone)?.label ?? zone;
const searchedCard = (request: Request): string => { const { suit, rank } = cardSearchOf(request)!.card; return `${formatOfficialSuitSymbol(suit)}${rank}`; };

/** 見る領域の選択肢の文。中が見えない領域は、見たらシャッフルする。ほかの領域は、その札があるときだけ選べる */
export function nameSearchZone(request: Request, zone: string): string {
  const me = request.observation?.players.find((p) => p.playerId === request.playerId);
  const isUnseen = zone === "life" || (zone === "pack" && me?.pack?.opened !== true);
  return `${zoneLabel(zone)}（${isUnseen ? "見たら、シャッフルします" : `${searchedCard(request)} があります`}）`;
}

/** 効果の途中で、ステージのリクエストを1つ選んでいるか（カウンター策士召喚） */
export const isRequestChoice = ({ source }: Request): boolean => source?.type === "EFFECT_RESOLUTION" && source.effectStepId === "selectRequest";

/** 選んだものを使う命令ごとの、選んだものがどうなるか。書いていない命令では、何も書かない */
const USES: Readonly<Record<string, (args: any) => string | undefined>> = {
  discardCards: () => "捨てる",
  moveSelectedUnitsToGraveyard: () => "墓地へ移す",
  moveSelectedUnitsToLife: ({ position }) => `ライフの${position === "top" ? "一番上" : "一番下"}へ移す`,
  deploySelectedCardsAsUnits: () => "場に出す",
  cancelRequest: () => "無効にする",
  moveCard: ({ to }) => (to === "life" ? "ライフに置く" : undefined),
};

/** 選んだものが、この効果でどうなるか（例: 墓地へ移す）。効果の中で、選んだものを使っている命令から決める */
function useOfSelection({ source }: Request): string | undefined {
  if (source.type !== "EFFECT_RESOLUTION" || !source.sourceActionId) return undefined;
  const steps = effectStepsOf(source.sourceActionId);
  const selectionIds = steps.filter(([name]) => name === source.effectStepId).map(([, args]) => args.id ?? "discardCards");
  const uses = new Set(selectionIds.map((id) =>
    steps.flatMap(([name, args]) => (args.selection === id || [args.units, args.cards, args.card, args.target].includes(`selection.${id}`) ? USES[name]?.(args) ?? [] : []))[0]
  ));
  return uses.size === 1 ? [...uses][0] : undefined;
}

/** ライフの一番上から何枚かを見て、その中から選ぶ命令か（援軍） */
const looksAtTop = ({ source }: Request): boolean =>
  source.type === "EFFECT_RESOLUTION" && Boolean(source.sourceActionId) &&
  effectStepsOf(source.sourceActionId!).some(([name, args]) => name === source.effectStepId && args.top !== undefined);

/** 何をいくつ選ぶか。書くことがなければ undefined */
export function describeWhatToChoose(request: Request): string | undefined {
  const search = cardSearchOf(request);
  if (search) {
    const looked = search.lookedZones.length > 0 ? `${search.lookedZones.map(zoneLabel).join("と")}には、ありませんでした。` : "";
    return `${looked}${searchedCard(request)} を探す領域を、1つ選びます。見つけたら、残りは見ません。`;
  }
  const use = useOfSelection(request);
  if (isOneUnitRequest(request)) return `${use ?? ""}1体を、${describeChoiceFields(request)}の場から選びます。盤面をタップしても選べます。`;
  if (isRequestChoice(request)) return `${use ?? ""}リクエストを、ステージから1つ選びます。`;
  const position = request.source.type === "EFFECT_RESOLUTION" ? request.source.lifePosition : undefined;
  if (position) return `ライフの${position === "top" ? "一番上" : "一番下"}に置く自分のカードを、上になるものから1枚ずつ選びます。選んだ順は、相手には見えません。`;
  if (isUnitOrderRequest(request)) {
    const { components } = getPresentationRules();
    const what = orderedUnitsOf(request).every((u) => isBulwarkType(u, components)) ? "防壁の順番" : "場の並び";
    return `${what}を、ライフ側の1番目から1つずつ選びます。盤面をタップしても選べます。`;
  }
  if (request.catalog.effectSelections?.some((e) => e.selectionType === "option")) return "どれか1つを選びます。";
  const cards = (request.catalog.effectSelections ?? []).filter((e) => e.selectionType === "card");
  if (cards.length === 0) return undefined;
  const counts = cards.map((e) => e.selectedValues?.length ?? 0);
  const me = request.observation?.players.find((p) => p.playerId === request.playerId);
  const isAllFrom = (zone: readonly (CardView | UnitView)[] = []) => {
    const ids = new Set(zone.flatMap((c) => ("visibility" in c && c.visibility === "KNOWN" ? [c.cardInstanceId] : [])));
    return cards.every((e) => (e.selectedValues ?? []).every((id) => ids.has(id)));
  };
  const count = Math.max(...counts);
  const isOptional = counts.includes(0);
  if (looksAtTop(request)) {
    const seen = new Set(cards.flatMap((e) => e.selectedValues ?? []));
    return `ライフの一番上から見た${seen.size}枚から、${use ?? ""}カードを${count}枚選びます。見たカードは、相手には見えません。`;
  }
  const isFromHand = isAllFrom(me?.handCards);
  if (isFromHand && use === "捨てる") return `自分の手札を${count}枚${isOptional ? "捨ててもよい" : "捨てます"}。`;
  const from = isFromHand ? "自分の手札から" : isAllFrom(me?.grave) ? "自分の墓地から" : "";
  return `${use && from ? `${use}カードを、${from}` : `${from && `${from}、`}カードを`}${count}枚選びます${isOptional ? "。選ばなくてもかまいません" : ""}。`;
}

/** 効果の途中で選ぶ画面の上に出す、どのアクションの効果で、対象はどのユニットで、何をいくつ選ぶのか。文は公式の効果の文 */
export const EffectChoiceNote: React.FC<{ request: Request }> = ({ request }) => {
  // 狭い画面では、公式の文を畳んでおく（開いたままだと、選択肢が画面の下に隠れる）
  const isNarrow = useMediaQuery("(max-width: 639px)");
  const viewer = useSeatViewer();
  const source = sourceRequestOf(request);
  const action = source && getPresentationRules().actions.find((a) => a.id === source.actionId);
  if (!source || !action) return null;
  const { controller } = source;
  const user = request.observation?.players.find((p) => p.playerId === controller)?.name ?? (controller === "p1" ? "Player A" : "Player B");
  const target = targetUnitOf(request);
  const what = describeWhatToChoose(request);
  const effectText = effectTextOf(action);
  return (
    <div data-testid="effect-choice-note" className="mb-2 rounded border border-zinc-200 bg-zinc-50 p-2 text-[11px] text-zinc-800 space-y-1">
      <div className="font-bold">
        <SeatText text={`${user} の「${action.name}」の効果`} />
        {/* AI との対戦では、すぐ左に「相手の」と出ている */}
        {controller !== request.playerId && !viewer && <span className="ml-1.5 rounded bg-zinc-950 text-white px-1.5 py-0.5 text-[10px]">相手のアクション</span>}
      </div>
      {target && <div data-testid="effect-choice-target">対象：<RichCardText text={nameTargetUnit(target, request)} /></div>}
      {what && <div data-testid="effect-choice-what" className="font-bold text-zinc-950">{what}</div>}
      {effectText && (
        <details open={!isNarrow}>
          <summary className="cursor-pointer text-zinc-500">公式の文</summary>
          <div className="whitespace-pre-line text-zinc-600 leading-snug"><RichCardText text={effectText} /></div>
        </details>
      )}
    </div>
  );
};

/** ほかのアクションを先にリクエストしなければならないので、今は選べないアクションがあるときの説明（巨人がいるときの、エンドの前のアタック） */
export const RequiredFirstNote: React.FC<{ request: Request }> = ({ request }) => {
  const required = request.source?.type === "ACTION_REQUEST" ? request.source.requiredFirst ?? [] : [];
  if (required.length === 0) return null;
  const nameAction = (id: string) => `「${getPresentationRules().actions.find((a) => a.id === id)?.name ?? id}」`;
  return (
    <div data-testid="required-first-note" className="rounded border border-zinc-950 bg-white p-2 text-[11px] font-bold text-zinc-950 leading-snug">
      {required.map(({ actionId, before, unitIds }) => (
        <div key={`${actionId} ${before}`}>
          <RichCardText text={`${unitIds.map((id) => nameChoiceUnit(request, id)).join("、")} の能力で、${nameAction(before)}の前に${nameAction(actionId)}をリクエストします。`} />
        </div>
      ))}
    </div>
  );
};

/** 並べ替えの、今の並びと、ここまでに選んだ新しい並び */
export const UnitOrderProgress: React.FC<{ request: Request }> = ({ request }) => {
  const orders = request.catalog.orderSelections ?? [];
  const next = orders.map((o) => o.orderedIds).filter((ids) => ids.length > 0);
  const picked = next[0]?.slice(0, -1) ?? [];
  const waiting = new Set([...picked, ...next.map((ids) => ids[ids.length - 1])]);
  const field = request.observation?.players.find((p) => p.playerId === request.playerId)?.field ?? [];
  const current = field.filter((u) => waiting.has(u.unitId));
  const nameOf = (unit: UnitView) => nameOwnUnit(unit, field);
  const row = (label: string, testId: string, names: string[]) => (
    <div data-testid={testId} className="flex gap-2">
      <span className="shrink-0 w-20 font-bold text-zinc-500">{label}</span>
      <span className="flex flex-wrap gap-1">
        {names.map((name, i) => (
          <span key={i} className={`rounded border px-1.5 py-0.5 ${name === "？" ? "border-dashed border-zinc-300 text-zinc-400" : "border-zinc-300 bg-white text-zinc-900"}`}>
            {i + 1}. <RichCardText text={name} />
          </span>
        ))}
      </span>
    </div>
  );
  return (
    <div data-testid="unit-order-progress" className="mb-2 space-y-1.5 text-[11px] font-mono">
      {row("今の並び", "unit-order-before", current.map(nameOf))}
      {row("新しい並び", "unit-order-after", current.map((_, i) => (picked[i] ? nameOf(current.find((u) => u.unitId === picked[i])!) : "？")))}
    </div>
  );
};
