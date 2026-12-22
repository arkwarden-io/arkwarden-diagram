// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

/**
 * DIA-37: the pinned install (`action/install-cli/action.yml`) fails closed. Its two shell steps are run as written
 * under bash, with a `curl` that serves a local file (and records the URL) and a `gh` that passes or fails, so no
 * network and no GitHub are involved: a wrong SHA-256, a failed attestation, a Windows runner, an old Node and
 * malformed inputs each stop the install, and the file a wrong hash fetched is removed.
 */

const yaml = readFileSync(join(import.meta.dirname, "..", "action", "install-cli", "action.yml"), "utf8");
const steps = yaml.slice(yaml.indexOf("\nruns:")).split("\n    - name: ").slice(1);
function script(name: string): string {
  const step = steps.find((s) => s.startsWith(name));
  assert.ok(step, `no step "${name}"`);
  const run = step.split("\n      run: |\n")[1];
  assert.ok(run, `step "${name}" has no run block`);
  return run
    .split("\n")
    .map((line) => line.replace(/^ {8}/, ""))
    .join("\n");
}
const CHECK = script("Check the inputs and the runner");
const INSTALL = script("Download and check the file");

const root = mkdtempSync(join(tmpdir(), "arkwarden-install-cli-test-"));
after(() => { if (!process.env.KEEP_TEST_DIRS) rmSync(root, { recursive: true, force: true }); });
let n = 0;

const CLI_FILE = (version: string) => `// a stand-in CLI\nconsole.log(${JSON.stringify(version)});\n`;
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

type Setup = { version?: string; sha256?: string; verify?: string; os?: string; gh?: "pass" | "fail" | "absent"; node?: number; served?: string };

function execute(which: string, o: Setup) {
  const dir = join(root, `r${n++}`);
  const bin = join(dir, "bin");
  const temp = join(dir, "temp");
  mkdirSync(bin, { recursive: true });
  mkdirSync(temp, { recursive: true });
  const version = o.version ?? "0.2.2";
  const served = o.served ?? CLI_FILE(version);
  writeFileSync(join(dir, "served.mjs"), served);
  writeFileSync(join(dir, "urls"), "");
  const real = process.execPath;
  // curl: records the URL, writes the served file to --output.
  writeFileSync(join(bin, "curl"), `#!/bin/bash\nout=""; url=""\nwhile [ $# -gt 0 ]; do case "$1" in --output) out="$2"; shift;; http*) url="$1";; esac; shift; done\necho "$url" >> "${join(dir, "urls")}"\ncp "${join(dir, "served.mjs")}" "$out"\n`);
  writeFileSync(join(bin, "node"), o.node === undefined ? `#!/bin/sh\nexec "${real}" "$@"\n` : `#!/bin/sh\nif [ "$1" = "-p" ]; then echo ${o.node}; else exec "${real}" "$@"; fi\n`);
  if (o.gh !== "absent") writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "gh $*" >> "${join(dir, "gh.log")}"\n${o.gh === "fail" ? "echo 'attestation verification failed' >&2; exit 1" : "exit 0"}\n`);
  for (const f of ["curl", "node", "gh"]) if (existsSync(join(bin, f))) chmodSync(join(bin, f), 0o755);
  // Only the tools the script needs, so an absent gh is absent.
  const tools = join(dir, "tools");
  mkdirSync(tools);
  for (const tool of ["bash", "sh", "cut", "tr", "sha256sum", "mkdir", "rm", "printf", "chmod", "cat", "echo", "env", "cp", "dirname", "sed", "grep", "head", "uname"]) {
    const found = spawnSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).stdout.trim();
    if (found) spawnSync("ln", ["-s", found, join(tools, tool)]);
  }
  // A script file, not `bash -c`: some images source /etc/bashrc for -c and put their own tools back on PATH.
  writeFileSync(join(dir, "step.sh"), which);
  const result = spawnSync("bash", [join(dir, "step.sh")], {
    encoding: "utf8",
    env: {
      PATH: `${bin}:${tools}`,
      VERSION: version,
      SHA256: o.sha256 ?? sha(served),
      VERIFY: o.verify ?? "true",
      RUNNER_OS: o.os ?? "Linux",
      RUNNER_TEMP: temp,
      GITHUB_OUTPUT: join(dir, "output"),
      GH_TOKEN: "not-a-token",
    },
  });
  return {
    code: result.status,
    out: `${result.stdout}${result.stderr}`,
    urls: readFileSync(join(dir, "urls"), "utf8").trim().split("\n").filter(Boolean),
    file: join(temp, `arkwarden-diagram-cli-${version}`, `arkwarden-diagram-${version}.mjs`),
    ghLog: existsSync(join(dir, "gh.log")) ? readFileSync(join(dir, "gh.log"), "utf8") : "",
    output: existsSync(join(dir, "output")) ? readFileSync(join(dir, "output"), "utf8") : "",
  };
}

describe("DIA-37: the pinned install fails closed", () => {
  it("refuses a Windows runner with a clear message, before downloading anything", () => {
    const r = execute(CHECK, { os: "Windows" });
    assert.equal(r.code, 1);
    assert.match(r.out, /::error::the arkwarden-diagram wrapper needs a Linux or macOS runner/);
    assert.deepEqual(r.urls, []);
  });

  for (const [what, setup, message] of [
    ["a version that is not semver", { version: "0.2" }, /version must look like 1\.2\.3/],
    ["a version with a path in it", { version: "0.2.2/../../x" }, /version must look like 1\.2\.3/],
    ["a short SHA-256", { sha256: "abc123" }, /sha256 must be the 64 hex characters/],
    ["a verify-attestation that is not true or false", { verify: "yes" }, /verify-attestation must be true or false/],
    ["Node 22", { node: 22 }, /Node\.js 24 or later is required/],
  ] as const) {
    it(`refuses ${what}`, () => {
      const r = execute(CHECK, setup);
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, message);
    });
  }

  it("a wrong SHA-256 fails, says nothing was installed, and removes the file it fetched", () => {
    const r = execute(INSTALL, { sha256: "0".repeat(64) });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /has the SHA-256 [0-9a-f]{64}, not the pinned 0{64}; nothing was installed/);
    assert.equal(existsSync(r.file), false);
    assert.equal(r.output, "", "no path is handed to later steps");
    assert.equal(r.ghLog, "", "the attestation is not even asked about a file that failed its hash");
  });

  it("a failed attestation fails the install; a passing one installs", () => {
    const failed = execute(INSTALL, { gh: "fail" });
    assert.notEqual(failed.code, 0, failed.out);
    assert.match(failed.ghLog, /gh attestation verify .*--repo arkwarden-io\/arkwarden-diagram --signer-workflow arkwarden-io\/arkwarden-diagram\/\.github\/workflows\/release-cli\.yml --source-ref refs\/tags\/v0\.2\.2/);
    assert.doesNotMatch(failed.out, /Installed arkwarden-diagram/);
    const passed = execute(INSTALL, { gh: "pass" });
    assert.equal(passed.code, 0, passed.out);
    assert.match(passed.out, /Installed arkwarden-diagram 0\.2\.2/);
    assert.match(passed.output, /^path=.*arkwarden-diagram-0\.2\.2\.mjs$/m);
  });

  it("verify-attestation false skips gh; true without gh warns and still checks the SHA-256", () => {
    const skipped = execute(INSTALL, { verify: "false", gh: "fail" });
    assert.equal(skipped.code, 0, skipped.out);
    assert.equal(skipped.ghLog, "");
    const absent = execute(INSTALL, { gh: "absent" });
    assert.equal(absent.code, 0, absent.out);
    assert.match(absent.out, /::warning::gh is not installed/);
    const wrong = execute(INSTALL, { gh: "absent", sha256: "f".repeat(64) });
    assert.equal(wrong.code, 1);
  });

  it("downloads the release tag, and the older cli-v tag for 0.2.1 and below", () => {
    assert.deepEqual(execute(INSTALL, { verify: "false" }).urls, ["https://github.com/arkwarden-io/arkwarden-diagram/releases/download/v0.2.2/arkwarden-diagram-0.2.2.mjs"]);
    assert.deepEqual(execute(INSTALL, { verify: "false", version: "0.2.1" }).urls, ["https://github.com/arkwarden-io/arkwarden-diagram/releases/download/cli-v0.2.1/arkwarden-diagram-0.2.1.mjs"]);
  });

  it("a file that is not the version it was pinned as fails after the hash passes", () => {
    const r = execute(INSTALL, { verify: "false", served: CLI_FILE("9.9.9") });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /--version printed '9\.9\.9', not 0\.2\.2/);
  });
});
