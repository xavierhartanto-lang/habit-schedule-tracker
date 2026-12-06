"use client";

import type { CelebrationMode, CelebrationRequest } from "@/lib/celebrate/rules";

/**
 * Fire-and-forget: any client component can call celebrate() after something
 * gets finished. The CelebrationLayer (mounted once in the app shell) decides
 * whether it's a toast, a moment, or nothing beyond the tick.
 */
export const CELEBRATE_EVENT = "ws:celebrate";
export const DISMISS_EVENT = "ws:celebrate-dismiss";
const MODE_KEY = "ws.celebrations.mode";
export const MODE_EVENT = "ws:celebrate-mode";

export function celebrate(reqs: CelebrationRequest | CelebrationRequest[] | null | undefined) {
  const list = Array.isArray(reqs) ? reqs : reqs ? [reqs] : [];
  if (!list.length || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<CelebrationRequest[]>(CELEBRATE_EVENT, { detail: list }));
}

/** Settings' Preview button: skips the rules and shows what the chosen mode looks like. */
export const PREVIEW_EVENT = "ws:celebrate-preview";
export function previewCelebration(mode: CelebrationMode) {
  const req: CelebrationRequest =
    mode === "subtle"
      ? { kind: "habit_week", title: "Morning run", detail: "3 of 3 this week" }
      : { kind: "task_high", title: "History essay draft" };
  window.dispatchEvent(new CustomEvent(PREVIEW_EVENT, { detail: { req, tier: mode === "subtle" ? "toast" : "moment" } }));
}

/** Undo pulls a celebration that's still on screen. */
export function dismissCelebration() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(DISMISS_EVENT));
}

export function readMode(): CelebrationMode {
  try {
    const v = window.localStorage.getItem(MODE_KEY);
    return v === "subtle" || v === "off" ? v : "full";
  } catch {
    return "full";
  }
}

export function writeMode(mode: CelebrationMode) {
  try {
    window.localStorage.setItem(MODE_KEY, mode);
  } catch {
    /* private mode: fine, it just won't stick */
  }
  document.documentElement.dataset.celebrate = mode;
  window.dispatchEvent(new Event(MODE_EVENT));
}
