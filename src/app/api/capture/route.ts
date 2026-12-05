import { isAiConfigured } from "@/lib/ai/config";
import { AiError, toAiError } from "@/lib/ai/errors";
import { readCapture, type CaptureInput } from "@/lib/ai/service";
import { CAPTURE_TEXT_MAX, validateCapture } from "@/lib/assistant/capture";
import { getSessionUser } from "@/lib/auth/session";
import { getProfile } from "@/lib/db/profiles";
import { dateKeyInZone, formatDateKey, isValidTimeZone } from "@/lib/scheduling/zoned";

/**
 * POST /api/capture (multipart): `file` (photo or PDF) and/or `text`.
 * Answers { source, items } for the user to review. Saves nothing.
 */

export const maxDuration = 60;

/** Vercel caps request bodies near 4.5 MB; the page shrinks photos well under this. */
const MAX_BYTES = 4 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

function fail(status: number, message: string) {
  return Response.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return fail(401, "Sign in first.");
  if (!isAiConfigured()) return fail(503, new AiError("not_configured").userMessage);

  const form = await request.formData().catch(() => null);
  if (!form) return fail(400, "That upload didn't come through. Try again.");
  const file = form.get("file");
  const text = typeof form.get("text") === "string" ? String(form.get("text")).trim().slice(0, CAPTURE_TEXT_MAX) : "";

  let capture: CaptureInput;
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_BYTES) return fail(413, "That file is too big. Try a photo of the page instead.");
    const base64 = Buffer.from(await file.arrayBuffer()).toString("base64");
    if (file.type === "application/pdf") capture = { kind: "pdf", base64 };
    else if (IMAGE_TYPES.has(file.type)) capture = { kind: "image", mediaType: file.type as "image/jpeg", base64 };
    else return fail(415, "Whitespace can read photos, screenshots and PDFs.");
  } else if (text) {
    capture = { kind: "text", text };
  } else {
    return fail(400, "Add a photo or some text first.");
  }

  const profile = await getProfile(user.id).catch(() => null);
  const tz = isValidTimeZone(profile?.timezone) ? profile.timezone : "UTC";
  const todayKey = dateKeyInZone(new Date(), tz);
  const today = `Today is ${formatDateKey(todayKey, { weekday: "long" }, "en-US")}, ${todayKey} (${tz}).`;
  // Text that came with a photo is the student's note about it.
  const note = capture.kind === "text" ? undefined : text || undefined;

  try {
    const wire = await readCapture({ capture, today, note, signal: request.signal });
    return Response.json(validateCapture(wire, todayKey));
  } catch (e) {
    const err = toAiError(e);
    if (err.code !== "aborted") console.error("[capture]", err.code, err.message);
    return fail(err.retryable ? 503 : 400, err.code === "invalid_output" ? "Couldn't read that clearly. Try a sharper photo." : err.userMessage);
  }
}
