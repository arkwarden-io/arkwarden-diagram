// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import { matchKinds } from "./engine.ts";
import { PLAIN_HTTP_REASON, plainHttpFrontEnds } from "./gcp-kinds.ts";
import { STAND_IN_IDS } from "./iam.ts";
import { cloudSpec, kindLabel } from "./kinds.ts";
import type { Cloud, InfraModel, ModelNode } from "./model.ts";

/**
 * Can what the model shows actually be built? One answer, from the model alone,
 * used everywhere the question is asked: after a picture or a flowchart is read, at
 * the review gate, and in the receipt.
 *
 * The rule is the same rule the emitter applies — a node is built when its kind has
 * a spec for the target cloud — stated up front instead of discovered by noticing a
 * box is missing from the plan. A component the reader could not name is reported
 * as such, with the nearest kind its label suggests, so the reviewer can pick one
 * or knowingly leave it as documentation.
 */

type ComponentVerdict = {
  id: string;
  label: string;
  kind: string;
  status: "buildable" | "needs-review" | "unsupported";
  /** Why the reviewer's attention is needed, when it is. */
  reason: string | null;
  /** A kind the label suggests, for an unsupported component. */
  suggestion: string | null;
};

export type Feasibility = {
  /** `full` — every component builds; `partial` — some will be omitted; `none`. */
  verdict: "full" | "partial" | "none";
  components: ComponentVerdict[];
  /** Labels of components generation will leave out. */
  omitted: string[];
  /** Plain English, ready to be the assistant's reply. */
  summary: string;
};

function isConceptualEdge(node: ModelNode): boolean {
  return node.kind === "internet";
}

/**
 * Things a diagram commonly shows that are not in the registry's vocabulary but
 * have an obvious nearest kind. The importer's own keyword match already ran on
 * the label and found nothing, so this is the second opinion, offered as a
 * suggestion the reviewer confirms — never applied silently.
 *
 * The first matching row wins, so specific rows come before the generic `server`
 * one ("SFTP server" is storage, not a VM). A bare "gateway" or "instance" is not
 * enough on its own: a NAT gateway is networking, a payment gateway is a third
 * party, and an instance profile is IAM.
 */
const NEAREST: ReadonlyArray<{ pattern: RegExp; kind: string }> = [
  { pattern: /\b(?:kafka|kinesis|event ?hubs?|rabbit ?mq|amqp|topic)\b/i, kind: "queue" },
  { pattern: /\b(?:opensearch|elasticsearch|search index)\b/i, kind: "nosql" },
  { pattern: /\b(?:sftp|file share|nfs|efs)\b/i, kind: "object-storage" },
  { pattern: /\b(?:nat gateway|internet gateway|transit gateway)\b/i, kind: "vnet" },
  { pattern: /\b(?:api gateway|reverse proxy)\b/i, kind: "front-door" },
  { pattern: /\b(?:kubernetes|k8s|eks|aks|gke)\b/i, kind: "containers" },
  { pattern: /\b(?:vm|virtual machine|ec2|server)\b/i, kind: "app-service" },
];

/** The nearest kind that the target cloud can build: naming the one it already has, and cannot, would help nobody. */
function suggestionFor(node: ModelNode, cloud: Cloud): string | null {
  // A principal a policy names is not something to build, whatever its words suggest.
  if (node.kind === "external" && STAND_IN_IDS.has(node.id)) return null;
  const builds = (kind: string) => cloudSpec(kind, cloud) !== null;
  return matchKinds(node.label).find(builds) ?? NEAREST.find((n) => n.pattern.test(node.label) && builds(n.kind))?.kind ?? null;
}

const CLOUD_LABEL: Record<Cloud, string> = { aws: "AWS", azure: "Azure", gcp: "Google Cloud" };

/** The cloud the code a node was read from is for, by its resource type or module source. */
function cloudReadFrom(node: ModelNode): Cloud | null {
  const from = node.readFrom ?? "";
  if (from.startsWith("aws_") || from.startsWith("terraform-aws-modules/")) return "aws";
  if (from.startsWith("azurerm_") || from.startsWith("azuread_") || from.startsWith("Azure/")) return "azure";
  if (from.startsWith("google_") || from.startsWith("terraform-google-modules/") || from.startsWith("GoogleCloudPlatform/")) return "gcp";
  return null;
}

/** Why a component that was read from code needs a look before it is written again: another cloud, another sort of service, settings left behind. */
function readBackReasons(node: ModelNode, cloud: Cloud): string[] {
  const reasons: string[] = [];
  const from = cloudReadFrom(node);
  if (from !== null && from !== cloud) {
    const target = kindLabel(node.kind, cloud);
    reasons.push(
      node.readFrom === "aws_instance" && node.kind === "app-service"
        ? `This was a virtual machine (aws_instance) on AWS. ${target} is a different kind of service: what runs on the machine may not run there.`
        : `This was ${node.readFrom} on ${CLOUD_LABEL[from]}. ${target} is the nearest service on ${CLOUD_LABEL[cloud]}, not a copy: check how it behaves and what it is set to.`,
    );
  }
  if (node.notKept && node.notKept.length > 0) {
    reasons.push(`The code it was read from has settings that are not kept, so the generated Terraform has other values: ${node.notKept.join("; ")}.`);
  }
  return reasons;
}

export function assessFeasibility(model: InfraModel, cloud: Cloud): Feasibility {
  const components: ComponentVerdict[] = [];
  // A front end that serves plain HTTP is built, but not as a reviewer would assume: it is said, not left to be found.
  const plainHttp = new Set(cloud === "gcp" ? plainHttpFrontEnds(model).map((n) => n.id) : []);
  for (const node of model.nodes) {
    if (isConceptualEdge(node)) continue;
    const buildable = cloudSpec(node.kind, cloud) !== null;
    if (!buildable) {
      components.push({
        id: node.id,
        label: node.label,
        kind: node.kind,
        status: "unsupported",
        reason: node.flag?.reason ?? "No matching component in the component vocabulary.",
        suggestion: suggestionFor(node, cloud),
      });
      continue;
    }
    const reasons = [...(node.flag ? [node.flag.reason] : plainHttp.has(node.id) ? [PLAIN_HTTP_REASON] : []), ...readBackReasons(node, cloud)];
    components.push({
      id: node.id,
      label: node.label,
      kind: node.kind,
      status: reasons.length > 0 ? "needs-review" : "buildable",
      reason: reasons.length > 0 ? reasons.join(" ") : null,
      suggestion: null,
    });
  }

  const omitted = components.filter((c) => c.status === "unsupported").map((c) => c.label);
  const built = components.length - omitted.length;
  const verdict = components.length === 0 || built === 0 ? "none" : omitted.length > 0 ? "partial" : "full";
  const cloudLabel = CLOUD_LABEL[cloud];
  const moved = model.nodes.some((n) => {
    const from = cloudReadFrom(n);
    return from !== null && from !== cloud;
  });
  const review = components.filter((c) => c.status === "needs-review").length;

  let summary: string;
  if (verdict === "none") {
    summary =
      components.length === 0
        ? "Nothing in this diagram maps to a component it can build."
        : `None of the ${components.length} components map to something it can build on ${cloudLabel}.`;
  } else if (verdict === "full") {
    summary = moved
      ? `All ${built} components have a nearest service on ${cloudLabel}. This is a starting point, not a migration.`
      : `All ${built} components can be built on ${cloudLabel}.`;
  } else {
    summary = `${built} of ${components.length} components can be built on ${cloudLabel}. Not buildable: ${omitted.join(", ")}.`;
    const hints = components
      .filter((c) => c.status === "unsupported" && c.suggestion)
      .map((c) => `${c.label} could be ${kindLabel(c.suggestion ?? "", cloud)}`);
    if (hints.length > 0) summary += ` ${hints.join("; ")} — pick a kind in the inspector to include it.`;
  }
  if (review > 0) {
    summary += ` ${review} ${review === 1 ? "component needs" : "components need"} review before generating.`;
  }

  return { verdict, components, omitted, summary };
}
