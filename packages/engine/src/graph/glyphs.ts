// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import type { VisualCategory } from "../theme.ts";
import type { GraphCategory } from "./services.ts";

/**
 * The engine's own picture of a category: a line drawing on a 24 by 24 grid, drawn here and nowhere else, so
 * the engine ships no vendor art. A card shows it where no icon resolver gave a service icon. Each value is the
 * inside of an `<svg viewBox="0 0 24 24">`: stroked in `currentColor`, never filled, so the one who places it
 * chooses the colour. Fixed text, never built from anything a document says.
 */
export const CATEGORY_GLYPHS: Readonly<Record<GraphCategory, string>> = {
  // A globe: the way in from outside, and the network around it.
  network: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.4 4 5.6 4 9s-1.4 6.6-4 9c-2.6-2.4-4-5.6-4-9s1.4-6.6 4-9z"/>',
  // Braces: code that runs.
  compute: '<path d="M9 4C7 4 6 5 6 7v2.5C6 11 5 12 3.5 12 5 12 6 13 6 14.5V17c0 2 1 3 3 3M15 4c2 0 3 1 3 3v2.5c0 1.5 1 2.5 2.5 2.5-1.5 0-2.5 1-2.5 2.5V17c0 2-1 3-3 3"/>',
  // A volume: a drive with its light.
  storage: '<rect x="3" y="8" width="18" height="8" rx="2"/><path d="M7 12h.01M11 12h6"/>',
  // A shield with a keyhole.
  identity: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><circle cx="12" cy="10.5" r="2"/><path d="M12 12.5v3"/>',
  // A cylinder.
  data: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3"/>',
  // Four tiles.
  other: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
};

/** The glyphs of the architecture model's two extra categories: a pulse for observability, the globe for the edge. */
const MODEL_GLYPHS = {
  observability: '<path d="M3 12h4l2.5-6 4 12 2.5-6H21"/>',
  edge: CATEGORY_GLYPHS.network,
} as const;

/** The glyph of any category a card is tinted by. */
export function glyphOf(category: VisualCategory): string {
  return category === "observability" || category === "edge" ? MODEL_GLYPHS[category] : CATEGORY_GLYPHS[category];
}

/** The small mark in front of a box's label, on the same 24 grid: a cloud for an account or a network, layers for an environment, a cube for a module, a grid for a subnet, a globe for the edge, a dashed square for what is in no network. */
export const GROUP_GLYPHS: Readonly<Record<"scope" | "environment" | "module" | "network" | "subnet" | "edge" | "outside", string>> = {
  scope: '<path d="M7 18a4 4 0 0 1-.6-7.96A5.5 5.5 0 0 1 17 8.5a4.75 4.75 0 0 1 .5 9.5z"/>',
  environment: '<path d="M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 16.5l9 5 9-5"/>',
  module: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5"/>',
  network: '<path d="M7 18a4 4 0 0 1-.6-7.96A5.5 5.5 0 0 1 17 8.5a4.75 4.75 0 0 1 .5 9.5z"/>',
  subnet: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M4 12h16M12 4v16"/>',
  edge: CATEGORY_GLYPHS.network,
  outside: '<rect x="4" y="4" width="16" height="16" rx="3" stroke-dasharray="3 3"/>',
};
