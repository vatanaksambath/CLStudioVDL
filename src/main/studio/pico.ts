// Finds faces in small grey pictures. No internet, no GPU: a 240 KB model (assets/vision/facefinder).
// Method and model: "pico" by Nenad Markus, Copyright (c) 2013, MIT license (assets/vision/LICENSE-pico.txt); rewritten in TypeScript.
import fs from "node:fs";

export interface Face { x: number; y: number; s: number; q: number }        // centre, size (all in pixels of the picture) and how sure
export interface FaceFinder { depth: number; trees: number; codes: Int8Array; leaves: Float32Array; limits: Float32Array }

export function readFaceFinder(bytes: Buffer): FaceFinder {
  const depth = bytes.readInt32LE(8), trees = bytes.readInt32LE(12), n = 1 << depth;
  const codes = new Int8Array(trees * n * 4), leaves = new Float32Array(trees * n), limits = new Float32Array(trees);
  if (depth < 1 || depth > 12 || bytes.length < 16 + trees * (8 * n)) throw new Error("The face model file is damaged.");
  for (let t = 0, p = 16; t < trees; t++) {
    for (let i = 0; i < 4 * n - 4; i++) codes[t * n * 4 + 4 + i] = bytes.readInt8(p++);
    for (let i = 0; i < n; i++, p += 4) leaves[t * n + i] = bytes.readFloatLE(p);
    limits[t] = bytes.readFloatLE(p); p += 4;
  }
  return { depth, trees, codes, leaves, limits };
}
const loaded = new Map<string, FaceFinder | null>();
/** null when the model is missing: the app then follows movement only. */
export function loadFaceFinder(file: string): FaceFinder | null {
  if (!loaded.has(file)) { let m: FaceFinder | null = null; try { m = readFaceFinder(fs.readFileSync(file)); } catch { /* no model */ } loaded.set(file, m); }
  return loaded.get(file)!;
}

/** Score of one square (centre r,c, size s); 0 or less = no face. */
function look(m: FaceFinder, px: Uint8Array, w: number, r: number, c: number, s: number): number {
  const { depth, trees, codes, leaves, limits } = m, n = 1 << depth, R = r << 8, C = c << 8;
  let sum = 0;
  for (let t = 0, root = 0; t < trees; t++, root += 4 * n) {
    let i = 1;
    for (let d = 0; d < depth; d++) {
      const k = root + 4 * i;
      i = 2 * i + (px[((R + codes[k] * s) >> 8) * w + ((C + codes[k + 1] * s) >> 8)] <= px[((R + codes[k + 2] * s) >> 8) * w + ((C + codes[k + 3] * s) >> 8)] ? 1 : 0);
    }
    sum += leaves[n * t + i - n];
    if (sum <= limits[t]) return -1;
  }
  return sum - limits[trees - 1];
}

const overlap = (a: Face, b: Face): number => {
  const h = Math.max(0, Math.min(a.y + a.s / 2, b.y + b.s / 2) - Math.max(a.y - a.s / 2, b.y - b.s / 2)), w = Math.max(0, Math.min(a.x + a.s / 2, b.x + b.s / 2) - Math.max(a.x - a.s / 2, b.x - b.s / 2));
  return (h * w) / (a.s * a.s + b.s * b.s - h * w);
};

/** Faces in a grey picture, surest first. `min` = smallest face in pixels. */
export function findFaces(m: FaceFinder, px: Uint8Array, w: number, h: number, min: number, sure = 3): Face[] {
  const hits: Face[] = [], max = Math.min(w, h);
  for (let s = Math.max(16, min); s <= max; s *= 1.1) {
    const step = Math.max(1, Math.floor(s * 0.1)), o = Math.floor(s / 2 + 1);
    for (let r = o; r <= h - o; r += step) for (let c = o; c <= w - o; c += step) { const q = look(m, px, w, r, c, s); if (q > 0) hits.push({ x: c, y: r, s, q }); }
  }
  hits.sort((a, b) => b.q - a.q);
  const used = new Uint8Array(hits.length), out: Face[] = [];
  for (let i = 0; i < hits.length; i++) {
    if (used[i]) continue;
    let x = 0, y = 0, s = 0, q = 0, n = 0;
    for (let j = i; j < hits.length; j++) if (!used[j] && overlap(hits[i], hits[j]) > 0.2) { used[j] = 1; x += hits[j].x; y += hits[j].y; s += hits[j].s; q += hits[j].q; n++; }
    if (q > sure) out.push({ x: x / n, y: y / n, s: s / n, q });
  }
  return out.sort((a, b) => b.q - a.q);
}
