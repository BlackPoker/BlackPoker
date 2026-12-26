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
  // 始めのやり取りでは、顔と、話す人の目印も、言葉と一緒に変える。
  assign(board, frame.board["data-talk"] ? frame.board : { "data-speaker": frame.board["data-speaker"] });
  board.querySelector(".speech")!.removeAttribute("data-quiet");
  write(board, { speech: frame.text.speech, reply: frame.text.reply });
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
  // ルールシステムは、小さい印字ではなく、名札を指す。
  const target = at === "system" ? find(board, at).querySelector("b")! : find(board, at);
  // 一緒に動く札とカードも、同じ枠で囲む。
  const moving = keys.flatMap((key) => (key === "board" ? set[key].map((name) => name.replace("data-", "")).filter((name) => ["turn", "chance", "focus"].includes(name)) : key));
  for (const key of [at, ...moving]) find(board, key).toggleAttribute("data-live", true);
  bubble.hidden = false;
  // 折るのは、読点や記号の後と、「～って」の後だけ。言葉の途中では折らない。短い文は、1文字だけの行ができるので、折らない。
  bubble.firstElementChild!.innerHTML = rich(note).replace(/(＝|って)(?![、。」）！？])/g, "$&<wbr>");
  (bubble.firstElementChild as HTMLElement).style.whiteSpace = note.length < 9 ? "nowrap" : "";

  const wide = board.clientWidth, tall = board.clientHeight;
  // 1行の形と、折った形の大きさ。折ったときは、いちばん長い行の幅まで縮める。
  const words = bubble.firstElementChild as HTMLElement, part = (length: number) => (length / wide) * 100 + "cqw";
  const sizes: { width: number; height: number }[] = [];
  for (const most of [78, 42, 34, 26]) {
    bubble.style.cssText = `width:max-content;max-width:${most}cqw`;
    const width = Math.ceil(words.getBoundingClientRect().width + bubble.offsetWidth - bubble.clientWidth + 2 * parseFloat(getComputedStyle(bubble).paddingLeft)) + 1;
    bubble.style.cssText = `width:${part(width)};max-width:none`;
    const height = bubble.offsetHeight;
    if (!sizes.some((size) => size.height === height)) sizes.push({ width: bubble.offsetWidth, height });
  }
  const box = (element: Element): Box => {
    const outer = board.getBoundingClientRect(), r = element.getBoundingClientRect();
    return { left: r.left - outer.left, top: r.top - outer.top, right: r.right - outer.left, bottom: r.bottom - outer.top };
  };
  const between = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));
  /** 吹き出しの中から、指す物のいちばん近い所へ伸びる、とがった先。 */
  const point = (note: Box, goal: Box) => {
    const inset = Math.min(8, (goal.right - goal.left) / 3, (goal.bottom - goal.top) / 3);
    const middle = { x: (note.left + note.right) / 2, y: (note.top + note.bottom) / 2 };
    const end = { x: between(middle.x, goal.left + inset, goal.right - inset), y: between(middle.y, goal.top + inset, goal.bottom - inset) };
    const start = { x: between(end.x, note.left + 14, note.right - 14), y: between(end.y, note.top + 10, note.bottom - 10) };
    // 指す物の中に少しだけ入った所で止める。
    const x = end.x - start.x, y = end.y - start.y, far = Math.hypot(x, y), reach = Math.max(far - inset + 1, 0);
    return { start, reach, angle: Math.atan2(-x, y), tip: { x: start.x + (x / (far || 1)) * reach, y: start.y + (y / (far || 1)) * reach } };
  };
  const place = (size: (typeof sizes)[number], left: number, top: number, goal: Box, turn?: number) => {
    const note = { left, top, right: left + size.width, bottom: top + size.height }, { start, reach, angle } = point(note, goal);
    // 画面の向きや幅が変わってもずれないように、盤面の幅に対する割合で書く。角度は、近いほうへ回す。
    const around = turn === undefined ? angle : angle + Math.round((turn - angle) / (2 * Math.PI)) * 2 * Math.PI;
    bubble.style.cssText = `width:${part(size.width)};left:${part(left)};top:${part(top)};--tail-x:${part(start.x - left)};--tail-y:${part(start.y - top)};--tail-l:${part(reach)};--tail-a:${around}rad`;
    return { note, angle: around };
  };

  const from = box(target), old = keys.map((key) => [find(board, key), Object.fromEntries(Object.keys(of(frame, key)).map((name) => [name, find(board, key).getAttribute(name) ?? ""]))] as const);
  let to = from, best = { size: sizes[0], left: 0, top: 0 };
  still(board, () => {
    change();
    to = box(target);
    // 動いた後の盤面で、いちばん隠さない所を探す。読む所（数字、名前、札）と、動く物は、特に隠さない。
    const weigh = (selector: string, weight: number) => [...board.querySelectorAll<HTMLElement>(selector)]
      .filter((element) => element.checkVisibility?.({ opacityProperty: true }) ?? true)
      .map((element) => ({ box: box(element), weight: element.closest("[data-live]") ? Math.max(weight, 9) : weight }));
    const things = [
      ...weigh('.card[data-up="1"]:not([data-place=ライフ]) .front .pip, .card > .tag:not(:empty), .paper > .tag:not(:empty)', 40),
      ...weigh(".paper:not([data-place=away]) .faces, .card[data-virtual] small, .piece, .system b, .pair b", 10),
      ...weigh(".zone", 20),
      ...weigh(".person", 4),
      // 始めのやり取りでは、言葉が話の中身なので、隠さない。
      ...weigh(".speech, .reply", board.dataset.talk ? 40 : 3),
      ...weigh(".card:not([data-place=ライフ]) .faces", 1),
      // 山札の裏と空の枠には、読む所がない。
      ...weigh(".pile, .spot, .system", 0.3),
      // マットの印字を指すときは、マットの外に置く。
      ...weigh(at === "mat" || at === "system" || at.startsWith("lane-") ? ".mat" : ".none", 9),
    ];
    // 同じくらいなら、近い所に、折らずに置く。広さは、盤面の大きさに合わせて比べる。
    const unit = (wide / 390) ** 2, step = wide / 50;
    let least = Infinity;
    // 近い所から探すと、遠い所をほとんど計算せずに済む。
    const lanes = (from: number, last: number) => Array.from({ length: Math.max(1, Math.ceil((last - from) / step) + 1) }, (_, k) => Math.min(from + k * step, Math.max(last, from)));
    const near = (low: number, high: number) => (a: number, b: number) => Math.abs(a - (low + high) / 2) - Math.abs(b - (low + high) / 2);
    for (const size of sizes) for (const left of lanes(3, wide - size.width - 3).sort(near(to.left - size.width, to.right))) for (const top of lanes(2, tall - size.height - 2).sort(near(to.top - size.height, to.bottom))) {
      const note = { left, top, right: left + size.width, bottom: top + size.height };
      const gap = Math.hypot(Math.max(to.left - note.right, note.left - to.right, 0), Math.max(to.top - note.bottom, note.top - to.bottom, 0));
      const far = gap * (390 / wide);
      let cost = unit * (16 * Math.abs(far - 9) + 80 * Math.max(far - 110, 0) + 120 * sizes.indexOf(size));
      if (cost >= least) continue;
      for (const thing of things) cost += thing.weight * shared(note, thing.box);
      if (cost >= least) continue;
      // とがった先が、読む所を横切らないようにする。
      const { start, tip } = point(note, to);
      for (let k = 1; k < 8; k++) {
        const x = start.x + ((tip.x - start.x) * k) / 8, y = start.y + ((tip.y - start.y) * k) / 8, dot = { left: x - 4, top: y - 4, right: x + 4, bottom: y + 4 };
        if (!shared(dot, note)) for (const thing of things) cost += 5 * thing.weight * shared(dot, thing.box);
      }
      if (cost < least) [least, best] = [cost, { size, left, top }];
    }
    old.forEach(([element, attributes]) => assign(element, attributes));
  });
  // 指す物の動く前の位置から、同じ間隔のまま、一緒に動かす。
  const { size } = best, x = best.left + (from.left + from.right - to.left - to.right) / 2, y = best.top + (from.top + from.bottom - to.top - to.bottom) / 2;
  let turn = 0;
  still(board, () => (turn = place(size, between(x, 3, wide - size.width - 3), between(y, 2, tall - size.height - 2), from).angle));
  change();
  const now = place(size, best.left, best.top, to, turn).note;
  // 人の言葉に重なるときは、人の言葉を引っ込める。
  const speech = board.querySelector<HTMLElement>(".speech")!;
  speech.toggleAttribute("data-quiet", shared(now, { left: speech.offsetLeft, top: speech.offsetTop, right: speech.offsetLeft + speech.offsetWidth, bottom: speech.offsetTop + speech.offsetHeight }) > 0);
}

/** 今始まった動きを、再生の速さに合わせる。動きの長さは、1倍速のときの値で書いておく。 */
export const hasten = (board: HTMLElement, speed: number) => {
  if (speed !== 1) for (const move of board.getAnimations({ subtree: true })) move.updatePlaybackRate(speed);
};

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
