// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import { BRIDGES } from "./edge-kinds.ts";
import { type GlueRule, glueMatcher } from "./glue.ts";
import type { AccessBasis, AccessConfidence, GraphDocument, PrincipalKind } from "./schema.ts";
import type { AccessEdgeKind, EdgeKind } from "./view.ts";

/**
 * A graph document with its positional indexes replaced by keys that name a node
 * whatever order the document lists them in, so that the same estate gives the same
 * picture from any input order, and two documents can be compared node by node.
 *
 * A resource is its account, type, ID and region. A module call is its account, its registry source and, when the graph keeps
 * its addresses as they are, its address (`module.<name>`); without one it has no name in the document (only its source and
 * version), so it is its account, its source and a number among the calls of that source in that account, counted in the
 * order of what they contain. A node the document lists twice (two roots, or two calls at one address) gets a number after its
 * key, the last resort: a name the document gives is used before any position in a sort.
 *
 * A principal (who can reach what, written by a producer that knows) is its account, its kind and its ID, and a principal the
 * document lists twice is one node. Principals and the access edges (`can_assume`, `can_read`, `can_write`) are read only when
 * asked for (`access`): the Security view asks, and in every other view and in a comparison of two estates they are not there.
 * A reference edge that ends at a principal is left out, as is an access edge that ends at a module call or at glue.
 */

/** Append `value` to the list at `key`, starting one: a push, where spreading the old list into a new one per key is quadratic. */
export function bucket<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else list.push(value);
}

/** Plain code-unit order: the same on every machine, unlike a locale's. */
export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export type NormalNode = {
  key: string;
  kind: "resource" | "module" | "principal";
  type?: string;
  id?: string;
  /** A principal's may be empty: it is none of the estate's accounts. */
  account: string;
  /** What kind of principal, on a principal. */
  principal?: PrincipalKind;
  region?: string;
  /** The environment of the node's root, when the graph names one. */
  environment?: string;
  /** A resource's Terraform address, as the graph kept it (plain, or hashed). */
  address?: string;
  /** A module call's address (`module.<name>`), likewise. */
  moduleAddress?: string;
  /** The root the node was generated in, as the graph kept it (plain, or hashed): the same address in two roots of one environment is two nodes. */
  root?: string;
  /** What places the node among its neighbours: its Terraform address (a module call's `module.<name>`), when the graph keeps addresses as they are. A hashed address says nothing about order, so it is not here. */
  placeAddress?: string;
  /** The root, likewise, when the graph keeps its roots as they are. */
  placeRoot?: string;
  source?: string;
  version?: string;
  /** The key of the module call the resource is in. */
  container?: string;
};

/** A line between two nodes: a reference (`kind` absent) or access, which says why it is and how sure. */
export type NormalEdge = { from: string; to: string; kind?: EdgeKind; basis?: AccessBasis; confidence?: AccessConfidence };

export type NormalGraph = {
  idsHashed: boolean;
  /** Whether the node addresses and roots are kept as they are: a hashed one cannot be compared with another graph's, whose key may differ. */
  addressesPlain: boolean;
  /** Everything drawn, resources and module calls, by key in key order. */
  nodes: Map<string, NormalNode>;
  /** The references between them, glue folded away, by key in key order. */
  edges: Map<string, NormalEdge>;
  /** The glue resources, in key order: not drawn, but findings on them count for their container. */
  hidden: NormalNode[];
  /** True when lines through glue were left out at {@link MAX_GLUE_EDGES} or the search budget. */
  glueCut: boolean;
};

/** The region is part of a resource's identity: the same ID in two regions is two resources, and dropping one must not shift the other's key. */
const resourceKey = (n: { account: string; type?: string | undefined; id?: string | undefined; region?: string | undefined }) =>
  `r|${n.account}|${n.type}|${n.id}${n.region === undefined ? "" : `|${n.region}`}`;

const placeAddressOf = (n: GraphDocument["nodes"][number]) => (n.kind === "module" ? n.module_address : n.address);

/**
 * The most lines drawn through glue that the document does not also draw directly. `k` references into one glue
 * resource and `k` out of it are `k * k` lines, so a small document could otherwise ask for a picture no layout finishes.
 */
const MAX_GLUE_EDGES = 1000;
/** The most references followed out of glue resources while looking for those lines, over the whole document. */
const MAX_GLUE_STEPS = 500_000;

export type NormalizeOptions = {
  /**
   * Draw the two sides of a glue resource that joins them (a policy attachment, a security group association) to each
   * other with a line of the glue's kind (see {@link BRIDGES}), instead of only hiding the glue, for the kinds named. The Security
   * view asks for all of them, and the Network view for `applied`, so that a network security group is placed with the subnets it is applied to.
   */
  bridge?: readonly EdgeKind[];
  /** Read the principals and the access edges of the document too. Default: leave them out. */
  access?: boolean;
  /**
   * Name a module call by its address, and tell two nodes of one key apart by theirs, when the graph keeps its addresses as they are.
   * Default: yes. A comparison asks for it only when both graphs do, so that a graph with plain addresses and one with hashed ones
   * (which have none to name by) still get the same key for the same node.
   */
  addressKeys?: boolean;
};

/** Whether two graphs, compared with each other, may name nodes by their addresses: when both keep them as they are. */
export const addressKeysFor = (doc: GraphDocument, base: GraphDocument | undefined): boolean =>
  doc.redaction.addresses === "plain" && (base === undefined || base.redaction.addresses === "plain");

const ACCESS_KIND: Readonly<Record<string, AccessEdgeKind>> = { can_assume: "can-assume", can_read: "can-read", can_write: "can-write" };
/** Most sure first. */
const CONFIDENCE_RANK: Readonly<Record<AccessConfidence, number>> = { observed: 0, computed: 1, inferred: 2 };

const principalKey = (n: { account?: string | undefined; principal?: string | undefined; id?: string | undefined }) => `p|${n.account ?? ""}|${n.principal}|${n.id ?? ""}`;

export function normalizeGraph(doc: GraphDocument, glue: Readonly<GlueRule> | false, options: NormalizeOptions = {}): NormalGraph {
  const isGlue = glueMatcher(glue);

  const plain = doc.redaction.addresses === "plain";
  const byAddress = plain && options.addressKeys !== false;

  // Module calls first, so a resource can name its call. A call whose address the graph keeps is named by it; any other is
  // numbered by what it contains.
  const moduleIndexes = doc.nodes.flatMap((n, i) => (n.kind === "module" ? [i] : []));
  const childrenOf = new Map<number, string[]>();
  const resourceBase: (string | undefined)[] = doc.nodes.map((n) => (n.kind === "resource" ? resourceKey(n) : undefined));
  doc.nodes.forEach((n, i) => {
    const base = resourceBase[i];
    if (n.parent !== undefined && base !== undefined) bucket(childrenOf, n.parent, base);
  });
  const signatures = new Map<number, string>();
  const signature = (i: number) => {
    let known = signatures.get(i);
    if (known === undefined) {
      known = (childrenOf.get(i) ?? []).sort(compareText).join("\n");
      signatures.set(i, known);
    }
    return known;
  };
  const moduleGroups = new Map<string, number[]>();
  const named = new Set<string>();
  for (const i of moduleIndexes) {
    const n = doc.nodes[i];
    if (n === undefined) continue;
    const call = byAddress && n.module_address !== undefined;
    const group = call ? `m|${n.account}|${n.source}|${n.module_address}` : `m|${n.account}|${n.source}`;
    if (call) named.add(group);
    bucket(moduleGroups, group, i);
  }
  const keyOfIndex = new Map<number, string>();
  for (const [group, members] of moduleGroups) {
    const only = members[0];
    if (named.has(group) && members.length === 1 && only !== undefined) {
      keyOfIndex.set(only, group);
      continue;
    }
    const rootOf = (i: number) => (named.has(group) ? (doc.nodes[i]?.root ?? "") : "");
    members
      .sort(
        (a, b) =>
          compareText(rootOf(a), rootOf(b)) ||
          compareText(signature(a), signature(b)) ||
          compareText(doc.nodes[a]?.version ?? "", doc.nodes[b]?.version ?? ""),
      )
      .forEach((index, ordinal) => {
        keyOfIndex.set(index, `${group}|#${ordinal}`);
      });
  }

  // Then resources, numbered when the document lists one twice.
  const resourceIndexes = doc.nodes.flatMap((n, i) => (n.kind === "resource" ? [i] : []));
  // A principal the document lists twice is the same principal.
  doc.nodes.forEach((n, i) => {
    if (n.kind === "principal") keyOfIndex.set(i, principalKey(n));
  });
  const byBase = new Map<string, number[]>();
  for (const i of resourceIndexes) bucket(byBase, resourceBase[i] ?? "", i);
  for (const [base, members] of byBase) {
    const tie = (i: number) => {
      const n = doc.nodes[i];
      const container = n?.parent === undefined ? "" : (keyOfIndex.get(n.parent) ?? "");
      return `${container}|${n?.root ?? ""}|${byAddress ? (n?.address ?? "") : ""}`;
    };
    members
      .sort((a, b) => compareText(tie(a), tie(b)))
      .forEach((index, ordinal) => {
        keyOfIndex.set(index, ordinal === 0 ? base : `${base}|#${ordinal}`);
      });
  }

  const all = new Map<string, NormalNode>();
  doc.nodes.forEach((n, i) => {
    const key = keyOfIndex.get(i);
    if (key === undefined) return;
    if (n.kind === "principal") {
      if (options.access && n.principal !== undefined) {
        all.set(key, { key, kind: "principal", account: n.account ?? "", principal: n.principal, ...(n.id !== undefined && { id: n.id }) });
      }
      return;
    }
    const container = n.parent === undefined ? undefined : keyOfIndex.get(n.parent);
    const address = placeAddressOf(n);
    all.set(key, {
      key,
      kind: n.kind,
      account: n.account ?? "",
      ...(n.type !== undefined && { type: n.type }),
      ...(n.id !== undefined && { id: n.id }),
      ...(n.region !== undefined && { region: n.region }),
      ...(n.environment !== undefined && { environment: n.environment }),
      ...(n.address !== undefined && { address: n.address }),
      ...(n.module_address !== undefined && { moduleAddress: n.module_address }),
      ...(n.root !== undefined && { root: n.root }),
      ...(plain && address !== undefined && { placeAddress: address }),
      ...(plain && n.root !== undefined && { placeRoot: n.root }),
      ...(n.source !== undefined && { source: n.source }),
      ...(n.version !== undefined && { version: n.version }),
      ...(container !== undefined && { container }),
    });
  });

  const keys = [...all.keys()].sort(compareText);
  const hiddenKeys = new Set(keys.filter((key) => {
    const n = all.get(key);
    return n?.kind === "resource" && n.type !== undefined && isGlue(n.type);
  }));

  const successors = new Map<string, Set<string>>();
  /** The access lines, one per pair and kind: the best-learned, then the first by its basis, whatever order the document lists them in. */
  const access = new Map<string, NormalEdge>();
  for (const edge of doc.edges) {
    const from = keyOfIndex.get(edge.from);
    const to = keyOfIndex.get(edge.to);
    if (from === undefined || to === undefined || from === to) continue;
    const kind = edge.kind === undefined ? undefined : ACCESS_KIND[edge.kind];
    if (kind !== undefined) {
      if (!options.access || edge.basis === undefined || edge.confidence === undefined) continue;
      const [a, b] = [all.get(from), all.get(to)];
      if (a === undefined || b === undefined || a.kind === "module" || b.kind === "module" || hiddenKeys.has(from) || hiddenKeys.has(to)) continue;
      const key = `${from} -> ${to} ${kind}`;
      const held = access.get(key);
      const sureness = held?.confidence === undefined ? 0 : CONFIDENCE_RANK[edge.confidence] - CONFIDENCE_RANK[held.confidence];
      if (held === undefined || (sureness || compareText(edge.basis, held.basis ?? "")) < 0) access.set(key, { from, to, kind, basis: edge.basis, confidence: edge.confidence });
      continue;
    }
    if (doc.nodes[edge.from]?.kind === "principal" || doc.nodes[edge.to]?.kind === "principal") continue;
    const out = successors.get(from);
    if (out === undefined) successors.set(from, new Set([to]));
    else out.add(to);
  }

  // A line from a drawn node to a drawn node, directly or through glue alone. Direct lines come first and are all
  // kept, since the document lists each one; the lines through glue are found within a budget.
  const ordered = new Map([...successors].map(([from, tos]) => [from, [...tos].sort(compareText)]));
  const edges = new Map<string, NormalEdge>();
  for (const from of keys) {
    if (hiddenKeys.has(from)) continue;
    for (const to of ordered.get(from) ?? []) if (!hiddenKeys.has(to)) edges.set(`${from} -> ${to}`, { from, to });
  }
  let glueEdges = 0;
  let steps = 0;
  let glueCut = false;
  for (const from of keys) {
    if (glueCut) break;
    if (hiddenKeys.has(from)) continue;
    // A stack, not recursion: a long chain of glue must not overflow.
    const stack = (ordered.get(from) ?? []).filter((to) => hiddenKeys.has(to)).reverse();
    const seen = new Set<string>([from, ...stack]);
    for (let at = stack.pop(); at !== undefined && !glueCut; at = stack.pop()) {
      for (const next of ordered.get(at) ?? []) {
        if (++steps > MAX_GLUE_STEPS) {
          glueCut = true;
          break;
        }
        if (seen.has(next)) continue;
        seen.add(next);
        if (hiddenKeys.has(next)) {
          stack.push(next);
          continue;
        }
        const key = `${from} -> ${next}`;
        if (edges.has(key)) continue;
        if (glueEdges >= MAX_GLUE_EDGES) {
          glueCut = true;
          break;
        }
        glueEdges++;
        edges.set(key, { from, to: next });
      }
    }
  }

  if (options.bridge !== undefined && options.bridge.length > 0) {
    const adjacent = new Map<string, Set<string>>();
    const join = (a: string, b: string) => adjacent.set(a, (adjacent.get(a) ?? new Set()).add(b));
    for (const [from, tos] of successors) {
      for (const to of tos) {
        join(from, to);
        join(to, from);
      }
    }
    for (const key of hiddenKeys) {
      const glueType = all.get(key)?.type ?? "";
      const family = BRIDGES.find((b) => b.glue(glueType));
      if (family === undefined || !options.bridge.includes(family.kind)) continue;
      const sides = [...(adjacent.get(key) ?? [])].filter((k) => !hiddenKeys.has(k) && all.get(k)?.kind === "resource").sort(compareText);
      const lead = sides.find((k) => family.lead(all.get(k)?.type ?? "")) ?? sides[0];
      if (lead === undefined) continue;
      for (const other of sides) {
        if (other === lead) continue;
        edges.set(`${lead} -> ${other}`, { from: lead, to: other, kind: family.kind });
      }
    }
  }

  for (const [key, edge] of access) edges.set(key, edge);

  const nodes = new Map<string, NormalNode>();
  const hidden: NormalNode[] = [];
  for (const key of keys) {
    const n = all.get(key);
    if (n === undefined) continue;
    if (hiddenKeys.has(key)) hidden.push(n);
    else nodes.set(key, n);
  }
  const sortedEdges = new Map([...edges].sort(([a], [b]) => compareText(a, b)));
  return { idsHashed: doc.redaction.ids_hashed, addressesPlain: doc.redaction.addresses === "plain", nodes, edges: sortedEdges, hidden, glueCut };
}
