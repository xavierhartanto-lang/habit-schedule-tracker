"use server";

import { revalidatePath } from "next/cache";

import { getSessionUser } from "@/lib/auth/session";
import { getProfile, updateProfile } from "@/lib/db/profiles";
import { moveUtcTimesToZone } from "@/lib/db/rezone";
import { isValidTimeZone, sameClock } from "@/lib/scheduling/zoned";

export type TimeZoneCheck =
  | { status: "same" | "changed" | "skipped" }
  /** The phone and the account disagree right now. The user picks; nothing changes by itself. */
  | { status: "differs"; account: string; device: string };

/**
 * Compares this device's zone with the account's. Still on the UTC default:
 * adopts the device zone (as before). Otherwise, if the clocks disagree,
 * reports both so the app can offer a one-tap switch.
 */
export async function checkTimeZone(device: string): Promise<TimeZoneCheck> {
  if (!isValidTimeZone(device)) return { status: "skipped" };
  const adopted = await adoptBrowserTimeZone(device);
  if (adopted.changed) return { status: "changed" };
  const user = await getSessionUser();
  if (!user) return { status: "skipped" };
  const profile = await getProfile(user.id).catch(() => null);
  if (!profile || !isValidTimeZone(profile.timezone)) return { status: "skipped" };
  if (device === "UTC" || device === "Etc/UTC") return { status: "skipped" };
  return sameClock(profile.timezone, device) ? { status: "same" } : { status: "differs", account: profile.timezone, device };
}

/** The user tapped "Use <device zone>". Saved times are exact moments, so they don't move. */
export async function switchToDeviceTimeZone(device: string): Promise<{ ok: boolean }> {
  if (!isValidTimeZone(device)) return { ok: false };
  const user = await getSessionUser();
  if (!user) return { ok: false };
  try {
    const profile = await getProfile(user.id);
    if (!profile) return { ok: false };
    await updateProfile(user.id, {
      displayName: profile.displayName,
      gradeLevel: profile.gradeLevel,
      school: profile.school,
      timezone: device,
    });
  } catch {
    return { ok: false };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * New profiles start in UTC, so greetings, "today" and due dates are off by
 * hours for everyone else. When the profile is still on that default, adopt
 * the browser's time zone. A zone the user picked in Settings is never changed.
 */
export async function adoptBrowserTimeZone(timeZone: string): Promise<{ changed: boolean }> {
  if (!isValidTimeZone(timeZone) || timeZone === "UTC" || timeZone === "Etc/UTC") return { changed: false };
  const user = await getSessionUser();
  if (!user) return { changed: false };
  try {
    const profile = await getProfile(user.id);
    if (!profile || profile.timezone !== "UTC") return { changed: false };
    await updateProfile(user.id, {
      displayName: profile.displayName,
      gradeLevel: profile.gradeLevel,
      school: profile.school,
      timezone: timeZone,
    });
    // Events and due dates saved so far were read as UTC. Keep their wall clock times in the real zone.
    await moveUtcTimesToZone(user.id, timeZone).catch((error) => console.error("[timezone] repair failed", error));
  } catch {
    return { changed: false };
  }
  revalidatePath("/", "layout");
  return { changed: true };
}
