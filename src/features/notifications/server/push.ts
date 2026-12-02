import "server-only";

import webpush from "web-push";
import { deleteSubscriptionsById, listSubscriptions, recordDeliveries } from "@/lib/db/notifications";
import { clip } from "@/lib/notifications/plan";

/**
 * Sends one notification to every device a user turned on. Devices the push
 * service says are gone (404/410) are removed; one that keeps failing is
 * removed after MAX_FAILURES.
 */

const MAX_FAILURES = 5;
/** A notification older than this is stale: the push service drops it. */
const TTL_SECONDS = 4 * 60 * 60;

export type PushPayload = { title: string; body: string; url: string; tag: string };

/** Public key, shared with the browser. Null when push isn't set up. */
export function vapidPublicKey(): string | null {
  return process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || null;
}

function vapidSubject(): string {
  const explicit = process.env.VAPID_SUBJECT;
  if (explicit) return explicit;
  const site = process.env.NEXT_PUBLIC_SITE_URL;
  if (site?.startsWith("https://")) return site;
  // Push services only use this to contact the sender. Set VAPID_SUBJECT in production.
  return "mailto:notifications@example.com";
}

export function isPushConfigured(): boolean {
  return Boolean(vapidPublicKey() && process.env.VAPID_PRIVATE_KEY);
}

let configured = false;
function configure(): boolean {
  if (configured) return true;
  const pub = vapidPublicKey();
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return false;
  webpush.setVapidDetails(vapidSubject(), pub, priv);
  configured = true;
  return true;
}

export type DeliveryReport = { devices: number; delivered: number };

export async function sendToUser(userId: string, payload: PushPayload, now = new Date()): Promise<DeliveryReport> {
  if (!configure()) return { devices: 0, delivered: 0 };
  const subs = await listSubscriptions(userId);
  if (!subs.length) return { devices: 0, delivered: 0 };
  const body = JSON.stringify({
    title: clip(payload.title, 80),
    body: clip(payload.body, 240),
    url: payload.url.startsWith("/") ? payload.url : "/",
    tag: payload.tag,
  });
  const gone: string[] = [];
  const results = await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, {
          TTL: TTL_SECONDS,
          urgency: "normal",
        });
        return { id: s.id, ok: true, failures: s.failures };
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410 || s.failures + 1 >= MAX_FAILURES) gone.push(s.id);
        else console.warn("[push] delivery failed", status ?? error);
        return { id: s.id, ok: false, failures: s.failures };
      }
    }),
  );
  await deleteSubscriptionsById(userId, gone).catch(() => undefined);
  await recordDeliveries(userId, results.filter((r) => !gone.includes(r.id)), now).catch(() => undefined);
  return { devices: subs.length, delivered: results.filter((r) => r.ok).length };
}
