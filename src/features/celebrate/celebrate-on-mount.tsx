"use client";

import type { CelebrationRequest } from "@/lib/celebrate/rules";
import { useEffect } from "react";
import { celebrate } from "./celebrate";

/** For server-rendered pages: celebrate once the page is on screen. The rules' keys stop repeats. */
export function CelebrateOnMount({ request, delayMs = 600 }: { request: CelebrationRequest; delayMs?: number }) {
  const json = JSON.stringify(request);
  useEffect(() => {
    const t = setTimeout(() => celebrate(JSON.parse(json) as CelebrationRequest), delayMs);
    return () => clearTimeout(t);
  }, [json, delayMs]);
  return null;
}
