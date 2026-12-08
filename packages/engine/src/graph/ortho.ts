// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Orthogonal routing of the lines of a picture whose cards and boxes are already placed. dagre can order and rank cards
 * but has no ports and no orthogonal edges, so the lines are found here, on a grid, one at a time (the shortest first):
 *
 * - a line leaves a card straight out of one of its sides and enters another straight in, on a *slot* of the side (a
 *   grid point along it), so the ends of many lines spread along a side instead of stacking on one point;
 * - cards, and the strip of a box's heading, are walls; a line goes round them through the gaps;
 * - each bend, each cell another line already uses in the same direction and each crossing of another line costs, so
 *   lines keep to their own track and cross rarely;
 * - a cell that a line with the same source or the same target already uses is cheaper than an empty one, so lines that
 *   share an end run together as one trunk and fan out only where their other ends part.
 *
 * Every cost is an integer and every tie is broken by the order the work was queued, so one picture gives one routing.
 * A line that the search cannot find within its budget is left to the caller (`undefined`).
 */

type Box = { x: number; y: number; width: number; height: number };
type Point = { x: number; y: number };

export type OrthoInput = {
  /** The card of each line's ends, by node id. */
  cards: ReadonlyMap<string, Box>;
  /** Places no line may cross: the heading of each box. */
  walls: readonly Box[];
  /** When given, no line leaves this box (the boxes of the picture): lines keep inside it. */
  within?: Box;
  /** The lines, by the ids of their cards. */
  edges: readonly { from: string; to: string }[];
};

/** Clearance kept between a line and a card it passes, and the distance of the first grid point from the card a line leaves. */
const CLEAR = 5;
const PORT_DISTANCE = CLEAR + 1;
/** A line does not leave a card nearer its corner than this (the corner is rounded). */
const CORNER = 14;

const STEP = 10;
const TRUNK_STEP = 4;
const BEND = 30;
const OVERLAP = 60;
const CROSS = 800;
const SLOT_OFF_CENTRE = 2;

const CORRIDOR = 200;
const MAX_POINTS = 120_000;
const EXPANSIONS_PER_LINE = 150_000;
const EXPANSIONS_IN_ALL = 3_000_000;

const DX = [0, 1, 0, -1] as const;
const DY = [-1, 0, 1, 0] as const;

type Port = { cell: number; out: number; edge: Point; centre: number };

/** A binary min-heap of integers by a cost; equal costs come out in the order they went in. */
class Heap {
  private keys = new Float64Array(1024);
  private values = new Int32Array(1024);
  private n = 0;
  private seq = 0;
  get size(): number {
    return this.n;
  }
  push(cost: number, value: number): void {
    if (this.n === this.keys.length) {
      const [k, v] = [new Float64Array(this.n * 2), new Int32Array(this.n * 2)];
      k.set(this.keys);
      v.set(this.values);
      [this.keys, this.values] = [k, v];
    }
    const [keys, values] = [this.keys, this.values];
    const key = cost * 16777216 + (this.seq++ % 16777216);
    let i = this.n++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if ((keys[p] as number) <= key) break;
      keys[i] = keys[p] as number;
      values[i] = values[p] as number;
      i = p;
    }
    keys[i] = key;
    values[i] = value;
  }
  pop(): number {
    const [keys, values] = [this.keys, this.values];
    const top = values[0] as number;
    const n = --this.n;
    if (n > 0) {
      const [key, value] = [keys[n] as number, values[n] as number];
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && (keys[c + 1] as number) < (keys[c] as number)) c++;
        if ((keys[c] as number) >= key) break;
        keys[i] = keys[c] as number;
        values[i] = values[c] as number;
        i = c;
      }
      keys[i] = key;
      values[i] = value;
    }
    return top;
  }
}

export function routeOrthogonal(input: OrthoInput): (Point[] | undefined)[] {
  const result: (Point[] | undefined)[] = input.edges.map(() => undefined);
  if (input.edges.length === 0) return result;

  let [maxX, maxY] = [0, 0];
  for (const b of [...input.cards.values(), ...input.walls]) {
    maxX = Math.max(maxX, b.x + b.width);
    maxY = Math.max(maxY, b.y + b.height);
  }
  maxX += 40;
  maxY += 40;
  let pitch = 8;
  while ((maxX / pitch + 1) * (maxY / pitch + 1) > MAX_POINTS) pitch += 2;
  const cols = Math.floor(maxX / pitch) + 1;
  const rows = Math.floor(maxY / pitch) + 1;
  const cells = cols * rows;

  const blocked = new Uint8Array(cells);
  const wall = (x0: number, y0: number, x1: number, y1: number): void => {
    // Every grid point strictly inside (x0, x1) × (y0, y1).
    const [gx0, gx1] = [Math.max(0, Math.floor(x0 / pitch) + 1), Math.min(cols - 1, Math.ceil(x1 / pitch) - 1)];
    const [gy0, gy1] = [Math.max(0, Math.floor(y0 / pitch) + 1), Math.min(rows - 1, Math.ceil(y1 / pitch) - 1)];
    for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) blocked[gy * cols + gx] = 1;
  };
  if (input.within !== undefined) {
    const w = input.within;
    const inset = 8;
    wall(-1, -1, w.x + inset, maxY + 1);
    wall(w.x + w.width - inset, -1, maxX + 1, maxY + 1);
    wall(-1, -1, maxX + 1, w.y + inset);
    wall(-1, w.y + w.height - inset, maxX + 1, maxY + 1);
  }
  for (const b of input.cards.values()) wall(b.x - CLEAR, b.y - CLEAR, b.x + b.width + CLEAR, b.y + b.height + CLEAR);
  for (const b of input.walls) wall(b.x - 3, b.y - 3, b.x + b.width, b.y + b.height - 6);

  const portsOf = (b: Box): Port[] => {
    const out: Port[] = [];
    const add = (gx: number, gy: number, dir: number, edge: Point, centre: number): void => {
      if (gx < 0 || gy < 0 || gx >= cols || gy >= rows) return;
      const cell = gy * cols + gx;
      if (blocked[cell] === 1) return;
      out.push({ cell, out: dir, edge, centre });
    };
    const [cx, cy] = [b.x + b.width / 2, b.y + b.height / 2];
    const across = (lo: number, hi: number, fn: (g: number) => void): void => {
      for (let g = Math.ceil(lo / pitch); g * pitch <= hi; g++) fn(g);
    };
    const top = Math.floor((b.y - PORT_DISTANCE) / pitch);
    const bottom = Math.ceil((b.y + b.height + PORT_DISTANCE) / pitch);
    const left = Math.floor((b.x - PORT_DISTANCE) / pitch);
    const right = Math.ceil((b.x + b.width + PORT_DISTANCE) / pitch);
    across(b.x + CORNER, b.x + b.width - CORNER, (g) => {
      const c = Math.abs(g * pitch - cx);
      add(g, top, 0, { x: g * pitch, y: b.y }, c);
      add(g, bottom, 2, { x: g * pitch, y: b.y + b.height }, c);
    });
    across(b.y + CORNER, b.y + b.height - CORNER, (g) => {
      const c = Math.abs(g * pitch - cy);
      add(right, g, 1, { x: b.x + b.width, y: g * pitch }, c);
      add(left, g, 3, { x: b.x, y: g * pitch }, c);
    });
    return out;
  };

  // The lines drawn so far, by the cell and the direction (0 vertical, 1 horizontal) they use.
  const used = new Map<number, number[]>();
  const taken = new Uint8Array(cells * 2);
  const isGoal = new Uint8Array(cells);
  const owners = input.edges.map((e) => e);
  const dist = new Int32Array(cells * 4);
  const prev = new Int32Array(cells * 4);
  const states = cells * 4;
  let spent = 0;

  const order = input.edges
    .map((e, i) => {
      const [a, b] = [input.cards.get(e.from), input.cards.get(e.to)];
      const d = a && b ? Math.abs(a.x + a.width / 2 - (b.x + b.width / 2)) + Math.abs(a.y + a.height / 2 - (b.y + b.height / 2)) : Infinity;
      return { i, d };
    })
    .sort((p, q) => (p.d - q.d) || p.i - q.i)
    .map((p) => p.i);

  for (const index of order) {
    if (spent >= EXPANSIONS_IN_ALL) break;
    const edge = input.edges[index] as { from: string; to: string };
    const [from, to] = [input.cards.get(edge.from), input.cards.get(edge.to)];
    if (from === undefined || to === undefined || edge.from === edge.to) continue;
    const [starts, ends] = [portsOf(from), portsOf(to)];
    if (starts.length === 0 || ends.length === 0) continue;

    const kin = (other: number): boolean => owners[other]?.from === edge.from || owners[other]?.to === edge.to || owners[other]?.from === edge.to || owners[other]?.to === edge.from;
    // What entering `cell` moving in `dir` costs, given the lines already there.
    const enter = (cell: number, dir: number): number => {
      const [ks, ko] = [cell * 2 + (dir & 1), cell * 2 + 1 - (dir & 1)];
      if (taken[ks] === 0 && taken[ko] === 0) return STEP;
      const same = taken[ks] === 0 ? undefined : used.get(ks);
      const other = taken[ko] === 0 ? undefined : used.get(ko);
      let cost = STEP;
      if (same !== undefined) {
        if (same.some((o) => !kin(o))) cost += OVERLAP;
        else cost = TRUNK_STEP;
      }
      if (other?.some((o) => !kin(o))) cost += CROSS;
      return cost;
    };

    const goalByCell = new Map<number, Port[]>();
    for (const p of ends) goalByCell.set(p.cell, [...(goalByCell.get(p.cell) ?? []), p]);
    for (const p of ends) isGoal[p.cell] = 1;
    // What is left to go, at best: the distance to the target card, by column and by row.
    const [tx0, ty0, tx1, ty1] = [to.x, to.y, to.x + to.width, to.y + to.height];
    const hx = new Int32Array(cols);
    const hy = new Int32Array(rows);
    for (let c = 0; c < cols; c++) hx[c] = Math.round((Math.max(tx0 - c * pitch, 0, c * pitch - tx1) * STEP) / pitch);
    for (let r = 0; r < rows; r++) hy[r] = Math.round((Math.max(ty0 - r * pitch, 0, r * pitch - ty1) * STEP) / pitch);
    const h = (cell: number): number => (hx[cell % cols] as number) + (hy[(cell / cols) | 0] as number);

    let found = -1;
    let foundPort: Port | undefined;
    let expanded = 0;
    // A line is first sought near the two cards (a quarter of the cost of the whole grid); only if there is none is the whole grid searched.
    for (const margin of [CORRIDOR, Infinity]) {
    const [cx0, cy0, cx1, cy1] = [Math.min(from.x, to.x) - margin, Math.min(from.y, to.y) - margin, Math.max(from.x + from.width, to.x + to.width) + margin, Math.max(from.y + from.height, to.y + to.height) + margin];
    dist.fill(0x7fffffff);
    const heap = new Heap();
    for (const p of starts) {
      const s = p.cell * 4 + p.out;
      const g = enter(p.cell, p.out) + p.centre * (SLOT_OFF_CENTRE / pitch);
      const gi = Math.round(g);
      if (gi < (dist[s] as number)) {
        dist[s] = gi;
        prev[s] = -1;
        heap.push(gi + h(p.cell), s);
      }
    }

    const goalBase = states;
    const goalCost = new Map<number, { cost: number; from: number; port: Port }>();
    while (heap.size > 0 && expanded < EXPANSIONS_PER_LINE) {
      const s = heap.pop();
      if (s >= goalBase) {
        found = goalCost.get(s)?.from ?? -1;
        foundPort = goalCost.get(s)?.port;
        break;
      }
      const [cell, dir] = [s >> 2, s & 3];
      const g = dist[s] as number;
      expanded++;
      const ports = isGoal[cell] === 1 ? goalByCell.get(cell) : undefined;
      if (ports !== undefined) {
        for (const p of ports) {
          // Arriving at the slot must not mean walking away from the card.
          if (dir === p.out) continue;
          const total = g + (dir === ((p.out + 2) & 3) ? 0 : BEND) + Math.round(p.centre * (SLOT_OFF_CENTRE / pitch));
          const id = goalBase + cell * 4 + p.out;
          const known = goalCost.get(id);
          if (known === undefined || total < known.cost) {
            goalCost.set(id, { cost: total, from: s, port: p });
            heap.push(total, id);
          }
        }
      }
      const [gx, gy] = [cell % cols, Math.floor(cell / cols)];
      for (let nd = 0; nd < 4; nd++) {
        if (((nd + 2) & 3) === dir) continue;
        const [nx, ny] = [gx + (DX[nd] as number), gy + (DY[nd] as number)];
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const nc = ny * cols + nx;
        if (blocked[nc] === 1) continue;
        if (nx * pitch < cx0 || nx * pitch > cx1 || ny * pitch < cy0 || ny * pitch > cy1) continue;
        const cost = g + enter(nc, nd) + (nd === dir ? 0 : BEND);
        const ns = nc * 4 + nd;
        if (cost < (dist[ns] as number)) {
          dist[ns] = cost;
          prev[ns] = s;
          heap.push(cost + h(nc), ns);
        }
      }
    }
    if (found >= 0 || margin === Infinity) break;
    }
    spent += expanded;
    for (const p of ends) isGoal[p.cell] = 0;
    if (found < 0 || foundPort === undefined) continue;

    // Walk back from the slot to the card the line left.
    const cellsOnPath: { cell: number; dir: number }[] = [];
    for (let s = found; s >= 0; s = prev[s] as number) cellsOnPath.push({ cell: s >> 2, dir: s & 3 });
    cellsOnPath.reverse();
    const first = cellsOnPath[0] as { cell: number; dir: number };
    const startPort = starts.find((p) => p.cell === first.cell && p.out === first.dir) as Port;
    const pts: Point[] = [startPort.edge];
    for (const c of cellsOnPath) pts.push({ x: (c.cell % cols) * pitch, y: Math.floor(c.cell / cols) * pitch });
    pts.push(foundPort.edge);
    const line = simplify(pts);
    result[index] = line;

    // The cells the line uses, for the lines after it.
    const mark = (cell: number, vertical: number): void => {
      const key = cell * 2 + vertical;
      taken[key] = 1;
      const list = used.get(key);
      if (list === undefined) used.set(key, [index]);
      else if (!list.includes(index)) list.push(index);
    };
    cellsOnPath.forEach((c, k) => {
      mark(c.cell, c.dir & 1);
      const next = cellsOnPath[k + 1];
      if (next !== undefined) mark(c.cell, next.dir & 1);
    });
    mark(foundPort.cell, foundPort.out & 1);
  }
  return result;
}

/** The points with those in the middle of a straight run left out. */
function simplify(points: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const [a, b] = [out[out.length - 2], out[out.length - 1]];
    if (b !== undefined && b.x === p.x && b.y === p.y) continue;
    if (a !== undefined && b !== undefined && ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y))) out[out.length - 1] = p;
    else out.push(p);
  }
  return out;
}
