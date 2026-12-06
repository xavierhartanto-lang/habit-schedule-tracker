"use client";

import { Button, Card, CardBody, CardHeader, Segmented } from "@/components/ui";
import type { CelebrationMode } from "@/lib/celebrate/rules";
import { useSyncExternalStore } from "react";
import { MODE_EVENT, previewCelebration, readMode, writeMode } from "./celebrate";

const OPTIONS = [
  { value: "full", label: "Full" },
  { value: "subtle", label: "Subtle" },
  { value: "off", label: "Off" },
] as const;

const HINT: Record<CelebrationMode, string> = {
  full: "A small card when you finish something. A bigger one for milestones, a few times a day at most.",
  subtle: "Milestones only, as a small card. Everyday check-offs just draw their check.",
  off: "No cards or animations. Checks still appear, without motion.",
};

const subscribe = (cb: () => void) => {
  window.addEventListener(MODE_EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(MODE_EVENT, cb);
    window.removeEventListener("storage", cb);
  };
};

/** Settings: how much Whitespace celebrates. Saved per device, so a shared laptop and a phone can differ. */
export function CelebrationsCard() {
  const mode = useSyncExternalStore(subscribe, readMode, () => "full" as CelebrationMode);
  return (
    <Card id="celebrations" className="scroll-mt-6">
      <CardHeader title="Celebrations" description="What you see when you finish something. Saved on this device." />
      <CardBody className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented label="Celebrations" value={mode} options={OPTIONS} onChange={writeMode} className="w-full max-w-xs" />
          <Button type="button" size="sm" variant="ghost" disabled={mode === "off"} onClick={() => previewCelebration(mode)}>
            Preview
          </Button>
        </div>
        <p className="text-[13px] text-ink-3">{HINT[mode]}</p>
      </CardBody>
    </Card>
  );
}
