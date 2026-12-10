// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

import {
  ACCESS_BASES,
  ACCESS_CONFIDENCES,
  ACCESS_EDGE_KINDS,
  type AccessBasis,
  type AccessConfidence,
  type AccessEdgeKind,
  EDGE_KINDS,
  type GraphDocument,
  graphDocumentSchema,
  graphLayoutSchema,
  type GraphView,
  layoutGraphDocument,
  parseGraphDocument,
  PRINCIPAL_KINDS,
  type PrincipalKind,
  type ProjectOptions,
  projectGraph,
  renderGraphDrawio,
  renderGraphMermaid,
  renderGraphSvg,
  type ViewEdge,
  type ViewNode,
} from "@arkwarden/diagram-engine/graph";

/**
 * Who can reach what: `principal` nodes and `can_assume` / `can_read` / `can_write` edges of a graph/v1 document, written by a producer
 * that knows (ArkWarden Graph). They are read by the schema, drawn in the Security view alone, and change nothing for a document without them.
 */

const ACCOUNT = "123456789012";
const OTHER = "999999999999";

type Raw = Record<string, unknown>;

/** A role, a function, a bucket and a key in one account, with the references between them. */
const resources: Raw[] = [
  { kind: "resource", type: "aws_iam_role", id: "deploy", account: ACCOUNT },
  { kind: "resource", type: "aws_lambda_function", id: "fn", account: ACCOUNT },
  { kind: "resource", type: "aws_s3_bucket", id: "data", account: ACCOUNT },
  { kind: "resource", type: "aws_s3_bucket", id: "logs", account: ACCOUNT },
  { kind: "resource", type: "aws_kms_key", id: "key", account: ACCOUNT },
];
const references: Raw[] = [
  { from: 1, to: 0 },
  { from: 2, to: 4 },
];

/** The principals and access lines laid over it. */
const principals: Raw[] = [
  { kind: "principal", principal: "public" },
  { kind: "principal", principal: "account", id: OTHER, account: OTHER },
  { kind: "principal", principal: "role", id: "idle", account: ACCOUNT },
  { kind: "principal", principal: "user", id: "ada", account: ACCOUNT },
];
const access: Raw[] = [
  { from: 5, to: 2, kind: "can_read", basis: "iam_lens_public", confidence: "computed" },
  { from: 6, to: 0, kind: "can_assume", basis: "trust_policy_cross_account", confidence: "observed" },
  { from: 0, to: 2, kind: "can_write", basis: "iam_lens", confidence: "computed" },
  { from: 0, to: 3, kind: "can_read", basis: "iam_lens_partial", confidence: "inferred" },
  { from: 1, to: 4, kind: "can_read", basis: "iam_lens", confidence: "observed" },
];

function document(nodes: Raw[], edges: Raw[]): unknown {
  return {
    schema: "arkwarden-import/graph/v1",
    run_id: "00000000-0000-4000-8000-000000000000",
    generated_at: "2026-12-07T10:00:00Z",
    tool: { name: "arkwarden-graph", version: "0.0.0" },
    cloud: "aws",
    nodes,
    edges,
    redaction: { ids_hashed: false, hash_alg: "hmac-sha256" },
  };
}

const plain = parseGraphDocument(document(resources, references));
const rich = parseGraphDocument(document([...resources, ...principals], [...references, ...access]));

const sec = (doc: GraphDocument, options: ProjectOptions = {}): GraphView => projectGraph(doc, { ...options, view: "security" });
const find = (view: GraphView, label: string): ViewNode => {
  const node = view.nodes.find((n) => n.label === label);
  assert.ok(node, `no card ${label}`);
  return node;
};
const between = (view: GraphView, from: string, to: string): ViewEdge[] => {
  const [a, b] = [find(view, from).id, find(view, to).id];
  return view.edges.filter((e) => e.from === a && e.to === b);
};

describe("what the engine says of access", () => {
  it("has a line kind for each of graph/v1's access edges, in the view's own spelling", () => {
    const kinds: readonly AccessEdgeKind[] = ACCESS_EDGE_KINDS;
    assert.deepEqual(kinds, ["can-assume", "can-read", "can-write"]);
    assert.ok(kinds.every((k) => EDGE_KINDS.includes(k)));
  });

  it("lists the principal kinds, the bases and the confidences that the vendored schema lists", () => {
    const schema = JSON.parse(readFileSync(new URL("../schemas/vendor/arkwarden-import/graph-v1.schema.json", import.meta.url), "utf8")) as {
      $defs: { node: { properties: { principal: { enum: PrincipalKind[] } } }; edge: { properties: { basis: { enum: AccessBasis[] }; confidence: { enum: AccessConfidence[] } } } };
    };
    assert.deepEqual([...PRINCIPAL_KINDS], schema.$defs.node.properties.principal.enum);
    assert.deepEqual([...ACCESS_BASES], schema.$defs.edge.properties.basis.enum);
    assert.deepEqual([...ACCESS_CONFIDENCES], schema.$defs.edge.properties.confidence.enum);
  });
});

describe("graph/v1 with principals and access edges: the schema", () => {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  const validate = ajv.compile(JSON.parse(readFileSync(new URL("../schemas/vendor/arkwarden-import/graph-v1.schema.json", import.meta.url), "utf8")) as object);

  const withAccess = (change: (nodes: Raw[], edges: Raw[]) => void): unknown => {
    const nodes = structuredClone([...resources, ...principals]);
    const edges = structuredClone([...references, ...access]);
    change(nodes, edges);
    return document(nodes, edges);
  };
  const cases: [string, unknown, boolean][] = [
    ["principals and access edges", document([...resources, ...principals], [...references, ...access]), true],
    ["a principal with nothing but its kind", withAccess((n) => { n[5] = { kind: "principal", principal: "public" }; }), true],
    ["every kind of principal", withAccess((n) => { for (const p of ["account", "role", "user", "group", "service_account", "domain", "public", "other"]) n.push({ kind: "principal", principal: p }); }), true],
    ["an access edge between two resources", withAccess((_n, e) => { e.push({ from: 1, to: 3, kind: "can_write", basis: "iam_lens", confidence: "computed" }); }), true],
    ["a reference that says so", withAccess((_n, e) => { e.push({ from: 2, to: 3, kind: "reference" }); }), true],
    ["a principal without a principal kind", withAccess((n) => { n[5] = { kind: "principal" }; }), false],
    ["a principal of an unknown kind", withAccess((n) => { n[5] = { kind: "principal", principal: "robot" }; }), false],
    ["a principal with a type", withAccess((n) => { (n[5] as Raw).type = "aws_iam_role"; }), false],
    ["a principal with an environment", withAccess((n) => { (n[5] as Raw).environment = "prod"; }), false],
    ["a principal with a root", withAccess((n) => { (n[5] as Raw).root = "aws/x"; }), false],
    ["a principal with an empty id", withAccess((n) => { (n[5] as Raw).id = ""; }), false],
    ["a resource with a principal kind", withAccess((n) => { (n[0] as Raw).principal = "role"; }), false],
    ["a module call with a principal kind", withAccess((n) => { n.push({ kind: "module", source: "a/b/c", account: ACCOUNT, principal: "role" }); }), false],
    ["a resource without an account", withAccess((n) => { delete (n[0] as Raw).account; }), false],
    ["an access edge without a basis", withAccess((_n, e) => { delete (e[2] as Raw).basis; }), false],
    ["an access edge without a confidence", withAccess((_n, e) => { delete (e[2] as Raw).confidence; }), false],
    ["a basis the schema does not know", withAccess((_n, e) => { (e[2] as Raw).basis = "vibes"; }), false],
    ["a confidence the schema does not know", withAccess((_n, e) => { (e[2] as Raw).confidence = "certain"; }), false],
    ["an edge kind the schema does not know", withAccess((_n, e) => { (e[2] as Raw).kind = "can_delete"; }), false],
    ["a basis on a reference", withAccess((_n, e) => { (e[0] as Raw).basis = "iam_lens"; }), false],
    ["a confidence on a reference that says so", withAccess((_n, e) => { e.push({ from: 2, to: 3, kind: "reference", confidence: "observed" }); }), false],
  ];
  for (const [name, doc, valid] of cases) {
    it(`${valid ? "accepts" : "refuses"} ${name}, in the JSON Schema and in zod alike`, () => {
      assert.equal(validate(doc), valid, JSON.stringify(validate.errors));
      assert.equal(graphDocumentSchema.safeParse(doc).success, valid);
    });
  }

  it("keeps what it read: a principal with no account, and the edge fields", () => {
    const parsed = rich.nodes[5];
    assert.deepEqual(parsed, { kind: "principal", principal: "public" });
    assert.deepEqual(rich.edges[2], { from: 5, to: 2, kind: "can_read", basis: "iam_lens_public", confidence: "computed" });
  });

  it("still points every edge at a node, access edges too", () => {
    const dangling = structuredClone(document([...resources, ...principals], [...references, ...access])) as { edges: Raw[] };
    dangling.edges[3] = { from: 5, to: 99, kind: "can_read", basis: "iam_lens", confidence: "computed" };
    assert.throws(() => parseGraphDocument(dangling), /edges\.3\.to: no node 99/);
  });
});

describe("principals and access in the views", () => {
  it("draws neither in the default picture, and the picture is the one of a document without them", () => {
    assert.deepEqual(projectGraph(rich), projectGraph(plain));
    assert.deepEqual(projectGraph(rich, { level: "services" }), projectGraph(plain, { level: "services" }));
    assert.deepEqual(projectGraph(rich, { level: "overview" }), projectGraph(plain, { level: "overview" }));
    for (const kind of EDGE_KINDS.filter((k) => k.startsWith("can-"))) assert.ok(!projectGraph(rich).edges.some((e) => e.kind === kind));
  });

  it("draws neither in the network picture, byte for byte", () => {
    assert.deepEqual(projectGraph(rich, { view: "network" }), projectGraph(plain, { view: "network" }));
    assert.equal(renderGraphSvg(projectGraph(rich, { view: "network" })), renderGraphSvg(projectGraph(plain, { view: "network" })));
  });

  it("gives the security picture of a document without them the picture it always had", () => {
    const view = sec(plain);
    assert.ok(view.nodes.every((n) => n.principal === undefined));
    assert.ok(view.edges.every((e) => e.basis === undefined && e.confidence === undefined && !e.kind.startsWith("can-")));
    assert.ok(!JSON.stringify(view).includes("principal"));
  });

  it("draws the principals that a line ends at, in the security picture, as identity cards", () => {
    const view = sec(rich);
    assert.deepEqual(view.nodes.filter((n) => n.principal !== undefined).map((n) => [n.label, n.principal]).sort(), [[OTHER, "account"], ["public", "public"]]);
    for (const n of view.nodes.filter((card) => card.principal !== undefined)) {
      assert.deepEqual([n.type, n.category, n.service, n.relation, n.findings], ["principal", "identity", "graph.principal", "subject", null]);
    }
  });

  it("does not draw a principal that no line ends at", () => {
    const view = sec(rich);
    assert.ok(!view.nodes.some((n) => n.label === "idle" || n.label === "ada"));
    assert.equal(view.nodes.some((n) => n.principal === "role"), false);
    assert.equal(view.security?.left, 0, "a principal left out is not a resource left out");
  });

  it("names each access line, with its basis and how it was learned", () => {
    const view = sec(rich);
    assert.deepEqual(between(view, "public", "data").map((e) => [e.kind, e.basis, e.confidence, e.count, e.status]), [["can-read", "iam_lens_public", "computed", 1, "unchanged"]]);
    assert.deepEqual(between(view, OTHER, "deploy").map((e) => [e.kind, e.basis, e.confidence]), [["can-assume", "trust_policy_cross_account", "observed"]]);
    assert.deepEqual(between(view, "deploy", "data").map((e) => [e.kind, e.basis]), [["can-write", "iam_lens"]]);
    assert.deepEqual(between(view, "deploy", "logs").map((e) => [e.kind, e.confidence]), [["can-read", "inferred"]]);
  });

  it("draws both ends of an access line, whatever they are, and keeps references as they were named", () => {
    const view = sec(rich);
    // A function acting as a principal, and the key it reads, are not identity resources; the line brings them in.
    assert.equal(find(view, "fn").relation, "adjacent");
    assert.equal(find(view, "key").relation, "subject", "a KMS key is an identity and security resource anyway");
    assert.deepEqual(between(view, "fn", "key").map((e) => e.kind), ["can-read"]);
    assert.deepEqual(between(view, "fn", "deploy").map((e) => e.kind), ["runs-as"]);
    assert.deepEqual(between(view, "data", "key").map((e) => e.kind), ["encrypted-by"]);
  });

  it("puts the principals of an account in its box and the others in a box of their own, last", () => {
    const view = sec(rich);
    const scopes = view.groups.filter((g) => g.kind === "scope").map((g) => g.label);
    assert.deepEqual(scopes, [`AWS account ${ACCOUNT}`, `AWS account ${OTHER}`, "external principals"]);
    const boxOf = (label: string) => view.groups.find((g) => g.id === find(view, label).group)?.label;
    assert.equal(boxOf(OTHER), `AWS account ${OTHER}`);
    assert.equal(boxOf("public"), "external principals");
    assert.equal(boxOf("deploy"), `AWS account ${ACCOUNT}`);
  });

  it("is the same picture whatever order the document lists its nodes and edges in", () => {
    const original = [...resources, ...principals];
    const nodes = principals.toReversed().concat(resources.toReversed());
    const remap = (i: number) => nodes.indexOf(original[i] as Raw);
    const edges = [...references, ...access].map((e) => ({ ...e, from: remap(e.from as number), to: remap(e.to as number) })).toReversed();
    const shuffled = parseGraphDocument(document(nodes, edges));
    assert.deepEqual(sec(shuffled), sec(rich));
    assert.equal(renderGraphSvg(sec(shuffled)), renderGraphSvg(sec(rich)));
  });

  it("is one line for a pair and a kind however many policies say it: the best learned, then the first basis", () => {
    const lines: Raw[] = [
      { from: 0, to: 2, kind: "can_read", basis: "iam_lens_partial", confidence: "inferred" },
      { from: 0, to: 2, kind: "can_read", basis: "iam_lens_condition", confidence: "computed" },
      { from: 0, to: 2, kind: "can_read", basis: "iam_lens", confidence: "computed" },
      { from: 0, to: 2, kind: "can_write", basis: "iam_lens", confidence: "computed" },
    ];
    const view = sec(parseGraphDocument(document(resources, lines)));
    assert.deepEqual(between(view, "deploy", "data").map((e) => [e.kind, e.basis, e.confidence]), [
      ["can-read", "iam_lens", "computed"],
      ["can-write", "iam_lens", "computed"],
    ]);
  });

  it("draws a principal listed twice once, and leaves out an access line to a module call or to itself", () => {
    const doc = parseGraphDocument(
      document(
        [...resources, { kind: "principal", principal: "public" }, { kind: "principal", principal: "public" }, { kind: "module", source: "a/b/c", account: ACCOUNT }],
        [
          { from: 5, to: 2, kind: "can_read", basis: "iam_lens_public", confidence: "computed" },
          { from: 6, to: 3, kind: "can_read", basis: "iam_lens_public", confidence: "computed" },
          { from: 0, to: 7, kind: "can_write", basis: "iam_lens", confidence: "computed" },
          { from: 2, to: 2, kind: "can_write", basis: "iam_lens", confidence: "computed" },
        ],
      ),
    );
    const view = sec(doc);
    assert.equal(view.nodes.filter((n) => n.principal === "public").length, 1);
    assert.equal(view.edges.filter((e) => e.kind === "can-read").length, 2);
    assert.equal(view.edges.filter((e) => e.kind === "can-write").length, 0);
  });

  it("drops a reference that ends at a principal, in every view", () => {
    const doc = parseGraphDocument(document([...resources, ...principals], [...references, { from: 5, to: 2 }, { from: 2, to: 5 }, ...access]));
    assert.deepEqual(projectGraph(doc), projectGraph(plain));
    assert.deepEqual(sec(doc), sec(rich));
  });

  it("marks an access line that a comparison added or removed, and draws its principal", () => {
    const base = parseGraphDocument(document([...resources, ...principals], [...references, ...access.slice(0, 3)]));
    const view = sec(rich, { base });
    assert.deepEqual(between(view, "deploy", "logs").map((e) => e.status), ["added"]);
    assert.deepEqual(between(view, "fn", "key").map((e) => e.status), ["added"]);
    assert.deepEqual(between(view, "public", "data").map((e) => e.status), ["unchanged"]);
    const back = sec(base, { base: rich });
    assert.deepEqual(between(back, "deploy", "logs").map((e) => [e.status, e.confidence]), [["removed", "inferred"]]);
    const delta = sec(rich, { base, delta: true });
    assert.ok(delta.edges.every((e) => e.status === "added" || delta.nodes.some((n) => n.id === e.from)));
  });

  it("folds access lines at the services level: a kind they share, the code they share, the least sure confidence", () => {
    const doc = parseGraphDocument(
      document(
        [...resources, { kind: "principal", principal: "public" }],
        [
          { from: 5, to: 2, kind: "can_read", basis: "iam_lens_public", confidence: "observed" },
          { from: 5, to: 3, kind: "can_read", basis: "iam_lens_public", confidence: "inferred" },
          { from: 0, to: 2, kind: "can_read", basis: "iam_lens", confidence: "computed" },
          { from: 0, to: 3, kind: "can_write", basis: "iam_lens", confidence: "computed" },
        ],
      ),
    );
    const view = sec(doc, { level: "services" });
    const bucket = view.nodes.find((n) => n.service === "aws.s3");
    const pub = view.nodes.find((n) => n.principal === "public");
    assert.ok(bucket && pub);
    assert.deepEqual(view.edges.filter((e) => e.from === pub.id && e.to === bucket.id).map((e) => [e.kind, e.basis, e.confidence, e.count]), [["can-read", "iam_lens_public", "inferred", 2]]);
    const role = view.nodes.find((n) => n.service === "aws.iam");
    assert.ok(role);
    assert.deepEqual(view.edges.filter((e) => e.from === role.id && e.to === bucket.id).map((e) => [e.kind, e.basis, e.confidence, e.count]), [["can-write", "iam_lens", "computed", 2]], "different kinds keep the widest access, never a plain line");
  });

  it("counts principals with the identity cards of a group at the overview level", () => {
    const view = sec(rich, { level: "overview" });
    assert.ok(view.nodes.every((n) => n.aggregate?.level === "overview"));
    assert.ok(view.nodes.some((n) => (n.aggregate?.byCategory.identity ?? 0) >= 2));
  });

  it("cuts a focus on a principal to what it reaches", () => {
    const view = sec(rich, { focus: { node: "public", hops: 1 } });
    assert.deepEqual(view.nodes.map((n) => n.label).sort(), ["data", "public"]);
  });
});

describe("drawing access lines", () => {
  const view = sec(rich);

  it("has the layout say what an access line is, in words, and what the card is", () => {
    const layout = layoutGraphDocument(rich, { view: "security" });
    assert.ok(graphLayoutSchema.safeParse(layout).success, JSON.stringify(graphLayoutSchema.safeParse(layout).error?.issues.slice(0, 2)));
    assert.deepEqual(
      layout.edges.filter((e) => e.kind.startsWith("can-")).map((e) => [e.kind, e.label, e.basis, e.confidence].join("|")).sort(),
      [
        "can-assume|can assume|trust_policy_cross_account|observed",
        "can-read|can read (inferred)|iam_lens_partial|inferred",
        "can-read|can read|iam_lens_public|computed",
        "can-read|can read|iam_lens|observed",
        "can-write|can write|iam_lens|computed",
      ],
    );
    assert.deepEqual(layout.nodes.filter((n) => n.principal !== undefined).map((n) => [n.kind, n.principal, n.category]).sort(), [["principal · account", "account", "identity"], ["principal · public", "public", "identity"]]);
  });

  it("draws each kind in a colour of its own, with its words, and an inferred line dashed", () => {
    const svg = renderGraphSvg(view);
    for (const colour of ["#a78bfa", "#5eb6f5", "#e8915c"]) {
      assert.match(svg, new RegExp(`<path d="[^"]*" fill="none" stroke="${colour}"`), "the line");
      assert.match(svg, new RegExp(`<circle [^>]*r="2.5" fill="${colour}"/>`), "its round ends");
    }
    assert.match(svg, /stroke="#a78bfa" stroke-width="2" stroke-dasharray="1.5 4.5"/, "assuming is dotted");
    assert.match(svg, /stroke="#e8915c" stroke-width="2.75" stroke-linecap/, "writing is the thickest line, in the brand accent lifted to read on the dark");
    assert.match(svg, />can assume</);
    assert.match(svg, />can read</);
    assert.match(svg, />can write</);
    assert.match(svg, />can read \(inferred\)</, "what the dashes say is said in words too");
    const dashed = [...svg.matchAll(/<path d="[^"]*" fill="none" stroke="#5eb6f5" stroke-width="1.75" stroke-dasharray="6 4" stroke-linecap/g)];
    assert.equal(dashed.length, 1, "only the inferred line is dashed");
    assert.match(svg, />dashed: inferred</);
    assert.match(svg, /<title>can read, iam_lens_public<\/title>/);
    assert.match(svg, /principal · public/);
  });

  it("keeps a comparison readable: an added access line is green, a removed one red and dashed", () => {
    const base = parseGraphDocument(document([...resources, ...principals], [...references, ...access.slice(0, 3)]));
    const added = renderGraphSvg(sec(rich, { base }));
    assert.match(added, /stroke="#3ecf8e" stroke-width="2" stroke-linecap="round"\/>/);
    const removed = renderGraphSvg(sec(base, { base: rich }));
    assert.match(removed, /stroke="#f26d6d" stroke-width="2" stroke-dasharray="5 4" stroke-linecap="round"\/>/);
  });

  it("writes the words and the colour in the draw.io file, dashed when inferred", () => {
    const xml = renderGraphDrawio(view);
    assert.match(xml, /value="can assume"[^>]*strokeColor=#a78bfa/);
    assert.match(xml, /value="can write"[^>]*strokeColor=#e8915c;strokeWidth=2.75/);
    assert.match(xml, /value="can read \(inferred\)"[^>]*strokeColor=#5eb6f5;strokeWidth=1.75;dashed=1;dashPattern=6 4/);
    assert.match(xml, /principal · public/);
  });

  it("writes the words and a coloured arrow in the Mermaid flowchart, dotted when inferred", () => {
    const text = renderGraphMermaid(view);
    assert.match(text, /-->\|"can assume"\|/);
    assert.match(text, /-->\|"can write"\|/);
    assert.match(text, /-\.->\|"can read \(inferred\)"\|/);
    assert.match(text, /linkStyle \d+ stroke:#6d28d9,stroke-width:2px/);
    assert.match(text, /linkStyle \d+ stroke:#c2410c,stroke-width:2\.5px/);
  });

  it("writes no more than before for a document that has none of it, in any renderer", () => {
    for (const options of [{}, { view: "network" as const }, { level: "services" as const }]) {
      const [a, b] = [projectGraph(rich, options), projectGraph(plain, options)];
      assert.equal(renderGraphSvg(a), renderGraphSvg(b));
      assert.equal(renderGraphDrawio(a), renderGraphDrawio(b));
      assert.equal(renderGraphMermaid(a), renderGraphMermaid(b));
    }
    const quiet = renderGraphSvg(sec(plain));
    assert.ok(!/<path d="M[^"]*" fill="none" stroke="#(a78bfa|5eb6f5|e8915c)"|dashed: inferred|principal/.test(quiet));
  });
});
