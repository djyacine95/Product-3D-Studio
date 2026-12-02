/**
 * FREE AI 3D MODELS, ONE PHOTO (TRELLIS on Hugging Face)
 * ------------------------------------------------------
 * Used when the product has only a main photo. With extra angles (back, left
 * or right), src/lib/free3d-multiview.ts is used instead: its shape is much
 * more accurate because nothing has to be guessed.
 *
 * TRELLIS is an open-source AI from Microsoft (MIT license) that creates a
 * full 3D model from ONE photo. Hugging Face runs a free public demo of it
 * (a "Space") on shared GPUs, and we call that demo with the Gradio client,
 * the same way its web page does.
 *
 * Limits (it's free, after all):
 *  - Each model uses about 2 minutes of GPU time. A free Hugging Face account
 *    gets a few minutes per day, so about 2 models per day. Add HF_TOKEN to
 *    use your account's quota (without it, your server's IP address is used).
 *  - The demo is shared with everyone, so it can be busy or briefly offline.
 *
 * Steps: 0. "/start_session" creates our temporary folder on the demo
 *        1. "/preprocess_image" crops and centers the main photo (no GPU)
 *           (Optional, off by default: FREE_3D_MULTI_IMAGE=true switches the demo
 *           to its "Multiple Images" mode and sends every photo. In our tests
 *           with hand-held photos this gave WORSE shapes, because the photos
 *           never line up perfectly. One good photo works best.)
 *        2. "/generate_and_extract_glb" builds the 3D model and returns a .glb file
 */
import "server-only";
import { Client, handle_file, type FileData } from "@gradio/client";
import { readSavedFile } from "./storage";
import type { ProductImages } from "./settings";

const SPACE = process.env.FREE_3D_SPACE ?? "trellis-community/TRELLIS";

export class FreeAiError extends Error {}

/** Turns technical errors into messages the user can act on. */
export function friendlyError(message: string): FreeAiError {
  const m = message.toLowerCase();
  if (m.includes("quota") || m.includes("exceeded") || m.includes("limit")) {
    return new FreeAiError(
      "Today's free AI time on Hugging Face is used up. Try again tomorrow, or add a Hugging Face token (see the README)."
    );
  }
  if (m.includes("sleep") || m.includes("paused") || m.includes("not found") || m.includes("could not") || m.includes("fetch")) {
    return new FreeAiError("The free 3D AI is not available right now. Please try again in a few minutes.");
  }
  return new FreeAiError(`The free 3D AI could not build this model: ${message}`);
}

/** Reads one of our saved photos as a Blob the Gradio client can upload. */
export async function photoBlob(url: string) {
  const { data, contentType } = await readSavedFile(url);
  return new Blob([new Uint8Array(data)], { type: contentType || "image/png" });
}

/**
 * Finds the API name of an event in the demo's page, e.g. what happens when
 * the "Multiple Images" tab is selected. (Looking it up by its label is safer
 * than guessing names like "/lambda_1", which change if the demo is edited.)
 */
export function findEndpoint(client: Client, label: string, event: string): string | null {
  type Config = {
    components?: { id: number; props?: { label?: string } }[];
    dependencies?: { api_name?: string | null; targets?: [number, string][] }[];
  };
  const config = client.config as unknown as Config | undefined;
  const component = config?.components?.find((c) => c.props?.label === label);
  const dependency = config?.dependencies?.find((d) =>
    d.targets?.some(([id, ev]) => id === component?.id && ev === event)
  );
  return dependency?.api_name ? `/${dependency.api_name}` : null;
}

/**
 * Sends the product photos to the free TRELLIS demo and returns the finished
 * .glb file. Uses all photos when there are several, so every side is right.
 * `onProgress` receives a number from 0 to 100 while the model is being made.
 */
export async function generateFreeModel(
  images: ProductImages,
  onProgress: (percent: number) => void
): Promise<ArrayBuffer> {
  const token = process.env.HF_TOKEN as `hf_${string}` | undefined;

  let client: Client;
  try {
    // events: also receive "status" messages, which carry queue info and error messages
    client = await Client.connect(SPACE, { events: ["data", "status"], ...(token ? { token } : {}) });
  } catch (error) {
    throw friendlyError(error instanceof Error ? error.message : String(error));
  }

  try {
    // 0. Start a session. The demo's web page does this when it opens: it
    //    creates a temporary folder where the 3D file will be saved. API
    //    callers never "open the page", so we must call it ourselves,
    //    otherwise the demo fails with "FileNotFoundError".
    await client.predict("/start_session", {}).catch(() => {
      // Some versions of the demo don't have this step; that's fine.
    });

    // 1. Prepare the photos (ours already have their background removed).
    //    Main photo first, then the other angles.
    const urls = (["front", "back", "left", "right", "top", "bottom"] as const)
      .map((view) => images[view])
      .filter((url): url is string => Boolean(url));
    if (urls.length === 0) throw new Error("no photo to build from");
    onProgress(5);

    let preparedImage: FileData | null = null;
    let preparedGallery: unknown[] = [];
    const useAllPhotos = process.env.FREE_3D_MULTI_IMAGE === "true";
    const multiTab = useAllPhotos && urls.length > 1 ? findEndpoint(client, "Multiple Images", "select") : null;

    if (multiTab) {
      // Same as clicking the "Multiple Images" tab on the demo's page
      await client.predict(multiTab, {});
      const gallery = await Promise.all(urls.map(async (url) => ({ image: handle_file(await photoBlob(url)), caption: null })));
      const prepared = await client.predict("/preprocess_images", { images: gallery });
      preparedGallery = (prepared.data as unknown[][])[0];
    } else {
      const prepared = await client.predict("/preprocess_image", { image: handle_file(await photoBlob(urls[0])) });
      preparedImage = (prepared.data as FileData[])[0];
    }

    // 2. Generate the 3D model (this is the slow, GPU part)
    const job = client.submit("/generate_and_extract_glb", {
      image: preparedImage,
      multiimages: preparedGallery,
      seed: Math.floor(Math.random() * 1_000_000),
      ss_guidance_strength: 7.5,
      ss_sampling_steps: 12,
      slat_guidance_strength: 3,
      slat_sampling_steps: 12,
      multiimage_algo: "stochastic",
      mesh_simplify: 0.95,
      texture_size: 1024,
    });

    let outputs: unknown[] | null = null;
    for await (const message of job) {
      if (message.type === "status") {
        if (message.stage === "error") throw new Error(String(message.message ?? "unknown error"));
        if (message.stage === "pending") onProgress(10); // waiting in line
        if (message.stage === "generating") onProgress(40);
      }
      if (message.type === "data") {
        outputs = message.data as unknown[];
        break;
      }
    }
    if (!outputs) throw new Error("no result");

    // Outputs: [preview video, 3D model, download button]; take the first .glb file
    const glb = outputs.find(
      (o): o is FileData => !!o && typeof o === "object" && "url" in o && String((o as FileData).url).includes(".glb")
    );
    if (!glb?.url) throw new Error("the result did not include a 3D file");

    onProgress(90);
    const res = await fetch(glb.url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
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
