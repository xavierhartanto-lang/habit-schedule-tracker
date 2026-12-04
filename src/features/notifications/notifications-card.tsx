"use client";

import { Badge, Button, Card, CardBody, CardHeader, Input } from "@/components/ui";
import type { NotificationSettings } from "@/lib/notifications/plan";
import { cn } from "@/lib/utils/cn";
import { BellOff, BellRing, Check, Share } from "lucide-react";
import { useEffect, useState, useTransition } from "react";
import { registerDevice, saveNotificationSettings, sendTestNotification, unregisterDevice } from "./actions";

/**
 * Settings → Notifications: turn push on for this device, choose which
 * notifications come and when. Quiet hours live in the Assistant card and
 * apply here too.
 */

type DeviceState =
  | "checking"
  | "unsupported"
  /** iPhone/iPad in Safari: notifications only work from the Home Screen app. */
  | "needs-install"
  | "blocked"
  | "off"
  | "on";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function keyBytes(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
}

function isStandalone(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration("/");
  return reg ? reg.pushManager.getSubscription() : null;
}

async function detect(): Promise<DeviceState> {
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (!supported) return isIos() && !isStandalone() ? "needs-install" : "unsupported";
  if (Notification.permission === "denied") return "blocked";
  const sub = await currentSubscription().catch(() => null);
  return sub && Notification.permission === "granted" ? "on" : "off";
}

export function NotificationsCard({
  settings,
  publicKey,
  ready,
  disabled,
}: {
  settings: NotificationSettings;
  /** VAPID public key. Null when push isn't set up on the server. */
  publicKey: string | null;
  /** False when the database update hasn't run. */
  ready: boolean;
  disabled: boolean;
}) {
  const [device, setDevice] = useState<DeviceState>("checking");
  const [deviceMsg, setDeviceMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const [devicePending, startDevice] = useTransition();

  const [s, setS] = useState(settings);
  const [status, setStatus] = useState<{ ok?: boolean; error?: string } | null>(null);
  const [pending, startSave] = useTransition();

  useEffect(() => {
    let alive = true;
    detect().then((d) => alive && setDevice(d));
    return () => {
      alive = false;
    };
  }, []);

  const setUp = Boolean(publicKey) && ready;

  const turnOn = () => {
    if (!publicKey) return;
    setDeviceMsg(null);
    startDevice(async () => {
      try {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
          setDevice(permission === "denied" ? "blocked" : "off");
          return;
        }
        const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
        await navigator.serviceWorker.ready;
        // A subscription made with an older key can't be used: start fresh.
        const old = await reg.pushManager.getSubscription();
        if (old) await old.unsubscribe().catch(() => undefined);
        const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
        const result = await registerDevice(sub.toJSON());
        if (!result.ok) {
          await sub.unsubscribe().catch(() => undefined);
          setDeviceMsg({ error: result.error });
          return;
        }
        setDevice("on");
        setDeviceMsg({ ok: "On for this device." });
      } catch (error) {
        console.error("[notifications] turn on failed", error);
        setDeviceMsg({ error: "This device didn't allow notifications. Try again." });
      }
    });
  };

  const turnOff = () => {
    setDeviceMsg(null);
    startDevice(async () => {
      const sub = await currentSubscription().catch(() => null);
      if (sub) {
        await unregisterDevice({ endpoint: sub.endpoint }).catch(() => undefined);
        await sub.unsubscribe().catch(() => undefined);
      }
      setDevice("off");
    });
  };

  const test = () => {
    setDeviceMsg(null);
    startDevice(async () => {
      const result = await sendTestNotification().catch(() => ({ ok: false as const, error: "Could not send." }));
      setDeviceMsg(result.ok ? { ok: "Sent. It should arrive in a few seconds." } : { error: result.error });
    });
  };

  const save = () => {
    if (!TIME.test(s.morningTime) || !TIME.test(s.checkInTime)) {
      setStatus({ error: "Pick a valid time." });
      return;
    }
    setStatus(null);
    startSave(async () => {
      const result = await saveNotificationSettings(s).catch(() => ({ ok: false as const, error: "Could not save." }));
      setStatus(result.ok ? { ok: true } : { error: result.error });
    });
  };

  return (
    <Card id="notifications" className="scroll-mt-6">
      <CardHeader
        title="Notifications"
        description="Your morning plan, an evening check-in and calendar clashes, on your phone. Never more than 3 a day."
        action={device === "on" ? <Badge className="font-normal text-success"><Check className="size-3" /> On</Badge> : undefined}
      />
      <CardBody className="space-y-5">
        <DevicePanel
          state={setUp ? device : "unavailable"}
          ready={ready}
          disabled={disabled}
          pending={devicePending}
          onTurnOn={turnOn}
          onTurnOff={turnOff}
          onTest={test}
        />
        {deviceMsg && (
          <p role="status" className={cn("-mt-2 text-[13px]", deviceMsg.error ? "text-danger" : "text-success")}>
            {deviceMsg.error ?? deviceMsg.ok}
          </p>
        )}

        <fieldset disabled={disabled || !ready} className="divide-y divide-border border-t border-border">
          <Row
            title="Morning plan"
            description="Your day in one line, and what to start with."
            checked={s.morningEnabled}
            onCheck={(v) => setS({ ...s, morningEnabled: v })}
            time={s.morningTime}
            onTime={(v) => setS({ ...s, morningTime: v })}
          />
          <Row
            title="Check-ins"
            description="Did you get to it? Asked once, in the evening."
            checked={s.checkInsEnabled}
            onCheck={(v) => setS({ ...s, checkInsEnabled: v })}
            time={s.checkInTime}
            onTime={(v) => setS({ ...s, checkInTime: v })}
          />
          <Row
            title="Calendar clashes"
            description="When two things overlap, with the fix I'd make. Nothing changes until you approve."
            checked={s.conflictsEnabled}
            onCheck={(v) => setS({ ...s, conflictsEnabled: v })}
          />
        </fieldset>
        <p className="text-[12.5px] text-ink-3">
          Quiet hours from <a href="#assistant" className="text-ink-2 underline decoration-border-strong underline-offset-2 hover:text-ink">Assistant</a> apply here too.
        </p>

        <div className="flex items-center justify-end gap-3 border-t border-border pt-4">
          {pending ? (
            <span className="text-[13px] text-ink-3">Saving…</span>
          ) : status?.error ? (
            <span className="text-[13px] text-danger">{status.error}</span>
          ) : status?.ok ? (
            <span className="text-[13px] text-success">Saved</span>
          ) : null}
          <Button type="button" size="sm" onClick={save} disabled={disabled || !ready || pending}>
            Save notification settings
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

function DevicePanel({
  state,
  ready,
  disabled,
  pending,
  onTurnOn,
  onTurnOff,
  onTest,
}: {
  state: DeviceState | "unavailable";
  ready: boolean;
  disabled: boolean;
  pending: boolean;
  onTurnOn: () => void;
  onTurnOff: () => void;
  onTest: () => void;
}) {
  const shell = (icon: React.ReactNode, title: string, text: React.ReactNode, actions?: React.ReactNode) => (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface-2/60 px-4 py-3.5 sm:flex-row sm:items-center">
      <span className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent-ink">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-ink">{title}</span>
          <span className="mt-0.5 block text-[13px] leading-snug text-ink-3">{text}</span>
        </span>
      </span>
      {actions && <span className="flex shrink-0 flex-wrap gap-2 pl-12 sm:pl-0">{actions}</span>}
    </div>
  );

  switch (state) {
    case "unavailable":
      return shell(
        <BellOff className="size-4" />,
        "Not set up yet",
        ready ? "Notifications need their keys on the server. See README → Phone notifications." : "Notifications need a database update. See README → Phone notifications.",
      );
    case "checking":
      return shell(<BellRing className="size-4" />, "This device", "Checking…");
    case "unsupported":
      return shell(<BellOff className="size-4" />, "This browser can't show notifications", "Try Chrome, Edge or Safari, or Whitespace on your phone's Home Screen.");
    case "needs-install":
      return shell(
        <Share className="size-4" />,
        "Add Whitespace to your Home Screen",
        <>In Safari, tap <span className="font-medium text-ink-2">Share</span>, then <span className="font-medium text-ink-2">Add to Home Screen</span>. Open Whitespace from there and turn notifications on.</>,
      );
    case "blocked":
      return shell(
        <BellOff className="size-4" />,
        "Notifications are blocked",
        "Allow them for Whitespace in your browser or phone settings, then come back.",
      );
    case "off":
      return shell(
        <BellRing className="size-4" />,
        "Off on this device",
        "Turn on to get these on this phone or computer.",
        <Button type="button" size="sm" onClick={onTurnOn} disabled={disabled || pending}>
          {pending ? "Turning on…" : "Turn on"}
        </Button>,
      );
    case "on":
      return shell(
        <BellRing className="size-4" />,
        "On for this device",
        "Each device you turn on gets the same notifications.",
        <>
          <Button type="button" size="sm" variant="secondary" onClick={onTest} disabled={disabled || pending}>
            Send a test
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onTurnOff} disabled={disabled || pending}>
            Turn off
          </Button>
        </>,
      );
  }
}

function Row({
  title,
  description,
  checked,
  onCheck,
  time,
  onTime,
}: {
  title: string;
  description: string;
  checked: boolean;
  onCheck: (v: boolean) => void;
  time?: string;
  onTime?: (v: string) => void;
}) {
  return (
    <div className="py-3.5">
      <div className="flex items-start justify-between gap-6">
        <span className="min-w-0">
          <span className="block text-sm font-medium text-ink">{title}</span>
          <span className="mt-0.5 block text-[13px] leading-snug text-ink-3">{description}</span>
        </span>
        <label className="relative mt-0.5 inline-flex shrink-0 cursor-pointer">
          <input type="checkbox" aria-label={title} checked={checked} onChange={(e) => onCheck(e.target.checked)} className="peer sr-only" />
          <span className="h-5 w-9 rounded-full bg-border-strong transition-colors peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-focus peer-disabled:opacity-50" />
          <span className="pointer-events-none absolute left-0.5 top-0.5 size-4 rounded-full bg-white shadow-sm transition-transform duration-200 ease-out peer-checked:translate-x-4" />
        </label>
      </div>
      {time !== undefined && onTime && checked && (
        <label className="mt-2.5 flex items-center gap-2.5">
          <span className="text-[13px] text-ink-3">At</span>
          <span className="block w-36">
            <Input type="time" aria-label={`${title} time`} value={time} onChange={(e) => onTime(e.target.value)} />
          </span>
        </label>
      )}
    </div>
  );
}
