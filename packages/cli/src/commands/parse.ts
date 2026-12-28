// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import { parseArgs } from "node:util";

import { notKeptText } from "@arkwarden/diagram-engine/not-kept";
import { parseTerraform } from "@arkwarden/diagram-engine/parse";

import { CommandError, type Io, isDirectory, listDirectory, readText, UsageError, writeText } from "../io.ts";
import { modelDocument } from "../model-file.ts";

/** How many resources with no node are named on stderr before the rest are counted. */
const MAX_NOT_DRAWN = 20;

const PARSE_HELP = `Usage: arkwarden-diagram parse <dir | file.tf ...> [-o model.json] [options]

Read Terraform and write the diagram model it describes. A directory contributes its
*.tf and *.tofu files (JSON-syntax *.tf.json files are listed on stderr as not read); resources
the registry has no component for are listed on stderr, saying which are not drawn, and so are
settings (size, backups, high availability, version, time limits) that the model does not keep.

Options:
  -o, --output <file>  where to write model.json (default: standard output)
  --json               with -o, print a machine-readable summary
  -h, --help           show this help
`;

/** How many settings that were not kept are named on stderr before the rest are counted. */
const MAX_NOT_KEPT_LINES = 40;

/** Terraform written as JSON (`*.tf.json`, `*.tofu.json`): a different syntax the reader does not take. */
const isJsonSyntax = (name: string) => name.endsWith(".tf.json") || name.endsWith(".tofu.json");

/**
 * The files an argument names: itself, or a directory's own `.tf` and `.tofu` files (HCL both; a `.tf` is left
 * out where a `.tofu` of the same name stands in for it, as OpenTofu loads them). The JSON-syntax files of a
 * directory are listed in `skipped`, never silently passed over.
 */
function terraformFiles(io: Io, path: string): { files: string[]; skipped: string[] } {
  if (!isDirectory(io, path)) {
    if (isJsonSyntax(path)) throw new CommandError(`${path} is Terraform in JSON syntax, which is not read: give the .tf or .tofu files`);
    return { files: [path], skipped: [] };
  }
  const dir = path.replace(/[\\/]+$/, "");
  const names = listDirectory(io, path);
  const files = names
    .filter((name) => name.endsWith(".tofu") || (name.endsWith(".tf") && !names.includes(`${name.slice(0, -3)}.tofu`)))
    .map((name) => `${dir}/${name}`);
  if (files.length === 0) throw new CommandError(`no .tf or .tofu files in ${path}`);
  return { files, skipped: names.filter(isJsonSyntax).map((name) => `${dir}/${name}`) };
}

export async function parse(argv: string[], io: Io): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      output: { type: "string", short: "o" },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    allowPositionals: true,
  });
  if (values.help) {
    io.out(PARSE_HELP);
    return 0;
  }
  if (positionals.length === 0) throw new UsageError("give a directory or one or more .tf files");

  const named = positionals.map((path) => terraformFiles(io, path));
  for (const file of named.flatMap((n) => n.skipped)) io.err(`not read: ${file} (Terraform in JSON syntax is not read)\n`);
  const source = named
    .flatMap((n) => n.files)
    .map((path) => readText(io, path))
    .join("\n\n");
  const read = parseTerraform(source);
  if (!read.ok) throw new CommandError(read.error);

  const document = modelDocument(read.model, read.cloud);
  const notDrawn = new Set(read.notDrawn.map((r) => r.address));
  for (const item of read.untranslated) if (!notDrawn.has(item)) io.err(`not translated: ${item}\n`);
  for (const r of read.notDrawn.slice(0, MAX_NOT_DRAWN)) io.err(`not drawn: ${r.address} (${r.reason})\n`);
  if (read.notDrawn.length > MAX_NOT_DRAWN) {
    io.err(`not drawn: and ${read.notDrawn.length - MAX_NOT_DRAWN} more (--json with -o lists them all)\n`);
  }
  for (const s of read.notKept.slice(0, MAX_NOT_KEPT_LINES)) io.err(`not kept: ${s.address}: ${notKeptText(s)}\n`);
  if (read.notKept.length > MAX_NOT_KEPT_LINES) {
    io.err(`not kept: and ${read.notKept.length - MAX_NOT_KEPT_LINES} more settings (--json with -o lists them all)\n`);
  }
  if (read.model.edges.length === 0) io.err("no reference between the components was read, so no connection is drawn\n");

  if (values.output === undefined) {
    io.out(document);
    return 0;
  }
  writeText(io, values.output, document);
  if (values.json) {
    const summary = {
      cloud: read.cloud,
      output: values.output,
      nodes: read.model.nodes.length,
      edges: read.model.edges.length,
      untranslated: read.untranslated,
      notDrawn: read.notDrawn,
      notKept: read.notKept,
    };
    io.out(`${JSON.stringify(summary, null, 2)}\n`);
  } else {
    io.out(
      `wrote ${values.output} (${read.cloud}, ${read.model.nodes.length} components, ${read.model.edges.length} connections)\n`,
    );
  }
  return 0;
}
