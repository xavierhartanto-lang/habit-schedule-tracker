"use client";

import { useEffect, useRef } from "react";

/**
 * Android's back button (and the browser's) closes an open sheet or dialog
 * instead of leaving the screen or the app. While `open`, an extra history
 * entry sits on top; back removes it and calls `close`. Closing any other way
 * removes the entry again, so the next back goes to the previous screen.
 */
export function useBackToClose(open: boolean, close: () => void): void {
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });

  useEffect(() => {
    if (!open) return;
    const marker = `o${Math.random().toString(36).slice(2, 10)}`;
    // Keep Next's own state on the entry, so going back to it restores the same page.
    const state = (window.history.state ?? {}) as Record<string, unknown>;
    window.history.pushState({ ...state, wsOverlay: marker }, "");
    let popped = false;
    const onPop = () => {
      if ((window.history.state as { wsOverlay?: string } | null)?.wsOverlay === marker) return; // a dialog above us closed
      popped = true;
      closeRef.current();
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      if (popped) return;
      // Closed from the page (X, Escape, backdrop). After this tick, so a link that
      // closed the sheet and navigated has pushed its own entry: then leave it.
      window.setTimeout(() => {
        if ((window.history.state as { wsOverlay?: string } | null)?.wsOverlay === marker) window.history.back();
      }, 0);
    };
  }, [open]);
}
