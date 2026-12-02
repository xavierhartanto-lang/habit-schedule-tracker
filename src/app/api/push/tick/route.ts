import { timingSafeEqual } from "node:crypto";
import { connection, NextResponse, type NextRequest } from "next/server";
import { isPushConfigured } from "@/features/notifications/server/push";
import { runNotificationsForUser, type UserRunResult } from "@/features/notifications/server/run";
import { createAdminClient, listPushUserIds, openUserSession } from "@/lib/supabase/admin";
import { runAsUser } from "@/lib/supabase/acting";

/**
 * The background notification check. A scheduler (Supabase pg_cron, see
 * supabase/push-schedule.sql) calls it every 15 minutes with
 * `Authorization: Bearer <CRON_SECRET>`. For each user with a device it signs
 * in as that user and runs their check under RLS. No user data in the reply.
 */

export const maxDuration = 60;

function authorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  const given = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function tick(request: NextRequest) {
  await connection();
  if (!authorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const admin = createAdminClient();
  if (!admin || !isPushConfigured()) {
    return NextResponse.json({ error: "Push isn't set up. See README → Phone notifications." }, { status: 503 });
  }

  const now = new Date();
  const userIds = await listPushUserIds(admin);
  const counts = { users: userIds.length, sent: 0, idle: 0, failed: 0 };
  for (const userId of userIds) {
    let result: UserRunResult | null = null;
    try {
      const session = await openUserSession(admin, userId);
      try {
        result = await runAsUser(session.client, () => runNotificationsForUser(userId, now));
      } finally {
        await session.close();
      }
    } catch (error) {
      console.error("[push] user run failed", error);
    }
    if (!result) counts.failed += 1;
    else if (result.status === "sent") counts.sent += 1;
    else counts.idle += 1;
  }
  return NextResponse.json(counts);
}

export async function POST(request: NextRequest) {
  return tick(request);
}

/** Vercel Cron calls with GET. */
export async function GET(request: NextRequest) {
  return tick(request);
}
