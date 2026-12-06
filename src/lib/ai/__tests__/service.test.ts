import Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiError, toAiError } from "../errors";
import type { ExtractionWire } from "../extraction";
import type { PromptContext } from "../prompts";

// Mock the provider client: no network in tests.
const parse = vi.fn();
const stream = vi.fn();
vi.mock("../client", () => ({
  getAiClient: () => {
    if (!process.env.ANTHROPIC_API_KEY) throw new AiError("not_configured");
    return { client: { beta: { messages: { parse, stream } } }, model: "claude-opus-5-5" };
  },
  fallbackParams: () => ({}),
  fastParams: () => (fast.on ? { speed: "fast" } : {}),
  fastModeFailed: (error: unknown, used: boolean) => used && error instanceof Anthropic.APIError && error.status === 429 && !(fast.on = false),
  withFastFallback: (_model: string, call: (speed: object) => Promise<unknown>) => call({}),
}));
const fast = { on: false };

const { extractFacts, streamReply } = await import("../service");
const { getAiStatus, isAiConfigured, DEFAULT_AI_MODEL } = await import("../config");

const today = { date: "2026-11-18", weekday: "Wednesday" };
const ctx: PromptContext = {
  profile: { displayName: null, gradeLevel: null, school: null, timezone: "UTC" },
  facts: [],
  personalizationEnabled: true,
  today,
};

function fakeStream(deltas: string[], stopReason: string = "end_turn", failAfter?: number, content: unknown[] = []) {
  return {
    async *[Symbol.asyncIterator]() {
      for (const [i, text] of deltas.entries()) {
        if (failAfter !== undefined && i === failAfter) {
          throw Anthropic.APIError.generate(529, { type: "overloaded_error" }, "Overloaded", new Headers());
        }
        yield { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } };
      }
    },
    finalMessage: async () => ({ stop_reason: stopReason, model: "claude-opus-5-5", content }),
  };
}

async function collect(gen: AsyncGenerator<string, unknown, void>) {
  const chunks: string[] = [];
  let result = await gen.next();
  while (!result.done) {
    chunks.push(result.value);
    result = await gen.next();
  }
  return { chunks, final: result.value };
}

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  parse.mockReset();
  stream.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe("configuration", () => {
  it("reports not configured without a key and never exposes the key", () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(isAiConfigured()).toBe(false);
    expect(getAiStatus()).toEqual({ configured: false, reason: "missing_api_key" });
  });

  it("uses the default model unless overridden", () => {
    expect(getAiStatus()).toEqual({ configured: true, model: DEFAULT_AI_MODEL });
    vi.stubEnv("WHITESPACE_AI_MODEL", "claude-sonnet-5-5");
    expect(getAiStatus()).toEqual({ configured: true, model: "claude-sonnet-5-5" });
    expect(JSON.stringify(getAiStatus())).not.toContain("test-key");
  });

  it("fails with not_configured instead of faking a reply", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    await expect(collect(streamReply({ mode: "onboarding", context: ctx, history: [] }))).rejects.toMatchObject({
      code: "not_configured",
    });
    await expect(extractFacts({ userMessage: "I swim", history: [], known: [], today })).rejects.toMatchObject({
      code: "not_configured",
    });
    expect(stream).not.toHaveBeenCalled();
  });
});

describe("streamReply", () => {
  it("streams text and starts with a user turn", async () => {
    stream.mockReturnValue(fakeStream(["Hi. ", "What does school look like?"]));
    const { chunks, final } = await collect(streamReply({ mode: "onboarding", context: ctx, history: [] }));
    expect(chunks.join("")).toBe("Hi. What does school look like?");
    expect(final).toEqual({ text: "Hi. What does school look like?", model: "claude-opus-5-5", searches: 0 });
    const params = stream.mock.calls[0][0];
    expect(params.messages[0].role).toBe("user");
    expect(params.system).toHaveLength(2);
  });

  it("maps refusals and mid-stream provider failures to typed errors", async () => {
    stream.mockReturnValue(fakeStream(["Sorry"], "refusal"));
    await expect(collect(streamReply({ mode: "assistant", context: ctx, history: [] }))).rejects.toMatchObject({
      code: "refused",
    });

    stream.mockReturnValue(fakeStream(["a", "b"], "end_turn", 1));
    await expect(collect(streamReply({ mode: "assistant", context: ctx, history: [] }))).rejects.toMatchObject({
      code: "provider_unavailable",
      retryable: true,
    });
  });

  it("treats an empty reply as invalid output", async () => {
    stream.mockReturnValue(fakeStream([]));
    await expect(collect(streamReply({ mode: "assistant", context: ctx, history: [] }))).rejects.toMatchObject({
      code: "invalid_output",
    });
  });
});

describe("extractFacts", () => {
  const userMessage = "I swim every Monday and Wednesday from 6 to 7:30 in the morning.";
  const output: ExtractionWire = {
    items: [
      {
        category: "commitment",
        title: "Swim practice",
        area: "athletics",
        evidence: "I swim every Monday and Wednesday from 6 to 7:30 in the morning",
        details: null,
        schedule: { days: ["mon", "wed"], start_time: "06:00", end_time: "07:30" },
        commitment_kind: "fixed",
        location: null,
        goal_horizon: null,
        target_date: null,
        supersedes: null,
      },
      {
        category: "goal",
        title: "Qualify for state",
        area: "athletics",
        evidence: "I want to qualify for state",
        details: null,
        schedule: null,
        commitment_kind: null,
        location: null,
        goal_horizon: "long_term",
        target_date: null,
        supersedes: null,
      },
    ],
    clarifications: [],
  };

  it("returns validated items and drops what the user did not say", async () => {
    parse.mockResolvedValue({ stop_reason: "end_turn", parsed_output: output });
    const result = await extractFacts({ userMessage, history: [], known: [], today });
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ title: "Swim Practice", kind: "fixed" });
    expect(result.dropped).toEqual([{ title: "Qualify for state", reason: "ungrounded" }]);
  });

  it("skips the call for trivial messages", async () => {
    const result = await extractFacts({ userMessage: "ok", history: [], known: [], today });
    expect(result.items).toEqual([]);
    expect(parse).not.toHaveBeenCalled();
  });

  it("maps unusable output to invalid_output", async () => {
    parse.mockResolvedValue({ stop_reason: "max_tokens", parsed_output: null });
    await expect(extractFacts({ userMessage, history: [], known: [], today })).rejects.toMatchObject({
      code: "invalid_output",
    });

    parse.mockRejectedValue(new Anthropic.AnthropicError("Failed to parse structured output: bad"));
    await expect(extractFacts({ userMessage, history: [], known: [], today })).rejects.toMatchObject({
      code: "invalid_output",
    });

    parse.mockResolvedValue({ stop_reason: "end_turn", parsed_output: { items: [{ nope: true }] } });
    await expect(extractFacts({ userMessage, history: [], known: [], today })).rejects.toMatchObject({
      code: "invalid_output",
    });
  });

  it("maps provider errors", async () => {
    parse.mockRejectedValue(Anthropic.APIError.generate(429, {}, "slow down", new Headers()));
    await expect(extractFacts({ userMessage, history: [], known: [], today })).rejects.toMatchObject({
      code: "rate_limited",
    });
    parse.mockResolvedValue({ stop_reason: "refusal", parsed_output: null });
    await expect(extractFacts({ userMessage, history: [], known: [], today })).rejects.toMatchObject({
      code: "refused",
    });
  });
});

describe("toAiError", () => {
  it("maps SDK errors to codes with safe messages", () => {
    const cases: [unknown, string][] = [
      [Anthropic.APIError.generate(401, {}, "bad key", new Headers()), "auth_failed"],
      [Anthropic.APIError.generate(404, {}, "no model", new Headers()), "bad_request"],
      [Anthropic.APIError.generate(500, {}, "boom", new Headers()), "provider_unavailable"],
      [new Anthropic.APIConnectionError({ message: "down" }), "provider_unavailable"],
      [new Anthropic.APIUserAbortError(), "aborted"],
      [new Error("weird"), "unknown"],
    ];
    for (const [error, code] of cases) {
      const mapped = toAiError(error);
      expect(mapped.code).toBe(code);
      expect(JSON.stringify(mapped)).not.toMatch(/bad key|no model|boom|weird/);
    }
  });
});

describe("streamReply with account search", () => {
  const records = [
    { kind: "automation" as const, title: "Science Bowl Meeting Reminder", detail: "emails every Friday at 4 PM; ON" },
    { kind: "task" as const, title: "Chemistry Lab Report", detail: "open" },
  ];

  it("runs search_account rounds, then streams the answer", async () => {
    const toolUse = { type: "tool_use", id: "tu_1", name: "search_account", input: { query: "sci bowl", kinds: [] } };
    stream
      .mockReturnValueOnce(fakeStream([], "tool_use", undefined, [toolUse]))
      .mockReturnValueOnce(fakeStream(["Yes. ", "Science Bowl Meeting Reminder runs Fridays at 4."]));
    const { chunks, final } = await collect(
      streamReply({ mode: "assistant", context: ctx, history: [{ role: "user", content: "did I set the sb reminder?" }], extras: { actions: null }, lookup: records }),
    );
    expect(chunks.join("")).toBe("Yes. Science Bowl Meeting Reminder runs Fridays at 4.");
    expect(final).toMatchObject({ searches: 1 });
    const second = stream.mock.calls[1][0];
    expect(second.tools[0].name).toBe("search_account");
    const toolResult = second.messages.at(-1).content[0];
    expect(toolResult).toMatchObject({ type: "tool_result", tool_use_id: "tu_1" });
    expect(toolResult.content).toContain("Science Bowl Meeting Reminder");
    expect(second.system[1].text).not.toContain("<account_search>");
  });

  it("stops searching after three rounds and makes the model answer", async () => {
    const toolUse = { type: "tool_use", id: "tu", name: "search_account", input: { query: "robotics", kinds: [] } };
    for (let i = 0; i < 3; i++) stream.mockReturnValueOnce(fakeStream([], "tool_use", undefined, [{ ...toolUse, id: `tu_${i}` }]));
    stream.mockReturnValueOnce(fakeStream(["No robotics reminder in your automations, tasks or calendar."]));
    const { final } = await collect(streamReply({ mode: "assistant", context: ctx, history: [], extras: { actions: null }, lookup: records }));
    expect(final).toMatchObject({ searches: 3 });
    expect(stream.mock.calls[3][0].tool_choice).toEqual({ type: "none" });
  });

  it("puts the pre-search in the prompt", async () => {
    stream.mockReturnValueOnce(fakeStream(["Yes."]));
    await collect(
      streamReply({ mode: "assistant", context: ctx, history: [], extras: { actions: null, lookup: "Searched for \"science bowl\"." }, lookup: records }),
    );
    expect(stream.mock.calls[0][0].system[1].text).toContain("<account_search>");
    expect(stream.mock.calls[0][0].system[0].text).toContain("Whole-account awareness");
  });

  it("falls back to standard speed when fast mode is rate limited", async () => {
    fast.on = true;
    const limited = {
      async *[Symbol.asyncIterator]() {
        throw Anthropic.APIError.generate(429, { type: "rate_limit_error" }, "Fast mode rate limited", new Headers());
      },
      finalMessage: async () => ({}),
    };
    stream.mockReturnValueOnce(limited).mockReturnValueOnce(fakeStream(["Done."]));
    const { chunks } = await collect(streamReply({ mode: "assistant", context: ctx, history: [], extras: { actions: null } }));
    expect(chunks.join("")).toBe("Done.");
    expect(stream.mock.calls[0][0].speed).toBe("fast");
    expect(stream.mock.calls[1][0].speed).toBeUndefined();
    fast.on = false;
  });
});
