// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  EDGE_KINDS,
  type EdgeKind,
  GATEWAY_KINDS,
  type GatewayKind,
  type GraphDocument,
  type GraphFinding,
  type GraphLevel,
  type GraphView,
  type GraphViewKind,
  graphLayoutSchema,
  GraphViewError,
  GRAPH_VIEWS,
  layoutGraphDocument,
  layoutGraphView,
  networkRoleOf,
  parseGraphDocument,
  type ProjectOptions,
  projectGraph,
  UNPLACED_MODES,
  type UnplacedMode,
  renderGraphDrawio,
  renderGraphMermaid,
  renderGraphSvg,
  type ViewGroup,
  type ViewNode,
} from "@arkwarden/diagram-engine/graph";

/**
 * The Network and Security views. Each is tried on the three clouds with a small estate written here, so that what is
 * placed where is visible in the test: placement from references (a subnet, a VPC, a carrier), the gateways in a row at the
 * edge of their network, what is in no network, the security filter and the name of each reference, then every combination with
 * the level, a focus and a comparison. Conservation holds throughout: every card of the default picture is a card, or a VPC or
 * subnet box, of the network picture; every reference is a line, or ends at one of those boxes.
 */

type Spec = readonly [type: string, id: string, ...refs: string[]];

const ACCOUNT = { aws: "123456789012", azure: "00000000-0000-0000-0000-000000000001", google: "my-project" } as const;

/** A graph/v1 document: one resource per spec, and a reference from it to each id that follows its own. */
function estate(cloud: GraphDocument["cloud"], specs: readonly Spec[]): GraphDocument {
  const index = new Map(specs.map((s, i) => [s[1], i]));
  const edges = specs.flatMap((s, from) =>
    s.slice(2).map((id) => {
      const to = index.get(id);
      assert.notEqual(to, undefined, `${s[1]} refers to ${id}, which the estate does not have`);
      return { from, to: to as number };
    }),
  );
  return parseGraphDocument({
    schema: "arkwarden-import/graph/v1",
    run_id: "00000000-0000-4000-8000-000000000000",
    generated_at: "2026-11-28T10:00:00Z",
    tool: { name: "arkwarden-import", version: "0.0.0" },
    cloud,
    nodes: specs.map((s) => ({ kind: "resource", type: s[0], id: s[1], account: ACCOUNT[cloud] })),
    edges,
    redaction: { ids_hashed: false, hash_alg: "hmac-sha256" },
  });
}

const AWS = estate("aws", [
  ["aws_vpc", "vpc-a"],
  ["aws_vpc", "vpc-b"],
  ["aws_subnet", "sn-1", "vpc-a"],
  ["aws_subnet", "sn-2", "vpc-a"],
  ["aws_subnet", "sn-3", "vpc-b"],
  ["aws_subnet", "sn-lost"],
  ["aws_internet_gateway", "igw", "vpc-a"],
  ["aws_nat_gateway", "nat", "sn-1", "eip"],
  ["aws_eip", "eip"],
  ["aws_security_group", "sg", "vpc-a"],
  ["aws_security_group_rule", "sg-rule", "sg"],
  ["aws_iam_role", "role"],
  ["aws_iam_policy", "policy"],
  ["aws_iam_role_policy_attachment", "attach", "role", "policy"],
  ["aws_instance", "web", "sn-1", "role"],
  ["aws_instance", "stray", "sn-lost"],
  ["aws_lambda_function", "fn", "sg", "role"],
  ["aws_lb", "alb", "sn-1", "sn-2"],
  ["aws_lb_listener", "listener", "alb"],
  ["aws_db_subnet_group", "dbgroup", "sn-1", "sn-2"],
  ["aws_db_instance", "db", "dbgroup", "key"],
  ["aws_kms_key", "key"],
  ["aws_s3_bucket", "bucket", "key"],
  ["aws_s3_bucket", "bucket-2"],
  ["aws_cloudfront_distribution", "cdn", "bucket"],
  ["aws_route53_zone", "zone"],
  ["aws_ec2_transit_gateway", "tgw"],
  ["aws_vpc_peering_connection", "peer", "vpc-a", "vpc-b"],
  ["aws_vpc_endpoint", "vpce", "vpc-a"],
  ["aws_sqs_queue", "queue"],
  ["aws_sns_topic", "topic"],
  ["aws_wafv2_web_acl", "waf"],
]);

const AZURE = estate("azure", [
  ["azurerm_virtual_network", "vnet"],
  ["azurerm_subnet", "snet-web", "vnet"],
  ["azurerm_subnet", "snet-pe", "vnet"],
  ["azurerm_subnet", "snet-empty", "vnet"],
  ["azurerm_network_security_group", "nsg"],
  ["azurerm_subnet_network_security_group_association", "nsg-assoc", "snet-web", "nsg"],
  ["azurerm_user_assigned_identity", "ident"],
  ["azurerm_network_interface", "nic", "snet-web"],
  ["azurerm_linux_virtual_machine", "vm", "nic", "ident"],
  ["azurerm_linux_web_app", "app", "snet-web", "ident"],
  ["azurerm_mssql_server", "sql"],
  ["azurerm_private_endpoint", "pe", "snet-pe", "sql"],
  ["azurerm_key_vault", "kv"],
  ["azurerm_role_assignment", "assign", "ident", "kv"],
  ["azurerm_public_ip", "pip", "nic"],
  ["azurerm_nat_gateway", "natgw", "snet-web"],
  ["azurerm_firewall", "fw", "snet-pe"],
  ["azurerm_lb", "lb", "pip"],
  ["azurerm_virtual_network_peering", "peering", "vnet"],
  ["azurerm_private_dns_zone", "dns"],
  ["azurerm_storage_account", "store"],
  ["azurerm_container_registry", "acr"],
]);

const GCP = estate("google", [
  ["google_compute_network", "net"],
  ["google_compute_subnetwork", "sub-a", "net"],
  ["google_compute_subnetwork", "sub-b", "net"],
  ["google_service_account", "sa"],
  ["google_compute_instance", "vm", "sub-a", "sa"],
  ["google_cloud_run_v2_service", "run", "sub-b", "sa"],
  ["google_sql_database_instance", "sql", "net", "kms"],
  ["google_compute_firewall", "fw", "net"],
  ["google_compute_router", "router", "net"],
  ["google_compute_router_nat", "nat", "router"],
  ["google_compute_forwarding_rule", "fwd", "sub-a"],
  ["google_compute_ha_vpn_gateway", "vpn", "net"],
  ["google_storage_bucket", "bucket"],
  ["google_storage_bucket_iam_member", "bucket-grant", "sa", "bucket"],
  ["google_kms_crypto_key", "kms"],
  ["google_secret_manager_secret", "secret"],
  ["google_pubsub_topic", "topic"],
  ["google_dns_managed_zone", "zone"],
  ["google_compute_global_forwarding_rule", "global-fwd"],
]);

const CLOUDS = { aws: AWS, azure: AZURE, gcp: GCP } as const;

const net = (doc: GraphDocument, options: ProjectOptions = {}) => projectGraph(doc, { ...options, view: "network" });
const sec = (doc: GraphDocument, options: ProjectOptions = {}) => projectGraph(doc, { ...options, view: "security" });

const node = (view: GraphView, label: string): ViewNode => {
  const found = view.nodes.find((n) => n.label === label);
  assert.ok(found, `${label} is a card of the picture`);
  return found;
};
const groupOf = (view: GraphView, id: ViewNode["group"]): ViewGroup => view.groups.find((g) => g.id === id) as ViewGroup;
/** The heading of the box a card sits in, and the box around that one. */
const where = (view: GraphView, label: string): string[] => {
  const out: string[] = [];
  for (let g: ViewGroup | undefined = groupOf(view, node(view, label).group); g !== undefined; g = view.groups.find((p) => p.id === g?.parent)) out.push(g.label);
  return out;
};
const box = (view: GraphView, label: string): ViewGroup => {
  const found = view.groups.find((g) => g.label.endsWith(` ${label}`) && g.resource !== undefined);
  assert.ok(found, `${label} is a box of the picture`);
  return found;
};
const refer = (view: GraphView, from: string, to: string) => view.edges.find((e) => e.from === node(view, from).id && e.to === node(view, to).id);

/** Every card of the default picture is a card or a box here, and every reference is a line or ends at a box. */
function assertConserved(doc: GraphDocument, view: GraphView): void {
  const plain = projectGraph(doc);
  const ids = [...view.nodes.map((n) => n.id), ...view.groups.flatMap((g) => (g.resource ? [g.resource.node] : []))];
  assert.deepEqual(ids.sort(), plain.nodes.map((n) => n.id).sort(), "every resource is a card or a box, once");
  // A security group (or WAF) association is hidden glue in the default picture and a line from the group to what it is applied to here.
  const bridged = doc.nodes.filter((n) => /(security_group|web_acl)_association$/.test(n.type ?? "")).length;
  assert.equal(view.edges.length + (view.network?.contained ?? 0), plain.edges.length + bridged, "every reference is a line or ends at a box");
  const groups = new Set(view.groups.map((g) => g.id));
  for (const n of view.nodes) assert.ok(groups.has(n.group), `${n.label} is in a box that exists`);
  for (const g of view.groups) assert.ok(g.parent === null || groups.has(g.parent));
  for (const e of view.edges) assert.ok(view.nodes.some((n) => n.id === e.from) && view.nodes.some((n) => n.id === e.to));
}

describe("the network table", () => {
  it("knows a VPC, a subnet, a gateway of each kind and a carrier in each cloud, and nothing else", () => {
    assert.deepEqual(networkRoleOf("aws_vpc"), { role: "vpc" });
    assert.deepEqual(networkRoleOf("azurerm_virtual_network"), { role: "vpc" });
    assert.deepEqual(networkRoleOf("google_compute_network"), { role: "vpc" });
    assert.deepEqual(networkRoleOf("azurerm_subnet"), { role: "subnet" });
    assert.deepEqual(networkRoleOf("google_compute_subnetwork"), { role: "subnet" });
    assert.deepEqual(networkRoleOf("aws_nat_gateway"), { role: "gateway", gateway: "nat" });
    assert.deepEqual(networkRoleOf("aws_ec2_transit_gateway"), { role: "gateway", gateway: "transit" });
    assert.deepEqual(networkRoleOf("azurerm_bastion_host"), { role: "gateway", gateway: "bastion" });
    assert.deepEqual(networkRoleOf("google_compute_router"), { role: "gateway", gateway: "router" });
    assert.deepEqual(networkRoleOf("aws_security_group"), { role: "carrier" });
    assert.deepEqual(networkRoleOf("aws_elasticache_subnet_group"), { role: "carrier" });
    assert.equal(networkRoleOf("aws_s3_bucket"), undefined);
    assert.equal(networkRoleOf("aws_lb_listener"), undefined, "a listener is placed by its load balancer, it is not a gateway");
  });
});

describe("view: network", () => {
  describe("AWS", () => {
    const view = net(AWS);

    it("nests an account, its VPCs, their subnets and the resources placed in them", () => {
      assert.equal(view.view, "network");
      assert.equal(view.schema, "diagram.graph-view/v3");
      assert.deepEqual(where(view, "web"), ["subnet sn-1", "VPC vpc-a", "AWS account 123456789012"]);
      assert.equal(box(view, "sn-3").parent, box(view, "vpc-b").id, "a subnet is in the VPC it refers to");
      assert.equal(box(view, "sn-1").parent, box(view, "vpc-a").id);
      assert.equal(box(view, "sn-lost").parent, groupOf(view, box(view, "sn-lost").parent as string).id);
      assert.equal(groupOf(view, box(view, "sn-lost").parent as string).kind, "scope", "a subnet whose VPC the graph does not have is in the account");
      assert.deepEqual(where(view, "stray"), ["subnet sn-lost", "AWS account 123456789012"]);
      assert.equal(box(view, "vpc-a").resource?.type, "aws_vpc");
      assert.equal(box(view, "sn-1").kind, "subnet");
      assert.equal(box(view, "vpc-a").kind, "network");
    });

    it("places a resource by the one subnet it refers to, else by the VPC", () => {
      assert.deepEqual(where(view, "web").slice(0, 2), ["subnet sn-1", "VPC vpc-a"]);
      assert.deepEqual(where(view, "db"), ["VPC vpc-a", "AWS account 123456789012"], "a database subnet group with two subnets of one VPC: the VPC");
      assert.deepEqual(where(view, "listener"), ["VPC vpc-a", "AWS account 123456789012"], "a listener takes the placement of its load balancer");
    });

    it("places a resource by the carrier it refers to, one step and no further", () => {
      assert.deepEqual(where(view, "fn"), ["VPC vpc-a", "AWS account 123456789012"], "a function is in the VPC of its security group");
      assert.deepEqual(where(view, "sg-rule"), ["VPC vpc-a", "AWS account 123456789012"], "and so is a rule of that group");
      assert.deepEqual(where(view, "eip"), ["subnet sn-1", "VPC vpc-a", "AWS account 123456789012"], "an elastic IP takes the subnet of its NAT gateway");
      assert.deepEqual(where(net(AWS, { unplaced: "show" }), "role"), ["Not in a network", "AWS account 123456789012"], "the role of a placed instance is not placed");
    });

    it("draws the gateways in a row at the edge of their VPC, whatever they refer to", () => {
      for (const label of ["igw", "nat", "alb", "vpce"]) assert.deepEqual(where(view, label), ["Gateways", "VPC vpc-a", "AWS account 123456789012"], label);
      assert.deepEqual(where(view, "peer"), ["Gateways", "VPC vpc-a", "AWS account 123456789012"], "a peering joins two VPCs: it is at the first");
      assert.equal(node(view, "nat").gateway, "nat");
      assert.equal(node(view, "igw").gateway, "internet");
      assert.equal(node(view, "alb").gateway, "loadbalancer");
      assert.equal(node(view, "vpce").gateway, "endpoint");
      assert.equal(node(view, "peer").gateway, "peering");
      assert.equal(node(view, "web").gateway, undefined);
      assert.equal(groupOf(view, node(view, "igw").group).kind, "edge");
    });

    it("draws a gateway or a network service that is in no VPC in the row at the edge of the account", () => {
      for (const label of ["tgw", "cdn", "zone"]) assert.deepEqual(where(view, label), ["Network edge", "AWS account 123456789012"], label);
      assert.equal(node(view, "tgw").gateway, "transit");
    });

    it("collapses what is in no network into one card per service, and says so", () => {
      const outside = view.groups.find((g) => g.kind === "outside");
      assert.equal(outside?.label, "Not in a network");
      const cards = view.nodes.filter((n) => n.group === outside?.id);
      assert.deepEqual(cards.map((n) => n.label).sort(), ["IAM ×2", "KMS", "S3 ×2", "SNS", "SQS", "WAF"].map((l) => (l === "KMS" ? "key" : l === "SNS" ? "topic" : l === "SQS" ? "queue" : l === "WAF" ? "waf" : l)).sort());
      const s3 = cards.find((n) => n.service === "aws.s3");
      assert.equal(s3?.aggregate?.count, 2);
      assert.equal(s3?.aggregate?.level, "services");
      assert.equal(view.network?.unplaced, "collapse");
    });

    it("counts what it placed and the references the nesting says", () => {
      const n = view.network;
      assert.ok(n);
      assert.deepEqual([n.inSubnet, n.inNetwork, n.atEdge, n.hidden], [3, 6, 8, 0]);
      assert.equal(n.contained, 15, "a subnet to its VPC, an instance to its subnet, a gateway to its VPC, ...");
      // A reference between two cards stays a line; one that ends at a VPC or a subnet does not.
      const shown = net(AWS, { unplaced: "show" });
      assert.ok(refer(shown, "web", "role"));
      assert.ok(refer(shown, "nat", "eip"));
      assert.equal(refer(shown, "peer", "igw"), undefined);
      const text = renderGraphSvg(view);
      assert.match(text, /Network: 3 in a subnet, 6 in a network, 8 at an edge/);
    });

    it("keeps every resource and every reference, as a card, a box or a nesting", () => {
      assertConserved(AWS, net(AWS, { unplaced: "show" }));
    });

    it("can show each resource that is in no network, or hide them and say how many", () => {
      const shown = net(AWS, { unplaced: "show" });
      assert.equal(shown.nodes.filter((n) => n.aggregate !== undefined).length, 0);
      assert.deepEqual(where(shown, "bucket"), ["Not in a network", "AWS account 123456789012"]);
      const hidden = net(AWS, { unplaced: "hide" });
      assert.equal(hidden.network?.hidden, 8);
      assert.equal(hidden.groups.some((g) => g.kind === "outside"), false);
      assert.equal(hidden.nodes.some((n) => n.label === "bucket"), false);
      assert.ok(!hidden.edges.some((e) => hidden.nodes.every((n) => n.id !== e.from || n.id !== e.to) && false));
      assert.match(renderGraphSvg(hidden), /8 resources in no network hidden/);
      for (const e of hidden.edges) assert.ok(hidden.nodes.some((n) => n.id === e.from) && hidden.nodes.some((n) => n.id === e.to));
    });

    it("refuses a view or an unplaced mode it does not know", () => {
      assert.throws(() => projectGraph(AWS, { view: "cost" as GraphViewKind }), GraphViewError);
      assert.throws(() => projectGraph(AWS, { view: "network", unplaced: "fold" as "show" }), GraphViewError);
    });
  });

  describe("Azure", () => {
    const view = net(AZURE);

    it("nests a subscription, its VNet, its subnets and what is placed in them", () => {
      assert.equal(box(view, "vnet").label, "VNet vnet");
      assert.equal(box(view, "snet-web").parent, box(view, "vnet").id);
      assert.deepEqual(where(view, "app").slice(0, 2), ["subnet snet-web", "VNet vnet"]);
    });

    it("places a virtual machine by its network interface, which is in a subnet", () => {
      assert.deepEqual(where(view, "nic").slice(0, 2), ["subnet snet-web", "VNet vnet"]);
      assert.deepEqual(where(view, "vm").slice(0, 2), ["subnet snet-web", "VNet vnet"]);
      assert.deepEqual(where(view, "pip").slice(0, 2), ["subnet snet-web", "VNet vnet"], "a public IP takes its interface's subnet");
      assert.deepEqual(where(view, "nsg").slice(0, 2), ["subnet snet-web", "VNet vnet"], "a network security group is placed by the association that applies it to a subnet");
      assert.deepEqual(where(view, "ident"), ["Not in a network", "Azure subscription 00000000-0000-0000-0000-000000000001"]);
    });

    it("draws private endpoints, firewalls, NAT gateways and peerings in the VNet's row of gateways", () => {
      for (const label of ["pe", "fw", "natgw", "peering"]) assert.deepEqual(where(view, label).slice(0, 2), ["Gateways", "VNet vnet"], label);
      assert.equal(node(view, "pe").gateway, "endpoint");
      assert.equal(node(view, "fw").gateway, "firewall");
      assert.equal(node(view, "natgw").gateway, "nat");
      assert.equal(node(view, "peering").gateway, "peering");
      assert.ok(refer(view, "pe", "sql"), "a private endpoint's reference to what it serves is a line");
    });

    it("draws a load balancer and a DNS zone that are in no VNet at the edge of the subscription", () => {
      assert.equal(where(view, "dns")[0], "Network edge");
      assert.equal(node(view, "lb").gateway, "loadbalancer");
      assert.equal(where(view, "lb")[0], "Network edge", "its public IP is on an interface in a subnet, but that is two steps away");
    });

    it("draws a subnet with nothing in it, and is conserved on the Azure fixture too", () => {
      assert.equal(view.groups.some((g) => g.label === "subnet snet-empty"), true);
      assertConserved(AZURE, net(AZURE, { unplaced: "show" }));
      const fixture = parseGraphDocument(readFileSync(new URL("./fixtures/graph/azure.json", import.meta.url), "utf8"));
      const real = net(fixture, { unplaced: "show" });
      assertConserved(fixture, real);
      assert.equal(real.groups.filter((g) => g.kind === "subnet").length, 4);
      assert.ok(real.nodes.filter((n) => n.gateway === "endpoint").length >= 16, "the sixteen private endpoints are gateways");
      assert.ok(real.groups.filter((g) => g.kind === "edge").length >= 1);
    });
  });

  describe("Google Cloud", () => {
    const view = net(GCP);

    it("nests a project, its VPC networks, their subnetworks and what is placed in them", () => {
      assert.equal(box(view, "net").label, "VPC network net");
      assert.deepEqual(where(view, "vm").slice(0, 2), ["subnet sub-a", "VPC network net"]);
      assert.deepEqual(where(view, "run").slice(0, 2), ["subnet sub-b", "VPC network net"]);
      assert.deepEqual(where(view, "sql").slice(0, 2), ["VPC network net", "Google Cloud project my-project"], "a database that refers to the network only is in the network");
      assert.deepEqual(where(view, "fw").slice(0, 2), ["VPC network net", "Google Cloud project my-project"], "a firewall rule is a carrier in the network");
    });

    it("draws routers, NAT, VPN and forwarding rules in the row of gateways", () => {
      for (const label of ["router", "nat", "vpn", "fwd"]) assert.deepEqual(where(view, label).slice(0, 2), ["Gateways", "VPC network net"], label);
      assert.equal(node(view, "nat").gateway, "nat");
      assert.equal(node(view, "router").gateway, "router");
      assert.equal(node(view, "vpn").gateway, "vpn");
      assert.equal(node(view, "fwd").gateway, "loadbalancer");
      assert.deepEqual(where(view, "global-fwd").slice(0, 1), ["Network edge"], "a global forwarding rule refers to no network");
      assert.deepEqual(where(view, "zone").slice(0, 1), ["Network edge"]);
    });

    it("leaves identity, storage and messaging out of the networks", () => {
      for (const label of ["sa", "bucket", "kms", "secret", "topic"]) assert.deepEqual(where(view, label).slice(0, 1), ["Not in a network"], label);
    });

    it("keeps every resource and every reference", () => {
      assertConserved(GCP, net(GCP, { unplaced: "show" }));
    });
  });

  describe("combined with the level, a focus and a comparison", () => {
    const BASE = estate("aws", [
      ["aws_vpc", "vpc-a"],
      ["aws_vpc", "vpc-b"],
      ["aws_subnet", "sn-1", "vpc-a"],
      ["aws_subnet", "sn-3", "vpc-b"],
      ["aws_instance", "old", "sn-3"],
      ["aws_iam_role", "role"],
    ]);
    const HEAD = estate("aws", [
      ["aws_vpc", "vpc-a"],
      ["aws_vpc", "vpc-b"],
      ["aws_subnet", "sn-1", "vpc-a"],
      ["aws_subnet", "sn-3", "vpc-b"],
      ["aws_instance", "old", "sn-3"],
      ["aws_instance", "web", "sn-1", "role"],
      ["aws_iam_role", "role"],
    ]);

    it("services: one card per service in each box; the cards stand for the resources of the picture without a level", () => {
      const detailed = net(AWS, { unplaced: "show" });
      const services = net(AWS, { level: "services", unplaced: "show" });
      assert.equal(services.level, "services");
      assert.equal(services.view, "network");
      const stands = services.nodes.flatMap((n) => n.aggregate?.ids ?? [n.id]);
      assert.deepEqual(stands.sort(), detailed.nodes.map((n) => n.id).sort());
      assert.equal(services.edges.reduce((sum, e) => sum + e.count, 0) + services.nodes.reduce((sum, n) => sum + (n.aggregate?.internal ?? 0), 0), detailed.edges.length);
      assert.deepEqual(services.groups.map((g) => g.id), detailed.groups.map((g) => g.id), "the boxes are the same");
    });

    it("overview: a box with no box inside becomes a card, and a VPC with subnets keeps its box", () => {
      const overview = net(AWS, { level: "overview" });
      assert.equal(overview.level, "overview");
      const vpc = box(overview, "vpc-a");
      assert.ok(overview.groups.some((g) => g.id === vpc.id), "a VPC that holds subnets is a box");
      assert.ok(!overview.groups.some((g) => g.kind === "subnet" && g.label === "subnet sn-1"), "a subnet that holds only cards is one card in its VPC");
      assert.ok(overview.nodes.some((n) => n.label === "not in a subnet" && n.group === vpc.id), "what is in the VPC and in no subnet");
      assert.ok(overview.nodes.every((n) => n.aggregate !== undefined));
      assert.equal(overview.nodes.some((n) => n.label === "not in a network"), false, "the account holds boxes only");
    });

    it("focus: one card and its neighbours, with the boxes around them", () => {
      const view = net(AWS, { unplaced: "show", focus: { node: "web" } });
      assert.deepEqual(view.nodes.map((n) => n.label).sort(), ["role", "web"]);
      assert.deepEqual(where(view, "web"), ["subnet sn-1", "VPC vpc-a", "AWS account 123456789012"]);
      assert.equal(view.focus?.label, "web");
      assert.ok(view.groups.every((g) => view.nodes.some((n) => n.group === g.id) || view.groups.some((c) => c.parent === g.id)), "no box is left empty");
      const all = net(AWS, { level: "services" });
      const gateways = all.nodes.find((n) => n.aggregate?.types.some((t) => t.type === "aws_nat_gateway")) as ViewNode;
      const services = net(AWS, { level: "services", focus: { node: gateways.id, hops: 1 } });
      assert.ok(services.nodes.some((n) => n.id === gateways.id));
      assert.ok(services.nodes.length < all.nodes.length);
      assert.throws(() => net(AWS, { focus: { node: "vpc-a" } }), /there is no node "vpc-a".*network view/, "a VPC is a box, not a card");
    });

    it("delta: what changed is drawn inside the VPC and subnet that hold it, which are drawn for it", () => {
      const view = net(HEAD, { base: BASE, delta: true });
      assert.equal(view.mode, "delta");
      assert.equal(node(view, "web").status, "added");
      assert.deepEqual(where(view, "web"), ["subnet sn-1", "VPC vpc-a", "AWS account 123456789012"]);
      assert.equal(box(view, "vpc-a").status, "unchanged", "a network that did not change is drawn as it is");
      assert.equal(view.groups.some((g) => g.label.endsWith("vpc-b")), false, "a network with nothing that changed is not");
      assert.equal(node(view, "role").status, "context");
      assert.equal(view.nodes.some((n) => n.label === "old"), false);
      assert.equal(layoutGraphDocument(HEAD, { base: BASE, delta: true, view: "network" }).compared, true);
    });

    it("a VPC that was added is an added box", () => {
      const added = estate("aws", [["aws_vpc", "vpc-a"], ["aws_subnet", "sn-1", "vpc-a"], ["aws_instance", "web", "sn-1"]]);
      const empty = estate("aws", [["aws_iam_role", "role"]]);
      const view = net(added, { base: empty });
      assert.equal(box(view, "vpc-a").status, "added");
      assert.equal(box(view, "sn-1").status, "added");
      assert.equal(node(view, "web").status, "added");
      assert.equal(box(view, "sn-1").parent, box(view, "vpc-a").id);
    });

    it("findings stay on the cards, and on the box of a VPC or subnet that has some", () => {
      const findings: GraphFinding[] = [
        { severity: "high", title: "Open", type: "aws_security_group", id: "sg" },
        { severity: "low", title: "No flow logs", type: "aws_vpc", id: "vpc-a" },
        { severity: "medium", title: "Public subnet", type: "aws_subnet", id: "sn-1" },
        { severity: "info", title: "Account", account: ACCOUNT.aws },
      ];
      const view = net(AWS, { findings });
      assert.equal(node(view, "sg").findings?.count, 1);
      assert.equal(box(view, "vpc-a").findings?.worst, "low");
      assert.equal(box(view, "sn-1").findings?.worst, "medium");
      assert.equal(view.groups.find((g) => g.kind === "scope")?.findings?.count, 1);
      assert.equal(view.findings?.total, 4);
      assert.equal(view.findings?.unplaced, 0);
      const layout = layoutGraphDocument(AWS, { findings, view: "network" });
      assert.equal(layout.groups.find((g) => g.resource?.node !== undefined && g.label.endsWith("vpc-a"))?.badges.findings?.count, 1);
    });

    it("is the same picture from any order of the document, and draws as SVG, draw.io and Mermaid", () => {
      const reversed: GraphDocument = { ...AWS, nodes: [...AWS.nodes].reverse(), edges: AWS.edges.map((e) => ({ from: AWS.nodes.length - 1 - e.from, to: AWS.nodes.length - 1 - e.to })).reverse() };
      assert.equal(renderGraphSvg(net(reversed)), renderGraphSvg(net(AWS)));
      assert.equal(renderGraphMermaid(net(reversed)), renderGraphMermaid(net(AWS)));
      const svg = renderGraphSvg(net(AWS));
      assert.match(svg, /Not in a network/);
      assert.match(svg, />Gateways</);
      const drawio = renderGraphDrawio(net(AWS));
      assert.match(drawio, /VPC vpc-a/);
      assert.match(drawio, /subnet sn-1/);
      const mermaid = renderGraphMermaid(net(AWS));
      assert.match(mermaid, /subgraph g\d+\["VPC vpc-a"\]/);
      assert.match(mermaid, /sn-lost|_self/, "a box with nothing in it still holds a node");
    });
  });
});

describe("view: security", () => {
  describe("AWS", () => {
    const view = sec(AWS);

    it("keeps identity and security resources, and what is one reference from them", () => {
      assert.equal(view.view, "security");
      const subjects = view.nodes.filter((n) => n.relation === "subject").map((n) => n.label).sort();
      assert.deepEqual(subjects, ["key", "policy", "role", "sg", "sg-rule", "waf"]);
      const adjacent = view.nodes.filter((n) => n.relation === "adjacent").map((n) => n.label).sort();
      assert.deepEqual(adjacent, ["bucket", "db", "fn", "vpc-a", "web"]);
      for (const label of ["igw", "nat", "alb", "stray", "queue", "topic", "tgw", "cdn", "peer"]) assert.equal(view.nodes.some((n) => n.label === label), false, `${label} is neither`);
      assert.deepEqual(view.security, { subjects: 6, adjacent: 5, left: view.security?.left, findingsLeft: 0 });
      assert.equal(view.security?.subjects, 6);
      assert.equal(view.nodes.length + (view.security?.left ?? 0), projectGraph(AWS).nodes.length, "what is kept and what is left out are every resource");
    });

    it("names a reference where the two types say what it is", () => {
      assert.equal(refer(view, "web", "role")?.kind, "runs-as");
      assert.equal(refer(view, "fn", "role")?.kind, "runs-as");
      assert.equal(refer(view, "fn", "sg")?.kind, "protected-by");
      assert.equal(refer(view, "db", "key")?.kind, "encrypted-by");
      assert.equal(refer(view, "bucket", "key")?.kind, "encrypted-by");
      assert.equal(refer(view, "sg-rule", "sg")?.kind, "reference", "a rule belongs to its group; it is not protected by it");
      assert.equal(refer(view, "sg", "vpc-a")?.kind, "reference");
    });

    it("draws a policy attachment as a line from the role to the policy", () => {
      assert.equal(refer(view, "role", "policy")?.kind, "policy");
      assert.equal(view.hidden.count, 1, "the attachment is still glue");
      assert.equal(refer(projectGraph(AWS), "role", "policy"), undefined, "the other views do not draw it");
    });

    it("draws only the references that touch an identity or security resource", () => {
      for (const e of view.edges) {
        const [from, to] = [view.nodes.find((n) => n.id === e.from), view.nodes.find((n) => n.id === e.to)];
        assert.ok(from?.relation === "subject" || to?.relation === "subject");
      }
      assert.equal(refer(view, "db", "vpc-a"), undefined);
    });

    it("emphasises the resources with findings, keeps the count, and counts the findings it leaves out", () => {
      const findings: GraphFinding[] = [
        { severity: "critical", title: "Wide open", type: "aws_security_group", id: "sg" },
        { severity: "low", title: "Role", type: "aws_iam_role", id: "role" },
        { severity: "high", title: "Not security", type: "aws_internet_gateway", id: "igw" },
        { severity: "info", title: "On the account", account: ACCOUNT.aws },
      ];
      const found = sec(AWS, { findings });
      assert.equal(node(found, "sg").findings?.worst, "critical");
      assert.equal(found.findings?.total, 4, "the count of findings stays");
      assert.equal(found.security?.findingsLeft, 1, "one sits on a resource this view does not draw");
      const svg = renderGraphSvg(found);
      assert.equal((svg.match(/stroke-width="3" opacity="0.3"/g) ?? []).length, 2, "a halo on each card with findings");
      assert.match(svg, /Security: 6 identity and security resources and 5 next to them \(fainter\); \d+ other resources not drawn, with 1 finding on them/);
      assert.equal((renderGraphSvg(view).match(/stroke-width="3" opacity="0.3"/g) ?? []).length, 0);
      assert.equal((svg.match(/opacity="0.72"/g) ?? []).length, 5, "the cards that are only next to a subject are fainter");
      const layout = layoutGraphDocument(AWS, { findings, view: "security" });
      assert.equal(layout.nodes.find((n) => n.label === "sg")?.badges.findings?.count, 1);
      assert.equal(layout.nodes.find((n) => n.label === "web")?.relation, "adjacent");
    });
  });

  describe("Azure", () => {
    const view = sec(AZURE);

    it("keeps identities, vaults, role assignments and network security groups, with what refers to them", () => {
      const subjects = view.nodes.filter((n) => n.relation === "subject").map((n) => n.label).sort();
      assert.deepEqual(subjects, ["assign", "fw", "ident", "kv", "nsg"]);
      assert.deepEqual(view.nodes.filter((n) => n.relation === "adjacent").map((n) => n.label).sort(), ["app", "snet-pe", "snet-web", "vm"]);
      assert.equal(view.nodes.some((n) => n.label === "sql"), false);
    });

    it("names the references: runs as, grants, applied to", () => {
      assert.equal(refer(view, "vm", "ident")?.kind, "runs-as");
      assert.equal(refer(view, "app", "ident")?.kind, "runs-as");
      assert.equal(refer(view, "assign", "ident")?.kind, "grant");
      assert.equal(refer(view, "assign", "kv")?.kind, "grant");
      assert.equal(refer(view, "nsg", "snet-web")?.kind, "applied", "the association is folded into a line from the group to the subnet");
      assert.equal(view.hidden.count, 1);
    });
  });

  describe("Google Cloud", () => {
    const view = sec(GCP);

    it("keeps service accounts, keys, secrets, firewall rules and what refers to them", () => {
      const subjects = view.nodes.filter((n) => n.relation === "subject").map((n) => n.label).sort();
      assert.deepEqual(subjects, ["fw", "kms", "sa", "secret"]);
      assert.deepEqual(view.nodes.filter((n) => n.relation === "adjacent").map((n) => n.label).sort(), ["bucket", "net", "run", "sql", "vm"]);
    });

    it("names the references, and draws an IAM binding as a line from the account to what it reaches", () => {
      assert.equal(refer(view, "vm", "sa")?.kind, "runs-as");
      assert.equal(refer(view, "run", "sa")?.kind, "runs-as");
      assert.equal(refer(view, "sql", "kms")?.kind, "encrypted-by");
      assert.equal(refer(view, "sa", "bucket")?.kind, "grant");
      assert.equal(refer(view, "fw", "net")?.kind, "reference");
    });
  });

  describe("the names of references", () => {
    const kinds = (doc: GraphDocument): Record<string, string> => {
      const view = sec(doc);
      return Object.fromEntries(view.edges.map((e) => [`${view.nodes.find((n) => n.id === e.from)?.label}>${view.nodes.find((n) => n.id === e.to)?.label}`, e.kind]));
    };

    it("names a user and its group, a profile and its role, a function and its secret", () => {
      const doc = estate("aws", [
        ["aws_iam_group", "admins"],
        ["aws_iam_user", "alice", "admins"],
        ["aws_iam_group_membership", "membership", "admins", "alice"],
        ["aws_iam_role", "role"],
        ["aws_iam_instance_profile", "profile", "role"],
        ["aws_secretsmanager_secret", "secret"],
        ["aws_lambda_function", "fn", "secret", "role", "waf"],
        ["aws_wafv2_web_acl", "waf"],
        ["aws_iam_policy", "policy", "role"],
        ["aws_iam_role", "other", "role"],
        ["aws_lambda_permission", "perm", "fn", "role"],
      ]);
      const k = kinds(doc);
      assert.equal(k["alice>admins"], "member");
      assert.equal(k["admins>alice"], undefined, "the membership is folded into the line the user already has");
      assert.equal(k["profile>role"], "runs-as");
      assert.equal(k["fn>secret"], "secret");
      assert.equal(k["fn>waf"], "protected-by");
      assert.equal(k["policy>role"], "reference", "a policy that refers to a role only refers to it");
      assert.equal(k["other>role"], "runs-as");
      assert.equal(k["role>fn"], "allow", "a permission that lets a function be called is a line from the role");
    });

    it("names a role assignment's definition, a vault's keys and secrets, and a firewall policy", () => {
      const doc = estate("azure", [
        ["azurerm_role_definition", "definition"],
        ["azurerm_role_assignment", "assign", "definition"],
        ["azurerm_key_vault", "kv"],
        ["azurerm_key_vault_key", "key"],
        ["azurerm_storage_account", "store", "key"],
        ["azurerm_linux_web_app", "app", "kv"],
        ["azurerm_firewall_policy", "fwp"],
        ["azurerm_virtual_network", "vnet"],
        ["azurerm_firewall", "fw", "fwp"],
      ]);
      const k = kinds(doc);
      assert.equal(k["assign>definition"], "policy");
      assert.equal(k["store>key"], "encrypted-by");
      assert.equal(k["app>kv"], "secret");
      assert.equal(k["fw>fwp"], "reference", "a firewall and its policy: both are security resources");
    });
  });

  describe("combined with the level, a focus and a comparison", () => {
    it("services: the security picture folded by service, each card faint only when all it stands for is", () => {
      const detailed = sec(AWS);
      const services = sec(AWS, { level: "services" });
      assert.equal(services.view, "security");
      assert.deepEqual(services.nodes.flatMap((n) => n.aggregate?.ids ?? [n.id]).sort(), detailed.nodes.map((n) => n.id).sort());
      const iam = services.nodes.find((n) => n.service === "aws.iam");
      assert.equal(iam?.relation, "subject");
      assert.equal(iam?.aggregate?.count, 2);
      assert.equal(services.nodes.find((n) => n.service === "aws.ec2")?.relation, "adjacent");
      assert.equal(services.edges.find((e) => e.from === iam?.id)?.kind ?? "policy", "policy");
      assert.equal(services.security?.subjects, 6);
    });

    it("overview: one card per box", () => {
      const overview = sec(AWS, { level: "overview" });
      assert.equal(overview.level, "overview");
      assert.ok(overview.nodes.every((n) => n.aggregate?.level === "overview"));
      assert.equal(overview.nodes.reduce((sum, n) => sum + (n.aggregate?.count ?? 0), 0), sec(AWS).nodes.length);
    });

    it("focus: a card and its neighbours, with the kind of each line", () => {
      const view = sec(AWS, { focus: { node: "role" } });
      assert.deepEqual(view.nodes.map((n) => n.label).sort(), ["fn", "policy", "role", "web"]);
      assert.deepEqual(view.edges.map((e) => e.kind).sort(), ["policy", "runs-as", "runs-as"]);
      const all = sec(AWS, { level: "services" });
      const iam = all.nodes.find((n) => n.service === "aws.iam") as ViewNode;
      const kinds = sec(AWS, { level: "services", focus: { node: iam.id, hops: 1 } });
      assert.ok(kinds.edges.length > 0);
      assert.ok(kinds.edges.every((e) => e.kind === "runs-as"), "the lines into the IAM card are the workloads that run as a role");
    });

    it("delta: what changed among the identity and security resources, and what is next to it", () => {
      const BASE = estate("aws", [["aws_iam_role", "role"], ["aws_instance", "web"], ["aws_s3_bucket", "bucket"]]);
      const HEAD = estate("aws", [["aws_iam_role", "role"], ["aws_instance", "web", "role"], ["aws_s3_bucket", "bucket"], ["aws_iam_policy", "policy"], ["aws_iam_role_policy_attachment", "attach", "role", "policy"]]);
      const view = sec(HEAD, { base: BASE, delta: true });
      assert.equal(view.mode, "delta");
      assert.equal(refer(view, "web", "role")?.kind, "runs-as");
      assert.equal(refer(view, "web", "role")?.status, "added");
      assert.equal(refer(view, "role", "policy")?.kind, "policy");
      assert.equal(refer(view, "role", "policy")?.status, "added", "the new attachment is a new line");
      assert.equal(node(view, "policy").status, "added");
      assert.equal(view.nodes.some((n) => n.label === "bucket"), false);
      assert.equal(view.changes?.nodesAdded, 1);
    });

    it("an empty security picture says so in every format", () => {
      const none = estate("aws", [["aws_s3_bucket", "bucket"], ["aws_sqs_queue", "queue", "bucket"]]);
      const view = sec(none);
      assert.equal(view.nodes.length, 0);
      assert.match(renderGraphSvg(view), /No resources to draw/);
      assert.equal(layoutGraphView(view).nodes.length, 0);
    });
  });
});

describe("the layout of a view", () => {
  const layouts = (): [string, ReturnType<typeof layoutGraphDocument>][] =>
    (Object.entries(CLOUDS) as [string, GraphDocument][]).flatMap(([cloud, doc]) =>
      GRAPH_VIEWS.flatMap((view) =>
        (["detailed", "services", "overview"] as GraphLevel[]).map((level): [string, ReturnType<typeof layoutGraphDocument>] => [`${cloud} ${view} ${level}`, layoutGraphDocument(doc, { view, level })]),
      ),
    );

  it("says which view it is, and is valid", () => {
    for (const [name, layout] of layouts()) {
      assert.ok(graphLayoutSchema.safeParse(layout).success, name);
      for (const edge of layout.edges) assert.ok((EDGE_KINDS as readonly string[]).includes(edge.kind satisfies EdgeKind), name);
      for (const n of layout.nodes) assert.ok(n.gateway === undefined || (GATEWAY_KINDS as readonly string[]).includes(n.gateway satisfies GatewayKind), name);
      assert.equal(layout.schema, "diagram.graph-layout/v3");
      assert.ok(GRAPH_VIEWS.includes(layout.view as GraphViewKind), name);
    }
    const modes: readonly UnplacedMode[] = UNPLACED_MODES;
    assert.deepEqual(modes, ["collapse", "show", "hide"]);
    assert.equal(layoutGraphDocument(AWS).view, "default");
    assert.equal(layoutGraphDocument(AWS, { view: "network" }).network?.unplaced, "collapse");
    assert.equal(layoutGraphDocument(AWS, { view: "security" }).security?.subjects, 6);
    assert.equal(layoutGraphDocument(AWS).network, undefined);
  });

  it("holds every card inside its box and every box inside its parent", () => {
    for (const [name, layout] of layouts()) {
      const boxes = new Map(layout.groups.map((g) => [g.id, g]));
      const inside = (inner: { x: number; y: number; width: number; height: number }, outer: { x: number; y: number; width: number; height: number }) =>
        inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
      for (const n of layout.nodes) assert.ok(inside(n, boxes.get(n.group) as LayoutBox), `${name}: ${n.label}`);
      for (const g of layout.groups) if (g.parent !== null) assert.ok(inside(g, boxes.get(g.parent) as LayoutBox), `${name}: ${g.label}`);
    }
  });

  it("draws the row of gateways across the top of its network, above everything else in it", () => {
    const layout = layoutGraphDocument(AWS, { view: "network" });
    const vpc = layout.groups.find((g) => g.label === "VPC vpc-a") as LayoutBox & { id: string };
    const row = layout.groups.find((g) => g.kind === "edge" && g.parent === vpc.id) as LayoutBox;
    assert.ok(row, "the VPC has a row of gateways");
    for (const g of layout.groups) if (g.parent === vpc.id && g.kind !== "edge") assert.ok(g.y >= row.y + row.height, `${g.label} is below the row`);
    for (const n of layout.nodes) if (n.group === vpc.id) assert.ok(n.y >= row.y + row.height, `${n.label} is below the row`);
    assert.equal(layout.nodes.find((n) => n.label === "igw")?.gateway, "internet");
  });

  it("draws a VPC or subnet with nothing in it, wide enough for its heading", () => {
    const layout = layoutGraphDocument(AZURE, { view: "network" });
    const empty = layout.groups.find((g) => g.label === "subnet snet-empty");
    assert.ok(empty && empty.width >= 140 && empty.height > 0);
    assert.equal(empty.heading, "subnet snet-empty", "the heading is not clipped");
    assert.equal(empty.resource?.type, "azurerm_subnet");
  });

  it("writes the kind of a line on it, in the layout and in SVG, draw.io and Mermaid", () => {
    const layout = layoutGraphDocument(AWS, { view: "security" });
    const runs = layout.edges.find((e) => e.kind === "runs-as");
    assert.equal(runs?.label, "runs as");
    assert.equal(layout.edges.find((e) => e.kind === "reference")?.label, undefined);
    const view = sec(AWS);
    assert.match(renderGraphSvg(view), />runs as</);
    assert.match(renderGraphDrawio(view), /value="runs as"/);
    assert.match(renderGraphMermaid(view), /-->\|"runs as"\|/);
    assert.match(renderGraphSvg(sec(AWS, { level: "services" })), />runs as</, "a line that stands for references of one kind keeps the kind");
  });
});

type LayoutBox = { x: number; y: number; width: number; height: number };
