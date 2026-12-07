// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import { z } from "zod";

/**
 * ArkWarden Import's `graph/v1` document: the resources an import took over, the module
 * calls they sit in, and the references between them. Names, paths, attributes and
 * values are not in it, which is why a diagram of it can be shared.
 *
 * It may also carry who can reach what: `principal` nodes (a role, a user, a whole account, anyone) and access edges
 * (`can_assume`, `can_read`, `can_write`), each with the code of the policy behind it and how it was learned. A producer that
 * knows that (ArkWarden Graph) writes them; ArkWarden Import's own export writes none.
 *
 * This mirrors `schemas/vendor/arkwarden-import/graph-v1.schema.json` (Apache-2.0, vendored
 * unchanged); `tests/graph.test.ts` checks that both accept and refuse the same
 * documents. It adds the one thing a JSON Schema cannot say: an edge or a parent is
 * an index into `nodes`, so it must point at one, and a parent must be a module call.
 */

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const timestamp = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/);
const index = z.number().int().min(0);
const text = z.string().min(1);

/** What kind of principal a principal node is. An `account` is a whole cloud account or project; `public` is anyone. */
export const PRINCIPAL_KINDS = ["account", "role", "user", "group", "service_account", "domain", "public", "other"] as const;
export type PrincipalKind = (typeof PRINCIPAL_KINDS)[number];

/** What an edge says: left out it is a reference in the configuration; the other three run from a principal (or a resource acting as one). */
const GRAPH_EDGE_KINDS = ["reference", "can_assume", "can_read", "can_write"] as const;

/** The producer's code for the policy, binding or assignment behind an access edge. Closed: a code this list lacks is refused. */
export const ACCESS_BASES = [
  "trust_policy", "trust_policy_cross_account", "trust_policy_account", "trust_policy_condition", "trust_policy_deny", "trust_policy_wildcard",
  "iam_lens", "iam_lens_condition", "iam_lens_public", "iam_lens_public_condition", "iam_lens_cross_account", "iam_lens_unknown_account", "iam_lens_account", "iam_lens_partial",
  "gcp_iam_binding", "gcp_iam_binding_inherited", "gcp_iam_token", "gcp_iam_token_inherited", "gcp_iam_act_as", "gcp_iam_act_as_inherited", "gcp_iam_condition", "gcp_iam_public", "gcp_iam_group", "gcp_iam_deny",
  "azure_rbac_assignment", "azure_rbac_inherited", "azure_rbac_assign_identity", "azure_rbac_assign_identity_inherited", "azure_rbac_condition", "azure_rbac_group", "azure_rbac_deny", "azure_rbac_wildcard",
] as const;
export type AccessBasis = (typeof ACCESS_BASES)[number];

/** How an access edge was learned: observed in a source, computed from read data, or inferred. */
export const ACCESS_CONFIDENCES = ["observed", "computed", "inferred"] as const;
export type AccessConfidence = (typeof ACCESS_CONFIDENCES)[number];

const graphNodeSchema = z
  .strictObject({
    kind: z.enum(["resource", "module", "principal"]),
    type: text.optional(),
    id: text.optional(),
    /** Required on a resource and a module call; a principal may have none (anyone, a role the document does not place). */
    account: text.optional(),
    /** What a principal node is. */
    principal: z.enum(PRINCIPAL_KINDS).optional(),
    region: text.optional(),
    /** The environment of the node's root, when the import named its environments. */
    environment: text.optional(),
    /** A resource's address, as `redaction.addresses` says it was kept. */
    address: text.optional(),
    /** A module call's address (`module.<name>`), likewise. */
    module_address: text.optional(),
    /** The root the node was generated in, as a path in the output directory, likewise (hashed, or left out, as the addresses are). */
    root: text.optional(),
    source: text.optional(),
    version: text.optional(),
    parent: index.optional(),
  })
  .superRefine((node, ctx) => {
    const present = (...keys: (keyof typeof node)[]) => keys.filter((key) => node[key] !== undefined);
    const need = (...keys: (keyof typeof node)[]) => {
      for (const key of keys) {
        if (node[key] === undefined) ctx.addIssue({ code: "custom", path: [key], message: `a ${node.kind} needs "${key}"` });
      }
    };
    const refuse = (...keys: (keyof typeof node)[]) => {
      for (const key of present(...keys)) {
        ctx.addIssue({ code: "custom", path: [key], message: `a ${node.kind} has no "${key}"` });
      }
    };
    if (node.kind === "resource") {
      need("type", "id", "account");
      refuse("source", "version", "module_address", "principal");
    } else if (node.kind === "module") {
      need("source", "account");
      refuse("type", "id", "parent", "address", "principal");
    } else {
      need("principal");
      refuse("type", "source", "version", "parent", "address", "module_address", "root", "environment");
    }
  });

const graphEdgeSchema = z
  .strictObject({
    from: index,
    to: index,
    /** Left out, a reference in the configuration. */
    kind: z.enum(GRAPH_EDGE_KINDS).optional(),
    basis: z.enum(ACCESS_BASES).optional(),
    confidence: z.enum(ACCESS_CONFIDENCES).optional(),
  })
  .superRefine((edge, ctx) => {
    const access = edge.kind !== undefined && edge.kind !== "reference";
    for (const key of ["basis", "confidence"] as const) {
      if (access && edge[key] === undefined) ctx.addIssue({ code: "custom", path: [key], message: `an edge of kind "${edge.kind}" needs "${key}"` });
      if (!access && edge[key] !== undefined) ctx.addIssue({ code: "custom", path: [key], message: `a reference has no "${key}"` });
    }
  });

export const graphDocumentSchema = z
  .strictObject({
    schema: z.literal("arkwarden-import/graph/v1"),
    run_id: uuid,
    generated_at: timestamp,
    tool: z.strictObject({ name: text, version: text }),
    cloud: z.enum(["aws", "azure", "google"]),
    nodes: z.array(graphNodeSchema),
    edges: z.array(graphEdgeSchema),
    redaction: z.strictObject({
      ids_hashed: z.boolean(),
      hash_alg: z.literal("hmac-sha256"),
      /** How the addresses were written: as they are, hashed, or not at all. */
      addresses: z.enum(["plain", "hashed", "dropped"]).optional(),
    }),
  })
  .superRefine((doc, ctx) => {
    doc.edges.forEach((edge, i) => {
      for (const end of ["from", "to"] as const) {
        if (edge[end] >= doc.nodes.length) {
          ctx.addIssue({ code: "custom", path: ["edges", i, end], message: `no node ${edge[end]}` });
        }
      }
    });
    doc.nodes.forEach((node, i) => {
      if (node.parent === undefined) return;
      if (doc.nodes[node.parent]?.kind !== "module") {
        ctx.addIssue({ code: "custom", path: ["nodes", i, "parent"], message: `node ${node.parent} is not a module call` });
      }
    });
  });

type ParsedDocument = z.infer<typeof graphDocumentSchema>;
type ParsedNode = ParsedDocument["nodes"][number];
/** A resource and a module call have an account (the schema says so, as a refinement) and no principal kind; a principal has a principal kind and may have no account. */
type CloudNode<Kind extends "resource" | "module"> = Omit<ParsedNode, "kind" | "account" | "principal"> & { kind: Kind; account: string; principal?: undefined };
type PrincipalNode = Omit<ParsedNode, "kind" | "principal"> & { kind: "principal"; principal: PrincipalKind };
export type GraphDocument = Omit<ParsedDocument, "nodes"> & { nodes: (CloudNode<"resource"> | CloudNode<"module"> | PrincipalNode)[] };

/** The document is not a valid `graph/v1`: the message names where, and what is wrong. */
export class GraphDocumentError extends Error {
  override name = "GraphDocumentError";
}

/** The first few problems of a failed parse, one per line, as `path: message`. */
export function describeIssues(error: z.ZodError, limit = 5): string {
  const lines = error.issues.slice(0, limit).map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join(".") : "(document)";
    return `${path}: ${issue.message}`;
  });
  if (error.issues.length > limit) lines.push(`... and ${error.issues.length - limit} more`);
  return lines.join("\n");
}

/**
 * Read a `graph/v1` document from JSON text or an already-parsed value.
 * Throws {@link GraphDocumentError} when it is not valid JSON or not a `graph/v1`.
 */
export function parseGraphDocument(input: unknown): GraphDocument {
  let value = input;
  if (typeof input === "string") {
    try {
      value = JSON.parse(input);
    } catch {
      throw new GraphDocumentError("the graph document is not valid JSON");
    }
  }
  const parsed = graphDocumentSchema.safeParse(value);
  if (!parsed.success) {
    throw new GraphDocumentError(`not an ArkWarden Import graph/v1 document:\n${describeIssues(parsed.error)}`);
  }
  return parsed.data as GraphDocument;
}
