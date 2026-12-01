/**
 * FILE STORAGE
 * Saves uploaded photos and generated 3D models, and returns a URL.
 *
 *  - In production (Vercel): files go to Vercel Blob, which gives a public URL.
 *  - On your computer, if BLOB_READ_WRITE_TOKEN is not set: files are saved in
 *    a ".uploads" folder in the project and served by /api/files/<name>.
 *    (Vercel can't keep files on its own disk, so create a Blob store there.)
 */
import "server-only";
import { put } from "@vercel/blob";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export const isBlobConfigured = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN);

export const LOCAL_UPLOAD_DIR = path.join(process.cwd(), ".uploads");

export async function saveFile(name: string, data: Blob | ArrayBuffer, contentType: string): Promise<string> {
  if (isBlobConfigured()) {
    const blob = await put(name, data, { access: "public", contentType, addRandomSuffix: true });
    return blob.url;
  }

  // Local fallback: unique file name like "a1b2c3-model.glb"
  const fileName = `${crypto.randomUUID().slice(0, 8)}-${path.basename(name)}`;
  const buffer = Buffer.from(data instanceof Blob ? await data.arrayBuffer() : data);
  await mkdir(LOCAL_UPLOAD_DIR, { recursive: true });
  await writeFile(path.join(LOCAL_UPLOAD_DIR, fileName), buffer);
  return `/api/files/${fileName}`;
}

/** Reads a file we saved earlier (any of the URL types above) back as bytes. */
export async function readSavedFile(url: string): Promise<{ data: Buffer; contentType: string }> {
  if (url.startsWith("data:")) {
    const [meta, base64] = url.slice(5).split(",");
    return { data: Buffer.from(base64, "base64"), contentType: meta.split(";")[0] };
  }
  if (url.startsWith("/api/files/")) {
    const fileName = path.basename(url);
    return { data: await readFile(path.join(LOCAL_UPLOAD_DIR, fileName)), contentType: contentTypeFor(fileName) };
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not download ${url}`);
  return { data: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get("content-type") ?? "" };
}

export function contentTypeFor(fileName: string) {
  const ext = path.extname(fileName).toLowerCase();
  return (
    { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".glb": "model/gltf-binary" }[
      ext
    ] ?? "application/octet-stream"
  );
}
