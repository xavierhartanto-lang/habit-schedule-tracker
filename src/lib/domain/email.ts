/**
 * A single new email. No inbox, no threads, no attachments.
 * Pure checks only: the card shows the result, and nothing is sent here.
 */

const ADDRESS = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const ONE_ADDRESS = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i;

/** Most recipients one email may go to. */
export const MAX_RECIPIENTS = 50;
/** Longest stored recipient list, as "a@x.com, b@y.com". */
export const MAX_TO_LENGTH = 2000;

export type OutgoingEmail = { to: string; subject: string; body: string };

/** The one address in `value`, or null when there isn't exactly one. */
export function cleanEmail(value: string | null | undefined): string | null {
  if (!value) return null;
  const found = value.match(ADDRESS);
  if (!found || found.length !== 1) return null;
  const address = found[0].toLowerCase();
  return address.length <= 254 ? address : null;
}

/**
 * One or more addresses, cleaned to "a@x.com, b@y.com". Accepts commas,
 * semicolons, spaces, new lines, "and", "Name <address>", "Smith, John <j@x.com>"
 * and trailing punctuation. Null when a part is a broken address (has an @ but
 * isn't valid) or a part names nobody, so a typo is caught instead of dropped.
 * Duplicates are removed.
 */
export function cleanEmailList(value: string | null | undefined): string | null {
  if (!value) return null;
  const segments = value.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    const found: string[] = [];
    for (const token of segments[i].split(/\s+/)) {
      if (!token.includes("@")) continue;
      const bare = token.replace(/^[<("'\[]+|[>)"'\].:!?]+$/g, "");
      if (bare.length > 254 || !ONE_ADDRESS.test(bare)) return null;
      found.push(bare.toLowerCase());
    }
    // A part with no address is only allowed as the first half of "Smith, John <j@x.com>".
    if (!found.length && !segments[i + 1]?.includes("<")) return null;
    for (const address of found) if (!out.includes(address)) out.push(address);
  }
  if (!out.length || out.length > MAX_RECIPIENTS) return null;
  const joined = out.join(", ");
  return joined.length <= MAX_TO_LENGTH ? joined : null;
}

/** The addresses in a cleaned list. */
export function recipients(to: string): string[] {
  return to.split(/,\s*/).filter(Boolean);
}

function oneLine(value: string, max: number): string {
  return value.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** A subject from what the user asked, never a blank line. */
export function emailSubject(title: string | null | undefined, body: string): string {
  const fromTitle = title ? oneLine(title, 200) : "";
  if (fromTitle) return fromTitle;
  const line = oneLine(body.split(/\n/)[0] ?? "", 80);
  return line || "Note";
}

export function validateOutgoingEmail(raw: { to?: unknown; subject?: unknown; body?: unknown }):
  | { ok: true; value: OutgoingEmail }
  | { ok: false; error: string } {
  const to = typeof raw.to === "string" ? cleanEmailList(raw.to) : null;
  if (!to) {
    return {
      ok: false,
      error: `Check the To line. Use full email addresses separated by commas, up to ${MAX_RECIPIENTS}.`,
    };
  }
  const subject = typeof raw.subject === "string" ? oneLine(raw.subject, 200) : "";
  if (!subject) return { ok: false, error: "The email needs a subject." };
  const body = typeof raw.body === "string" ? raw.body.replace(/\r\n/g, "\n").trim() : "";
  if (!body) return { ok: false, error: "The email needs a message." };
  if (body.length > 4000) return { ok: false, error: "Keep the email under 4,000 characters." };
  return { ok: true, value: { to, subject, body } };
}

/** RFC 5322 message, base64url, ready for Gmail's send API. */
export function rawEmail(email: OutgoingEmail): string {
  const subject = /^[\t\x20-\x7E]*$/.test(email.subject)
    ? email.subject
    : `=?UTF-8?B?${Buffer.from(email.subject, "utf8").toString("base64")}?=`;
  const text = [
    `To: ${email.to}`,
    `Subject: ${subject}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    email.body.replace(/\n/g, "\r\n"),
  ].join("\r\n");
  return Buffer.from(text, "utf8").toString("base64url");
}
