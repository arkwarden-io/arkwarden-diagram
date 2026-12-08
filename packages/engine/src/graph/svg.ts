// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import { cardSvg, canvasSvg, dotSvg, esc, glyphSvg, num, pillSvg } from "../draw.ts";
import { ACCENT, ACCENT_LINE, BORDER, CATEGORY_TINT, CARD_INSET, CHANGE, FONT_MONO, FONT_SANS, LINE, LINE_DASH, LINE_WIDTH, ON_BRIGHT, RADIUS_CARD, RADIUS_GROUP, SEVERITY_TINT, SURFACE, TEXT, TEXT_MUTED, TEXT_ROLE } from "../theme.ts";
import { SEVERITIES, type Severity } from "./findings.ts";
import { GROUP_GLYPHS, glyphOf } from "./glyphs.ts";
import { edgeWords } from "./edge-kinds.ts";
import { HEADER, type Point } from "./layout.ts";
import { type LayoutGroup, type LayoutNode, type LayoutViewOptions, layoutGraphView } from "./layout-view.ts";
import { roleOf } from "./roles.ts";
import { GRAPH_CATEGORIES } from "./services.ts";
import { CARD_KIND_CHARS, CARD_LABEL_CHARS, clipMiddle, headerRows } from "./text.ts";
import { ACCESS_EDGE_KINDS, type AccessConfidence, type AccessEdgeKind, type EdgeKind, type EdgeStatus, type GraphCategory, type GraphStatus, type GraphView, isAccessKind, type ViewGroup, type ViewNode } from "./view.ts";

/**
 * A {@link GraphView} as a standalone SVG: no script, no external font or image, and the
 * same bytes for the same view. One dark look (see `theme.ts`): a dotted canvas, cards with an icon tile, a name,
 * a line of plain English and the type in monospace, dashed lines with round ends and dashed boxes with a small mark
 * and a monospace label. What a status or a finding means is said in words as well as colour (a `+`, `-` or `~`
 * on the card, a count on the finding's marker, a legend below), so a printed or colour-blind reader loses nothing.
 * The graph knows what a comparison found and what the configuration says, never whether a resource is running,
 * so a card has no status dot.
 */

const CATEGORY_COLOUR: Record<GraphCategory, string> = {
  network: CATEGORY_TINT.network,
  compute: CATEGORY_TINT.compute,
  storage: CATEGORY_TINT.storage,
  identity: CATEGORY_TINT.identity,
  data: CATEGORY_TINT.data,
  other: CATEGORY_TINT.other,
};

const SEVERITY_COLOUR: Record<Severity, string> = SEVERITY_TINT;

export const STATUS_STYLE: Record<GraphStatus, { stroke?: string; fill: string; dash?: string; mark?: string }> = {
  unchanged: { fill: SURFACE },
  context: { fill: SURFACE },
  added: { stroke: CHANGE.added.stroke, fill: CHANGE.added.fill, mark: "+" },
  removed: { stroke: CHANGE.removed.stroke, fill: CHANGE.removed.fill, dash: "4 3", mark: "-" },
  changed: { stroke: CHANGE.changed.stroke, fill: CHANGE.changed.fill, mark: "~" },
};

/** Every box has the same flat near-black fill, a hair lighter than the canvas, and differs by its outline only: dashed and quiet, with a hint of hue for a network, a subnet and the gateways. */
const FLAT_BOX = "#0d0d10";


export const GROUP_STYLE: Record<ViewGroup["kind"], readonly [string, string, string]> = {
  scope: ["#34343c", FLAT_BOX, "6 5"],
  environment: ["#33333b", FLAT_BOX, "6 5"],
  module: ["#32323a", FLAT_BOX, "6 5"],
  // The Network view: the outline of a network is a cool blue, a subnet's a green, the row of gateways' a violet, and what is in no network a plain grey.
  network: ["#34404f", FLAT_BOX, "6 5"],
  subnet: ["#33433b", FLAT_BOX, "6 5"],
  edge: ["#40384f", FLAT_BOX, "6 5"],
  outside: ["#34343c", FLAT_BOX, "6 5"],
};

const EDGE_STYLE: Record<EdgeStatus, { stroke: string; width: number; dash?: string }> = {
  unchanged: { stroke: LINE, width: LINE_WIDTH, dash: LINE_DASH },
  added: { stroke: CHANGE.added.stroke, width: 2 },
  removed: { stroke: CHANGE.removed.stroke, width: 2, dash: "5 4" },
  changed: { stroke: CHANGE.changed.stroke, width: 2 },
};

/**
 * What an access line (`can-assume`, `can-read`, `can-write`) is drawn with while nothing changed in it: a colour of its own
 * that holds against the canvas (4.5 to 1 or more, so its words can wear it), and a line style that is not colour: dotted to assume,
 * plain to read, thick to write. The write line wears the brand accent, lifted to read on the dark. The words on the line say the same.
 */
export const ACCESS_STYLE: Record<AccessEdgeKind, { stroke: string; width: number; dash?: string }> = {
  "can-assume": { stroke: "#a78bfa", width: 2, dash: "1.5 4.5" },
  "can-read": { stroke: "#5eb6f5", width: 1.75 },
  "can-write": { stroke: ACCENT_LINE, width: 2.75 },
};

/** The dashes of an access line that was only inferred. */
const INFERRED_DASH = "6 4";

/**
 * How a line is drawn: by its status for a reference (and for an access line that was added, removed or changed, so that a
 * comparison still reads), by its kind for an access line that did not change. An inferred access line is dashed.
 */
export function edgeLine(edge: { kind: EdgeKind; status: EdgeStatus; confidence?: AccessConfidence | undefined }): { stroke: string; width: number; dash?: string } {
  const status = EDGE_STYLE[edge.status];
  if (!isAccessKind(edge.kind)) return status;
  const kind = ACCESS_STYLE[edge.kind];
  const inferred = edge.confidence === "inferred";
  const dash = edge.status === "unchanged" ? (inferred ? INFERRED_DASH : kind.dash) : status.dash !== undefined ? status.dash : inferred ? INFERRED_DASH : undefined;
  return {
    stroke: edge.status === "unchanged" ? kind.stroke : status.stroke,
    width: Math.max(kind.width, status.width),
    ...(dash !== undefined ? { dash } : {}),
  };
}

/** A smooth line through the points dagre routed, ending at the last one. */
function curve(points: readonly Point[]): string {
  const [first, ...rest] = points;
  if (first === undefined || rest.length === 0) return "";
  const mid = (a: Point, b: Point) => `${num((a.x + b.x) / 2)} ${num((a.y + b.y) / 2)}`;
  let d = `M ${num(first.x)} ${num(first.y)}`;
  for (let i = 1; i < points.length; i++) {
    const at = points[i] as Point;
    const next = points[i + 1];
    if (next === undefined) d += ` L ${num(at.x)} ${num(at.y)}`;
    else d += ` Q ${num(at.x)} ${num(at.y)} ${mid(at, next)}`;
  }
  return d;
}

function findingsTitle(tally: NonNullable<ViewNode["findings"]>): string {
  const parts = SEVERITIES.flatMap((s) => (tally.bySeverity[s] ? [`${tally.bySeverity[s]} ${s}`] : []));
  return `${tally.count} finding${tally.count === 1 ? "" : "s"}: ${parts.join(", ")}`;
}

/** The marker for findings: a pill with the count, coloured by the worst severity. */
function marker(tally: NonNullable<ViewNode["findings"]>, right: number, y: number): string {
  const label = String(tally.count);
  const width = 12 + label.length * 7;
  const x = right - width / 2;
  return `<g><title>${esc(findingsTitle(tally))}</title><rect x="${num(x)}" y="${num(y - 8)}" width="${width}" height="16" rx="8" fill="${SEVERITY_COLOUR[tally.worst]}"/><text x="${num(x + width / 2)}" y="${num(y + 4)}" text-anchor="middle" font-family="${FONT_SANS}" font-size="10" font-weight="700" fill="${ON_BRIGHT}">${label}</text></g>`;
}

function groupSvg(group: LayoutGroup): string {
  const style = STATUS_STYLE[group.status];
  const [plainStroke, plainFill, plainDash] = GROUP_STYLE[group.kind];
  const stroke = style.stroke ?? plainStroke;
  const fill = style.stroke ? style.fill : plainFill;
  const dash = style.dash ?? plainDash;
  const right = group.x + group.width - 12;
  return `<g><rect x="${group.x}" y="${group.y}" width="${group.width}" height="${group.height}" rx="${RADIUS_GROUP}" fill="${fill}" stroke="${stroke}" stroke-width="1"${dash ? ` stroke-dasharray="${dash}"` : ""}/>
${glyphSvg(GROUP_GLYPHS[group.kind], group.x + 14, group.y + 8, 14, TEXT_MUTED)}<text x="${group.x + 34}" y="${group.y + HEADER - 9}" font-family="${FONT_MONO}" font-size="11" fill="${TEXT_MUTED}">${esc(group.heading)}</text>${group.badges.findings ? marker(group.badges.findings, right, group.y + HEADER / 2) : ""}
</g>`;
}

/** The side of the square an icon a caller chose takes in a card's tile. */
const ICON = 20;

/** The picture in a card's tile: the icon the caller chose for the node, or the engine's glyph of its category. */
function pictureOf(node: LayoutNode): (cx: number, cy: number, ink: string) => string {
  const icon = node.icon;
  if (icon !== undefined) {
    return (cx, cy) => {
      const x = cx - ICON / 2;
      const y = cy - ICON / 2;
      return "href" in icon
        ? `<image href="${esc(icon.href)}" x="${x}" y="${y}" width="${ICON}" height="${ICON}" preserveAspectRatio="xMidYMid meet"/>`
        : `<use href="#${esc(icon.symbol)}" x="${x}" y="${y}" width="${ICON}" height="${ICON}"/>`;
    };
  }
  return (cx, cy, ink) => glyphSvg(glyphOf(node.category), cx - 9, cy - 9, 18, ink);
}

/** The counts of a summary card: a hairline across it, then a square in each category's colour and the number of resources of it. */
function chipsSvg(node: LayoutNode): string {
  const counts = node.aggregate?.byCategory ?? {};
  let x = node.x + CARD_INSET;
  const y = node.y + node.height - 20;
  const parts = GRAPH_CATEGORIES.flatMap((category) => {
    const n = counts[category];
    if (n === undefined) return [];
    const out = `<rect x="${x}" y="${y}" width="9" height="9" rx="2" fill="${CATEGORY_COLOUR[category]}"/><text x="${x + 14}" y="${y + 8.5}" font-family="${FONT_MONO}" font-size="10.5" fill="${TEXT_ROLE}">${n}</text>`;
    x += 14 + String(n).length * 6.4 + 14;
    return [out];
  });
  return `<path d="M ${node.x + 1} ${y - 10} H ${node.x + node.width - 1}" stroke="${BORDER}" stroke-width="1"/>${parts.join("")}`;
}

function nodeSvg(node: LayoutNode, security: boolean, focused: boolean): string {
  const style = STATUS_STYLE[node.status];
  const findings = security ? node.badges.findings : null;
  // The Security view: a resource with findings is outlined in its worst severity (thick, with a halo), one that is only next to a subject is fainter.
  const stroke = findings ? SEVERITY_COLOUR[findings.worst] : focused ? ACCENT : (style.stroke ?? BORDER);
  const faded = node.status === "context" ? ' opacity="0.65"' : node.relation === "adjacent" ? ' opacity="0.72"' : "";
  const halo = findings ? `<rect x="${node.x - 3}" y="${node.y - 3}" width="${node.width + 6}" height="${node.height + 6}" rx="${RADIUS_CARD + 2}" fill="none" stroke="${stroke}" stroke-width="3" opacity="0.3"/>` : "";
  const ring = focused && !findings ? `<rect x="${node.x - 4}" y="${node.y - 4}" width="${node.width + 8}" height="${node.height + 8}" rx="${RADIUS_CARD + 3}" fill="none" stroke="${ACCENT}" stroke-width="1.5" opacity="0.55"/>` : "";
  const { x, y } = node;
  const overview = node.aggregate?.level === "overview";
  const mark = style.mark
    ? `<circle cx="${x}" cy="${y}" r="8" fill="${style.stroke ?? stroke}"/><text x="${x}" y="${y + 4}" text-anchor="middle" font-family="${FONT_SANS}" font-size="12" font-weight="700" fill="${ON_BRIGHT}">${style.mark}</text>`
    : "";
  const card = cardSvg(
    node,
    { fill: style.fill, stroke, strokeWidth: findings ? 3 : focused ? 1.5 : 1, dash: style.dash },
    node.category,
    pictureOf(node),
    {
      name: clipMiddle(node.label, CARD_LABEL_CHARS),
      // A summary card stands for no one service: what it holds is its role line.
      role: overview ? clipMiddle(node.kind, CARD_KIND_CHARS) : roleOf({ ...node, type: node.kind }),
      ...(overview ? {} : { mono: clipMiddle(node.kind, CARD_KIND_CHARS) }),
      strike: node.status === "removed",
    },
  );
  return `<g${faded}><title>${esc(node.title)}</title>${halo}${ring}
${card}${overview ? chipsSvg(node) : ""}${mark}${node.badges.findings ? marker(node.badges.findings, x + node.width - 6, y) : ""}
</g>`;
}

function legend(view: GraphView, y: number): string {
  const items: { colour: string; text: string }[] = [];
  if (view.compared) {
    items.push({ colour: CHANGE.added.stroke, text: "+ added" }, { colour: CHANGE.removed.stroke, text: "- removed" }, { colour: CHANGE.changed.stroke, text: "~ changed" });
  }
  if (view.level === "overview") {
    const present = new Set(view.nodes.flatMap((n) => Object.keys(n.aggregate?.byCategory ?? {})));
    for (const category of GRAPH_CATEGORIES) if (present.has(category)) items.push({ colour: CATEGORY_COLOUR[category], text: category });
  }
  for (const s of SEVERITIES) if (view.findings?.bySeverity[s]) items.push({ colour: SEVERITY_COLOUR[s], text: s });
  for (const kind of ACCESS_EDGE_KINDS) {
    const words = edgeWords(kind);
    if (words !== undefined && view.edges.some((e) => e.kind === kind)) items.push({ colour: ACCESS_STYLE[kind].stroke, text: words });
  }
  if (view.edges.some((e) => e.confidence === "inferred")) items.push({ colour: TEXT_MUTED, text: "dashed: inferred" });
  let x = 24;
  return items
    .map((item) => {
      const out = `<rect x="${num(x)}" y="${y - 9}" width="10" height="10" rx="3" fill="${item.colour}"/><text x="${num(x + 16)}" y="${y}" font-family="${FONT_SANS}" font-size="10.5" fill="${TEXT_MUTED}">${esc(item.text)}</text>`;
      x += 16 + item.text.length * 6 + 16;
      return out;
    })
    .join("\n");
}

/** The middle of a line, where the number of references it stands for is written. */
function middle(points: readonly Point[]): Point | undefined {
  const n = points.length;
  if (n === 0) return undefined;
  if (n % 2 === 1) return points[(n - 1) / 2];
  const [a, b] = [points[n / 2 - 1] as Point, points[n / 2] as Point];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** The picture of `view`, its boxes packed toward `options.aspect` (width over height; see {@link LayoutOptions}) and its cards showing the icons `options.icon` chooses. */
export function renderGraphSvg(view: GraphView, options: LayoutViewOptions = {}): string {
  const layout = layoutGraphView(view, options);
  const head = layout.header;
  const rows = headerRows(view);
  const top = layout.top;
  const empty = view.nodes.length === 0;
  const foot = layout.footer;
  const message = empty ? (view.mode === "delta" ? "No changes." : "No resources to draw.") : "";

  const bodyWidth = empty ? 360 : layout.width;
  const bodyHeight = empty ? top + 56 : layout.height;
  const keyItems = legend(view, 0) !== "";
  const footTop = bodyHeight + 4;
  // Wide enough for the longest line under the picture, so a small picture does not cut its notes off.
  const noteWidth = Math.max(0, ...foot.map((line) => 48 + line.length * 6));
  const width = Math.ceil(Math.max(bodyWidth, 360, noteWidth));
  const height = Math.ceil(footTop + foot.length * 16 + (keyItems ? 24 : 0) + 12);

  const parts: string[] = [];
  head.forEach((line, i) => {
    const title = i === 0 && view.title;
    parts.push(`<text x="24" y="${rows.ys[i] ?? 24 + i * 18}" font-family="${FONT_SANS}" font-size="${title ? 22 : 12}" font-weight="${title ? 700 : 400}" fill="${title ? TEXT : TEXT_MUTED}"${title ? ' letter-spacing="-0.3"' : ""}>${esc(line)}</text>`);
  });
  const focus = view.focus?.node;
  if (!empty) {
    for (const group of layout.groups) parts.push(groupSvg(group));
    for (const edge of layout.edges) {
      const d = curve(edge.points);
      if (d === "") continue;
      const s = edgeLine(edge);
      parts.push(`<path d="${d}" fill="none" stroke="${s.stroke}" stroke-width="${s.width}"${s.dash ? ` stroke-dasharray="${s.dash}"` : ""} stroke-linecap="round"/>`);
    }
    for (const node of layout.nodes) parts.push(nodeSvg(node, layout.view === "security", node.id === focus));
    // The round ends of a line sit over the cards it touches, so each stays whole.
    for (const edge of layout.edges) {
      const [first, last] = [edge.points[0], edge.points[edge.points.length - 1]];
      if (first === undefined || last === undefined || first === last) continue;
      const colour = edgeLine(edge).stroke;
      parts.push(dotSvg(first, colour), dotSvg(last, colour));
    }
    for (const edge of layout.edges) {
      const label = [edge.label, edge.count > 1 ? `×${edge.count}` : undefined].filter((part) => part !== undefined).join(" ");
      const at = label === "" ? undefined : middle(edge.points);
      const title = edge.count > 1 ? `${edge.count} references` : [edge.label, edge.basis].filter((part) => part !== undefined).join(", ");
      const line = edgeLine(edge);
      // A plain reference's words are muted; an access line's, or a changed line's, wear the line's own colour.
      const ink = isAccessKind(edge.kind) || edge.status !== "unchanged" ? line.stroke : TEXT_ROLE;
      if (at !== undefined) parts.push(pillSvg(label, at, line.stroke === LINE ? BORDER : line.stroke, ink, title));
    }
  } else {
    parts.push(`<text x="24" y="${top + 36}" font-family="${FONT_SANS}" font-size="13" fill="${TEXT_MUTED}">${message}</text>`);
  }
  foot.forEach((line, i) => {
    parts.push(`<text x="24" y="${footTop + 12 + i * 16}" font-family="${FONT_SANS}" font-size="10.5" fill="${TEXT_MUTED}">${esc(line)}</text>`);
  });
  if (keyItems) parts.push(legend(view, footTop + foot.length * 16 + 20));

  const description = `${view.nodes.length} resource${view.nodes.length === 1 ? "" : "s"} in ${view.groups.length} group${view.groups.length === 1 ? "" : "s"}, ${view.edges.length} reference${view.edges.length === 1 ? "" : "s"}.`;
  const canvas = canvasSvg("tg", width, height);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="tg-title tg-desc">
<title id="tg-title">${esc(view.title ?? "Infrastructure graph")}</title>
<desc id="tg-desc">${esc(description)}</desc>
<defs>${canvas.defs}</defs>
${canvas.body}
${parts.join("\n")}
</svg>`;
}
