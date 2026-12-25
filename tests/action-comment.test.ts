// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { COMMENT_MARKER, type CommentTarget, GitHubApiError, stickyMarker, upsertStickyComment } from "../action/src/comment.ts";

/** The sticky comment against a fake GitHub: what it sends, and which comment it dares to edit. */

type Seen = { method: string; path: string; body: unknown; auth: string | null };
type Existing = { id: number; body: string; user: { type: string; login?: string }; performed_via_github_app?: { slug: string } };

function fakeGitHub(existing: Existing[][], failOn?: { method: string; status: number }, viewer?: string) {
  const seen: Seen[] = [];
  const signals: (AbortSignal | null | undefined)[] = [];
  const redirects: (string | undefined)[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    signals.push(init?.signal);
    redirects.push(init?.redirect);
    seen.push({
      method,
      path: `${url.pathname}${url.search}`,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      auth: headers.get("authorization"),
    });
    if (failOn?.method === method) {
      return new Response(JSON.stringify({ message: "Resource not accessible by integration" }), { status: failOn.status });
    }
    if (method === "GET" && url.pathname === "/user") {
      return viewer === undefined ? new Response("{}", { status: 403 }) : Response.json({ login: viewer });
    }
    if (method === "GET") {
      const page = Number(url.searchParams.get("page") ?? "1");
      return Response.json(existing[page - 1] ?? []);
    }
    if (method === "PATCH") return Response.json({ id: 1 });
    return Response.json({ id: 999 }, { status: 201 });
  }) as typeof fetch;
  return { seen, signals, redirects, fetchImpl };
}

const target = (fetchImpl: typeof fetch): CommentTarget => ({
  fetch: fetchImpl,
  apiUrl: "https://api.github.test/",
  token: "ghs_token",
  repository: "acme/infra",
  issueNumber: 12,
});
const body = `${COMMENT_MARKER}\n## Diagram\n`;
const ACTIONS = { type: "Bot", login: "github-actions[bot]" };
const bot = (id: number, text = body): Existing => ({ id, body: text, user: ACTIONS });

describe("upsertStickyComment", () => {
  it("creates the comment when there is none, with the token and the API headers", async () => {
    const gh = fakeGitHub([[{ id: 5, body: "looks good", user: { type: "User" } }]]);
    assert.deepEqual(await upsertStickyComment(target(gh.fetchImpl), body), { action: "created", id: 999 });
    assert.deepEqual(
      gh.seen.map((s) => `${s.method} ${s.path}`),
      [
        "GET /repos/acme/infra/issues/12/comments?per_page=100&page=1",
        "POST /repos/acme/infra/issues/12/comments",
        // again, for a parallel job's comment
        "GET /repos/acme/infra/issues/12/comments?per_page=100&page=1",
      ],
    );
    assert.equal(gh.seen[1]?.auth, "Bearer ghs_token");
    assert.deepEqual(gh.seen[1]?.body, { body });
  });

  it("updates its own earlier comment in place instead of adding another", async () => {
    const gh = fakeGitHub([[{ id: 5, body: "hi", user: { type: "User" } }, bot(7, `${COMMENT_MARKER}\nold`)]]);
    assert.deepEqual(await upsertStickyComment(target(gh.fetchImpl), body), { action: "updated", id: 7 });
    assert.equal(gh.seen.filter((s) => s.method === "POST").length, 0);
    assert.equal(gh.seen.at(-1)?.path, "/repos/acme/infra/issues/comments/7");
    assert.equal(gh.seen.at(-1)?.method, "PATCH");
  });

  it("never edits a comment a person wrote, even one that pastes the marker", async () => {
    const gh = fakeGitHub([[{ id: 8, body: `${COMMENT_MARKER}\nsneaky`, user: { type: "User" } }]]);
    assert.equal((await upsertStickyComment(target(gh.fetchImpl), body)).action, "created");
    assert.equal(gh.seen.filter((s) => s.method === "PATCH").length, 0);
  });

  it("keeps a comment per marker, so two models never share one", async () => {
    const a = stickyMarker("diagram.json");
    const b = stickyMarker("services/payments/diagram.json");
    assert.notEqual(a, b);
    assert.match(a, /^<!-- diagram-action:sticky:[0-9a-f]{12} -->$/);
    const gh = fakeGitHub([[bot(7, `${a}\nfirst model`)]]);
    assert.deepEqual(await upsertStickyComment(target(gh.fetchImpl), `${b}\nsecond model`, b), { action: "created", id: 999 });
    assert.deepEqual(await upsertStickyComment(target(gh.fetchImpl), `${a}\nfirst again`, a), { action: "updated", id: 7 });
  });

  it("finds its comment when a personal access token wrote it, but only by the token's own login", async () => {
    const mine: Existing = { id: 31, body: body, user: { type: "User", login: "octo" } };
    const theirs: Existing = { id: 30, body: body, user: { type: "User", login: "mallory" } };
    const found = fakeGitHub([[theirs, mine]], undefined, "octo");
    assert.deepEqual(await upsertStickyComment(target(found.fetchImpl), body), { action: "updated", id: 31 });
    const other = fakeGitHub([[theirs]], undefined, "octo");
    assert.equal((await upsertStickyComment(target(other.fetchImpl), body)).action, "created");
    const appToken = fakeGitHub([[theirs]]);
    assert.equal((await upsertStickyComment(target(appToken.fetchImpl), body)).action, "created", "a repository token cannot read /user");
  });

  it("gives every request a timeout and refuses redirects", async () => {
    const gh = fakeGitHub([[]]);
    await upsertStickyComment(target(gh.fetchImpl), body);
    assert.ok(gh.signals.length >= 2);
    assert.ok(gh.signals.every((s) => s instanceof AbortSignal));
    assert.ok(gh.redirects.every((r) => r === "error"));
  });

  it("looks past the first page of comments", async () => {
    const filler = Array.from({ length: 100 }, (_, i): Existing => ({ id: 100 + i, body: "chat", user: { type: "User" } }));
    const gh = fakeGitHub([filler, [bot(205)]]);
    assert.deepEqual(await upsertStickyComment(target(gh.fetchImpl), body), { action: "updated", id: 205 });
    assert.equal(gh.seen.filter((s) => s.method === "GET").length, 2);
  });

  it("cuts a body over GitHub's limit and refuses one without the marker", async () => {
    const gh = fakeGitHub([[]]);
    await upsertStickyComment(target(gh.fetchImpl), `${body}${"x".repeat(70_000)}`);
    const sent = (gh.seen.find((c) => c.method === "POST")?.body as { body: string } | undefined)?.body ?? "";
    assert.ok(sent.length < 65_536 && sent.startsWith(COMMENT_MARKER));
    await assert.rejects(upsertStickyComment(target(gh.fetchImpl), "no marker"), /marker/);
  });

  it("reports a refused write with its status and GitHub's reason, and never the token", async () => {
    const gh = fakeGitHub([[]], { method: "POST", status: 403 });
    await assert.rejects(upsertStickyComment(target(gh.fetchImpl), body), (error: unknown) => {
      assert.ok(error instanceof GitHubApiError);
      assert.equal(error.status, 403);
      assert.match(error.message, /403: Resource not accessible by integration/);
      assert.doesNotMatch(error.message, /ghs_token/);
      return true;
    });
  });
});

/** A GitHub that keeps what it is sent, for several writers at once. */
function statefulGitHub(existing: Existing[] = [], author: Existing["user"] = ACTIONS, list: (comments: Existing[], read: number) => Existing[] = (all) => all) {
  const comments = [...existing];
  const writes: string[] = [];
  let next = 1000;
  let reads = 0;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    if (method === "GET") return Response.json(list(comments, ++reads));
    const id = Number(url.pathname.split("/").at(-1));
    writes.push(`${method} ${url.pathname}`);
    const sent = init?.body ? (JSON.parse(String(init.body)) as { body: string }) : undefined;
    if (method === "POST") {
      const comment = { id: next++, body: sent?.body ?? "", user: author };
      comments.push(comment);
      return Response.json(comment, { status: 201 });
    }
    const at = comments.findIndex((c) => c.id === id);
    if (at < 0) return Response.json({ message: "Not Found" }, { status: 404 });
    if (method === "DELETE") {
      comments.splice(at, 1);
      return new Response(null, { status: 204 });
    }
    comments[at] = { ...(comments[at] as Existing), ...sent };
    return Response.json(comments[at]);
  }) as typeof fetch;
  return { comments, writes, fetchImpl };
}

describe("the comments the Action touches", () => {
  it("leaves one comment when two jobs on one model post at once", async () => {
    const gh = statefulGitHub();
    const results = await Promise.all([1, 2].map((job) => upsertStickyComment(target(gh.fetchImpl), `${body}job ${job}`)));
    assert.equal(gh.comments.length, 1);
    assert.deepEqual(results.map((r) => r.id), [1000, 1000]);
    assert.equal(gh.comments[0]?.body, `${body}job 2`);
  });

  it("removes on the next run a second comment that neither parallel job could see", async () => {
    // The first four reads (both jobs' search and re-read) show only the reader's own post, as a lagging replica would.
    const gh = statefulGitHub([], ACTIONS, (all, read) => (read <= 2 ? [] : read <= 4 ? all.slice(read - 3, read - 2) : all));
    await Promise.all([1, 2].map((job) => upsertStickyComment(target(gh.fetchImpl), `${body}job ${job}`)));
    assert.equal(gh.comments.length, 2);
    assert.deepEqual(await upsertStickyComment(target(gh.fetchImpl), `${body}next run`), { action: "updated", id: 1000 });
    assert.deepEqual(gh.comments, [bot(1000, `${body}next run`)]);
  });

  it("does not fail when a parallel job removed the duplicate first", async () => {
    const gh = statefulGitHub([], ACTIONS, (all, read) => (read <= 3 ? [] : [...all]));
    const results = await Promise.all([1, 2, 3].map((job) => upsertStickyComment(target(gh.fetchImpl), `${body}job ${job}`)));
    assert.equal(gh.comments.length, 1);
    assert.deepEqual(results.map((r) => r.id), [1000, 1000, 1000]);
  });

  it("removes only newer copies a bot of its own wrote, never a person's or another bot's", async () => {
    const others: Existing[] = [
      { id: 2, body, user: { type: "User", login: "mallory" } },
      { id: 3, body, user: { type: "Bot", login: "review-bot[bot]" } },
      { id: 4, body, user: ACTIONS, performed_via_github_app: { slug: "another-app" } },
      bot(5, `Quoting the report:\n${body}`),
    ];
    const gh = statefulGitHub([bot(1), ...others, bot(6)]);
    await upsertStickyComment(target(gh.fetchImpl), `${body}new`);
    assert.deepEqual(gh.writes, ["PATCH /repos/acme/infra/issues/comments/1", "DELETE /repos/acme/infra/issues/comments/6"]);
    assert.deepEqual(gh.comments, [bot(1, `${body}new`), ...others]);
  });

  it("never deletes a person's comment under a personal access token, even one by the token's own login", async () => {
    const mine = (id: number): Existing => ({ id, body, user: { type: "User", login: "octo" } });
    const writes: string[] = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      if (path === "/user") return Response.json({ login: "octo" });
      if ((init?.method ?? "GET") === "GET") return Response.json([mine(1), mine(2)]);
      writes.push(`${init?.method} ${path}`);
      return Response.json({ id: 1 });
    }) as typeof fetch;
    await upsertStickyComment(target(fetchImpl), `${body}new`);
    assert.deepEqual(writes, ["PATCH /repos/acme/infra/issues/comments/1"]);
  });

  it("keeps one comment over many runs with another GitHub App's token, and leaves other bots' alone", async () => {
    const other: Existing = { id: 2, body, user: { type: "Bot", login: "review-bot[bot]" } };
    const gh = statefulGitHub([other], { type: "Bot", login: "acme-ci[bot]" });
    for (const run of [1, 2, 3]) await upsertStickyComment(target(gh.fetchImpl), `${body}run ${run}`);
    assert.deepEqual(gh.comments, [other, { id: 1000, body: `${body}run 3`, user: { type: "Bot", login: "acme-ci[bot]" } }]);
  });

  it("changes only the body of its own comment, and nobody else's that carries the marker", async () => {
    const others: Existing[] = [
      { id: 1, body, user: { type: "User", login: "mallory" } },
      { id: 2, body, user: { type: "Bot", login: "review-bot[bot]" } },
      { id: 3, body, user: ACTIONS, performed_via_github_app: { slug: "another-app" } },
    ];
    const gh = statefulGitHub([...others, bot(4)]);
    await upsertStickyComment(target(gh.fetchImpl), `${body}new`);
    assert.deepEqual(gh.writes, ["PATCH /repos/acme/infra/issues/comments/4"]);
    assert.deepEqual(gh.comments, [...others, bot(4, `${body}new`)]);
  });
});
