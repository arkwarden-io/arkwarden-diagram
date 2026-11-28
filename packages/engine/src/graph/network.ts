// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import { mergeTallies } from "./findings.ts";
import type { GraphDocument } from "./schema.ts";
import type { GatewayKind, GraphCategory, GraphView, UnplacedMode, ViewEdge, ViewGroup, ViewNode } from "./view.ts";

/**
 * The Network view: the estate as it sits in its networks. An account (or subscription, or project) holds its VPCs
 * (VNets, VPC networks), a VPC holds its subnets, and a subnet holds the resources placed in it.
 *
 * graph/v1 has no attribute values, so nothing here is read from a resource's configuration. Placement is inferred from
 * the resource types and the references the graph does have:
 *
 * - A subnet belongs to the VPC it refers to (or is referred to by). A VPC and a subnet are boxes, not cards.
 * - A resource that refers to exactly one subnet is placed in that subnet; one that refers to several subnets, or to a VPC
 *   and no subnet, is placed in the VPC (several subnets of different VPCs: the first VPC in the picture's order).
 * - A resource also takes its placement from the *carriers* it refers to (a network interface, a security group, a route
 *   table, an elastic IP, a database subnet group: the network resources that hold a subnet or a VPC for others), one step
 *   and no further, so an instance is in the subnet of its network interface and a function in the VPC of its security
 *   group, while an IAM role of that instance is not placed anywhere. It likewise takes the placement of a gateway of the
 *   same service (a listener is in the VPC of its load balancer), and a gateway that of another gateway (a Cloud NAT is in the
 *   VPC of its Cloud Router).
 * - Gateways (internet, NAT, VPN, transit, peering, load balancers, firewalls, private endpoints) are drawn in a row at the
 *   edge of their VPC box, or of the account's box when they are in no VPC. A network resource that is in no VPC (a DNS zone, a
 *   CDN, a global load balancer) is in that row too.
 * - Every other resource is in no network: the box "Not in a network", or hidden (see {@link UnplacedMode}).
 *
 * A reference that ends at a VPC or a subnet (an instance to its subnet, a subnet to its VPC, a gateway to its VPC) is not a line:
 * the nesting says it, and `network.contained` counts it. Every other resource is one card, with the id it has in the default picture.
 */

type TypeRole = { role: "vpc" | "subnet" | "carrier" } | { role: "gateway"; gateway: GatewayKind };

type Row = readonly [role: "vpc" | "subnet" | "gateway" | "carrier", gateway: GatewayKind | "", types: readonly string[]];

const AWS: readonly Row[] = [
  ["vpc", "", ["aws_vpc", "aws_default_vpc"]],
  ["subnet", "", ["aws_subnet", "aws_default_subnet"]],
  ["gateway", "internet", ["aws_internet_gateway", "aws_egress_only_internet_gateway"]],
  ["gateway", "nat", ["aws_nat_gateway"]],
  ["gateway", "vpn", ["aws_vpn_gateway", "aws_vpn_connection", "aws_customer_gateway", "aws_ec2_client_vpn_endpoint"]],
  ["gateway", "transit", ["aws_ec2_transit_gateway"]],
  ["gateway", "peering", ["aws_vpc_peering_connection"]],
  ["gateway", "loadbalancer", ["aws_lb", "aws_alb", "aws_elb"]],
  ["gateway", "firewall", ["aws_networkfirewall_firewall"]],
  ["gateway", "endpoint", ["aws_vpc_endpoint"]],
  ["gateway", "interconnect", ["aws_dx_gateway", "aws_dx_connection"]],
  ["carrier", "", ["aws_security_group", "aws_default_security_group", "aws_network_interface", "aws_route_table", "aws_default_route_table", "aws_network_acl", "aws_default_network_acl", "aws_eip"]],
];

const AZURE: readonly Row[] = [
  ["vpc", "", ["azurerm_virtual_network"]],
  ["subnet", "", ["azurerm_subnet"]],
  ["gateway", "nat", ["azurerm_nat_gateway"]],
  ["gateway", "vpn", ["azurerm_virtual_network_gateway", "azurerm_vpn_gateway", "azurerm_local_network_gateway", "azurerm_point_to_site_vpn_gateway"]],
  ["gateway", "transit", ["azurerm_virtual_hub", "azurerm_virtual_wan"]],
  ["gateway", "peering", ["azurerm_virtual_network_peering"]],
  ["gateway", "loadbalancer", ["azurerm_lb", "azurerm_application_gateway"]],
  ["gateway", "firewall", ["azurerm_firewall"]],
  ["gateway", "endpoint", ["azurerm_private_endpoint", "azurerm_private_link_service"]],
  ["gateway", "interconnect", ["azurerm_express_route_circuit", "azurerm_express_route_gateway"]],
  ["gateway", "bastion", ["azurerm_bastion_host"]],
  ["carrier", "", ["azurerm_network_interface", "azurerm_network_security_group", "azurerm_application_security_group", "azurerm_route_table", "azurerm_public_ip", "azurerm_public_ip_prefix"]],
];

const GCP: readonly Row[] = [
  ["vpc", "", ["google_compute_network"]],
  ["subnet", "", ["google_compute_subnetwork"]],
  ["gateway", "nat", ["google_compute_router_nat"]],
  ["gateway", "router", ["google_compute_router"]],
  ["gateway", "vpn", ["google_compute_vpn_gateway", "google_compute_ha_vpn_gateway", "google_compute_vpn_tunnel", "google_compute_external_vpn_gateway"]],
  ["gateway", "interconnect", ["google_compute_interconnect_attachment"]],
  ["gateway", "transit", ["google_network_connectivity_hub"]],
  ["gateway", "peering", ["google_compute_network_peering"]],
  ["gateway", "loadbalancer", ["google_compute_forwarding_rule", "google_compute_global_forwarding_rule"]],
  ["gateway", "endpoint", ["google_vpc_access_connector", "google_service_networking_connection", "google_compute_service_attachment"]],
  ["carrier", "", ["google_compute_firewall", "google_compute_firewall_policy", "google_compute_route", "google_compute_address"]],
];

const ROLES = new Map<string, TypeRole>();
for (const [role, gateway, types] of [...AWS, ...AZURE, ...GCP]) {
  for (const type of types) ROLES.set(type, gateway === "" ? { role: role as "vpc" | "subnet" | "carrier" } : { role: "gateway", gateway });
}

/**
 * What a resource type is to a network: a VPC, a subnet, a gateway of some kind, or a carrier (a type that holds a subnet or a
 * VPC for the resources that refer to it), or undefined for any other type. The table is the engine's own, one list per cloud,
 * by exact type.
 */
export function networkRoleOf(type: string): TypeRole | undefined {
  const known = ROLES.get(type);
  if (known !== undefined) return known;
  // A subnet group (a database's, a cache's, a cluster's) holds subnets for the service that refers to it.
  return type.endsWith("_subnet_group") ? { role: "carrier" } : undefined;
}

/** One resource, as placement sees it. `order` is its place in the picture, so that a tie is decided the same way every time. */
export type PlaceItem = { key: string; account: string; type: string; service: string; category: GraphCategory; order: number };

/** Where a resource sits: the VPC and subnet it was placed in, by the key of the resource that is that VPC or subnet. */
export type Placement = { vpc?: string; subnet?: string };

/**
 * The placement of every resource (see the module comment for the rules). A reference counts in either direction, and only
 * between resources of one account.
 */
export function inferPlacement(items: readonly PlaceItem[], edges: readonly { from: string; to: string }[]): Map<string, Placement> {
  const byKey = new Map(items.map((item) => [item.key, item]));
  const role = (key: string) => {
    const item = byKey.get(key);
    return item === undefined ? undefined : networkRoleOf(item.type);
  };
  const near = new Map<string, Set<string>>();
  for (const edge of edges) {
    const [a, b] = [byKey.get(edge.from), byKey.get(edge.to)];
    if (a === undefined || b === undefined || a.account !== b.account || a.key === b.key) continue;
    near.set(a.key, (near.get(a.key) ?? new Set()).add(b.key));
    near.set(b.key, (near.get(b.key) ?? new Set()).add(a.key));
  }
  const order = (key: string) => byKey.get(key)?.order ?? 0;
  const first = (keys: Iterable<string>): string | undefined => [...keys].sort((a, b) => order(a) - order(b))[0];

  // A subnet's VPC: the VPC it refers to, or is referred to by.
  const vpcOfSubnet = new Map<string, string>();
  for (const item of items) {
    if (role(item.key)?.role !== "subnet") continue;
    const vpc = first([...(near.get(item.key) ?? [])].filter((k) => role(k)?.role === "vpc"));
    if (vpc !== undefined) vpcOfSubnet.set(item.key, vpc);
  }

  /** The subnets and VPCs a resource refers to itself. */
  const direct = new Map<string, { subnets: Set<string>; vpcs: Set<string> }>();
  for (const item of items) {
    const r = role(item.key)?.role;
    if (r === "vpc" || r === "subnet") continue;
    const own = { subnets: new Set<string>(), vpcs: new Set<string>() };
    for (const other of near.get(item.key) ?? []) {
      const kind = role(other)?.role;
      if (kind === "subnet") own.subnets.add(other);
      else if (kind === "vpc") own.vpcs.add(other);
    }
    direct.set(item.key, own);
  }

  const placed = new Map<string, Placement>();
  for (const item of items) {
    const r = role(item.key)?.role;
    if (r === "vpc") {
      placed.set(item.key, { vpc: item.key });
      continue;
    }
    if (r === "subnet") {
      const vpc = vpcOfSubnet.get(item.key);
      placed.set(item.key, { subnet: item.key, ...(vpc !== undefined && { vpc }) });
      continue;
    }
    const subnets = new Set(direct.get(item.key)?.subnets);
    const vpcs = new Set(direct.get(item.key)?.vpcs);
    // One step through a carrier, or a gateway of its own service.
    for (const other of near.get(item.key) ?? []) {
      const kind = role(other);
      const same = byKey.get(other)?.service === item.service || role(item.key)?.role === "gateway";
      if (!(kind?.role === "carrier" || (kind?.role === "gateway" && same))) continue;
      for (const s of direct.get(other)?.subnets ?? []) subnets.add(s);
      for (const v of direct.get(other)?.vpcs ?? []) vpcs.add(v);
    }
    for (const s of subnets) {
      const vpc = vpcOfSubnet.get(s);
      if (vpc !== undefined) vpcs.add(vpc);
    }
    const only = subnets.size === 1 ? first(subnets) : undefined;
    if (only !== undefined) {
      const vpc = vpcOfSubnet.get(only);
      placed.set(item.key, { subnet: only, ...(vpc !== undefined && { vpc }) });
    } else {
      const vpc = first(vpcs);
      placed.set(item.key, vpc === undefined ? {} : { vpc });
    }
  }
  return placed;
}

const VPC_WORD = { aws: "VPC", azure: "VNet", google: "VPC network" } as const;

/**
 * Network resources of these services are drawn in the row at the edge of an account when they are in no network: they are what
 * a network faces (DNS, a CDN, an API front door, a load balancer), not something inside one. Any other resource that is in no
 * network is in the box of those that are not.
 */
const EDGE_SERVICES: ReadonlySet<string> = new Set([
  "aws.cloudfront", "aws.route53", "aws.route53resolver", "aws.globalaccelerator", "aws.apigateway", "aws.elb",
  "azure.frontdoor", "azure.dns", "azure.privatedns", "azure.trafficmanager", "azure.apim", "azure.lb", "azure.appgateway",
  "gcp.dns", "gcp.cdn", "gcp.apigateway", "gcp.loadbalancing",
]);

/** Whether a resource that is placed in no VPC is drawn in its account's row at the edge: a gateway, or an edge service. */
const atScopeEdge = (n: ViewNode): boolean => networkRoleOf(n.type)?.role === "gateway" || EDGE_SERVICES.has(n.service);

/**
 * The picture of `view` as networks: its scopes kept, its environment and module boxes dropped (a card still says its
 * environment), and new boxes for each VPC and each subnet (a box, not a card: it carries the resource's status and findings and says
 * which resource it is in `resource`), the row of gateways of a network or an account, and the resources that are in no network.
 * `placement` is by node id. The other nodes keep their ids, order and statuses; a reference that ends at a VPC or a subnet is not a
 * line (see `network.contained`).
 */
export function networkView(view: GraphView, cloud: GraphDocument["cloud"], placement: ReadonlyMap<string, Placement>, unplaced: UnplacedMode): GraphView {
  const parentOf = new Map(view.groups.map((g) => [g.id, g.parent]));
  const kindOf = new Map(view.groups.map((g) => [g.id, g.kind]));
  const scopeOf = (group: string): string | undefined => {
    for (let id: string | null | undefined = group; id !== null && id !== undefined; id = parentOf.get(id)) {
      if (kindOf.get(id) === "scope") return id;
    }
    return undefined;
  };
  const scopes = view.groups.filter((g) => g.kind === "scope");
  const below = new Map(scopes.map((s) => [s.id, view.groups.filter((g) => g.kind !== "scope" && scopeOf(g.id) === s.id)]));
  const keptScopes: ViewGroup[] = scopes.map((s) => ({ ...s, findings: mergeTallies([s, ...(below.get(s.id) ?? [])].map((g) => g.findings)) }));

  const roleOf = (n: ViewNode) => networkRoleOf(n.type);
  const boxes = new Set(view.nodes.filter((n) => roleOf(n)?.role === "vpc" || roleOf(n)?.role === "subnet").map((n) => n.id));

  const groups: ViewGroup[] = [...keptScopes];
  let next = groups.length;
  const make = (kind: ViewGroup["kind"], label: string, parent: string, extra: Partial<ViewGroup> = {}): string => {
    const id = `g${next++}`;
    groups.push({ id, kind, label, parent, status: "unchanged", findings: null, ...extra });
    return id;
  };
  /** A box that stands for a VPC or a subnet: its status and findings are the resource's. */
  const boxFor = (n: ViewNode, kind: "network" | "subnet", parent: string): string =>
    make(kind, kind === "network" ? `${VPC_WORD[cloud]} ${n.label}` : `subnet ${n.label}`, parent, {
      ...(n.environment !== undefined && { detail: n.environment }),
      status: n.status === "context" ? "unchanged" : n.status,
      findings: n.findings,
      resource: { node: n.id, type: n.type, service: n.service },
    });

  const home = new Map<string, string>();
  const network: NonNullable<GraphView["network"]> = { unplaced, inSubnet: 0, inNetwork: 0, atEdge: 0, outside: 0, hidden: 0, contained: 0 };
  const dropped = new Set<string>();

  // Per scope, in the picture's order: the row at its edge, its VPCs with their subnets and what is in each, and what is in no network.
  for (const scope of scopes) {
    const mine = view.nodes.filter((n) => scopeOf(n.group) === scope.id);
    const vpcs = mine.filter((n) => roleOf(n)?.role === "vpc");
    const subnets = mine.filter((n) => roleOf(n)?.role === "subnet");
    const members = mine.filter((n) => !boxes.has(n.id));
    const inVpc = (n: ViewNode) => {
      const vpc = placement.get(n.id)?.vpc;
      return vpc !== undefined && vpcs.some((v) => v.id === vpc) ? vpc : undefined;
    };

    const scopeEdge = members.some((n) => inVpc(n) === undefined && atScopeEdge(n)) ? make("edge", "Network edge", scope.id) : undefined;
    const vpcGroup = new Map(vpcs.map((v) => [v.id, boxFor(v, "network", scope.id)]));
    const subnetGroup = new Map(
      subnets.map((s) => {
        const vpc = inVpc(s);
        return [s.id, boxFor(s, "subnet", (vpc === undefined ? undefined : vpcGroup.get(vpc)) ?? scope.id)] as const;
      }),
    );
    const vpcEdge = new Map<string, string>();
    let outside: string | undefined;
    for (const n of members) {
      const p = placement.get(n.id) ?? {};
      const vpc = inVpc(n);
      const subnet = p.subnet !== undefined ? subnetGroup.get(p.subnet) : undefined;
      if (roleOf(n)?.role === "gateway" && vpc !== undefined) {
        let row = vpcEdge.get(vpc);
        if (row === undefined) {
          row = make("edge", "Gateways", vpcGroup.get(vpc) as string);
          vpcEdge.set(vpc, row);
        }
        home.set(n.id, row);
        network.atEdge++;
      } else if (roleOf(n)?.role !== "gateway" && subnet !== undefined) {
        home.set(n.id, subnet);
        network.inSubnet++;
      } else if (roleOf(n)?.role !== "gateway" && vpc !== undefined) {
        home.set(n.id, vpcGroup.get(vpc) as string);
        network.inNetwork++;
      } else if (scopeEdge !== undefined && atScopeEdge(n)) {
        home.set(n.id, scopeEdge);
        network.atEdge++;
      } else if (unplaced === "hide") {
        dropped.add(n.id);
        network.hidden++;
      } else {
        outside ??= make("outside", "Not in a network", scope.id);
        home.set(n.id, outside);
        network.outside++;
      }
    }
  }

  const nodes: ViewNode[] = view.nodes
    .filter((n) => !boxes.has(n.id) && !dropped.has(n.id))
    .map((n) => {
      const r = roleOf(n);
      return { ...n, group: home.get(n.id) ?? n.group, ...(r?.role === "gateway" && { gateway: r.gateway }) };
    });
  const edges: ViewEdge[] = view.edges.filter((e) => {
    if (dropped.has(e.from) || dropped.has(e.to)) return false;
    if (boxes.has(e.from) || boxes.has(e.to)) {
      network.contained++;
      return false;
    }
    return true;
  });
  return { ...view, view: "network", groups, nodes, edges, network };
}
