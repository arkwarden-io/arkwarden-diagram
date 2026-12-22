// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { run } from "../packages/cli/src/cli.ts";
import type { Io } from "../packages/cli/src/io.ts";

/**
 * DIA-32, the half that needs no emulator: every committed Import graph (AWS, Azure, Google Cloud, hashed ids,
 * environments) drawn at every level and view in every format. The same document gives the same bytes, the cards
 * and the hidden glue add up to the document's resources, draw.io carries no HTML labels, and nothing exits non-zero.
 */

const FIXTURES = join(import.meta.dirname, "fixtures", "graph");
const files = readdirSync(FIXTURES).filter((f) => f.endsWith(".json") && !["catalogue-types.json", "large.json"].includes(f));
const LEVELS = ["detailed", "services", "overview"] as const;
const VIEWS = ["default", "network", "security"] as const;

async function graph(file: string, args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = { out: (t) => void out.push(t), err: (t) => void err.push(t), cwd: FIXTURES };
  const code = await run(["graph", join(FIXTURES, file), ...args], io);
  return { code, stdout: out.join(""), stderr: err.join("") };
}

describe("DIA-32: an imported estate drawn from every committed graph", () => {
  for (const file of files) {
    it(`${file}: each level, view and format draws, and draws the same bytes twice`, async () => {
      for (const level of LEVELS) {
        for (const view of VIEWS) {
          for (const format of ["svg", "drawio", "mermaid", "json"]) {
            const args = ["--level", level, "--view", view, "-f", format];
            const first = await graph(file, args);
            assert.equal(first.code, 0, `${file} ${args.join(" ")}: ${first.stderr}`);
            assert.ok(first.stdout.length > 0, `${file} ${args.join(" ")} wrote nothing`);
            assert.equal((await graph(file, args)).stdout, first.stdout, `${file} ${args.join(" ")} is not deterministic`);
            if (format === "drawio") {
              assert.doesNotMatch(first.stdout, /html=1/, "draw.io labels are plain text");
              assert.doesNotMatch(first.stdout, /value="[^"]*&lt;(b|i|br|div|span|font|script)\b/i, "no markup inside a label");
            }
            if (format === "svg") assert.doesNotMatch(first.stdout, /<script|onload=|onerror=/i);
          }
        }
      }
    });

    it(`${file}: the detailed default view has a card for every resource that is not hidden glue`, async () => {
      const document = JSON.parse(readFileSync(join(FIXTURES, file), "utf8")) as { nodes: { kind: string }[] };
      const view = JSON.parse((await graph(file, ["-f", "json"])).stdout) as { nodes: unknown[]; hidden: { count: number } | null };
      const resources = document.nodes.filter((n) => n.kind === "resource").length;
      const modules = document.nodes.filter((n) => n.kind === "module").length;
      const drawn = view.nodes.length + (view.hidden?.count ?? 0);
      // A module call is a box around its resources, or a card of its own when nothing is inside it.
      assert.ok(drawn >= resources && drawn <= resources + modules, `${file}: ${view.nodes.length} cards + ${view.hidden?.count ?? 0} hidden for ${resources} resources and ${modules} module calls`);
    });
  }

  it("a document whose addresses were dropped still draws", async () => {
    const document = JSON.parse(readFileSync(join(FIXTURES, "small.json"), "utf8")) as { nodes: Record<string, unknown>[] };
    for (const node of document.nodes) delete node.address;
    const out: string[] = [];
    const path = join(process.env.TMPDIR ?? "/tmp", `arkwarden-graph-no-address-${process.pid}.json`);
    writeFileSync(path, JSON.stringify(document));
    const code = await run(["graph", path, "-f", "svg"], { out: (t) => void out.push(t), err: () => {}, cwd: FIXTURES });
    assert.equal(code, 0);
    assert.ok(out.join("").includes("<svg"));
  });
});
