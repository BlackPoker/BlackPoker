/** 「カードを押して遊ぶ」のときに、卓の札と置き場所を押せるようにする部品。設定がオフのときは、卓に何も足さない */
import React from "react";
import type { TableLink } from "./TableArrows";
import type { OpenDetail } from "./tableTypes";

/** 押す所の名前。card:（自分の手札）、unit:（場のユニットと切札）、req:（ステージ）、player:（ライフ）、zone:（札を置く所）と、pack、rare */
export type PressToken = string;
export const FIELD = "zone:field";
export const BULWARKS = "zone:bulwark";
export const STAGE = "zone:stage";
export const PACK_TOKEN = "pack";
export const RARE_TOKEN = "rare";

export interface PressMark {
  /** 押すと起きること。札の上か、置き場所に書く */
  readonly label?: string;
  /** 置き場所にだけ書く、コスト */
  readonly note?: string;
  readonly isOn?: boolean;
  /** 押せるが、光らせない */
  readonly isQuiet?: boolean;
  /** アタックする兵士に選んだ。決めた後と同じ形（横向き、前に出る、「アタック」の札）に置く */
  readonly isAttacker?: boolean;
  /** 細く縁取る（2枚で使う相手の札） */
  readonly isSoft?: boolean;
}

export interface TablePress {
  /** 押せる所。省くと、選ぶ欄の印（unitSelectionMarkers）を使う */
  readonly marks?: ReadonlyMap<PressToken, PressMark>;
  readonly onPress: (token: PressToken) => void;
  /** まだ決めていない、ブロックの組。決めた後と同じ矢印で結ぶ */
  readonly links?: readonly TableLink[];
  /** 卓の上に重ねるボタンと窓。open は、札を大きく見る窓を開く */
  readonly overlay: (open: OpenDetail) => React.ReactNode;
}

export const markClass = (mark: PressMark | undefined): string =>
  !mark ? "" : `bp-pressable ${mark.isQuiet ? "" : mark.isSoft ? "bp-soft" : "bp-selectable"} ${mark.isOn ? "bp-selected" : ""}`;

/** 押せる所なら、ボタンの形にする。押せない所には、何も足さない */
export function pressProps(press: TablePress | undefined, token: PressToken, name: string): React.HTMLAttributes<HTMLElement> {
  const mark = press?.marks?.get(token);
  if (!press || !mark) return {};
  const act = () => press.onPress(token);
  return {
    role: "button",
    tabIndex: 0,
    "aria-label": mark.label ? `${name} ${mark.label}` : name,
    "aria-pressed": Boolean(mark.isOn),
    "data-anchor": token,
    onClick: act,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      e.stopPropagation();
      act();
    },
  } as React.HTMLAttributes<HTMLElement>;
}

export const MarkLabel: React.FC<{ mark?: PressMark }> = ({ mark }) =>
  mark?.label ? <span className="bp-badge bp-press-label" data-testid="press-label">{mark.label}</span> : null;

/** 札を置く所。押すと、書いてあるアクションになる */
export const PressZone: React.FC<{ press?: TablePress; token: PressToken; style?: React.CSSProperties }> = ({ press, token, style }) => {
  const mark = press?.marks?.get(token);
  if (!press || !mark) return null;
  return (
    <button type="button" className="bp-press-zone" data-testid={`press-${token}`} data-anchor={token} style={style} onClick={() => press.onPress(token)}>
      <b>{mark.label}</b>
      {mark.note && <small>{mark.note}</small>}
    </button>
  );
};
