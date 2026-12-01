import "server-only";

import { DataValidationError } from "@/lib/db/client";
import { getGoogleConnection } from "@/lib/db/google";
import type { OutgoingEmail } from "@/lib/domain/email";
import { validateOutgoingEmail } from "@/lib/domain/email";
import { hasPlaceholder } from "@/lib/domain/templates";
import { GoogleApiError, GoogleAuthError, GoogleForbiddenError, getGoogleConfig, sendGmailMessage } from "@/lib/google/api";
import { accessToken } from "./client";

/**
 * Sends one email the user already reviewed. Never called while a card
 * is still waiting. Does not read the inbox.
 */
export async function sendApprovedEmail(userId: string, raw: { to?: unknown; subject?: unknown; body?: unknown }): Promise<OutgoingEmail> {
  const email = validateOutgoingEmail(raw);
  if (!email.ok) throw new DataValidationError(email.error);
  // The one path to Gmail. A template blank like "{date}" never goes out, whoever called this.
  if (hasPlaceholder(email.value)) {
    throw new DataValidationError("This email still has a {placeholder} in it. Fill it in first. Nothing was sent.");
  }
  const config = getGoogleConfig();
  if (!config) throw new DataValidationError("Google isn't set up on this server yet. Nothing was sent.");
  const conn = await getGoogleConnection(userId);
  if (!conn) throw new DataValidationError("Connect Google in Settings before sending email. Nothing was sent.");
  if (conn.can_send !== true) {
    throw new DataValidationError("Reconnect Google in Settings and allow sending email. Nothing was sent.");
  }
  try {
    const token = await accessToken(userId, conn, config, new Date());
    await sendGmailMessage(token, email.value);
  } catch (e) {
    if (e instanceof GoogleAuthError) throw new DataValidationError("Google access expired. Reconnect in Settings. Nothing was sent.");
    if (e instanceof GoogleForbiddenError) throw new DataValidationError("Google didn't allow sending. Reconnect and allow email. Nothing was sent.");
    if (e instanceof GoogleApiError) throw new DataValidationError(gmailFailure(e));
    throw e;
  }
  return email.value;
}

/** Google's own explanation, kept short enough to show on the card. */
function gmailFailure(e: GoogleApiError): string {
  const detail = e.message.replace(/\s+/g, " ").trim();
  if (!detail || /request failed \(\d+\)$/i.test(detail)) return "Gmail didn't accept the email. Nothing was sent.";
  const clipped = detail.length > 140 ? `${detail.slice(0, 137)}…` : detail;
  return `${clipped} Nothing was sent.`;
}
