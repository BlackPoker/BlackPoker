import React from "react";
import { PALETTE, TEAMS } from "./spriteData";
import { drawSprite, SpriteKind, SpritePose } from "./sprites";

export interface PixelSpriteProps {
  readonly kind: SpriteKind;
  readonly pose: SpritePose;
  readonly owner: string;
  readonly className?: string;
}

/** ドット絵を1つ描く。1点の大きさは CSS の --px。2コマを重ねて置き、交互に見せる（anime.css） */
export const PixelSprite: React.FC<PixelSpriteProps> = ({ kind, pose, owner, className = "" }) => {
  const { width, height, frames } = drawSprite(kind, pose);
  const team = TEAMS[owner] ?? TEAMS.p1;
  return (
    <svg
      aria-hidden="true"
      className={`bp-pixels ${className}`}
      viewBox={`0 0 ${width} ${height}`}
      shapeRendering="crispEdges"
      style={{ width: `calc(var(--px) * ${width})`, height: `calc(var(--px) * ${height})` }}
    >
      {frames.map((paths, i) => (
        <g key={i} className={`bp-frame-${i}`}>
          {paths.map(({ ink, path }) => <path key={ink} fill={team[ink] ?? PALETTE[ink]} d={path} />)}
        </g>
      ))}
    </svg>
  );
};

/** 寝息。文字なので、ドットにしない */
export const Snore: React.FC = () => (
  <span className="bp-snore" aria-hidden="true"><i>Z</i><i>z</i><i>z</i></span>
);
