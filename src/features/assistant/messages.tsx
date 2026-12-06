"use client";

import { cn } from "@/lib/utils/cn";
import { Info, Sparkles } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

export function UserMessage({ children, pending }: { children: ReactNode; pending?: boolean }) {
  return (
    <div className="flex justify-end animate-fade-up">
      <div
        className={cn(
          "max-w-[85%] whitespace-pre-wrap break-words rounded-[18px] rounded-br-md bg-accent px-4 py-2.5 text-[14.5px] font-medium leading-relaxed text-on-accent shadow-[0_8px_20px_-10px_var(--accent)] transition-opacity sm:max-w-[70%]",
          pending && "opacity-60",
        )}
      >
        {children}
      </div>
    </div>
  );
}

/** Assistant turns read like notes from a planner, not chat bubbles: the mark, then the text. */
export function AssistantMessage({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex gap-3 animate-fade-up">
      <AssistantAvatar />
      <div className="min-w-0 flex-1 pt-0.5">
        <div className="break-words text-[14.5px] leading-relaxed text-ink">{children}</div>
        {footer && <div className="mt-3">{footer}</div>}
      </div>
    </div>
  );
}

export function AssistantAvatar() {
  return (
    <span aria-hidden className="brand-gradient grid size-7 shrink-0 place-items-center rounded-[9px] text-white shadow-[0_4px_12px_-4px_rgb(79_70_229/0.55)]">
      <Sparkles className="size-3.5" />
    </span>
  );
}

/** What the assistant is doing, in turn, while it works. It really does check all of these. */
const WORKING = ["Reading your calendar", "Checking tasks and automations", "Looking through everything you've saved", "Weighing your week", "Putting it together"];

export function ThinkingState({ label }: { label?: string }) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (label) return;
    const id = window.setInterval(() => setStep((s) => Math.min(s + 1, WORKING.length - 1)), 1700);
    return () => window.clearInterval(id);
  }, [label]);
  const text = label ?? WORKING[step];
  return (
    <div className="flex items-center gap-3 animate-fade-up">
      <span aria-hidden className="ai-orb brand-gradient grid size-7 shrink-0 place-items-center rounded-[9px] text-white">
        <Sparkles className="size-3.5 animate-pulse" />
      </span>
      <div role="status" className="text-[13px] font-medium">
        <span key={text} className="ai-label-swap ai-shimmer inline-block">
          {text}…
        </span>
      </div>
    </div>
  );
}

export function SystemNotice({
  children,
  tone = "info",
  action,
}: {
  children: ReactNode;
  tone?: "info" | "warn";
  action?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "mx-auto flex max-w-md items-start gap-2 rounded-xl px-3.5 py-2.5 text-[13px] animate-fade-up",
        tone === "warn" ? "bg-[var(--cat-creative-soft)] text-ink-2 ring-1 ring-inset ring-[var(--cat-creative)]/20" : "bg-surface-2 text-ink-2",
      )}
    >
      <Info aria-hidden className="mt-0.5 size-3.5 shrink-0 text-ink-3" />
      <span className="min-w-0 flex-1">{children}</span>
      {action}
    </div>
  );
}
