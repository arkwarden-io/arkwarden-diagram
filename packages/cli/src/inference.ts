// Copyright 2026 Gabriel Ignat
// SPDX-License-Identifier: AGPL-3.0-only

import { composeFromPrompt, type ComposeResult } from "@arkwarden/diagram-engine/engine";
import type { Cloud } from "@arkwarden/diagram-engine/model";

/**
 * The seam for inference.
 *
 * `arkwarden-diagram generate --prompt` turns a brief into a model through a `Composer`. The
 * only one here is the engine's deterministic, keyword-driven translator: no network,
 * no key, the same answer every time. Managed inference is a second `Composer` that
 * wraps the engine's `runManagedCompose` around a `ModelClient` (the port in
 * `@arkwarden/diagram-engine/ports`), binds credentials and a spend cap, and falls back to this
 * one when the budget is spent. It is not part of this CLI yet, so `composerFor` has
 * one answer; it is the single place a flag or an environment variable will choose.
 */
export interface Composer {
  /** `cloud`: the cloud the caller chose; components are named as it names them, whatever cloud the brief mentions. */
  compose(prompt: string, cloud?: Cloud): Promise<ComposeResult>;
}

const deterministicComposer: Composer = {
  compose: async (prompt, cloud) => composeFromPrompt(prompt, undefined, cloud, { targetWins: true }),
};

export function composerFor(): Composer {
  return deterministicComposer;
}
