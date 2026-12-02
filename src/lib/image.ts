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
 * cut-out PNG. Also measures the product's main color.
 */
export async function uploadProductPhoto(file: File): Promise<{ url: string; color: string }> {
  const { removeBackground } = await import("./cutout");
  const cutout = await removeBackground(file);
  const [url, color] = await Promise.all([upload(cutout, "cutout.png"), mainColor(cutout)]);
  return { url, color };
}

/**
 * Finds the product's main color: groups the visible pixels by hue and
 * averages the biggest group. (A plain average would mix in shadows,
 * highlights and small details, like a white rubber band on a purple stand.)
 */
export async function mainColor(image: Blob): Promise<string> {
  const bitmap = await createImageBitmap(image);
  const size = 96;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;

  const groups = new Map<number, { r: number; g: number; b: number; n: number }>();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 200) continue; // skip the transparent background
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const light = (max + min) / 2;
    if (light < 25 || light > 235) continue; // skip deep shadows and shine
    let key: number;
    if (max - min < 25) {
      key = 100 + Math.round(light / 64); // grays: group by brightness
    } else {
      const d = max - min;
      const hue = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      key = Math.round(hue * 2); // 12 hue groups
    }
    const group = groups.get(key) ?? { r: 0, g: 0, b: 0, n: 0 };
    group.r += r;
    group.g += g;
    group.b += b;
    group.n++;
    groups.set(key, group);
  }
  const best = [...groups.values()].sort((a, b) => b.n - a.n)[0];
  if (!best) return "#ffffff";
  const hex = (v: number) => Math.round(v / best.n).toString(16).padStart(2, "0");
  return `#${hex(best.r)}${hex(best.g)}${hex(best.b)}`;
}
