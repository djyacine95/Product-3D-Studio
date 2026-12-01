/**
 * AI 3D MODEL GENERATION
 * ----------------------
 * Two engines:
 *  - "tripo": paid (about $0.30 per model), fast and reliable. Used when TRIPO_API_KEY is set.
 *  - "free":  the free TRELLIS demo on Hugging Face (see src/lib/free3d.ts). Used otherwise.
 *
 * TRIPO (this file)
 * -----------------
 * Tripo's AI creates a complete 3D model, including the sides you didn't
 * photograph, from ONE photo. Extra photos (back, left, right) make it more
 * accurate. It takes 1–3 minutes, so it works in two steps:
 *   1. createModelTask()  -> Tripo gives us a task id
 *   2. getModelTask(id)   -> we ask "is it done yet?" every few seconds
 *
 * Docs: https://developers.tripo3d.ai/en/docs/quick-start
 * Cost: about $0.30 per textured model (1 credit = $0.01).
 */
import "server-only";
import type { ProductImages } from "./settings";
import { readSavedFile } from "./storage";

const API = process.env.TRIPO_API_BASE ?? "https://openapi.tripo3d.ai/v3";
const MODEL_VERSION = "v3.1-20260211";

export type AiEngine = "tripo" | "free";

/** Which engine builds AI models on this server. */
export const aiEngine = (): AiEngine => (process.env.TRIPO_API_KEY ? "tripo" : "free");

export type ModelTask = {
  status: "queued" | "running" | "success" | "failed" | "cancelled" | string;
  progress: number;
  modelUrl?: string;
  previewUrl?: string;
  error?: string;
};

async function call<T>(pathname: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}${pathname}`, {
    ...init,
    headers: { Authorization: `Bearer ${process.env.TRIPO_API_KEY}`, ...init.headers },
    cache: "no-store",
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json || json.code !== 0) {
    const message = json?.message ?? json?.error_message ?? `HTTP ${res.status}`;
    throw new Error(`The 3D AI service refused the request: ${message}`);
  }
  return json.data as T;
}

/**
 * Tripo needs to read our photos. Public URLs (Vercel Blob) can be sent as-is;
 * local files are uploaded to Tripo first, which gives back a "file token".
 */
async function toInput(url: string): Promise<string> {
  if (url.startsWith("https://")) return url;
  const { data, contentType } = await readSavedFile(url);
  const form = new FormData();
  const ext = contentType.includes("png") ? "png" : "jpg";
  form.append("file", new Blob([new Uint8Array(data)], { type: contentType || "image/png" }), `photo.${ext}`);
  const { file_token } = await call<{ file_token: string }>("/files", { method: "POST", body: form });
  return file_token;
}

/** Starts building a model. Uses the multi-photo endpoint when extra views exist. */
export async function createModelTask(images: ProductImages): Promise<string> {
  if (!images.front) throw new Error("A front photo is required");
  const options = { model: MODEL_VERSION, texture: true, pbr: true };
  const extraViews = (["back", "left", "right"] as const).filter((view) => images[view]);

  const body =
    extraViews.length === 0
      ? { ...options, input: await toInput(images.front) }
      : {
          ...options,
          inputs: [
            { front: await toInput(images.front) },
            ...(await Promise.all(extraViews.map(async (view) => ({ [view]: await toInput(images[view]!) })))),
          ],
        };

  const endpoint = extraViews.length === 0 ? "/generation/image-to-model" : "/generation/multiview-to-model";
  const { task_id } = await call<{ task_id: string }>(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return task_id;
}

/** Asks Tripo how a task is going. */
export async function getModelTask(taskId: string): Promise<ModelTask> {
  const data = await call<{
    status: string;
    progress?: number;
    output?: { model_url?: string; pbr_model_url?: string; rendered_image_url?: string };
    error_message?: string;
  }>(`/tasks/${taskId}`);
  return {
    status: data.status,
    progress: data.progress ?? 0,
    modelUrl: data.output?.pbr_model_url ?? data.output?.model_url,
    previewUrl: data.output?.rendered_image_url,
    error: data.error_message,
  };
}
