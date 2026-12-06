"use client";

import { cn } from "@/lib/utils/cn";
import { Check } from "lucide-react";
import { useState } from "react";

/**
 * The smallest celebration: a check that draws itself in with one ripple.
 * Animates only on the change to done, never for items that load done.
 * Put it inside a `relative` checkbox; the ripple fills the box's shape.
 */
export function TickMark({ on, className, strokeWidth = 3, rounded = "rounded-md" }: { on: boolean; className?: string; strokeWidth?: number; rounded?: string }) {
  const [prev, setPrev] = useState(on);
  const [played, setPlayed] = useState(0);
  if (on !== prev) {
    setPrev(on);
    if (on) setPlayed((n) => n + 1);
  }
  if (!on) return null;
  return (
    <>
      {played > 0 && <span key={`r${played}`} aria-hidden className={cn("tick-ripple absolute inset-0 border-2 border-accent", rounded)} />}
      <Check key={`c${played}`} aria-hidden className={cn(played > 0 && "tick-draw", className)} strokeWidth={strokeWidth} />
    </>
  );
}

