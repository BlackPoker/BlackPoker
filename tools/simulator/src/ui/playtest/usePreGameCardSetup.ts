import { useState } from "react";
import { PlaytestMatchMode } from "../../engine/playtest/PlaytestSeatController";
import {
  PRE_GAME_SEATS,
  PreGameCardKind,
  PreGameSeat,
  PreGameSelectionField,
  PreGameSelections,
  SelectionsBySeat,
} from "../../engine/regulation/PreGameCardKinds";
import { PreGameCardCandidate } from "../../engine/regulation/PreGameCardSelection";
import { CardOccurrenceSelection } from "../../engine/regulation/SimulatorDeckProfileResolver";

/** 対戦の前に選ぶ札の、1つの種類 */
export interface PreGameCardSetupEntry {
  readonly kind: PreGameCardKind & { readonly field: PreGameSelectionField };
  /** 選ぶ枚数 */
  readonly count: number;
  /** 確定済みの選択 */
  readonly confirmed?: SelectionsBySeat;
  /** 使ってよい札。書かなければ、デッキのどの札でもよい */
  readonly isSelectable?: (candidate: PreGameCardCandidate) => boolean;
  /** 勧める札。先に並べる。書かなければ、分けない */
  readonly isPreferred?: (candidate: PreGameCardCandidate) => boolean;
  readonly onConfirm?: (selections: SelectionsBySeat) => void;
  readonly onReset?: () => void;
}

/** 今すること：`seat` が `entry` を選ぶ、Player B に画面を渡す、全部選び終わった */
export type PreGameCardTurn =
  | { readonly type: "pick"; readonly seat: PreGameSeat; readonly entry: PreGameCardSetupEntry }
  | { readonly type: "handoff" }
  | { readonly type: "done" };

export interface PreGameCardSetup {
  readonly entries: readonly PreGameCardSetupEntry[];
  readonly turn: PreGameCardTurn;
  /** 画面で札を選ぶ席（人対 AI では p1 だけ） */
  readonly seats: readonly PreGameSeat[];
  readonly getPicked: (entry: PreGameCardSetupEntry, seat: PreGameSeat) => readonly CardOccurrenceSelection[] | undefined;
  readonly hasPicked: (entry: PreGameCardSetupEntry, seat: PreGameSeat) => boolean;
  /** 今の番の席が選んだ札を決める */
  readonly pick: (selections: readonly CardOccurrenceSelection[]) => void;
  /** Player B が画面を受け取った */
  readonly proceed: () => void;
  readonly reset: (entry: PreGameCardSetupEntry) => void;
  /** 選びかけか。この画面を作り直すと消えるものがあるとき（人対 AI では、選び終わった種類は残る） */
  readonly isPicking: boolean;
  /** 札を押した（まだ決めていない） */
  readonly touch: () => void;
}

interface Progress {
  readonly key: string;
  /** 人どうしで、2人とも選び終わるまで、ここだけに置く札 */
  readonly drafts: PreGameSelections;
  readonly handedOver: boolean;
  readonly isTouched: boolean;
}

/**
 * 対戦の前に札を選ぶ順を決める。
 *
 * 人どうしのときは、Player A が全部の種類を選んでから、画面を1回だけ渡し、Player B が全部選ぶ
 * （公式の始め方も、1人が続けて選ぶ書き方）。種類ごとに渡すと、A の番の画面を B が見てしまう。
 * 相手の札が画面に戻らないように、次の2つも守る。
 * - 2人とも選び終わるまで、選んだ札を `onConfirm` で渡さない（途中で画面が作り直されても、残らない）。
 * - やり直しは、どの種類からでも、2人分を全部消して、初めから選ぶ。
 */
export function usePreGameCardSetup(
  entries: readonly PreGameCardSetupEntry[],
  matchMode: PlaytestMatchMode,
  /** 形式など、変わったら選び直しになるもの */
  resetKey: string
): PreGameCardSetup {
  // 確定済みの枚数も入れる。先に入っていた札（共有 URL など）だけが外で空になると、番が Player A に戻る。
  // そのとき、ここに置いた札と「渡した」の印が残っていると、相手に見えてしまう
  const confirmedCounts = ({ confirmed }: PreGameCardSetupEntry) => PRE_GAME_SEATS.map((seat) => confirmed?.[seat]?.length ?? 0).join(":");
  const key = [resetKey, matchMode, ...entries.map((e) => `${e.kind.field}:${e.count}:${confirmedCounts(e)}`)].join("|");
  const start: Progress = { key, drafts: {}, handedOver: false, isTouched: false };
  const [stored, setProgress] = useState(start);
  const progress = stored.key === key ? stored : start;
  if (progress !== stored) setProgress(progress);

  const seats = matchMode === "humanVsHuman" ? PRE_GAME_SEATS : PRE_GAME_SEATS.slice(0, 1);
  const pickedIn = (drafts: PreGameSelections, { kind, confirmed }: PreGameCardSetupEntry, seat: PreGameSeat) =>
    drafts[kind.field]?.[seat] ?? confirmed?.[seat];
  const findTurn = (drafts: PreGameSelections): PreGameCardTurn => {
    for (const seat of seats) {
      const entry = entries.find((e) => (pickedIn(drafts, e, seat)?.length ?? 0) !== e.count);
      if (entry) return seat === "p2" && !progress.handedOver ? { type: "handoff" } : { type: "pick", seat, entry };
    }
    return { type: "done" };
  };
  const turn = findTurn(progress.drafts);

  const hasConfirmed = matchMode === "humanVsHuman" && entries.some(({ confirmed }) => PRE_GAME_SEATS.some((seat) => confirmed?.[seat]?.length));

  return {
    entries,
    turn,
    seats,
    isPicking: turn.type !== "done" && (progress.isTouched || hasConfirmed),
    touch: () => setProgress({ ...progress, isTouched: true }),
    getPicked: (entry, seat) => pickedIn(progress.drafts, entry, seat),
    hasPicked: (entry, seat) => (pickedIn(progress.drafts, entry, seat)?.length ?? 0) === entry.count,
    pick: (selections) => {
      if (turn.type !== "pick") return;
      const { seat, entry } = turn;
      const { field } = entry.kind;
      const drafts = { ...progress.drafts, [field]: { ...progress.drafts[field], [seat]: selections } };
      // 人対 AI では、見せて困る相手がいないので、1種類ずつ渡す
      if (matchMode === "humanVsHuman" && findTurn(drafts).type !== "done") return setProgress({ ...progress, drafts });
      for (const each of entries) {
        if (!drafts[each.kind.field]) continue;
        each.onConfirm?.(Object.fromEntries(seats.map((s) => [s, pickedIn(drafts, each, s)])));
      }
      setProgress(start);
    },
    proceed: () => setProgress({ ...progress, handedOver: true }),
    reset: (entry) => {
      // 後の種類は、この種類で選んだ札を見て選んでいるので、一緒に選び直す
      const from = matchMode === "humanVsHuman" ? 0 : entries.indexOf(entry);
      entries.slice(from).forEach((each) => each.onReset?.());
      setProgress(start);
    },
  };
}
