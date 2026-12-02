import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/db/database.types";

/**
 * Background work (the notification check) runs with no browser and no
 * cookies. It signs in as the user it is working for and runs inside
 * `runAsUser`, so every lib/db call uses that user's own session and RLS
 * still limits it to their rows. Nothing here ever holds the secret key.
 */
const store = new AsyncLocalStorage<SupabaseClient<Database>>();

export function actingClient(): SupabaseClient<Database> | null {
  return store.getStore() ?? null;
}

export function runAsUser<T>(client: SupabaseClient<Database>, fn: () => Promise<T>): Promise<T> {
  return store.run(client, fn);
}
