// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import { attributeOf, extractLocals, extractReferences, type HclBlock, mapEntries, parseHcl, stringValue } from "./hcl.ts";
import {
  isDeadLetterTopic,
  isForeignSubscription,
  isScaffoldModule,
  isScaffoldResource,
  kindDefinition,
  moduleSourceToKind,
  readSpec,
  resourceTypeToKind,
} from "./kinds.ts";
import { uniqueNodeId } from "./engine.ts";
import { DEFAULT_GLUE, glueMatcher } from "./graph/glue.ts";
import { serviceOf } from "./graph/services.ts";
import { ACCESS_RANK, ANY_RESOURCE_ID, instanceProfileRoles, mergeAccess, OVERFLOW_PRINCIPAL_ID, OVERFLOW_PRINCIPAL_LABEL, readIam, runsAsAddresses } from "./iam.ts";
import { type NotKept, notKeptName, settingsNotKept } from "./not-kept.ts";
import { type Cloud, type EdgeAccess, type InfraModel, MAX_MODEL_EDGES, MAX_NOT_KEPT, type ModelEdge, type ModelNode, modelSizeProblem } from "./model.ts";

/**
 * Terraform → model. Reads a real document rather than pattern-matching resource
 * headers, so three things survive the trip that used to be thrown away: the
 * attributes a reviewer chose, the topology the file actually declares, and the
 * parts we cannot translate.
 *
 * The rule about topology is the important one. The references between resources
 * (direct, through a `local`, or through a resource the palette has no component for)
 * *are* the diagram — we never add edges of our own. A file with no readable
 * reference has no edges, rather than a spine that looks as though it were read. The
 * one edge that is not a reference is the Internet's, and it goes only to what is
 * built to face it (a load balancer, a front door, DNS, the application tier), never to
 * whatever component happens to be listed first.
 */

/** A resource the file declares that the diagram has no node for. Each is in `untranslated` too. */
type NotDrawn = { type: string; address: string; reason: string };

export type ParseResult =
  /** `notKept`: the settings of the components that were read and that the model does not keep, all of them (a node names its first `MAX_NOT_KEPT`). */
  | { ok: true; model: InfraModel; cloud: Cloud; notKept: NotKept[]; untranslated: string[]; notDrawn: NotDrawn[] }
  | { ok: false; error: string };

type Instance = {
  node: ModelNode;
  /** The primary block, whose attributes the inspector reads back. */
  primary: HclBlock | null;
  /** Every block that belongs to this node, for reference scanning. */
  blocks: HclBlock[];
  /** Terraform name the blocks share, e.g. `web`. */
  tfName: string;
};

/** `resource "type" "name"` → its address parts; `module "name"` → `module.name`. */
function resourceLabel(block: HclBlock): { type: string; name: string } | null {
  if (block.type === "module") {
    const [name] = block.labels;
    return name ? { type: "module", name } : null;
  }
  const [type, name] = block.labels;
  return type && name ? { type, name } : null;
}

function moduleSource(block: HclBlock): string {
  return stringValue(attributeOf(block, "source")) ?? "";
}

/** Majority vote on provider prefix (and module namespace), so a mixed file still
 *  picks a target. A tie goes to Azure, then AWS. Google Cloud is read only, so it is the
 *  cloud only for a file with no AWS or Azure in it: a file that has any is for the one of those it has most of. */
function detectCloud(types: string[], sources: string[], providers: string[]): Cloud {
  let azure = 0;
  let aws = 0;
  let gcp = 0;
  for (const type of types) {
    if (type.startsWith("azurerm_") || type.startsWith("azuread_")) azure++;
    if (type.startsWith("aws_")) aws++;
    if (type.startsWith("google_")) gcp++;
  }
  for (const source of sources) {
    if (source.startsWith("Azure/")) azure++;
    if (source.startsWith("terraform-aws-modules/")) aws++;
    if (source.startsWith("terraform-google-modules/") || source.startsWith("GoogleCloudPlatform/")) gcp++;
  }
  if (azure + aws + gcp === 0) {
    // Only calls to modules of the file's own: the providers it configures say which cloud it is for.
    if (providers.includes("aws")) aws++;
    if (providers.some((p) => p === "azurerm" || p === "azuread" || p === "azapi")) azure++;
    if (providers.some((p) => p === "google" || p === "google-beta")) gcp++;
  }
  if (azure + aws === 0 && gcp > 0) return "gcp";
  return aws > azure ? "aws" : "azure";
}

/** The providers a file configures or requires, by local name. */
function providerNames(blocks: readonly HclBlock[]): string[] {
  const configured = blocks.filter((b) => b.type === "provider").flatMap((b) => b.labels.slice(0, 1));
  const required = blocks
    .filter((b) => b.type === "terraform")
    .flatMap((b) => b.blocks.filter((child) => child.type === "required_providers"))
    .flatMap((b) => b.attributes.map((a) => a.key));
  return [...configured, ...required];
}

/** `data.<type>.<name>` inside an expression. */
const DATA_REFERENCE_RE = /\bdata\.([A-Za-z_][\w-]*)\.([A-Za-z_][\w-]*)/g;

/** Every attribute expression in a block and its children. */
function expressions(block: HclBlock): string[] {
  const out = block.attributes.map((a) => a.value);
  // A settings map's values are references too — that is where wiring lands.
  for (const attribute of block.attributes) {
    for (const entry of mapEntries(attribute.value)) out.push(entry.value);
  }
  for (const nested of block.blocks) out.push(...expressions(nested));
  return out;
}

/** An edge's id is `source->target` while that fits the schema's 80 characters; a longer one keeps the start of each end and a hash of the pair, so ids stay unique. */
function edgeIdFor(source: string, target: string): string {
  const id = `${source}->${target}`;
  if (id.length <= 80) return id;
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return `${source.slice(0, 33)}->${target.slice(0, 33)}~${hash.toString(16).padStart(8, "0")}`;
}

/**
 * A node id for a component: its kind and its Terraform name, so no id depends on what else the file declares
 * or in what order, and a component keeps its id when a second of its kind is added.
 */
function nodeIdFor(kind: string, tfName: string, taken: ReadonlySet<string>): string {
  const slug = tfName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  // `object_storage_2`, what the emitter names a second bucket, reads back as `object-storage-2`.
  const base = slug === "" ? kind : slug === kind || slug.startsWith(`${kind}-`) ? slug : `${kind}-${slug}`;
  return uniqueNodeId(base.slice(0, 70), taken);
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const isGlue = glueMatcher(DEFAULT_GLUE);

/**
 * Whether a resource of a type no kind reads is a component of its own, drawn flagged, rather than something the wiring passes
 * through: a type of a service the type table knows, that is not glue joining two others (an attachment, `random_id`), not an
 * identity document the policy reader takes, and not a part of another type (`aws_sns_topic_subscription` of `aws_sns_topic`).
 */
function isUnmappedComponent(type: string, fileTypes: ReadonlySet<string>): boolean {
  const service = serviceOf(type);
  if (!service.known || service.category === "identity" || isGlue(type)) return false;
  const words = type.split("_");
  for (let n = words.length - 1; n >= 2; n--) {
    const owner = words.slice(0, n).join("_");
    if (fileTypes.has(owner) || resourceTypeToKind(owner) !== null) return false;
  }
  return true;
}

export function parseTerraform(source: string): ParseResult {
  const problems: string[] = [];
  const blocks = parseHcl(source, problems);
  if (problems.length > 0) return { ok: false, error: `This file cannot be read: ${problems[0]}.` };
  // What a Google Cloud plan adds around a component (API switches, log buckets) is not drawn.
  const resources = blocks.filter((b) => b.type === "resource" && !isScaffoldResource(b, blocks));
  const modules = blocks.filter(
    (b) => b.type === "module" && !isScaffoldModule(b, blocks),
  );

  if (resources.length === 0 && modules.length === 0) {
    return { ok: false, error: "No Terraform resource blocks were found in this file." };
  }

  const cloud = detectCloud(
    resources.flatMap((b) => resourceLabel(b)?.type ?? []),
    modules.map(moduleSource),
    providerNames(blocks),
  );

  // Resolve every resource and module block to a kind, keeping what we could not
  // translate. A module resolves by its registry source, the way a resource does by
  // its type — so ArkWarden Diagram's own module-based output reads back to the same model.
  type Resolved = { block: HclBlock; type: string; name: string; kind: string };
  const resolved: Resolved[] = [];
  const untranslated: string[] = [];
  const unreadModules: HclBlock[] = [];
  // A resource the reader knows a kind for but will not fold into a component, so it is drawn flagged instead of absorbed:
  // a subscription of its own, or a type it reads whose value (an engine, a version) is not written out to tell which component it is.
  const unfolded = new Map<HclBlock, { kind: string; reason: string }>();
  // A resource no kind reads is not drawn, but what it points at is still what points at it: wiring passes through it.
  const unknown = new Map<string, HclBlock>();
  // A resource of a type no kind is built from that is a component of its own (`aws_rds_cluster`) is drawn flagged, and wired both ways.
  const unmapped = new Set<HclBlock>();
  const fileTypes = new Set(resources.flatMap((b) => resourceLabel(b)?.type ?? []));

  for (const block of resources) {
    const label = resourceLabel(block);
    if (!label) continue;
    const match = resourceTypeToKind(label.type, cloud, block) ?? resourceTypeToKind(label.type, undefined, block);
    if (match && isForeignSubscription(block, blocks)) {
      unfolded.set(block, {
        kind: block.labels[0] ?? block.type,
        reason: `This ${block.labels[0] ?? block.type} is not the one a plan writes for its queue, so it is drawn on its own: where it delivers (a push endpoint, a filter) is not read.`,
      });
    } else if (match) resolved.push({ block, ...label, kind: match.kind });
    else {
      untranslated.push(`${label.type}.${label.name}`);
      unknown.set(`${label.type}.${label.name}`, block);
      // A type some kind is built from, whose block no kind accepted: it is a component the reader cannot tell apart, not one it does not know.
      const known = resourceTypeToKind(label.type, undefined);
      if (known && readSpec(known.kind, known.cloud)?.type === label.type) {
        const engine = stringValue(attributeOf(block, "engine"));
        unfolded.set(block, {
          kind: label.type,
          reason:
            engine !== undefined && engine !== null && !engine.includes("${")
              ? `No component is built from a ${label.type} with engine "${engine.slice(0, 60)}", so it is drawn on its own.`
              : `This ${label.type} is a component the reader knows, but what tells which one it is (its engine, its version) is not written out as a plain value, so it is drawn on its own.`,
        });
      } else if (isUnmappedComponent(label.type, fileTypes)) unmapped.add(block);
    }
  }
  for (const block of modules) {
    const label = resourceLabel(block);
    if (!label) continue;
    const match = moduleSourceToKind(moduleSource(block), block);
    if (match) resolved.push({ block, ...label, kind: match.kind });
    else unreadModules.push(block);
  }

  // A resource drawn flagged, or a module call drawn as one, is still something to draw.
  if (resolved.length === 0 && unfolded.size === 0 && unmapped.size === 0 && unreadModules.length === 0) {
    return {
      ok: false,
      error:
        "None of the resources in this file are ones that can be mapped yet. It reads the AWS, Azure and Google Cloud services in the component palette — compute, networking, storage, identity and monitoring.",
    };
  }

  /* -- one node per primary block, secondary blocks attached to the nearest -- */

  const instances: Instance[] = [];
  // Replaced, not emptied, when ids are handed out again (see below): `uniqueNodeId` memoises per Set and a Set it has seen only grows.
  let takenIds = new Set<string>();

  const byKind = new Map<string, Resolved[]>();
  for (const item of resolved) {
    const list = byKind.get(item.kind);
    if (list) list.push(item);
    else byKind.set(item.kind, [item]);
  }

  // The component each address belongs to, for the secondary blocks that name one.
  const primaryByAddress = new Map<string, Instance>();

  for (const [kind, items] of byKind) {
    const spec = readSpec(kind, cloud);
    const def = kindDefinition(kind);
    // A module block is its own primary when it is the kind's module: the whole
    // component is that one call. A module the kind merely `moduleMatches` (the
    // cluster beside an ECS service) attaches to the primary like any secondary.
    const primaries = items.filter(
      (i) =>
        // The dead-letter topic of a queue is part of that queue, not a second one.
        (i.type === spec?.type && !isDeadLetterTopic(i.block, blocks)) ||
        (i.type === "module" && moduleSource(i.block) === spec?.moduleSource),
    );
    const seeds = primaries.length > 0 ? primaries : [items[0] as Resolved];
    const seeded = new Set(seeds);

    // Ids follow the Terraform names, handed out in name order, so none depends on where in the files a block is.
    const ids = new Map<Resolved, string>();
    for (const seed of [...seeds].sort((a, b) => byText(`${a.type}.${a.name}`, `${b.type}.${b.name}`))) {
      const id = nodeIdFor(kind, seed.name, takenIds);
      takenIds.add(id);
      ids.set(seed, id);
    }

    for (const seed of seeds) {
      const node: ModelNode = {
        id: ids.get(seed) as string,
        category: def?.category ?? "compute",
        kind,
        label: def?.label ?? kind,
        flag: null,
      };
      const instance: Instance = {
        node,
        primary: primaries.length > 0 ? seed.block : null,
        blocks: [seed.block],
        tfName: seed.name,
      };
      instances.push(instance);
      if (primaries.length > 0) primaryByAddress.set(`${seed.type}.${seed.name}`, instance);
    }

    // Attach the rest: the instance the block's own references name, else the one whose
    // Terraform name is the same, or the longest one that prefixes it, else the first by name.
    const own = instances.filter((i) => i.node.kind === kind).sort((a, b) => byText(a.tfName, b.tfName));
    for (const item of items) {
      if (seeded.has(item)) continue;
      const named = expressions(item.block)
        .flatMap(extractReferences)
        .map((address) => primaryByAddress.get(address))
        .find((i) => i?.node.kind === kind);
      const target =
        named ??
        own.find((i) => item.name === i.tfName) ??
        (isDeadLetterTopic(item.block, blocks) ? own.find((i) => item.name === `${i.tfName}_dead_letter`) : undefined) ??
        own
          .filter((i) => item.name.startsWith(i.tfName))
          .sort((a, b) => b.tfName.length - a.tfName.length)[0] ??
        own[0];
      target?.blocks.push(item.block);
    }
  }

  // Read reviewer-facing attributes back out of the primary block.
  for (const instance of instances) {
    const spec = readSpec(instance.node.kind, cloud);
    if (!spec?.read || !instance.primary) continue;
    const attributes = spec.read(instance.primary);
    if (Object.keys(attributes).length > 0) instance.node.attributes = attributes;
  }

  // Where each component came from, and what of it the model does not keep, so a plan written from it is never taken for the same thing.
  const notKept: NotKept[] = [];
  for (const { node, primary, blocks: own } of instances) {
    const from = primary ?? own[0];
    if (!from) continue;
    const type = from.type === "module" ? moduleSource(from) : (from.labels[0] ?? "");
    if (type !== "" && type.length <= 120) node.readFrom = type;
    const lost = settingsNotKept(node, own, cloud);
    if (lost.length === 0) continue;
    notKept.push(...lost);
    node.notKept = [...new Set(lost.map(notKeptName))].slice(0, MAX_NOT_KEPT);
  }

  // A resource of a type no kind is built from that points at a component of its own service (a record in a zone, a user of
  // a database instance) is a part of that component, not one of its own: the wiring passes through it.
  const servicesByAddress = new Map<string, Set<string>>();
  for (const instance of instances) {
    const types = instance.blocks.flatMap((b) => (b.type === "resource" ? (resourceLabel(b)?.type ?? []) : []));
    const own = readSpec(instance.node.kind, cloud)?.type;
    const services = new Set([...types, ...(own ? [own] : [])].map((t) => serviceOf(t).id));
    for (const block of instance.blocks) {
      const label = resourceLabel(block);
      if (label) servicesByAddress.set(`${label.type}.${label.name}`, services);
    }
  }
  for (const block of unmapped) {
    const service = serviceOf(block.labels[0] ?? "").id;
    if (expressions(block).flatMap(extractReferences).some((address) => servicesByAddress.get(address)?.has(service))) unmapped.delete(block);
    else {
      unfolded.set(block, {
        kind: block.labels[0] ?? block.type,
        reason: `No component is built from a ${block.labels[0] ?? block.type} yet, so it is drawn on its own: what it holds is not read, only what it points at and what points at it.`,
      });
    }
  }

  /* --------------------------------------------- references become edges -- */

  const ownerByAddress = new Map<string, string>();
  // A resource drawn on its own is a node of its own, so a grant on it is a grant on that node and not on a component beside it.
  // So is a module the reader has no component for: the file's wiring runs through it. Their ids go out in name order.
  const externalIds = new Map<HclBlock, string>();
  const external = [...unfolded.keys(), ...unreadModules]
    .map((block) => ({ block, label: resourceLabel(block) }))
    .filter((item): item is { block: HclBlock; label: { type: string; name: string } } => item.label !== null)
    .sort((a, b) => byText(`${a.label.type}.${a.label.name}`, `${b.label.type}.${b.label.name}`));
  for (const { block, label } of external) {
    const id = uniqueNodeId(`external-${label.name}`, takenIds);
    takenIds.add(id);
    externalIds.set(block, id);
    ownerByAddress.set(`${label.type}.${label.name}`, id);
  }
  for (const instance of instances) {
    for (const block of instance.blocks) {
      const label = resourceLabel(block);
      if (label) ownerByAddress.set(`${label.type}.${label.name}`, instance.node.id);
    }
  }

  // What the policy reader takes as a grant is typed below and is not a wire of its own: a policy's resources are not what its holder points at.
  const iam = readIam(blocks, (address) => ownerByAddress.get(address));
  // A resource the policy reader took (a repository policy, an ACL) is a grant, not a component: the wiring passes through it again.
  const provisionalIds = new Set(externalIds.values());
  for (const block of unmapped) {
    if (!iam.consumed.has(block)) continue;
    const label = resourceLabel(block);
    if (label) ownerByAddress.delete(`${label.type}.${label.name}`);
    unmapped.delete(block);
    unfolded.delete(block);
    externalIds.delete(block);
  }
  // A grant that is no node must not have taken an id from a node that stays (`external-app-2` for a topic beside a policy
  // that was also called `app`): no id depends on what else the file declares. The nodes that stay are numbered again, in
  // name order, and what was read under the first numbers is renamed.
  if (externalIds.size < provisionalIds.size) {
    takenIds = new Set([...takenIds].filter((id) => !provisionalIds.has(id)));
    const renamed = new Map<string, string>();
    for (const { block, label } of external) {
      const old = externalIds.get(block);
      if (old === undefined) continue;
      const id = uniqueNodeId(`external-${label.name}`, takenIds);
      takenIds.add(id);
      externalIds.set(block, id);
      ownerByAddress.set(`${label.type}.${label.name}`, id);
      if (id !== old) renamed.set(old, id);
    }
    for (const edge of [...iam.edges, ...iam.self]) {
      edge.source = renamed.get(edge.source) ?? edge.source;
      edge.target = renamed.get(edge.target) ?? edge.target;
    }
  }

  // `local.<name>` is the expression the `locals` block gives it; a reference in one is a reference of whatever reads it.
  const locals = new Map<string, string>();
  for (const block of blocks) {
    if (block.type !== "locals") continue;
    for (const attribute of block.attributes) locals.set(attribute.key, attribute.value);
  }
  /** The components an expression points at: its own references, those of the locals it reads and those of the unmapped resources it passes through. */
  const reached = (expression: string): string[] => {
    const found: string[] = [];
    const doneLocals = new Set<string>();
    const doneThrough = new Set<string>();
    const queue = [expression];
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      for (const address of extractReferences(next)) {
        if (ownerByAddress.has(address)) {
          if (!found.includes(address)) found.push(address);
          continue;
        }
        const through = unknown.get(address);
        if (through && !iam.consumed.has(through) && !doneThrough.has(address)) {
          doneThrough.add(address);
          queue.push(...expressions(through));
        }
      }
      for (const name of extractLocals(next)) {
        const value = locals.get(name);
        if (value !== undefined && !doneLocals.has(name)) {
          doneLocals.add(name);
          queue.push(value);
        }
      }
    }
    return found;
  };

  const edges: ModelEdge[] = [];
  const seen = new Set<string>();
  // Every Google Cloud resource names its project; that is where it lives, not a wire to it.
  const projects = new Set(instances.filter((i) => i.node.kind === "project").map((i) => i.node.id));
  const wire = (source: string, blocksOf: readonly HclBlock[]) => {
    for (const block of blocksOf) {
      for (const expression of expressions(block)) {
        for (const address of reached(expression)) {
          const target = ownerByAddress.get(address);
          if (!target || target === source || projects.has(target)) continue;
          const key = `${source}->${target}`;
          if (seen.has(key)) continue;
          seen.add(key);
          edges.push({ id: edgeIdFor(source, target), source, target, origin: "user" });
        }
      }
    }
  };
  for (const instance of instances) wire(instance.node.id, instance.blocks);
  // A module with no component, or a resource of a type no component is built from, is drawn flagged, and what it is given is still a wire.
  for (const block of [...unreadModules, ...unmapped]) {
    const id = externalIds.get(block);
    if (id) wire(id, [block]);
  }

  /* -- who runs as which identity, and what each identity may reach -- */

  const edgeByPair = new Map(edges.map((e) => [`${e.source}->${e.target}`, e]));
  // Typed edges are added until the model is full: two places are kept for the edge from the internet and for one that says grants were cut.
  let cut = false;
  const typeEdge = (from: string, target: string, access: EdgeAccess, grant: { conditional?: boolean | undefined; unconditional?: EdgeAccess | undefined } = {}) => {
    if (from === target) return;
    const key = `${from}->${target}`;
    const existing = edgeByPair.get(key);
    if (existing) {
      const merged = mergeAccess(existing, { access, ...grant });
      existing.access = merged.access;
      if (merged.conditional) existing.conditional = true;
      else delete existing.conditional;
      if (merged.unconditional) existing.unconditional = merged.unconditional;
      else delete existing.unconditional;
      return;
    }
    if (edges.length >= MAX_MODEL_EDGES - 2) {
      cut = true;
      return;
    }
    const edge: ModelEdge = {
      id: edgeIdFor(from, target),
      source: from,
      target,
      origin: "user",
      access,
      ...(grant.conditional ? { conditional: true } : {}),
      ...(grant.conditional && grant.unconditional ? { unconditional: grant.unconditional } : {}),
    };
    edgeByPair.set(key, edge);
    edges.push(edge);
  };
  const kindOf = new Map(instances.map((i) => [i.node.id, i.node.kind]));
  const profiles = instanceProfileRoles(blocks);
  for (const instance of instances) {
    if (instance.node.kind === "entra-id") continue;
    for (const address of runsAsAddresses(instance.blocks, blocks, profiles)) {
      const identity = ownerByAddress.get(address);
      if (identity && kindOf.get(identity) === "entra-id") typeEdge(instance.node.id, identity, "runs-as");
    }
  }
  // Widest first, so when the model is full what is left out is the least.
  const widest = iam.edges.length + edges.length >= MAX_MODEL_EDGES - 2 ? [...iam.edges].sort((a, b) => ACCESS_RANK[b.access] - ACCESS_RANK[a.access]) : iam.edges;
  for (const edge of widest) typeEdge(edge.source, edge.target, edge.access, edge);
  if (cut && !edgeByPair.has(`${OVERFLOW_PRINCIPAL_ID}->${ANY_RESOURCE_ID}`)) {
    iam.principals.set(OVERFLOW_PRINCIPAL_ID, OVERFLOW_PRINCIPAL_LABEL);
    edges.push({ id: edgeIdFor(OVERFLOW_PRINCIPAL_ID, ANY_RESOURCE_ID), source: OVERFLOW_PRINCIPAL_ID, target: ANY_RESOURCE_ID, origin: "user", access: "unscoped" });
  }
  // A grant on oneself cannot be an edge, so the node carries it: it is a way to widen its own access.
  for (const edge of iam.self) {
    const node = instances.find((i) => i.node.id === edge.source)?.node;
    if (!node || (edge.access !== "admin" && edge.access !== "unscoped")) continue;
    node.selfAccess = edge.access;
    if (edge.conditional) {
      node.selfConditional = true;
      // The unconditional floor only matters where it is itself a path to widen: `admin` under `unscoped`.
      if ((edge.unconditional === "admin" || edge.unconditional === "unscoped") && edge.unconditional !== edge.access) node.selfUnconditional = edge.unconditional;
    }
  }
  const consumedResources = new Set([...iam.consumed].filter((b) => b.type === "resource").map((b) => `${b.labels[0]}.${b.labels[1]}`));
  for (let i = untranslated.length - 1; i >= 0; i--) {
    if (consumedResources.has(untranslated[i] ?? "")) untranslated.splice(i, 1);
  }

  /* -- untranslated modules and data sources stay on the diagram, flagged -- */

  // A data source a translated component reads is part of that component — the
  // account its key policy names, the managed policy its CDN attaches — not a
  // block of its own. One that nothing translated reads stays on the diagram.
  const readByComponents = new Set(
    instances
      .flatMap((i) => i.blocks.flatMap(expressions))
      .flatMap((expression) => [...expression.matchAll(DATA_REFERENCE_RE)].map((m) => `${m[1]}.${m[2]}`)),
  );
  const nodes = instances.map((i) => i.node);
  // An unscoped grant has to end somewhere on the picture: one conceptual node for "any resource".
  if (edges.some((e) => e.target === ANY_RESOURCE_ID)) {
    nodes.push({ id: ANY_RESOURCE_ID, category: "edge", kind: "external", label: "Any resource (*)", flag: null });
  }
  // A grant from a principal the picture does not draw starts at a stand-in for its kind, in fixed words.
  for (const [id, label] of iam.principals) {
    if (edges.some((e) => e.source === id)) nodes.push({ id, category: "edge", kind: "external", label, flag: null });
  }
  // Unmapped data sources go last, in address order, so the ids they take do not depend on where the file declares them.
  const dataBlocks = blocks
    .filter((block) => block.type === "data" && !(isScaffoldResource(block, blocks) || readByComponents.has(block.labels.join(".")) || iam.consumed.has(block)))
    .sort((a, b) => byText(a.labels.join("."), b.labels.join(".")));
  const listed = new Set(unknown.values());
  for (const block of [...blocks.filter((b) => unfolded.has(b) || unreadModules.includes(b)), ...dataBlocks]) {
    const flaggedResource = unfolded.get(block);
    const name = block.labels.at(-1) ?? block.type;
    const id = externalIds.get(block) ?? uniqueNodeId(`external-${name}`, takenIds);
    if (!externalIds.has(block)) takenIds.add(id);
    const kind = flaggedResource ? flaggedResource.kind : block.type;
    nodes.push({
      id,
      category: "edge",
      kind: "external",
      label: `${kind} ${name}`,
      flag: { reason: flaggedResource?.reason ?? `This ${block.type} block was read but its contents cannot be translated.` },
    });
    // What was listed as not translated when it was read is not listed twice.
    if (!listed.has(block)) untranslated.push(`${kind}.${name}`);
  }

  /* ---------------------------------------------------- ingress + assembly -- */

  // The file's own wiring is the topology, and a file with none has none: no edge is guessed.
  // The Internet node is drawn only where it has something to face.
  const entries = entryPoints(nodes, edges);
  const model: InfraModel = { nodes, edges, topology: "manual" };
  if (entries.length > 0) {
    model.nodes = [{ id: "internet", category: "edge", kind: "internet", label: "Internet", flag: null }, ...nodes];
    model.edges = [...entries.map((entry): ModelEdge => ({ id: edgeIdFor("internet", entry), source: "internet", target: entry, origin: "derived" })), ...edges];
  }
  const tooBig = modelSizeProblem(model);
  if (tooBig) return { ok: false, error: tooBig };
  const notDrawn = [...unknown]
    .filter(([, block]) => !externalIds.has(block) && !iam.consumed.has(block))
    .map(([address, block]): NotDrawn => {
      const type = block.labels[0] ?? "";
      const reason = isGlue(type) || serviceOf(type).known ? "read for its wiring only, not as a component of its own" : "the reader does not know this type";
      return { type, address, reason };
    })
    .sort((a, b) => byText(a.address, b.address));
  return { ok: true, model, cloud, notKept, untranslated, notDrawn };
}

/**
 * Where traffic enters: what is built to face the Internet, never an arbitrary component nothing points at.
 * The outermost load balancer, front door or DNS zone (one no other of them points at), else the application tier
 * (apps, containers, functions, sites, machines) that nothing points at, as the derived spine of a generated model hangs it.
 * Another kind, a bucket or a queue or a database, has no Internet edge, and a file with none of these has none.
 */
function entryPoints(nodes: ModelNode[], edges: ModelEdge[]): string[] {
  const roleOf = (n: ModelNode) => kindDefinition(n.kind)?.role;
  const ingress = nodes.filter((n) => roleOf(n) === "ingress");
  const ingressIds = new Set(ingress.map((n) => n.id));
  const outer = ingress.filter((n) => !edges.some((e) => e.target === n.id && e.source !== n.id && ingressIds.has(e.source)));
  const consumed = new Set(edges.map((e) => e.target));
  const front = outer.length > 0 ? outer : ingress;
  const chosen = front.length > 0 ? front : nodes.filter((n) => roleOf(n) === "serving" && !consumed.has(n.id));
  return chosen.map((n) => n.id).sort(byText);
}
