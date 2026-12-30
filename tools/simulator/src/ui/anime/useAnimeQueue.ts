import { useEffect, useRef, useState } from "react";
import type { AnimeScene } from "./animeScenes";

/** 今の演出と、見せる長さ（ミリ秒）。長さは、見せ始めたときの混みぐあいで決め、途中で変えない */
export interface PlayingScene {
  readonly scene: AnimeScene;
  readonly duration: number;
}

const BASE: Readonly<Record<AnimeScene["kind"], number>> = { request: 1000, effect: 1300, cancel: 1700, damage: 1000, draw: 700, turn: 900 };
/** これより多くたまったら、ドローとターンの演出を省く */
export const CROWDED = 6;
/** どんなにたまっても、これより前のものは見せない。古い演出が、長く続かないように */
export const MAX_WAITING = 12;

/** 後ろに待っているものが多いほど、早く終わらせる */
export function sceneDuration(scene: AnimeScene, waiting: number): number {
  const speed = waiting >= 6 ? 0.45 : waiting >= 3 ? 0.6 : waiting >= 1 ? 0.8 : 1;
  return Math.round(BASE[scene.kind] * speed);
}

/** 演出の待ち行列。対戦の進行とは関わらず、時計だけで進む */
export class AnimeQueueController {
  private waiting: AnimeScene[] = [];
  private playing: PlayingScene | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private isPaused = false;
  /** もう解決を見せたリクエスト */
  private readonly resolvedIds = new Set<string>();

  constructor(private onChange?: (playing: PlayingScene | null) => void) {}

  getPlaying(): PlayingScene | null {
    return this.playing;
  }

  getWaitingCount(): number {
    return this.waiting.length;
  }

  enqueue(scenes: readonly AnimeScene[]): void {
    for (const scene of scenes) {
      const { requestId, hasResult } = scene.resolved ?? {};
      if (requestId && !hasResult && this.resolvedIds.has(requestId)) continue;
      if (requestId) this.resolvedIds.add(requestId);
      this.waiting.push(scene);
    }
    if (this.waiting.length > CROWDED) this.waiting = this.waiting.filter((s) => s.kind !== "draw" && s.kind !== "turn").slice(-MAX_WAITING);
    if (!this.playing) this.next();
  }

  /** 今の演出を飛ばして、次へ */
  skip(): void {
    this.next();
  }

  /** 残りを全部やめる。次の手を決めたとき、Esc を押したとき */
  clear(): void {
    this.waiting = [];
    this.next();
  }

  /** 残りをやめて、見せたことも忘れる。1つ戻す、対戦をやり直すとき */
  reset(): void {
    this.resolvedIds.clear();
    this.clear();
  }

  /** 画面を次の人に渡している間は止めておき、受け取ってから見せる */
  setPaused(isPaused: boolean): void {
    if (isPaused === this.isPaused) return;
    this.isPaused = isPaused;
    if (isPaused && this.playing) this.waiting.unshift(this.playing.scene);
    this.next();
  }

  attach(onChange: (playing: PlayingScene | null) => void): void {
    this.onChange = onChange;
  }

  dispose(): void {
    this.onChange = undefined;
    this.clear();
  }

  private next(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    const scene = this.isPaused ? undefined : this.waiting.shift();
    const wasPlaying = this.playing !== null;
    this.playing = scene ? { scene, duration: sceneDuration(scene, this.waiting.length) } : null;
    if (this.playing) this.timer = setTimeout(() => this.next(), this.playing.duration);
    if (wasPlaying || this.playing) this.onChange?.(this.playing);
  }
}

export interface AnimeQueue {
  readonly playing: PlayingScene | null;
  readonly controller: AnimeQueueController;
}

export function useAnimeQueue(): AnimeQueue {
  const [playing, setPlaying] = useState<PlayingScene | null>(null);
  const ref = useRef<AnimeQueueController | null>(null);
  ref.current ??= new AnimeQueueController(setPlaying);
  const controller = ref.current;
  useEffect(() => {
    controller.attach(setPlaying);
    return () => controller.dispose();
  }, [controller]);
  return { playing, controller };
}
