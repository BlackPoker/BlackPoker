import type { Frame } from "./catalog";

type Motion = "forward" | "jump" | "still";

const assign = (element: HTMLElement, attributes: Record<string, string>) => {
  for (const [name, value] of Object.entries(attributes)) {
    if (name === "style") element.style.cssText = value;
    else element.setAttribute(name, value);
  }
};

export const framesOf = (board: HTMLElement): Frame[] => JSON.parse(board.dataset.frames!);

/** 盤面を1手順分の状態に変える。forward では、札が動いた順に少しずつ遅れて動く。 */
export function show(board: HTMLElement, frame: Frame, motion: Motion) {
  board.toggleAttribute("data-still", motion === "still");
  // 一度外して、前の手順と同じ札が続けて動くときも、動きを始めからにする。
  board.removeAttribute("data-forward");
  void board.offsetWidth;
  board.toggleAttribute("data-forward", motion === "forward");
  assign(board, frame.board);
  for (const element of board.querySelectorAll<HTMLElement>("[data-card]")) assign(element, frame.cards[element.dataset.card!]);
  for (const element of board.querySelectorAll<HTMLElement>("[data-paper]")) assign(element, frame.papers[element.dataset.paper!]);
  for (const element of board.querySelectorAll<HTMLElement>("[data-text]")) element.textContent = frame.text[element.dataset.text!];
  // 動きを切っている間の変化を確定させ、動きを戻したときに遅れて動かないようにする。
  if (motion === "still") void board.offsetWidth;
}

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
