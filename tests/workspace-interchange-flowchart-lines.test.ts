// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseMermaid } from "@arkwarden/diagram-engine/interchange";

function ok(source: string) {
  const res = parseMermaid(source);
  assert.ok(res.ok, res.ok ? "" : res.error);
  return res;
}

const APP_TO_DB = ["app-service->postgres"];
const edges = (line: string) => ok(`flowchart LR\n${line}`).model.edges.filter((e) => e.origin === "user").map((e) => e.id);

describe("parseMermaid on a line it cannot read", () => {
  for (const line of [
    "???",
    "app -> db[(Postgres)]",
    "web[Web app] db[(Postgres)]",
    "web[Web app] -->",
    "--> db[(Postgres)]",
    "web[Web app] --> db[(Postgres",
    "web[Web app] ~~~",
    'db@{ shape: cyl, label: "Postgres" } db',
  ]) {
    it(`names the line: ${line}`, () => {
      const res = parseMermaid(`flowchart LR\n  a[Web app]\n  ${line}\n`);
      assert.equal(res.ok, false);
      assert.ok(!res.ok && res.error.startsWith(`Line 3: cannot read "${line}".`), res.ok ? "" : res.error);
    });
  }

  // A missing closing quote must not take the lines up to the next quote with it.
  for (const [line, rest] of [
    ['a["oops] --> b', 'c --> d\n  e["x"] --> f'],
    ['a -- "oops --> b', 'c --> d\n  e["x"] --> f'],
    ['a -->|"oops b', 'c --> d\n  e -->|"x"| f'],
    ['a["oops] --> b', 'c --> d\n  e[")"] --> f'],
    ['a["oops] --> b', "c --> d"],
    ['a["oops] --> b["x"]', "c --> d"],
    ['a -- "oops --> b["x"]', "c --> d"],
  ] as const) {
    it(`names the line with the open quote: ${line} then ${rest}`, () => {
      const res = parseMermaid(`flowchart LR\n  ${line}\n  ${rest}\n`);
      assert.ok(!res.ok && res.error.startsWith(`Line 2: cannot read "${line}".`), res.ok ? res.model.nodes.map((n) => n.label).join(",") : res.error);
    });
  }

  it("quotes only the start of a long line", () => {
    const res = parseMermaid(`flowchart LR\n${"?".repeat(5000)}`);
    assert.ok(!res.ok && res.error.length < 250);
  });
});

describe("parseMermaid on valid flowchart syntax", () => {
  it("skips lines that hold no component", () => {
    const { model } = ok(`%%{init: {"theme": "dark"}}%%
flowchart LR
  %%{init: {
    "theme": "dark"
  }}%%
  accTitle: The shop; public
  accDescr: A web app and its database
  accDescr {
    Two boxes and one arrow.
  }

  direction TB
  classDef store fill:#f9f;stroke:#333
  subgraph data ["Data; tier"]
    db[(Postgres)]:::store
  end;
  web[Web app]:::store --> db
  class web,db store
  style web fill:#f9f;stroke:#333
  linkStyle 0 stroke:#333,stroke-width:2px
  click web href "https://example.test/a;b" "Open --> it"
`);
    assert.deepEqual(model.nodes.map((n) => n.kind).sort(), ["app-service", "internet", "postgres"]);
    assert.equal(model.nodes.find((n) => n.kind === "postgres")?.label, "Postgres");
  });

  for (const arrow of [
    "-->|reads|",
    "---",
    "---->",
    "====>",
    "-.-",
    "-.->",
    "--o",
    "--x",
    "o--o",
    "x--x",
    "o==o",
    "-- read-only -->",
    "-- reads ---",
    "<-- syncs -->",
    "-. reads .->",
    "-. reads .-",
    "== reads ==>",
    "-->|a; b & c|",
  ]) {
    it(`reads ${arrow}`, () => {
      assert.deepEqual(edges(`web[Web app] ${arrow} db[(Postgres)]`), APP_TO_DB);
    });
  }

  it("reads statements joined by semicolons, the header's line included", () => {
    const { model } = ok("graph LR; web[Web app] --> db[(Postgres)]; web --> cache[Redis cache];");
    assert.equal(model.edges.filter((e) => e.origin === "user").length, 2);
  });

  it("reads each labelled hop of a chain without making the label a box", () => {
    const { model } = ok("flowchart LR\nweb[Web app] -- one --> cache[Redis cache] -- two --> db[(Postgres)]");
    assert.deepEqual(model.nodes.map((n) => n.kind).sort(), ["app-service", "internet", "postgres", "redis-cache"]);
  });

  it("keeps every box of a chain of plain lines", () => {
    const { model } = ok("flowchart LR\nweb[Web app] --- cache[Redis cache] --- db[(Postgres)]");
    assert.deepEqual(model.edges.filter((e) => e.origin === "user").length, 2);
  });

  it("reads arrows, & and ; written inside a label", () => {
    const { model } = ok('flowchart LR\nweb["Web app --> R&D; v2"] --> db[Postgres -- R & D]');
    assert.deepEqual(model.nodes.map((n) => n.label).filter((l) => l !== "Internet"), ["Web app --> R&D; v2", "Postgres -- R & D"]);
  });

  it("reads a node whose id starts with a keyword or has letters outside ASCII", () => {
    for (const id of ["class-a", "end-user", "style", "büro"]) {
      assert.deepEqual(edges(`${id}[Web app] --> db[(Postgres)]`), APP_TO_DB, id);
    }
    assert.equal(edges("style --> db[(Postgres)]").length, 1);
  });
});

/** One table: each line, the boxes it must give and the connections between them. */
const TABLE: ReadonlyArray<readonly [line: string, boxes: string, links: string]> = [
  // `%%` inside a quoted label is text. Outside one it starts a comment.
  ['a["100%% uptime"] --> b\n  c[Cache] --> d[("DB")]\n  e --> f', "a=100%% uptime|b|c=Cache|d=DB|e|f", "a>b c>d e>f"],
  ['a -->|"100%% up"| b', "a b", "a>b"],
  ['a -- "100%% up" --> b', "a b", "a>b"],
  ['a --> b %% then "quoted" --> c', "a b", "a>b"],
  ["a -- b %% note --> c", "a b", "a>b"],
  ['a["Web\n  %% a note with a " in it\n  app 100%% up"] --> b %% done', "a=Web app 100%% up|b", "a>b"],
  ['a["Web\n  app\n  "] --> b', "a=Web app|b", "a>b"],
  // `;` in a label written between the strokes is part of the label.
  ["a -- reads; writes --> b", "a b", "a>b"],
  ["a == sync; async ==> b", "a b", "a>b"],
  ["a -. TLS; port 443 .-> b", "a b", "a>b"],
  ['a -- "x --> y; z" --> b', "a b", "a>b"],
  ["a --x b; c --> d", "a b c d", "a>b c>d"],
  ["a --o b; c -- yes --> d", "a b c d", "a>b c>d"],
  // An inch mark in a label is a character, not the start of a quoted run.
  ['a[12" rack] --> b[19" rack]', 'a=12" rack|b=19" rack', "a>b"],
  ['a(12" rack) -->|x| b(19" rack)', 'a=12" rack|b=19" rack', "a>b"],
  ['a{12" rack} -- uses --> b>19" rack]', 'a=12" rack|b=19" rack', "a>b"],
  // Invisible links place two boxes and join nothing.
  ["a[Web app] ~~~ b[Postgres]", "a=Web app|b=Postgres", ""],
  ["a --> b\n  a ~~~ b", "a b", "a>b"],
  // Shape and label written as properties.
  ['a[Web app] --> b\n  b@{ shape: cyl, label: "Postgres; main" }', "a=Web app|b=Postgres; main", "a>b"],
  ["a --> b[Postgres]\n  b@{ shape: cyl }", "a|b=Postgres", "a>b"],
  ['db@{ shape: cyl, label: "Postgres" }', "db=Postgres", ""],
  ["a@{ shape: rect } --> b", "a b", "a>b"],
  // Quoted and markdown labels over more than one line.
  ['a["Web\n  app"] --> b', "a=Web app|b", "a>b"],
  ['a["`**Web**\n  app`"] --> b', "a=**Web** app|b", "a>b"],
  ['a -->|"reads\n  all"| b', "a b", "a>b"],
  ['a -- "reads\n  all" --> b', "a b", "a>b"],
  // Edge ids, and the properties set on them.
  ["a e1@--> b\n  e1@{ animate: true }", "a b", "a>b"],
  ["a e1@== yes ==> b", "a b", "a>b"],
  // Ids with combining marks.
  ["bu\u0308ro --> c", "bu\u0308ro c", "bu\u0308ro>c"],
  ["\u0921\u0947\u091f\u093e --> c", "\u0921\u0947\u091f\u093e c", "\u0921\u0947\u091f\u093e>c"],
  // Circle and cross heads are arrows, not the start of a label.
  ["a --o web-app --> db", "a web-app db", "a>web-app web-app>db"],
  ["a --x web-app --> db", "a web-app db", "a>web-app web-app>db"],
  ["a ==o web-app ==> db", "a web-app db", "a>web-app web-app>db"],
  ["a ==x web-app --> db", "a web-app db", "a>web-app web-app>db"],
  ["a --o b --> c", "a b c", "a>b b>c"],
  ["a --o|reads| b --> c", "a b c", "a>b b>c"],
  // ... and end a label written between the strokes.
  ["a -- yes --x b", "a b", "a>b"],
  ["a -- yes --o b", "a b", "a>b"],
  ["a == yes ==x b", "a b", "a>b"],
  ["a == yes ==o b", "a b", "a>b"],
  ["a -. yes .-x b", "a b", "a>b"],
  ["a -. yes .-o b", "a b", "a>b"],
];

describe("parseMermaid reads each label once, before it splits the line", () => {
  for (const [line, boxes, links] of TABLE) {
    it(JSON.stringify(line), () => {
      const { model } = ok(`flowchart LR\n  ${line}\n`);
      const nodes = model.nodes.filter((n) => n.label !== "Internet");
      const want = (boxes.includes("|") || boxes.includes("=") ? boxes.split("|") : boxes.split(" ")).map((box) => {
        const [ref, label] = box.split("=");
        return label ?? ref;
      });
      assert.deepEqual(
        nodes.map((n) => n.label),
        want,
      );
      const label = new Map(nodes.map((n) => [n.id, n.label]));
      const got = model.edges.filter((e) => e.origin === "user").map((e) => `${label.get(e.source)}>${label.get(e.target)}`);
      const byRef = new Map((boxes.includes("|") || boxes.includes("=") ? boxes.split("|") : boxes.split(" ")).map((b, i) => [b.split("=")[0], want[i]]));
      assert.deepEqual(
        got,
        links ? links.split(" ").map((l) => l.split(">").map((ref) => byRef.get(ref)).join(">")) : [],
      );
    });
  }
});
