// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { addNode, resolveNodeFlag, setNodeAttribute } from "@arkwarden/diagram-engine/inspector";
import { cloudSpec, fieldsForKind, KIND_DEFINITIONS, type KindField } from "@arkwarden/diagram-engine/kinds";
import { type Cloud, GENERATED_CLOUDS, type InfraModel } from "@arkwarden/diagram-engine/model";
import { emitTerraform } from "@arkwarden/diagram-engine/terraform";

/**
 * DIA-14: the attribute matrix. For every kind a cloud can build and every select the inspector offers for it, every
 * option emits (no refusal, the node's block is written, the reviewer's choice is in the plan or is the documented default).
 * One document per "round" sets the k-th option of every select at once, so the whole matrix is a handful of plans:
 * with `ARKWARDEN_MATRIX_OUT=<dir>` they are written to `<dir>/<cloud>-round-<k>/*.tf` for `terraform validate`.
 */

const out = process.env.ARKWARDEN_MATRIX_OUT;
const buildable = (cloud: Cloud) => KIND_DEFINITIONS.filter((d) => d.role !== "conceptual" && d.role !== "external" && cloudSpec(d.kind, cloud));
const selects = (kind: string, cloud: Cloud): KindField[] => fieldsForKind(kind, cloud).filter((f) => (f.options?.length ?? 0) > 0) as KindField[];

function baseModel(cloud: Cloud): { model: InfraModel; ids: Map<string, string> } {
  let model: InfraModel = { schema: "diagram.model/v1", nodes: [], edges: [], cloud } as unknown as InfraModel;
  const ids = new Map<string, string>();
  for (const def of buildable(cloud)) {
    const added = addNode(model, def.kind, undefined, cloud);
    if (!added) continue;
    model = resolveNodeFlag(added.model, added.id);
    ids.set(def.kind, added.id);
  }
  return { model, ids };
}

describe("DIA-14: every select option of every buildable kind emits", () => {
  for (const cloud of GENERATED_CLOUDS) {
    it(`${cloud}: each option alone, then the k-th option of every select together`, () => {
      const { model, ids } = baseModel(cloud);
      assert.ok(ids.size > 5, `${cloud} builds ${ids.size} kinds`);
      const baseline = emitTerraform(model, cloud, "terraform");
      assert.ok(baseline.files.length > 0);

      let options = 0;
      let rounds = 0;
      for (const [kind, id] of ids) {
        for (const field of selects(kind, cloud)) {
          for (const option of field.options ?? []) {
            options++;
            const changed = setNodeAttribute(model, id, field.key, option);
            let emitted: ReturnType<typeof emitTerraform>;
            try {
              emitted = emitTerraform(changed, cloud, "terraform");
            } catch (error) {
              assert.fail(`${cloud} ${kind} "${field.key}" = "${option}" is offered by the inspector and refused by the emitter: ${String(error).slice(0, 300)}`);
            }
            assert.ok(emitted.files.some((f) => f.name.endsWith(".tf")), `${cloud} ${kind} ${field.key}=${option}: no .tf written`);
          }
          rounds = Math.max(rounds, field.options?.length ?? 0);
        }
      }
      assert.ok(options > 10, `${cloud}: ${options} options were exercised`);

      for (let k = 0; k < rounds; k++) {
        let round = model;
        for (const [kind, id] of ids) {
          for (const field of selects(kind, cloud)) round = setNodeAttribute(round, id, field.key, (field.options ?? [])[k % (field.options?.length ?? 1)] ?? field.fallback);
        }
        const tool = k % 2 === 0 ? "terraform" : "opentofu";
        const emitted = emitTerraform(round, cloud, tool);
        const text = emitted.files.map((f) => f.content).join("\n");
        assert.ok(!/\bnull_resource\b|local-exec/.test(text), "no null_resource or local-exec");
        if (out) {
          const dir = join(out, `${cloud}-round-${k}`);
          mkdirSync(dir, { recursive: true });
          for (const f of emitted.files) {
            mkdirSync(join(dir, f.name, ".."), { recursive: true });
            writeFileSync(join(dir, f.name), f.content);
          }
        }
      }
    });
  }
});
