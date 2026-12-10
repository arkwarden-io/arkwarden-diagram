// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import { edgeKindOf } from "./edge-kinds.ts";
import { restrict } from "./levels.ts";
import { type GraphView, isAccessKind, type ViewNode } from "./view.ts";

/**
 * The Security view: only the identity and security resources of the picture, and the resources one reference away from
 * them (in either direction), so that "what does this role reach" and "what is behind this security group" can be read.
 *
 * A resource is a *subject* when its service is in the table's `identity` category (IAM, roles and policies, managed identities,
 * service accounts, Key Vault, KMS, Secrets Manager, WAF, Cloud Armor, Entra ID, and the clouds' security services), or it is
 * one of the network security types the table files under networking: a security group, a network security group, a firewall
 * rule or policy, a network firewall. The others are *adjacent* when a reference joins them to a subject. Only the references
 * that touch a subject are drawn. A module call's card is neither.
 *
 * graph/v1 gives a kind only to an access edge, so a reference is named from the types at its two ends (see `edgeKindOf` in `edge-kinds.ts`), and
 * a reference that names nothing stays a plain `reference`. Where a glue resource that joins two others (a policy attachment, a
 * security group association) was folded away, `normalize.ts` has already drawn its two sides to each other with the kind of the glue.
 *
 * A document that says who can reach what adds principal cards and access lines (`can-assume`, `can-read`, `can-write`; only this view
 * has them). A principal is a subject, and is drawn only when an access line ends at it. Both ends of an access line are drawn, whatever they
 * are: a resource that acts as a principal and the resource it reaches are not identity resources, so they are the cards next to one.
 */

/** Security types that the service table files with the network, not with identity. */
const SECURITY_TYPES: readonly string[] = [
  "aws_security_group",
  "aws_default_security_group",
  "aws_security_group_rule",
  "aws_vpc_security_group_",
  "aws_networkfirewall_",
  "aws_network_acl",
  "aws_default_network_acl",
  "azurerm_network_security_group",
  "azurerm_network_security_rule",
  "azurerm_application_security_group",
  "azurerm_firewall",
  "azurerm_web_application_firewall_policy",
  "azurerm_frontdoor_firewall_policy",
  "azurerm_cdn_frontdoor_firewall_policy",
  "google_compute_firewall",
  "google_compute_region_security_policy",
  "google_compute_security_policy",
  "google_compute_ssl_policy",
];

/** Whether a resource type is an identity or security resource. */
function isSecurityNode(node: Pick<ViewNode, "type" | "category">): boolean {
  if (node.type === "module call") return false;
  return node.category === "identity" || SECURITY_TYPES.some((t) => node.type.startsWith(t));
}

/** The picture of `view` as identity and security resources and their neighbours; `relation` says which is which. */
export function securityView(view: GraphView): GraphView {
  const subjects = new Set(view.nodes.filter(isSecurityNode).map((n) => n.id));
  const adjacent = new Set<string>();
  const card = new Set(view.nodes.filter((n) => n.type !== "module call").map((n) => n.id));
  for (const edge of view.edges) {
    if (subjects.has(edge.from) && !subjects.has(edge.to) && card.has(edge.to)) adjacent.add(edge.to);
    if (subjects.has(edge.to) && !subjects.has(edge.from) && card.has(edge.from)) adjacent.add(edge.from);
    if (isAccessKind(edge.kind)) {
      for (const end of [edge.from, edge.to]) if (!subjects.has(end) && card.has(end)) adjacent.add(end);
    }
  }
  const keep = new Set([...subjects, ...adjacent]);
  const types = new Map(view.nodes.map((n) => [n.id, n.type]));
  const edges = view.edges
    .filter((e) => keep.has(e.from) && keep.has(e.to) && (subjects.has(e.from) || subjects.has(e.to) || isAccessKind(e.kind)))
    .map((e) => (e.kind === "reference" ? { ...e, kind: edgeKindOf(types.get(e.from) ?? "", types.get(e.to) ?? "") } : e));
  // A principal that no line ends at has nothing to say.
  const reached = new Set(edges.flatMap((e) => [e.from, e.to]));
  const principals = new Set(view.nodes.filter((n) => n.principal !== undefined).map((n) => n.id));
  for (const id of principals) if (!reached.has(id)) keep.delete(id);
  for (const id of subjects) if (!keep.has(id)) subjects.delete(id);
  const kept = restrict(view, keep);
  const dropped = view.nodes.filter((n) => !keep.has(n.id) && !principals.has(n.id));
  return {
    ...view,
    view: "security",
    groups: kept.groups,
    nodes: kept.nodes.map((n) => ({ ...n, relation: subjects.has(n.id) ? ("subject" as const) : ("adjacent" as const) })),
    edges,
    security: {
      subjects: subjects.size,
      adjacent: adjacent.size,
      left: dropped.length,
      findingsLeft: dropped.reduce((sum, n) => sum + (n.findings?.count ?? 0), 0),
    },
  };
}
