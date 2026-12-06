"use client";

import { decideBatch, emptyState, KIND_RULES, type CelebrationRequest, type CelebrationState, type CelebrationTier } from "@/lib/celebrate/rules";
import { cn } from "@/lib/utils/cn";
import { useEffect, useRef, useState } from "react";
import { CELEBRATE_EVENT, DISMISS_EVENT, PREVIEW_EVENT, readMode } from "./celebrate";
import { Seal } from "./seal";

const STATE_KEY = "ws.celebrations.state";
/** Requests that land this close together are one finish (e.g. last task + list clear). */
const BATCH_MS = 140;
const SHOW_MS: Record<CelebrationTier, number> = { toast: 2600, moment: 2400 };
const EXIT_MS = 220;

type Shown = { id: number; req: CelebrationRequest; tier: CelebrationTier; leaving: boolean };

function load(): CelebrationState {
  try {
    const raw = window.localStorage.getItem(STATE_KEY);
    return raw ? { ...emptyState(), ...(JSON.parse(raw) as CelebrationState) } : emptyState();
  } catch {
    return emptyState();
  }
}

function save(s: CelebrationState) {
  try {
    window.localStorage.setItem(STATE_KEY, JSON.stringify(s));
  } catch {
    /* storage full or blocked: rules just reset next time */
  }
}

/** The device's local date. Close enough to the account zone for "once a day". */
function localDay(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** A light buzz on Android. Silent elsewhere (iOS Safari has no vibrate). */
function haptic(tier: CelebrationTier) {
  try {
    navigator.vibrate?.(tier === "moment" ? [12, 70, 18] : 10);
  } catch {
    /* not allowed without a recent tap; that's fine */
  }
}

/**
 * Mounted once in the app shell. Listens for celebrate(), runs the rules in
 * lib/celebrate/rules.ts, and shows at most one celebration at a time. Never
 * steals focus or blocks a tap for long: a tap anywhere or Esc closes it.
 */
export function CelebrationLayer() {
  const [shown, setShown] = useState<Shown | null>(null);
  const queue = useRef<CelebrationRequest[]>([]);
  const seq = useRef(0);

  useEffect(() => {
    document.documentElement.dataset.celebrate = readMode();
    let batch: ReturnType<typeof setTimeout> | undefined;

    const flush = () => {
      const reqs = queue.current;
      queue.current = [];
      const { shown: pick, state } = decideBatch(reqs, load(), { now: Date.now(), day: localDay(), mode: readMode() });
      save(state);
      if (!pick) return;
      haptic(pick.tier);
      // A moment on screen isn't interrupted by a toast.
      setShown((cur) => (cur && !cur.leaving && cur.tier === "moment" && pick.tier === "toast" ? cur : { ...pick, id: ++seq.current, leaving: false }));
    };
    const onRequest = (e: Event) => {
      queue.current.push(...(e as CustomEvent<CelebrationRequest[]>).detail);
      clearTimeout(batch);
      batch = setTimeout(flush, BATCH_MS);
    };
    const onPreview = (e: Event) => {
      const { req, tier } = (e as CustomEvent<{ req: CelebrationRequest; tier: CelebrationTier }>).detail;
      haptic(tier);
      setShown({ req, tier, id: ++seq.current, leaving: false });
    };
    const onDismiss = () => setShown((cur) => (cur ? { ...cur, leaving: true } : cur));
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onDismiss();

    window.addEventListener(CELEBRATE_EVENT, onRequest);
    window.addEventListener(DISMISS_EVENT, onDismiss);
    window.addEventListener(PREVIEW_EVENT, onPreview);
    window.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(batch);
      window.removeEventListener(CELEBRATE_EVENT, onRequest);
      window.removeEventListener(DISMISS_EVENT, onDismiss);
      window.removeEventListener(PREVIEW_EVENT, onPreview);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  // Stay, then leave, then unmount.
  useEffect(() => {
    if (!shown) return;
    const t = shown.leaving
      ? setTimeout(() => setShown((cur) => (cur?.id === shown.id ? null : cur)), EXIT_MS)
      : setTimeout(() => setShown((cur) => (cur?.id === shown.id ? { ...cur, leaving: true } : cur)), SHOW_MS[shown.tier]);
    return () => clearTimeout(t);
  }, [shown]);

  const close = () => setShown((cur) => (cur ? { ...cur, leaving: true } : cur));

  return (
    <div aria-live="polite" role="status" className="contents">
      {shown?.tier === "toast" && <Toast key={shown.id} shown={shown} onClose={close} />}
      {shown?.tier === "moment" && <Moment key={shown.id} shown={shown} onClose={close} />}
    </div>
  );
}

const label = (req: CelebrationRequest) => req.detail ?? KIND_RULES[req.kind].label;

function Toast({ shown, onClose }: { shown: Shown; onClose: () => void }) {
  const { req } = shown;
  return (
    <div
      className={cn(
        "pointer-events-none fixed inset-x-0 z-[70] flex justify-center px-4",
        "bottom-[calc(var(--tabbar-h)+0.75rem)] lg:bottom-6 lg:pl-[15.75rem]",
      )}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label={`${KIND_RULES[req.kind].label}: ${req.title}. Close`}
        className={cn(
          "pointer-events-auto flex w-full max-w-[22rem] items-center gap-3 rounded-[20px] border border-border bg-surface-3 py-2.5 pl-2.5 pr-4 text-left shadow-pop",
          shown.leaving ? "celebrate-toast-out" : "celebrate-toast-in",
        )}
      >
        <Seal kind={req.kind} size="toast" />
        <span className="min-w-0 flex-1">
          <span className="block text-[11.5px] font-medium uppercase tracking-[0.06em] text-accent-ink">{label(req)}</span>
          <span className="block truncate text-[15px] font-semibold text-ink">{req.title}</span>
        </span>
      </button>
    </div>
  );
}

function Moment({ shown, onClose }: { shown: Shown; onClose: () => void }) {
  const { req } = shown;
  const headline = req.title;
  const sub = req.detail ?? null;
  return (
    <div
      onClick={onClose}
      className={cn(
        "fixed inset-0 z-[70] grid place-items-center bg-bg/55 px-6 backdrop-blur-[2px] lg:pl-[15.75rem]",
        shown.leaving ? "celebrate-fade-out" : "celebrate-fade-in",
      )}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label={`${headline}${sub ? `. ${sub}` : ""}. Close`}
        className={cn(
          "flex w-[min(20rem,100%)] flex-col items-center rounded-[28px] border border-border bg-surface-3 px-7 pb-7 pt-8 text-center shadow-pop",
          shown.leaving ? "celebrate-card-out" : "celebrate-card-in",
        )}
      >
        <Seal kind={req.kind} size="moment" />
        <span className="celebrate-rise mt-5 block text-[11.5px] font-medium uppercase tracking-[0.08em] text-accent-ink">{KIND_RULES[req.kind].label}</span>
        <span className="celebrate-rise mt-1.5 block max-w-full text-[22px] font-semibold leading-tight tracking-tight text-ink text-balance [overflow-wrap:anywhere]">
          {headline}
        </span>
        {sub && <span className="celebrate-rise mt-1.5 block text-[13.5px] text-ink-3">{sub}</span>}
      </button>
    </div>
  );
}
