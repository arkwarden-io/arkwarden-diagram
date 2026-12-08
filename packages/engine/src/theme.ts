// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * The look of every picture the engine draws: one dark theme, no light variant. Colours, fonts, radii and card
 * sizes live here and nowhere else, so the SVG exports, the draw.io file and a viewer that draws the layout
 * itself (a React Flow canvas, say) read the same tokens. A renderer takes a value from here, never a literal.
 *
 * Every text colour holds at least 4.5 to 1 against the surface it is drawn on (`CANVAS`, `SURFACE` or the tile
 * a glyph sits on; `tests/theme.test.ts` checks it). A line, a border and a box outline are not text and are
 * deliberately quiet. The brand accent is for selection and for the highlight of an access line, nothing else.
 * Pure data and two small colour helpers: no imports, so any module may import it.
 */

/** The page, with a dotted grid over it. */
export const CANVAS = "#0b0b0d";
/** The dots of the grid, on `CANVAS`. */
export const GRID_DOT = "#24242b";
/** The spacing of the dots of the grid, in pixels. */
export const GRID_STEP = 20;

/** A resource card, a little lighter than the canvas, and its 1 pixel outline. */
export const SURFACE = "#141418";
export const BORDER = "#2b2b33";
/** The faint lift under a card, drawn as one offset rectangle so the file needs no filter. */
export const LIFT = "#000000";

/** The name on a card, the role under it, and the address in monospace under that. */
export const TEXT = "#f4f4f6";
export const TEXT_ROLE = "#a9a9b5";
export const TEXT_FAINT = "#8d8d99";
/** The label of a box and the words and counts that sit on the canvas. */
export const TEXT_MUTED = "#8d8d99";

/** The brand accent (ArkWarden orange): selection and focus. `ACCENT_LINE` is the same hue lifted until it reads on the dark surfaces: the highlight of an access line and its words. */
export const ACCENT = "#b25522";
export const ACCENT_LINE = "#e8915c";

/** The line between two cards: thin, dashed, grey, and the round dots at its ends. */
export const LINE = "#6a6a76";
export const LINE_WIDTH = 1.25;
export const LINE_DASH = "5 5";
export const DOT_RADIUS = 2.5;

/** Radii: a card, a box (a VPC, an account, a subnet) and the icon tile on a card. */
export const RADIUS_CARD = 10;
export const RADIUS_GROUP = 16;
export const RADIUS_TILE = 8;

/** Self-contained font stacks: a standalone SVG loads no font, so each ends in what every system has. */
export const FONT_SANS = "Inter,ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";
export const FONT_MONO = "'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";

/** The size of a card of one resource and the room it gives its icon tile. Shared by the model's layout and the graph's. */
export const CARD_WIDTH = 264;
export const CARD_HEIGHT = 96;
export const TILE_SIZE = 32;
/** The inset of everything on a card from its edge. */
export const CARD_INSET = 14;

/** What a node is, to a colour. The graph's categories and the architecture model's share one table. */
export type VisualCategory = "network" | "compute" | "storage" | "identity" | "data" | "other" | "observability" | "edge";

/** The tint of a category: its icon tile, its legend square and the stroke of its glyph. Each reads on `SURFACE` and `CANVAS` at 4.5 to 1 or better. */
export const CATEGORY_TINT: Readonly<Record<VisualCategory, string>> = {
  network: "#6aa8ff",
  compute: "#a78bfa",
  data: "#2dd4bf",
  storage: "#f87171",
  identity: "#fbbf24",
  observability: "#f472b6",
  other: "#9aa3b2",
  edge: "#9aa3b2",
};

/** What a comparison found, in the colour of its mark (a `+`, `-` or `~` says the same in words); never the state of a running resource. `fill` is the card's body. */
export const CHANGE: Readonly<Record<"added" | "removed" | "changed", { stroke: string; fill: string }>> = {
  added: { stroke: "#3ecf8e", fill: "#10241b" },
  removed: { stroke: "#f26d6d", fill: "#2a1416" },
  changed: { stroke: "#e5a93b", fill: "#2a210f" },
};

/** The ink on a mark or a pill drawn in one of the bright colours above. */
export const ON_BRIGHT = "#0b0b0d";

/** The colour of a finding's severity: a bright fill with `ON_BRIGHT` text, so the count reads at 4.5 to 1 or better. */
export const SEVERITY_TINT = {
  critical: "#ff5b78",
  high: "#ff9a55",
  medium: "#f5c542",
  low: "#7dc8f5",
  info: "#a3acba",
} as const;

/** A `#rrggbb` colour `t` of the way from `base` to `colour`: how a tile is tinted and a border is softened. Deterministic, so the same view gives the same bytes. */
function mix(colour: string, base: string, t: number): string {
  const channel = (hex: string, i: number) => Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  const out = [0, 1, 2].map((i) => Math.round(channel(base, i) + (channel(colour, i) - channel(base, i)) * t));
  return `#${out.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** The icon tile of a category on a card: a soft tint of its colour, a slightly stronger outline and the glyph in the full colour. */
export function tileStyle(category: VisualCategory): { fill: string; stroke: string; ink: string } {
  const ink = CATEGORY_TINT[category];
  return { fill: mix(ink, SURFACE, 0.16), stroke: mix(ink, SURFACE, 0.34), ink };
}

/** The contrast ratio of two `#rrggbb` colours (WCAG 2.x), for the test that holds the palette to its word. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [0, 1, 2].map((i) => {
      const c = Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
