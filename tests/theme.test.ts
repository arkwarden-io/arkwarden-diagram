// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ACCESS_STYLE, CATEGORY_GLYPHS, glyphOf, GROUP_GLYPHS, GROUP_STYLE, roleOf, serviceOf } from "@arkwarden/diagram-engine/graph";
import { EDGE_ACCESS_META } from "@arkwarden/diagram-engine/model";
import { ACCENT, ACCENT_LINE, CANVAS, CATEGORY_TINT, CHANGE, contrast, ON_BRIGHT, SEVERITY_TINT, SURFACE, TEXT, TEXT_FAINT, TEXT_MUTED, TEXT_ROLE, tileStyle, type VisualCategory } from "@arkwarden/diagram-engine/theme";

const AA = 4.5;
const atLeast = (a: string, b: string, floor: number, what: string) => assert.ok(contrast(a, b) >= floor, `${what}: ${a} on ${b} is ${contrast(a, b).toFixed(2)} to 1, under ${floor}`);

describe("the dark theme keeps its word on contrast", () => {
  it("holds every text colour to 4.5 to 1 on the canvas, the card and the darkest and lightest box", () => {
    const groundsOfText = [CANVAS, SURFACE, ...Object.values(GROUP_STYLE).map(([, fill]) => fill)];
    for (const ground of groundsOfText) for (const [name, ink] of Object.entries({ TEXT, TEXT_ROLE, TEXT_FAINT, TEXT_MUTED })) atLeast(ink, ground, AA, name);
  });

  it("holds the words on a line, a pill and a mark to 4.5 to 1", () => {
    for (const [kind, style] of Object.entries(ACCESS_STYLE)) atLeast(style.stroke, CANVAS, AA, kind);
    for (const [access, meta] of Object.entries(EDGE_ACCESS_META)) atLeast(meta.color, CANVAS, AA, access);
    atLeast(ACCENT_LINE, CANVAS, AA, "the accent, lifted");
    for (const [status, c] of Object.entries(CHANGE)) {
      atLeast(c.stroke, CANVAS, AA, status);
      atLeast(ON_BRIGHT, c.stroke, AA, `the mark of ${status}`);
    }
    for (const [severity, fill] of Object.entries(SEVERITY_TINT)) atLeast(ON_BRIGHT, fill, AA, `the count on ${severity}`);
  });

  it("holds the brand accent, the selection ring, to 3 to 1 on the canvas", () => {
    atLeast(ACCENT, CANVAS, 3, "ACCENT");
  });

  it("draws each glyph on its tile at 4.5 to 1", () => {
    for (const category of Object.keys(CATEGORY_TINT) as VisualCategory[]) {
      const tile = tileStyle(category);
      atLeast(tile.ink, tile.fill, AA, `the glyph of ${category}`);
      atLeast(tile.ink, CANVAS, AA, `the tint of ${category}`);
    }
  });
});

describe("a card says what a resource is for in plain words", () => {
  it("has a role for every service the table knows, from the service, the gateway or the principal, else from the category", () => {
    assert.equal(roleOf({ service: "aws.rds", category: "data" }), "Managed relational database");
    assert.equal(roleOf({ service: "aws.data", category: "data" }), "Managed data service", "a service the table has no words for falls back to its category");
    assert.equal(roleOf({ service: "aws.vpc", category: "network", gateway: "nat" }), "Outbound internet for private hosts");
    assert.equal(roleOf({ service: "graph.principal", category: "identity", principal: "public" }), "Anyone on the internet");
    const ec2 = serviceOf("aws_instance");
    assert.equal(roleOf({ service: ec2.id, category: ec2.category }), "Virtual servers");
    const vpc = serviceOf("aws_vpc");
    assert.equal(roleOf({ service: vpc.id, category: vpc.category }), "Virtual network and its parts", "a card of several types of the service says the service");
    for (const [type, role] of [["aws_eip", "Fixed public IP address"], ["aws_route_table", "Routes traffic between subnets"], ["aws_subnet", "Slice of a network"], ["azurerm_route_table", "Routes traffic between subnets"]] as const) {
      const s = serviceOf(type);
      assert.equal(roleOf({ service: s.id, category: s.category, type }), role, type);
    }
  });

  it("has a glyph for every category a card is tinted by and a mark for every kind of box", () => {
    for (const category of Object.keys(CATEGORY_TINT) as VisualCategory[]) assert.ok(glyphOf(category).length > 10, category);
    assert.ok(Object.keys(CATEGORY_GLYPHS).every((c) => glyphOf(c as VisualCategory) === CATEGORY_GLYPHS[c as keyof typeof CATEGORY_GLYPHS]));
    assert.deepEqual(Object.keys(GROUP_GLYPHS).sort(), Object.keys(GROUP_STYLE).sort());
  });
});
