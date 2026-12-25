// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import { createHash } from "node:crypto";

/**
 * The sticky pull-request comment of one model, found by an HTML marker and updated in place.
 *
 * Only a comment written by the job token's account is ever updated or deleted:
 * `github-actions[bot]` (through the GitHub Actions app) for the repository token, or the
 * user a personal access token belongs to. Anyone who can comment on a public pull request
 * could otherwise paste the marker and have the Action edit their text instead of its own,
 * and so could any other app's bot. A token of another GitHub App cannot ask GitHub for its
 * own login, but the comment it posts names it: the Action then goes back to the older
 * comment of that same account and removes the one it just posted.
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

type Comment = {
  id: number;
  body?: string | null;
  user?: { type?: string; login?: string } | null;
  performed_via_github_app?: { slug?: string } | null;
};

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

/** A comment the repository token wrote: by the GitHub Actions bot, and if it names the app it came through, that one. */
function byActionsBot(comment: Comment): boolean {
  const app = comment.performed_via_github_app;
  return comment.user?.type === "Bot" && comment.user.login === "github-actions[bot]" && (app == null || app.slug === "github-actions");
}

/** The oldest comment with the marker that this token wrote (GitHub lists oldest first); `self` is the bot it is known to be. */
async function findOurs(target: CommentTarget, marker: string, self?: string): Promise<Comment | null> {
  const marked: Comment[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const path = `/repos/${target.repository}/issues/${target.issueNumber}/comments?per_page=${PAGE}&page=${page}`;
    const comments = (await call(target, "GET", path)) as Comment[];
    const byUs = (c: Comment) => (self === undefined ? byActionsBot(c) : c.user?.type === "Bot" && c.user.login === self);
    const ours = comments.find((c) => byUs(c) && c.body?.includes(marker));
    if (ours) return ours;
    marked.push(...comments.filter((c) => c.body?.includes(marker) && c.user?.type === "User"));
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
  const update = async (id: number): Promise<{ action: "updated"; id: number }> => {
    await call(target, "PATCH", `/repos/${target.repository}/issues/comments/${id}`, { body: text });
    return { action: "updated", id };
  };
  const existing = await findOurs(target, marker);
  if (existing) return update(existing.id);
  const created = (await call(target, "POST", `/repos/${target.repository}/issues/${target.issueNumber}/comments`, {
    body: text,
  })) as Comment;
  // A parallel job on the same model may have posted between the search and this post. Every job
  // keeps the oldest comment, so the one that finds an older one removes its own and updates that. The same step finds the
  // comment of an earlier run when the token is another GitHub App's.
  try {
    const self = created.user?.type === "Bot" ? created.user.login : undefined;
    const oldest = await findOurs(target, marker, self);
    if (oldest && oldest.id < created.id) {
      const updated = await update(oldest.id);
      await call(target, "DELETE", `/repos/${target.repository}/issues/comments/${created.id}`);
      return updated;
    }
  } catch {
    // The report is posted; a second comment is the worst that is left.
  }
  return { action: "created", id: created.id };
}
