import "server-only";

import { getGoogleConnection, updateGoogleConnection } from "@/lib/db/google";
import type { GoogleConnectionRow } from "@/lib/db/database.types";
import { listEventsForRange } from "@/lib/db/events";
import { getProfile } from "@/lib/db/profiles";
import {
  GoogleApiError,
  GoogleAuthError,
  GoogleForbiddenError,
  GoogleGoneError,
  deleteEvent,
  getGoogleConfig,
  insertEvent,
  listEventsWithPrivateProperty,
  patchEvent,
} from "@/lib/google/api";
import { MIRROR_MARK, desiredCopies, diffMirror, mirrorWindow, type MirrorCopy } from "@/lib/google/mirror";
import { accessToken } from "./client";

/**
 * Keeps copies of the user's Whitespace blocks in their main Google
 * Calendar (Settings → "Show my plans in Google Calendar"). Google's own
 * widgets and lock screen then show Whitespace's plan.
 *
 * Runs after each Google sync, and on its own every few minutes while the
 * app is open. Only touches events carrying Whitespace's private marker.
 */

const CALENDAR = "primary";
/** Most Google writes one run makes; the rest wait for the next run. */
const MAX_WRITES = 80;
/** A run this recent is fresh enough for the quiet background check. */
const FRESH_FOR_MS = 3 * 60_000;

export type MirrorOutcome =
  | { status: "off" | "fresh" | "read_only" }
  | { status: "mirrored"; added: number; changed: number; removed: number }
  | { status: "error"; error: string };

function token(userId: string, conn: GoogleConnectionRow, now: Date): Promise<string> {
  const config = getGoogleConfig();
  if (!config) throw new GoogleAuthError("Google Calendar isn't set up on this server.");
  return accessToken(userId, conn, config, now);
}

async function apply(t: string, copy: MirrorCopy, mode: "insert" | "patch"): Promise<void> {
  const body = copy.body as unknown as Record<string, unknown>;
  try {
    if (mode === "insert") await insertEvent(t, CALENDAR, { id: copy.id, ...body });
    else await patchEvent(t, CALENDAR, copy.id, { ...body, status: "confirmed" });
  } catch (e) {
    // The id was used before (a copy we removed earlier): bring it back.
    if (mode === "insert" && e instanceof GoogleApiError && e.status === 409) {
      await patchEvent(t, CALENDAR, copy.id, { ...body, status: "confirmed" });
      return;
    }
    // Someone deleted our copy in Google: make it again.
    if (mode === "patch" && e instanceof GoogleGoneError) {
      await insertEvent(t, CALENDAR, { id: copy.id, ...body });
      return;
    }
    throw e;
  }
}

export async function mirrorPlansToGoogle(
  userId: string,
  options: { force?: boolean; now?: Date; conn?: GoogleConnectionRow | null } = {},
): Promise<MirrorOutcome> {
  const now = options.now ?? new Date();
  const conn = options.conn !== undefined ? options.conn : await getGoogleConnection(userId);
  if (!conn || conn.mirror_plans !== true) return { status: "off" };
  if (!conn.can_write) return { status: "read_only" };
  if (!options.force && conn.mirror_synced_at && now.getTime() - Date.parse(conn.mirror_synced_at) < FRESH_FOR_MS) {
    return { status: "fresh" };
  }
  // Claim this run first, so tabs checking at the same moment skip it.
  await updateGoogleConnection(userId, { mirror_synced_at: now.toISOString() });

  try {
    const t = await token(userId, conn, now);
    const window = mirrorWindow(now);
    const [profile, { events }, existing] = await Promise.all([
      getProfile(userId),
      listEventsForRange(userId, { from: window.from.toISOString(), to: window.to.toISOString() }),
      listEventsWithPrivateProperty(t, CALENDAR, `${MIRROR_MARK}=1`, window),
    ]);
    const desired = desiredCopies(events, window, profile?.timezone ?? "UTC");
    const diff = diffMirror(desired, existing);

    let writes = 0;
    let added = 0;
    let changed = 0;
    let removed = 0;
    for (const id of diff.remove) {
      if (writes++ >= MAX_WRITES) break;
      await deleteEvent(t, CALENDAR, id).catch((e) => {
        if (!(e instanceof GoogleGoneError)) throw e;
      });
      removed++;
    }
    for (const copy of diff.insert) {
      if (writes++ >= MAX_WRITES) break;
      await apply(t, copy, "insert");
      added++;
    }
    for (const copy of diff.patch) {
      if (writes++ >= MAX_WRITES) break;
      await apply(t, copy, "patch");
      changed++;
    }
    await updateGoogleConnection(userId, { mirror_error: null });
    return { status: "mirrored", added, changed, removed };
  } catch (e) {
    const message =
      e instanceof GoogleAuthError
        ? e.message
        : e instanceof GoogleForbiddenError
          ? "Google didn't allow adding your plans. Reconnect Google Calendar."
          : "Couldn't update your plans in Google Calendar. Whitespace will try again soon.";
    if (!(e instanceof GoogleAuthError) && !(e instanceof GoogleForbiddenError)) console.error("[google-mirror]", e);
    await updateGoogleConnection(userId, { mirror_error: message }).catch(() => undefined);
    return { status: "error", error: message };
  }
}

/** Removes every copy Whitespace put in Google (turning the switch off, or disconnecting). */
export async function clearMirrorCopies(userId: string, conn: GoogleConnectionRow, now = new Date()): Promise<number> {
  if (!conn.can_write) return 0;
  const t = await token(userId, conn, now);
  const window = { from: new Date(now.getTime() - 60 * 86_400_000), to: new Date(now.getTime() + 400 * 86_400_000) };
  const copies = await listEventsWithPrivateProperty(t, CALENDAR, `${MIRROR_MARK}=1`, window);
  let removed = 0;
  for (const e of copies) {
    if (!e.id || e.extendedProperties?.private?.[MIRROR_MARK] !== "1") continue;
    await deleteEvent(t, CALENDAR, e.id).catch((err) => {
      if (!(err instanceof GoogleGoneError)) throw err;
    });
    removed++;
  }
  return removed;
}
