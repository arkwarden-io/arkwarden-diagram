// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import { type HclBlock, mapEntries, parseHcl, stringValue } from "./hcl.ts";
import type { Cloud, ModelNode } from "./model.ts";
import { emitTerraform } from "./terraform.ts";

/**
 * The settings of a resource that a reviewer would miss: how big it is, whether it survives a zone, how long its
 * backups last. A model keeps only what the inspector offers, so most of these stop at the reader. Terraform written
 * from the model then has the generator's own values, which is right for a new design and wrong for an estate that was
 * read, above all when it is written for another cloud. So each one that is not kept is named, never dropped in silence.
 */

/** A setting the code has and the model does not keep. */
export type NotKept = {
  /** `aws_db_instance.main` */
  address: string;
  /** The argument, with the block it sits in when its own name does not say enough: `high_availability.mode`. */
  setting: string;
  /** Its plain value, or null when it is an expression or a value too long to repeat. */
  value: string | null;
  /** What it decides, in plain words. */
  about: string;
};

const ABOUT: ReadonlyArray<readonly [about: string, settings: readonly string[]]> = [
  [
    "size",
    [
      "instance_class", "instance_type", "machine_type", "vm_size", "size", "tier", "sku_name", "node_type", "allocated_storage", "storage_mb",
      "disk_size", "memory_size", "memory_size_gb", "available_memory", "cpu", "memory", "capacity", "read_capacity", "write_capacity",
      "desired_count", "node_count", "num_cache_clusters", "num_cache_nodes",
    ],
  ],
  [
    "high availability",
    [
      "multi_az", "multi_az_enabled", "availability_type", "zone_redundant", "zone_balancing_enabled", "automatic_failover_enabled",
      "account_replication_type", "high_availability.mode",
    ],
  ],
  [
    "backups",
    [
      "backup_retention_period", "backup_retention_days", "retained_backups", "geo_redundant_backup_enabled", "point_in_time_recovery_enabled",
      "point_in_time_recovery.enabled", "transaction_log_retention_days", "snapshot_retention_limit",
    ],
  ],
  ["version", ["engine_version", "version", "server_version", "database_version", "runtime", "kubernetes_version", "min_master_version"]],
  ["protection", ["deletion_protection", "deletion_protection_enabled", "storage_encrypted", "encrypted"]],
  [
    "time limits",
    [
      "timeout", "timeout_seconds", "visibility_timeout_seconds", "ack_deadline_seconds", "lock_duration", "message_retention_seconds",
      "message_retention_duration", "retention_in_days",
    ],
  ],
];

const ABOUT_SETTING: ReadonlyMap<string, string> = new Map(ABOUT.flatMap(([about, settings]) => settings.map((s) => [s, about] as const)));

/** A value short and plain enough to repeat: a number, a boolean, or a quoted SKU or version. Anything else is named without its value. */
const PLAIN = /^(?:\d+(?:\.\d+)?|true|false|"[A-Za-z0-9][A-Za-z0-9_.:-]{0,39}")$/;

/** The arguments of a block, its child blocks' and its maps', each as `[parent, key, value]`. */
function* settingsOf(block: HclBlock, parent = ""): Generator<[parent: string, key: string, value: string]> {
  for (const { key, value } of block.attributes) yield* settingOf(parent, key, value);
  for (const child of block.blocks) yield* settingsOf(child, child.type);
}

function* settingOf(parent: string, key: string, value: string): Generator<[string, string, string]> {
  yield [parent, key, value];
  for (const entry of mapEntries(value)) yield* settingOf(key, entry.key, entry.value);
}

/** The name a setting is listed under, or null for one that is not listed. A module's own `version` is the module's, not the resource's. */
function listedAs(block: HclBlock, parent: string, key: string): string | null {
  if (parent !== "" && ABOUT_SETTING.has(`${parent}.${key}`)) return `${parent}.${key}`;
  if (block.type === "module" && parent === "" && key === "version") return null;
  return ABOUT_SETTING.has(key) ? key : null;
}

const literal = (value: string) => stringValue(value) ?? value.trim();

type Setting = { setting: string; value: string };

/**
 * Whether what is written says what was read: the same argument with the same value. A version is held against any
 * version argument, since a module may call it something else (`server_version` for `version`), and by the release
 * line it belongs to (`15` for `15.7`).
 */
function says(read: Setting, written: Setting): boolean {
  const same = read.setting === written.setting;
  if (same && read.value === written.value) return true;
  const isVersion = (s: Setting) => ABOUT_SETTING.get(s.setting) === "version";
  return isVersion(read) && isVersion(written) && (read.value === written.value || read.value.startsWith(`${written.value}.`));
}

/**
 * The settings of a component that Terraform written from the model for the same cloud would not have. "Kept" is held
 * against what the generator really writes for this node rather than against a list, so it cannot drift from it.
 */
export function settingsNotKept(node: ModelNode, blocks: readonly HclBlock[], cloud: Cloud): NotKept[] {
  const read = blocks.flatMap((block) => {
    const address = block.type === "module" ? `module.${block.labels[0]}` : block.labels.join(".");
    return [...settingsOf(block)].flatMap(([parent, key, value]) => {
      const setting = listedAs(block, parent, key);
      return setting ? [{ address, setting, value: literal(value), plain: PLAIN.test(value.trim()) }] : [];
    });
  });
  if (read.length === 0) return [];
  const written = writtenFor(node, cloud);
  const seen = new Set<string>();
  return read.flatMap(({ address, setting, value, plain }) => {
    const id = `${address} ${setting}`;
    if (seen.has(id) || written.some((w) => says({ setting, value }, w))) return [];
    seen.add(id);
    return [{ address, setting, value: plain ? value : null, about: ABOUT_SETTING.get(setting) ?? setting }];
  });
}

/** What the generator writes for a node on its own, as listed settings. Nothing when it has no way to build it there. */
function writtenFor(node: ModelNode, cloud: Cloud): Setting[] {
  let main: string | undefined;
  try {
    main = emitTerraform({ nodes: [node], edges: [], topology: "manual" }, cloud).files.find((f) => f.name === "main.tf")?.content;
  } catch {
    // An attribute the generator refuses: then nothing of it is written, and every setting is one to check.
    return [];
  }
  return parseHcl(main ?? "").flatMap((block) =>
    [...settingsOf(block)].flatMap(([parent, key, value]) => {
      const setting = listedAs(block, parent, key);
      return setting ? [{ setting, value: literal(value) }] : [];
    }),
  );
}

/** A setting as the model carries it: `instance_class (size)`. Never its value: a model is shared, and holds nothing of the file but what the inspector shows. */
export function notKeptName({ setting, about }: NotKept): string {
  return `${setting} (${about})`;
}

/** A setting as the person who gave the file is told of it: `instance_class = db.r7g.2xlarge (size)`. */
export function notKeptText({ setting, value, about }: NotKept): string {
  return `${setting}${value === null ? "" : ` = ${value}`} (${about})`;
}
