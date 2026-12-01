/**
 * Draws a pretend product (a "Lumen" perfume bottle) seen from the front,
 * the side and the top, with transparent backgrounds — exactly like the
 * cut-out photos users upload. The home page builds its 3D demo from these
 * with the same code that builds real products (src/lib/hull.ts).
 */
import type { Silhouette } from "@/lib/hull";
import type { ViewSlot } from "@/lib/settings";

function draw(w: number, h: number, paint: (ctx: CanvasRenderingContext2D) => void): Silhouette {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  paint(ctx);
  return ctx.getImageData(0, 0, w, h);
}

/** Bottle outline: cap, neck, rounded shoulders and body. */
function bottlePath(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const capW = w * 0.34, neckW = w * 0.22;
  ctx.beginPath();
  ctx.roundRect((w - capW) / 2, 0, capW, h * 0.2, w * 0.04); // cap
  ctx.rect((w - neckW) / 2, h * 0.19, neckW, h * 0.08); // neck
  ctx.roundRect(0, h * 0.26, w, h * 0.74, w * 0.16); // body
}

function bottle(w: number, h: number, label?: (ctx: CanvasRenderingContext2D) => void) {
  return draw(w, h, (ctx) => {
    bottlePath(ctx, w, h);
    ctx.clip();
    const glass = ctx.createLinearGradient(0, 0, w, 0);
    glass.addColorStop(0, "#8f88f0");
    glass.addColorStop(0.45, "#c9c4ff");
    glass.addColorStop(1, "#6f68d6");
    ctx.fillStyle = glass;
    ctx.fillRect(0, h * 0.26, w, h);
    ctx.fillStyle = "#1c1a3a"; // cap
    ctx.fillRect(0, 0, w, h * 0.21);
    ctx.fillStyle = "#2dd4bf"; // neck ring
    ctx.fillRect(0, h * 0.2, w, h * 0.035);
    label?.(ctx);
  });
}

export function createDemoSilhouettes(): Partial<Record<ViewSlot, Silhouette>> {
  const W = 300, H = 480, D = 190;
  const front = bottle(W, H, (ctx) => {
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.fillRect(W * 0.14, H * 0.5, W * 0.72, H * 0.28);
    ctx.fillStyle = "#1c1a3a";
    ctx.textAlign = "center";
    ctx.font = "bold 50px Georgia, serif";
    ctx.fillText("Lumen", W / 2, H * 0.63);
    ctx.font = "600 20px sans-serif";
    ctx.fillStyle = "#5b5bd6";
    ctx.fillText("EAU DE PARFUM", W / 2, H * 0.71);
  });
  const back = bottle(W, H, (ctx) => {
    ctx.fillStyle = "#1c1a3a";
    ctx.font = "18px sans-serif";
    ["50 ml", "Made with care"].forEach((t, i) => ctx.fillText(t, W * 0.2, H * 0.7 + i * 26));
  });
  const side = bottle(D, H);
  const top = draw(W, D, (ctx) => {
    ctx.fillStyle = "#8f88f0";
    ctx.beginPath();
    ctx.roundRect(0, 0, W, D, D * 0.3);
    ctx.fill();
    ctx.fillStyle = "#1c1a3a";
    ctx.beginPath();
    ctx.ellipse(W / 2, D / 2, W * 0.17, D * 0.27, 0, 0, Math.PI * 2);
    ctx.fill();
  });
  return { front, back, left: side, right: side, top };
}
