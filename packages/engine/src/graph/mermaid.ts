// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import { edgeWords } from "./edge-kinds.ts";
import { kindOf } from "./layout-view.ts";
import { type EdgeStatus, type GraphStatus, type GraphView, glueCutNote, isAccessKind, type ViewEdge, type ViewGroup, type ViewNode } from "./view.ts";

/**
 * A {@link GraphView} as a Mermaid flowchart, for places that draw Mermaid themselves,
 * such as a pull request comment: scopes and module calls are subgraphs, a reference is
 * an arrow from the resource that refers to the one it refers to. Statuses and findings
 * are in the text of the node (`+ `, `- `, `~ `, and a count), and in a class for colour.
 */

/** Mermaid text in quotes: entity codes for what would end the string or be read as markup. */
function text(value: string): string {
  const entities: Record<string, string> = { "#": "#35;", '"': "#quot;", "<": "#lt;", ">": "#gt;", "&": "#amp;", "|": "#124;", "`": "#96;" };
  return [...value].filter((ch) => ch >= " ").map((ch) => entities[ch] ?? ch).join("");
}

const MARK: Partial<Record<GraphStatus, string>> = { added: "+ ", removed: "- ", changed: "~ " };

const CLASS_STYLE: Record<string, string> = {
  added: "fill:#f0fdf4,stroke:#15803d,color:#14532d",
  removed: "fill:#fef2f2,stroke:#b91c1c,color:#7f1d1d,stroke-dasharray:4 3",
  changed: "fill:#fffbeb,stroke:#b45309,color:#78350f",
  context: "fill:#ffffff,stroke:#9a9fa4,color:#5c6165",
  critical: "stroke:#7f1d1d,stroke-width:3px",
  high: "stroke:#b91c1c,stroke-width:3px",
  medium: "stroke:#b45309,stroke-width:3px",
  low: "stroke:#a16207,stroke-width:3px",
  info: "stroke:#475569,stroke-width:3px",
};

/** The colour and width of an access line in Mermaid: GitHub draws the flowchart on a page of either colour, so these stay the mid-tone colours that hold on both, not the dark theme's. */
const ACCESS_STYLE = {
  "can-assume": { stroke: "#6d28d9", width: 2 },
  "can-read": { stroke: "#0e7490", width: 2 },
  "can-write": { stroke: "#c2410c", width: 2.5 },
} as const;

const LINK: Record<EdgeStatus, { arrow: string; style?: string }> = {
  unchanged: { arrow: "-->" },
  added: { arrow: "==>", style: "stroke:#15803d,stroke-width:2px" },
  removed: { arrow: "-.->", style: "stroke:#b91c1c,stroke-width:2px" },
  changed: { arrow: "==>", style: "stroke:#b45309,stroke-width:2px" },
};

/**
 * The arrow of a line and its style. A reference, and an access line that changed, are drawn by status. An access line that did not change
 * has the colour of its kind, and an inferred one is dotted (its words say `inferred` too).
 */
function linkOf(edge: ViewEdge): { arrow: string; style?: string } {
  const link = LINK[edge.status];
  if (!isAccessKind(edge.kind) || edge.status !== "unchanged") return link;
  const { stroke, width } = ACCESS_STYLE[edge.kind];
  return { arrow: edge.confidence === "inferred" ? "-.->" : "-->", style: `stroke:${stroke},stroke-width:${width}px` };
}

function nodeLine(node: ViewNode, indent: string): string {
  const mark = MARK[node.status] ?? "";
  const findings = node.findings ? ` [${node.findings.count} ${node.findings.worst}]` : "";
  return `${indent}${node.id}["${text(`${mark}${kindOf(node)}`)}<br/>${text(node.label)}${text(findings)}"]`;
}

function groupTitle(group: ViewGroup): string {
  const status = group.status === "unchanged" || group.status === "context" ? "" : ` [${group.status}]`;
  const findings = group.findings ? ` [${group.findings.count} ${group.findings.worst}]` : "";
  return `${group.label}${group.detail ? ` ${group.detail}` : ""}${status}${findings}`;
}

export function renderGraphMermaid(view: GraphView): string {
  const lines: string[] = [];
  if (view.title) lines.push(`---`, `title: "${text(view.title)}"`, `---`);
  lines.push("flowchart TB");
  if (view.nodes.length === 0) lines.push(`  empty["${view.mode === "delta" ? "No changes." : "No resources to draw."}"]`);
  if (view.glueCut) lines.push(`  glue_cut["${text(glueCutNote(view))}"]`);

  const emit = (group: ViewGroup, depth: number) => {
    const pad = "  ".repeat(depth);
    lines.push(`${pad}subgraph ${group.id}["${text(groupTitle(group))}"]`);
    const opened = lines.length;
    for (const child of view.groups) if (child.parent === group.id) emit(child, depth + 1);
    for (const node of view.nodes) if (node.group === group.id) lines.push(nodeLine(node, `${pad}  `));
    // A subgraph holds at least one node in Mermaid: a VPC or subnet with nothing in it says what it is.
    if (lines.length === opened) lines.push(`${pad}  ${group.id}_self["${text(group.resource?.type ?? group.kind)}"]`);
    lines.push(`${pad}end`);
  };
  for (const group of view.groups) if (group.parent === null) emit(group, 1);

  const styled = new Map<string, string[]>();
  const classify = (name: string, id: string) => styled.set(name, [...(styled.get(name) ?? []), id]);
  for (const node of view.nodes) {
    if (node.status !== "unchanged") classify(node.status, node.id);
    if (node.findings) classify(node.findings.worst, node.id);
  }

  const linkStyles: string[] = [];
  view.edges.forEach((edge, i) => {
    const link = linkOf(edge);
    const words = [edgeWords(edge.kind, edge.confidence), edge.count > 1 ? `×${edge.count}` : undefined].filter((part) => part !== undefined).join(" ");
    lines.push(`  ${edge.from} ${link.arrow}${words === "" ? "" : `|"${text(words)}"|`} ${edge.to}`);
    if (link.style) linkStyles.push(`  linkStyle ${i} ${link.style}`);
  });
  lines.push(...linkStyles);

  for (const name of Object.keys(CLASS_STYLE)) {
    const ids = styled.get(name);
    if (ids === undefined) continue;
    lines.push(`  classDef ${name} ${CLASS_STYLE[name]}`, `  class ${ids.join(",")} ${name}`);
  }
  return `${lines.join("\n")}\n`;
}
