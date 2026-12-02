/**
 * BACKGROUND REMOVAL (runs in the browser)
 * ----------------------------------------
 * We use a small AI model called U²-Net (u2netp, 4.5 MB, Apache-2.0 license)
 * that finds the main object in a photo. It runs on the user's own computer
 * with ONNX Runtime Web, so it's free and no photo leaves the browser before upload.
 *
 * Steps:
 *  1. Shrink the photo to 320×320 (the size the model expects).
 *  2. The model returns a "mask": 1 where the object is, 0 for background.
 *  3. We keep only the biggest blob (to drop stray spots), make the
 *     background transparent and crop tightly around the object.
 *
 * The model file lives in public/models, and the runtime in public/ort
 * (copied there by scripts/copy-ort.mjs).
 */
import type { InferenceSession } from "onnxruntime-web";

type OrtModule = typeof import("onnxruntime-web");
declare global {
  interface Window {
    ort?: OrtModule;
  }
}

const MODEL_URL = "/models/u2netp.onnx";
const SIZE = 320; // model input size
const MAX_OUTPUT = 768; // max size of the cut-out we upload

let sessionPromise: Promise<InferenceSession> | null = null;

function loadScript(src: string) {
  return new Promise<void>((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const script = document.createElement("script");
    script.src = src;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Could not load the background remover"));
    document.head.appendChild(script);
  });
}

/** Loads the AI model once and reuses it for every photo. */
function getSession() {
  sessionPromise ??= (async () => {
    await loadScript("/ort/ort.wasm.min.js");
    const ort = window.ort!;
    ort.env.wasm.wasmPaths = "/ort/";
    ort.env.wasm.numThreads = 1; // multi-threading needs special server headers
    return ort.InferenceSession.create(MODEL_URL, { executionProviders: ["wasm"] });
  })().catch((error) => {
    sessionPromise = null; // allow a retry
    throw error;
  });
  return sessionPromise;
}

/** Start downloading the model early (e.g. when the upload page opens). */
export function preloadBackgroundRemover() {
  getSession().catch(() => {});
}

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

/**
 * Takes a photo and returns a PNG of just the product, with a transparent
 * background, cropped tightly around it.
 */
export async function removeBackground(file: Blob): Promise<Blob> {
  const session = await getSession();
  const ort = window.ort!;

  // ---- Load the photo (max 1024 px) ----
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale), h = Math.round(bitmap.height * scale);
  const photo = canvas(w, h);
  const pctx = photo.getContext("2d", { willReadFrequently: true })!;
  pctx.drawImage(bitmap, 0, 0, w, h);

  // ---- 1. Prepare the model input (normalized RGB, channels first) ----
  const small = canvas(SIZE, SIZE);
  const sctx = small.getContext("2d", { willReadFrequently: true })!;
  sctx.drawImage(photo, 0, 0, SIZE, SIZE);
  const pixels = sctx.getImageData(0, 0, SIZE, SIZE).data;
  const input = new Float32Array(3 * SIZE * SIZE);
  const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
  for (let i = 0; i < SIZE * SIZE; i++) {
    for (let c = 0; c < 3; c++) {
      input[c * SIZE * SIZE + i] = (pixels[i * 4 + c] / 255 - mean[c]) / std[c];
    }
  }

  // ---- 2. Run the model ----
  const feeds = { [session.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, SIZE, SIZE]) };
  const results = await session.run(feeds);
  const raw = results[session.outputNames[0]].data as Float32Array;

  // Normalize to 0..255 and draw it as a gray image so the browser can resize it smoothly
  let min = Infinity, max = -Infinity;
  for (const v of raw) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const maskSmall = sctx.createImageData(SIZE, SIZE);
  for (let i = 0; i < SIZE * SIZE; i++) {
    const v = Math.round(((raw[i] - min) / (max - min || 1)) * 255);
    maskSmall.data.set([v, v, v, 255], i * 4);
  }
  sctx.putImageData(maskSmall, 0, 0);
  const maskFull = canvas(w, h);
  const mctx = maskFull.getContext("2d", { willReadFrequently: true })!;
  mctx.drawImage(small, 0, 0, w, h);
  const mask = mctx.getImageData(0, 0, w, h).data;

  // ---- 3. Clean up: soft edges, keep the biggest blob, crop ----
  const alpha = new Uint8ClampedArray(w * h);
  for (let i = 0; i < w * h; i++) {
    const m = mask[i * 4] / 255;
    alpha[i] = Math.round(Math.min(1, Math.max(0, (m - 0.3) / 0.4)) * 255);
  }
  keepLargestBlob(alpha, w, h);

  let x0 = w, y0 = h, x1 = -1, y1 = -1; // bounding box of the product
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (alpha[y * w + x] > 128) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0 || (x1 - x0) * (y1 - y0) < w * h * 0.005) {
    throw new Error("We couldn't find the product in this photo. Try a plainer background.");
  }

  // ---- 4. Cut the product out of the FULL-resolution photo ----
  // (The mask was made on a smaller copy. If the product is small in the
  // photo, cropping the original keeps much more detail for the 3D AI.)
  const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.02); // small margin
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(w - 1, x1 + pad);
  y1 = Math.min(h - 1, y1 + pad);
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  const toOriginal = 1 / scale; // small-copy pixels -> original pixels
  const srcW = cw * toOriginal, srcH = ch * toOriginal;
  const outScale = Math.min(1, MAX_OUTPUT / Math.max(srcW, srcH));
  const out = canvas(Math.round(srcW * outScale), Math.round(srcH * outScale));
  const octx = out.getContext("2d", { willReadFrequently: true })!;
  octx.drawImage(bitmap, x0 * toOriginal, y0 * toOriginal, srcW, srcH, 0, 0, out.width, out.height);

  // Scale the cleaned-up mask to the same size and use it as transparency
  const alphaCanvas = canvas(w, h);
  const actx = alphaCanvas.getContext("2d", { willReadFrequently: true })!;
  const alphaImage = actx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) alphaImage.data.set([alpha[i], alpha[i], alpha[i], 255], i * 4);
  actx.putImageData(alphaImage, 0, 0);
  const maskOut = canvas(out.width, out.height);
  const moctx = maskOut.getContext("2d", { willReadFrequently: true })!;
  moctx.drawImage(alphaCanvas, x0, y0, cw, ch, 0, 0, out.width, out.height);
  const maskPixels = moctx.getImageData(0, 0, out.width, out.height).data;
  const result = octx.getImageData(0, 0, out.width, out.height);
  for (let i = 0; i < out.width * out.height; i++) result.data[i * 4 + 3] = maskPixels[i * 4];
  octx.putImageData(result, 0, 0);

  return new Promise((resolve, reject) =>
    out.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not save the cut-out"))), "image/png")
  );
}

/** Removes small separate spots: only the largest connected area stays visible. */
function keepLargestBlob(alpha: Uint8ClampedArray, w: number, h: number) {
  const label = new Int32Array(w * h);
  const stack: number[] = [];
  let best = 0, bestSize = 0, current = 0;
  for (let start = 0; start < w * h; start++) {
    if (alpha[start] <= 128 || label[start]) continue;
    current++;
    let size = 0;
    stack.push(start);
    label[start] = current;
    while (stack.length) {
      const p = stack.pop()!;
      size++;
      const x = p % w, y = (p - x) / w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
        if (q >= 0 && !label[q] && alpha[q] > 128) {
          label[q] = current;
          stack.push(q);
        }
      }
    }
    if (size > bestSize) {
      bestSize = size;
      best = current;
    }
  }
  for (let i = 0; i < w * h; i++) {
    if (label[i] !== best && alpha[i] > 0) alpha[i] = label[i] === 0 ? Math.min(alpha[i], 100) : 0;
  }
}
