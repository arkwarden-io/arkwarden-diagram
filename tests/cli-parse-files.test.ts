// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
const queue = (name: string) => `resource "aws_sqs_queue" "${name}" {\n  name = "${name}"\n}\n`;

describe("parse <dir> says which Terraform it did not read", () => {
  it("reads .tofu beside .tf, prefers a .tofu to the .tf of the same name, and lists the JSON-syntax files", async () => {
    const dir = fresh("tofu");
    writeFileSync(join(dir, "main.tf"), bucket("one"));
    writeFileSync(join(dir, "extra.tofu"), queue("two"));
    writeFileSync(join(dir, "shadowed.tf"), bucket("old"));
    writeFileSync(join(dir, "shadowed.tofu"), bucket("new"));
    writeFileSync(join(dir, "generated.tf.json"), "{}");
    writeFileSync(join(dir, "more.tofu.json"), "{}");
    const result = await cli(["parse", dir]);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stderr, /not read: .*generated\.tf\.json/);
    assert.match(result.stderr, /not read: .*more\.tofu\.json/);
    const labels = (JSON.parse(result.stdout) as InfraModel).nodes.map((n) => n.kind);
    assert.deepEqual(labels.sort(), ["object-storage", "object-storage", "queue"].sort());
  });

  it("refuses a JSON-syntax file named on the command line", async () => {
    const dir = fresh("json-file");
    writeFileSync(join(dir, "generated.tf.json"), "{}");
    const result = await cli(["parse", join(dir, "generated.tf.json")]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /JSON syntax/);
  });

  it("says so when no reference was read, so no connection is drawn", async () => {
    const dir = fresh("no-refs");
    writeFileSync(join(dir, "main.tf"), bucket("a") + queue("q"));
    const result = await cli(["parse", dir]);
    assert.equal(result.code, 0);
    assert.match(result.stderr, /no reference between the components was read/);
    assert.deepEqual((JSON.parse(result.stdout) as InfraModel).edges, []);
  });
});
