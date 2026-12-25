// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { InfraModel } from "@arkwarden/diagram-engine/model";
import { parseTerraform } from "@arkwarden/diagram-engine/parse";

function parsed(source: string): { model: InfraModel; untranslated: string[] } {
  const result = parseTerraform(source);
  if (!result.ok) assert.fail(result.error);
  return result;
}

const edgePairs = (model: InfraModel) => model.edges.map((e) => `${e.source}->${e.target}`).sort();

describe("parseTerraform: what the wiring is", () => {
  it("follows a reference through a local", () => {
    const { model } = parsed(`
locals {
  queue_url = aws_sqs_queue.q.url
  indirect  = local.queue_url
}
resource "aws_sqs_queue" "q" {
  name = "q"
}
resource "aws_instance" "via_local" {
  user_data = local.indirect
}
`);
    assert.ok(edgePairs(model).includes("app-service-via-local->queue-q"), edgePairs(model).join());
  });

  it("does not loop on locals that read each other", () => {
    const { model } = parsed(`
locals {
  a = local.b
  b = local.a
}
resource "aws_sqs_queue" "q" {
  name = "q"
}
resource "aws_instance" "i" {
  user_data = local.a
}
`);
    assert.deepEqual(edgePairs(model), ["internet->app-service-i"]);
  });

  it("draws a module it cannot read, with the wire to and from it", () => {
    const { model } = parsed(`
module "vpc" {
  source = "./modules/vpc"
  bucket = aws_s3_bucket.logs.id
}
resource "aws_s3_bucket" "logs" {
  bucket = "logs"
}
resource "aws_instance" "web" {
  subnet_id = module.vpc.subnet_id
}
`);
    const external = model.nodes.find((n) => n.kind === "external");
    assert.equal(external?.id, "external-vpc");
    assert.ok(external?.flag);
    assert.deepEqual(edgePairs(model), ["app-service-web->external-vpc", "external-vpc->object-storage-logs", "internet->app-service-web"]);
  });

  it("passes the wiring through a resource it has no component for", () => {
    const { model, untranslated } = parsed(`
resource "aws_sqs_queue" "q" {
  name = "q"
}
resource "aws_foo" "between" {
  target = aws_sqs_queue.q.arn
}
resource "aws_instance" "web" {
  user_data = aws_foo.between.id
}
`);
    assert.ok(edgePairs(model).includes("app-service-web->queue-q"), edgePairs(model).join());
    assert.deepEqual(untranslated, ["aws_foo.between"]);
  });

  it("draws no edge it did not read", () => {
    const { model } = parsed(`
resource "aws_s3_bucket" "a" {
  bucket = "a"
}
resource "aws_sqs_queue" "q" {
  name = "q"
}
`);
    assert.deepEqual(model.edges, []);
    assert.equal(model.topology, "manual");
    assert.equal(model.nodes.some((n) => n.kind === "internet"), false);
  });

  it("puts the Internet at what faces it, not at the first component nothing points at", () => {
    const { model } = parsed(`
resource "aws_lb" "web" {
  name = "web"
}
resource "aws_s3_bucket" "logs" {
  bucket = "logs"
}
resource "aws_instance" "app" {
  user_data = aws_lb.web.dns_name
}
`);
    const internet = model.edges.filter((e) => e.source === "internet");
    assert.deepEqual(internet.map((e) => e.target), ["load-balancer-web"]);
    assert.equal(internet[0]?.origin, "derived");
  });

  it("gives a file with no front door no Internet edge", () => {
    const { model } = parsed(`
resource "aws_sqs_queue" "q" {
  name = "q"
}
resource "aws_s3_bucket" "b" {
  bucket = "b"
  tags   = { queue = aws_sqs_queue.q.arn }
}
`);
    assert.equal(model.edges.some((e) => e.source === "internet"), false);
  });

  it("draws a database whose engine it cannot read, flagged, instead of dropping it", () => {
    const { model, untranslated } = parsed(`
resource "aws_s3_bucket" "b" {
  bucket = "b"
}
resource "aws_db_instance" "d" {
  engine = var.engine
}
resource "aws_instance" "app" {
  user_data = aws_db_instance.d.address
}
resource "aws_db_instance" "pg" {
  engine = "postgres"
}
`);
    const drawn = model.nodes.find((n) => n.label === "aws_db_instance d");
    assert.equal(drawn?.kind, "external");
    assert.ok(drawn?.flag?.reason.includes("aws_db_instance"));
    assert.ok(model.nodes.some((n) => n.kind === "postgres"));
    assert.ok(edgePairs(model).includes(`app-service-app->${drawn?.id}`), edgePairs(model).join());
    assert.deepEqual(untranslated, ["aws_db_instance.d"]);
  });

  it("draws a file whose only component it cannot tell apart, instead of refusing the file", () => {
    const { model, untranslated } = parsed(`
resource "aws_db_instance" "d" {
  engine = var.engine
}
`);
    assert.deepEqual(model.nodes.map((n) => [n.kind, n.label, Boolean(n.flag)]), [["external", "aws_db_instance d", true]]);
    assert.deepEqual(untranslated, ["aws_db_instance.d"]);
  });

  it("draws a resource of a type no component is built from, flagged, with the wire to and from it", () => {
    const { model, untranslated } = parsed(`
resource "aws_kms_key" "k" {
  description = "k"
}
resource "aws_rds_cluster" "aurora" {
  engine     = "aurora-postgresql"
  kms_key_id = aws_kms_key.k.arn
}
resource "aws_instance" "app" {
  user_data = aws_rds_cluster.aurora.endpoint
}
`);
    const drawn = model.nodes.find((n) => n.label === "aws_rds_cluster aurora");
    assert.equal(drawn?.id, "external-aurora");
    assert.equal(drawn?.kind, "external");
    assert.ok(drawn?.flag?.reason.includes("aws_rds_cluster"));
    const pairs = edgePairs(model);
    assert.ok(pairs.includes("app-service-app->external-aurora"), pairs.join());
    const key = model.nodes.find((n) => n.id !== "external-aurora" && n.id !== "app-service-app" && n.id !== "internet")?.id;
    assert.ok(pairs.includes(`external-aurora->${key}`), pairs.join());
    assert.equal(pairs.includes(`app-service-app->${key}`), false, pairs.join());
    assert.deepEqual(untranslated, ["aws_rds_cluster.aurora"]);
  });

  it("draws a file whose only resources are of types no component is built from", () => {
    const { model, untranslated } = parsed(`
resource "aws_rds_cluster" "aurora" {
  engine = "aurora-mysql"
}
`);
    assert.deepEqual(model.nodes.map((n) => [n.id, n.label, Boolean(n.flag)]), [["external-aurora", "aws_rds_cluster aurora", true]]);
    assert.deepEqual(untranslated, ["aws_rds_cluster.aurora"]);
  });

  it("does not draw glue or a part of another resource, and passes the wiring through them", () => {
    const { model, untranslated } = parsed(`
resource "aws_sns_topic" "t" {
  name = "t"
}
resource "aws_sns_topic_subscription" "s" {
  topic_arn = aws_sns_topic.t.arn
}
resource "random_id" "suffix" {
  byte_length = 4
}
resource "aws_instance" "app" {
  user_data = aws_sns_topic_subscription.s.arn
}
`);
    assert.deepEqual(model.nodes.filter((n) => n.kind === "external").map((n) => n.label), ["aws_sns_topic t"]);
    assert.ok(edgePairs(model).includes("app-service-app->external-t"), edgePairs(model).join());
    assert.deepEqual(untranslated.sort(), ["aws_sns_topic.t", "aws_sns_topic_subscription.s", "random_id.suffix"]);
  });

  it("does not draw a resource the policy reader took as a grant as a component of its own", () => {
    const { model, untranslated } = parsed(`
resource "aws_ecr_repository_policy" "p" {
  repository = var.repo
  policy     = jsonencode({ Statement = [{ Effect = "Allow", Principal = "*", Action = "ecr:BatchGetImage" }] })
}
`);
    assert.equal(model.nodes.some((n) => n.label.startsWith("aws_ecr_repository_policy")), false);
    assert.deepEqual(edgePairs(model), ["principal-aws-anyone->any-resource"]);
    assert.deepEqual(untranslated, []);
  });

  it("draws a file whose only blocks are module calls it has no component for", () => {
    const { model } = parsed(`
module "thing" {
  source = "example/thing/aws"
}
`);
    assert.deepEqual(model.nodes.map((n) => [n.kind, Boolean(n.flag)]), [["external", true]]);
  });
});

describe("parseTerraform: order does not matter", () => {
  const bucket = (name: string) => `resource "aws_s3_bucket" "${name}" {\n  bucket = "${name}"\n}\n`;
  const lb = (name: string) => `resource "aws_lb" "${name}" {\n  name = "${name}"\n}\n`;
  const queue = 'resource "aws_sqs_queue" "q" {\n  name = "q"\n}\n';
  // `web_internal_http` is named for `web` by its prefix, and wired to `web_internal` by its reference.
  const listener = 'resource "aws_lb_listener" "web_internal_http" {\n  load_balancer_arn = aws_lb.web_internal.arn\n  forward_to        = aws_sqs_queue.q.arn\n}\n';

  it("gives each of several components of a kind the same id in any order", () => {
    const a = parsed(bucket("app") + bucket("app_logs") + queue);
    const b = parsed(queue + bucket("app_logs") + bucket("app"));
    const ids = (m: InfraModel) => m.nodes.map((n) => n.id).sort();
    assert.deepEqual(ids(a.model), ids(b.model));
    assert.deepEqual(ids(a.model), ["object-storage-app", "object-storage-app-logs", "queue-q"]);
  });

  it("attaches a secondary block to the component its reference names, not the first whose name prefixes it", () => {
    for (const source of [lb("web") + lb("web_internal") + listener + queue, listener + queue + lb("web_internal") + lb("web")]) {
      const pairs = edgePairs(parsed(source).model);
      assert.ok(pairs.includes("load-balancer-web-internal->queue-q"), pairs.join());
      assert.equal(pairs.includes("load-balancer-web->queue-q"), false, pairs.join());
    }
  });

  it("names a component that is alone by its Terraform name, and keeps that id when a second of its kind is added", () => {
    assert.deepEqual(parsed(bucket("whatever")).model.nodes.map((n) => n.id), ["object-storage-whatever"]);
    const ids = parsed(bucket("whatever") + bucket("other")).model.nodes.map((n) => n.id);
    assert.ok(ids.includes("object-storage-whatever"), ids.join());
  });
});

describe("parseTerraform: the model fits the model", () => {
  it("refuses a file with more components than a model holds, naming the limit", () => {
    const source = Array.from({ length: 350 }, (_, i) => `resource "aws_s3_bucket" "b${i}" {\n  bucket = "b${i}"\n}\n`).join("");
    const result = parseTerraform(source);
    assert.equal(result.ok, false);
    assert.match(result.ok ? "" : result.error, /350 components are more than the 300/);
  });
});

describe("parseTerraform: what is not drawn is said", () => {
  it("reports a resource with no node, with its type and why", () => {
    const result = parseTerraform(`
resource "aws_instance" "web" {
  ami = "ami-1"
}
resource "acme_widget" "w" {
  target = aws_instance.web.id
}
resource "random_id" "suffix" {
  byte_length = 4
}
`);
    if (!result.ok) assert.fail(result.error);
    assert.deepEqual(result.notDrawn, [
      { type: "acme_widget", address: "acme_widget.w", reason: "the reader does not know this type" },
      { type: "random_id", address: "random_id.suffix", reason: "read for its wiring only, not as a component of its own" },
    ]);
  });

  it("names a written-out engine no component is built from, rather than calling it unreadable", () => {
    const { model } = parsed(`
resource "aws_db_instance" "legacy" {
  engine = "mariadb"
}
`);
    const node = model.nodes.find((n) => n.id === "external-legacy");
    assert.match(node?.flag?.reason ?? "", /with engine "mariadb"/);
  });
});
