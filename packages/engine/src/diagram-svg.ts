// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import { canvasSvg, cardSvg, dotSvg, esc, glyphSvg, num, PILL_HEIGHT, pillSvg, pillWidth } from "./draw.ts";
import { glyphOf } from "./graph/glyphs.ts";
import { clip } from "./graph/text.ts";
import { KIND_BY_ID, kindLabel } from "./kinds.ts";
import { layoutPositions, NODE_HEIGHT, NODE_WIDTH } from "./layout.ts";
import { type CATEGORY_META, type Cloud, EDGE_ACCESS_META, type EdgeAccess, edgeAccessLabel, type InfraModel, selfAccessLabel } from "./model.ts";
import { FONT_SANS, LINE_DASH, LINE_WIDTH, type Theme, type ThemeName, themeOf, type VisualCategory } from "./theme.ts";

/**
 * Render the laid-out model to a standalone SVG string: a real, dependency-free diagram export (the node cards are
 * HTML on the live canvas, so a DOM-to-image capture would need a library; drawing the SVG from the same dagre
 * positions gives a clean vector export with no new dependency). It is drawn in the theme `options.theme` names (dark by default, or light; see `theme.ts`), the
 * same look as the graph pictures: a dotted canvas, cards with an icon tile, the node's name, the kind in plain English and
 * the kind's id in monospace, and dashed lines with round ends. The model knows what a node is for and what it may
 * reach, not whether it is running, so a card has no status dot.
 */

/** The line on a card whose node has access to itself: fixed wording, in the colour of an admin edge, so it survives greyscale as text. */
function selfLineOf(theme: Theme, node: InfraModel["nodes"][number]): { text: string; colour: string } | undefined {
  if (!node.selfAccess) return undefined;
  return { text: `self: ${selfAccessLabel(node)}`, colour: theme.modelAccess.admin };
}

/** What a node of a category is for, in plain words, when its kind's own name only repeats the node's. */
const CATEGORY_ROLE: Readonly<Record<keyof typeof CATEGORY_META, string>> = {
  compute: "Runs your code",
  network: "Network and traffic",
  storage: "Stores data",
  identity: "Access and secrets",
  observability: "Metrics and logs",
  edge: "Where traffic comes from",
};

/** The point `t` of the way along the curve a line is drawn with (two control points at half the height), where its words sit: near its target, in the gap above the card, so they never cover a card. */
function bezier(x1: number, y1: number, x2: number, y2: number, t: number): { x: number; y: number } {
  const midY = (y1 + y2) / 2;
  const u = 1 - t;
  return { x: u * u * u * x1 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x2, y: u * u * u * y1 + 3 * u * u * t * midY + 3 * u * t * t * midY + t * t * t * y2 };
}

type Point = { x: number; y: number };
type Box = Point & { width: number; height: number };

const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Where else on its own line a label may sit, nearest its usual place first. */
const LABEL_STEPS = [0.7, 0.6, 0.5, 0.4, 0.3, 0.2];

/**
 * The first place for a label that covers none of `taken` (the cards and the labels already placed) and stays on the
 * canvas: its usual place, then further back along its line, then beside and above or below the usual place. A label
 * with no free place stays where it usually is.
 */
function labelPlace(width: number, usual: Point, along: (t: number) => Point, taken: readonly Box[], canvas: Box): Point {
  const boxAt = (at: Point): Box => ({ x: at.x - width / 2, y: at.y - PILL_HEIGHT / 2, width, height: PILL_HEIGHT });
  const free = (at: Point) => {
    const box = boxAt(at);
    const inside = box.x >= 0 && box.y >= 0 && box.x + width <= canvas.width && box.y + PILL_HEIGHT <= canvas.height;
    return inside && !taken.some((other) => overlaps(box, other));
  };
  if (!taken.some((other) => overlaps(boxAt(usual), other))) return usual;
  const beside = [1, 2, 3].flatMap((n) => [
    { x: usual.x - n * (width + 4), y: usual.y },
    { x: usual.x + n * (width + 4), y: usual.y },
    { x: usual.x, y: usual.y - n * (PILL_HEIGHT + 4) },
    { x: usual.x, y: usual.y + n * (PILL_HEIGHT + 4) },
  ]);
  return [...LABEL_STEPS.map(along), ...beside].find(free) ?? usual;
}

/** The kinds that are databases: drawn with the data tint and the cylinder, as the graph draws a database, while a cache and a bucket keep the storage tint. */
const DATABASE_KINDS: ReadonlySet<string> = new Set(["postgres", "mysql", "nosql", "data-warehouse"]);

/** The kind's name in plain English, as `cloud` names it; the category's role when that only says the node's own name again. */
function kindRole(node: InfraModel["nodes"][number], cloud: Cloud | undefined): string {
  // A node's kind is model text: a registered kind only, so `constructor` or `__proto__` is no label.
  const kind = KIND_BY_ID.has(node.kind) ? kindLabel(node.kind, cloud) : undefined;
  return kind === undefined || kind.trim().toLowerCase() === node.label.trim().toLowerCase() ? CATEGORY_ROLE[node.category] : kind;
}

export type ModelSvgOptions = {
  /** The look: `dark` (the default) or `light`. The layout does not depend on it. */
  theme?: ThemeName;
  /** The cloud the model is for: each card names its kind as that cloud does. Omitted, the cloud-neutral name. */
  cloud?: Cloud;
  /** The diagram's name, which is the picture's accessible title. Omitted, "Architecture diagram". */
  title?: string;
};

/** A short, stable hash (FNV-1a) of the picture's own content, so each picture's ids differ from those of the others on the same page. */
function idSuffix(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}

/** What the picture holds in a sentence for a screen reader: the counts, then the first component names. */
function describeModel(model: InfraModel): string {
  const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
  const shown = model.nodes.slice(0, 10).map((n) => clip(n.label, 24));
  const more = model.nodes.length > shown.length ? ` and ${model.nodes.length - shown.length} more` : "";
  return `${count(model.nodes.length, "component")} and ${count(model.edges.length, "connection")}: ${shown.join(", ")}${more}.`;
}

export function modelToSvg(model: InfraModel, options: ModelSvgOptions = {}): string {
  const theme = themeOf(options.theme);
  const positions = layoutPositions(model);
  const nodes = model.nodes.map((node) => ({ node, position: positions.get(node.id) ?? { x: 0, y: 0 } }));
  const edges = model.edges;
  if (nodes.length === 0) return "";

  const pad = 32;
  const maxX = Math.max(...nodes.map((n) => n.position.x + NODE_WIDTH));
  const maxY = Math.max(...nodes.map((n) => n.position.y + NODE_HEIGHT));
  const width = Math.ceil(maxX + pad);
  const height = Math.ceil(maxY + pad);
  const pos = new Map(nodes.map((n) => [n.node.id, n.position]));

  // What a label may not cover: every card, then each label as it is placed.
  const taken: Box[] = nodes.map((n) => ({ ...n.position, width: NODE_WIDTH, height: NODE_HEIGHT }));

  const edgeLines = edges
    .map((e) => {
      const s = pos.get(e.source);
      const t = pos.get(e.target);
      if (!s || !t) return { line: "", ends: "", label: "" };
      const x1 = s.x + NODE_WIDTH / 2;
      const y1 = s.y + NODE_HEIGHT;
      const x2 = t.x + NODE_WIDTH / 2;
      const y2 = t.y;
      const midY = (y1 + y2) / 2;
      const meta = e.access ? EDGE_ACCESS_META[e.access] : undefined;
      const stroke = e.access ? theme.modelAccess[e.access] : theme.line;
      const strokeWidth = meta ? 2 : LINE_WIDTH;
      const dash = meta ? meta.dash : LINE_DASH;
      const line = `<path d="M ${num(x1)} ${num(y1)} C ${num(x1)} ${num(midY)}, ${num(x2)} ${num(midY)}, ${num(x2)} ${num(y2)}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}"${dash ? ` stroke-dasharray="${dash}"` : ""} stroke-linecap="round"/>`;
      const ends = `${dotSvg({ x: x1, y: y1 }, stroke)}${dotSvg({ x: x2, y: y2 }, stroke)}`;
      if (!meta) return { line, ends, label: "" };
      // The type is written on the line as well as coloured and styled, so it survives greyscale and colour blindness.
      const label = edgeAccessLabel({ access: e.access as EdgeAccess, conditional: e.conditional, unconditional: e.unconditional });
      const usual = y2 > y1 + 40 ? bezier(x1, y1, x2, y2, 0.8) : { x: (x1 + x2) / 2, y: midY };
      const size = pillWidth(label);
      const at = labelPlace(size, usual, (step) => bezier(x1, y1, x2, y2, step), taken, { x: 0, y: 0, width, height });
      taken.push({ x: at.x - size / 2, y: at.y - PILL_HEIGHT / 2, width: size, height: PILL_HEIGHT });
      return { line, ends, label: pillSvg(theme, label, at, stroke, stroke) };
    });

  const nodeCards = nodes
    .map((n) => {
      const { node } = n;
      const { x, y } = n.position;
      const visual: VisualCategory = DATABASE_KINDS.has(node.kind) ? "data" : node.category;
      const flagged = node.flag !== null && node.flag !== undefined;
      const selfLine = selfLineOf(theme, node);
      const card = cardSvg(
        theme,
        { x, y, width: NODE_WIDTH, height: NODE_HEIGHT },
        { stroke: flagged ? theme.change.changed.stroke : theme.border, strokeWidth: flagged ? 1.5 : 1 },
        visual,
        (cx, cy, ink) => glyphSvg(glyphOf(visual), cx - 9, cy - 9, 18, ink),
        {
          name: clip(node.label, 24),
          role: kindRole(node, options.cloud),
          mono: node.kind,
          line: selfLine,
        },
      );
      // A node the model was not sure of wears a mark as well as an amber outline, so the flag is not colour alone.
      const flag = flagged
        ? `<g><title>${esc(node.flag?.reason ?? "review")}</title><circle cx="${x + NODE_WIDTH - 16}" cy="${y + 16}" r="8" fill="${theme.change.changed.stroke}"/><text x="${x + NODE_WIDTH - 16}" y="${y + 20}" text-anchor="middle" font-family="${FONT_SANS}" font-size="12" font-weight="700" fill="${theme.onBright}">!</text></g>`
        : "";
      return `<g>\n${card}${flag}\n</g>`;
    })
    .join("");

  const title = options.title?.trim() || "Architecture diagram";
  const description = describeModel(model);
  // Ids repeat when several pictures share a page (a report, a pull request): each takes its own from what it draws.
  const id = `dm-${idSuffix(JSON.stringify([title, model.nodes.map((n) => [n.id, n.kind, n.label]), model.edges.map((e) => [e.source, e.target, e.access])]))}`;
  const canvas = canvasSvg(theme, id, width, height);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="${id}-title ${id}-desc">
<title id="${id}-title">${esc(title)}</title>
<desc id="${id}-desc">${esc(description)}</desc>
<defs>${canvas.defs}</defs>
${canvas.body}
${edgeLines.map((e) => e.line).join("")}
${nodeCards}
${edgeLines.map((e) => e.ends).join("")}${edgeLines.map((e) => e.label).join("")}
</svg>`;
}

