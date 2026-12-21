// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { assembleModel, composeFromPrompt } from "@arkwarden/diagram-engine/engine";
import { GENERATED_CLOUDS } from "@arkwarden/diagram-engine/model";
import { PROVIDER_VERSIONS } from "@arkwarden/diagram-engine/provider-versions";
import { emitTerraform } from "@arkwarden/diagram-engine/terraform";
import { templateModel, WORKSPACE_TEMPLATES } from "@arkwarden/diagram-engine/templates";
import { BRIEFS } from "../scripts/emit-briefs.ts";
import { GCP_PLANS } from "../scripts/emit-plans.ts";
import { isHeldPin } from "../scripts/lib/pins.mjs";

/**
 * The provider constraint every generated plan carries, written out once so a change to one is a change to
 * this file and so is seen. `npm run refresh:providers` regenerates provider-versions.ts and keeps a held pin
 * (a bare MAJOR.MINOR.PATCH) as it is; a bump that is wanted fails here until this table agrees.
 *
 * The Azure provider is held on the 4.x line on purpose (commit 9a9bd12: HashiCorp releases after the
 * 5 December 2026 breach are not taken, and the registry's azurerm is now on 5.x).
 */
const EMITTED = {
  azure: { azurerm: "4.81.0" },
  aws: { aws: "6.75.0" },
  gcp: { google: "8.12.0", "google-beta": "8.12.0", archive: "2.8.1" },
} as const;

/** The `required_providers` entries of a document: name -> version. */
function requiredProviders(text: string): Record<string, string> {
  const block = text.match(/required_providers \{([\s\S]*?)\n {2}\}/)?.[1] ?? "";
  const found: Record<string, string> = {};
  for (const entry of block.matchAll(/^\s{4}(\S+) = \{\n\s+source\s+= "[^"]+"\n\s+version\s+= "([^"]+)"/gm)) {
    found[entry[1] as string] = entry[2] as string;
  }
  return found;
}

/** Every document the gate validates, per cloud: the briefs, the templates and the Google Cloud plans. */
function documents(cloud: (typeof GENERATED_CLOUDS)[number], tool: "terraform" | "opentofu") {
  const models = [
    ...BRIEFS.map((brief) => composeFromPrompt(brief).model),
    ...WORKSPACE_TEMPLATES.map((template) => templateModel(template)),
    ...(cloud === "gcp" ? GCP_PLANS.map((plan) => assembleModel(plan.kinds, undefined, true).model) : []),
  ];
  return models.map((model) => emitTerraform(model, cloud, tool).files.find((f) => f.name === "main.tf")?.content ?? "");
}

describe("the provider constraints the generator writes", () => {
  it("are the ones in provider-versions.ts, each an exact version (a held pin)", () => {
    assert.deepEqual(
      Object.fromEntries(Object.values(PROVIDER_VERSIONS).map((pin) => [pin.name, pin.version])),
      { azurerm: "4.81.0", aws: "6.75.0", google: "8.12.0", "google-beta": "8.12.0", archive: "2.8.1" },
    );
    for (const pin of Object.values(PROVIDER_VERSIONS)) assert.equal(isHeldPin(pin.version), true, `${pin.name} ${pin.version}`);
  });

  it("keep Azure on the 4.x line, until someone chooses to leave it", () => {
    assert.match(PROVIDER_VERSIONS.azure.version, /^4\./);
  });

  for (const tool of ["terraform", "opentofu"] as const) {
    for (const cloud of GENERATED_CLOUDS) {
      it(`write only those constraints into every ${cloud} document, for ${tool}`, () => {
        const seen = new Set<string>();
        const docs = documents(cloud, tool);
        assert.ok(docs.length >= BRIEFS.length + WORKSPACE_TEMPLATES.length);
        for (const [i, text] of docs.entries()) {
          const providers = requiredProviders(text);
          assert.ok(Object.keys(providers).length > 0, `document ${i} declares its providers`);
          for (const [name, version] of Object.entries(providers)) {
            assert.equal(version, (EMITTED[cloud] as Record<string, string>)[name], `${cloud} document ${i}: ${name}`);
            seen.add(name);
          }
        }
        // The main provider is in every document; the helpers only where a plan needs them.
        const main = Object.keys(EMITTED[cloud])[0] as string;
        assert.ok(seen.has(main), `${cloud} writes ${main}`);
        if (cloud === "gcp") assert.deepEqual([...seen].sort(), ["archive", "google", "google-beta"], "the Google plans reach both helpers");
      });
    }
  }

  it("bound the CLI the same for both tools: Terraform and OpenTofu 1.6 and later on AWS and Google Cloud, 1.11 and later on Azure", () => {
    const required = (cloud: (typeof GENERATED_CLOUDS)[number], tool: "terraform" | "opentofu") =>
      documents(cloud, tool)[0]?.match(/required_version = "([^"]+)"/)?.[1];
    for (const tool of ["terraform", "opentofu"] as const) {
      assert.equal(required("aws", tool), ">= 1.6, < 2.0");
      assert.equal(required("gcp", tool), ">= 1.6, < 2.0");
      assert.equal(required("azure", tool), ">= 1.11, < 2.0");
    }
  });
});
