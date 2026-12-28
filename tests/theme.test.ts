// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { accessStyle, CATEGORY_GLYPHS, edgeLine, glyphOf, GROUP_GLYPHS, groupStyle, parseGraphDocument, projectGraph, renderGraphDrawio, renderGraphSvg, roleOf, serviceOf } from "@arkwarden/diagram-engine/graph";
import { modelToSvg } from "@arkwarden/diagram-engine/diagram-svg";
import { EDGE_ACCESS_META, type InfraModel } from "@arkwarden/diagram-engine/model";
import { contrast, DEFAULT_THEME, isThemeName, THEME_NAMES, THEMES, themeOf, tileStyle, type VisualCategory } from "@arkwarden/diagram-engine/theme";

const AA = 4.5;
const atLeast = (a: string, b: string, floor: number, what: string) => assert.ok(contrast(a, b) >= floor, `${what}: ${a} on ${b} is ${contrast(a, b).toFixed(2)} to 1, under ${floor}`);

const fixture = (name: string) => readFileSync(new URL(`./fixtures/graph/${name}.json`, import.meta.url), "utf8");

for (const name of THEME_NAMES) {
  const theme = themeOf(name);
  describe(`the ${name} theme keeps its word on contrast`, () => {
    it("holds every text colour to 4.5 to 1 on the canvas, the card and the box fill", () => {
      const groundsOfText = [theme.canvas, theme.surface, theme.boxFill, ...Object.values(groupStyle(theme)).map(([, fill]) => fill)];
      for (const ground of groundsOfText) for (const [word, ink] of Object.entries({ text: theme.text, textRole: theme.textRole, textFaint: theme.textFaint, textMuted: theme.textMuted })) atLeast(ink, ground, AA, word);
    });

    it("holds the words on a line, a pill and a mark to 4.5 to 1", () => {
      for (const [kind, style] of Object.entries(accessStyle(theme))) atLeast(style.stroke, theme.canvas, AA, kind);
      for (const [access, colour] of Object.entries(theme.modelAccess)) atLeast(colour, theme.canvas, AA, access);
      atLeast(theme.accentLine, theme.canvas, AA, "the accent of a write line");
      for (const [status, c] of Object.entries(theme.change)) {
        atLeast(c.stroke, theme.canvas, AA, status);
        atLeast(theme.onBright, c.stroke, AA, `the mark of ${status}`);
      }
      for (const [severity, fill] of Object.entries(theme.severity)) atLeast(theme.onBright, fill, AA, `the count on ${severity}`);
    });

    it("holds the words on a changed card to 4.5 to 1", () => {
      for (const [status, c] of Object.entries(theme.change)) for (const ink of [theme.text, theme.textRole, theme.textFaint]) atLeast(ink, c.fill, AA, `the words on a ${status} card`);
    });

    it("holds the focus ring to 3 to 1 on the canvas and the card", () => {
      atLeast(theme.accent, theme.canvas, 3, "accent on the canvas");
      atLeast(theme.accent, theme.surface, 3, "accent on the card");
    });

    it("keeps the page, its cards, boxes and lines grey, so a colour always means something", () => {
      const { scope, environment, module, outside } = theme.boxOutline;
      const neutral = { canvas: theme.canvas, gridDot: theme.gridDot, surface: theme.surface, border: theme.border, lift: theme.lift.colour, text: theme.text, textRole: theme.textRole, textFaint: theme.textFaint, textMuted: theme.textMuted, accent: theme.accent, line: theme.line, boxFill: theme.boxFill, scope, environment, module, outside };
      for (const [token, colour] of Object.entries(neutral)) {
        const channels = [1, 3, 5].map((i) => Number.parseInt(colour.slice(i, i + 2), 16));
        assert.ok(Math.max(...channels) - Math.min(...channels) <= 13, `${token} ${colour} is not a grey`);
      }
    });

    it("draws each glyph on its tile at 4.5 to 1", () => {
      for (const category of Object.keys(theme.categoryTint) as VisualCategory[]) {
        const tile = tileStyle(theme, category);
        atLeast(tile.ink, tile.fill, AA, `the glyph of ${category}`);
        atLeast(tile.ink, theme.canvas, AA, `the tint of ${category}`);
      }
    });

    it("keeps a line quiet but visible: 3 to 1 on the canvas for a reference, under 3 to 1 for a box outline", () => {
      atLeast(theme.line, theme.canvas, 3, "the line");
      for (const [kind, outline] of Object.entries(theme.boxOutline)) assert.ok(contrast(outline, theme.boxFill) < 3, `the outline of ${kind} is not quiet`);
    });

    it("tells the kinds of line apart by style, not by colour alone", () => {
      const styles = Object.entries(accessStyle(theme)).map(([kind, style]) => ({ kind, key: `${style.width}|${style.dash ?? ""}` }));
      assert.equal(new Set(styles.map((s) => s.key)).size, styles.length, "every access line has a style of its own");
      const plain = edgeLine(theme, { kind: "reference", status: "unchanged" });
      for (const s of styles) assert.notEqual(s.key, `${plain.width}|${plain.dash ?? ""}`, `${s.kind} differs from a plain reference`);
      for (const status of ["added", "removed", "changed"] as const) assert.notEqual(edgeLine(theme, { kind: "reference", status }).width, plain.width, `${status} is thicker than a plain reference`);
      assert.notEqual(EDGE_ACCESS_META.admin.dash, EDGE_ACCESS_META.unscoped.dash, "admin and unscoped share a colour and differ by dash");
    });
  });
}

describe("the themes are one look over the same tokens", () => {
  const model: InfraModel = {
    topology: "derived",
    nodes: [
      { id: "web", kind: "web-app", label: "Web", category: "compute" },
      { id: "db", kind: "postgres", label: "Orders", category: "storage" },
    ],
    edges: [{ id: "e1", source: "web", target: "db", origin: "derived", access: "write" }],
  } as unknown as InfraModel;
  const graph = projectGraph(parseGraphDocument(fixture("medium")), { view: "security" });

  it("has dark as the default and names both", () => {
    assert.equal(DEFAULT_THEME, "dark");
    assert.deepEqual([...THEME_NAMES], ["dark", "light"]);
    assert.equal(themeOf(), THEMES.dark);
    assert.ok(isThemeName("light") && !isThemeName("sepia"));
    assert.deepEqual(Object.keys(THEMES.light.categoryTint), Object.keys(THEMES.dark.categoryTint));
    assert.deepEqual(Object.keys(THEMES.light.boxOutline), Object.keys(THEMES.dark.boxOutline));
    assert.deepEqual(Object.keys(THEMES.light.modelAccess), Object.keys(THEMES.dark.modelAccess));
  });

  it("draws the default as the dark theme and light on a light canvas, with the same layout", () => {
    assert.equal(renderGraphSvg(graph), renderGraphSvg(graph, { theme: "dark" }));
    const dark = renderGraphSvg(graph);
    const light = renderGraphSvg(graph, { theme: "light" });
    assert.notEqual(light, dark);
    assert.ok(dark.includes(THEMES.dark.canvas) && !dark.includes(THEMES.light.canvas));
    assert.ok(light.includes(THEMES.light.canvas) && !light.includes(THEMES.dark.canvas), "a light picture holds no dark canvas");
    const size = (svg: string) => /width="(\d+)" height="(\d+)"/.exec(svg)?.slice(1).join("x");
    assert.equal(size(light), size(dark));
    const rects = (svg: string) => [...svg.matchAll(/<rect x="[\d.-]+" y="[\d.-]+" width="(\d+)" height="(\d+)"/g)].map((m) => `${m[1]}x${m[2]}`);
    assert.deepEqual(rects(light).sort(), rects(dark).sort());
  });

  it("writes light into the draw.io file's page and cards, and the model's picture", () => {
    const dark = renderGraphDrawio(graph);
    const light = renderGraphDrawio(graph, { theme: "light" });
    assert.match(dark, new RegExp(`background="${THEMES.dark.canvas}"`));
    assert.match(light, new RegExp(`background="${THEMES.light.canvas}"`));
    assert.ok(light.includes(`fillColor=${THEMES.light.surface}`) && !light.includes(THEMES.dark.surface));
    assert.equal(modelToSvg(model), modelToSvg(model, { theme: "dark" }));
    const lightModel = modelToSvg(model, { theme: "light" });
    assert.ok(lightModel.includes(THEMES.light.canvas) && lightModel.includes(THEMES.light.modelAccess.write) && !lightModel.includes(THEMES.dark.canvas));
  });

  it("keeps Mermaid neutral: it takes no theme", () => {
    assert.ok(!/#f6f7f8|#0b0b0d/i.test(readFileSync(new URL("./fixtures/graph/golden/medium.mmd", import.meta.url), "utf8")));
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
    for (const category of Object.keys(THEMES.dark.categoryTint) as VisualCategory[]) assert.ok(glyphOf(category).length > 10, category);
    assert.ok(Object.keys(CATEGORY_GLYPHS).every((c) => glyphOf(c as VisualCategory) === CATEGORY_GLYPHS[c as keyof typeof CATEGORY_GLYPHS]));
    assert.deepEqual(Object.keys(GROUP_GLYPHS).sort(), Object.keys(THEMES.dark.boxOutline).sort());
  });
});
