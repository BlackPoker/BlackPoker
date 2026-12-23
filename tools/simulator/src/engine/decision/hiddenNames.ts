import { PlayerObservation } from "../../domain/decision/PlayerObservation";
import { FOG_GROUP_TARGETS } from "../../domain/rules/FogTargets";

/**
 * 見えない札とユニットの「見せる名前」を作り、エンジンに戻すときに元の ID へ直す。
 *
 * 札の本当の ID にはマークと数字が入っている（例: p2-c-C10）ので、見えない人には渡さない。
 * ユニットの本当の ID は通し番号（unitIds.ts）で、札の ID は入っていないが、伏せたユニットを番号で追えないように、同じように付け替える。
 * 代わりに、持ち主・置き場・並びの番号だけで名前を作る（例: hidden-p2-hand-0、hidden-p2-field-2）。
 * 並びの番号なので、一度見えた札が見えない所へ動いた後に、名前で追うことはできない。
 *
 * 置き場は名前で決め打ちせず、プレイヤーが持つ配列を全部見る。伏せたユニットの置き場が増えても、ここは直さなくてよい。
 */

export function hiddenName(ownerKey: string, zone: string, ...position: number[]): string {
  return ["hidden", ownerKey, zone, ...position].join("-");
}

/** 伏せてあるユニットの、本当の ID → 見せる名前。viewer を渡すと、viewer のもの（中身を見てよい）を除く */
function faceDownUnitNames(state: any, viewer?: string): Map<string, string> {
  const names = new Map<string, string>();
  for (const [ownerKey, player] of Object.entries<any>(state?.players ?? {})) {
    if (ownerKey === viewer) continue;
    for (const [zone, entries] of Object.entries<any>(player ?? {})) {
      if (!Array.isArray(entries)) continue;
      entries.forEach((unit, index) => {
        if (unit?.unitId && unit.face === "down") names.set(unit.unitId, hiddenName(ownerKey, zone, index));
      });
    }
  }
  return names;
}

const isWordChar = (c: string | undefined) => c !== undefined && /[0-9A-Za-z]/.test(c);

/** 文字列の中の ID を置き換える。手の名前（patternId）のように、ID を中に含む文字列もある */
function replaceInText(text: string, names: Map<string, string>): string {
  const exact = names.get(text);
  if (exact !== undefined) return exact;
  let result = text;
  for (const [from, to] of names) {
    for (let at = result.indexOf(from); at !== -1; at = result.indexOf(from, at)) {
      // u-1 を探して u-10 に当たったときなどは、別の ID なので置き換えない
      const isWholeId = !isWordChar(result[at - 1]) && !isWordChar(result[at + from.length]);
      if (isWholeId) result = result.slice(0, at) + to + result.slice(at + from.length);
      at += isWholeId ? to.length : from.length;
    }
  }
  return result;
}

/** value の中の文字列を全部見て置き換える。変わった所だけ写しを作り、変わらなければ同じものを返す */
function replaceDeep<T>(value: T, names: Map<string, string>, replace = replaceInText): T {
  if (names.size === 0) return value;
  if (typeof value === "string") return replace(value, names) as T;
  if (!value || typeof value !== "object") return value;
  let copy: any;
  for (const key of Object.keys(value)) {
    const before = (value as any)[key];
    const after = replaceDeep(before, names, replace);
    if (after !== before) (copy ??= Array.isArray(value) ? [...value] : { ...value })[key] = after;
  }
  if (!copy) return value;
  return Object.isFrozen(value) ? Object.freeze(copy) : copy;
}

/** viewer から見えないユニットの ID を、見せる名前に置き換える。AI と画面に渡す直前に使う */
export function hideUnitIds<T>(value: T, state: any, viewer: string): T {
  return replaceDeep(value, faceDownUnitNames(state, viewer));
}

/**
 * 観測（PlayerObservation）から、viewer に見えないユニットの ID を消す。
 * 対象にした後で場を離れたユニットの ID も消す（手札に戻った防壁の中身が、対象の ID から読めてしまうため）。
 * フォースのフォグの対象（自分の兵士全て）は、ユニットの ID ではないので、そのまま残す。
 */
export function hideUnitIdsInObservation(observation: PlayerObservation, state: any): PlayerObservation {
  const names = faceDownUnitNames(state, observation.viewerPlayerId);
  const onBoard = new Set(observation.players.flatMap((p) => Object.values(p).flat()).map((entry: any) => entry?.unitId));
  const referred = [
    ...observation.players.flatMap((p) => [...p.fog.map((f) => f.bindings?.target), ...p.field.map((u) => u.battle?.blocksUnitId)]),
    ...[...observation.stageRequests, observation.effectSourceRequest].map((r) => r?.target?.targetUnitId),
  ];
  let gone = 0;
  for (const id of referred) {
    if (typeof id === "string" && !onBoard.has(id) && !names.has(id) && !FOG_GROUP_TARGETS.has(id)) names.set(id, `hidden-gone-${gone++}`);
  }
  // 観測の中の ID は、いつも1つの値になっている。分裂したユニットの ID は元のユニットの ID を含むので、一部だけの一致では置き換えない
  return replaceDeep(observation, names, (text) => names.get(text) ?? text);
}

/** 見せる名前を本当の ID に戻す。AI と画面から選んだものを受け取った直後（盤面が変わる前）に使う */
export function revealUnitIds<T>(value: T, state: any): T {
  const ids = new Map([...faceDownUnitNames(state)].map(([id, name]) => [name, id]));
  return replaceDeep(value, ids);
}
