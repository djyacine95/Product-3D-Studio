/**
 * Runs in the browser: prepares product photos and uploads them.
 */
/** Sends one image to our API and returns its URL. */
async function upload(blob: Blob, name: string): Promise<string> {
  const form = new FormData();
  form.append("file", new File([blob], name, { type: blob.type }));
  const res = await fetch("/api/upload", { method: "POST", body: form });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? "Upload failed");
  return json.url as string;
}

/**
 * Removes the background of a photo (see lib/cutout.ts), then uploads the
 * cut-out PNG. Only the product is kept, which is what lets us build its
 * real 3D shape.
 */
export async function uploadProductPhoto(file: File): Promise<string> {
  const { removeBackground } = await import("./cutout");
  const cutout = await removeBackground(file);
  return upload(cutout, "cutout.png");
}
