/**
 * PHOTOS → 3D SHAPE ("visual hull")
 * ---------------------------------
 * How it works, in 4 steps:
 *
 *  1. Every photo has its background removed, so we know the product's
 *     OUTLINE (silhouette) as seen from the front, the side and the top.
 *  2. We fill a box with tiny cubes ("voxels", like 3D pixels).
 *  3. We keep only the voxels that fall inside the outline in EVERY view.
 *     Think of it like carving: the front photo cuts the shape from the
 *     front, the side photo cuts it from the side, the top photo from above.
 *  4. We turn the remaining voxels into a smooth surface (a "mesh") and
 *     paint each point with the color from the photo that faces it best.
 *
 * This file is pure math (no React, no Three.js), so it is easy to test.
 */
import type { ViewSlot } from "./settings";

/** A cut-out photo: RGBA pixels, transparent where the background was. */
export type Silhouette = {
  width: number;
  height: number;
  data: Uint8ClampedArray; // RGBA, 4 numbers per pixel (like canvas ImageData)
};

export type HullMesh = {
  positions: Float32Array; // x, y, z for every vertex
  normals: Float32Array; // direction the surface faces at every vertex
  colors: Float32Array; // r, g, b (linear 0..1) for every vertex
  indices: Uint32Array; // 3 vertex numbers per triangle
  size: { width: number; height: number; depth: number };
  usedBackgroundRemoval: boolean; // false for old photos without transparency
};

const PAD = 2; // empty voxels around the object so the surface can close

// ------------------------------------------------------------------
// Reading pixels
// ------------------------------------------------------------------

/** Bilinear sample of a photo at (u, v) in 0..1. Returns [r, g, b, a] in 0..1. */
export function sample(img: Silhouette, u: number, v: number): [number, number, number, number] {
  const x = Math.min(Math.max(u * img.width - 0.5, 0), img.width - 1);
  const y = Math.min(Math.max(v * img.height - 0.5, 0), img.height - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, img.width - 1), y1 = Math.min(y0 + 1, img.height - 1);
  const fx = x - x0, fy = y - y0;
  const out: [number, number, number, number] = [0, 0, 0, 0];
  const d = img.data;
  for (let c = 0; c < 4; c++) {
    const a = d[(y0 * img.width + x0) * 4 + c], b = d[(y0 * img.width + x1) * 4 + c];
    const e = d[(y1 * img.width + x0) * 4 + c], f = d[(y1 * img.width + x1) * 4 + c];
    out[c] = ((a * (1 - fx) + b * fx) * (1 - fy) + (e * (1 - fx) + f * fx) * fy) / 255;
  }
  return out;
}

/**
 * Color sample that ignores transparent pixels. (Browsers store fully
 * transparent pixels as black, so a normal average would add dark edges.)
 */
export function sampleColor(img: Silhouette, u: number, v: number): [number, number, number, number] {
  const x = Math.min(Math.max(u * img.width - 0.5, 0), img.width - 1);
  const y = Math.min(Math.max(v * img.height - 0.5, 0), img.height - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, img.width - 1), y1 = Math.min(y0 + 1, img.height - 1);
  const fx = x - x0, fy = y - y0;
  const taps: [number, number, number][] = [
    [x0, y0, (1 - fx) * (1 - fy)],
    [x1, y0, fx * (1 - fy)],
    [x0, y1, (1 - fx) * fy],
    [x1, y1, fx * fy],
  ];
  let r = 0, g = 0, b = 0, a = 0;
  for (const [tx, ty, w] of taps) {
    const i = (ty * img.width + tx) * 4;
    const alpha = (img.data[i + 3] / 255) * w;
    r += img.data[i] * alpha;
    g += img.data[i + 1] * alpha;
    b += img.data[i + 2] * alpha;
    a += alpha;
  }
  if (a < 1e-6) return [0, 0, 0, 0];
  return [r / a / 255, g / a / 255, b / a / 255, a];
}

function alpha(img: Silhouette | undefined, u: number, v: number) {
  if (!img || u < 0 || u > 1 || v < 0 || v > 1) return 0;
  return sample(img, u, v)[3];
}

function aspect(img: Silhouette) {
  return img.width / img.height;
}

function mean(values: number[]) {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** True if the photo has transparent pixels (= its background was removed). */
function hasTransparency(img: Silhouette) {
  const d = img.data;
  let transparent = 0;
  for (let i = 3; i < d.length; i += 16) if (d[i] < 128) transparent++;
  return transparent > d.length / 16 / 50; // more than 2% of pixels
}

// ------------------------------------------------------------------
// 2D outline masks, one per axis
// ------------------------------------------------------------------

/** Builds a 2D yes/no grid from one or two photos of the same axis (e.g. front + back). */
function axisMask(
  cols: number,
  rows: number,
  views: { img?: Silhouette; uv: (fc: number, fr: number) => [number, number] }[]
): Uint8Array | null {
  const available = views.filter((v) => v.img);
  if (available.length === 0) return null; // no photo = no carving on this axis

  const mask = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const fc = (c + 0.5) / cols, fr = (r + 0.5) / rows;
      // "Union": inside if ANY photo of this axis says inside. This forgives
      // photos that were taken a little off-angle.
      let a = 0;
      for (const v of available) a = Math.max(a, alpha(v.img, ...v.uv(fc, fr)));
      mask[r * cols + c] = a > 0.5 ? 1 : 0;
    }
  }
  return dilate(mask, cols, rows);
}

/** Grows a mask by one cell, to tolerate small misalignments between photos. */
function dilate(mask: Uint8Array, cols: number, rows: number) {
  const out = new Uint8Array(mask);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      if (mask[r * cols + c]) continue;
      if (
        (c > 0 && mask[r * cols + c - 1]) ||
        (c < cols - 1 && mask[r * cols + c + 1]) ||
        (r > 0 && mask[(r - 1) * cols + c]) ||
        (r < rows - 1 && mask[(r + 1) * cols + c])
      )
        out[r * cols + c] = 1;
    }
  return out;
}

// ------------------------------------------------------------------
// Main function
// ------------------------------------------------------------------

export function buildHull(images: Partial<Record<ViewSlot, Silhouette>>, detail = 128): HullMesh {
  const { front, back, left, right, top, bottom } = images;
  const any = front ?? back ?? left ?? right ?? top ?? bottom;
  if (!any) throw new Error("No photos to build from");

  // ---- 1. Real proportions of the product, from the photo shapes ----
  // Height is always 1. Front/back photos give width : height,
  // side photos give depth : height, top/bottom photos give width : depth.
  const H = 1;
  const frontAspects = [front, back].filter(Boolean).map((i) => aspect(i!));
  const sideAspects = [left, right].filter(Boolean).map((i) => aspect(i!));
  const topAspects = [top, bottom].filter(Boolean).map((i) => aspect(i!));

  const W = frontAspects.length ? H * mean(frontAspects) : sideAspects.length ? H * mean(sideAspects) : H;
  const D = sideAspects.length
    ? H * mean(sideAspects)
    : topAspects.length
      ? W / mean(topAspects)
      : W * 0.5; // no side or top photo: guess half the width

  // ---- 2. The voxel grid ----
  const cell = Math.max(W, H, D) / detail;
  const NX = Math.max(2, Math.round(W / cell)), NY = Math.max(2, Math.round(H / cell)), NZ = Math.max(2, Math.round(D / cell));
  const nx = NX + PAD * 2, ny = NY + PAD * 2, nz = NZ + PAD * 2;

  // Outline masks. fc/fr = position across the grid (0..1).
  // Grid rows for Y go from bottom (0) to top (1), images go top to bottom, hence 1 - fr.
  const maskXY = axisMask(NX, NY, [
    { img: front, uv: (fx, fy) => [fx, 1 - fy] },
    { img: back, uv: (fx, fy) => [1 - fx, 1 - fy] }, // seen from behind = mirrored
  ]);
  const maskZY = axisMask(NZ, NY, [
    { img: right, uv: (fz, fy) => [1 - fz, 1 - fy] }, // right photo: front of product on the left
    { img: left, uv: (fz, fy) => [fz, 1 - fy] },
  ]);
  const maskXZ = axisMask(NX, NZ, [
    { img: top, uv: (fx, fz) => [fx, fz] }, // top photo: front of product at the bottom of the photo
    { img: bottom, uv: (fx, fz) => [fx, 1 - fz] }, // bottom photo: tipped backwards, front at the top
  ]);

  // ---- 3. Carve: keep voxels that are inside every outline ----
  const field = new Float32Array(nx * ny * nz);
  const idx = (x: number, y: number, z: number) => x + nx * (y + ny * z);
  for (let k = 0; k < NZ; k++)
    for (let j = 0; j < NY; j++)
      for (let i = 0; i < NX; i++) {
        const inside =
          (!maskXY || maskXY[j * NX + i]) && (!maskZY || maskZY[j * NZ + k]) && (!maskXZ || maskXZ[k * NX + i]);
        if (inside) field[idx(i + PAD, j + PAD, k + PAD)] = 1;
      }

  const smooth = blur3d(field, nx, ny, nz);

  // ---- 4. Surface + colors ----
  const toWorld = (gx: number, gy: number, gz: number): [number, number, number] => [
    -W / 2 + (gx - PAD + 0.5) * (W / NX),
    -H / 2 + (gy - PAD + 0.5) * (H / NY),
    -D / 2 + (gz - PAD + 0.5) * (D / NZ),
  ];
  const mesh = surfaceNets(smooth, nx, ny, nz, 0.5, toWorld);
  const neighbors = neighborLists(mesh.positions.length / 3, mesh.indices);
  taubinSmooth(mesh.positions, neighbors, 6);
  const normals = computeNormals(mesh.positions, mesh.indices);
  const colors = paintVertices(mesh.positions, normals, images, W, H, D);
  smoothColors(colors, neighbors, 2);

  return {
    positions: mesh.positions,
    normals,
    colors,
    indices: mesh.indices,
    size: { width: W, height: H, depth: D },
    usedBackgroundRemoval: Object.values(images).some((img) => img && hasTransparency(img)),
  };
}

// ------------------------------------------------------------------
// Smoothing the voxels so the surface isn't blocky
// ------------------------------------------------------------------
function blur3d(src: Float32Array, nx: number, ny: number, nz: number) {
  let a: Float32Array = src;
  let b: Float32Array = new Float32Array(src.length);
  const strides = [1, nx, nx * ny];
  const sizes = [nx, ny, nz];
  for (let axis = 0; axis < 3; axis++) {
    const s = strides[axis];
    for (let i = 0; i < a.length; i++) {
      const p = Math.floor(i / s) % sizes[axis];
      const prev = p > 0 ? a[i - s] : 0, next = p < sizes[axis] - 1 ? a[i + s] : 0;
      b[i] = 0.25 * prev + 0.5 * a[i] + 0.25 * next; // [1 2 1] filter
    }
    [a, b] = [b, a];
  }
  return a;
}

// ------------------------------------------------------------------
// "Surface Nets": turns the voxel field into a triangle mesh.
// One vertex per cube that crosses the surface, then 2 triangles per
// crossing edge. (Simpler cousin of the famous "Marching Cubes".)
// ------------------------------------------------------------------
function surfaceNets(
  field: Float32Array,
  nx: number,
  ny: number,
  nz: number,
  iso: number,
  toWorld: (x: number, y: number, z: number) => [number, number, number]
) {
  const at = (x: number, y: number, z: number) => field[x + nx * (y + ny * z)];
  const cellVertex = new Int32Array(nx * ny * nz).fill(-1);
  const positions: number[] = [];

  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((c) => [c & 1, (c >> 1) & 1, (c >> 2) & 1]);
  const edges: [number, number][] = [];
  for (let a = 0; a < 8; a++)
    for (let b = a + 1; b < 8; b++) {
      const diff = (a ^ b);
      if (diff === 1 || diff === 2 || diff === 4) edges.push([a, b]);
    }

  for (let z = 0; z < nz - 1; z++)
    for (let y = 0; y < ny - 1; y++)
      for (let x = 0; x < nx - 1; x++) {
        const values = corners.map(([dx, dy, dz]) => at(x + dx, y + dy, z + dz));
        let inside = 0;
        for (const v of values) if (v > iso) inside++;
        if (inside === 0 || inside === 8) continue;

        // Average of the points where the surface crosses the cube's edges
        let sx = 0, sy = 0, sz = 0, count = 0;
        for (const [a, b] of edges) {
          const va = values[a], vb = values[b];
          if (va > iso === vb > iso) continue;
          const t = (iso - va) / (vb - va);
          sx += corners[a][0] + t * (corners[b][0] - corners[a][0]);
          sy += corners[a][1] + t * (corners[b][1] - corners[a][1]);
          sz += corners[a][2] + t * (corners[b][2] - corners[a][2]);
          count++;
        }
        cellVertex[x + nx * (y + ny * z)] = positions.length / 3;
        positions.push(...toWorld(x + sx / count, y + sy / count, z + sz / count));
      }

  // Faces: every grid edge that crosses the surface becomes a quad
  // made of the 4 cubes around that edge.
  const indices: number[] = [];
  const cellAt = (x: number, y: number, z: number) => cellVertex[x + nx * (y + ny * z)];
  for (let z = 1; z < nz - 1; z++)
    for (let y = 1; y < ny - 1; y++)
      for (let x = 1; x < nx - 1; x++) {
        const v0 = at(x, y, z) > iso;
        // Edge along X
        if (v0 !== at(x + 1, y, z) > iso) {
          quad(indices, v0, cellAt(x, y, z), cellAt(x, y - 1, z), cellAt(x, y - 1, z - 1), cellAt(x, y, z - 1));
        }
        // Edge along Y
        if (v0 !== at(x, y + 1, z) > iso) {
          quad(indices, v0, cellAt(x, y, z), cellAt(x, y, z - 1), cellAt(x - 1, y, z - 1), cellAt(x - 1, y, z));
        }
        // Edge along Z
        if (v0 !== at(x, y, z + 1) > iso) {
          quad(indices, v0, cellAt(x, y, z), cellAt(x - 1, y, z), cellAt(x - 1, y - 1, z), cellAt(x, y - 1, z));
        }
      }

  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

function quad(out: number[], flip: boolean, a: number, b: number, c: number, d: number) {
  if (a < 0 || b < 0 || c < 0 || d < 0) return;
  if (flip) out.push(a, b, c, a, c, d);
  else out.push(a, d, c, a, c, b);
}

// ------------------------------------------------------------------
// Mesh smoothing (Taubin): softens the voxel "staircase" without shrinking
// ------------------------------------------------------------------
/** For every vertex, the list of vertices connected to it. */
function neighborLists(count: number, indices: Uint32Array) {
  const sets: Set<number>[] = Array.from({ length: count }, () => new Set());
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]];
    sets[a].add(b).add(c);
    sets[b].add(a).add(c);
    sets[c].add(a).add(b);
  }
  return sets.map((s) => Array.from(s));
}

/** Blends each color with its neighbors to hide small speckles. */
function smoothColors(colors: Float32Array, lists: number[][], iterations: number) {
  const tmp = new Float32Array(colors.length);
  for (let k = 0; k < iterations; k++) {
    for (let i = 0; i < lists.length; i++) {
      for (let c = 0; c < 3; c++) {
        let sum = colors[i * 3 + c] * 2;
        for (const j of lists[i]) sum += colors[j * 3 + c];
        tmp[i * 3 + c] = sum / (lists[i].length + 2);
      }
    }
    colors.set(tmp);
  }
}

function taubinSmooth(pos: Float32Array, lists: number[][], iterations: number) {
  const n = pos.length / 3;
  const tmp = new Float32Array(pos.length);
  const step = (factor: number) => {
    for (let i = 0; i < n; i++) {
      const list = lists[i];
      if (list.length === 0) {
        tmp.set(pos.subarray(i * 3, i * 3 + 3), i * 3);
        continue;
      }
      let ax = 0, ay = 0, az = 0;
      for (const j of list) {
        ax += pos[j * 3];
        ay += pos[j * 3 + 1];
        az += pos[j * 3 + 2];
      }
      const m = 1 / list.length;
      for (let c = 0; c < 3; c++) {
        const avg = (c === 0 ? ax : c === 1 ? ay : az) * m;
        tmp[i * 3 + c] = pos[i * 3 + c] + factor * (avg - pos[i * 3 + c]);
      }
    }
    pos.set(tmp);
  };
  for (let k = 0; k < iterations; k++) {
    step(0.5);
    step(-0.53);
  }
}

function computeNormals(pos: Float32Array, indices: Uint32Array) {
  const normals = new Float32Array(pos.length);
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const i of [a, b, c]) {
      normals[i] += nx;
      normals[i + 1] += ny;
      normals[i + 2] += nz;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= len;
    normals[i + 1] /= len;
    normals[i + 2] /= len;
  }
  return normals;
}

// ------------------------------------------------------------------
// Painting: each surface point takes its color from the photo(s)
// that look at it most directly.
// ------------------------------------------------------------------
function paintVertices(
  pos: Float32Array,
  normals: Float32Array,
  images: Partial<Record<ViewSlot, Silhouette>>,
  W: number,
  H: number,
  D: number
) {
  type View = { img: Silhouette; dir: [number, number, number]; uv: (x: number, y: number, z: number) => [number, number] };
  const views: View[] = [];
  const add = (img: Silhouette | undefined, dir: View["dir"], uv: View["uv"]) => img && views.push({ img, dir, uv });
  const fx = (x: number) => (x + W / 2) / W, fy = (y: number) => (H / 2 - y) / H, fz = (z: number) => (z + D / 2) / D;
  add(images.front, [0, 0, 1], (x, y) => [fx(x), fy(y)]);
  add(images.back, [0, 0, -1], (x, y) => [1 - fx(x), fy(y)]);
  add(images.right, [1, 0, 0], (_x, y, z) => [1 - fz(z), fy(y)]);
  add(images.left, [-1, 0, 0], (_x, y, z) => [fz(z), fy(y)]);
  add(images.top, [0, 1, 0], (x, _y, z) => [fx(x), fz(z)]);
  add(images.bottom, [0, -1, 0], (x, _y, z) => [fx(x), 1 - fz(z)]);

  const colors = new Float32Array(pos.length);
  const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

  for (let i = 0; i < pos.length; i += 3) {
    const [x, y, z] = [pos[i], pos[i + 1], pos[i + 2]];
    const n = [normals[i], normals[i + 1], normals[i + 2]];
    let r = 0, g = 0, b = 0, total = 0;

    for (const pass of [0, 1]) {
      for (const v of views) {
        const facing = n[0] * v.dir[0] + n[1] * v.dir[1] + n[2] * v.dir[2];
        // First pass: only photos facing this point. Second pass (rare): any photo.
        const w = pass === 0 ? Math.pow(Math.max(0, facing), 3) : 1;
        if (w <= 0) continue;
        const [u, vv] = v.uv(x, y, z);
        const s = sampleColor(v.img, Math.min(Math.max(u, 0), 1), Math.min(Math.max(vv, 0), 1));
        const weight = w * s[3] * s[3]; // trust photos less where they show background
        r += s[0] * weight;
        g += s[1] * weight;
        b += s[2] * weight;
        total += weight;
      }
      if (total > 1e-4) break;
    }

    colors[i] = toLinear(total ? r / total : 0.8);
    colors[i + 1] = toLinear(total ? g / total : 0.8);
    colors[i + 2] = toLinear(total ? b / total : 0.8);
  }
  return colors;
}
