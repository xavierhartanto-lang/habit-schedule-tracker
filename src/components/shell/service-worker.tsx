"use client";

import { useEffect } from "react";

/**
 * Registers the service worker on every visit, not only when notifications
 * are turned on: Android's share menu ("Share to Whitespace") needs it to
 * pass a shared photo to Snap to plan. Re-registering is a no-op.
 */
export function ServiceWorker() {
  useEffect(() => {
    if (!("serviceWorker" in navigator) || process.env.NODE_ENV !== "production") return;
    void navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => undefined);
  }, []);
  return null;
}
