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
 * declarations, node shapes and `@{ }` properties, arrows, invisible links, chains and `&` groups, and skips styling,
 * classes, click handlers and subgraph boundaries (their members are still read).
 * Any other line it cannot read is an error that names the line: a line left out
 * in silence would be a component missing from the Terraform.
 */

export type InterchangeResult =
  | { ok: true; model: InfraModel; untranslated: string[]; warnings: string[] }
  | { ok: false; error: string };

const HEADER = /^(flowchart|graph)\b/i;

/*
 * Statements that carry no nodes or edges. A keyword that an arrow or `&` follows
 * is a node id instead (`style --> db`), and so is one with more id characters
 * after it (`class-a`).
 */
const keyword = (names: string): RegExp => new RegExp(`^(?:${names})(?=\\s|:|\\{|$)(?!\\s*(?:--|==|-\\.|<|&))`, "i");

/** Styling: the rest of the line belongs to it, `;` included. */
const STYLING = keyword("classDef|style|linkStyle|accTitle|accDescr");

/** Boundaries, classes and click handlers: only this statement is skipped. */
const SKIPPED = keyword("subgraph|end|direction|class|click");

/** A header on its own, with its optional direction. */
const HEADER_STATEMENT = /^(?:flowchart(?:-elk)?|graph)(?:\s+(?:TB|TD|BT|RL|LR|[<>^v]))?$/i;

/** An `accDescr {` block runs to the line with its `}`. */
const ACC_BLOCK = /^accDescr\s*\{[^}]*$/i;

/** The longest piece of a line that an error quotes. */
const QUOTED_MAX = 120;

/** The most lines one quoted label may run over. */
const LABEL_LINES_MAX = 50;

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

/** The ids a node may carry: letters and their marks, digits, `_`, `.` and `-`. */
function isIdChar(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{M}\p{N}_.-]/u.test(ch);
}

/** Characters `.` does not match in a regular expression: the label may not contain them. */
const LINE_BREAK = /[\n\r\u2028\u2029]/;

/** Shape openers, longest first, as the grammar tries them. */
const OPENERS = ["[[", "[(", "((", "{{", "[", "(", "{", ">"];

/** Shape closers that end a label, longest first. */
const CLOSERS = ["]]", ")]", "))", "}}", "]", ")", "}"];

/** `id@{ shape: …, label: … }`: a node written as properties. */
function parseProperties(id: string, rest: string): { id: string; label: string } | null {
  if (!rest.startsWith("@{") || !rest.endsWith("}")) return null;
  const label = /(?:^|[,{])\s*label\s*:\s*("[^"]*"|[^,}]*)/.exec(rest.slice(1))?.[1] ?? "";
  return { id, label: label.trim() };
}

/**
 * A node with an optional shape: `id`, `id[Label]`, `id(Label)`, `id((Label))`,
 * `id{Label}`, `id[(Label)]`, `id[[Label]]`, `id{{Label}}`, `id>Label]`, `id@{ … }`. The label
 * is whatever lies between the opener and the closer at the end of the text.
 */
function parseNode(raw: string): { id: string; label: string } | null {
  let i = 0;
  while (isIdChar(raw[i])) i++;
  if (i === 0) return null;
  const id = raw.slice(0, i);
  i = skipSpace(raw, i);
  if (i === raw.length) return { id, label: "" };
  if (raw[i] === "@") return parseProperties(id, raw.slice(i).trimEnd());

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
 * The strokes that open a label written between them, and what closes it. A closer
 * with an `o` or `x` head counts only where the arrow visibly ends.
 */
const INLINE_LABELS = [
  { open: "--", close: "--", closers: ["-->", "---", "--o", "--x"] },
  { open: "==", close: "==", closers: ["==>", "===", "==o", "==x"] },
  { open: "-.", close: ".-", closers: [".->", ".-o", ".-x", ".-"] },
];

/** Whether an `o` or `x` arrow head ends here: a space, a `|label|` or the end of the statement follows. */
function headEnds(ch: string | undefined): boolean {
  return ch === undefined || isSpace(ch) || "|;&".includes(ch);
}

/**
 * A line, or one piece of it, with its `mask`: the same text with everything inside
 * a label replaced by `_`, so that an arrow, `&` or `;` written there is not read
 * as one. The two have the same length.
 */
type Piece = { text: string; mask: string };

/** A piece of a piece, trimmed. */
function slice({ text, mask }: Piece, from: number, to: number = text.length): Piece {
  let start = from;
  let end = to;
  while (start < end && isSpace(text[start])) start++;
  while (end > start && isSpace(text[end - 1])) end--;
  return { text: text.slice(start, end), mask: mask.slice(start, end) };
}

/** Whether what follows the quote at `at` ends a label: a shape closer, `|` or the stroke that closes an inline label. */
function closesLabel(line: string, at: number, properties: boolean): boolean {
  const next = skipSpace(line, at + 1);
  const ch = line[next];
  if (ch !== undefined && (properties ? "])}|," : "])}|").includes(ch)) return true;
  return ["--", "==", ".-"].some((stroke) => line.startsWith(stroke, next));
}

/** Whether the quote at `at` comes straight after a label opener, so it opens a label of its own. */
function followsOpener(line: string, at: number): boolean {
  let i = at - 1;
  while (i >= 0 && isSpace(line[i])) i--;
  return i >= 0 && "[({|".includes(line[i] as string);
}

/**
 * The quote that closes the one at `open`, or -1. A next quote that opens another
 * label, as in `["oops] --> b["x"]`, closes nothing.
 */
function closingQuote(line: string, open: number, properties: boolean): number {
  const close = line.indexOf('"', open + 1);
  return close !== -1 && followsOpener(line, close) && !closesLabel(line, close, properties) ? -1 : close;
}

/**
 * Read a line once, from left to right, and decide what is label before anything
 * splits it:
 *
 * - `[…]`, `(…)`, `{…}` and `|…|` hide their content.
 * - A `"` starts a quoted run only where a label can start. Elsewhere, as in
 *   `[12" rack]`, it is a character like any other.
 * - `A -- label --> B`, `A == label ==> B` and `A -. label .-> B`, the forms that
 *   put the label between the strokes, become `A --> B`.
 * - The id in `A e1@--> B` names the edge and is dropped, and added to `edgeIds`.
 *
 * A `%%` outside quotes starts a comment, which is dropped.
 *
 * A quote, bracket or pipe that never closes hides nothing. `open` says that a
 * quoted label is not closed on this line.
 */
function scan(line: string, edgeIds: Set<string>): Piece & { open: boolean } {
  const chars = line.split("");
  let text = "";
  let mask = "";
  let kept = 0;
  let open = false;
  // Where the comment starts, if there is one.
  let cut = line.length;
  // A line break left inside the line ends what a comment may cover.
  let comments = 0;
  for (let i = line.length - 1; i >= 0 && !comments; i--) if (LINE_BREAK.test(line[i] as string)) comments = i + 1;
  // The next closing stroke of each form, searched again only once it is passed.
  const next = INLINE_LABELS.map(() => 0);
  let depth = 0;
  let opened = 0;
  // Inside `@{ }`, where a quote may follow any character.
  let properties = false;
  // The last character before this one that is not a space.
  let last = "";

  /** Replace `line[from, to)` with `by`. */
  const replace = (from: number, to: number, by: string): void => {
    text += line.slice(kept, from) + by;
    mask += chars.slice(kept, from).join("") + by;
    kept = to;
  };

  /** The inline label that starts at `at`: replace it and return its end, or -1. */
  const inlineLabel = (at: number): number => {
    const form = INLINE_LABELS.findIndex((f) => line.startsWith(f.open, at));
    const found = INLINE_LABELS[form];
    const after = line[at + 2];
    // Three strokes, `-->`, `--o ` or `--|text|` are an arrow of their own.
    if (!found || after === undefined || "-=.>|".includes(after) || "-=.".includes(line[at - 1] || " ")) return -1;
    if ((after === "o" || after === "x") && headEnds(line[at + 3])) return -1;
    let search = at + 2;
    const first = skipSpace(line, search);
    if (line[first] === '"') {
      const quote = closingQuote(line, first, false);
      if (quote === -1) {
        open = true;
        return -1;
      }
      search = quote + 1;
    }
    let close = next[form] as number;
    if (close !== -1 && close < Math.max(search, at + 3)) {
      close = line.indexOf(found.close, Math.max(search, at + 3));
      next[form] = close;
    }
    if (close === -1) return -1;
    // `a -- b %% note -->`: the closing stroke is part of the comment.
    const comment = line.indexOf("%%", Math.max(search, comments));
    if (comment !== -1 && comment < close) return -1;
    const closer = found.closers.find(
      (c) => line.startsWith(c, close) && (!/[ox]$/.test(c) || headEnds(line[close + c.length])),
    );
    if (!closer) return -1;
    let end = close + closer.length;
    if (!/[ox]$/.test(closer)) while (line[end] === closer[closer.length - 1]) end++;
    let from = at;
    while (from > kept && isSpace(line[from - 1])) from--;
    if (from > kept && line[from - 1] === "<") from--;
    end = skipSpace(line, end);
    replace(from, end, " --> ");
    return end;
  };

  /** Drop the `id` of an `id@-->` edge. `at` is the `@`. */
  const edgeId = (at: number): void => {
    if (!/^(?:<?(?:--|==|-\.)|[ox](?:--|==)|~~~)/.test(line.slice(at + 1, at + 4))) return;
    let from = at;
    while (from > kept && isIdChar(line[from - 1])) from--;
    if (from === at || from === 0 || !isSpace(line[from - 1])) return;
    edgeIds.add(line.slice(from, at));
    replace(from, at + 1, "");
  };

  for (let i = 0; i < line.length; i++) {
    const ch = line[i] as string;
    const starts = properties || (last !== "" && "[({|".includes(last));
    if ((ch === '"' && (starts || (depth === 0 && (i === 0 || isSpace(line[i - 1]) || last === ">")))) || (ch === "|" && depth === 0)) {
      const close = ch === '"' && starts ? closingQuote(line, i, properties) : line.indexOf(ch, i + 1);
      if (close !== -1) {
        if (depth === 0) chars.fill("_", i + 1, close);
        i = close;
      } else if (ch === '"' && starts && !closesLabel(line, i, properties)) {
        open = true;
      }
    } else if (ch === "[" || ch === "(" || ch === "{") {
      if (depth++ === 0) {
        opened = i;
        properties = ch === "{" && line[i - 1] === "@";
      }
    } else if ((ch === "]" || ch === ")" || ch === "}") && depth > 0) {
      if (--depth === 0) {
        chars.fill("_", opened + 1, i);
        properties = false;
      }
    } else if (ch === "%" && line[i + 1] === "%" && !open && i >= comments) {
      cut = i;
      break;
    } else if (depth === 0 && ch === "@") {
      edgeId(i);
    } else if (depth === 0 && (ch === "-" || ch === "=")) {
      const end = inlineLabel(i);
      if (end !== -1) {
        i = end - 1;
        last = ">";
        continue;
      }
    }
    if (!isSpace(line[i])) last = line[i] as string;
  }
  replace(cut, cut, "");

  return { text, mask, open };
}

/** Split at a separator that is not inside a label. */
function split(piece: Piece, separator: "&" | ";"): Piece[] {
  const parts: Piece[] = [];
  let from = 0;
  for (let at = piece.mask.indexOf(separator); at !== -1; at = piece.mask.indexOf(separator, from)) {
    parts.push(slice(piece, from, at));
    from = at + 1;
  }
  parts.push(slice(piece, from));
  return parts;
}
/**
 * The arrow that starts at `at`, with its optional `|label|` and the space around
 * it, as the index just past it, or null. Arrows are `-->`, `---`, `--`, `==>`,
 * `===`, `==`, `<-->`, `<==>`, `-.->`, `-..->`, `<-.->`, `--o`, `--x`, `o--o`, `x--x`, longer ones
 * such as `---->`, and the like. `~~~` is the invisible link.
 */
function arrowEnd(text: string, at: number): number | null {
  let i = at;
  // `o--o` and `x--x`: a head at the start counts only after a space and with the same head at the end.
  const tail = text[i] === "o" || text[i] === "x" ? (text[i] as string) : "";
  if (tail && !(isSpace(text[i - 1]) && (text.startsWith("--", i + 1) || text.startsWith("==", i + 1)))) return null;
  if (text[i] === "<" || tail) i++;
  const stroke = text[i];
  let end: number | null = null;
  if (stroke === "~" && i === at) {
    let run = 0;
    while (text[i + run] === "~") run++;
    if (run >= 3) end = i + run;
  } else if (stroke === "-" || stroke === "=") {
    let run = 0;
    while (text[i + run] === stroke) run++;
    if (run >= 2) {
      end = i + run;
    } else if (stroke === "-" && text[i + 1] === ".") {
      let dots = i + 1;
      while (text[dots] === ".") dots++;
      if (text[dots] === "-") end = dots + 1;
    }
  }
  if (end === null || (tail && text[end] !== tail)) return null;
  if (text[end] === ">") end++;
  else if ((text[end] === "o" || text[end] === "x") && (isSpace(text[end + 1]) || text[end + 1] === "|")) end++;
  end = skipSpace(text, end);
  if (text[end] === "|") {
    const close = text.indexOf("|", end + 1);
    if (close !== -1) end = skipSpace(text, close + 1);
  }
  return end;
}

/**
 * The pieces between arrows. An empty piece is an arrow with nothing on one side.
 * `joined[i]` is false where only an invisible link stands between piece `i` and the next.
 */
function splitOnArrows(piece: Piece): { parts: Piece[]; joined: boolean[] } {
  const { mask } = piece;
  const parts: Piece[] = [];
  const joined: boolean[] = [];
  let pieceStart = 0;
  let i = 0;
  while (i < mask.length) {
    const spaceEnd = skipSpace(mask, i);
    const end = arrowEnd(mask, spaceEnd);
    if (end === null) {
      i = spaceEnd > i ? spaceEnd : i + 1;
      continue;
    }
    parts.push(slice(piece, pieceStart, i));
    joined.push(mask[spaceEnd] !== "~");
    pieceStart = end;
    i = end;
  }
  parts.push(slice(piece, pieceStart));
  return { parts, joined };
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
  // A quoted label in backticks is Mermaid's markdown string.
  const text = quoted ? quoted[1]?.replace(/^`(.*)`$/, "$1") : trimmed;
  return text?.replace(/<br\s*\/?>/gi, " ").replace(/\s+/g, " ") ?? "";
}

/** Drop a trailing `:::className`, which only styles the node. */
function stripClass(operand: Piece): Piece {
  const at = operand.text.lastIndexOf(":::");
  return at !== -1 && /^[\w-]+$/.test(operand.text.slice(at + 3)) ? slice(operand, 0, at) : operand;
}

/** Whether a second node follows the first one's shape with no arrow between them. */
function hasSecondNode({ mask }: Piece): boolean {
  const close = mask.search(/[\])}]/);
  return close !== -1 && /^[\])}]+\s*[\p{L}\p{M}\p{N}_.-]+\s*(?:[[({>@]|$)/u.test(mask.slice(close));
}

/**
 * The line that closes the quoted label left open on line `from`, or -1. The next
 * quote must end a label: one that opens a label of its own belongs to a later
 * line, so the first one was never closed. Comment lines are no part of a label.
 */
function labelEndLine(lines: string[], from: number, first: number): number {
  for (let end = from + 1; end < lines.length && end - first < LABEL_LINES_MAX; end++) {
    const line = (lines[end] as string).trim();
    const quote = line.startsWith("%%") ? -1 : line.indexOf('"');
    if (quote === -1) continue;
    return closesLabel(line, quote, true) && !followsOpener(line, quote) ? end : -1;
  }
  return -1;
}

/** The error for a line that cannot be read, by its index from 0. */
function unreadable(index: number, statement: string): InterchangeResult {
  const quoted = statement.length > QUOTED_MAX ? `${statement.slice(0, QUOTED_MAX)}...` : statement;
  return {
    ok: false,
    error: `Line ${index + 1}: cannot read "${quoted}". Expected a node or a connection such as \`a[Web app] --> b[Database]\`.`,
  };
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
  const edgeIds = new Set<string>();
  const links: GraphLink[] = [];
  const order: string[] = [];

  const declare = (raw: Piece): string | null => {
    const operand = stripClass(raw);
    const node = hasSecondNode(operand) ? null : parseNode(operand.text);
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

  /** Declare a statement's nodes and arrows; false when any part of it cannot be read. */
  const read = (statement: Piece): boolean => {
    // `e1@{ animate: true }` sets up the edge `e1`; it is not a node.
    const properties = statement.text.indexOf("@{");
    if (properties > 0 && edgeIds.has(statement.text.slice(0, properties).trim())) return true;
    const { parts, joined } = splitOnArrows(statement);
    const groups: string[][] = [];
    for (const operand of parts) {
      const ids: string[] = [];
      for (const part of split(operand, "&")) {
        const id = declare(part);
        if (id === null) return false;
        ids.push(id);
      }
      groups.push(ids);
    }
    for (let i = 0; i < joined.length; i++) {
      if (!joined[i]) continue;
      for (const from of groups[i] ?? []) {
        for (const to of groups[i + 1] ?? []) links.push({ from, to });
      }
    }
    return true;
  };

  // The closing text of an open `%%{ }%%` directive or `accDescr { }` block.
  let blockEnd = "";
  const lines = source.split(/\r\n?|\n/);
  for (let index = 0; index < lines.length; index++) {
    const rawLine = lines[index] as string;
    const raw = rawLine.trim();
    if (blockEnd) {
      if (raw.includes(blockEnd)) blockEnd = "";
      continue;
    }
    if (raw.startsWith("%%{") && !raw.includes("}%%")) {
      blockEnd = "}%%";
      continue;
    }
    if (raw.startsWith("%%")) continue;
    if (ACC_BLOCK.test(raw.split("%%", 1)[0] as string)) {
      blockEnd = "}";
      continue;
    }
    const first = index;
    let joinedLine = raw;
    let scanned = scan(joinedLine, edgeIds);
    // A quoted label may run over several lines. Styling text is not a label.
    while (scanned.open && !STYLING.test(raw)) {
      const end = labelEndLine(lines, index, first);
      if (end === -1) return unreadable(first, raw);
      for (const next of lines.slice(index + 1, end + 1)) {
        if (!next.trim().startsWith("%%")) joinedLine += ` ${next.trim()}`;
      }
      index = end;
      scanned = scan(joinedLine, edgeIds);
    }
    for (const { text: statement, mask } of split(scanned, ";")) {
      if (STYLING.test(statement)) break;
      if (!statement || HEADER_STATEMENT.test(statement) || SKIPPED.test(statement)) continue;
      if (!read({ text: statement, mask })) return unreadable(first, statement);
    }
  }

  if (order.length === 0) {
    return { ok: false, error: "No nodes were found in this flowchart." };
  }

  // A bare id like `db` is matched too — it is often the most telling word.
  const boxes: GraphBox[] = order.map((ref) => ({ ref, label: labels.get(ref) || ref }));
  return { ok: true, ...buildGraphModel(boxes, links), warnings: [] };
}
