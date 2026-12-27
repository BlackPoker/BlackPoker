import React, { useRef } from "react";
import { PixelSprite, Snore } from "./PixelSprite";
import { spriteKindOf, spritePoseOf, SpriteUnit } from "./sprites";

export interface UnitSpriteProps {
  readonly unit: SpriteUnit;
  readonly owner: string;
  readonly role?: string;
  /** キーカードの真ん中が、ユニットの真ん中からずれている長さ（カードの幅を1とする） */
  readonly shift: number;
  /** 相手が伏せたユニットか。ID が並びの番号で、前と同じユニットかは分からないので、倒れる、起きるの動きを出さない */
  readonly isAnonymous?: boolean;
}

/** 札の上に立つキャラクター。飾りなので、読み上げと、押すことには関わらない */
export const UnitSprite: React.FC<UnitSpriteProps> = ({ unit, owner, role, shift, isAnonymous = false }) => {
  const kind = spriteKindOf(unit);
  const pose = spritePoseOf(unit, role);
  const isDrive = unit.state === "drive";
  // 倒れる、起きるの動きは、姿が変わったときだけ。席を替えて描き直したときには出さない
  const last = useRef({ pose, hasTurned: false });
  if (last.current.pose !== pose) last.current = { pose, hasTurned: !isAnonymous };
  const step = `calc(var(--card) * ${Number(shift.toFixed(3))})`;
  return (
    <span
      key={pose}
      className={`bp-sprite bp-sprite-${pose} ${unit.face === "down" ? "bp-sprite-down" : ""} ${last.current.hasTurned ? "bp-sprite-turned" : ""}`}
      data-testid="unit-sprite"
      data-sprite={kind}
      data-pose={pose}
      aria-hidden="true"
      style={shift === 0 ? undefined : isDrive ? { marginTop: step } : { marginLeft: step }}
    >
      <PixelSprite kind={kind} pose={pose} owner={owner} />
      {pose === "sleep" && <Snore />}
    </span>
  );
};
