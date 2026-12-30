// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import type { FindingTally, Severity } from "./findings.ts";
import type { AccessBasis, AccessConfidence, GraphDocument, PrincipalKind } from "./schema.ts";
import type { GraphCategory } from "./services.ts";

/** The shape of a picture before it is drawn (see project.ts, which builds it). Types only, so the code that reshapes a view can import them without importing the code that builds one. */

export type { AccessBasis, AccessConfidence, GraphCategory, PrincipalKind };

export type GraphStatus = "unchanged" | "added" | "removed" | "changed" | "context";
/** An edge that stands for several references says `changed` when they did not all change the same way. */
export type EdgeStatus = "unchanged" | "added" | "removed" | "changed";

/** How much of the estate a picture draws: a box per group, a card per service in a group, or a card per resource. */
export const GRAPH_LEVELS = ["overview", "services", "detailed"] as const;
export type GraphLevel = (typeof GRAPH_LEVELS)[number];
/** What a picture is about: everything (`default`), how the estate sits in its networks (`network`), or only identity and security (`security`). */
export const GRAPH_VIEWS = ["default", "network", "security"] as const;
export type GraphViewKind = (typeof GRAPH_VIEWS)[number];
/** What the Network view does with resources that are in no network: `collapse` folds them into one card per service (at the detailed level), `show` draws each, `hide` leaves them out. */
export const UNPLACED_MODES = ["collapse", "show", "hide"] as const;
export type UnplacedMode = (typeof UNPLACED_MODES)[number];
/** The most hops a focus reaches. */
export const MAX_FOCUS_HOPS = 3;

export type FocusOptions = {
  /** A node's id as the picture of the same options has it, or a label (a resource's short ID) that only one node has. */
  node: string;
  /** How many references away from the node to go, from 1 to {@link MAX_FOCUS_HOPS}. Default 1. */
  hops?: number;
};

/**
 * How a reference reads where the Security view knows: a workload that runs as an identity, a resource that a key encrypts, a secret
 * it uses, a security group or WAF that protects it, a role and its policy, a grant. `reference` is every other reference, and every
 * reference in the other views. graph/v1 carries no kind on a reference, so the kind is read off the two resource types.
 *
 * `can-assume`, `can-read` and `can-write` are the other kind of line: access that a producer of the document says (graph/v1's
 * `can_assume`, `can_read` and `can_write` edges), from a principal, or a resource acting as one, to what it may assume, read or write.
 * They are drawn in the Security view only, and carry `basis` and `confidence`.
 */
export const EDGE_KINDS = ["reference", "runs-as", "encrypted-by", "secret", "protected-by", "policy", "member", "grant", "allow", "applied", "can-assume", "can-read", "can-write"] as const;
export type EdgeKind = (typeof EDGE_KINDS)[number];

/** The kinds that are access a document says, not a reference the configuration writes. */
export const ACCESS_EDGE_KINDS = ["can-assume", "can-read", "can-write"] as const satisfies readonly EdgeKind[];
export type AccessEdgeKind = (typeof ACCESS_EDGE_KINDS)[number];
export const isAccessKind = (kind: EdgeKind): kind is AccessEdgeKind => (ACCESS_EDGE_KINDS as readonly string[]).includes(kind);

/** What kind of gateway a network resource is, in the Network view. */
export const GATEWAY_KINDS = ["internet", "nat", "vpn", "transit", "peering", "loadbalancer", "firewall", "endpoint", "interconnect", "bastion", "router"] as const;
export type GatewayKind = (typeof GATEWAY_KINDS)[number];

export type ViewGroup = {
  id: string;
  /** `network` a VPC, VNet or VPC network; `subnet`; `edge` the row of gateways at the edge of a network (or of a scope); `outside` the resources that are in no network. The last four are the Network view only. */
  kind: "scope" | "environment" | "module" | "network" | "subnet" | "edge" | "outside";
  label: string;
  detail?: string;
  parent: string | null;
  status: GraphStatus;
  findings: FindingTally | null;
  /** A `network` or `subnet` box of the Network view stands for a resource: the id it has in the default picture, its type and its service. Its status and findings are the resource's. */
  resource?: { node: string; type: string; service: string };
};

export type ViewNode = {
  id: string;
  group: string;
  /** The resource type, or `module call` for a module's card. For a card that stands for several resources, the type most of them have; `aggregate.types` has them all. */
  type: string;
  label: string;
  /** The cloud service of the type (`aws.rds`, `azure.sql`, `gcp.gke`; see `serviceOf`), `terraform.module` for a module's card, `terraform.group` for a group's summary card. */
  service: string;
  category: GraphCategory;
  region?: string;
  /** The environment of the node's root, when the graph names one. */
  environment?: string;
  status: GraphStatus;
  findings: FindingTally | null;
  /** Present on a card that stands for several resources: which, and how many. */
  aggregate?: ViewAggregate;
  /** The Network view only: this resource is a gateway at the edge of a network, and of what kind. */
  gateway?: GatewayKind;
  /** The Security view only: `subject` is an identity or security resource, `adjacent` one that refers to one or is referred to by one. */
  relation?: "subject" | "adjacent";
  /** A principal card (`type` `principal`, category `identity`, the Security view only): what kind of principal it is. */
  principal?: PrincipalKind;
};

/** What a card of the Overview or Services level stands for, so that a viewer can expand it. */
export type ViewAggregate = {
  level: "overview" | "services";
  /** How many nodes of the detailed picture it stands for. */
  count: number;
  /** Their ids in the detailed picture of the same document and options (`level: "detailed"`, no focus). */
  ids: string[];
  byCategory: Partial<Record<GraphCategory, number>>;
  byStatus: Partial<Record<GraphStatus, number>>;
  /** The resource types among them, the most numerous first. */
  types: { type: string; count: number }[];
  /** References between two of them: not drawn, since both ends are this card. */
  internal: number;
};

export type ViewEdge = {
  from: string;
  to: string;
  status: EdgeStatus;
  /** How many references of the detailed picture the line stands for: 1 unless its ends are cards of the Overview or Services level. */
  count: number;
  /** What the reference means, where the view knows; `reference` for a line that stands for references of different kinds. */
  kind: EdgeKind;
  /** An access line (`can-assume`, `can-read`, `can-write`): the producer's code for the policy, binding or assignment behind it; absent when the line stands for several with different ones. */
  basis?: AccessBasis;
  /** An access line: how it was learned. A line that stands for several is as sure as the least sure of them. */
  confidence?: AccessConfidence;
};

/** What a picture says when {@link GraphView.glueCut} is set. */
export const glueCutNote = (view: { compared: boolean }): string =>
  `Too many references run through hidden glue resources: some are not drawn.${view.compared ? " Added and removed references may be wrong." : ""}`;

export type GraphView = {
  schema: "diagram.graph-view/v3";
  cloud: GraphDocument["cloud"];
  title?: string;
  mode: "full" | "delta";
  level: GraphLevel;
  view: GraphViewKind;
  /** The Network view: how the resources were placed. Every resource is a card still; a reference that the nesting already says (an instance to its subnet) is not drawn and is counted in `contained`. */
  network?: {
    unplaced: UnplacedMode;
    /** Cards in a subnet box, in a network box but in no subnet, in the row of gateways (and edge services) of a network or scope, and in the box of resources that are in no network. */
    inSubnet: number;
    inNetwork: number;
    atEdge: number;
    outside: number;
    /** Resources left out because `unplaced` is `hide`. */
    hidden: number;
    /** References that end at a VPC or a subnet. Each VPC and subnet is a box, not a card, so the nesting says them (an instance to its subnet) or they cannot be drawn as a line (a peering to the other VPC). */
    contained: number;
  };
  /** The Security view: how many cards are identity and security resources, how many sit next to one, how many of the picture were left out, and how many findings sit on those. */
  security?: { subjects: number; adjacent: number; left: number; findingsLeft: number };
  /** Present when the picture was cut to a node and its neighbours: which, how far, and how many cards of the picture it kept. */
  focus?: { node: string; label: string; hops: number; shown: number; of: number };
  /** A base graph was given, so statuses say what changed. */
  compared: boolean;
  groups: ViewGroup[];
  nodes: ViewNode[];
  edges: ViewEdge[];
  hidden: { count: number; types: { type: string; count: number }[] };
  /** Present when a document asks for more lines through hidden glue resources than are drawn: some are missing. */
  glueCut?: boolean;
  /** Counts of what changed between base and head, with glue left out. */
  changes?: { nodesAdded: number; nodesRemoved: number; nodesChanged: number; edgesAdded: number; edgesRemoved: number };
  /** Present when the picture was cut to its first `maxNodes` cards: how many cards and references were left out. */
  cut?: { maxNodes: number; nodes: number; edges: number };
  /** How many findings were given, how many found nothing to attach to, and how many of each severity were placed. */
  findings?: { total: number; unplaced: number; bySeverity: Partial<Record<Severity, number>> };
};
