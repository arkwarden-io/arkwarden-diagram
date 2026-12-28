// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { assessFeasibility } from "@arkwarden/diagram-engine/feasibility";
import { parseMermaid } from "@arkwarden/diagram-engine/interchange";
import { type Cloud, GENERATED_CLOUDS } from "@arkwarden/diagram-engine/model";
import { notKeptText } from "@arkwarden/diagram-engine/not-kept";
import { parseTerraform } from "@arkwarden/diagram-engine/parse";
import { templateModel, WORKSPACE_TEMPLATES } from "@arkwarden/diagram-engine/templates";
import { emitTerraform } from "@arkwarden/diagram-engine/terraform";

function read(source: string) {
  const result = parseTerraform(source);
  assert.ok(result.ok, result.ok ? "" : result.error);
  return result;
}

/** The same small estate, as each cloud's own code. */
const ESTATE: Record<Cloud, string> = {
  aws: `
resource "aws_db_instance" "main" {
  engine                  = "postgres"
  engine_version          = "15.7"
  instance_class          = "db.r7g.2xlarge"
  allocated_storage       = 500
  multi_az                = true
  backup_retention_period = 35
}
resource "aws_sqs_queue" "jobs" {
  visibility_timeout_seconds = 900
}
resource "aws_instance" "worker" {
  instance_type = "m7i.xlarge"
}
resource "aws_eks_cluster" "k" {
  name = "k"
}
resource "aws_lambda_function" "fn" {
  runtime     = "python3.12"
  memory_size = 2048
  timeout     = 300
}`,
  azure: `
resource "azurerm_postgresql_flexible_server" "main" {
  version               = "15"
  sku_name              = "MO_Standard_E8ds_v5"
  storage_mb            = 524288
  backup_retention_days = 35
  high_availability {
    mode = "ZoneRedundant"
  }
}
resource "azurerm_servicebus_queue" "jobs" {
  lock_duration = "PT5M"
}
resource "azurerm_kubernetes_cluster" "k" {
  name = "k"
}`,
  gcp: `
resource "google_sql_database_instance" "main" {
  database_version = "POSTGRES_15"
  settings {
    tier              = "db-custom-8-65536"
    availability_type = "REGIONAL"
    backup_configuration {
      backup_retention_settings {
        retained_backups = 35
      }
    }
  }
}
resource "google_container_cluster" "k" {
  name = "k"
}`,
};

const LOST: Record<Cloud, string[]> = {
  aws: [
    "aws_db_instance.main instance_class = db.r7g.2xlarge (size)",
    "aws_db_instance.main allocated_storage = 500 (size)",
    "aws_sqs_queue.jobs visibility_timeout_seconds = 900 (time limits)",
    "aws_instance.worker instance_type = m7i.xlarge (size)",
    "aws_lambda_function.fn memory_size = 2048 (size)",
    "aws_lambda_function.fn timeout = 300 (time limits)",
  ],
  azure: [
    "azurerm_postgresql_flexible_server.main sku_name = MO_Standard_E8ds_v5 (size)",
    "azurerm_postgresql_flexible_server.main storage_mb = 524288 (size)",
    "azurerm_servicebus_queue.jobs lock_duration = PT5M (time limits)",
  ],
  gcp: ["google_sql_database_instance.main tier = db-custom-8-65536 (size)"],
};

describe("settings the model does not keep", () => {
  for (const from of GENERATED_CLOUDS) {
    it(`names each one of an estate on ${from}, and none that is kept`, () => {
      assert.deepEqual(read(ESTATE[from]).notKept.map((n) => `${n.address} ${notKeptText(n)}`).sort(), [...LOST[from]].sort());
    });

    for (const to of GENERATED_CLOUDS) {
      it(`asks for a review of every component read from ${from} and written for ${to} that is not the same there`, () => {
        const { model } = read(ESTATE[from]);
        const { components, summary } = assessFeasibility(model, to);
        const plain = components.filter((c) => c.status === "buildable").map((c) => c.id);
        if (from !== to) {
          assert.deepEqual(plain, []);
          assert.doesNotMatch(summary, /All \d+ components can be built/);
        }
        const db = components.find((c) => c.kind === "postgres");
        assert.equal(db?.status, "needs-review");
        assert.match(db?.reason ?? "", /\(size\)/);
      });

      it(`keeps the standby and the long backups of a database read from ${from} and written for ${to}`, () => {
        const { model } = read(ESTATE[from]);
        const main = emitTerraform(model, to).files.find((f) => f.name === "main.tf")?.content ?? "";
        assert.match(main, { aws: /multi_az\s+= true/, azure: /mode\s+= "ZoneRedundant"/, gcp: /availability_type\s+= "REGIONAL"/ }[to]);
        assert.match(main, /(backup_retention_period|backup_retention_days|retained_backups)\s+= 35/);
        assert.match(main, /(engine_version|server_version|database_version)\s+= "(POSTGRES_)?15"/);
      });
    }
  }

  it("puts the names in the model and never the values", () => {
    const { model } = read(ESTATE.aws);
    const text = JSON.stringify(model);
    assert.match(text, /instance_class \(size\)/);
    for (const value of ["db.r7g.2xlarge", "m7i.xlarge", "2048", "900"]) assert.ok(!text.includes(value), value);
  });

  it("names a setting that is an expression without repeating the expression", () => {
    const { notKept } = read(`resource "aws_db_instance" "main" {\n  engine = "postgres"\n  instance_class = var.secret_name\n}`);
    assert.deepEqual(notKept, [{ address: "aws_db_instance.main", setting: "instance_class", value: null, about: "size" }]);
  });

  it("says nothing of Terraform it wrote itself", () => {
    for (const template of WORKSPACE_TEMPLATES) {
      for (const cloud of GENERATED_CLOUDS) {
        const source = emitTerraform(templateModel(template), cloud).files.filter((f) => f.name.endsWith(".tf")).map((f) => f.content).join("\n\n");
        // The plan a generated function runs on reads back as an app service of its own (DIA-16, product-output.test.ts), so its settings are held against the wrong kind.
        const notKept = read(source).notKept.filter((n) => n.address !== "module.functions_plan");
        assert.deepEqual(notKept, [], `${template.id} on ${cloud}`);
      }
    }
  });

  it("says that a virtual machine would become another kind of service", () => {
    const { model } = read(ESTATE.aws);
    const on = (cloud: Cloud) => assessFeasibility(model, cloud).components.find((c) => c.kind === "app-service")?.reason ?? "";
    assert.match(on("gcp"), /virtual machine .* App Engine is a different kind of service/);
    assert.doesNotMatch(on("aws"), /different kind of service/);
  });
});

describe("Kubernetes", () => {
  for (const label of ["Kubernetes cluster", "EKS cluster", "AKS", "GKE cluster", "Containers on Kubernetes cluster"]) {
    it(`is not swapped for the container service: ${label}`, () => {
      const result = parseMermaid(`flowchart LR\n  k[${label}] --> db[(Postgres)]`);
      assert.ok(result.ok);
      assert.equal(result.model.nodes.find((n) => n.id.startsWith("kubernetes"))?.kind, "kubernetes");
      for (const cloud of ["aws", "azure"] as const) {
        const { omitted, components } = assessFeasibility(result.model, cloud);
        assert.deepEqual(omitted, [label]);
        assert.equal(components.find((c) => c.kind === "kubernetes")?.suggestion, "containers");
      }
      assert.match(emitTerraform(result.model, "gcp").files[0]?.content ?? "", /google_container_cluster/);
    });
  }

  it("is read as Kubernetes from every cloud's code, and written as GKE", () => {
    for (const from of GENERATED_CLOUDS) {
      const { model } = read(ESTATE[from]);
      assert.equal(model.nodes.filter((n) => n.kind === "kubernetes").length, 1, from);
      assert.equal(model.nodes.filter((n) => n.kind === "containers").length, 0, from);
      assert.match(emitTerraform(model, "gcp").files.find((f) => f.name === "main.tf")?.content ?? "", /google_container_cluster/, from);
    }
  });
});

describe("the cloud of a file that only calls modules of its own", () => {
  const call = `module "db" {\n  source = "../modules/db"\n}\n`;
  for (const [cloud, provider] of [["aws", "aws"], ["azure", "azurerm"], ["gcp", "google"]] as const) {
    it(`is ${cloud} by the provider it configures or requires`, () => {
      assert.equal(read(`${call}provider "${provider}" {}`).cloud, cloud);
      assert.equal(read(`${call}terraform {\n  required_providers {\n    ${provider} = { source = "hashicorp/${provider}" }\n  }\n}`).cloud, cloud);
    });
  }
});
