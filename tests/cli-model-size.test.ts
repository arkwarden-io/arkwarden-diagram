// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import type { InfraModel } from "@arkwarden/diagram-engine/model";

import { run } from "../packages/cli/src/cli.ts";
import type { Io } from "../packages/cli/src/io.ts";

const scratch = mkdtempSync(join(tmpdir(), "arkwarden-diagram-cli-parse-test-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

let counter = 0;
function fresh(name: string): string {
  const dir = join(scratch, `${name}-${counter++}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

async function cli(args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = { out: (t) => void out.push(t), err: (t) => void err.push(t), cwd: scratch };
  const code = await run(args, io);
  return { code, stdout: out.join(""), stderr: err.join("") };
}

const bucket = (name: string) => `resource "aws_s3_bucket" "${name}" {\n  bucket = "${name}"\n}\n`;

describe("a model over the size every reader accepts is never written", () => {
  it("parse stops at more than 300 components and writes no model.json", async () => {
    const dir = fresh("big-parse");
    writeFileSync(join(dir, "main.tf"), Array.from({ length: 350 }, (_, i) => bucket(`b${i}`)).join(""));
    const out = join(dir, "model.json");
    const result = await cli(["parse", dir, "-o", out]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /350 components are more than the 300 a model holds/);
    assert.equal(existsSync(out), false);
  });

  it("generate --mermaid stops at more than 300 components before it writes any file", async () => {
    const dir = fresh("big-mermaid");
    const lines = ["flowchart LR", ...Array.from({ length: 350 }, (_, i) => `  a${i}[Bucket ${i}] --> b${i}[Queue ${i}]`)];
    writeFileSync(join(dir, "big.mmd"), `${lines.join("\n")}\n`);
    const out = join(dir, "gen");
    const result = await cli(["generate", "--mermaid", join(dir, "big.mmd"), "--cloud", "aws", "-o", out]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /components are more than the 300 a model holds/);
    assert.equal(existsSync(out) ? readdirSync(out).length : 0, 0);
  });

  it("still writes a model that fits", async () => {
    const dir = fresh("fits");
    writeFileSync(join(dir, "main.tf"), Array.from({ length: 250 }, (_, i) => bucket(`b${i}`)).join(""));
    const out = join(dir, "model.json");
    assert.equal((await cli(["parse", dir, "-o", out])).code, 0);
    assert.equal((JSON.parse(readFileSync(out, "utf8")) as InfraModel).nodes.length, 250);
  });
});
