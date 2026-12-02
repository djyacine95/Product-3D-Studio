/**
 * FREE AI 3D MODELS, SEVERAL PHOTOS (Hunyuan3D-2mv on Hugging Face)
 * ----------------------------------------------------------------
 * Hunyuan3D-2mv is an AI from Tencent built for exactly what users upload:
 * photos of the FRONT, BACK, LEFT and RIGHT of a product. Because it sees
 * every side, it doesn't have to guess hidden parts, so the shape is much
 * more accurate than from one photo.
 *
 * Its free demo returns the SHAPE without colors (a "white mesh"). That's
 * fine for us: the app paints it in the product's main color (measured from
 * the main photo), and the user can change the color in the editor anyway.
 *
 * Each model uses about 40 seconds of GPU time on the free demo.
 * License: Tencent Hunyuan Community License (read it before selling a product
 * built on it).
 */
import "server-only";
import { Client, handle_file, type FileData } from "@gradio/client";
import { FreeAiError, friendlyError, photoBlob } from "./free3d";
import type { ProductImages } from "./settings";

const SPACE = process.env.FREE_3D_MV_SPACE ?? "tencent/Hunyuan3D-2mv";

/** How many extra angles (besides the main photo) this engine can use. */
export function countExtraViews(images: ProductImages) {
  return (["back", "left", "right"] as const).filter((view) => images[view]).length;
}

/**
 * Reads the value a control currently has on the demo's page (for example the
 * "Inference Steps" slider), so we send exactly what a visitor would send.
 */
function pageValue<T>(client: Client, label: string, fallback: T): T {
  type Config = { components?: { props?: { label?: string; value?: unknown } }[] };
  const config = client.config as unknown as Config | undefined;
  const value = config?.components?.find((c) => c.props?.label === label)?.props?.value;
  return value === undefined || value === null ? fallback : (value as T);
}

/** Sends the front/back/left/right photos and returns the 3D shape as a .glb file. */
export async function generateMultiviewModel(
  images: ProductImages,
  onProgress: (percent: number) => void
): Promise<ArrayBuffer> {
  const token = process.env.HF_TOKEN as `hf_${string}` | undefined;
  if (!images.front) throw new FreeAiError("A main photo is required.");

  let client: Client;
  try {
    client = await Client.connect(SPACE, { events: ["data", "status"], ...(token ? { token } : {}) });
  } catch (error) {
    throw friendlyError(error instanceof Error ? error.message : String(error));
  }

  try {
    onProgress(5);
    // Our photos already have a transparent background, so the demo
    // doesn't need to remove it again ("check_box_rembg": false).
    const view = async (url?: string) => (url ? handle_file(await photoBlob(url)) : null);
    const job = client.submit("/shape_generation", {
      caption: null,
      image: null,
      mv_image_front: await view(images.front),
      mv_image_back: await view(images.back),
      mv_image_left: await view(images.left),
      mv_image_right: await view(images.right),
      steps: pageValue(client, "Inference Steps", 5),
      guidance_scale: pageValue(client, "Guidance Scale", 5),
      seed: 1234,
      octree_resolution: pageValue(client, "Octree Resolution", 256),
      check_box_rembg: false,
      num_chunks: pageValue(client, "Number of Chunks", 8000),
      randomize_seed: true,
    });

    let outputs: unknown[] | null = null;
    for await (const message of job) {
      if (message.type === "status") {
        if (message.stage === "error") throw new Error(String(message.message ?? "unknown error"));
        if (message.stage === "pending") onProgress(10);
        if (message.stage === "generating") onProgress(40);
      }
      if (message.type === "data") {
        outputs = message.data as unknown[];
        break;
      }
    }
    if (!outputs) throw new Error("no result");

    // Outputs: [3D file, viewer HTML, stats, seed]; take the .glb file
    const file = outputs.find(
      (o): o is FileData => !!o && typeof o === "object" && "url" in o && String((o as FileData).url).includes(".glb")
    );
    if (!file?.url) throw new Error("the result did not include a 3D file");

    onProgress(90);
    const res = await fetch(file.url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!res.ok) throw new Error(`could not download the 3D file (${res.status})`);
    return await res.arrayBuffer();
  } catch (error) {
    if (error instanceof FreeAiError) throw error;
    const message =
      error instanceof Error ? error.message : typeof error === "object" ? JSON.stringify(error) : String(error);
    throw friendlyError(message);
  } finally {
    try {
      client.close();
    } catch {
      // already closed
    }
  }
}
