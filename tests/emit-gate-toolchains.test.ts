// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

/**
 * The emitted-Terraform gate runs on more than the one Terraform release: an OpenTofu leg on every pull request
 * and a nightly leg on the newest OpenTofu. These hold that those legs exist, run the gate the same way, and cannot
 * pass on a machine that has no such binary.
 */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const ci = read(".github/workflows/ci.yml");
const nightly = read(".github/workflows/nightly-toolchains.yml");
const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };

/** The text of one job: from its key to the next job's, or the end. */
function job(workflow: string, name: string): string {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  assert.notEqual(start, -1, `job ${name}`);
  const rest = workflow.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return next === -1 ? rest : rest.slice(0, next + 1);
}

describe("the OpenTofu leg of the emit gate", () => {
  it("runs fmt, init and validate through tofu, as a script and as a pull-request job", () => {
    assert.equal(pkg.scripts["validate:emit:tofu"], "node scripts/validate-emit.ts --bin=tofu --toolchain-only");
    const text = job(ci, "generated-opentofu");
    assert.match(text, /uses: opentofu\/setup-opentofu@[0-9a-f]{40} # v/);
    assert.match(text, /tofu_version: "\d+\.\d+\.\d+"/, "one OpenTofu release, named");
    assert.match(text, /run: npm run validate:emit:tofu$/m);
    assert.match(text, /tofu_wrapper: false/);
  });

  it("leaves the Terraform leg on the held 1.17.3, with the scanners", () => {
    const text = job(ci, "generated-terraform");
    assert.match(text, /terraform_version: "1\.17\.3"/);
    assert.match(text, /run: npm run validate:emit$/m);
  });

  it("covers every generated cloud, because the gate does and the OpenTofu leg passes no --cloud", () => {
    assert.doesNotMatch(pkg.scripts["validate:emit:tofu"] ?? "", /--cloud/);
    assert.doesNotMatch(job(ci, "generated-opentofu"), /--cloud/);
  });

  it("fails, rather than passes every document, when the binary it was told to use is not installed", () => {
    const run = spawnSync(process.execPath, ["scripts/validate-emit.ts", "--bin=arkwarden-no-such-binary", "--toolchain-only"], {
      cwd: new URL("..", import.meta.url),
      encoding: "utf8",
      timeout: 60_000,
    });
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stderr, /arkwarden-no-such-binary is not installed/);
    assert.doesNotMatch(run.stdout, /PASS/);
  });
});

describe("the nightly toolchain workflow", () => {
  it("runs on a schedule and by hand, and reads nothing but the repository", () => {
    assert.match(nightly, /^on:\n {2}schedule:\n {4}- cron: "\d+ \d+ \* \* \*"\n {2}workflow_dispatch:/m);
    assert.match(nightly, /^permissions: \{\}$/m);
    assert.match(nightly, /^ {4}permissions:\n {6}contents: read$/m);
    assert.doesNotMatch(nightly, /secrets\./);
  });

  it("takes the newest OpenTofu the generated required_version allows, and Terraform at the hold", () => {
    assert.match(nightly, /tool: terraform\n\s+version: "1\.17\.3"/);
    assert.match(nightly, /tool: opentofu\n\s+version: "<2\.0\.0"/);
    assert.match(nightly, /--toolchain-only --bin="\$BIN"/);
  });

  it("pins every action it uses to a full commit, like the rest of the repository", () => {
    const uses = [...nightly.matchAll(/^\s+(?:- )?uses: (\S+)/gm)].map((m) => m[1] as string);
    assert.ok(uses.length >= 4);
    for (const action of uses) assert.match(action, /@[0-9a-f]{40}$/, action);
  });
});

describe("the emit gate's tflint step", () => {
  const gate = read("scripts/validate-emit.ts");
  const tflint = gate.slice(gate.indexOf('id: "tflint"'), gate.indexOf('id: "trivy"'));

  it("does not force tflint to exit 0, so an issue it finds fails the gate", () => {
    assert.notEqual(tflint, "");
    assert.doesNotMatch(tflint, /--force/);
  });

  it("reads tflint's exit 2 as findings and any other non-zero exit as a crash", () => {
    assert.match(tflint, /code === 0 \? "clean" : code === TFLINT_FINDINGS_EXIT \? "findings" : "crash"/);
    assert.match(gate, /const TFLINT_FINDINGS_EXIT = 2;/);
  });
});
