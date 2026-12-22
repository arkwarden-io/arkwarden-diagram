// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { modelToSvg } from "@arkwarden/diagram-engine/diagram-svg";
import { composeFromPrompt } from "@arkwarden/diagram-engine/engine";
import { explainModel } from "@arkwarden/diagram-engine/explain";
import { assessFeasibility } from "@arkwarden/diagram-engine/feasibility";
import { addNode, fieldLabel, fieldsForKind, kindLabel, optionLabel } from "@arkwarden/diagram-engine/inspector";
import { KIND_DEFINITIONS, KIND_LABELS, readSpec } from "@arkwarden/diagram-engine/kinds";
import { EMPTY_MODEL, type InfraModel } from "@arkwarden/diagram-engine/model";
import { translateWithFallback } from "@arkwarden/diagram-engine/translate";

const silent = { info() {}, warn() {}, error() {} };

describe("kind names per cloud", () => {
  it("names a kind as the cloud names its service, and keeps the neutral name without one", () => {
    assert.equal(kindLabel("front-door", "aws"), "CloudFront + WAF");
    assert.equal(kindLabel("front-door", "gcp"), "Cloud CDN + Cloud Armor");
    assert.equal(kindLabel("front-door", "azure"), "Azure Front Door + WAF");
    assert.equal(kindLabel("front-door"), "Front Door + WAF");
    assert.equal(kindLabel("app-service", "aws"), "EC2 Instance");
    assert.equal(kindLabel("redis-cache", "aws"), "ElastiCache for Redis");
    assert.equal(kindLabel("object-storage", "gcp"), "Cloud Storage Bucket");
    // A Google-only kind keeps its neutral name where nothing builds it.
    assert.equal(kindLabel("kubernetes", "aws"), "Kubernetes Cluster");
    assert.equal(kindLabel("not-a-kind", "aws"), "not-a-kind");
    assert.equal(kindLabel("constructor", "aws"), "constructor");
  });

  it("keeps KIND_LABELS the cloud-neutral names", () => {
    assert.equal(KIND_LABELS["front-door"], "Front Door + WAF");
    assert.equal(KIND_LABELS["app-service"], "App Service");
  });

  it("names a kind on a cloud only where that cloud reads it", () => {
    for (const def of KIND_DEFINITIONS) {
      for (const cloud of Object.keys(def.labels ?? {}) as Array<"azure" | "aws" | "gcp">) {
        assert.ok(readSpec(def.kind, cloud), `${def.kind} has a ${cloud} name but no ${cloud} spec`);
      }
    }
  });

  it("names every kind Azure builds as Microsoft names its service", () => {
    for (const def of KIND_DEFINITIONS) {
      if (!def.azure) continue;
      assert.ok(def.labels?.azure, `${def.kind} has an Azure spec but no Azure name`);
    }
    assert.equal(kindLabel("containers", "azure"), "Azure Container Apps");
    assert.equal(kindLabel("queue", "azure"), "Azure Service Bus Queue");
    assert.equal(kindLabel("nosql", "azure"), "Azure Cosmos DB");
    assert.equal(kindLabel("key-vault", "azure"), "Azure Key Vault");
    // A kind Azure does not build keeps its neutral name there.
    assert.equal(kindLabel("kubernetes", "azure"), "Kubernetes Cluster");
  });

  it("names a component added by hand as the diagram's cloud does", () => {
    assert.equal(addNode(EMPTY_MODEL, "front-door", undefined, "aws")?.model.nodes[0]?.label, "CloudFront + WAF");
    assert.equal(addNode(EMPTY_MODEL, "front-door")?.model.nodes[0]?.label, "Front Door + WAF");
  });

  it("names the components a brief adds, and the reply, as the target cloud does", async () => {
    const turn = composeFromPrompt("A web app with a Redis cache", EMPTY_MODEL, "aws");
    const labels = turn.model.nodes.map((n) => n.label);
    assert.ok(labels.includes("CloudFront + WAF"), labels.join(", "));
    assert.ok(labels.includes("ElastiCache for Redis"), labels.join(", "));
    assert.ok(!labels.includes("Front Door + WAF"));
    assert.match(turn.reply, /CloudFront \+ WAF/);

    // A brief that names a cloud wins over the target.
    const named = composeFromPrompt("A web app on Google Cloud", EMPTY_MODEL, "aws");
    assert.ok(named.model.nodes.some((n) => n.label === "Cloud CDN + Cloud Armor"));

    // No target and no cloud named: the neutral names, as before.
    const plain = composeFromPrompt("A web app with a Redis cache");
    assert.ok(plain.model.nodes.some((n) => n.label === "Cache for Redis"));

    const fallback = await translateWithFallback({ prompt: "A web app", managed: null, log: silent, cloud: "gcp" });
    assert.ok(fallback.model.nodes.some((n) => n.label === "App Engine"));
  });

  it("offers an Azure-only field on Azure alone, and names options in the cloud's words", () => {
    const keys = (cloud?: "azure" | "aws" | "gcp") => fieldsForKind("object-storage", cloud).map((f) => f.key);
    assert.deepEqual(keys("azure"), ["Redundancy"]);
    assert.deepEqual(keys("aws"), []);
    assert.deepEqual(keys("gcp"), []);
    assert.deepEqual(keys(), ["Redundancy"]);

    const tier = fieldsForKind("app-service", "aws").find((f) => f.key === "Compute tier");
    assert.ok(tier);
    assert.equal(optionLabel(tier, "Standard (P1v3)", "aws"), "Standard (t3.medium)");
    assert.equal(optionLabel(tier, "Standard (P1v3)", "azure"), "Standard (P1v3)");
    assert.equal(optionLabel(tier, "Standard (P1v3)"), "Standard (P1v3)");
    assert.equal(optionLabel(tier, "toString", "aws"), "toString");

    const sku = fieldsForKind("redis-cache", "aws")[0];
    assert.ok(sku);
    assert.equal(fieldLabel(sku, "aws"), "Node type");
    assert.equal(fieldLabel(sku, "azure"), "Cache SKU");
    assert.equal(optionLabel(sku, "Premium (P1)", "gcp"), "Standard HA (5 GB)");
  });

  it("names only real options in every field's display table", () => {
    for (const def of KIND_DEFINITIONS) {
      for (const field of def.fields) {
        for (const words of Object.values(field.display ?? {})) {
          for (const option of Object.keys(words?.options ?? {})) {
            assert.ok(field.options?.includes(option), `${def.kind} ${field.key}: ${option} is not an option`);
          }
        }
      }
    }
  });
});

describe("text written for a known cloud", () => {
  const model: InfraModel = {
    nodes: [
      { id: "cache", kind: "redis-cache", category: "storage", label: "Sessions", flag: null, attributes: { "Cache SKU": "Basic (C0)" } },
      { id: "bucket", kind: "object-storage", category: "storage", label: "Uploads", flag: null, attributes: { Redundancy: "Zone (ZRS)" } },
    ],
    edges: [],
    topology: "derived",
  };

  it("draws each card's kind in the cloud's words", () => {
    const aws = modelToSvg(model, { cloud: "aws" });
    assert.match(aws, /ElastiCache for Redis/);
    assert.doesNotMatch(aws, />Cache for Redis</);
    assert.match(modelToSvg(model), /Cache for Redis/);
  });

  it("explains attributes in the cloud's words and leaves out a field the cloud does not read", () => {
    const aws = explainModel(model, "aws");
    assert.match(aws, /node type Basic \(cache\.t3\.micro\)/);
    assert.doesNotMatch(aws, /redundancy/);
    assert.match(explainModel(model, "azure"), /redundancy Zone \(ZRS\)/);
  });

  it("suggests a kind by the cloud's name for it", () => {
    const unsupported: InfraModel = {
      nodes: [
        { id: "db", kind: "postgres", category: "storage", label: "Orders", flag: null },
        { id: "x", kind: "external", category: "compute", label: "nginx reverse proxy", flag: null },
      ],
      edges: [],
      topology: "derived",
    };
    assert.match(assessFeasibility(unsupported, "aws").summary, /could be CloudFront \+ WAF/);
  });
});
