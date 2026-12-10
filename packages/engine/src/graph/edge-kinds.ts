// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import type { AccessConfidence, EdgeKind } from "./view.ts";

/** The words a line of this kind is drawn with; a plain reference has none. */
const EDGE_LABELS: Readonly<Record<EdgeKind, string | undefined>> = {
  reference: undefined,
  "runs-as": "runs as",
  "encrypted-by": "encrypted by",
  secret: "uses secret",
  "protected-by": "protected by",
  policy: "policy",
  member: "member of",
  grant: "grants",
  allow: "allows",
  applied: "applied to",
  "can-assume": "can assume",
  "can-read": "can read",
  "can-write": "can write",
};

/**
 * The words a line is drawn with: its kind's, and `inferred` after an access line that was inferred, so that what the dashes of the
 * SVG say is said in words too. A line of a reference kind, or an observed or computed access line, has the kind's words alone.
 */
export function edgeWords(kind: EdgeKind, confidence?: AccessConfidence): string | undefined {
  const words = EDGE_LABELS[kind];
  return words !== undefined && confidence === "inferred" ? `${words} (inferred)` : words;
}

/**
 * What a reference means, read off the Terraform types at its two ends, for the Security view. graph/v1 names only access edges
 * (`can_assume`, `can_read`, `can_write`); a reference has no kind there, and a type is all the engine has: a workload that refers to a role runs as it, a resource that refers to a KMS key is encrypted by it.
 * Where the types say nothing the reference stays a plain `reference`. The lists are prefixes of resource types, the engine's own.
 */

const starts = (type: string, prefixes: readonly string[]) => prefixes.some((p) => type.startsWith(p));

const PRINCIPALS = ["aws_iam_role", "aws_iam_user", "aws_iam_instance_profile", "azurerm_user_assigned_identity", "google_service_account", "azuread_service_principal", "azuread_application"];
const POLICIES = ["aws_iam_policy", "aws_iam_role_policy", "aws_iam_user_policy", "aws_iam_group_policy", "aws_iam_policy_document", "azurerm_role_definition", "azurerm_policy_", "google_iam_custom_role", "google_project_iam_custom_role", "google_organization_iam_custom_role"];
const GROUPS = ["aws_iam_group", "azuread_group"];
const KEYS = ["aws_kms_key", "aws_kms_alias", "aws_kms_grant", "azurerm_key_vault_key", "google_kms_crypto_key", "google_kms_key_ring"];
const SECRETS = ["aws_secretsmanager_secret", "aws_ssm_parameter", "azurerm_key_vault", "google_secret_manager_secret"];
const PROTECTORS = ["aws_security_group", "aws_default_security_group", "aws_wafv2_web_acl", "aws_waf_web_acl", "aws_networkfirewall_", "azurerm_network_security_group", "azurerm_application_security_group", "azurerm_web_application_firewall_policy", "azurerm_firewall", "google_compute_security_policy", "google_compute_firewall"];
/** A rule belongs to the security group it refers to; it is not protected by it. */
const RULES = ["aws_security_group_rule", "aws_vpc_security_group_", "azurerm_network_security_rule"];
const GRANTERS = ["azurerm_role_assignment", "google_project_iam_", "google_folder_iam_", "google_organization_iam_", "google_service_account_iam_", "google_storage_bucket_iam_"];

/**
 * What a reference from a resource of type `from` to one of type `to` means, where the two types say: a workload that runs as
 * an identity (`runs-as`), a resource a key encrypts (`encrypted-by`), one that uses a secret or a vault (`secret`), one a security group,
 * a WAF or a firewall protects (`protected-by`), an identity and its policy (`policy`), a user and its group (`member`),
 * a role assignment or IAM binding and what it grants on (`grant`). Anything else is `reference`.
 */
export function edgeKindOf(from: string, to: string): EdgeKind {
  if (/^aws_iam_.*attachment$/.test(from)) return "policy";
  if (starts(from, POLICIES) && !starts(from, PRINCIPALS)) return "reference";
  if (starts(from, GRANTERS)) return starts(to, ["azurerm_role_definition"]) ? "policy" : "grant";
  if (starts(from, PRINCIPALS) && starts(to, POLICIES)) return "policy";
  if (starts(from, PRINCIPALS) && starts(to, GROUPS)) return "member";
  if (starts(from, GROUPS) && starts(to, PRINCIPALS)) return "member";
  if (starts(from, PRINCIPALS) && starts(to, PRINCIPALS)) return "runs-as";
  if (starts(to, KEYS)) return "encrypted-by";
  if (starts(to, PRINCIPALS)) return "runs-as";
  if (starts(to, SECRETS) && !starts(from, SECRETS)) return "secret";
  if (starts(to, PROTECTORS) && !starts(from, PROTECTORS) && !starts(from, RULES)) return "protected-by";
  return "reference";
}

/**
 * The glue resources whose two sides are drawn to each other in the Security view: a family per kind of glue, with the kind of line
 * it makes and, as `lead`, which side the line starts at (the principal, the protector). Anything else glue keeps hiding.
 */
export const BRIDGES: readonly { glue: (type: string) => boolean; kind: EdgeKind; lead: (type: string) => boolean }[] = [
  { glue: (t) => /^aws_iam_.*attachment$/.test(t), kind: "policy", lead: (t) => starts(t, PRINCIPALS) || starts(t, GROUPS) },
  { glue: (t) => /^aws_iam_.*membership$/.test(t), kind: "member", lead: (t) => t.startsWith("aws_iam_user") },
  { glue: (t) => /^google_.*_iam_(binding|member|policy)$/.test(t), kind: "grant", lead: (t) => starts(t, PRINCIPALS) },
  { glue: (t) => t === "aws_lambda_permission" || t === "aws_sns_topic_policy" || t === "aws_sqs_queue_policy", kind: "allow", lead: (t) => starts(t, PRINCIPALS) },
  { glue: (t) => /^azurerm_.*security_group_association$/.test(t) || t === "aws_wafv2_web_acl_association", kind: "applied", lead: (t) => starts(t, PROTECTORS) },
];
