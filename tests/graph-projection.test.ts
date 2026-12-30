// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { modelToSvg } from "@arkwarden/diagram-engine/diagram-svg";
import { uniqueNodeId } from "@arkwarden/diagram-engine/engine";
import {
  diffGraphs,
  type GraphDocument,
  type GraphView,
  parseGraphDocument,
  projectGraph,
  renderGraphDrawio,
  renderGraphMermaid,
  renderGraphSvg,
  type ViewNode,
} from "@arkwarden/diagram-engine/graph";
import { type InfraModel, infraModelSchema } from "@arkwarden/diagram-engine/model";

/** Graph projection: a comparison's placement and identity, the Services level's access lines, and lookups of document text. */

const ACCOUNT = "123456789012";

type Raw = Record<string, unknown>;

function document(nodes: Raw[], edges: Raw[], addresses: "plain" | undefined = undefined): GraphDocument {
  return parseGraphDocument({
    schema: "arkwarden-import/graph/v1",
    run_id: "00000000-0000-4000-8000-000000000000",
    generated_at: "2026-12-10T10:00:00Z",
    tool: { name: "arkwarden-graph", version: "0.0.0" },
    cloud: "aws",
    nodes,
    edges,
    redaction: { ids_hashed: false, hash_alg: "hmac-sha256", ...(addresses && { addresses }) },
  });
}

const res = (type: string, id: string, extra: Raw = {}): Raw => ({ kind: "resource", type, id, account: ACCOUNT, ...extra });
const card = (view: GraphView, label: string): ViewNode => {
  const node = view.nodes.find((n) => n.label === label);
  assert.ok(node, `no card ${label}`);
  return node;
};

describe("the Network view of a comparison", () => {
  // One VPC with two subnets, and an instance that moved from subnet-a to subnet-b.
  const estate = (subnet: number): GraphDocument =>
    document(
      [res("aws_vpc", "vpc-1"), res("aws_subnet", "subnet-a"), res("aws_subnet", "subnet-b"), res("aws_instance", "i-1")],
      [
        { from: 1, to: 0 },
        { from: 2, to: 0 },
        { from: 3, to: subnet },
      ],
    );
  const head = estate(2);
  const base = estate(1);
  const groupOf = (view: GraphView, label: string): string => {
    const id = card(view, label).group;
    return view.groups.find((g) => g.id === id)?.label ?? "";
  };

  it("places the head's resources from the head alone, as it does without a base", () => {
    assert.match(groupOf(projectGraph(head, { view: "network" }), "i-1"), /subnet-b/);
    assert.match(groupOf(projectGraph(head, { view: "network", base }), "i-1"), /subnet-b/);
    assert.match(groupOf(projectGraph(head, { view: "network", base, delta: true }), "i-1"), /subnet-b/);
  });

  it("places a resource that only the base has from the base", () => {
    const view = projectGraph(base, { view: "network", base: base });
    assert.match(groupOf(view, "i-1"), /subnet-a/);
    const gone = document([res("aws_vpc", "vpc-1"), res("aws_subnet", "subnet-a")], [{ from: 1, to: 0 }]);
    const removed = projectGraph(gone, { view: "network", base });
    assert.equal(card(removed, "i-1").status, "removed");
    assert.match(groupOf(removed, "i-1"), /subnet-a/);
  });
});

describe("the Services level", () => {
  const doc = document(
    [res("aws_iam_role", "r1"), res("aws_s3_bucket", "b1"), res("aws_s3_bucket", "b2")],
    [
      { from: 0, to: 1, kind: "can_read", basis: "iam_lens", confidence: "observed" },
      { from: 0, to: 2, kind: "can_write", basis: "iam_lens", confidence: "computed" },
    ],
  );
  const edgesOf = (options: Parameters<typeof projectGraph>[1]) => projectGraph(doc, { view: "security", ...options }).edges;

  it("keeps the widest access when one line stands for lines of several kinds", () => {
    assert.deepEqual(edgesOf({}).map((e) => e.kind).sort(), ["can-read", "can-write"]);
    const services = edgesOf({ level: "services" });
    assert.equal(services.length, 1);
    assert.equal(services[0]?.kind, "can-write");
    assert.equal(services[0]?.count, 2);
    assert.equal(services[0]?.basis, "iam_lens");
    assert.equal(services[0]?.confidence, "computed", "as sure as the least sure of the lines");
  });

  it("keeps a read over an assume, and a shared kind as it is", () => {
    const mixed = document(
      [res("aws_iam_role", "r1"), res("aws_s3_bucket", "b1"), res("aws_s3_bucket", "b2")],
      [
        { from: 0, to: 1, kind: "can_assume", basis: "trust_policy", confidence: "observed" },
        { from: 0, to: 2, kind: "can_read", basis: "iam_lens", confidence: "observed" },
      ],
    );
    assert.deepEqual(projectGraph(mixed, { view: "security", level: "services" }).edges.map((e) => e.kind), ["can-read"]);
    const same = document(
      [res("aws_iam_role", "r1"), res("aws_s3_bucket", "b1"), res("aws_s3_bucket", "b2")],
      [
        { from: 0, to: 1, kind: "can_read", basis: "iam_lens", confidence: "observed" },
        { from: 0, to: 2, kind: "can_read", basis: "iam_lens_partial", confidence: "observed" },
      ],
    );
    const [line] = projectGraph(same, { view: "security", level: "services" }).edges;
    assert.equal(line?.kind, "can-read");
    assert.equal(line?.basis, undefined, "two codes, so none");
  });
});

describe("node identity in a comparison", () => {
  it("keeps a resource of the same ID in two regions apart, and unchanged when the other is dropped", () => {
    const both = document([res("aws_lambda_function", "worker", { region: "eu-west-1" }), res("aws_lambda_function", "worker", { region: "us-east-1" })], []);
    const head = document([res("aws_lambda_function", "worker", { region: "us-east-1" })], []);
    const diff = diffGraphs(both, head);
    assert.deepEqual(diff.nodes.added, []);
    assert.deepEqual(diff.nodes.changed, []);
    assert.deepEqual(diff.nodes.removed.map((n) => n.region), ["eu-west-1"]);
    const view = projectGraph(head, { base: both });
    assert.deepEqual(view.nodes.map((n) => `${n.label} ${n.region} ${n.status}`).sort(), ["worker eu-west-1 removed", "worker us-east-1 unchanged"]);
  });

  it("names a module call by its address when the graph keeps it, whatever its children are", () => {
    const build = (second: string): GraphDocument =>
      document(
        [
          { kind: "module", account: ACCOUNT, source: "terraform-aws-modules/vpc/aws", version: "5.13.0", module_address: "module.a" },
          { kind: "module", account: ACCOUNT, source: "terraform-aws-modules/vpc/aws", version: "5.13.0", module_address: "module.b" },
          res("aws_subnet", "subnet-9", { parent: 1 }),
          res("aws_subnet", second, { parent: 0 }),
        ],
        [],
        "plain",
      );
    const diff = diffGraphs(build("subnet-1"), build("subnet-99"));
    assert.deepEqual(diff.nodes.added.map((n) => n.id), ["subnet-99"]);
    assert.deepEqual(diff.nodes.removed.map((n) => n.id), ["subnet-1"]);
    assert.deepEqual(diff.nodes.changed, [], "module.b and its subnet did not change");
  });

  it("still numbers the calls of a graph that keeps no addresses, in the order of what they hold", () => {
    const nodes = (order: number[]): Raw[] => {
      const calls: Raw[] = order.map(() => ({ kind: "module", account: ACCOUNT, source: "terraform-aws-modules/vpc/aws", version: "5.13.0" }));
      return [...calls, ...order.map((id, i) => res("aws_subnet", `subnet-${id}`, { parent: i }))];
    };
    const one = projectGraph(document(nodes([1, 9]), []));
    const other = projectGraph(document(nodes([9, 1]), []));
    assert.equal(renderGraphMermaid(one), renderGraphMermaid(other));
  });
});

describe("document text that is named like a member of Object.prototype", () => {
  const names = ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"];

  it("draws a model whose node kind is one", () => {
    for (const kind of names) {
      const model: InfraModel = infraModelSchema.parse({
        nodes: [{ id: "n1", category: "compute", kind, label: "Thing", flag: null }],
        edges: [],
      });
      const svg = modelToSvg(model);
      assert.match(svg, /^<svg/, kind);
    }
  });

  it("draws a graph whose resource type is one, in every format", () => {
    for (const type of names) {
      const doc = document([res(type, "x-1"), res("aws_vpc", "vpc-1")], [{ from: 0, to: 1 }]);
      for (const view of [projectGraph(doc), projectGraph(doc, { view: "network" }), projectGraph(doc, { level: "services" })]) {
        assert.match(renderGraphSvg(view), /^<svg/, type);
        assert.ok(renderGraphDrawio(view).includes("<mxfile"), type);
        assert.ok(renderGraphMermaid(view).length > 0, type);
      }
    }
  });

  it("gives such a type no icon style made of function text", () => {
    const view = projectGraph(document([res("constructor", "x-1")], []));
    assert.ok(!renderGraphDrawio(view).includes("function"));
  });
});

describe("what is built from many nodes", () => {
  it("takes the next free node id from a set, without changing it", () => {
    const taken = new Set(["postgres", "postgres-2"]);
    assert.equal(uniqueNodeId("postgres", taken), "postgres-3");
    assert.equal(uniqueNodeId("redis", taken), "redis");
    assert.deepEqual([...taken], ["postgres", "postgres-2"]);
    assert.equal(uniqueNodeId("postgres", ["postgres"]), "postgres-2", "any iterable still works");
  });

  it("projects a module of many resources and a hub of many references", () => {
    const count = 6000;
    const nodes: Raw[] = [{ kind: "module", account: ACCOUNT, source: "x/y/aws", version: "1.0.0" }];
    for (let i = 0; i < count; i++) nodes.push(res("aws_s3_bucket", `b-${i}`, { parent: 0 }));
    const edges: Raw[] = [];
    for (let i = 1; i <= count; i++) edges.push({ from: 1, to: i });
    const view = projectGraph(document(nodes, edges.slice(1)), { maxNodes: 50 });
    assert.ok(view.nodes.length <= 50);
  });
});

describe("lines through glue resources", () => {
  /** `width` instances that refer to one hidden resource, which refers to `width` others. */
  const fan = (width: number): GraphDocument => {
    const ends = Array.from({ length: width * 2 }, (_, i) => res("aws_instance", `i-${String(i).padStart(4, "0")}`));
    const glue = ends.length;
    return document([...ends, res("random_id", "glue")], ends.map((_, i) => (i < width ? { from: i, to: glue } : { from: glue, to: i })));
  };

  it("draws every one for a small fan and says nothing", () => {
    const view = projectGraph(fan(10));
    assert.equal(view.edges.length, 100);
    assert.equal(view.glueCut, undefined);
    assert.doesNotMatch(renderGraphMermaid(view), /glue_cut/);
  });

  it("stops at the cap for a wide fan, and the picture says so", () => {
    const view = projectGraph(fan(500));
    assert.equal(view.edges.length, 1000);
    assert.equal(view.glueCut, true);
    assert.match(renderGraphSvg(view), /some are not drawn/);
    assert.match(renderGraphMermaid(view), /glue_cut\["[^"]*some are not drawn/);
    assert.equal(diffGraphs(fan(10), fan(500)).glueCut, true);
    assert.equal(diffGraphs(fan(10), fan(10)).glueCut, undefined);
    assert.match(renderGraphSvg(projectGraph(fan(500), { base: fan(10) })), /Added and removed references may be wrong/);
    assert.equal(projectGraph(fan(500), { level: "overview" }).glueCut, true);
  });

  it("follows a long chain of glue without running out of stack", () => {
    const length = 20_000;
    const nodes = [res("aws_instance", "a"), ...Array.from({ length }, (_, i) => res("random_id", `g-${i}`)), res("aws_instance", "b")];
    const view = projectGraph(document(nodes, Array.from({ length: length + 1 }, (_, i) => ({ from: i, to: i + 1 }))));
    assert.equal(view.edges.length, 1);
  });
});
