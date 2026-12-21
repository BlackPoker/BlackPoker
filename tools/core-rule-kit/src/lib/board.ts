import type { Attributes, Beat, Frame } from "./catalog";

const assign = (element: HTMLElement, attributes: Attributes) => {
  for (const [name, value] of Object.entries(attributes)) {
    if (name === "style") element.style.cssText = value;
    else element.setAttribute(name, value);
  }
};
const find = (board: HTMLElement, key: string) => (key === "board" ? board : board.querySelector<HTMLElement>(`[data-key="${key}"]`))!;
const of = (frame: Frame, key: string) => (key === "board" ? frame.board : frame.cards[key] ?? frame.papers[key.replace("paper-", "")]);

export const framesOf = (board: HTMLElement): Frame[] => JSON.parse(board.dataset.frames!);

/** 動かさずに変える。変えた後の位置を測るときにも使う。 */
function still(board: HTMLElement, change: () => void) {
  board.toggleAttribute("data-still", true);
  change();
  void board.offsetWidth;
  board.toggleAttribute("data-still", false);
}

const clear = (board: HTMLElement) => {
  for (const element of board.querySelectorAll("[data-live]")) element.removeAttribute("data-live");
};

/** 盤面を、手順の最後の状態に変える。 */
export function settle(board: HTMLElement, frame: Frame, move: boolean) {
  const change = () => {
    assign(board, frame.board);
    for (const key of [...Object.keys(frame.cards), ...Object.keys(frame.papers).map((id) => "paper-" + id)]) assign(find(board, key), of(frame, key));
    for (const element of board.querySelectorAll<HTMLElement>("[data-text]")) element.textContent = frame.text[element.dataset.text!];
  };
  if (move) return change();
  still(board, () => {
    clear(board);
    find(board, "note").hidden = true;
    board.querySelector(".speech")!.removeAttribute("data-quiet");
    change();
  });
}

/** 手順の始め。前の吹き出しを消し、話す人の吹き出しを出す。 */
export function speak(board: HTMLElement, frame: Frame) {
  clear(board);
  find(board, "note").hidden = true;
  board.setAttribute("data-speaker", frame.board["data-speaker"]);
  board.querySelector(".speech")!.removeAttribute("data-quiet");
  board.querySelector("[data-text=speech]")!.textContent = frame.text.speech;
}

/** 手順の中の1つの動き。動く物に吹き出しを付け、一緒に動かす。 */
export function act(board: HTMLElement, frame: Frame, { set, text, at, note }: Beat) {
  const keys = Object.keys(set), bubble = find(board, "note");
  const change = () => {
    for (const key of keys) {
      const all = of(frame, key);
      assign(find(board, key), set[key].length ? Object.fromEntries(set[key].map((name) => [name, all[name]])) : all);
    }
  };
  clear(board);
  for (const [key, value] of Object.entries(text)) for (const element of board.querySelectorAll(`[data-text="${key}"]`)) element.textContent = value;
  if (!at || !note) {
    bubble.hidden = true;
    return change();
  }
  const target = find(board, at);
  target.toggleAttribute("data-live", true);
  for (const key of keys) if (key !== "board") find(board, key).toggleAttribute("data-live", true);
  bubble.hidden = false;
  bubble.firstElementChild!.textContent = note;

  // 吹き出しは、図の外に出ないように、動く物の上か下に置く。
  const wide = board.clientWidth, half = bubble.offsetWidth / 2, high = bubble.offsetHeight, gap = 9;
  const box = () => {
    const outer = board.getBoundingClientRect(), r = target.getBoundingClientRect();
    return { x: r.left - outer.left + r.width / 2, top: r.top - outer.top, bottom: r.bottom - outer.top };
  };
  const owner = target.dataset.owner ?? target.dataset.by;
  const place = ({ x, top, bottom }: ReturnType<typeof box>, below: boolean) => {
    const left = Math.min(Math.max(x, half + 3), wide - half - 3);
    const y = Math.min(Math.max(below ? bottom + gap : top - gap - high, 2), board.clientHeight - high - 2);
    // 画面の向きや幅が変わってもずれないように、盤面の幅に対する割合で書く。
    const part = (length: number) => (length / wide) * 100 + "cqw";
    bubble.style.cssText = `left:${part(left)};top:${part(y)};--tail:${part(Math.min(Math.max(x - left, 14 - half), half - 14))}`;
    bubble.toggleAttribute("data-below", below);
    return { left, top: y };
  };
  const from = box(), old = keys.map((key) => [find(board, key), Object.fromEntries(Object.keys(of(frame, key)).map((name) => [name, find(board, key).getAttribute(name) ?? ""]))] as const);
  let to = from;
  still(board, () => {
    change();
    to = box();
    old.forEach(([element, attributes]) => assign(element, attributes));
  });
  const below = owner === "B" || to.top - gap - high < 2;
  still(board, () => place(from, below));
  change();
  const { left, top } = place(to, below);
  // 人の言葉に重なるときは、人の言葉を引っ込める。
  const speech = board.querySelector<HTMLElement>(".speech")!;
  const apart = left + half < speech.offsetLeft || left - half > speech.offsetLeft + speech.offsetWidth || top + high < speech.offsetTop || top > speech.offsetTop + speech.offsetHeight;
  speech.toggleAttribute("data-quiet", !apart);
}

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
