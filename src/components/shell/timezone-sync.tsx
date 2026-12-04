"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui";
import { checkTimeZone, switchToDeviceTimeZone } from "@/features/shared/timezone-actions";
import { formatTimeInZone } from "@/lib/scheduling/zoned";

const KEEP_KEY = "ws-tz-keep";

/** "America/Los_Angeles" -> "Los Angeles". */
export function zoneCity(timeZone: string): string {
  return (timeZone.split("/").pop() ?? timeZone).replaceAll("_", " ");
}

/**
 * Once per browser session, compares this device's zone with the account's.
 * On the UTC default, the device zone is adopted. If they disagree (wrong
 * zone picked, or travelling), a small card offers a one-tap switch. Nothing
 * changes until the user taps it.
 */
export function TimeZoneSync() {
  const router = useRouter();
  const [differs, setDiffers] = useState<{ account: string; device: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let tz: string | undefined;
    try {
      if (sessionStorage.getItem("ws-tz-checked")) return;
      sessionStorage.setItem("ws-tz-checked", "1");
    } catch {
      // Storage blocked: still check once for this page view.
    }
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return;
    }
    if (!tz) return;
    const device = tz;
    void checkTimeZone(device)
      .then((r) => {
        if (r.status === "changed") router.refresh();
        if (r.status !== "differs") return;
        try {
          if (localStorage.getItem(KEEP_KEY) === `${r.account}|${r.device}`) return;
        } catch {
          // No storage: ask anyway.
        }
        setDiffers({ account: r.account, device: r.device });
      })
      .catch(() => undefined);
  }, [router]);

  if (!differs) return null;
  const keep = () => {
    try {
      localStorage.setItem(KEEP_KEY, `${differs.account}|${differs.device}`);
    } catch {
      // Fine: it just asks again next session.
    }
    setDiffers(null);
  };
  const use = () => {
    setBusy(true);
    void switchToDeviceTimeZone(differs.device)
      .then((r) => {
        if (r.ok) {
          setDiffers(null);
          router.refresh();
        }
      })
      .finally(() => setBusy(false));
  };

  return <TimeZoneCard account={differs.account} device={differs.device} busy={busy} onUse={use} onKeep={keep} />;
}

export function TimeZoneCard({
  account,
  device,
  busy,
  onUse,
  onKeep,
}: {
  account: string;
  device: string;
  busy: boolean;
  onUse: () => void;
  onKeep: () => void;
}) {
  const now = new Date();
  return (
    <div
      role="status"
      className="fixed inset-x-3 bottom-[calc(var(--tabbar-h,0px)+1rem)] z-50 mx-auto max-w-md rounded-2xl border border-border bg-surface p-4 shadow-lg lg:bottom-4"
    >
      <p className="text-[14px] text-ink">
        Your phone says it&apos;s {formatTimeInZone(now, device)} ({zoneCity(device)}). Whitespace is set to{" "}
        {zoneCity(account)}, where it&apos;s {formatTimeInZone(now, account)}.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={onUse}>
          {busy ? "Switching…" : `Use ${zoneCity(device)} time`}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onKeep}>
          Keep {zoneCity(account)}
        </Button>
      </div>
    </div>
  );
}
