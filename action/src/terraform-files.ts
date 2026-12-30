// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import { existsSync, lstatSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

import type { TerraformFile } from "@arkwarden/diagram-engine/terraform";

import { assertNoSymlinks, readRegularFile, regularFileExists, writeRegularFile } from "./safe-fs.ts";
import { unifiedDiff } from "./text-diff.ts";
import { ActionError } from "./workflow.ts";

/**
 * The generated Terraform against the Terraform in the repository.
 *
 * Only the files the Action generates are compared: a directory may hold a lock file,
 * variable files or modules of its own, and none of that is the Action's business. Other
 * configuration files beside them are listed (see `otherConfiguration`), since Terraform
 * reads them too.
 *
 * Only `.tf` files are managed: the model owns them. The other generated files (the
 * placeholder source of a Lambda or Cloud Function, `src/<name>/...`) are scaffolds the
 * developer is told to replace, so they are created when missing and never compared with
 * or overwritten once they exist. A placeholder deleted from a source directory that holds
 * the developer's own code was replaced, which check mode does not call drift.
 */

export type FileState = {
  name: string;
  /**
   * `missing`: not in the directory at all. `different`: there, with other content.
   * `replaced`: a placeholder that is gone, beside the developer's own code; write mode still creates it.
   */
  status: "same" | "missing" | "different" | "replaced";
  /** Unified diff from the committed file to the regenerated one; "" when the same. */
  diff: string;
};

/** The Terraform files the model owns; every other generated file is a scaffold. */
const isManaged = (name: string): boolean => name.endsWith(".tf");

/** A generated file's name, joined under `dir`; a name that would leave `dir` is refused. */
function pathUnder(dir: string, name: string): string {
  const target = resolve(dir, name);
  if (!target.startsWith(`${resolve(dir)}/`) && !target.startsWith(`${resolve(dir)}\\`)) {
    throw new ActionError(`refusing to write outside ${dir}: ${name}`);
  }
  return target;
}

/** Whether a check fails on this file. */
export const isDrift = (file: FileState): boolean => file.status === "missing" || file.status === "different";

/**
 * Whether the source directory of the placeholder `name` (`src/<component>`) holds a file that
 * is not an untouched placeholder. Symlinks are neither followed nor counted.
 */
function hasOwnCode(root: string, dir: string, name: string, generated: readonly TerraformFile[]): boolean {
  const placeholders = new Map(generated.map((f) => [pathUnder(dir, f.name), f.content]));
  const holdsOwn = (folder: string): boolean =>
    readdirSync(folder, { withFileTypes: true }).some((entry) => {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) return holdsOwn(path);
      if (!entry.isFile()) return false;
      const stub = placeholders.get(path);
      return stub === undefined || readRegularFile(root, path, name) !== stub;
    });
  const source = pathUnder(dir, name.split("/").slice(0, 2).join("/"));
  assertNoSymlinks(root, source, name);
  return existsSync(source) && lstatSync(source).isDirectory() && holdsOwn(source);
}

/**
 * `root` is the workspace: every path from it to a file is checked for symlinks, since
 * a pull request can commit one in place of a Terraform file or the directory itself.
 */
export function compareFiles(root: string, dir: string, shownDir: string, generated: readonly TerraformFile[]): FileState[] {
  return generated.map((file) => {
    const target = pathUnder(dir, file.name);
    const shown = `${shownDir.replace(/\/+$/, "")}/${file.name}`;
    if (!regularFileExists(root, target, shown)) {
      const status = !isManaged(file.name) && hasOwnCode(root, dir, file.name, generated) ? "replaced" : "missing";
      return { name: file.name, status, diff: unifiedDiff("", file.content, "/dev/null", `b/${shown}`) };
    }
    if (!isManaged(file.name)) return { name: file.name, status: "same", diff: "" };
    const committed = readRegularFile(root, target, shown);
    const diff = unifiedDiff(committed, file.content, `a/${shown}`, `b/${shown}`);
    return { name: file.name, status: diff === "" ? "same" : "different", diff };
  });
}

export type OtherConfiguration = {
  /** Files that change what a generated file says: an override file, or a `.tofu` file OpenTofu reads in its place. */
  overrides: string[];
  /** Other configuration files in the directory, which the check does not compare. */
  unmanaged: string[];
};

/** Configuration, and the variable files Terraform and OpenTofu load without being asked. */
const CONFIGURATION = /\.(tf|tofu)(\.json)?$|(^terraform|\.auto)\.tfvars(\.json)?$/;
const OVERRIDE = /(^|_)override\.(tf|tofu)(\.json)?$/;

/**
 * The configuration files directly in `dir` that the Action did not generate: Terraform and
 * OpenTofu merge every one of them with the generated files, and take variable values from
 * `terraform.tfvars` and `*.auto.tfvars`. Names they ignore (hidden and
 * editor backup files) are left out; a link counts, a directory does not.
 */
export function otherConfiguration(root: string, dir: string, generated: readonly TerraformFile[]): OtherConfiguration {
  const found: OtherConfiguration = { overrides: [], unmanaged: [] };
  assertNoSymlinks(root, dir, "terraform-dir");
  if (!existsSync(dir) || !lstatSync(dir).isDirectory()) return found;
  const names = new Set(generated.map((f) => f.name));
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const { name } = entry;
    if (entry.isDirectory() || names.has(name) || !CONFIGURATION.test(name)) continue;
    if (name.startsWith(".") || (name.startsWith("#") && name.endsWith("#"))) continue;
    const replaces = name.endsWith(".tofu") && names.has(`${name.slice(0, -".tofu".length)}.tf`);
    found[OVERRIDE.test(name) || replaces ? "overrides" : "unmanaged"].push(name);
  }
  found.overrides.sort();
  found.unmanaged.sort();
  return found;
}

/** Write the files that are not already in the directory as generated; returns the names written. */
export function writeFiles(root: string, dir: string, generated: readonly TerraformFile[], states: readonly FileState[]): string[] {
  const written: string[] = [];
  for (const file of generated) {
    if (states.find((s) => s.name === file.name)?.status === "same") continue;
    writeRegularFile(root, pathUnder(dir, file.name), file.content, file.name);
    written.push(file.name);
  }
  return written;
}

/** Replace a directory the Action owns (`_diagram/`) with the given files. */
export function replaceDirectory(root: string, dir: string, entries: readonly { name: string; content: string }[]): void {
  assertNoSymlinks(root, dir, "receipt directory");
  let existing: ReturnType<typeof lstatSync> | null = null;
  try {
    existing = lstatSync(dir);
  } catch {
    existing = null;
  }
  if (existing && !existing.isDirectory()) throw new ActionError(`${dir} exists and is not a directory`);
  rmSync(dir, { recursive: true, force: true });
  for (const entry of entries) {
    writeRegularFile(root, pathUnder(dir, entry.name), entry.content, entry.name);
  }
}
