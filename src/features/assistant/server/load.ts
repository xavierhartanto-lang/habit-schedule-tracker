import "server-only";

import { cache } from "react";

import { isAiConfigured } from "@/lib/ai/config";
import { getSessionUser } from "@/lib/auth/session";
import { getLatestConversation } from "@/lib/db/conversations";
import { listMessages } from "@/lib/db/messages";
import type { Conversation } from "@/lib/domain/types";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { toChatMessage, type ChatMessage } from "../types";
import { loadChatContext, type ChatContext } from "./context";

/**
 * Page data for the onboarding screen. Reads cookies, so
 * callers render inside <Suspense>.
 */

export type ChatPageData =
  | { state: "no_storage" }
  | { state: "signed_out" }
  | { state: "not_found" }
  | { state: "error"; message: string }
  | {
      state: "ready";
      aiConfigured: boolean;
      conversation: Conversation | null;
      messages: ChatMessage[];
      context: ChatContext;
    };

const MESSAGE_PAGE = 200;

async function base() {
  if (!isSupabaseConfigured()) return { state: "no_storage" as const };
  const user = await getSessionUser();
  if (!user) return { state: "signed_out" as const };
  return { state: "ok" as const, user };
}

export const loadOnboardingPage = cache(async (): Promise<ChatPageData> => {
  const b = await base();
  if (b.state !== "ok") return b;
  try {
    const conversation = await getLatestConversation(b.user.id, "onboarding");
    const [messages, context] = await Promise.all([
      conversation ? listMessages(b.user.id, conversation.id, { limit: MESSAGE_PAGE }) : Promise.resolve([]),
      loadChatContext(b.user.id, { conversationId: conversation?.id }),
    ]);
    return {
      state: "ready",
      aiConfigured: isAiConfigured(),
      conversation,
      messages: messages.map((m) => toChatMessage(m)),
      context,
    };
  } catch (error) {
    console.error("[onboarding] page load failed", error);
    return { state: "error", message: "Couldn't load setup. Refresh to try again." };
  }
});
