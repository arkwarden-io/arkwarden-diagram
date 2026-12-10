// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { extractReferences, MAX_BLOCK_DEPTH, parseHcl } from "@arkwarden/diagram-engine/hcl";
import { parseTerraform } from "@arkwarden/diagram-engine/parse";

describe("hcl reader: bounded and string-aware", () => {
  it("reads a long file of bare words in linear time", () => {
    const started = performance.now();
    assert.deepEqual(parseHcl("a\n".repeat(50000)), []);
    assert.ok(performance.now() - started < 500, "50,000 bare-identifier lines should not take half a second");
  });

  it("keeps a block's labels on the line of its type", () => {
    const blocks = parseHcl('resource\n"aws_s3_bucket"\n"b" {\n  bucket = "x"\n}\nresource "aws_sqs_queue" "q" {\n}\n');
    assert.deepEqual(blocks.map((b) => b.labels), [["aws_sqs_queue", "q"]]);
  });

  it("does not end a string at the quotes of a string inside its interpolation", () => {
    for (const value of ['"${replace(var.x, "{", "")}"', '"${a == "x" ? "}" : "y"}"', '"${join("-", [a, "b"])}"', '"$${literal} ${replace(a, "}", "")}"', '"%{ if a == "{" }x%{ endif }"']) {
      const blocks = parseHcl(`resource "aws_s3_bucket" "b" {\n  bucket = ${value}\n}\nresource "aws_sqs_queue" "q" {\n  name = "q"\n}\nresource "aws_sns_topic" "t" {\n}\n`);
      assert.deepEqual(blocks.map((b) => b.labels[1]), ["b", "q", "t"], value);
      assert.equal(blocks[0]?.attributes[0]?.value, value);
    }
  });

  it("reads a reference after a string with a brace in it", () => {
    assert.deepEqual(extractReferences('"${a == "x" ? "}" : aws_sqs_queue.q.arn}"'), ["aws_sqs_queue.q"]);
    assert.deepEqual(extractReferences('"${replace(aws_s3_bucket.b.id, "{", "")}"'), ["aws_s3_bucket.b"]);
    assert.deepEqual(extractReferences('"${format("%s", "a.b")}"'), []);
  });

  it("does not throw on nesting it cannot hold, and reports it", () => {
    const deep = "a {".repeat(100000);
    const problems: string[] = [];
    assert.doesNotThrow(() => parseHcl(deep, problems));
    assert.match(problems.join(), new RegExp(`deeper than ${MAX_BLOCK_DEPTH}`));
    assert.doesNotThrow(() => parseHcl(deep));
    const result = parseTerraform(`resource "aws_s3_bucket" "b" {\n}\n${deep}`);
    assert.equal(result.ok, false);
    assert.match(result.ok ? "" : result.error, /deeper than 64 levels/);
  });

  it("does not run away on strings nested inside interpolations", () => {
    const started = performance.now();
    const hostile = `x = ${'"${'.repeat(50000)}`;
    assert.doesNotThrow(() => parseHcl(`resource "aws_s3_bucket" "b" {\n  ${hostile}\n}\n`));
    assert.doesNotThrow(() => extractReferences(hostile));
    assert.ok(performance.now() - started < 2000);
  });
});
