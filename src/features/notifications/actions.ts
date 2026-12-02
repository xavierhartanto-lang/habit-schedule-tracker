"use server";

import { headers } from "next/headers";
import { getSessionUser } from "@/lib/auth/session";
import { DataValidationError, SupabaseNotConfiguredError } from "@/lib/db/client";
import {
  deleteSubscription,
  isMissingNotificationTables,
  parseSubscription,
  saveNotificationSettings as writeSettings,
  saveSubscription,
} from "@/lib/db/notifications";
import { sendToUser } from "./server/push";

/**
 * Settings → Notifications. Only the device's push details and the user's
 * choices come from the client; everything else is re-read on the server.
 */

type Result<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string };

function friendly(error: unknown): string {
  if (error instanceof DataValidationError) return error.message;
  if (error instanceof SupabaseNotConfiguredError) return "Saving is off until Supabase is connected.";
  if (isMissingNotificationTables(error)) return "Notifications need a database update first. See README → Phone notifications.";
  console.error("[notifications] action failed", error);
  return "Something went wrong. Try again.";
}

async function run<T extends object>(fn: (userId: string) => Promise<T>): Promise<Result<T>> {
  const user = await getSessionUser();
  if (!user) return { ok: false, error: "Sign in to continue." };
  try {
    return { ok: true, ...(await fn(user.id)) };
  } catch (error) {
    return { ok: false, error: friendly(error) };
  }
}

export async function saveNotificationSettings(input: unknown): Promise<Result> {
  return run(async (userId) => {
    await writeSettings(userId, input);
    return {};
  });
}

export async function registerDevice(input: unknown): Promise<Result> {
  return run(async () => {
    const sub = parseSubscription(input);
    const agent = (await headers()).get("user-agent");
    await saveSubscription(sub, agent);
    return {};
  });
}

export async function unregisterDevice(input: { endpoint?: unknown }): Promise<Result> {
  return run(async (userId) => {
    if (typeof input?.endpoint !== "string" || input.endpoint.length > 1000) return {};
    await deleteSubscription(userId, input.endpoint);
    return {};
  });
}

export async function sendTestNotification(): Promise<Result<{ delivered: number }>> {
  return run(async (userId) => {
    const report = await sendToUser(userId, {
      title: "Whitespace",
      body: "You're set. I'll only reach out when it matters.",
      url: "/settings#notifications",
      tag: "whitespace-test",
    });
    if (!report.devices) throw new DataValidationError("Turn notifications on for this device first.");
    if (!report.delivered) throw new DataValidationError("The test didn't go through. Turn notifications off and on again.");
    return { delivered: report.delivered };
  });
}
