import React, { useEffect } from "react";
import { RichCardText } from "../common/RichCardText";
import { PlayingCard } from "../table/PlayingCard";
import type { SceneCard } from "./animeScenes";
import { PixelSprite, Snore } from "./PixelSprite";
import { SeatTag, teamStyle } from "./seat";
import type { PlayingScene } from "./useAnimeQueue";

export interface AnimeCutInProps {
  readonly playing: PlayingScene;
  /** 手前に座っている人。その人のアクションは手前から、相手のアクションは奥から札が出る */
  readonly bottomPlayer: string;
  /** 今の演出を飛ばす */
  readonly onSkip: () => void;
  /** 残りも全部飛ばす（Esc キー） */
  readonly onSkipAll: () => void;
}

const Cards: React.FC<{ cards: readonly SceneCard[]; owner: string; className: string }> = ({ cards, owner, className }) =>
  cards.length === 0 ? null : (
    <span className={`bp-cutin-cards ${className}`}>
      {cards.map((card, i) => (
        <PlayingCard key={i} card={card} owner={owner} style={{ marginLeft: i === 0 ? undefined : "calc(var(--card) * -0.55)" }} />
      ))}
    </span>
  );

/**
 * アクションの演出。卓の真ん中（ステージの所）にだけ重ね、場の札と、行動を選ぶ欄は隠さない。
 * 押すと次の演出へ進む。何もしなくても、時間が来れば消える。
 */
export const AnimeCutIn: React.FC<AnimeCutInProps> = ({ playing: { scene, duration }, bottomPlayer, onSkip, onSkipAll }) => {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.isComposing) onSkipAll();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onSkipAll]);

  const owner = scene.actor ?? bottomPlayer;
  // だれが起こしたか分からない場面（効果での打ち消し）は、どちらの側も指さない
  const side = !scene.actor ? "" : owner === bottomPlayer ? "bp-cutin-own" : "bp-cutin-foe";
  return (
    <div
      key={scene.id}
      className={`bp-cutin bp-cutin-${scene.kind} ${side} ${scene.isPlayed ? "bp-cutin-played" : ""}`}
      style={{ "--d": `${duration}ms`, ...(scene.actor && teamStyle(scene.actor)) } as React.CSSProperties}
      data-testid="anime-cutin"
      data-kind={scene.kind}
      role="status"
      aria-live="polite"
    >
      <button type="button" tabIndex={-1} className="bp-cutin-band" title="押すと、次へ進みます（Esc で全部飛ばす）" onClick={onSkip}>
        {scene.actorName && scene.actor && (
          <span className="bp-cutin-actor">
            <SeatTag playerKey={scene.actor}>{scene.actorName}</SeatTag>
          </span>
        )}
        <Cards cards={scene.cards} owner={owner} className="bp-cutin-key" />
        <span className="bp-cutin-text">
          <span className="bp-cutin-title">{scene.title}</span>
          {scene.lines.length > 0 && (
            <span className="bp-cutin-lines">
              {scene.lines.slice(0, 2).map((line) => <span key={line}><RichCardText text={line} /></span>)}
              {scene.lines.length > 2 && <span>ほか {scene.lines.length - 2}件</span>}
            </span>
          )}
        </span>
        {scene.cancelled.map((hit, i) => (
          <span key={i} className="bp-cutin-hit" data-testid="anime-cancelled">
            <span className="bp-cutin-hit-card">
              {hit.cards.length > 0 ? <Cards cards={hit.cards} owner={hit.owner} className="" /> : <span className="bp-cutin-hit-name">{hit.name}</span>}
            </span>
            <svg className="bp-cutin-cross" viewBox="0 0 100 100" aria-hidden="true"><path d="M18 18 L82 82 M82 18 L18 82" /></svg>
          </span>
        ))}
        {scene.figures.length > 0 && (
          <span className="bp-cutin-figures">
            {scene.figures.map((f, i) => (
              <span key={i} className={`bp-figure bp-figure-${f.change}`}>
                <PixelSprite kind={f.kind} pose={f.pose} owner={f.owner} />
                {f.change === "sleep" && <Snore />}
                {f.note && <span className="bp-figure-note">{f.note}</span>}
              </span>
            ))}
          </span>
        )}
      </button>
    </div>
  );
};
