// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import { createHash } from "node:crypto";

/**
 * The sticky pull-request comment of one model, found by an HTML marker and updated in place.
 *
 * Only a comment written by a bot account, or by the account the token itself belongs to
 * (a personal access token), is ever updated: anyone who can comment on a public pull
 * request could otherwise paste the marker and have the Action edit their text instead of
 * its own. A repository token's comments are authored by a bot (`github-actions[bot]`).
 */

export const COMMENT_MARKER = "<!-- diagram-action:sticky -->";

/** The marker of one model's comment: two models in a pull request must not share, and so overwrite, one. */
export function stickyMarker(modelPath: string): string {
  return `<!-- diagram-action:sticky:${createHash("sha256").update(modelPath).digest("hex").slice(0, 12)} -->`;
}

/** Every GitHub call gives up after this long: a stalled connection must not hold the job until its timeout. */
const REQUEST_TIMEOUT_MS = 30_000;

/** GitHub rejects a comment body over 65,536 characters. */
const MAX_BODY = 65_000;
const PAGE = 100;
const MAX_PAGES = 20;

export class GitHubApiError extends Error {
  override name = "GitHubApiError";
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

type Comment = { id: number; body?: string | null; user?: { type?: string; login?: string } | null };

export type CommentTarget = {
  fetch: typeof fetch;
  /** `GITHUB_API_URL`, e.g. https://api.github.com */
  apiUrl: string;
  token: string;
  /** `owner/name` */
  repository: string;
  issueNumber: number;
};

async function call(target: CommentTarget, method: string, path: string, body?: unknown): Promise<unknown> {
  const response = await target.fetch(`${target.apiUrl.replace(/\/+$/, "")}${path}`, {
    method,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${target.token}`,
      "content-type": "application/json",
      "user-agent": "arkwarden-diagram-action",
      "x-github-api-version": "2022-11-28",
    },
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    let detail = "";
    try {
      detail = ((await response.json()) as { message?: string }).message ?? "";
    } catch {
      // A non-JSON error body adds nothing the status does not say.
    }
    throw new GitHubApiError(`${method} ${path} answered ${response.status}${detail ? `: ${detail}` : ""}`, response.status);
  }
  return response.status === 204 ? null : response.json();
}

async function findOurs(target: CommentTarget, marker: string): Promise<Comment | null> {
  const marked: Comment[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const path = `/repos/${target.repository}/issues/${target.issueNumber}/comments?per_page=${PAGE}&page=${page}`;
    const comments = (await call(target, "GET", path)) as Comment[];
    const ours = comments.find((c) => c.user?.type === "Bot" && c.body?.includes(marker));
    if (ours) return ours;
    marked.push(...comments.filter((c) => c.body?.includes(marker)));
    if (comments.length < PAGE) break;
  }
  if (marked.length === 0) return null;
  // A personal access token's comments are authored by its user, not a bot: match that login.
  // (A repository token cannot read /user; then there is no such comment to find.)
  try {
    const login = ((await call(target, "GET", "/user")) as { login?: unknown } | null)?.login;
    if (typeof login === "string" && login !== "") return marked.find((c) => c.user?.login === login) ?? null;
  } catch {
    // Not a user token.
  }
  return null;
}

/** Create the comment, or update the one this Action posted before for this `marker`. `body` must carry it. */
export async function upsertStickyComment(
  target: CommentTarget,
  body: string,
  marker: string = COMMENT_MARKER,
): Promise<{ action: "created" | "updated"; id: number }> {
  if (!body.includes(marker)) throw new Error("the comment body does not carry the marker");
  const text = body.length > MAX_BODY ? `${body.slice(0, MAX_BODY)}\n\n(truncated)\n` : body;
  const existing = await findOurs(target, marker);
  if (existing) {
    await call(target, "PATCH", `/repos/${target.repository}/issues/comments/${existing.id}`, { body: text });
    return { action: "updated", id: existing.id };
  }
  const created = (await call(target, "POST", `/repos/${target.repository}/issues/${target.issueNumber}/comments`, {
    body: text,
  })) as { id: number };
  return { action: "created", id: created.id };
}
