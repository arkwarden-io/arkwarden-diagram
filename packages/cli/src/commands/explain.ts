// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import { parseArgs } from "node:util";

import { explainModel } from "@arkwarden/diagram-engine/explain";
import { assessFeasibility } from "@arkwarden/diagram-engine/feasibility";
import { emitTerraform } from "@arkwarden/diagram-engine/terraform";

import { type Io, UsageError } from "../io.ts";
import { DEFAULT_CLOUD, parseCloud, readModel } from "../model-file.ts";

const EXPLAIN_HELP = `Usage: arkwarden-diagram explain <model.json> [options]

Describe a model in plain English: what it builds, the path a request takes through it
and what still needs confirming. Deterministic, the same text the review gate shows.

Options:
  --cloud aws|azure|gcp  override the cloud the model file names (default: azure)
  --json                 print the description with its cloud and omissions
  -h, --help             show this help
`;

export async function explain(argv: string[], io: Io): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      cloud: { type: "string" },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    allowPositionals: true,
  });
  if (values.help) {
    io.out(EXPLAIN_HELP);
    return 0;
  }
  const [path, ...extra] = positionals;
  if (path === undefined || extra.length > 0) throw new UsageError("give exactly one model.json");

  const { model, cloud: documentCloud } = readModel(io, path);
  const cloud = parseCloud(values.cloud) ?? documentCloud ?? DEFAULT_CLOUD;
  // Emitting the plan refuses values that cannot be used, as the review gate
  // does. A model file doesn't say where it runs (one parsed from Terraform
  // keeps no region), so the region a generated plan defaults to is not stated.
  emitTerraform(model, cloud);
  const explanation = explainModel(model, cloud);

  if (values.json) {
    const { omitted } = assessFeasibility(model, cloud);
    io.out(`${JSON.stringify({ cloud, explanation, omitted }, null, 2)}\n`);
  } else {
    io.out(`${explanation}\n`);
  }
  return 0;
}
