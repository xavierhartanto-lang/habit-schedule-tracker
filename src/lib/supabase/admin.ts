import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/db/database.types";
import { getSupabaseEnv } from "./env";

/**
 * The only module that reads Supabase's secret (service role) key. Server
 * only, never NEXT_PUBLIC_. Used by the background notification check for
 * exactly two things:
 *   1. listing which users have a device with notifications on
 *   2. signing in as one of those users (openUserSession)
 * Everything else then runs as that user, under RLS.
 */
function secretKey(): string | null {
  return process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || null;
}

export function isAdminConfigured(): boolean {
  return getSupabaseEnv() !== null && secretKey() !== null;
}

export function createAdminClient(): SupabaseClient<Database> | null {
  const env = getSupabaseEnv();
  const key = secretKey();
  if (!env || !key) return null;
  return createClient<Database>(env.url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/** User ids with at least one device subscribed. */
export async function listPushUserIds(admin: SupabaseClient<Database>): Promise<string[]> {
  const { data, error } = await admin.from("push_subscriptions").select("user_id").limit(5000);
  if (error) throw new Error(error.message);
  return [...new Set((data ?? []).map((r) => r.user_id))];
}

export type UserSession = { client: SupabaseClient<Database>; close: () => Promise<void> };

/**
 * A short-lived session for one user, made without sending any email: the
 * admin API makes a one-time sign-in token, and the publishable-key client
 * redeems it. The caller must `close()` it, which revokes the session.
 */
export async function openUserSession(admin: SupabaseClient<Database>, userId: string): Promise<UserSession> {
  const env = getSupabaseEnv();
  if (!env) throw new Error("Supabase is not configured.");
  const { data: found, error: userError } = await admin.auth.admin.getUserById(userId);
  const email = found?.user?.email;
  if (userError || !email) throw new Error(userError?.message ?? "User has no email.");

  const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const tokenHash = link?.properties?.hashed_token;
  if (linkError || !tokenHash) throw new Error(linkError?.message ?? "Could not start a session.");

  const client = createClient<Database>(env.url, env.key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data: verified, error: verifyError } = await client.auth.verifyOtp({ type: "magiclink", token_hash: tokenHash });
  if (verifyError || !verified.session || verified.user?.id !== userId) {
    throw new Error(verifyError?.message ?? "Could not start a session.");
  }
  return {
    client,
    close: async () => {
      await client.auth.signOut({ scope: "local" }).catch(() => undefined);
    },
  };
}
