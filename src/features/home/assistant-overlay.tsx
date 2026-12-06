"use client";

import { Chat } from "@/features/assistant/chat";
import { cn } from "@/lib/utils/cn";
import { Plus, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { HOME_ACT_EVENT, HOME_OPEN_EVENT, openHomeAssistant, type HomeActDetail } from "./adaptive/home-bridge";
import { ConversationMenu, type ConversationSummary } from "./conversation-menu";
import { useBackToClose } from "@/lib/hooks/use-back-to-close";
import "@/features/assistant/assistant.css";

type ChatProps = Omit<ComponentProps<typeof Chat>, "variant" | "active" | "mode">;

const ICON_BUTTON =
  "grid size-9 place-items-center rounded-xl text-ink-3 transition-[background-color,color,transform] duration-150 hover:bg-surface-2 hover:text-ink active:scale-95 pointer-coarse:size-11";

/**
 * The assistant on Home, as a sheet over the page instead of a chat log on
 * it. Full screen on phones, a side panel from sm up. The conversation
 * mounts the first time the sheet opens and then stays mounted, so a
 * running reply or an approval card survives closing and reopening.
 *
 * Opens from the header's "Ask AI" button, the phone tab bar's center
 * button (/?chat=1), ⌘K / Ctrl+K, "Plan my day", and any suggestion button
 * on Home (HOME_ACT_EVENT), which then runs inside it. This is the only
 * home of the assistant: the old /assistant page redirects here.
 */
export function AssistantOverlay({
  chat,
  resumed,
  conversations,
  autoOpen = false,
}: {
  chat: ChatProps;
  /** True when Home picked up a conversation (today's, or one picked from past chats). */
  resumed: boolean;
  /** Recent chats for the history menu. */
  conversations: ConversationSummary[];
  /** Open on load, e.g. after "New chat" (/?new=1) or from another page (/?chat=1). */
  autoOpen?: boolean;
}) {
  const [open, setOpen] = useState(autoOpen);
  const [mounted, setMounted] = useState(autoOpen);
  // An action that arrived before the conversation existed; replayed once it has mounted.
  const pending = useRef<HomeActDetail | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  // Phone back closes the sheet instead of leaving Home.
  useBackToClose(open, () => setOpen(false));

  useEffect(() => {
    const onOpen = () => {
      setMounted(true);
      setOpen(true);
    };
    const onAct = (e: Event) => {
      const detail = (e as CustomEvent<HomeActDetail>).detail;
      if (!mounted) {
        pending.current = detail;
        setMounted(true);
      }
      // A "not now" needs no sheet: the chat records it in the background.
      if (detail.chip.act.kind !== "dismiss") setOpen(true);
    };
    // ⌘K / Ctrl+K opens the assistant from anywhere on Home.
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      e.preventDefault();
      onOpen();
    };
    window.addEventListener(HOME_OPEN_EVENT, onOpen);
    window.addEventListener(HOME_ACT_EVENT, onAct);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(HOME_OPEN_EVENT, onOpen);
      window.removeEventListener(HOME_ACT_EVENT, onAct);
      window.removeEventListener("keydown", onKey);
    };
  }, [mounted]);

  // The chat's own listener is registered by now (child effects run first): hand it the action.
  useEffect(() => {
    if (!mounted || !pending.current) return;
    // Next tick, so a dev-mode effect re-run can't abort the reply it starts.
    const id = window.setTimeout(() => {
      const detail = pending.current;
      pending.current = null;
      if (detail) window.dispatchEvent(new CustomEvent<HomeActDetail>(HOME_ACT_EVENT, { detail }));
    }, 0);
    return () => window.clearTimeout(id);
  }, [mounted]);

  // Escape closes; the page behind doesn't scroll; focus returns to where it was.
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // On a touch screen, focusing the composer would throw up the keyboard over the briefing.
    if (window.matchMedia("(pointer: fine)").matches) {
      panel.current?.querySelector<HTMLElement>("textarea")?.focus({ preventScroll: true });
    } else {
      panel.current?.querySelector<HTMLElement>("[data-close]")?.focus({ preventScroll: true });
    }
    const onKey = (e: KeyboardEvent) => {
      // A dialog opened from inside the sheet (e.g. editing a plan item) closes first.
      if (e.key !== "Escape" || document.querySelectorAll('[role="dialog"][aria-modal="true"]').length > 1) return;
      setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      previous?.focus?.({ preventScroll: true });
    };
  }, [open]);

  const conversationId = chat.conversationId;

  return (
    <div
      className={cn("fixed inset-0 z-50", !open && "pointer-events-none invisible")}
      aria-hidden={!open}
      inert={!open}
    >
      <div
        aria-hidden
        onClick={() => setOpen(false)}
        className={cn(
          "absolute inset-0 bg-[rgb(5_7_12/0.55)] backdrop-blur-[3px] transition-opacity duration-200",
          open ? "opacity-100" : "opacity-0",
        )}
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="Whitespace assistant"
        className={cn(
          "absolute inset-0 flex flex-col bg-surface-3 pt-[env(safe-area-inset-top)] transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)]",
          "sm:inset-y-3 sm:left-auto sm:right-3 sm:w-[min(560px,calc(100vw-1.5rem))] sm:rounded-[24px] sm:border sm:border-border sm:pt-0 sm:shadow-pop",
          open ? "translate-y-0 opacity-100 sm:translate-x-0" : "translate-y-6 opacity-0 sm:translate-x-8 sm:translate-y-0",
        )}
      >
        <div aria-hidden className="ai-aurora sm:rounded-t-[24px]" />
        <header className="relative flex h-14 shrink-0 items-center justify-between gap-2 pl-5 pr-2 sm:h-16 sm:pl-6 sm:pr-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <AiGlyph className="size-8" />
            <div className="min-w-0">
              <h2 className="truncate text-[15px] font-semibold leading-tight tracking-[-0.01em] text-ink">Whitespace AI</h2>
              <p className="flex items-center gap-1.5 truncate text-[12px] leading-tight text-ink-3">
                <span aria-hidden className="size-1.5 rounded-full bg-accent-2 shadow-[0_0_8px_var(--accent-2)]" />
                Knows your whole schedule
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {resumed && (
              <Link href="/?new=1" aria-label="New chat" title="New chat" className={ICON_BUTTON}>
                <Plus className="size-[18px]" />
              </Link>
            )}
            <ConversationMenu conversations={conversations} activeId={conversationId} buttonClassName={ICON_BUTTON} />
            <button type="button" data-close onClick={() => setOpen(false)} aria-label="Close assistant" className={ICON_BUTTON}>
              <X className="size-[18px]" />
            </button>
          </div>
        </header>
        <div className="relative min-h-0 flex-1">
          {mounted && <Chat {...chat} mode="assistant" variant="overlay" active={open} />}
        </div>
      </div>
    </div>
  );
}

/** The assistant's mark: a soft violet orb with a spark, used for every way into the assistant on Home. */
export function AiGlyph({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative grid shrink-0 place-items-center rounded-full bg-[radial-gradient(circle_at_30%_25%,var(--brand-from),var(--brand-to)_70%)] text-white shadow-[0_6px_18px_-8px_var(--accent)]",
        className,
      )}
    >
      <Sparkles className="size-[45%]" strokeWidth={2.2} />
    </span>
  );
}

/**
 * Home's way into the assistant: a labeled pill, so it reads as "the AI"
 * at a glance on any screen. A dot shows when something is waiting there.
 */
export function AssistantTrigger({ waiting = false, className }: { waiting?: boolean; className?: string }) {
  return (
    <button
      type="button"
      onClick={openHomeAssistant}
      aria-label={waiting ? "Ask AI, something is waiting" : "Ask AI"}
      aria-haspopup="dialog"
      aria-keyshortcuts="Meta+K Control+K"
      className={cn(
        "brand-gradient group relative flex h-12 shrink-0 items-center gap-2 rounded-full pl-1.5 pr-4 text-white shadow-[0_10px_28px_-10px_var(--accent)] ring-1 ring-white/15 transition-[transform,box-shadow] duration-200 hover:shadow-[0_14px_34px_-10px_var(--accent)] active:scale-95 sm:pr-3",
        className,
      )}
    >
      <span className="grid size-9 place-items-center rounded-full bg-white/20">
        <Sparkles className="size-[18px] transition-transform duration-300 group-hover:rotate-12" strokeWidth={2.2} />
      </span>
      <span className="text-[15px] font-semibold tracking-[-0.01em]">Ask AI</span>
      <kbd className="ml-1 hidden rounded-md bg-white/15 px-1.5 py-0.5 font-sans text-[11px] font-medium text-white/85 pointer-fine:sm:inline-block">⌘K</kbd>
      {waiting && (
        <span aria-hidden className="absolute -right-0.5 -top-0.5 size-3 rounded-full border-2 border-bg bg-accent-2" />
      )}
    </button>
  );
}

/**
 * Phones: a full-width "ask" bar under the greeting, shaped like a message
 * box so it reads as the AI at a glance and leaves the greeting the full width.
 */
export function AssistantBar({ waiting = false, className }: { waiting?: boolean; className?: string }) {
  return (
    <button
      type="button"
      onClick={openHomeAssistant}
      aria-label={waiting ? "Ask AI, something is waiting" : "Ask AI"}
      aria-haspopup="dialog"
      className={cn(
        "group flex h-14 w-full items-center gap-3 rounded-2xl border border-accent/25 bg-surface pl-2 pr-4 text-left shadow-card transition-[transform,border-color] duration-150 active:scale-[0.98] dark:border-accent/35",
        className,
      )}
    >
      <AiGlyph className="size-10" />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold leading-tight text-ink">Ask AI</span>
        <span className="block truncate text-[12.5px] leading-tight text-ink-3">Plan, move or add anything</span>
      </span>
      {waiting && <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-accent-2" />}
    </button>
  );
}
