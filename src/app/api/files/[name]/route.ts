/**
 * GET /api/files/<name>
 * Serves files saved in the local ".uploads" folder (only used on your
 * computer when Vercel Blob is not set up; see src/lib/storage.ts).
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { LOCAL_UPLOAD_DIR, contentTypeFor } from "@/lib/storage";

export async function GET(_request: Request, { params }: { params: Promise<{ name: string }> }) {
  const name = path.basename((await params).name); // basename() blocks "../" tricks
  try {
    const data = await readFile(path.join(LOCAL_UPLOAD_DIR, name));
    return new Response(new Uint8Array(data), {
      headers: { "Content-Type": contentTypeFor(name), "Cache-Control": "public, max-age=31536000, immutable" },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
