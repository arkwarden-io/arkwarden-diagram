// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import { buildGraphModel, type GraphBox, type GraphLink } from "./graph-build.ts";
import { looksLikeArchitecture, parseArchitecture } from "./interchange-architecture.ts";
import type { InfraModel } from "./model.ts";

/**
 * Mermaid flowchart or `architecture-beta` diagram → model.
 *
 * `parseMermaid` picks the reader from the header. The architecture reader is in
 * `interchange-architecture.ts`; the rest of this comment is about the flowchart.
 *
 * A flowchart is the diagram format platform teams actually keep in their repos,
 * and it is text, so it can be read without a rendering engine or inference. Each
 * node's label is matched to a resource kind through the same registry keywords
 * the chat engine uses, so "Postgres database" lands on the same kind whether it
 * was typed in chat or drawn in a README. Each arrow becomes an edge the reviewer
 * owns; the honesty rules live in `graph-build.ts` and are shared with the
 * screenshot reader.
 *
 * Deliberately NOT a full Mermaid implementation: it reads `flowchart`/`graph`
 * declarations, node shapes, arrows, chains and `&` groups, and skips styling,
 * classes, click handlers and subgraph boundaries (their members are still read).
 */

export type InterchangeResult =
  | { ok: true; model: InfraModel; untranslated: string[]; warnings: string[] }
  | { ok: false; error: string };

const HEADER = /^(flowchart|graph)\b/i;

/** Lines that carry no nodes or edges and are safe to skip whole. */
const NOISE = /^(subgraph\b|end$|classDef\b|class\b|style\b|linkStyle\b|click\b|direction\b|%%)/i;

/*
 * The statement scanners below are written by hand rather than as regular
 * expressions. The patterns they replace ran an unanchored `\s*` or a lazy `.*?`
 * at every start position, so a long run of spaces made the cost grow with the
 * square or cube of the line (a line of 4,000 spaces took over a minute). Each
 * scanner here reads every character a constant number of times.
 */

/** The characters `\s` matches, tested without building a regular expression match per character. */
function isSpace(ch: string | undefined): boolean {
  if (ch === undefined) return false;
  const code = ch.charCodeAt(0);
  if (code < 128) return code === 32 || (code >= 9 && code <= 13);
  return (
    code === 0xa0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000 ||
    code === 0xfeff
  );
}

function skipSpace(text: string, from: number): number {
  let i = from;
  while (i < text.length && isSpace(text[i])) i++;
  return i;
}

/** The ids a node may carry: letters, digits, `_`, `.` and `-`. */
function isIdChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9_.-]/.test(ch);
}

/** Characters `.` does not match in a regular expression: the label may not contain them. */
const LINE_BREAK = /[\n\r\u2028\u2029]/;

/** Shape openers, longest first, as the grammar tries them. */
const OPENERS = ["[[", "[(", "((", "{{", "[", "(", "{", ">"];

/** Shape closers that end a label, longest first. */
const CLOSERS = ["]]", ")]", "))", "}}", "]", ")", "}"];

/**
 * A node with an optional shape: `id`, `id[Label]`, `id(Label)`, `id((Label))`,
 * `id{Label}`, `id[(Label)]`, `id[[Label]]`, `id{{Label}}`, `id>Label]`. The label is
 * whatever lies between the opener and the closer at the end of the text.
 */
function parseNode(raw: string): { id: string; label: string } | null {
  let i = 0;
  while (isIdChar(raw[i])) i++;
  if (i === 0) return null;
  const id = raw.slice(0, i);
  i = skipSpace(raw, i);
  if (i === raw.length) return { id, label: "" };

  const opener = OPENERS.find((o) => raw.startsWith(o, i));
  if (!opener) return null;
  const labelStart = skipSpace(raw, i + opener.length);

  let tail = raw.length;
  while (tail > labelStart && isSpace(raw[tail - 1])) tail--;
  const closer = CLOSERS.find((c) => tail - c.length >= i + opener.length && raw.startsWith(c, tail - c.length));
  if (!closer) return null;

  let labelEnd = Math.max(tail - closer.length, labelStart);
  while (labelEnd > labelStart && isSpace(raw[labelEnd - 1])) labelEnd--;
  const label = raw.slice(labelStart, labelEnd);
  if (LINE_BREAK.test(label)) return null;
  return { id, label };
}

/**
 * Remove the first `A -- label --> B` or `A == label ==> B` label, the form that
 * puts the label between the strokes, leaving `A --> B`. The opener is `--` or
 * `==`, then a label of at least one character that holds none of `-`, `=` or `>`,
 * then a closing stroke of `-->`, `==>`, `---` or `===`.
 */
function stripInlineLabel(statement: string): string {
  for (let open = 0; open + 1 < statement.length; open++) {
    const pair = statement.slice(open, open + 2);
    if (pair !== "--" && pair !== "==") continue;
    let close = open + 2;
    while (close < statement.length && !"-=>".includes(statement[close] as string)) close++;
    if (close === open + 2) continue;
    const stroke = statement.slice(close, close + 3);
    if (stroke !== "-->" && stroke !== "==>" && stroke !== "---" && stroke !== "===") continue;
    let from = open;
    while (from > 0 && isSpace(statement[from - 1])) from--;
    return `${statement.slice(0, from)} --> ${statement.slice(skipSpace(statement, close + 3))}`;
  }
  return statement;
}

/**
 * The arrow that starts at `at`, with its optional `|label|` and the space around
 * it, as the index just past it, or null. Arrows are `-->`, `---`, `--`, `==>`,
 * `===`, `==`, `<-->`, `<==>`, `-.->`, `-..->`, `<-.->` and the like.
 */
function arrowEnd(text: string, at: number): number | null {
  let i = at;
  if (text[i] === "<") i++;
  const stroke = text[i];
  let end: number | null = null;
  if (stroke === "-" || stroke === "=") {
    let run = 0;
    while (run < 3 && text[i + run] === stroke) run++;
    if (run >= 2) {
      end = i + run;
    } else if (stroke === "-" && text[i + 1] === ".") {
      let dots = i + 1;
      while (text[dots] === ".") dots++;
      if (text[dots] === "-") end = dots + 1;
    }
  }
  if (end === null) return null;
  if (text[end] === ">") end++;
  end = skipSpace(text, end);
  if (text[end] === "|") {
    const close = text.indexOf("|", end + 1);
    if (close !== -1) end = skipSpace(text, close + 1);
  }
  return end;
}

/** Split text into the pieces between arrows, trimmed, dropping empty ones. */
function splitOnArrows(text: string): string[] {
  const parts: string[] = [];
  let pieceStart = 0;
  let i = 0;
  while (i < text.length) {
    const spaceEnd = skipSpace(text, i);
    const end = arrowEnd(text, spaceEnd);
    if (end === null) {
      i = spaceEnd > i ? spaceEnd : i + 1;
      continue;
    }
    parts.push(text.slice(pieceStart, i));
    pieceStart = end;
    i = end;
  }
  parts.push(text.slice(pieceStart));
  return parts.map((p) => p.trim()).filter((p) => p.length > 0);
}

/** Whether pasted text is a flowchart or architecture diagram rather than Terraform or prose. */
export function looksLikeMermaid(source: string): boolean {
  if (looksLikeArchitecture(source)) return true;
  const first = source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !line.startsWith("%%"));
  return first !== undefined && HEADER.test(first);
}

function unquote(label: string): string {
  const trimmed = label.trim();
  const quoted = trimmed.match(/^"(.*)"$/);
  return (quoted ? quoted[1] : trimmed)?.replace(/<br\s*\/?>/gi, " ").replace(/\s+/g, " ") ?? "";
}

/**
 * Split a statement into its operands on arrows. Labelled arrows are stripped
 * first because their text can contain the characters the shape grammar keys on.
 */
function operands(statement: string): string[] {
  return splitOnArrows(stripInlineLabel(statement));
}

/**
 * Drop a `%%` comment. A line break inside the line (a lone carriage return)
 * ends what a comment may cover, so only a `%%` after the last one starts it.
 */
function stripComment(line: string): string {
  let after = 0;
  for (let i = line.length - 1; i >= 0; i--) {
    if (LINE_BREAK.test(line[i] as string)) {
      after = i + 1;
      break;
    }
  }
  const at = line.indexOf("%%", after);
  return at === -1 ? line : line.slice(0, at);
}

export function parseMermaid(source: string): InterchangeResult {
  if (looksLikeArchitecture(source)) return parseArchitecture(source);
  if (!looksLikeMermaid(source)) {
    return {
      ok: false,
      error:
        "This does not look like a Mermaid flowchart or architecture diagram. It should start with `flowchart`, `graph` or `architecture-beta`.",
    };
  }

  // Every node and every arrow, in document order. A node declared only inside an
  // arrow (`A --> B[Database]`) is still a declaration.
  const labels = new Map<string, string>();
  const links: GraphLink[] = [];
  const order: string[] = [];

  const declare = (raw: string): string | null => {
    const node = parseNode(raw);
    if (!node) return null;
    const { id, label } = node;
    if (!labels.has(id)) {
      labels.set(id, "");
      order.push(id);
    }
    const text = label ? unquote(label) : "";
    if (text && !labels.get(id)) labels.set(id, text);
    return id;
  };

  for (const rawLine of source.split(/\r?\n/)) {
    const line = stripComment(rawLine).trim().replace(/;$/, "");
    if (!line || HEADER.test(line) || NOISE.test(line)) continue;

    const groups = operands(line).map((op) =>
      op
        .split("&")
        .map((part) => declare(part.trim()))
        .filter((id): id is string => id !== null),
    );
    for (let i = 0; i < groups.length - 1; i++) {
      for (const from of groups[i] ?? []) {
        for (const to of groups[i + 1] ?? []) links.push({ from, to });
      }
    }
  }

  if (order.length === 0) {
    return { ok: false, error: "No nodes were found in this flowchart." };
  }

  // A bare id like `db` is matched too — it is often the most telling word.
  const boxes: GraphBox[] = order.map((ref) => ({ ref, label: labels.get(ref) || ref }));
  return { ok: true, ...buildGraphModel(boxes, links), warnings: [] };
}
