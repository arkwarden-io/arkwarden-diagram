// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import { num } from "../draw.ts";

type Point = { x: number; y: number };

/** The radius of the rounded corner of a line. */
const CORNER_RADIUS = 10;

/** A line through `run` with each corner rounded as far as the two sides next to it allow. */
function rounded(run: readonly Point[]): string {
  const [first, ...rest] = run;
  if (first === undefined || rest.length === 0) return "";
  let d = `M ${num(first.x)} ${num(first.y)}`;
  for (let i = 1; i < run.length - 1; i++) {
    const [a, b, c] = [run[i - 1] as Point, run[i] as Point, run[i + 1] as Point];
    const [ab, bc] = [Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(c.x - b.x, c.y - b.y)];
    const r = Math.min(CORNER_RADIUS, ab / 2, bc / 2);
    if (r <= 0) continue;
    d += ` L ${num(b.x + ((a.x - b.x) / ab) * r)} ${num(b.y + ((a.y - b.y) / ab) * r)} Q ${num(b.x)} ${num(b.y)} ${num(b.x + ((c.x - b.x) / bc) * r)} ${num(b.y + ((c.y - b.y) / bc) * r)}`;
  }
  const last = run[run.length - 1] as Point;
  return `${d} L ${num(last.x)} ${num(last.y)}`;
}

/**
 * The path of each line, with its corners rounded. Where a line runs along a stretch that an earlier line of the same
 * style (`styles[i]`) already draws, that stretch is left out, so lines that share a trunk draw it once and a dashed
 * trunk does not turn solid. A line drawn wholly by others has an empty path.
 */
export function linePaths(lines: readonly (readonly Point[])[], styles: readonly string[]): string[] {
  const drawn = new Map<string, [number, number][]>();
  return lines.map((line, index) => {
    const style = styles[index] ?? "";
    const pieces: Point[][] = [];
    const add = (a: Point, b: Point): void => {
      const last = pieces[pieces.length - 1];
      const end = last?.[last.length - 1];
      if (last !== undefined && end !== undefined && end.x === a.x && end.y === a.y) last.push(b);
      else pieces.push([a, b]);
    };
    const seen: [string, number, number][] = [];
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1] as Point, line[i] as Point];
      const [vertical, horizontal] = [a.x === b.x, a.y === b.y];
      if (vertical === horizontal) {
        add(a, b);
        continue;
      }
      const key = `${style}|${vertical ? `v${a.x}` : `h${a.y}`}`;
      const [lo, hi] = vertical ? [Math.min(a.y, b.y), Math.max(a.y, b.y)] : [Math.min(a.x, b.x), Math.max(a.x, b.x)];
      // What of [lo, hi] is not yet drawn, as intervals.
      let free: [number, number][] = [[lo, hi]];
      for (const [x, y] of drawn.get(key) ?? []) free = free.flatMap(([s, e]) => (y <= s || x >= e ? [[s, e] as [number, number]] : [...(x > s ? [[s, x] as [number, number]] : []), ...(y < e ? [[y, e] as [number, number]] : [])]));
      seen.push([key, lo, hi]);
      const forward = vertical ? b.y > a.y : b.x > a.x;
      for (const [s, e] of forward ? free : [...free].reverse()) {
        const [p, q] = forward ? [s, e] : [e, s];
        if (e - s < 1) continue;
        add(vertical ? { x: a.x, y: p } : { x: p, y: a.y }, vertical ? { x: a.x, y: q } : { x: q, y: a.y });
      }
    }
    for (const [key, lo, hi] of seen) drawn.set(key, [...(drawn.get(key) ?? []), [lo, hi]]);
    return pieces.map(rounded).join(" ");
  });
}
