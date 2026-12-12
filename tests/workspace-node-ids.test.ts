// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { uniqueNodeId } from "@arkwarden/diagram-engine/engine";
import { parseMermaid } from "@arkwarden/diagram-engine/interchange";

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
