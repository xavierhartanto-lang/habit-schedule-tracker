import "server-only";

import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";

import { fallbackParams, fastModeFailed, fastParams, getAiClient, withFastFallback } from "./client";
import { AiError, toAiError } from "./errors";
import {
  ExtractionWireSchema,
  validateExtraction,
  type ExtractionResult,
  type KnownFactRef,
} from "./extraction";
import {
  EXTRACTION_SYSTEM_PROMPT,
  buildExtractionUserPrompt,
  buildSystemPrompt,
  toApiTurns,
  type ChatTurn,
  type ConversationMode,
  type PromptContext,
  type ReplyExtras,
} from "./prompts";
import { PlannerApiSchema, fromApiWire, validatePlannerOutput, type Draft, type PlannerResult } from "@/lib/assistant/intents";
import { formatFactTitle, type NamingContext } from "@/lib/assistant/naming";
import { PLANNER_SYSTEM_PROMPT } from "@/lib/assistant/planner-prompt";
import { BREAKDOWN_SYSTEM_PROMPT, BreakdownWireSchema, type BreakdownWire } from "@/lib/assistant/breakdown";
import { CAPTURE_SYSTEM_PROMPT, CaptureWireSchema, type CaptureWire } from "@/lib/assistant/capture";
import { formatLookup, LOOKUP_KINDS, searchAccount, type LookupKind, type LookupRecord } from "@/lib/assistant/lookup";
import { BRIEFING_SYSTEM_PROMPT, BriefingWireSchema, type BriefingWire } from "@/lib/insights/briefing-ai";

/**
 * Entry points Chunk C calls from route handlers / server actions.
 *
 *   streamReply   -> async iterable of text chunks for the chat bubble.
 *   extractFacts  -> validated proposals (never saved here).
 *
 * Both throw AiError. Use `error.toJSON()` to send a safe error to the client.
 */

/** How many recent turns to send. Older turns are dropped, never summarized silently. */
export const MAX_HISTORY_TURNS = 40;
const EXTRACTION_HISTORY_TURNS = 6;

export type StreamReplyInput = {
  mode: ConversationMode;
  context: PromptContext;
  history: ChatTurn[];
  /** Phase 4 extras: server actions summary and check-in data. */
  extras?: ReplyExtras;
  /** Everything the user saved, for the search_account tool. Without it the reply has no tool. */
  lookup?: LookupRecord[] | null;
  signal?: AbortSignal;
};

export type ReplyStream = AsyncGenerator<string, { text: string; model: string; searches: number }, void>;

/** The reply model's one tool: search everything the user saved. Read only. */
export const SEARCH_ACCOUNT_TOOL: Anthropic.Beta.BetaTool = {
  name: "search_account",
  description:
    "Search everything the user has saved in Whitespace: automations (scheduled or event-triggered emails), email templates, tasks (open and recently done), calendar events (past month and next six months, including Google Calendar), habits, goals, saved facts, phone notification settings and past chats. Matching is forgiving (partial words, typos, abbreviations, acronyms). Use it before saying the user has not set up or saved something, and again with a different wording (shorter name, synonym, abbreviation, related activity) if the first search finds nothing. An empty query with kinds lists everything of those kinds. Read only: it never changes anything.",
  input_schema: {
    type: "object",
    properties: {
      query: { type: "string", description: "The name or words to look for, e.g. \"science bowl\". Empty to list by kind." },
      kinds: {
        type: "array",
        items: { type: "string", enum: [...LOOKUP_KINDS] },
        description: "Only these kinds. Empty array searches everything.",
      },
    },
    required: ["query", "kinds"],
    additionalProperties: false,
  },
  strict: true,
};

const MAX_SEARCHES = 3;

function runSearch(records: LookupRecord[], input: unknown): string {
  const v = (input ?? {}) as { query?: unknown; kinds?: unknown };
  const query = typeof v.query === "string" ? v.query.slice(0, 200) : "";
  const kinds = Array.isArray(v.kinds) ? v.kinds.filter((k): k is LookupKind => (LOOKUP_KINDS as readonly string[]).includes(k as string)) : [];
  return formatLookup(searchAccount(records, query, { kinds, limit: 15 }), query || `all ${kinds.join(", ") || "records"}`);
}

/**
 * Stream the assistant's reply. Yields text deltas, returns the full text.
 * With `lookup`, the model may search the account (search_account) before it
 * answers: those rounds run here, and only the answer's text is streamed.
 * Runs in fast mode when the account has it.
 * If the stream fails midway, it throws after the partial text was yielded:
 * the caller should keep or discard the partial explicitly, not save it as complete.
 */
export async function* streamReply(input: StreamReplyInput): ReplyStream {
  const { client, model } = getAiClient();
  const [stable, userSpecific] = buildSystemPrompt(input.mode, input.context, input.extras, { search: !!input.lookup });
  const messages: Anthropic.Beta.BetaMessageParam[] = toApiTurns(input.history.slice(-MAX_HISTORY_TURNS), input.mode, input.extras?.checkIn?.kind ?? null);
  const tools = input.lookup ? [SEARCH_ACCOUNT_TOOL] : undefined;

  let text = "";
  let searches = 0;
  let speed = fastParams(model);
  try {
    for (let round = 0; ; round++) {
      const lastRound = searches >= MAX_SEARCHES;
      let roundText = "";
      let final: Anthropic.Beta.BetaMessage;
      try {
        const stream = client.beta.messages.stream(
          {
            model,
            max_tokens: 16_000,
            output_config: { effort: "low" },
            system: [
              { type: "text", text: stable, cache_control: { type: "ephemeral" } },
              { type: "text", text: userSpecific },
            ],
            messages,
            ...(tools ? { tools, tool_choice: lastRound ? { type: "none" as const } : { type: "auto" as const } } : {}),
            ...speed,
            ...fallbackParams(model),
          },
          { signal: input.signal },
        );
        for await (const event of stream) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            roundText += event.delta.text;
            text += event.delta.text;
            yield event.delta.text;
          }
        }
        final = await stream.finalMessage();
      } catch (error) {
        // Fast mode unavailable or rate limited before anything was shown: same round at standard speed.
        if (!roundText && fastModeFailed(error, "speed" in speed)) {
          speed = {};
          round--;
          continue;
        }
        throw error;
      }

      if (final.stop_reason === "refusal") throw new AiError("refused");
      if (final.stop_reason !== "tool_use" || !input.lookup) {
        if (!text.trim()) throw new AiError("invalid_output", { message: "Empty reply" });
        return { text, model: final.model, searches };
      }

      // The model searched the account: answer every call in one user message.
      messages.push({ role: "assistant", content: final.content });
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const block of final.content) {
        if (block.type !== "tool_use") continue;
        searches++;
        results.push(
          block.name === "search_account"
            ? { type: "tool_result", tool_use_id: block.id, content: runSearch(input.lookup, block.input) }
            : { type: "tool_result", tool_use_id: block.id, content: "Unknown tool.", is_error: true },
        );
      }
      messages.push({ role: "user", content: results });
      // A sentence shown before a search stays; the answer continues it on a new line.
      if (roundText.trim()) {
        text += "\n\n";
        yield "\n\n";
      }
      if (round > MAX_SEARCHES + 1) throw new AiError("invalid_output", { message: "Too many search rounds" });
    }
  } catch (error) {
    throw toAiError(error);
  }
}

export type ExtractFactsInput = {
  /** The user's latest message. Evidence is checked against this text. */
  userMessage: string;
  /** Conversation so far (excluding userMessage), for resolving references. */
  history: ChatTurn[];
  known: KnownFactRef[];
  today: { date: string; weekday: string };
  signal?: AbortSignal;
};

/**
 * Extract structured facts from the user's latest message.
 * Returns validated proposals. Ungrounded or malformed items are dropped
 * and listed in `dropped` for logging.
 */
export async function extractFacts(input: ExtractFactsInput): Promise<ExtractionResult> {
  const empty: ExtractionResult = { items: [], clarifications: [], dropped: [] };
  if (input.userMessage.trim().length < 3) return empty;

  const { client, model } = getAiClient();

  let response;
  try {
    response = await client.beta.messages.parse(
      {
        model,
        max_tokens: 16_000,
        output_config: { effort: "medium", format: zodOutputFormat(ExtractionWireSchema) },
        system: [{ type: "text", text: EXTRACTION_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
        messages: [
          {
            role: "user",
            content: buildExtractionUserPrompt({
              newUserText: input.userMessage,
              recentHistory: input.history.slice(-EXTRACTION_HISTORY_TURNS),
              known: input.known,
              today: input.today,
            }),
          },
        ],
        ...fallbackParams(model),
      },
      { signal: input.signal },
    );
  } catch (error) {
    // The SDK throws a plain AnthropicError (not an APIError) when the output
    // is not valid JSON or does not match the schema.
    if (error instanceof Anthropic.AnthropicError && !(error instanceof Anthropic.APIError)) {
      throw new AiError("invalid_output", { cause: error });
    }
    throw toAiError(error);
  }

  if (response.stop_reason === "refusal") throw new AiError("refused");
  if (response.stop_reason === "max_tokens" || response.parsed_output == null) {
    throw new AiError("invalid_output", { message: `Extraction unusable (stop_reason=${response.stop_reason})` });
  }

  try {
    const result = validateExtraction(response.parsed_output, { userText: input.userMessage, known: input.known });
    const sources = [input.userMessage, ...input.history.map((t) => t.content)];
    return { ...result, items: result.items.map((item) => ({ ...item, title: formatFactTitle(item.category, item.title, sources) })) };
  } catch (error) {
    throw new AiError("invalid_output", { cause: error });
  }
}

export type InterpretInput = {
  /** The user's latest message. Evidence is checked against this text. */
  userMessage: string;
  /** Built by buildPlannerUserPrompt (context, refs, drafts, recent turns). */
  prompt: string;
  drafts: Draft[];
  /** What new titles may draw on beyond the user's message (see lib/assistant/naming). */
  naming?: NamingContext;
  signal?: AbortSignal;
};

/**
 * Phase 4: turn the user's message into validated intents (structured
 * outputs). Never writes anything: the plan service validates, asks
 * follow-ups and builds proposals from the result.
 */
export async function interpretMessage(input: InterpretInput): Promise<PlannerResult> {
  const empty: PlannerResult = { intents: [], consumedDrafts: [], confirmed: [], cancelled: [], question: null, dropped: [], retitled: [] };
  if (!input.userMessage.trim()) return empty;
  const { client, model } = getAiClient();

  let response;
  try {
    response = await withFastFallback(model, (speed) =>
      client.beta.messages.parse(
        {
          model,
          max_tokens: 16_000,
          output_config: { effort: "medium", format: zodOutputFormat(PlannerApiSchema) },
          system: [{ type: "text", text: PLANNER_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
          messages: [{ role: "user", content: input.prompt }],
          ...speed,
          ...fallbackParams(model),
        },
        { signal: input.signal },
      ),
    );
  } catch (error) {
    if (error instanceof Anthropic.AnthropicError && !(error instanceof Anthropic.APIError)) {
      throw new AiError("invalid_output", { cause: error });
    }
    throw toAiError(error);
  }

  if (response.stop_reason === "refusal") throw new AiError("refused");
  if (response.stop_reason === "max_tokens" || response.parsed_output == null) {
    throw new AiError("invalid_output", { message: `Planner unusable (stop_reason=${response.stop_reason})` });
  }
  try {
    return validatePlannerOutput(fromApiWire(response.parsed_output), {
      userText: input.userMessage,
      drafts: input.drafts,
      naming: input.naming,
    });
  } catch (error) {
    throw new AiError("invalid_output", { cause: error });
  }
}

/**
 * Phase 7.3: name and size the steps of a task (structured outputs). Dates,
 * limits and totals are finished deterministically by finishBreakdown.
 * Never writes anything: the user saves the steps.
 */
export async function suggestBreakdown(input: { prompt: string; signal?: AbortSignal }): Promise<BreakdownWire> {
  const { client, model } = getAiClient();
  let response;
  try {
    response = await client.beta.messages.parse(
      {
        model,
        max_tokens: 4_000,
        output_config: { effort: "low", format: zodOutputFormat(BreakdownWireSchema) },
        system: [{ type: "text", text: BREAKDOWN_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: input.prompt }],
        ...fallbackParams(model),
      },
      { signal: input.signal },
    );
  } catch (error) {
    if (error instanceof Anthropic.AnthropicError && !(error instanceof Anthropic.APIError)) {
      throw new AiError("invalid_output", { cause: error });
    }
    throw toAiError(error);
  }
  if (response.stop_reason === "refusal") throw new AiError("refused");
  if (response.stop_reason === "max_tokens" || response.parsed_output == null) {
    throw new AiError("invalid_output", { message: `Breakdown unusable (stop_reason=${response.stop_reason})` });
  }
  return response.parsed_output;
}

/** Phase 7.6: the weekly briefing's summary. The caller validates it against the facts (validateBriefing). */
export async function summarizeWeek(input: { prompt: string; signal?: AbortSignal }): Promise<BriefingWire> {
  const { client, model } = getAiClient();
  let response;
  try {
    response = await client.beta.messages.parse(
      {
        model,
        max_tokens: 2_000,
        output_config: { effort: "low", format: zodOutputFormat(BriefingWireSchema) },
        system: [{ type: "text", text: BRIEFING_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: input.prompt }],
        ...fallbackParams(model),
      },
      { signal: input.signal },
    );
  } catch (error) {
    if (error instanceof Anthropic.AnthropicError && !(error instanceof Anthropic.APIError)) {
      throw new AiError("invalid_output", { cause: error });
    }
    throw toAiError(error);
  }
  if (response.stop_reason === "refusal") throw new AiError("refused");
  if (response.stop_reason === "max_tokens" || response.parsed_output == null) {
    throw new AiError("invalid_output", { message: `Briefing unusable (stop_reason=${response.stop_reason})` });
  }
  return response.parsed_output;
}

export type CaptureInput =
  | { kind: "image"; mediaType: "image/jpeg" | "image/png" | "image/webp" | "image/gif"; base64: string }
  | { kind: "pdf"; base64: string }
  | { kind: "text"; text: string };

/**
 * Snap to plan: reads a photo, PDF or shared text into plan items.
 * The caller validates them (validateCapture). Never writes anything.
 */
export async function readCapture(input: {
  capture: CaptureInput;
  /** "Today is Friday, 2026-12-04 (America/Los_Angeles)." */
  today: string;
  note?: string;
  signal?: AbortSignal;
}): Promise<CaptureWire> {
  const { client, model } = getAiClient();
  const c = input.capture;
  const source: Anthropic.Beta.BetaContentBlockParam =
    c.kind === "image"
      ? { type: "image", source: { type: "base64", media_type: c.mediaType, data: c.base64 } }
      : c.kind === "pdf"
        ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: c.base64 } }
        : { type: "text", text: `<shared>\n${c.text}\n</shared>` };
  const ask = [input.today, input.note ? `The student says: ${input.note}` : "", "List what to plan."].filter(Boolean).join("\n");
  let response;
  try {
    response = await client.beta.messages.parse(
      {
        model,
        max_tokens: 8_000,
        output_config: { effort: "low", format: zodOutputFormat(CaptureWireSchema) },
        system: [{ type: "text", text: CAPTURE_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: [source, { type: "text", text: ask }] }],
        ...fallbackParams(model),
      },
      { signal: input.signal },
    );
  } catch (error) {
    if (error instanceof Anthropic.AnthropicError && !(error instanceof Anthropic.APIError)) {
      throw new AiError("invalid_output", { cause: error });
    }
    throw toAiError(error);
  }
  if (response.stop_reason === "refusal") throw new AiError("refused");
  if (response.stop_reason === "max_tokens" || response.parsed_output == null) {
    throw new AiError("invalid_output", { message: `Capture unusable (stop_reason=${response.stop_reason})` });
  }
  return response.parsed_output;
}
