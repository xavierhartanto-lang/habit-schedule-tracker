"use server";

import { getSessionUser } from "@/lib/auth/session";
import { listMessages } from "@/lib/db/messages";
import { listPlansForConversation, toPlanView } from "@/lib/db/plans";
import { toChatMessage, type ChatMessage } from "./types";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The newest messages of a conversation, with their cards. The chat calls
 * this while a reply that kept going in the background (the chat or the app
 * was closed) has not shown up yet.
 */
export async function recentMessages(input: { conversationId: string }): Promise<{ ok: true; messages: ChatMessage[] } | { ok: false }> {
  const user = await getSessionUser();
  if (!user || !UUID_RE.test(input.conversationId)) return { ok: false };
  try {
    const [rows, plans] = await Promise.all([
      listMessages(user.id, input.conversationId, { limit: 8 }),
      listPlansForConversation(user.id, input.conversationId),
    ]);
    return {
      ok: true,
      messages: rows.map((m) => {
        const plan = plans.get(m.id);
        return toChatMessage(m, plan ? toPlanView(plan) : null);
      }),
    };
  } catch {
    return { ok: false };
  }
}
