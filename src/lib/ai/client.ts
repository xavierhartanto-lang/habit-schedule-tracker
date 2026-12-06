import "server-only";

import Anthropic from "@anthropic-ai/sdk";

import { getAiConfig } from "./config";
import { AiError } from "./errors";

/**
 * Server-side Anthropic client. Never import this from a client component.
 * Throws AiError("not_configured") when ANTHROPIC_API_KEY is missing, so the
 * caller can show the configuration state instead of a fake reply.
 */

let cached: { key: string; client: Anthropic } | null = null;

export function getAiClient(): { client: Anthropic; model: string } {
  const config = getAiConfig();
  if (!config) throw new AiError("not_configured");

  if (!cached || cached.key !== config.apiKey) {
    cached = {
      key: config.apiKey,
      client: new Anthropic({
        apiKey: config.apiKey,
        // SDK retries 408/409/429/5xx and connection errors with backoff.
        maxRetries: 2,
        timeout: 60_000,
      }),
    };
  }
  return { client: cached.client, model: config.model };
}

/**
 * Models that accept server-side refusal fallbacks. When a request on one of
 * them is declined by a safety classifier, the API retries it on a fallback
 * model inside the same call. Other models (set via WHITESPACE_AI_MODEL) run
 * without it.
 */
const FALLBACK_MODELS = new Set([
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-sonnet-5-5",
  "claude-fable-5-2",
  "claude-fable-5-1",
]);

export function fallbackParams(
  model: string,
): { betas: ["server-side-fallback-2026-07-01"]; fallbacks: "default" } | Record<string, never> {
  if (!FALLBACK_MODELS.has(model)) return {};
  return { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" };
}

/**
 * Fast mode: the same model, up to ~2.5x faster output, at premium pricing.
 * Used for the chat (planner + reply), where the user is waiting. Off with
 * WHITESPACE_AI_FAST=off. If the account can't use it (or its separate rate
 * limit is hit), calls fall back to standard speed by themselves and stay
 * there for a while, so chat never breaks over it.
 */
const FAST_MODELS = new Set(["claude-opus-5-5", "claude-fable-5-2"]);
let fastPausedUntil = 0;

export function fastParams(model: string): { speed: "fast" } | Record<string, never> {
  if (process.env.WHITESPACE_AI_FAST?.trim().toLowerCase() === "off") return {};
  if (!FAST_MODELS.has(model) || Date.now() < fastPausedUntil) return {};
  return { speed: "fast" };
}

/**
 * True when `error` came from fast mode itself (no access, or its rate limit).
 * Pauses fast mode: a minute after a rate limit, an hour after "not allowed".
 */
export function fastModeFailed(error: unknown, usedFast: boolean): boolean {
  if (!usedFast || !(error instanceof Anthropic.APIError)) return false;
  if (error.status === 429) {
    fastPausedUntil = Date.now() + 60_000;
    return true;
  }
  if ((error.status === 400 || error.status === 403 || error.status === 404) && /speed|fast/i.test(error.message)) {
    fastPausedUntil = Date.now() + 60 * 60_000;
    console.warn("[ai] fast mode unavailable, using standard speed for an hour:", error.message);
    return true;
  }
  return false;
}

/** Runs `call` in fast mode when available, and once more at standard speed if fast mode itself failed. */
export async function withFastFallback<T>(model: string, call: (speed: { speed: "fast" } | Record<string, never>) => Promise<T>): Promise<T> {
  const speed = fastParams(model);
  try {
    return await call(speed);
  } catch (error) {
    if (fastModeFailed(error, "speed" in speed)) return call({});
    throw error;
  }
}
