/**
 * MESH CLEAN-UP: removes small loose pieces ("floaters")
 * ------------------------------------------------------
 * AI-made 3D models sometimes contain little fragments floating next to the
 * real object. We group the triangles into connected pieces and keep only
 * the pieces that are big enough.
 *
 * How: two triangles belong to the same piece when they share a corner.
 * We use a "union-find" structure: every corner starts in its own group, and
 * each triangle merges the groups of its 3 corners.
 */
import * as THREE from "three";

/**
 * Returns a copy of the geometry without the small loose pieces.
 * `minShare` = smallest piece to keep, as a share of the biggest piece (0.02 = 2%).
 */
export function removeFloaters(geometry: THREE.BufferGeometry, minShare = 0.02): THREE.BufferGeometry {
  const position = geometry.getAttribute("position");
  if (!position) return geometry;
  const vertexCount = position.count;
  const index = geometry.getIndex();
  const triangleCount = index ? index.count / 3 : vertexCount / 3;
  const corner = (t: number, k: number) => (index ? index.getX(t * 3 + k) : t * 3 + k);

  // 1. Corners at the same position are the same point, even if the file
  //    stores them twice (this happens at texture seams).
  const weld = new Int32Array(vertexCount);
  const seen = new Map<string, number>();
  for (let i = 0; i < vertexCount; i++) {
    const key = `${position.getX(i).toFixed(5)},${position.getY(i).toFixed(5)},${position.getZ(i).toFixed(5)}`;
    const first = seen.get(key);
    if (first === undefined) seen.set(key, i);
    weld[i] = first ?? i;
  }

  // 2. Union-find: merge the corners of every triangle
  const parent = new Int32Array(vertexCount).map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  for (let t = 0; t < triangleCount; t++) {
    const a = find(weld[corner(t, 0)]);
    for (let k = 1; k < 3; k++) {
      const b = find(weld[corner(t, k)]);
      if (a !== b) parent[b] = a;
    }
  }

  // 3. Count triangles per piece
  const pieceOf = new Int32Array(triangleCount);
  const sizes = new Map<number, number>();
  for (let t = 0; t < triangleCount; t++) {
    const piece = find(weld[corner(t, 0)]);
    pieceOf[t] = piece;
    sizes.set(piece, (sizes.get(piece) ?? 0) + 1);
  }
  const biggest = Math.max(...sizes.values());
  const keep = (t: number) => (sizes.get(pieceOf[t]) ?? 0) >= biggest * minShare;

  let kept = 0;
  for (let t = 0; t < triangleCount; t++) if (keep(t)) kept++;
  if (kept === triangleCount) return geometry; // nothing to remove

  // 4. Build the new list of triangles (the corners themselves are unchanged)
  const newIndex: number[] = [];
  for (let t = 0; t < triangleCount; t++) {
    if (keep(t)) newIndex.push(corner(t, 0), corner(t, 1), corner(t, 2));
  }
  const cleaned = geometry.clone();
  cleaned.setIndex(newIndex);
  cleaned.computeBoundingBox();
  cleaned.computeBoundingSphere();
  return cleaned;
}
