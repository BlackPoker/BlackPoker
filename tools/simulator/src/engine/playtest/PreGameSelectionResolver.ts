/** 対戦を始めるときに、選んだ札がそろっているか調べる。画面に出す文は、ここで作る。 */
import {
  getPreGameCardKinds,
  getRequiredCount,
  PRE_GAME_SEATS,
  PreGameSeat,
  PreGameSelections,
  PreGameSelectionField,
  SelectionsBySeat,
} from "../regulation/PreGameCardKinds";
import {
  findSharedCards,
  pickKindAutomatically,
  PreGameSelectionContext,
  validateKind,
} from "../regulation/PreGameMatchSelections";
import type { PlaytestMatchMode } from "./PlaytestSeatController";

export interface PreGameSelectionRejection {
  readonly title: string;
  readonly message: string;
  readonly details?: string;
  /** 対戦のログにも書くか */
  readonly logged: boolean;
}

export type PreGameSelectionOutcome =
  | { readonly ok: true; readonly selections: PreGameSelections }
  | { readonly ok: false; readonly rejection: PreGameSelectionRejection };

/**
 * 選んだ札を調べ、使う札を決める。AI の席の札は、選ばれていなければ自動で選ぶ。
 *
 * `matchMode` がないのは、再生や試験など、画面のない始め方。このときは、既定の札がある種類（レアカード）は
 * 選ばなくてよく、ない種類（シナリオ手札）は、両方の席の札が要る。
 */
export function resolvePreGameSelections(
  requested: PreGameSelections,
  context: PreGameSelectionContext,
  matchMode?: PlaytestMatchMode
): PreGameSelectionOutcome {
  const reject = (title: string, message: string, details?: string, logged = true): PreGameSelectionOutcome => ({
    ok: false,
    rejection: { title, message, ...(details !== undefined ? { details } : {}), logged },
  });
  const isAiSeat = (seat: PreGameSeat) => matchMode === "humanVsAi" && seat === "p2";
  const ownerOf = (seat: PreGameSeat) =>
    isAiSeat(seat) ? "AIの" : matchMode === "humanVsAi" ? "プレイヤーの" : seat === "p1" ? "Player A の" : "Player B の";

  const accepted: { [F in PreGameSelectionField]?: SelectionsBySeat } = {};
  for (const kind of getPreGameCardKinds()) {
    const { field, label } = kind;
    const count = getRequiredCount(kind, context.setup);
    const given = requested[field];

    if (count === 0) {
      if (given?.p1?.length > 0 || given?.p2?.length > 0) {
        return reject(`${label}設定エラー`, `${label}が不要な環境ですが、選択が指定されています。`);
      }
      continue;
    }

    const title = `${label}選択エラー (${kind.englishLabel} Selection Error)`;
    if (!matchMode && kind.defaultSelections) {
      // 渡された席だけを調べ、渡されていない席は、対戦の準備が既定の札で補う
      for (const seat of PRE_GAME_SEATS) {
        if (given?.[seat] === undefined || given[seat] === null) continue;
        const { valid, errors } = validateKind(kind, context, given[seat]);
        if (!valid) return reject(`${label}選択エラー`, errors.join(", "), undefined, false);
      }
      const bothSeats = () => ({
        p1: pickKindAutomatically(kind, context, accepted, "p1"),
        p2: pickKindAutomatically(kind, context, accepted, "p2"),
      });
      accepted[field] = given?.p1 || given?.p2 ? given : bothSeats();
    } else {
      if (!matchMode && !given?.p1 && !given?.p2) {
        return reject(title, `${label}の選択が必要です (Player A, Player B 共に未指定)。`, `必要枚数: 各${count}枚`);
      }
      const chosen: { [S in PreGameSeat]?: SelectionsBySeat[S] } = {};
      for (const seat of PRE_GAME_SEATS) {
        const selections =
          given?.[seat] ?? (isAiSeat(seat) ? pickKindAutomatically(kind, context, accepted, seat) : undefined);
        if (!isAiSeat(seat) && selections?.length !== count) {
          const reason =
            selections && !matchMode
              ? `の枚数が不正です (指定: ${selections.length}枚, 必要: ${count}枚)。`
              : "が選択されていません。";
          return reject(title, `${ownerOf(seat)}${label}${reason}`, `必要枚数: ${count}枚`);
        }
        const { valid, errors } = validateKind(kind, context, selections);
        if (!valid) {
          const reasons = errors.join(", ");
          return isAiSeat(seat)
            ? reject(`AI${label}設定エラー`, `AIの${label}設定が不正です: ${reasons}`)
            : reject(title, `${ownerOf(seat)}${label}選択が不正です: ${reasons}`, reasons);
        }
        chosen[seat] = selections;
      }
      accepted[field] = chosen;
    }

    for (const seat of PRE_GAME_SEATS) {
      const shared = findSharedCards(kind, accepted, seat);
      if (!shared) continue;
      const reasons = shared.errors.join(", ");
      const message = `${ownerOf(seat)}${label}と${shared.earlierKind.label}で重複があります: ${reasons}`;
      return isAiSeat(seat)
        ? reject("AI物理カード重複エラー", message)
        : reject("物理カード重複エラー (Mutual Exclusion Error)", message, reasons);
    }
  }
  return { ok: true, selections: accepted };
}
