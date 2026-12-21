import type { Attributes, Beat, Frame } from "./catalog";
import { rich } from "./rich";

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

const write = (board: HTMLElement, text: Record<string, string>) => {
  for (const element of board.querySelectorAll<HTMLElement>("[data-text]")) {
    const value = text[element.dataset.text!];
    if (value !== undefined) element.innerHTML = rich(value);
  }
};

const clear = (board: HTMLElement) => {
  for (const element of board.querySelectorAll("[data-live]")) element.removeAttribute("data-live");
};

/** 盤面を、手順の最後の状態に変える。 */
export function settle(board: HTMLElement, frame: Frame, move: boolean) {
  const change = () => {
    assign(board, frame.board);
    for (const key of [...Object.keys(frame.cards), ...Object.keys(frame.papers).map((id) => "paper-" + id)]) assign(find(board, key), of(frame, key));
    write(board, frame.text);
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
  write(board, { speech: frame.text.speech });
}

interface Box { left: number; top: number; right: number; bottom: number }
const shared = (a: Box, b: Box) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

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
  write(board, text);
  if (!at || !note) {
    bubble.hidden = true;
    return change();
  }
  const target = find(board, at);
  target.toggleAttribute("data-live", true);
  for (const key of keys) if (key !== "board") find(board, key).toggleAttribute("data-live", true);
  bubble.hidden = false;
  bubble.firstElementChild!.innerHTML = rich(note);

  const wide = board.clientWidth, tall = board.clientHeight, gap = 9;
  // 横に長い形と、2行に折った形の大きさ。
  const sizes = [false, true].map((narrow) => {
    bubble.toggleAttribute("data-narrow", narrow);
    return { narrow, half: bubble.offsetWidth / 2, high: bubble.offsetHeight };
  });
  const box = (element: Element): Box => {
    const outer = board.getBoundingClientRect(), r = element.getBoundingClientRect();
    return { left: r.left - outer.left, top: r.top - outer.top, right: r.right - outer.left, bottom: r.bottom - outer.top };
  };
  const named = ":is(.paper, .card[data-place=ステージ]) > .tag:not(:empty)";
  /** 指す物の周り。ステージのカードは、横や下に書いた名前も入れる。 */
  const around = () => {
    const all = [target, ...target.querySelectorAll(named)].map(box);
    return { left: Math.min(...all.map((b) => b.left)), top: Math.min(...all.map((b) => b.top)), right: Math.max(...all.map((b) => b.right)), bottom: Math.max(...all.map((b) => b.bottom)) };
  };
  /** 置き方。指す物の上・下・左・右、横へのずらし（-1〜1）、折った形かどうか。 */
  type Way = { side: string; shift: number; size: (typeof sizes)[number] };
  const spot = ({ side, shift, size: { half, high } }: Way, b: Box) => {
    // tip は、とがった先が指す所。吹き出しは、図の外に出ないように置く。
    const tip = (b.left + b.right) / 2;
    const x = side === "left" ? b.left - gap - half : side === "right" ? b.right + gap + half : tip + shift * (half - 16);
    const y = side === "above" ? b.top - gap - high : side === "below" ? b.bottom + gap : (b.top + b.bottom - high) / 2;
    const left = Math.min(Math.max(x, half + 3), wide - half - 3), top = Math.min(Math.max(y, 2), tall - high - 2);
    return { tip, off: Math.abs(x - left) * +(side === "left" || side === "right") + Math.abs(y - top), left, top, box: { left: left - half, right: left + half, top, bottom: top + high } };
  };
  const place = (way: Way, b: Box) => {
    const { tip, left, top, box } = spot(way, b), { half, narrow } = way.size;
    // 画面の向きや幅が変わってもずれないように、盤面の幅に対する割合で書く。
    const part = (length: number) => (length / wide) * 100 + "cqw";
    bubble.style.cssText = `left:${part(left)};top:${part(top)};--tail:${part(Math.min(Math.max(tip - left, 14 - half), half - 14))}`;
    bubble.dataset.side = way.side;
    bubble.toggleAttribute("data-narrow", narrow);
    return box;
  };

  const from = around(), old = keys.map((key) => [find(board, key), Object.fromEntries(Object.keys(of(frame, key)).map((name) => [name, find(board, key).getAttribute(name) ?? ""]))] as const);
  let to = from, best: Way = { side: "above", shift: 0, size: sizes[0] };
  still(board, () => {
    change();
    to = around();
    // 動いた後の盤面で、カードや札をいちばん隠さない置き方を選ぶ。動く物とステージのカードは、特に隠さない。
    const things = [...board.querySelectorAll<HTMLElement>(`.card:not([data-place=ライフ]), .paper:not([data-place=away]), ${named}, .pile, .zone, .piece, .person`)]
      .map((element) => ({ box: box(element), weight: element.closest("[data-live]") ? 9 : element.closest("[data-place=ステージ], [data-place=stage]") ? 4 : element.matches(".piece") ? 2 : 1 }));
    let least = Infinity;
    for (const size of sizes) for (const side of (target.dataset.owner ?? target.dataset.by) === "B" ? ["below", "above", "right", "left"] : ["above", "below", "right", "left"]) {
      for (const shift of side === "above" || side === "below" ? [0, -1, 1] : [0]) {
        const way = { side, shift, size }, { off, box } = spot(way, to);
        // 同じくらいなら、折らず、ずらさない。指す物から離れる置き方は避ける。
        const cost = things.reduce((sum, thing) => sum + thing.weight * shared(box, thing.box), 0) + 40 * off + 60 * Math.abs(shift) + 120 * +size.narrow;
        if (cost < least) [least, best] = [cost, way];
      }
    }
    old.forEach(([element, attributes]) => assign(element, attributes));
  });
  still(board, () => place(best, from));
  change();
  const now = place(best, to);
  // 人の言葉に重なるときは、人の言葉を引っ込める。
  const speech = board.querySelector<HTMLElement>(".speech")!;
  speech.toggleAttribute("data-quiet", shared(now, { left: speech.offsetLeft, top: speech.offsetTop, right: speech.offsetLeft + speech.offsetWidth, bottom: speech.offsetTop + speech.offsetHeight }) > 0);
}

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
