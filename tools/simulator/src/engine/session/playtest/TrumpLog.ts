import type { CanonicalGameEvent, CardMovedEvent, UnitTransformedEvent } from "../../../domain/log/CanonicalMatchLog";
import type { CombatResult } from "../../../domain/rules/DamageJudgeResult";
import type { ComponentDefinition } from "../../../domain/rules/RulePackage";
import { formatCardList } from "../../rules/cardUtils";
import { resolveTrumpComponent } from "../../rules/trumpUtils";
import { getPresentationRules } from "./PresentationRules";

/**
 * 切札に関わる記録の文。名前と能力は、ルールの定義から引く（切札やアクションの名前を書いた分岐は作らない）。
 * viewer は記録を見る人。undefined は、2人で1つの記録を見る対戦（Human vs Human）で、2人とも見てよいものだけを書く。
 */

type PlayerName = (playerKey: string) => string;

export interface TrumpChange {
  readonly playerKey: string;
  readonly unitId: string;
  readonly to: "up" | "down" | "grave";
  /** 例: "Player A の 要塞 ♣9"。見えない札は「裏切札」 */
  readonly label: string;
  readonly text: string;
  readonly requestId?: string;
  /** 記録の何番目で動いたか。記録になければ -1 */
  readonly at: number;
}

const CHANGE_TEXT: Record<TrumpChange["to"], string> = {
  up: "が表になりました",
  down: "が裏になりました",
  grave: "が墓地へ送られました",
};

const playerKeys = (state: any): string[] => Object.keys(state?.players ?? {});
const trumpsOf = (state: any, key: string): any[] => state?.players?.[key]?.trumps ?? [];

const trumpComponent = (unit: any): ComponentDefinition | undefined => resolveTrumpComponent(unit, getPresentationRules().components);

/** 切札を動かした記録か */
function isMoveOf(trump: any, e: CanonicalGameEvent): e is UnitTransformedEvent | CardMovedEvent {
  return (e.type === "unit.transformed" && e.sourceUnitId === trump.unitId) || (e.type === "card.moved" && (trump.cards ?? []).some((c: any) => c.id === e.cardId));
}

/** 切札の名前（例: Player B の 要塞 ♣9）。裏切札の札は、持ち主が見るときだけ書く */
function trumpLabel(trump: any, ownerKey: string, viewer: string | undefined, playerName: PlayerName): string {
  const isPublic = trump.face !== "down" || viewer === ownerKey;
  return `${playerName(ownerKey)} の ${trumpComponent(trump)?.name ?? "切札"}${isPublic ? ` ${formatCardList(trump.cards)}` : ""}`;
}

const zoneOf = (place: CardMovedEvent["to"]) => (place.kind === "zone" ? place.zone : undefined);

/** 前と後の盤面を比べて、表・裏・墓地になった切札と、墓地から置かれた切札（再生）を拾う。場に出た切札（2枚組の兵士）は、場に出たユニットの行に書く */
export function findTrumpChanges(prevState: any, nextState: any, viewer: string | undefined, playerName: PlayerName, events: readonly CanonicalGameEvent[] = []): TrumpChange[] {
  const changes: TrumpChange[] = [];
  for (const playerKey of playerKeys(prevState)) {
    for (const before of trumpsOf(prevState, playerKey)) {
      const after = trumpsOf(nextState, playerKey).find((t) => t.unitId === before.unitId);
      if (after && after.face === before.face) continue;
      const moved = events.find((e): e is UnitTransformedEvent | CardMovedEvent => isMoveOf(before, e));
      if (!after && moved?.type === "card.moved" && zoneOf(moved.to) === "field") continue;
      const to = !after ? "grave" : after.face === "down" ? "down" : "up";
      // 表だったか、表になった札は、2人とも見ている。伏せたまま動いた札の中身は、持ち主だけが知っている
      const seen = to === "up" ? after : before;
      const label = trumpLabel(seen, playerKey, viewer, playerName);
      changes.push({ playerKey, unitId: before.unitId, to, label, text: `${label} ${CHANGE_TEXT[to]}`, requestId: moved?.cause?.requestId, at: moved ? events.indexOf(moved) : -1 });
    }
    for (const placed of trumpsOf(nextState, playerKey)) {
      const at = events.findIndex((e) => e.type === "card.moved" && zoneOf(e.from) === "grave" && zoneOf(e.to) === "trump" && isMoveOf(placed, e));
      if (at < 0 || trumpsOf(prevState, playerKey).some((t) => t.unitId === placed.unitId)) continue;
      const label = trumpLabel(placed, playerKey, viewer, playerName);
      changes.push({ playerKey, unitId: placed.unitId, to: placed.face, label, text: `${label} が墓地から${placed.face === "up" ? "表" : "裏"}切札として置かれました`, requestId: (events[at] as CardMovedEvent).cause?.requestId, at });
    }
  }
  return changes;
}

/** 表切札のうち、能力 has を持つものの「Player A の 革命」 */
function faceUpTrumpsWith(state: any, has: (component: ComponentDefinition) => boolean, playerName: PlayerName, keys = playerKeys(state)): string[] {
  return keys.flatMap((key) =>
    trumpsOf(state, key)
      .filter((t) => t.face !== "down")
      .map(trumpComponent)
      .filter((c) => c !== undefined && has(c))
      .map((c) => `${playerName(key)} の ${c!.name}`)
  );
}

/** 判定の規則ごとの説明。規則が増えると、ここに足すまで型エラーになる */
const JUDGE_RULE_TEXT: Record<Exclude<NonNullable<CombatResult["ruleVariant"]>, "normal">, string> = {
  revolution: "判定が逆になりました（大きい方が墓地へ）",
};

/** ダメージ判定の規則を変えた切札の文。規則が変わっていないときと、同じ大きさで結果が変わらないときは undefined */
export function describeJudgeRule(combat: CombatResult, state: any, playerName: PlayerName): string | undefined {
  const { ruleVariant, differenceDamage } = combat;
  if (!ruleVariant || ruleVariant === "normal" || combat.attackerMovedToGrave === combat.blockersMovedToGrave.length > 0) return undefined;
  const sources = faceUpTrumpsWith(state, (c) => (c.abilities ?? []).some((a) => a.damageJudgeModifier?.rule === ruleVariant), playerName);
  const damage = differenceDamage ? `。差の ${differenceDamage.amount} 点のダメージを ${playerName(differenceDamage.targetPlayerKey)} が受けます` : "";
  return `${sources.length > 0 ? `${sources.join("、")} で、` : ""}${JUDGE_RULE_TEXT[ruleVariant]}${damage}`;
}

/** 効果の手順（if などの中も含む）から、dealDamage の対象を集める */
function damageTargets(effect: any): string[] {
  if (!effect || typeof effect !== "object") return [];
  if (Array.isArray(effect)) return effect.flatMap(damageTargets);
  const own = typeof effect.dealDamage?.target === "string" ? [effect.dealDamage.target] : [];
  return [...own, ...Object.values(effect).flatMap(damageTargets)];
}

/**
 * dealDamage の対象の言葉が、どのプレイヤーか。分からなければ undefined（防いだとは書かない）。
 * 対象のユニットは、ダメージの前に場を離れることがある（死の槍）。そのときは、効果の記録で、だれの場から動いたかを見る。
 */
function damagedPlayer(target: string, request: any, state: any, effect: readonly CanonicalGameEvent[]): string | undefined {
  const targets: any[] = request.targets ?? [];
  if (target === "targetPlayer") return targets.find((t) => t.type === "player")?.targetPlayerKey;
  if (target !== "targetOwner") return undefined;
  const unitId = targets.find((t) => t.type === "unit")?.unitId;
  const owner = playerKeys(state).find((key) => [...(state.players[key].field ?? []), ...trumpsOf(state, key)].some((u) => u.unitId === unitId));
  if (owner) return owner;
  const movedFrom = new Set(effect.flatMap((e) => (e.type === "card.moved" && e.from.kind === "zone" && (e.from.zone === "field" || e.from.zone === "trump") ? [e.from.playerId] : [])));
  return movedFrom.size === 1 ? [...movedFrom][0] : undefined;
}

/**
 * 切札が防いだダメージの文。効果を発揮したリクエストにだけ使う。
 * エンジンは、ダメージのないアクションでも「防ぐ人」を決めておくので、効果にその人へのダメージがあるときだけ書く。
 */
export function describePreventedDamage(request: any, state: any, effect: readonly CanonicalGameEvent[], playerName: PlayerName): string[] {
  const protectedPlayers: readonly string[] = request.damagePreventedFor ?? [];
  if (protectedPlayers.length === 0) return [];
  const hit = new Set(damageTargets(request.action?.effect).map((t) => damagedPlayer(t, request, state, effect)));
  return protectedPlayers
    .filter((key) => hit.has(key))
    .map((key) => {
      const sources = faceUpTrumpsWith(state, (c) => (c.abilities ?? []).some((a) => a.preventDamage), playerName, [key]);
      return `${sources.join("、") || playerName(key)} が、「${request.action?.name ?? request.actionId}」のダメージを防ぎました`;
    });
}

const STATE_TEXT: Record<string, string> = { charge: "チャージ状態", drive: "ドライブ状態" };

/**
 * 切札が、このアクションの効果で向きを変えることを止めていれば、その文（喪失）。止められたユニットがなければ書かない。
 * before は切札を見る盤面（解決の前）、after は止められたユニットを見る盤面（解決の後）。
 */
export function describePreventedStateChange(request: any, before: any, after: any, playerName: PlayerName): string[] {
  const abilityOf = (c: ComponentDefinition) => (c.abilities ?? []).map((a) => a.preventStateChange).find((a) => a?.actionId === request.actionId);
  const sources = faceUpTrumpsWith(before, (c) => abilityOf(c) !== undefined, playerName);
  const prevented = getPresentationRules().components.map(abilityOf).find((a) => a !== undefined)?.state;
  if (sources.length === 0 || !after.players[request.controller].field.some((u: any) => u.state !== prevented)) return [];
  return [`${sources.join("、")} が、「${request.action?.name ?? request.actionId}」で ${playerName(request.controller)} のキャラクターが${STATE_TEXT[prevented]}になるのを止めました`];
}

/** 切札で使えるようになるアクション（革命ドロー、反撃など）なら、その名前 */
export function trumpActionName(actionId: string | undefined): string | undefined {
  const { components, actions } = getPresentationRules();
  if (!actionId || !components.some((c) => c.type === "trump" && c.actions?.includes(actionId))) return undefined;
  return actions.find((a) => a.id === actionId)?.name;
}
