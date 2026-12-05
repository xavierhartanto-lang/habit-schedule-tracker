/** Longest side Whitespace sends. Plenty for small print on a syllabus. */
const MAX_EDGE = 2000;
/** Under the server's 4 MB limit with room to spare. */
const TARGET_BYTES = 3_000_000;

/**
 * Phone photos are often 5-12 MB. Shrinks images to a sharp JPEG under the
 * upload limit. PDFs and small images pass through untouched.
 */
export async function shrinkForUpload(file: Blob): Promise<Blob> {
  if (!file.type.startsWith("image/")) return file;
  if (file.size <= 1_500_000 && file.type !== "image/heic") return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const quality of [0.85, 0.7, 0.55]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size <= TARGET_BYTES) return blob;
  }
  return file;
}
