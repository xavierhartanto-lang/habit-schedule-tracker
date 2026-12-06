"use client";

import { buttonClasses } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";
import { ArrowUp, ChevronUp, KeyRound, Mic, RotateCcw, Sparkles, Square } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AssistantMessage, SystemNotice, ThinkingState, UserMessage } from "./messages";
import { ProposalGroup } from "./proposal-cards";
import { RichText } from "./rich-text";
import { streamChat } from "./stream";
import { recentMessages } from "./poll-actions";
import { useVoiceInput } from "./voice";
import "./assistant.css";
import { PlanCard, type PlanCardActions } from "./plan-card";
import type { PlanActionResult, PlanView } from "./plan-types";
import { celebrate } from "@/features/celebrate/celebrate";
import type { CelebrationRequest } from "@/lib/celebrate/rules";
import { approvePlanItems, editPlanItem, rejectPlanItems, requestAlternatives, undoPlanItem } from "./plan-actions";
import { CHAT_MESSAGE_MAX, type ChatMessage, type ChatProactive, type ClientAiError, type Proposal } from "./types";
import { ChipRow, NudgeList } from "./proactive-nudges";
import { HOME_ACT_EVENT, type HomeActDetail } from "@/features/home/adaptive/home-bridge";
import { dismissRecommendation, markRecommendationsShown } from "@/features/proactive/actions";
import type { Nudge, ProactiveChip } from "@/features/home/proactive";

/** A reply keeps going on the server after the chat closes. The chat waits this long for it to show up. */
const BACKGROUND_WAIT_MS = 4 * 60_000;
const POLL_MS = 2_500;

/** Puts fetched messages in place: same id replaced, new ones added, oldest first. */
function mergeMessages(current: ChatMessage[], fetched: ChatMessage[]): ChatMessage[] {
  const byId = new Map(fetched.map((m) => [m.id, m]));
  const kept = current.filter((m) => !m.id.startsWith("pending-")).map((m) => byId.get(m.id) ?? m);
  const known = new Set(kept.map((m) => m.id));
  const added = fetched.filter((m) => !known.has(m.id));
  return [...kept, ...added].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

/** Home shows this many turns of a resumed conversation before "earlier messages". */
const HOME_RESUME_SHOWN = 6;

const CHIP_BUTTON =
  "rounded-xl bg-surface-2 px-3.5 py-2 text-[13px] font-semibold text-ink pointer-coarse:px-3.5 pointer-coarse:py-2.5 pointer-coarse:text-[13.5px] transition-[background-color,border-color,color,transform] duration-150 hover:bg-accent-soft hover:text-accent-ink active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50";

const EYEBROW = "flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-ink-3";

function deviceTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/** Approve and Undo change saved data, so the rest of the page (e.g. Home's task rail) refreshes after them. */
function planActions(refresh: () => void): PlanCardActions {
  const thenRefresh =
    <A,>(fn: (input: A) => Promise<PlanActionResult>) =>
    async (input: A) => {
      const result = await fn(input);
      if (result.ok) refresh();
      return result;
    };
  return {
    approve: thenRefresh(approvePlanItems),
    reject: rejectPlanItems,
    edit: editPlanItem,
    alternatives: requestAlternatives,
    undo: thenRefresh(undoPlanItem),
  };
}

/**
 * The live conversation: persisted history, streaming replies, proposal
 * cards, and honest error and configuration states.
 */

type Mode = "onboarding" | "assistant";

/** A one-tap conversation starter. With `checkIn`, the assistant opens a planning check-in. */
export type ChatStarter = { label: string; prompt: string; checkIn?: "daily" | "weekly" };

type Props = {
  mode: Mode;
  conversationId: string | null;
  initialMessages: ChatMessage[];
  aiConfigured: boolean;
  /** Onboarding: the assistant opens the conversation when it is empty. */
  autoStart?: boolean;
  /** Sent once as the user's first message when the conversation is empty ("How did my week go?" from Insights). */
  initialPrompt?: string | null;
  /** Shown above the composer when there are no messages yet. */
  emptyState?: ReactNode;
  suggestions?: string[];
  placeholder?: string;
  /**
   * "overlay" (Home's assistant sheet): starters send right away and sit
   * under the opening line, Home's suggestion buttons run here, and the URL
   * is left alone. "page" (onboarding): the full screen.
   */
  variant?: "page" | "overlay";
  /** Overlay only: false while the sheet is closed, so it can jump to the newest message when it opens. */
  active?: boolean;
  /** Opening line shown before the first message, built from real data (never an LLM guess). */
  opening?: string | null;
  starters?: ChatStarter[];
  /** Phase 5: buttons under the opening line (daily plan, a recommendation's actions). Work without the AI. */
  openingChips?: ProactiveChip[];
  /** Phase 5: gentle suggestions. Under the opening line, or after a resumed conversation. */
  nudges?: Nudge[];
  /** Recommendations this view shows, so the engine starts their cooldown. */
  shownRecommendationIds?: string[];
};

type Failure = { error: ClientAiError; canRetry: boolean };

/** "I finished the essay" in chat: the check-off the assistant applied gets the same toast as tapping the box. */
function chatCelebration(plan: PlanView, seen: Set<string>): CelebrationRequest | null {
  const fresh = plan.items.filter(
    (i) => i.autoApplied && i.status === "applied" && (i.action === "complete_task" || i.action === "log_habit") && !seen.has(i.id),
  );
  for (const i of fresh) seen.add(i.id);
  if (!fresh.length) return null;
  return fresh.length === 1
    ? { kind: "ai_done", title: fresh[0].title, detail: fresh[0].action === "log_habit" ? "Checked in" : undefined }
    : { kind: "ai_done", title: `${fresh.length} things checked off` };
}

export function Chat({
  mode,
  conversationId: initialConversationId,
  initialMessages,
  aiConfigured,
  autoStart = false,
  initialPrompt = null,
  emptyState,
  suggestions = [],
  placeholder = "Message Whitespace…",
  variant = "page",
  opening: openingProp = null,
  starters = [],
  openingChips: openingChipsProp = [],
  nudges: nudgesProp = [],
  shownRecommendationIds = [],
  active = true,
}: Props) {
  // Suggestions are fixed for this view: a refresh mid-conversation (a new
  // conversation was created) must not swap them under the user.
  const [openingChips] = useState(openingChipsProp);
  const [nudges] = useState(nudgesProp);
  const [opening] = useState(openingProp);
  const embedded = variant === "overlay";
  const router = useRouter();
  const planCardActions = useMemo(() => planActions(() => router.refresh()), [router]);
  const [conversationId, setConversationId] = useState(initialConversationId);
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  const [streaming, setStreaming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  /** The saved user message the running reply answers, so Stop can end it on the server too. */
  const replyingTo = useRef<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const started = useRef(false);
  // Keep showing the opening line once the conversation it started is under way.
  const [showOpening, setShowOpening] = useState(() => Boolean(opening) && initialMessages.length === 0);
  const stickToBottom = useRef(true);
  const endRef = useRef<HTMLDivElement>(null);
  // Items already celebrated, so a re-sent plan event never celebrates twice.
  const celebrated = useRef(new Set<string>());
  // Home shows the tail of a resumed conversation; earlier turns are one tap away.
  const [hiddenCount, setHiddenCount] = useState(() => (embedded ? Math.max(0, initialMessages.length - HOME_RESUME_SHOWN) : 0));
  // Suggestions the user acted on or put off in this view.
  const [handled, setHandled] = useState<ReadonlySet<string>>(() => new Set());
  const [resumeAt] = useState(() => initialMessages.length - 1);

  // Keep the newest content in view unless the user scrolled up to read.
  useEffect(() => {
    // Before anything is said, the opening line (and suggestions) start at the top.
    if (messages.length === 0 && !busy) return;
    if (!stickToBottom.current || !active) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, streaming, failure, busy, active]);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Start the cooldown for what Home showed, once per page view.
  const shownKey = shownRecommendationIds.join(",");
  useEffect(() => {
    if (!shownKey) return;
    void markRecommendationsShown({ ids: shownKey.split(",") }).catch(() => undefined);
  }, [shownKey]);

  const run = useCallback(
    async (request: {
      message?: string;
      retry?: boolean;
      checkIn?: "daily" | "weekly";
      proactive?: ChatProactive;
      /** The suggestion the user is answering, saved as the assistant's line before their message. */
      nudge?: string;
    }) => {
      if (busy) return;
      setBusy(true);
      setFailure(null);
      stickToBottom.current = true;
      const controller = new AbortController();
      abortRef.current = controller;
      replyingTo.current = request.retry ? (messages.findLast((m) => m.role === "user")?.id ?? null) : null;

      const tempId = request.message ? `pending-${Date.now()}` : null;
      if (request.message && tempId) {
        setMessages((m) => [
          ...m,
          {
            id: tempId,
            role: "user",
            content: request.message!,
            createdAt: new Date().toISOString(),
            proposals: [],
            clarifications: [],
            extractionError: null,
            plan: null,
            clarify: null,
          },
        ]);
      }

      let createdConversation = false;
      let userSaved = !request.message;
      let gotReply = false;
      // Changes applied during the turn (e.g. "it's done") must show up in the rest of the page.
      let applied = false;
      // The connection dropped (app closed, phone asleep) after the message was saved: the server keeps going.
      let lostConnection = false;

      // The opening line is shown before the conversation exists. Send it with
      // the first message so the assistant knows what it "said".
      const sendOpening = !conversationId && opening && request.message ? opening : undefined;

      for await (const event of streamChat(
        {
          mode,
          timeZone: mode === "onboarding" || !conversationId ? deviceTimeZone() : undefined,
          conversationId,
          message: request.message,
          retry: request.retry,
          checkIn: request.checkIn,
          opening: sendOpening,
          proactive: request.proactive,
          nudge: request.nudge,
        },
        controller.signal,
      )) {
        switch (event.type) {
          case "plan":
            if (event.plan?.items.some((i) => i.status === "applied")) applied = true;
            if (event.plan) celebrate(chatCelebration(event.plan, celebrated.current));
            setMessages((m) => m.map((x) => (x.id === event.messageId ? { ...x, plan: event.plan } : x)));
            break;
          case "clarify":
            setMessages((m) => m.map((x) => (x.id === event.messageId ? { ...x, clarify: event.clarify } : x)));
            break;
          case "http_error":
            if (tempId && !userSaved) {
              setMessages((m) => m.filter((x) => x.id !== tempId));
              setDraft((d) => d || request.message || "");
            }
            setFailure({ error: event.error, canRetry: false });
            break;
          case "conversation":
            if (!conversationId) {
              createdConversation = true;
              setConversationId(event.conversation.id);
            }
            break;
          case "user_message":
            userSaved = true;
            replyingTo.current = event.message.id;
            setMessages((m) => m.map((x) => (x.id === tempId ? event.message : x)));
            break;
          case "delta":
            setStreaming((s) => (s ?? "") + event.text);
            break;
          case "assistant_message":
            gotReply = true;
            setStreaming(null);
            setMessages((m) => [...m, event.message]);
            break;
          case "proposals":
            setMessages((m) =>
              m.map((x) =>
                x.id === event.messageId
                  ? {
                      ...x,
                      proposals: event.proposals,
                      clarifications: event.clarifications,
                      extractionError: event.extractionError,
                    }
                  : x,
              ),
            );
            break;
          case "error":
            setStreaming(null);
            if (event.error.code === "provider_unavailable" && userSaved && !gotReply && !controller.signal.aborted) {
              lostConnection = true;
              break;
            }
            setFailure({ error: event.error, canRetry: event.error.retryable || event.error.code === "unknown" });
            break;
          case "done":
            break;
        }
      }

      setStreaming(null);
      setBusy(false);
      abortRef.current = null;
      replyingTo.current = null;
      if (lostConnection) setNow(Date.now());
      if (controller.signal.aborted && !gotReply) {
        setFailure({
          error: { code: "aborted", message: "Stopped. Your message is saved.", retryable: true },
          canRetry: userSaved && Boolean(request.message || request.retry),
        });
      }
      // Pick up the new conversation in the history list.
      if (createdConversation || applied) router.refresh();
    },
    [busy, conversationId, mode, router, opening, messages],
  );

  // Onboarding: let the assistant say hello first.
  useEffect(() => {
    if (!autoStart || !aiConfigured || started.current || initialMessages.length > 0) return;
    started.current = true;
    void run({});
  }, [autoStart, aiConfigured, initialMessages.length, run]);

  // A question handed over from another page (Insights' "Ask about your week").
  useEffect(() => {
    if (!initialPrompt || !aiConfigured || started.current || initialMessages.length > 0) return;
    started.current = true;
    void run({ message: initialPrompt });
  }, [initialPrompt, aiConfigured, initialMessages.length, run]);

  const startWith = (s: ChatStarter) => {
    if (busy || !aiConfigured) return;
    if (!embedded && !s.checkIn) {
      setDraft(s.prompt);
      inputRef.current?.focus();
      return;
    }
    // A check-in opens a fresh planning conversation where the assistant speaks first.
    if (s.checkIn && !conversationId) {
      // The check-in opens with its own message from the assistant, so the Home line steps aside.
      setShowOpening(false);
      void run({ checkIn: s.checkIn });
    }
    else void run({ message: s.prompt });
  };

  /** A tap on a proactive button. Changes always come back as an approval card. */
  const act = (chip: ProactiveChip, nudge: Nudge | null) => {
    if (busy) return;
    const done = (id: string) => setHandled((h) => new Set(h).add(id));
    const a = chip.act;
    switch (a.kind) {
      case "dismiss":
        done(a.id);
        void dismissRecommendation({ id: a.id, reason: a.reason ?? "not_now" }).catch(() => undefined);
        return;
      case "ask":
        if (!aiConfigured) return;
        if (nudge) done(nudge.id);
        void run({ message: a.prompt, nudge: nudge?.message });
        return;
      case "recommendation":
        done(a.id);
        void run({ message: chip.label, proactive: { kind: "recommendation", id: a.id, actionId: a.actionId }, nudge: nudge?.message });
        return;
      case "daily_plan":
        void run({ message: chip.label, proactive: { kind: "daily_plan" } });
        return;
      case "catch_up":
        void run({ message: chip.label, proactive: { kind: "catch_up" } });
        return;
    }
  };
  // Home's adaptive rail sends its suggestion buttons here, so the approval card lands in the conversation.
  const actRef = useRef(act);
  useEffect(() => {
    actRef.current = act;
  });
  useEffect(() => {
    if (!embedded) return;
    const onAct = (e: Event) => {
      const { chip, nudge } = (e as CustomEvent<HomeActDetail>).detail;
      stickToBottom.current = true;
      actRef.current(chip, nudge);
      if (chip.act.kind !== "dismiss") endRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    };
    window.addEventListener(HOME_ACT_EVENT, onAct);
    return () => window.removeEventListener(HOME_ACT_EVENT, onAct);
  }, [embedded]);
  const visibleNudges = nudges.filter((n) => !handled.has(n.id));
  const openingRecHandled = openingChips.some((c) => c.act.kind === "dismiss" && handled.has(c.act.id));

  const send = () => {
    const text = draft.trim();
    if (!text || busy || !aiConfigured || text.length > CHAT_MESSAGE_MAX) return;
    setDraft("");
    setAnswering(null);
    if (inputRef.current) inputRef.current.style.height = "auto";
    void run({ message: text });
  };

  const onProposalsChange = useCallback((messageId: string, proposals: Proposal[]) => {
    setMessages((m) => m.map((x) => (x.id === messageId ? { ...x, proposals } : x)));
  }, []);

  const [answering, setAnswering] = useState<string | null>(null);
  const answer = useCallback((question: string) => {
    setAnswering(question);
    inputRef.current?.focus();
  }, []);

  const lastIsUser = messages.at(-1)?.role === "user";

  // Stop ends the reply on the server too; closing the chat doesn't.
  const stop = () => {
    const id = replyingTo.current;
    abortRef.current?.abort();
    if (id) void fetch(`/api/chat?messageId=${encodeURIComponent(id)}`, { method: "DELETE", keepalive: true }).catch(() => undefined);
  };

  // A reply that kept going while the chat was closed: check for it until it lands.
  const waitingFor = lastIsUser && !busy && !failure && conversationId ? messages.at(-1)!.id : null;
  const waitingSince = waitingFor ? Date.parse(messages.at(-1)!.createdAt) : 0;
  useEffect(() => {
    if (!waitingFor || !conversationId || waitingFor.startsWith("pending-")) return;
    if (Date.now() - waitingSince >= BACKGROUND_WAIT_MS) return;
    let stopped = false;
    const tick = async () => {
      if (stopped) return;
      setNow(Date.now());
      if (document.visibilityState === "visible") {
        const result = await recentMessages({ conversationId }).catch(() => null);
        if (stopped) return;
        if (result?.ok && result.messages.some((m) => m.role === "assistant" && Date.parse(m.createdAt) >= waitingSince)) {
          setMessages((current) => mergeMessages(current, result.messages));
          if (result.messages.some((m) => m.plan?.items.some((i) => i.status === "applied"))) router.refresh();
          return;
        }
      }
      if (Date.now() - waitingSince < BACKGROUND_WAIT_MS) timer = window.setTimeout(tick, POLL_MS);
      else setNow(Date.now());
    };
    let timer = window.setTimeout(tick, 600);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [waitingFor, waitingSince, conversationId, router]);
  const lastUserId = messages.findLast((m) => m.role === "user")?.id ?? null;
  // A saved message with no reply yet. Recent: the server is most likely still on it (the chat or app was closed).
  const lastSaved = lastIsUser && !busy && !failure && !messages.at(-1)!.id.startsWith("pending-");
  const backgroundReply = lastSaved && !!conversationId && now - Date.parse(messages.at(-1)!.createdAt) < BACKGROUND_WAIT_MS;
  const unanswered = lastSaved && !backgroundReply;
  const empty = messages.length === 0 && !busy;
  const tooLong = draft.length > CHAT_MESSAGE_MAX;

  // Voice message: words appear in the box as you talk, and send when you stop.
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const voice = useVoiceInput({
    onText: (text) => {
      setVoiceError(null);
      setDraft(text);
    },
    onDone: (text) => {
      const message = text.trim();
      setDraft("");
      if (message && aiConfigured && message.length <= CHAT_MESSAGE_MAX) void run({ message });
    },
    onError: setVoiceError,
  });
  const listening = voice.state === "listening";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        aria-live="polite"
        aria-busy={busy}
      >
        <div className={cn("w-full space-y-6", embedded ? "mx-auto max-w-2xl px-5 pb-6 pt-2 sm:px-7" : "mx-auto max-w-3xl px-4 py-6 sm:px-8")}>
          {empty && !showOpening && emptyState}

          {showOpening && opening && embedded && (
            <div className="space-y-8">
              <section aria-labelledby="home-brief" className="animate-fade-up">
                <h2 id="home-brief" className={EYEBROW}>
                  <Sparkles aria-hidden className="size-3.5 text-accent" /> Briefing
                </h2>
                <p className="mt-3 max-w-[60ch] text-[16px] leading-[1.6] tracking-[-0.01em] text-ink text-pretty sm:text-[17.5px]">{opening}</p>
                {empty && !openingRecHandled && openingChips.length > 0 && (
                  <ChipRow chips={openingChips} onAct={(c) => act(c, null)} disabled={busy} className="mt-4" />
                )}
                {empty && aiConfigured && starters.length > 0 && (
                  <div className={cn("flex flex-wrap gap-1.5", openingChips.length > 0 && !openingRecHandled ? "mt-2" : "mt-4")}>
                    {starters.map((s) => (
                      <button key={s.label} type="button" onClick={() => startWith(s)} disabled={busy} className={CHIP_BUTTON}>
                        {s.label}
                      </button>
                    ))}
                  </div>
                )}
              </section>
              {!initialMessages.length && visibleNudges.length > 0 && (
                <section aria-labelledby="home-attention" className="animate-fade-up">
                  <h2 id="home-attention" className={EYEBROW}>
                    Needs attention
                    <span className="tabular-nums text-ink-3/70">{visibleNudges.length}</span>
                  </h2>
                  <div className="mt-3">
                    <NudgeList nudges={visibleNudges} lead={null} onAct={(n, c) => act(c, n)} disabled={busy} />
                  </div>
                </section>
              )}
              {messages.length > 0 && <hr className="border-border" />}
            </div>
          )}

          {showOpening && opening && !embedded && (
            <div className="space-y-3">
              <AssistantMessage>
                <p>{opening}</p>
              </AssistantMessage>
              {empty && !openingRecHandled && openingChips.length > 0 && (
                <ChipRow chips={openingChips} onAct={(c) => act(c, null)} disabled={busy} className="pl-10" />
              )}
              {empty && aiConfigured && starters.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pl-10">
                  {starters.map((s) => (
                    <button key={s.label} type="button" onClick={() => startWith(s)} disabled={busy} className={CHIP_BUTTON}>
                      {s.label}
                    </button>
                  ))}
                </div>
              )}
              {!initialMessages.length && visibleNudges.length > 0 && (
                <div className="pl-10 pt-1">
                  <NudgeList nudges={visibleNudges} lead="Also worth a look" onAct={(n, c) => act(c, n)} disabled={busy} />
                </div>
              )}
            </div>
          )}

          {hiddenCount > 0 && (
            <button
              type="button"
              onClick={() => setHiddenCount(0)}
              className="mx-auto flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink-2"
            >
              <ChevronUp className="size-3.5" />
              {hiddenCount === 1 ? "1 earlier message" : `${hiddenCount} earlier messages`}
            </button>
          )}

          {messages.map((m, i) => {
            if (i < hiddenCount) return null;
            const next = messages[i + 1];
            // Proposals render after the reply to the message they came from.
            const proposalSource =
              m.role === "assistant" && messages[i - 1]?.role === "user"
                ? messages[i - 1]
                : m.role === "user" && (!next || next.role === "user") && !(i === messages.length - 1 && streaming !== null)
                  ? m
                  : null;
            return (
              <div key={m.id} className="space-y-3">
                {m.role === "user" ? (
                  <UserMessage pending={m.id.startsWith("pending-")}>{m.content}</UserMessage>
                ) : (
                  <AssistantMessage>
                    <RichText text={m.content} />
                  </AssistantMessage>
                )}
                {m.role === "assistant" && m.plan && (
                  <div className="sm:pl-10">
                    <PlanCard key={`${m.plan.id}:${m.plan.version}`} plan={m.plan} actions={planCardActions} disabled={busy} />
                  </div>
                )}
                {m.role === "assistant" && m.clarify && i === messages.length - 1 && !busy && aiConfigured && m.clarify.choices.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pl-10">
                    {m.clarify.choices.map((c, n) => (
                      <button key={`${n}:${c}`} type="button" onClick={() => void run({ message: c })} className={CHIP_BUTTON}>
                        {c}
                      </button>
                    ))}
                  </div>
                )}
                {proposalSource && (
                  <ProposalGroup
                    messageId={proposalSource.id}
                    proposals={proposalSource.proposals}
                    clarifications={proposalSource.id === lastUserId ? proposalSource.clarifications : []}
                    extractionError={proposalSource.extractionError}
                    onProposalsChange={onProposalsChange}
                    onAnswer={answer}
                  />
                )}
                {i === resumeAt && visibleNudges.length > 0 && (
                  <AssistantMessage>
                    <NudgeList
                      nudges={visibleNudges}
                      lead={visibleNudges.length > 1 ? "A couple of things I noticed" : "Something I noticed"}
                      onAct={(n, c) => act(c, n)}
                      disabled={busy}
                    />
                  </AssistantMessage>
                )}
              </div>
            );
          })}

          {streaming !== null && streaming.length > 0 && (
            <AssistantMessage>
              <RichText text={streaming} />
            </AssistantMessage>
          )}
          {((busy && !streaming) || backgroundReply) && (
            <ThinkingState label={mode === "onboarding" && messages.length === 0 ? "Getting ready" : undefined} />
          )}

          {unanswered && aiConfigured && (
            <SystemNotice
              action={
                <button
                  type="button"
                  onClick={() => void run({ retry: true })}
                  className={buttonClasses("secondary", "sm", "-my-1 h-7 px-2.5 text-[12px]")}
                >
                  <RotateCcw className="size-3.5" /> Get a reply
                </button>
              }
            >
              This message doesn&apos;t have a reply yet.
            </SystemNotice>
          )}

          {failure && (
            <SystemNotice
              tone="warn"
              action={
                failure.canRetry && lastIsUser ? (
                  <button
                    type="button"
                    onClick={() => void run({ retry: true })}
                    className={buttonClasses("secondary", "sm", "-my-1 h-7 px-2.5 text-[12px]")}
                  >
                    <RotateCcw className="size-3.5" /> Retry
                  </button>
                ) : failure.canRetry && mode === "onboarding" && messages.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => void run({})}
                    className={buttonClasses("secondary", "sm", "-my-1 h-7 px-2.5 text-[12px]")}
                  >
                    <RotateCcw className="size-3.5" /> Try again
                  </button>
                ) : null
              }
            >
              {failure.error.message}
            </SystemNotice>
          )}
          <div ref={endRef} aria-hidden className="scroll-mb-36" />
        </div>
      </div>

      <div
        className={cn(
          embedded ? "border-t border-border/70 bg-surface-3" : "border-t border-border bg-surface/80 backdrop-blur",
        )}
      >
        <div className={cn("w-full", embedded ? "mx-auto max-w-2xl px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 sm:px-6" : "mx-auto max-w-3xl px-4 pb-4 pt-3 sm:px-8")}>
          {!aiConfigured ? (
            <NotConfigured />
          ) : (
            <>
              {empty && !showOpening && starters.length > 0 && (
                <div className="scroll-row -mx-4 mb-3 flex gap-1.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
                  {starters.map((s) => (
                    <button key={s.label} type="button" onClick={() => startWith(s)} className={cn(CHIP_BUTTON, "shrink-0")}>
                      {s.label}
                    </button>
                  ))}
                </div>
              )}
              {empty && !showOpening && suggestions.length > 0 && (
                <div className="scroll-row -mx-4 mb-3 flex gap-1.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
                  {suggestions.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => {
                        setDraft(p);
                        inputRef.current?.focus();
                      }}
                      className={cn(CHIP_BUTTON, "shrink-0")}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  send();
                }}
                data-listening={listening}
                className={cn(
                  "ai-composer flex items-end gap-2 rounded-2xl border p-2 transition-[border-color,box-shadow,background-color] duration-200",
                  embedded ? "bg-surface-2 focus-within:bg-surface focus-within:shadow-pop" : "bg-surface shadow-card focus-within:shadow-pop",
                  tooLong ? "border-danger/60" : cn(embedded ? "border-transparent" : "border-border", "hover:border-border-strong focus-within:border-accent/60"),
                )}
              >
                <label htmlFor={`${mode}-input`} className="sr-only">
                  Message
                </label>
                <textarea
                  ref={inputRef}
                  id={`${mode}-input`}
                  value={draft}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    const el = e.currentTarget;
                    el.style.height = "auto";
                    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      send();
                    }
                  }}
                  rows={1}
                  readOnly={listening}
                  placeholder={listening ? "Listening…" : (answering ?? placeholder)}
                  className={cn(
                    "max-h-40 flex-1 resize-none bg-transparent px-2.5 py-2 text-ink placeholder:text-ink-3 composer-input placeholder-shown:overflow-hidden placeholder-shown:text-ellipsis placeholder-shown:whitespace-nowrap",
                    embedded ? "min-h-10 text-[15px]" : "min-h-9 text-sm", "pointer-coarse:text-base",
                  )}
                />
                {listening ? (
                  <button
                    type="button"
                    onClick={voice.stop}
                    aria-label="Stop and send"
                    className="ai-mic-live flex h-9 shrink-0 items-center gap-2 rounded-xl bg-danger px-3 text-white transition-transform active:scale-95 pointer-coarse:h-10"
                  >
                    <span aria-hidden className="ai-voice-bars flex h-4 items-center gap-[3px]">
                      <span />
                      <span />
                      <span />
                      <span />
                      <span />
                    </span>
                    <span className="text-[13px] font-semibold">Send</span>
                  </button>
                ) : busy ? (
                  <button
                    type="button"
                    onClick={stop}
                    aria-label="Stop"
                    className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface-2 text-ink-2 transition-colors hover:text-ink active:scale-95"
                  >
                    <Square className="size-3.5 fill-current" />
                  </button>
                ) : !draft.trim() && voice.state === "idle" ? (
                  <button
                    type="button"
                    onClick={() => {
                      setVoiceError(null);
                      voice.start();
                    }}
                    aria-label="Voice message"
                    title="Voice message"
                    className="grid size-9 shrink-0 place-items-center rounded-xl pointer-coarse:size-10 brand-gradient text-white shadow-[0_6px_16px_-8px_var(--accent)] transition-transform duration-150 active:scale-95"
                  >
                    <Mic className="size-[18px]" strokeWidth={2.1} />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!draft.trim() || tooLong}
                    aria-label="Send"
                    className="grid size-9 shrink-0 place-items-center rounded-xl pointer-coarse:size-10 bg-accent text-on-accent shadow-[0_6px_16px_-8px_var(--accent)] transition-[background-color,transform] duration-150 hover:bg-accent-hover active:scale-95 disabled:bg-border disabled:text-ink-3 disabled:shadow-none"
                  >
                    <ArrowUp className="size-4" strokeWidth={2.25} />
                  </button>
                )}
              </form>
              <p className={cn("mt-2 text-center text-[11px]", tooLong || voiceError ? "text-danger" : "text-ink-3")}>
                {voiceError
                  ? voiceError
                  : listening
                    ? "Talk naturally. It sends when you pause, or tap Send."
                    : tooLong
                  ? `That's ${draft.length.toLocaleString()} characters. Keep it under ${CHAT_MESSAGE_MAX.toLocaleString()}.`
                  : "What you ask for happens right away, with Undo. Whitespace's own suggestions wait for you."}
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function NotConfigured() {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-dashed border-border-strong bg-surface-2/60 px-4 py-3.5">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface text-ink-3">
        <KeyRound className="size-4" />
      </span>
      <div className="text-[13px] leading-relaxed">
        <p className="font-medium text-ink">The assistant isn&apos;t set up yet</p>
        <p className="mt-0.5 text-ink-2">
          Add <code className="rounded bg-surface px-1 py-0.5 font-mono text-[12px]">ANTHROPIC_API_KEY</code> to the
          server environment and restart. Your saved conversations stay here in the meantime.
        </p>
      </div>
    </div>
  );
}
