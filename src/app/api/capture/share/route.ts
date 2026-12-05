/**
 * Android share menu target (manifest share_target), for when the service
 * worker isn't running yet. Shared text and links open Snap to plan with
 * that text filled in. Shared images are handled by the service worker
 * (public/sw.js), which keeps the file for the page.
 */
export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const parts = ["title", "text", "url"]
    .map((k) => form?.get(k))
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map((v) => v.trim());
  const text = [...new Set(parts)].join("\n").slice(0, 2000);
  const target = new URL("/capture", request.url);
  if (text) target.searchParams.set("text", text);
  const hadFile = form?.getAll("file").some((f) => f instanceof File && f.size > 0);
  if (hadFile) target.searchParams.set("shared", "missed");
  return Response.redirect(target, 303);
}
