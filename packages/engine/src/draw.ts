// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import { cleanText } from "./graph/text.ts";
import { CARD_INSET, DOT_RADIUS, FONT_MONO, FONT_SANS, GRID_STEP, RADIUS_CARD, RADIUS_TILE, type Theme, TILE_SIZE, tileStyle, type VisualCategory } from "./theme.ts";

/**
 * The pieces both SVG renderers draw the same way: the dotted canvas, a resource card, the round dots at the ends of a
 * line and the pill a line's words sit in. They take their colours from the {@link Theme} they are given and their fonts and sizes from `theme.ts`, never a literal.
 * Every string that comes from a document goes through {@link esc}; the rest is fixed.
 */

/** Text for XML: control characters dropped (they are not legal there), markup escaped. */
export function esc(text: string): string {
  return cleanText(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** A number for an attribute: one decimal at most. */
export const num = (n: number): string => String(Math.round(n * 10) / 10);

/** The page: the canvas colour and the dotted grid over it, `width` by `height`. `id` names the pattern, so two pictures inlined in one page do not share it. */
export function canvasSvg(theme: Theme, id: string, width: number, height: number): { defs: string; body: string } {
  const at = GRID_STEP / 2;
  return {
    defs: `<pattern id="${id}-grid" width="${GRID_STEP}" height="${GRID_STEP}" patternUnits="userSpaceOnUse"><circle cx="${at}" cy="${at}" r="0.9" fill="${theme.gridDot}"/></pattern>`,
    body: `<rect width="${width}" height="${height}" fill="${theme.canvas}"/>\n<rect width="${width}" height="${height}" fill="url(#${id}-grid)"/>`,
  };
}

/** A round dot for the end of a line, drawn over the card it touches so it stays whole. */
export function dotSvg(at: { x: number; y: number }, colour: string): string {
  return `<circle cx="${num(at.x)}" cy="${num(at.y)}" r="${DOT_RADIUS}" fill="${colour}"/>`;
}

/** A glyph from `glyphs.ts` (the inside of a 24 by 24 drawing) placed in a square of `size` pixels at `x`, `y`, stroked in `ink`. */
export function glyphSvg(glyph: string, x: number, y: number, size: number, ink: string): string {
  const scale = size / 24;
  return `<g transform="translate(${num(x)} ${num(y)}) scale(${Math.round(scale * 1000) / 1000})" fill="none" stroke="${ink}" stroke-width="${num(1.6 / scale)}" stroke-linecap="round" stroke-linejoin="round">${glyph}</g>`;
}

/** The icon tile at the left of a card: its category's tint, with `picture` (a glyph or an icon a caller chose) centred in it. */
function tileSvg(theme: Theme, x: number, y: number, category: VisualCategory, picture: (cx: number, cy: number, ink: string) => string): string {
  const tile = tileStyle(theme, category);
  return `<rect x="${x}" y="${y}" width="${TILE_SIZE}" height="${TILE_SIZE}" rx="${RADIUS_TILE}" fill="${tile.fill}" stroke="${tile.stroke}" stroke-width="1"/>${picture(x + TILE_SIZE / 2, y + TILE_SIZE / 2, tile.ink)}`;
}

export type CardText = {
  /** The bold name. */
  name: string;
  /** The line of plain English under it. */
  role: string;
  /** The address or type in monospace under that, in the grey of a quiet label; `undefined` leaves the row for `line`. */
  mono?: string | undefined;
  /** A line in the place of the monospace one, drawn in its own colour (a warning that must survive greyscale as text). */
  line?: { text: string; colour: string } | undefined;
  /** The name is struck through: the resource is gone in a comparison. */
  strike?: boolean | undefined;
};

export type CardLook = {
  fill?: string | undefined;
  stroke?: string | undefined;
  strokeWidth?: number | undefined;
  dash?: string | undefined;
  /** Draw the card behind the others: its body and tile at this opacity, its name in the quieter ink. The words stay solid, so they keep their contrast. */
  fade?: number | undefined;
};

/**
 * A card: a body with a faint lift under it, the tile at the left with the name beside it, the role under the tile
 * and the monospace line under that. The caller adds what sits on the card's corners (a mark, a count). `picture`
 * draws inside the tile.
 */
export function cardSvg(theme: Theme, box: { x: number; y: number; width: number; height: number }, look: CardLook, category: VisualCategory, picture: (cx: number, cy: number, ink: string) => string, text: CardText): string {
  const { x, y, width, height } = box;
  const strike = text.strike ? ' text-decoration="line-through"' : "";
  const body = [
    `<rect x="${x}" y="${y + 2}" width="${width}" height="${height}" rx="${RADIUS_CARD}" fill="${theme.lift.colour}" opacity="${theme.lift.opacity}"/>`,
    `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${RADIUS_CARD}" fill="${look.fill ?? theme.surface}" stroke="${look.stroke ?? theme.border}" stroke-width="${look.strokeWidth ?? 1}"${look.dash ? ` stroke-dasharray="${look.dash}"` : ""}/>`,
    tileSvg(theme, x + CARD_INSET, y + CARD_INSET, category, picture),
  ].join("\n");
  const lines = [
    look.fade === undefined ? body : `<g opacity="${look.fade}">${body}</g>`,
    `<text x="${x + CARD_INSET + TILE_SIZE + 12}" y="${y + CARD_INSET + 20}" font-family="${FONT_SANS}" font-size="13" font-weight="700" fill="${look.fade === undefined ? theme.text : theme.textRole}"${strike}>${esc(text.name)}</text>`,
    `<text x="${x + CARD_INSET}" y="${y + 62}" font-family="${FONT_SANS}" font-size="12" fill="${theme.textRole}">${esc(text.role)}</text>`,
  ];
  if (text.line) lines.push(`<text x="${x + CARD_INSET}" y="${y + 78}" font-family="${FONT_MONO}" font-size="10" font-weight="600" fill="${text.line.colour}">${esc(text.line.text)}</text>`);
  else if (text.mono !== undefined) lines.push(`<text x="${x + CARD_INSET}" y="${y + 78}" font-family="${FONT_MONO}" font-size="10" fill="${theme.textFaint}">${esc(text.mono)}</text>`);
  return lines.join("\n");
}

export const PILL_HEIGHT = 18;

export function pillWidth(label: string): number {
  return Math.round(label.length * 6 + 16);
}

/** The pill a line's words sit in, centred on `at`: the canvas colour behind the words so the line does not run through them, a hairline in the line's colour. */
export function pillSvg(theme: Theme, label: string, at: { x: number; y: number }, stroke: string, ink: string, title?: string): string {
  const width = pillWidth(label);
  const body = `<rect x="${num(at.x - width / 2)}" y="${num(at.y - 9)}" width="${width}" height="${PILL_HEIGHT}" rx="9" fill="${theme.canvas}" stroke="${stroke}" stroke-width="1"/><text x="${num(at.x)}" y="${num(at.y + 3.5)}" text-anchor="middle" font-family="${FONT_SANS}" font-size="10.5" font-weight="500" fill="${ink}">${esc(label)}</text>`;
  return title === undefined ? `<g>${body}</g>` : `<g><title>${esc(title)}</title>${body}</g>`;
}
