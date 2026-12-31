// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * The look of every picture the engine draws, in two themes over the same token names: `dark` (the default) and
 * `light`. Colours live in a {@link Theme}; fonts, radii, line widths and card sizes are the same in both and are
 * exported on their own. The SVG exports, the draw.io file and a viewer that draws the layout itself (a React Flow
 * canvas, say) read the same tokens: a renderer takes a value from a theme, never a literal, and a viewer that follows
 * the page's light or dark mode picks `THEMES[mode]`.
 *
 * In both themes every text colour holds at least 4.5 to 1 against the surface it is drawn on (`canvas`, `surface`,
 * a box's fill or the tile a glyph sits on; `tests/theme.test.ts` checks both). A line, a border and a box outline
 * are not text and are deliberately quiet. The page, its boxes and the focus ring are neutral in both, so a colour
 * always means something: a category, a kind of access, a change or a severity. Pure data and two small colour helpers: no imports, so any module may import it.
 */

export const THEME_NAMES = ["dark", "light"] as const;
export type ThemeName = (typeof THEME_NAMES)[number];
/** The theme every output uses when none is asked for. */
export const DEFAULT_THEME: ThemeName = "dark";

/** What a node is, to a colour. The graph's categories and the architecture model's share one table. */
export type VisualCategory = "network" | "compute" | "storage" | "identity" | "data" | "other" | "observability" | "edge";

/** The kinds of box (a scope, an environment, a module call, a VPC, a subnet, the row of gateways, what is in no network). */
type BoxKind = "scope" | "environment" | "module" | "network" | "subnet" | "edge" | "outside";

/** What a comparison found, and the colour of its mark. */
type ChangeKind = "added" | "removed" | "changed";
type SeverityKind = "critical" | "high" | "medium" | "low" | "info";
/** The access types of the architecture model, and the access lines of the graph. */
type ModelAccessKind = "runs-as" | "read" | "write" | "admin" | "unscoped";
type GraphAccessKind = "can-assume" | "can-read" | "can-write";

export type Theme = {
  name: ThemeName;
  /** The page, and the dots of the grid over it. */
  canvas: string;
  gridDot: string;
  /** A resource card and its 1 pixel outline. */
  surface: string;
  border: string;
  /** The faint lift under a card, one offset rectangle in this colour and opacity, so the file needs no filter. */
  lift: { colour: string; opacity: number };
  /** The name on a card, the role under it, the address in monospace under that, and the words that sit on the canvas. */
  text: string;
  textRole: string;
  textFaint: string;
  textMuted: string;
  /** The ring round the node a view is about: the ink itself, never a hue. `accentLine` is the highlight of a write line and its words. */
  accent: string;
  accentLine: string;
  /** The line between two cards, a plain reference. */
  line: string;
  /** The fill every box shares and the outline of each kind: boxes differ by their outline only. */
  boxFill: string;
  boxOutline: Readonly<Record<BoxKind, string>>;
  /** The tint of a category: its icon tile, its legend square and the stroke of its glyph. */
  categoryTint: Readonly<Record<VisualCategory, string>>;
  /** How far the tile's fill and outline are mixed from the card toward the tint. */
  tileMix: { fill: number; stroke: number };
  /** What a comparison found, in the colour of its mark; `fill` is the card's body. */
  change: Readonly<Record<ChangeKind, { stroke: string; fill: string }>>;
  /** The ink on a mark or a pill drawn in one of the bright colours (a change's stroke, a severity). */
  onBright: string;
  severity: Readonly<Record<SeverityKind, string>>;
  /** The colour of an access line in the graph (`can-assume`, `can-read`, `can-write`) and of an access edge in the model; the line style tells them apart too. */
  graphAccess: Readonly<Record<GraphAccessKind, string>>;
  modelAccess: Readonly<Record<ModelAccessKind, string>>;
};

const DARK: Theme = {
  name: "dark",
  canvas: "#0b0b0d",
  gridDot: "#4a4a4a",
  surface: "#141418",
  border: "#2b2b33",
  lift: { colour: "#000000", opacity: 0.35 },
  text: "#f4f4f6",
  textRole: "#a9a9b5",
  textFaint: "#8d8d99",
  textMuted: "#8d8d99",
  accent: "#f4f4f6",
  accentLine: "#e8915c",
  line: "#868693",
  boxFill: "#0d0d10",
  boxOutline: {
    scope: "#34343c",
    environment: "#33333b",
    module: "#32323a",
    // The Network view: the outline of a network is a cool blue, a subnet's a green, the row of gateways' a violet, and what is in no network a plain grey.
    network: "#34404f",
    subnet: "#33433b",
    edge: "#40384f",
    outside: "#34343c",
  },
  categoryTint: {
    network: "#6aa8ff",
    compute: "#a78bfa",
    data: "#2dd4bf",
    storage: "#f87171",
    identity: "#fbbf24",
    observability: "#f472b6",
    other: "#9aa3b2",
    edge: "#9aa3b2",
  },
  tileMix: { fill: 0.16, stroke: 0.34 },
  change: {
    added: { stroke: "#3ecf8e", fill: "#10241b" },
    removed: { stroke: "#f26d6d", fill: "#2a1416" },
    changed: { stroke: "#e5a93b", fill: "#2a210f" },
  },
  onBright: "#0b0b0d",
  severity: { critical: "#ff5b78", high: "#ff9a55", medium: "#f5c542", low: "#7dc8f5", info: "#a3acba" },
  graphAccess: { "can-assume": "#a78bfa", "can-read": "#5eb6f5", "can-write": "#e8915c" },
  modelAccess: { "runs-as": "#a1a1ad", read: "#6aa8ff", write: "#e8915c", admin: "#ff6b7a", unscoped: "#ff6b7a" },
};

/** White page and cards with hairline borders, grey lines, flat boxes a shade darker than the page; ink for focus, orange for a write line. */
const LIGHT: Theme = {
  name: "light",
  canvas: "#ffffff",
  gridDot: "#b2b2b2",
  surface: "#ffffff",
  border: "#d9dcdf",
  lift: { colour: "#111417", opacity: 0.06 },
  text: "#111417",
  textRole: "#43484c",
  textFaint: "#5c6165",
  textMuted: "#5c6165",
  accent: "#111417",
  accentLine: "#b25522",
  line: "#7d8287",
  boxFill: "#f6f7f8",
  boxOutline: {
    scope: "#c3c7cb",
    environment: "#c6cace",
    module: "#c9cdd0",
    network: "#b4c4da",
    subnet: "#b6cdbd",
    edge: "#c9bcdb",
    outside: "#c3c7cb",
  },
  categoryTint: {
    network: "#1f5fbf",
    compute: "#6b43c4",
    data: "#0b7466",
    storage: "#bf3434",
    identity: "#8f5a00",
    observability: "#b02468",
    other: "#5b6370",
    edge: "#5b6370",
  },
  tileMix: { fill: 0.11, stroke: 0.3 },
  change: {
    added: { stroke: "#12804f", fill: "#e5f4ec" },
    removed: { stroke: "#c2323f", fill: "#fbe8ea" },
    changed: { stroke: "#9c6100", fill: "#faefd8" },
  },
  onBright: "#ffffff",
  severity: { critical: "#c4183c", high: "#c2410c", medium: "#a15c07", low: "#0b6cb0", info: "#586274" },
  graphAccess: { "can-assume": "#6b43c4", "can-read": "#1d63c1", "can-write": "#b25522" },
  modelAccess: { "runs-as": "#5c6165", read: "#1d63c1", write: "#b25522", admin: "#c4183c", unscoped: "#c4183c" },
};

/** Both themes by name: what a viewer indexes with the page's mode (`THEMES[prefersDark ? "dark" : "light"]`). */
export const THEMES: Readonly<Record<ThemeName, Theme>> = { dark: DARK, light: LIGHT };

/** The theme called `name`; the default one when none is given. */
export function themeOf(name: ThemeName = DEFAULT_THEME): Theme {
  return THEMES[name];
}

/** Whether `value` names a theme: for a flag or an input that arrives as a string. */
export function isThemeName(value: string): value is ThemeName {
  return (THEME_NAMES as readonly string[]).includes(value);
}

/** The line between two cards: thin, dashed, and the round dots at its ends. */
export const LINE_WIDTH = 1.35;
export const LINE_DASH = "5 5";
export const DOT_RADIUS = 2.5;

/** The spacing of the dots of the grid, in pixels. */
export const GRID_STEP = 20;

/** Radii: a card, a box (a VPC, an account, a subnet) and the icon tile on a card. */
export const RADIUS_CARD = 10;
export const RADIUS_GROUP = 16;
export const RADIUS_TILE = 8;

/** Self-contained font stacks: a standalone SVG loads no font, so each ends in what every system has. */
export const FONT_SANS = "Inter,ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";
export const FONT_MONO = "'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";

/** The size of a card of one resource and the room it gives its icon tile. Shared by the model's layout and the graph's. */
export const CARD_WIDTH = 248;
export const CARD_HEIGHT = 88;
export const TILE_SIZE = 32;
/** The inset of everything on a card from its edge. */
export const CARD_INSET = 14;

/** A `#rrggbb` colour `t` of the way from `base` to `colour`: how a tile is tinted and a border is softened. Deterministic, so the same view gives the same bytes. */
function mix(colour: string, base: string, t: number): string {
  const channel = (hex: string, i: number) => Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  const out = [0, 1, 2].map((i) => Math.round(channel(base, i) + (channel(colour, i) - channel(base, i)) * t));
  return `#${out.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** The icon tile of a category on a card: a soft tint of its colour, a slightly stronger outline and the glyph in the full colour. */
export function tileStyle(theme: Theme, category: VisualCategory): { fill: string; stroke: string; ink: string } {
  const ink = theme.categoryTint[category];
  return { fill: mix(ink, theme.surface, theme.tileMix.fill), stroke: mix(ink, theme.surface, theme.tileMix.stroke), ink };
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
