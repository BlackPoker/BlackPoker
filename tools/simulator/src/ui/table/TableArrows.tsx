import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export interface TableLink {
  /** 卓の部品の data-anchor の名前（unit:ID、req:ID） */
  readonly from: string;
  readonly to: string;
  readonly kind: "target" | "block";
}

interface Line {
  readonly key: string;
  readonly kind: TableLink["kind"];
  readonly path: string;
}

interface Box {
  readonly x: number;
  readonly y: number;
  readonly reach: number;
}

/** 2つの部品の間に引く線。どちらの札にも、かぶりすぎないように短くする */
export function linkPath(from: Box, to: Box): string | undefined {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const distance = Math.hypot(dx, dy);
  const [start, end] = [from.reach * 0.7, distance - to.reach * 0.75];
  if (end - start < 8) return undefined;
  const at = (d: number) => `${(from.x + (dx / distance) * d).toFixed(1)} ${(from.y + (dy / distance) * d).toFixed(1)}`;
  return `M${at(start)} L${at(end)}`;
}

/** 対象への矢印（公式ルール「ステージの置き方」の図の点線）と、ブロックの矢印。描いた後の札の場所を測って引く */
export const TableArrows: React.FC<{ links: readonly TableLink[] }> = ({ links }) => {
  const ref = useRef<SVGSVGElement>(null);
  const [lines, setLines] = useState<readonly Line[]>([]);

  const measure = useCallback(() => {
    const table = ref.current?.parentElement;
    if (!ref.current || !table) return;
    const origin = ref.current.getBoundingClientRect();
    const stage = table.querySelector(".bp-stage-row")?.getBoundingClientRect();
    const boxes = new Map<string, Box>();
    for (const element of table.querySelectorAll<HTMLElement>("[data-anchor]")) {
      const r = element.getBoundingClientRect();
      // ステージに並びきらず、横に送らないと見えないリクエストには、線を引かない
      const middle = r.x + r.width / 2;
      if (stage && element.dataset.anchor!.startsWith("req:") && (middle < stage.left || middle > stage.right)) continue;
      boxes.set(element.dataset.anchor!, { x: middle - origin.x, y: r.y + r.height / 2 - origin.y, reach: Math.min(r.width, r.height) / 2 });
    }
    const next = links.flatMap(({ from, to, kind }) => {
      const [a, b] = [boxes.get(from), boxes.get(to)];
      const path = a && b && linkPath(a, b);
      return path ? [{ key: `${from}>${to}`, kind, path }] : [];
    });
    setLines((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  }, [links]);

  useLayoutEffect(measure);
  useEffect(() => {
    const table = ref.current?.parentElement;
    if (typeof ResizeObserver === "undefined" || !ref.current || !table) return;
    const observer = new ResizeObserver(measure);
    observer.observe(ref.current);
    table.addEventListener("scroll", measure, true); // ステージを横に送ったとき
    return () => {
      observer.disconnect();
      table.removeEventListener("scroll", measure, true);
    };
  }, [measure]);

  return (
    <svg ref={ref} className="bp-arrows" aria-hidden="true">
      <defs>
        {(["target", "block"] as const).map((kind) => (
          <marker key={kind} id={`bp-arrow-${kind}`} viewBox="0 0 10 10" refX={7} refY={5} markerWidth={5} markerHeight={5} orient="auto">
            <path className={`bp-arrow-head-${kind}`} d="M0 0 L10 5 L0 10 L2.5 5 Z" />
          </marker>
        ))}
      </defs>
      {lines.map(({ key, kind, path }) => (
        <g key={key}>
          <path className="bp-arrow-edge" d={path} />
          <path className={`bp-arrow-${kind}`} d={path} markerEnd={`url(#bp-arrow-${kind})`} />
        </g>
      ))}
    </svg>
  );
};
