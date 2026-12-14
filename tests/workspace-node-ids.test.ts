// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { uniqueNodeId } from "@arkwarden/diagram-engine/engine";
import { parseMermaid } from "@arkwarden/diagram-engine/interchange";
import { parseTerraform } from "@arkwarden/diagram-engine/parse";

/** The ids as they were always handed out: the kind, then the first free `-2`, `-3`, ... */
function probed(kind: string, taken: ReadonlySet<string>): string {
  if (!taken.has(kind)) return kind;
  let n = 2;
  while (taken.has(`${kind}-${n}`)) n++;
  return `${kind}-${n}`;
}

describe("uniqueNodeId", () => {
  it("hands out the same ids as probing from 2, whatever else the set already holds", () => {
    const taken = new Set(["postgres-3", "queue", "postgres-5"]);
    const expected = new Set(taken);
    const kinds = ["postgres", "queue", "postgres", "postgres", "queue", "postgres", "postgres", "redis-cache"];
    for (const kind of kinds) {
      const want = probed(kind, expected);
      expected.add(want);
      const got = uniqueNodeId(kind, taken);
      assert.equal(got, want);
      taken.add(got);
      // An id taken by someone else between calls is still skipped.
      if (got === "postgres-4") {
        taken.add("postgres-6");
        expected.add("postgres-6");
      }
    }
    assert.deepEqual([...taken].sort(), [...expected].sort());
  });

  it("returns a free id even when the caller does not add the last one", () => {
    const taken = new Set(["queue"]);
    assert.equal(uniqueNodeId("queue", taken), "queue-2");
    assert.equal(uniqueNodeId("queue", taken), "queue-2");
  });

  it("reads any other iterable as it is", () => {
    assert.equal(uniqueNodeId("queue", ["queue", "queue-2"]), "queue-3");
  });

  it("is linear in the ids of one kind", () => {
    const taken = new Set<string>();
    const started = performance.now();
    for (let i = 0; i < 20_000; i++) taken.add(uniqueNodeId("postgres", taken));
    assert.ok(performance.now() - started < 500, "20,000 ids of one kind should not take half a second");
    assert.ok(taken.has("postgres-20000"));
  });

  it("reads 4,000 Mermaid lines of one kind in well under a few seconds", () => {
    const source = `flowchart LR\n${Array.from({ length: 4000 }, (_, i) => `  n${i}[Database ${i}] --> m${i}[Database]`).join("\n")}`;
    const started = performance.now();
    parseMermaid(source);
    assert.ok(performance.now() - started < 3000, "4,000 lines should not take three seconds");
  });
});

describe("node ids of a file read from Terraform", () => {
  const TOPIC = `
resource "aws_s3_bucket" "logs" {
  bucket = "logs"
}
resource "aws_sns_topic" "app" {
  name = "app"
}
resource "aws_iam_role" "fn" {
  name               = "fn"
  assume_role_policy = "{}"
}
resource "aws_iam_role_policy" "publish" {
  role   = aws_iam_role.fn.name
  policy = jsonencode({ Statement = [{ Effect = "Allow", Action = "sns:Publish", Resource = aws_sns_topic.app.arn }] })
}
`;
  // A policy on a repository is read as a grant and is no node, but it has the Terraform name `app` too.
  const REPOSITORY_POLICY = `
resource "aws_ecr_repository_policy" "app" {
  repository = var.repo
  policy     = jsonencode({ Statement = [{ Effect = "Allow", Principal = "*", Action = "ecr:BatchGetImage" }] })
}
`;

  function read(source: string) {
    const result = parseTerraform(source);
    assert.ok(result.ok, result.ok ? "" : result.error);
    return result.model;
  }

  it("gives a node the same id whether or not a block that is read as a grant shares its name", () => {
    const alone = read(TOPIC);
    const beside = read(REPOSITORY_POLICY + TOPIC);
    const external = (model: ReturnType<typeof read>) => model.nodes.filter((n) => n.kind === "external" && n.label.startsWith("aws_sns_topic")).map((n) => n.id);
    assert.deepEqual(external(alone), ["external-app"]);
    assert.deepEqual(external(beside), ["external-app"]);
    // What was read under the first number follows the node: the role still reaches the topic.
    for (const model of [alone, beside]) {
      assert.ok(model.edges.some((e) => e.target === "external-app" && e.access), model.edges.map((e) => `${e.source}->${e.target}`).join());
      assert.equal(new Set(model.nodes.map((n) => n.id)).size, model.nodes.length);
    }
    assert.deepEqual(beside.nodes.map((n) => n.id).filter((id) => !id.startsWith("principal-") && id !== "any-resource").sort(), alone.nodes.map((n) => n.id).sort());
  });
});
