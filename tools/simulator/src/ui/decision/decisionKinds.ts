import type { DecisionRequest } from "../../domain/decision/DecisionRequest";
import type { DecisionSource } from "../../domain/decision/DecisionSource";

/** 判断の種類ごとに、画面でどう見せるか */
export interface DecisionKindView {
  /** action：行動の一覧から組み立てる画面。choice：選択肢を並べて1つ選ぶ画面 */
  readonly layout: "action" | "choice";
  /** 操作パネルの左上の印 */
  readonly badge: string;
  /** 操作パネルの見出し。省くと、選択肢の中身（ブロッカー、ユニット、切札など）から決める */
  readonly title?: string;
  /** スマートフォンで下から開く画面の見出し（「Player A の」に続く） */
  readonly sheetTitle: string;
  /** スマートフォンの下の帯：プレイヤーの後に付ける言葉と、右の印（省くと選択肢の数） */
  readonly dockLabel?: string;
  readonly dockBadge?: string;
  /** スマートフォンの下の帯のボタン。省くと「行動を選ぶ」 */
  readonly dockButton?: string;
}

/**
 * 判断の種類の表。DecisionSource に種類を足すと、ここに足すまで型エラーになる（足し忘れて「行動選択」と出るのを防ぐ。#719 の5）。
 */
const DECISION_KINDS: Record<DecisionSource["type"], DecisionKindView> = {
  ACTION_REQUEST: { layout: "action", badge: "DECISION", title: "行動選択", sheetTitle: "行動選択" },
  EFFECT_RESOLUTION: { layout: "choice", badge: "EFFECT SELECTION", sheetTitle: "効果・対象選択", dockLabel: "効果選択", dockBadge: "EFFECT", dockButton: "効果・割当てを選択" },
  ZONE_TOP_SELECTION: { layout: "choice", badge: "ZONE TOP SELECTION", title: "墓地TOPを選択", sheetTitle: "墓地TOP選択", dockLabel: "墓地TOP", dockBadge: "ZONE TOP", dockButton: "効果・割当てを選択" },
  TRIGGER_ORDER: { layout: "choice", badge: "TRIGGER ORDER", title: "誘発の順番を選択", sheetTitle: "誘発の順番", dockLabel: "誘発の順番", dockBadge: "TRIGGER", dockButton: "順番を選ぶ" },
  // 操作パネルは SetupSelectionPanel が出す（見出しと文は、何を選ぶかで決まる）
  SETUP_SELECTION: { layout: "choice", badge: "SETUP", title: "始める前の選択", sheetTitle: "始める前の選択", dockLabel: "始める前の選択", dockBadge: "SETUP", dockButton: "選択肢を見る" },
};

/**
 * 判断の種類の見せ方。表にない種類（新しいエンジンの依頼を古い画面で開いたときなど）は「行動選択」とは出さず、
 * そうと分かる見出しにする。選択肢は中身に合う並べ方で出すので、選ぶことはできて、対戦は止まらない。
 */
export function describeDecisionKind({ source, patterns }: Pick<DecisionRequest, "source" | "patterns">): DecisionKindView {
  const type: string | undefined = source?.type;
  if (type === undefined) return DECISION_KINDS.ACTION_REQUEST;
  if (Object.prototype.hasOwnProperty.call(DECISION_KINDS, type)) return DECISION_KINDS[type as DecisionSource["type"]];
  return {
    layout: patterns.some((p) => p.actionSelectionRef !== undefined) ? "action" : "choice",
    badge: "UNKNOWN",
    title: `判断（この画面がまだ知らない種類：${type}）`,
    sheetTitle: "知らない種類の判断",
    dockLabel: "知らない種類の判断",
    dockBadge: type,
    dockButton: "選択肢を見る",
  };
}
