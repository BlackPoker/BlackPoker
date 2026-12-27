import { isBulwarkUnit } from "../game/UnitPresenter";
import { Grid, SPRITES, SpriteSource } from "./spriteData";

export type SpriteKind = keyof typeof SPRITES;
/** stand は立っている（チャージ）、sleep は寝ている（ドライブ）、fight は構えている（アタック、ブロック） */
export type SpritePose = "stand" | "sleep" | "fight";

export interface DrawnSprite {
  readonly width: number;
  readonly height: number;
  /** 2コマ。1コマは、色の文字ごとの、点をつないだ線 */
  readonly frames: readonly (readonly { readonly ink: string; readonly path: string }[])[];
}

type Cells = string[][];
const blank = (width: number, height: number): Cells => Array.from({ length: height }, () => Array<string>(width).fill("."));
const toGrid = (cells: Cells): Grid => cells.map((row) => row.join(""));
const widest = (grid: Grid): number => Math.max(...grid.map((row) => row.length));

function put(cells: Cells, grid: Grid, left: number, top: number): void {
  grid.forEach((row, y) => [...row].forEach((ink, x) => {
    if (ink !== "." && cells[top + y]?.[left + x] !== undefined) cells[top + y][left + x] = ink;
  }));
}

function make(width: number, height: number, inkAt: (x: number, y: number) => string): Grid {
  return Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => inkAt(x, y)).join(""));
}

/** まわりの、何もない所を切り取る */
function trim(grid: Grid): Grid {
  const rows = grid.filter((row) => /[^.]/.test(row));
  const left = Math.min(...rows.map((row) => row.search(/[^.]/)));
  const right = Math.max(...rows.map((row) => row.replace(/\.+$/, "").length));
  return rows.map((row) => row.slice(left, right));
}

/** 頭が左、足が右になるように倒す */
const layDown = (grid: Grid): Grid => make(grid.length, widest(grid), (x, y) => grid[x][grid[x].length - 1 - y]);

function standing(source: SpriteSource, pose: "stand" | "fight"): Grid[] {
  const gear = source.gear?.[pose === "fight" ? "fight" : "rest"];
  const width = Math.max(widest(source.body), gear ? gear[0] + widest(gear[2]) : 0);
  const cells = blank(width, source.body.length);
  put(cells, source.body, 0, 0);
  if (gear) put(cells, gear[2], gear[0], gear[1]);
  const up = toGrid(cells);
  // 2コマ目は、足の途中を1行縮めて、上の体を1点さげる
  const down = [".".repeat(width), ...up.slice(0, source.knee), ...up.slice(source.knee + 1)];
  return [up, down];
}

/** 毛布。折り返しは白、残りは持ち主の色。息を吸うと、真ん中が1点ふくらむ */
function blanketOf(width: number, height: number, isBreathingIn: boolean): Grid {
  return make(width, height, (x, y) => {
    const edge = Math.min(x, width - 1 - x);
    const top = Math.max(0, 2 - edge) + (isBreathingIn && x > 3 && x < width - 5 ? 0 : 1);
    const bottom = height - 1 - (x === width - 1 ? 1 : 0);
    if (y < top || y > bottom) return ".";
    if (y === top || y === bottom || x === 0 || x === width - 1 || x === 4) return "k";
    if (x < 4) return y > bottom - 3 ? "W" : "w";
    if (y > bottom - 3) return "t";
    if (y < top + 2 || (x * 2 + y) % 11 === 0) return "L";
    return x === width - 5 && y > top + 3 ? "t" : "T";
  });
}

const PILLOW_WIDTH = 11;
function pillowOf(height: number): Grid {
  return make(PILLOW_WIDTH, height, (x, y) => {
    const [dx, dy] = [Math.min(x, PILLOW_WIDTH - 1 - x), Math.min(y, height - 1 - y)];
    if (dx + dy === 0) return ".";
    return dx === 0 || dy === 0 ? "k" : y > height - 4 ? "W" : "w";
  });
}

/** 枕に頭を乗せ、毛布をかけて横になった姿 */
function sleeping(source: SpriteSource): Grid[] {
  const [left, top, width, height] = source.head;
  const closed = source.body.map((row, y) => source.closed[y] ?? row);
  const head = trim(layDown(closed.slice(top, top + height).map((row) => row.slice(left, left + width))));
  const pillow = pillowOf(Math.min(head.length, 16) + 6);
  const blanketHeight = Math.max(13, Math.min(head.length, 16) + (source.blanket > 15 ? 8 : 0)) + 2;
  const tall = Math.max(head.length, pillow.length, blanketHeight) + 1;
  const center = (size: number) => Math.floor(tall / 2) - Math.floor(size / 2);
  return [false, true].map((isBreathingIn) => {
    const cells = blank(widest(head) + source.blanket - 1, tall);
    put(cells, pillow, Math.max(1, widest(head) - PILLOW_WIDTH), center(pillow.length));
    put(cells, head, 0, center(head.length));
    put(cells, blanketOf(source.blanket, blanketHeight, isBreathingIn), widest(head) - 1, center(blanketHeight));
    return toGrid(cells);
  });
}

/** 同じ色が横に続く所を1つにまとめて、色ごとに1本の線にする */
function pathsOf(grid: Grid): { ink: string; path: string }[] {
  const paths = new Map<string, string>();
  grid.forEach((row, y) => {
    for (const run of row.matchAll(/([^.])\1*/g)) {
      const [{ length }, ink] = run;
      paths.set(ink, `${paths.get(ink) ?? ""}M${run.index} ${y}h${length}v1h-${length}z`);
    }
  });
  return [...paths].map(([ink, path]) => ({ ink, path }));
}

const drawn = new Map<string, DrawnSprite>();

export function drawSprite(kind: SpriteKind, pose: SpritePose): DrawnSprite {
  const key = `${kind}/${pose}`;
  const known = drawn.get(key);
  if (known) return known;
  const source: SpriteSource = SPRITES[kind];
  const grids = pose === "sleep" ? sleeping(source) : standing(source, pose);
  const sprite = { width: widest(grids[0]), height: grids[0].length, frames: grids.map(pathsOf) };
  drawn.set(key, sprite);
  return sprite;
}

export interface SpriteUnit {
  readonly componentId?: string;
  readonly kind?: string;
  readonly face?: string;
  readonly state?: string;
  readonly battle?: { readonly role?: string };
}

/**
 * どの絵を使うか。部品の名前（character.hero など）だけで決める。スートや数字は見ない。
 * 伏せたユニットは、持ち主の画面でも相手の画面でも同じ絵にして、絵から中身が分からないようにする。
 */
export function spriteKindOf(unit: SpriteUnit): SpriteKind {
  if (isBulwarkUnit(unit)) return "bulwark";
  const name = unit.face === "down" ? "" : (unit.componentId ?? "").replace(/^character\./, "");
  return Object.prototype.hasOwnProperty.call(SPRITES, name) ? (name as SpriteKind) : "unknown";
}

/** アタッカーは札が横向き（ドライブ状態）でも、戦っている間は起きている */
export function spritePoseOf(unit: SpriteUnit, role: string | undefined = unit.battle?.role): SpritePose {
  if (role === "attacker" || role === "blocker") return "fight";
  return unit.state === "drive" ? "sleep" : "stand";
}
