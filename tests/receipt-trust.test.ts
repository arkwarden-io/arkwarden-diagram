// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";

import { composeFromPrompt } from "@arkwarden/diagram-engine/engine";
import { type BundleEntry, buildBundle, RECEIPT_SCHEMA, receiptJson, signedTextOf } from "@arkwarden/diagram-engine/receipt";
import type { Signer } from "@arkwarden/diagram-engine/ports";
import { verifyBundle } from "@arkwarden/diagram-engine/verify";

import { run } from "../packages/cli/src/cli.ts";
import type { Io } from "../packages/cli/src/io.ts";
import { buildEvidenceReceipt, testSigner } from "./helpers/receipt.ts";

/**
 * What an auditor relies on after the approval: one changed byte is caught, a rotated signing
 * key does not strand the receipts it signed, and the receipt of a public share names nobody's
 * email. The engine and the CLI are the whole verifier here, so these run against both.
 */

const BRIEF = "A web app with a Postgres database and Redis cache";
const scratch = mkdtempSync(join(tmpdir(), "receipt-trust-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
let counter = 0;
const fresh = (name: string): string => {
  const dir = join(scratch, `${name}-${counter++}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};

async function cli(args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = { out: (t) => void out.push(t), err: (t) => void err.push(t), cwd: scratch };
  const code = await run(args, io);
  return { code, stdout: out.join(""), stderr: err.join("") };
}

/** A signed approval as a host stores it: the bundle's files, the receipt, and the signer that issued it. */
async function approve(signer: Signer, approver = "approver@example.com", nowIso = "2026-09-11T00:00:00Z") {
  const { model } = composeFromPrompt(BRIEF);
  const built = await buildEvidenceReceipt(model, "azure", "deterministic", approver, nowIso, { signer });
  return { receipt: built.receipt, bundle: buildBundle(built.receipt, model, built.terraform.files, built.attestation), signer };
}

/** One character of the text replaced by a different one: exactly one byte changed, the length kept. */
function flipOneByte(text: string): string {
  const at = Math.floor(text.length / 2);
  return `${text.slice(0, at)}${text[at] === "a" ? "b" : "a"}${text.slice(at + 1)}`;
}

/** The PEM of a signer's public key, the form `--key` and `--trust` read. */
const pemOf = (signer: Signer): string => signer.publicKeyPem;

function writeBundle(bundle: BundleEntry[]): string {
  const dir = fresh("bundle");
  for (const entry of bundle) {
    mkdirSync(dirname(join(dir, entry.name)), { recursive: true });
    writeFileSync(join(dir, entry.name), entry.content);
  }
  return dir;
}

describe("a changed byte is caught", () => {
  it("fails the engine's verdict whichever file of a signed bundle has one byte changed", async () => {
    const { bundle, signer } = await approve(testSigner("key-a"));
    const options = { trustedKeys: [pemOf(signer)] };
    assert.equal((await verifyBundle(bundle, options)).ok, true, "the untouched bundle verifies");

    // signing-key.pem is a convenience copy of the key: the verdict rests on the key the caller trusts, not on it.
    // receipt.json.sig is the detached copy of the signature the receipt already carries from v4, which the engine
    // does not read: the command line does, and the next test changes it there.
    const checked = bundle.filter((entry) => entry.name !== "signing-key.pem" && entry.name !== "receipt.json.sig");
    assert.deepEqual(
      checked.map((entry) => entry.name).sort(),
      ["explanation.txt", "model.json", "plan/main.tf", "plan/outputs.tf", "plan/variables.tf", "receipt.json"],
    );
    for (const entry of checked) {
      const tampered = bundle.map((e) => (e.name === entry.name ? { ...e, content: flipOneByte(e.content) } : e));
      const report = await verifyBundle(tampered, options);
      assert.equal(report.ok, false, `one byte of ${entry.name}`);
    }

    const swappedKeyFile = bundle.map((e) => (e.name === "signing-key.pem" ? { ...e, content: flipOneByte(e.content) } : e));
    assert.equal((await verifyBundle(swappedKeyFile, options)).ok, true, "a bundled key is never what is trusted");
  });

  it("does not print verified from the command line whichever file on disk has one byte changed", async () => {
    const { bundle, signer } = await approve(testSigner("key-a"));
    const keyFile = join(fresh("trusted"), "signer.pem");
    writeFileSync(keyFile, pemOf(signer));
    const clean = writeBundle(bundle);
    const ok = await cli(["verify", clean, "--key", keyFile]);
    assert.equal(ok.code, 0, ok.stdout + ok.stderr);
    assert.match(ok.stdout, /^verified$/m);

    for (const entry of bundle.filter((e) => e.name !== "signing-key.pem")) {
      const dir = writeBundle(bundle);
      const path = join(dir, entry.name);
      writeFileSync(path, flipOneByte(readFileSync(path, "utf8")));
      const result = await cli(["verify", dir, "--key", keyFile]);
      assert.notEqual(result.code, 0, `one byte of ${entry.name}`);
      assert.doesNotMatch(result.stdout, /^verified$/m, `one byte of ${entry.name}`);
    }
    assert.deepEqual(readdirSync(clean).sort(), ["explanation.txt", "model.json", "plan", "receipt.json", "receipt.json.sig", "signing-key.pem"]);
  });
});

describe("a rotated signing key", () => {
  const OLD = testSigner("key-2026-09", "2026-09-11T00:00:00Z");
  const NEW = testSigner("key-2026-12", "2026-12-18T00:00:00Z");

  it("still verifies the receipts the old key signed, while the published list keeps the old key", async () => {
    const before = await approve(OLD);
    const after = await approve(NEW, "approver@example.com", "2026-12-18T00:00:00Z");
    const published = { trustedKeys: [pemOf(NEW), pemOf(OLD)] };
    assert.equal((await verifyBundle(before.bundle, published)).ok, true);
    assert.equal((await verifyBundle(after.bundle, published)).ok, true);
  });

  it("does not verify the old receipt against the new key alone, and says the key is not trusted", async () => {
    const before = await approve(OLD);
    const report = await verifyBundle(before.bundle, { trustedKeys: [pemOf(NEW)] });
    assert.equal(report.ok, false);
    assert.equal(report.signature.status, "fail");
    assert.match(report.signature.detail, /not one of the trusted keys/);
  });

  it("is told apart by key id on the command line: a trust file with the retired key keeps old receipts verifying", async () => {
    const before = await approve(OLD);
    const after = await approve(NEW, "approver@example.com", "2026-12-18T00:00:00Z");
    const oldDir = writeBundle(before.bundle);
    const newDir = writeBundle(after.bundle);

    const published = join(fresh("trust"), "keys.json");
    writeFileSync(published, JSON.stringify({ "key-2026-12": pemOf(NEW), "key-2026-09": pemOf(OLD) }));
    for (const dir of [oldDir, newDir]) {
      const result = await cli(["verify", dir, "--trust", published]);
      assert.equal(result.code, 0, result.stdout + result.stderr);
      assert.match(result.stdout, /^verified$/m);
    }

    // The retired key dropped from the list: the old receipt is no longer vouched for, the new one still is.
    const dropped = join(fresh("trust"), "keys.json");
    writeFileSync(dropped, JSON.stringify({ "key-2026-12": pemOf(NEW) }));
    const lost = await cli(["verify", oldDir, "--trust", dropped]);
    assert.equal(lost.code, 1);
    assert.match(lost.stdout, /"key-2026-09" is not in/);
    assert.equal((await cli(["verify", newDir, "--trust", dropped])).code, 0);

    // A list that names the old id but holds the NEW key does not verify the old receipt.
    const mislabelled = join(fresh("trust"), "keys.json");
    writeFileSync(mislabelled, JSON.stringify({ "key-2026-09": pemOf(NEW), "key-2026-12": pemOf(NEW) }));
    const wrong = await cli(["verify", oldDir, "--trust", mislabelled]);
    assert.equal(wrong.code, 1);
    assert.doesNotMatch(wrong.stdout, /^verified$/m);
  });

  it("does not let a receipt of the new key pass as the old key's by renaming its key id", async () => {
    const after = await approve(NEW, "approver@example.com", "2026-12-18T00:00:00Z");
    const renamed = after.bundle.map((entry) => {
      if (entry.name !== "receipt.json") return entry;
      return { ...entry, content: receiptJson({ ...after.receipt, keyId: "key-2026-09" }) };
    });
    const report = await verifyBundle(renamed, { trustedKeys: [pemOf(NEW)] });
    assert.equal(report.ok, false, "the key id is inside what the signature covers");
    assert.equal(report.signature.status, "fail");
  });
});

describe("the receipt of a shared link", () => {
  /** What the Cloud serves on a public share: the approver replaced by a label, the receipt signed again. */
  async function anonymised(signer: Signer, original: Awaited<ReturnType<typeof approve>>) {
    const receipt = { ...original.receipt, approver: "A member of the team", signature: null };
    const resigned = { ...receipt, signature: signer.sign(signedTextOf(receipt, RECEIPT_SCHEMA)) };
    const detached = signer.sign(receiptJson(resigned));
    return original.bundle.map((entry) => {
      if (entry.name === "receipt.json") return { ...entry, content: receiptJson(resigned) };
      if (entry.name === "receipt.json.sig") return { ...entry, content: detached };
      return entry;
    });
  }

  const EMAIL = /[^\s"'<>@]+@[^\s"'<>@]+\.[a-z]{2,}/i;

  it("carries no email address anywhere in the bundle once the approver is a label, and verifies", async () => {
    const signer = testSigner("key-a");
    const original = await approve(signer, "jo.bloggs@customer.example");
    assert.match(original.bundle.find((e) => e.name === "receipt.json")?.content ?? "", /jo\.bloggs@customer\.example/, "the private copy names the approver");

    const shared = await anonymised(signer, original);
    for (const entry of shared) assert.doesNotMatch(entry.content, EMAIL, entry.name);
    const report = await verifyBundle(shared, { trustedKeys: [pemOf(signer)] });
    assert.equal(report.ok, true, report.signature.detail);
  });

  it("is not made by editing the approver alone: that breaks the signature, so a bundle cannot be anonymised without the key", async () => {
    const signer = testSigner("key-a");
    const original = await approve(signer, "jo.bloggs@customer.example");
    const edited = original.bundle.map((entry) =>
      entry.name === "receipt.json" ? { ...entry, content: receiptJson({ ...original.receipt, approver: "A member of the team" }) } : entry,
    );
    assert.equal((await verifyBundle(edited, { trustedKeys: [pemOf(signer)] })).ok, false);
  });

  it("puts nothing of the machine that built it into the receipt: the approver is the only identity", async () => {
    const original = await approve(testSigner("key-a"), "A member of the team");
    for (const entry of original.bundle) assert.doesNotMatch(entry.content, EMAIL, entry.name);
    const receipt = JSON.parse(original.bundle.find((e) => e.name === "receipt.json")?.content ?? "{}") as Record<string, unknown>;
    assert.deepEqual(Object.keys(receipt).filter((k) => /mail|user|author|host|machine/i.test(k)), []);
  });
});
