/**
 * PAINTING A 3D SHAPE WITH THE PRODUCT PHOTOS
 * -------------------------------------------
 * The multi-photo AI returns a shape without colors. To make it look like the
 * real product, we project the user's photos onto it, like slide projectors
 * placed in front, behind and on each side of the object.
 *
 * Step 1, find how the shape is turned: we don't know which side of the AI's
 *   model is its "front". We try all 24 ways a shape can be rotated by
 *   quarter turns, draw its outline as seen from the front, back, left and
 *   right, and keep the rotation whose outlines best match the photos.
 * Step 1b, line up each photo: hand-held photos are never perfectly framed,
 *   so for each photo we try small shifts and stretches and keep the one
 *   whose outline matches the shape best.
 * Step 2, paint: every point of the surface takes its color from the photo
 *   that faces it most directly (like in src/lib/hull.ts), but only from
 *   photos that can actually SEE it: a point hidden behind another part
 *   would otherwise get the color of the part in front of it.
 *
 * Pure math (no React, no Three.js), so it is easy to test.
 */
import { sample, sampleColor, type Silhouette } from "./hull";
import type { ViewSlot } from "./settings";

type Vec3 = [number, number, number];
type Mat3 = [Vec3, Vec3, Vec3]; // rows
type Views = Partial<Record<ViewSlot, Silhouette>>;

/** The 24 rotations of a cube (every way to turn a box by quarter turns). */
function cubeRotations(): Mat3[] {
  const axes: Vec3[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const result: Mat3[] = [];
  for (const x of axes)
    for (const y of axes) {
      if (x[0] * y[0] + x[1] * y[1] + x[2] * y[2] !== 0) continue; // must be perpendicular
      const z: Vec3 = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
      result.push([x, y, z]);
    }
  return result;
}

const apply = (m: Mat3, x: number, y: number, z: number): Vec3 => [
  m[0][0] * x + m[0][1] * y + m[0][2] * z,
  m[1][0] * x + m[1][1] * y + m[1][2] * z,
  m[2][0] * x + m[2][1] * y + m[2][2] * z,
];

/**
 * How each photo sees the object (same conventions as the upload tips):
 * dir = where the camera stands; uv = where a point lands in the photo,
 * using coordinates normalized to the object's bounding box (0..1).
 */
const VIEWS: { slot: ViewSlot; dir: Vec3; uv: (fx: number, fy: number, fz: number) => [number, number] }[] = [
  { slot: "front", dir: [0, 0, 1], uv: (fx, fy) => [fx, 1 - fy] },
  { slot: "back", dir: [0, 0, -1], uv: (fx, fy) => [1 - fx, 1 - fy] },
  { slot: "right", dir: [1, 0, 0], uv: (_fx, fy, fz) => [1 - fz, 1 - fy] },
  { slot: "left", dir: [-1, 0, 0], uv: (_fx, fy, fz) => [fz, 1 - fy] },
];

const GRID = 48;

/** Draws the outline of points (already in 0..1) on a small grid. */
function outline(points: [number, number][]): Uint8Array {
  const grid = new Uint8Array(GRID * GRID);
  for (const [u, v] of points) {
    const c = Math.min(GRID - 1, Math.floor(u * GRID)), r = Math.min(GRID - 1, Math.floor(v * GRID));
    grid[r * GRID + c] = 1;
  }
  // Grow by one cell so a dense cloud of points becomes a filled shape
  return grow(grid);
}

/** Grows a shape on the grid by one cell in every direction. */
function grow(grid: Uint8Array): Uint8Array {
  const out = new Uint8Array(grid);
  for (let r = 0; r < GRID; r++)
    for (let c = 0; c < GRID; c++)
      if (!grid[r * GRID + c] && ((c > 0 && grid[r * GRID + c - 1]) || (c < GRID - 1 && grid[r * GRID + c + 1]) || (r > 0 && grid[(r - 1) * GRID + c]) || (r < GRID - 1 && grid[(r + 1) * GRID + c])))
        out[r * GRID + c] = 1;
  return out;
}

/** The product's outline in a photo, on the same small grid. */
function photoOutline(img: Silhouette): Uint8Array {
  const grid = new Uint8Array(GRID * GRID);
  for (let r = 0; r < GRID; r++)
    for (let c = 0; c < GRID; c++) grid[r * GRID + c] = sample(img, (c + 0.5) / GRID, (r + 0.5) / GRID)[3] > 0.5 ? 1 : 0;
  return grid;
}

type Fit = { sx: number; sy: number; ox: number; oy: number };

/**
 * Finds the small stretch (sx, sy) and shift (ox, oy) that best lines up the
 * shape's outline with the photo's outline. The match is measured both ways
 * (shape -> photo and photo -> shape), so shrinking or growing too much can't cheat.
 */
function bestFit(shape: Uint8Array, photo: Uint8Array): Fit {
  const at = (grid: Uint8Array, u: number, v: number) =>
    u < 0 || u >= 1 || v < 0 || v >= 1 ? 0 : grid[Math.floor(v * GRID) * GRID + Math.floor(u * GRID)];
  const score = (t: Fit) => {
    let both1 = 0, either1 = 0, both2 = 0, either2 = 0;
    for (let r = 0; r < GRID; r++)
      for (let c = 0; c < GRID; c++) {
        const u = (c + 0.5) / GRID, v = (r + 0.5) / GRID;
        // shape cell -> where it lands in the photo
        const a = shape[r * GRID + c], b = at(photo, 0.5 + (u - 0.5) * t.sx + t.ox, 0.5 + (v - 0.5) * t.sy + t.oy);
        both1 += a & b;
        either1 += a | b;
        // photo cell -> where it comes from on the shape
        const p = photo[r * GRID + c], q = at(shape, 0.5 + (u - 0.5 - t.ox) / t.sx, 0.5 + (v - 0.5 - t.oy) / t.sy);
        both2 += p & q;
        either2 += p | q;
      }
    return (either1 ? both1 / either1 : 0) + (either2 ? both2 / either2 : 0);
  };
  const identity: Fit = { sx: 1, sy: 1, ox: 0, oy: 0 };
  const identityScore = score(identity);
  let best = identity;
  let bestScore = identityScore;
  // Coarse search, then a finer search around the best result
  for (const [range, stepS, rangeO, stepO] of [
    [0.12, 0.04, 0.1, 0.025],
    [0.03, 0.01, 0.02, 0.005],
  ]) {
    const center = best;
    for (let sx = center.sx - range; sx <= center.sx + range + 1e-9; sx += stepS)
      for (let sy = center.sy - range; sy <= center.sy + range + 1e-9; sy += stepS)
        for (let ox = center.ox - rangeO; ox <= center.ox + rangeO + 1e-9; ox += stepO)
          for (let oy = center.oy - rangeO; oy <= center.oy + rangeO + 1e-9; oy += stepO) {
            const t = { sx, sy, ox, oy };
            const value = score(t);
            if (value > bestScore) {
              bestScore = value;
              best = t;
            }
          }
  }
  // Only accept a correction that clearly helps: tiny "improvements" are just
  // noise from the coarse grid and would shift a well-framed photo.
  return bestScore - identityScore > 0.04 ? best : identity;
}

/** "Intersection over union": 1 = identical shapes, 0 = no overlap. */
function overlap(a: Uint8Array, b: Uint8Array) {
  let both = 0, either = 0;
  for (let i = 0; i < a.length; i++) {
    both += a[i] & b[i];
    either += a[i] | b[i];
  }
  return either ? both / either : 0;
}

function boundsOf(points: Vec3[]) {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of points)
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], p[k]);
      max[k] = Math.max(max[k], p[k]);
    }
  return { min, size: [max[0] - min[0] || 1, max[1] - min[1] || 1, max[2] - min[2] || 1] as Vec3 };
}

/**
 * Returns a color (linear r, g, b) for every vertex, or null if there are no
 * photos. `positions` and `normals` are flat arrays: x, y, z, x, y, z...
 */
export function paintFromPhotos(positions: Float32Array, normals: Float32Array, images: Views): { colors: Float32Array; score: number } | null {
  const views = VIEWS.filter((v) => images[v.slot]);
  if (views.length === 0 || positions.length === 0) return null;
  const count = positions.length / 3;

  // ---- Step 1: find the rotation whose outlines match the photos best ----
  const step = Math.max(1, Math.floor(count / 6000)); // a sample of points is enough
  const photoGrids = new Map(views.map((v) => [v.slot, photoOutline(images[v.slot]!)]));
  let best = { rotation: cubeRotations()[0], score: -1 };
  for (const rotation of cubeRotations()) {
    const pts: Vec3[] = [];
    for (let i = 0; i < count; i += step) pts.push(apply(rotation, positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]));
    const { min, size } = boundsOf(pts);
    let score = 0;
    for (const v of views) {
      const projected = pts.map((p) => v.uv((p[0] - min[0]) / size[0], (p[1] - min[1]) / size[1], (p[2] - min[2]) / size[2]));
      score += overlap(outline(projected), photoGrids.get(v.slot)!);
    }
    score /= views.length;
    if (score > best.score) best = { rotation, score };
  }

  // ---- Step 1b: fine-tune where each photo lands on the shape ----
  const rotated: Vec3[] = [];
  for (let i = 0; i < count; i++) rotated.push(apply(best.rotation, positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]));
  const { min, size } = boundsOf(rotated);
  const sampled = rotated.filter((_, i) => i % step === 0);
  const fit = new Map<ViewSlot, Fit>();
  for (const v of views) {
    const shape = outline(
      sampled.map((p) => v.uv((p[0] - min[0]) / size[0], (p[1] - min[1]) / size[1], (p[2] - min[2]) / size[2]))
    );
    // The shape's outline was grown by one cell (see outline()), so grow the
    // photo's outline the same way: otherwise the fit would be biased.
    fit.set(v.slot, bestFit(shape, grow(photoGrids.get(v.slot)!)));
  }
  // Photo position of a point: the view's projection, then the fine-tuning
  const photoUv = (v: (typeof VIEWS)[number], f: Vec3): [number, number] => {
    const [u, vv] = v.uv(...f);
    const t = fit.get(v.slot)!;
    return [0.5 + (u - 0.5) * t.sx + t.ox, 0.5 + (vv - 0.5) * t.sy + t.oy];
  };

  // ---- Step 2: paint every vertex from the photos that face it ----
  const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const colors = new Float32Array(count * 3);
  const norm = (p: Vec3): Vec3 => [(p[0] - min[0]) / size[0], (p[1] - min[1]) / size[1], (p[2] - min[2]) / size[2]];

  // Visibility ("depth map"): for each photo, remember how close to the
  // camera the nearest surface is, in every little square of the photo.
  const D = 128;
  const depthMaps = new Map<ViewSlot, Float32Array>();
  const depthOf = (v: (typeof VIEWS)[number], f: Vec3) => v.dir[0] * f[0] + v.dir[1] * f[1] + v.dir[2] * f[2];
  const cellOf = (v: (typeof VIEWS)[number], f: Vec3) => {
    const [u, vv] = v.uv(...f);
    return Math.min(D - 1, Math.max(0, Math.floor(vv * D))) * D + Math.min(D - 1, Math.max(0, Math.floor(u * D)));
  };
  for (const v of views) {
    const map = new Float32Array(D * D).fill(-Infinity);
    for (const p of rotated) {
      const f = norm(p), cell = cellOf(v, f), d = depthOf(v, f);
      if (d > map[cell]) map[cell] = d;
    }
    depthMaps.set(v.slot, map);
  }
  const visible = (v: (typeof VIEWS)[number], f: Vec3) => depthOf(v, f) >= depthMaps.get(v.slot)![cellOf(v, f)] - 0.04;

  for (let i = 0; i < count; i++) {
    const p = rotated[i];
    const n = apply(best.rotation, normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]);
    const f = norm(p);
    let r = 0, g = 0, b = 0, total = 0;
    for (const pass of [0, 1]) {
      for (const v of views) {
        const facing = n[0] * v.dir[0] + n[1] * v.dir[1] + n[2] * v.dir[2];
        // Pass 0: photos facing this point. Pass 1 (top/bottom surfaces): any photo.
        // Facing^4: a photo that looks straight at the surface counts much more
        // than one that sees it at a steep angle (which would smear the colors).
        const w = pass === 0 ? Math.pow(Math.max(0, facing), 4) * (visible(v, f) ? 1 : 0) : 1;
        if (w <= 0) continue;
        const [u, vv] = photoUv(v, f);
        if (u < 0 || u > 1 || vv < 0 || vv > 1) continue;
        const s = sampleColor(images[v.slot]!, u, vv);
        // Ignore the soft edge of the cut-out (it mixes product and background):
        // use the lowest transparency found a little around the point.
        const e = 0.012;
        const edge = Math.min(
          s[3],
          sample(images[v.slot]!, Math.min(1, u + e), vv)[3],
          sample(images[v.slot]!, Math.max(0, u - e), vv)[3],
          sample(images[v.slot]!, u, Math.min(1, vv + e))[3],
          sample(images[v.slot]!, u, Math.max(0, vv - e))[3]
        );
        // Clean inside pixels count fully; edge pixels count much less, but
        // are still better than no photo color at all.
        const weight = w * (Math.pow(edge, 4) + 0.03 * s[3] * s[3]);
        r += s[0] * weight;
        g += s[1] * weight;
        b += s[2] * weight;
        total += weight;
      }
      if (total > 1e-4) break;
    }
    if (total > 1e-4) {
      colors[i * 3] = toLinear(r / total);
      colors[i * 3 + 1] = toLinear(g / total);
      colors[i * 3 + 2] = toLinear(b / total);
    } else {
      colors[i * 3] = -1; // no photo sees this point: filled in below
    }
  }

  // Points no photo can see (e.g. the very top, hidden corners) get the
  // product's average color instead of an unrelated gray.
  let sr = 0, sg = 0, sb = 0, painted = 0;
  for (let i = 0; i < count; i++)
    if (colors[i * 3] >= 0) {
      sr += colors[i * 3];
      sg += colors[i * 3 + 1];
      sb += colors[i * 3 + 2];
      painted++;
    }
  for (let i = 0; i < count; i++)
    if (colors[i * 3] < 0) colors.set(painted ? [sr / painted, sg / painted, sb / painted] : [0.5, 0.5, 0.5], i * 3);
  return { colors, score: best.score };
}
