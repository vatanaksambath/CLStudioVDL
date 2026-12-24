// Where to look: finds the person (or the movement) in every shot, picks the best 9:16 layout and makes a calm camera path.
import { spawn } from "node:child_process";
import type { ClipLayout, SafeZone } from "../../shared/studio";
import { ffmpegPath } from "../music/ffmpeg";
import { pictureAspect, type SourceInfo, type Span } from "./analyze";
import { StudioError } from "./http";
import { findFaces, type FaceFinder } from "./pico";

const FPS = 5;                                   // looks per second
export interface GrayFrames { w: number; h: number; n: number; data: Buffer }
/** Small grey pictures of a part of the video, `FPS` per second. */
export function grayFrames(file: string, span: Span, info: SourceInfo, signal?: AbortSignal): Promise<GrayFrames> {
  const picture = info.picture, ar = pictureAspect(info), w = Math.max(32, Math.round((ar >= 1 ? 320 : 320 * ar) / 2) * 2), h = Math.max(32, Math.round((ar >= 1 ? 320 / ar : 320) / 2) * 2);
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath(), ["-hide_banner", "-v", "error", "-ss", span.start.toFixed(3), "-t", (span.end - span.start).toFixed(3), "-i", file, "-an",
      "-vf", `crop=${picture.w}:${picture.h}:${picture.x}:${picture.y},fps=${FPS},scale=${w}:${h}:flags=area,format=gray`, "-f", "rawvideo", "-"], { stdio: ["ignore", "pipe", "ignore"], signal });
    const parts: Buffer[] = [];
    p.stdout.on("data", (d: Buffer) => parts.push(d));
    p.on("error", e => reject(signal?.aborted ? new StudioError("cancelled", "Stopped.") : e));
    p.on("close", () => { const data = Buffer.concat(parts); resolve({ w, h, n: Math.floor(data.length / (w * h)), data }); });
  });
}

export interface Track { from: number; to: number; pts: { i: number; x: number; y: number; s: number }[] }      // 0-1 of the picture; s = part of its height
export interface Shot { a: number; b: number; tracks: Track[]; motion: { x: number; spread: number } | null }    // frames a..b-1
export interface Look { frames: number; aspect: number; shots: Shot[]; speaker: (number | null)[] }              // speaker: track index per frame (within its shot)

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0; };
const frame = (g: GrayFrames, i: number) => g.data.subarray(i * g.w * g.h, (i + 1) * g.w * g.h);

/** `cuts` = shot changes in seconds from the start of the part. */
export async function lookAt(g: GrayFrames, finder: FaceFinder | null, cuts: number[] = [], signal?: AbortSignal): Promise<Look> {
  const { w, h, n } = g, faces: { x: number; y: number; s: number }[][] = [], diff: number[] = [0];
  for (let i = 0; i < n; i++) {
    if (signal?.aborted) throw new StudioError("cancelled", "Stopped.");
    const px = frame(g, i);
    faces.push(finder ? findFaces(finder, px, w, h, Math.max(18, Math.min(w, h) * 0.1), 4).slice(0, 6) : []);
    if (i) { const q = frame(g, i - 1); let d = 0; for (let k = 0; k < px.length; k += 3) d += Math.abs(px[k] - q[k]); diff.push(d / (px.length / 3)); }
    await new Promise(r => setImmediate(r));                  // keeps the app's window responsive
  }
  // shots: known cuts, plus sudden changes of the whole picture
  const marks = new Set<number>([0]), usual = median(diff.slice(1));
  for (const c of cuts) { const i = Math.ceil(c * FPS - 0.01); if (i > 0 && i < n) marks.add(i); }
  diff.forEach((d, i) => { if (d > 26 && d > usual * 3.5 && ![...marks].some(m => Math.abs(m - i) <= 1)) marks.add(i); });
  const edges = [...marks].sort((a, b) => a - b), shots: Shot[] = [], speaker: (number | null)[] = Array(n).fill(null);
  edges.forEach((a, k) => {
    const b = edges[k + 1] ?? n, tracks = trackFaces(faces, a, b, w, h);
    shots.push({ a, b, tracks, motion: tracks.length ? null : motionIn(g, a, b) });
    if (tracks.length) whoSpeaks(g, tracks, a, b).forEach((t, i) => (speaker[a + i] = t));
  });
  return { frames: n, aspect: w / h, shots, speaker };
}

function trackFaces(faces: { x: number; y: number; s: number }[][], a: number, b: number, w: number, h: number): Track[] {
  const open: Track[] = [];
  for (let i = a; i < b; i++) {
    const free = new Set(open);
    for (const f of faces[i]) {
      let best: Track | null = null, bd = Infinity;
      for (const t of free) {
        const l = t.pts[t.pts.length - 1], d = Math.hypot(l.x * w - f.x, l.y * h - f.y), ratio = f.s / (l.s * h);
        if (i - l.i <= 6 && d < f.s * (0.7 + 0.15 * (i - l.i)) && ratio > 0.55 && ratio < 1.8 && d < bd) { best = t; bd = d; }
      }
      const p = { i, x: f.x / w, y: f.y / h, s: f.s / h };
      if (best) { best.pts.push(p); best.to = i; free.delete(best); } else open.push({ from: i, to: i, pts: [p] });
    }
  }
  const len = b - a;
  // a real face stays for a while; one-frame finds (patterns, hands) are dropped
  return open.filter(t => t.pts.length >= Math.max(len <= 4 ? 1 : 3, len * 0.22)).sort((x, y) => y.pts.length * median(y.pts.map(p => p.s)) - x.pts.length * median(x.pts.map(p => p.s))).slice(0, 4);
}
const at = (t: Track, i: number) => { let p = t.pts[0]; for (const q of t.pts) if (Math.abs(q.i - i) < Math.abs(p.i - i)) p = q; return p; };

/** Which face talks, frame by frame: the mouth moves more than the eyes. Changes only when it is clear, and stays at least 1.2 seconds. */
function whoSpeaks(g: GrayFrames, tracks: Track[], a: number, b: number): number[] {
  const n = b - a;
  if (tracks.length === 1 || n < 2) return Array(n).fill(0);
  const { w, h } = g;
  const move = (i: number, x0: number, x1: number, y0: number, y1: number) => {
    if (i <= a) return 0;
    const p = frame(g, i), q = frame(g, i - 1); let d = 0, k = 0;
    for (let y = Math.max(0, Math.round(y0)); y < Math.min(h, y1); y++) for (let x = Math.max(0, Math.round(x0)); x < Math.min(w, x1); x++) { d += Math.abs(p[y * w + x] - q[y * w + x]); k++; }
    return k ? d / k : 0;
  };
  const talk = tracks.map(t => Array.from({ length: n }, (_, j) => {
    const i = a + j, p = at(t, i);
    if (Math.abs(p.i - i) > 5) return -3;                       // this person is not in the picture now
    const x = p.x * w, y = p.y * h, s = p.s * h;
    return Math.max(0, move(i, x - 0.25 * s, x + 0.25 * s, y + 0.15 * s, y + 0.45 * s) - move(i, x - 0.35 * s, x + 0.35 * s, y - 0.3 * s, y)) + p.s * 4;
  }));
  // best path through the frames with a price for every change of person
  const price = 14, cost = tracks.map(() => 0), back: number[][] = [];
  for (let j = 0; j < n; j++) {
    const best = cost.indexOf(Math.max(...cost)), top = cost[best], from: number[] = [];
    for (let t = 0; t < tracks.length; t++) { const stay = cost[t] >= top - price; from.push(stay ? t : best); cost[t] = (stay ? cost[t] : top - price) + talk[t][j]; }
    back.push(from);
  }
  const who = Array<number>(n); let t = cost.indexOf(Math.max(...cost));
  for (let j = n - 1; j >= 0; j--) { who[j] = t; t = back[j][t]; }
  const hold = Math.round(1.2 * FPS);
  for (let j = 0; j < n;) { let e = j; while (e < n && who[e] === who[j]) e++; if (e - j < hold && n > hold) who.fill(j ? who[j - 1] : who[e] ?? who[j], j, e); j = e; }
  return who;
}

/** Where the movement is when there is no face: middle (0-1) and how wide it spreads. null = still picture or movement everywhere. */
function motionIn(g: GrayFrames, a: number, b: number): Shot["motion"] {
  const { w, h } = g, col = new Float64Array(w);
  for (let i = a + 1; i < b; i++) { const p = frame(g, i), q = frame(g, i - 1); for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x++) { const d = Math.abs(p[y * w + x] - q[y * w + x]); if (d > 14) col[x] += d; } }
  const total = col.reduce((s, v) => s + v, 0);
  if (total < (b - a) * w * h * 0.02) return null;
  const pos = (f: number) => { let s = 0; for (let x = 0; x < w; x++) { s += col[x]; if (s >= total * f) return (x + 0.5) / w; } return 1; };
  return { x: pos(0.5), spread: pos(0.85) - pos(0.15) };
}

// ------------------------------------------------------------ layout
export interface LayoutChoice { layout: ClipLayout; reason: string }
/** `crop` = width of a 9:16 window as a part of the picture's width (1 = the picture is as narrow as the phone screen). */
export const cropWidth = (info: SourceInfo) => Math.min(1, 9 / 16 / pictureAspect(info));

export function chooseLayout(info: SourceInfo, look: Look, safe: SafeZone): LayoutChoice {
  const crop = cropWidth(info), ar = pictureAspect(info), all = look.shots.flatMap(s => s.tracks.map(t => ({ t, s }))), n = Math.max(1, look.frames);
  const seen = new Set(all.flatMap(({ t }) => t.pts.map(p => p.i))).size / n;
  if (ar <= 0.62) {
    const ys = all.flatMap(({ t }) => t.pts), low = ys.filter(p => p.y + p.s * 0.55 > 1 - safe.bottom / 1920).length;
    if (ys.length > 4 && low > ys.length * 0.5) return { layout: "safe-pad", reason: "The face is where the app's buttons and text are, so the picture moves up." };
    return { layout: "fill", reason: "The video is already portrait: it fills the screen." };
  }
  if (ar < 1.15) return { layout: "safe-pad", reason: "Nearly square video: the whole picture stays above the app's buttons." };
  // two people far apart, at the same time, for a good part of the clip
  let apart = 0;
  for (const s of look.shots) { const p = farPair(s, crop); if (p) apart += s.b - s.a; }
  if (apart > n * 0.45) return { layout: "split", reason: "Two people far apart: one above the other." };
  if (seen >= 0.35) return { layout: "track", reason: "Follows the person." };
  const still = look.shots.reduce((k, s) => k + (s.motion && s.motion.spread < crop * 1.05 ? s.b - s.a : 0), 0);
  if (still > n * 0.55) return { layout: "track", reason: "No face found: follows the movement." };
  return { layout: "blur", reason: "No clear subject: shows the whole picture over a blurred copy." };
}
/** Two faces of a shot that do not fit into one portrait window, left one first. */
export function farPair(s: Shot, crop: number): [Track, Track] | null {
  const mid = (t: Track) => median(t.pts.map(p => p.x));
  for (let i = 0; i < s.tracks.length; i++) for (let j = i + 1; j < s.tracks.length; j++) {
    const [l, r] = [s.tracks[i], s.tracks[j]].sort((x, y) => mid(x) - mid(y));
    if (mid(r) - mid(l) > crop * 0.85) return [l, r];
  }
  return null;
}

// ------------------------------------------------------------ camera path
/** Middle of the window (0-1 of the picture width) at time t; `cut` = jump there, otherwise move in a straight line from the key before. */
export interface Key { t: number; v: number; cut?: boolean }

/** How far the person moves to the side (part of the screen) when a reaction window needs the other side. */
export const ASIDE = 0.16;
/** `aside` moves the window this part of its width to the right of the person (minus: to the left), so the person stands beside a reaction window. A face is never cut for it. */
export function cameraPath(look: Look, crop: number, aside = 0): Key[] {
  const lim = (x: number) => Math.min(1 - crop / 2, Math.max(crop / 2, x)), keys: Key[] = [];
  let lastX = 0.5;
  for (const s of look.shots) {
    // parts of the shot with the same person
    for (let a = s.a; a < s.b;) {
      let b = a; while (b < s.b && look.speaker[b] === look.speaker[a]) b++;
      let want: number[], shift = 0;
      if (s.tracks.length) {
        const xs = s.tracks.map(t => median(t.pts.map(p => p.x))), half = Math.max(...s.tracks.map(t => median(t.pts.map(p => p.s)) / look.aspect)) / 2, l = Math.min(...xs) - half, r = Math.max(...xs) + half;
        const all = s.tracks.length > 1 && r - l < crop * 0.95;      // everybody fits into the window
        want = Array.from({ length: b - a }, (_, j) => (all ? s.tracks.reduce((q, t) => q + at(t, a + j).x, 0) / s.tracks.length : at(s.tracks[look.speaker[a] ?? 0], a + j).x));
        if (all) { b = s.b; want = Array.from({ length: b - a }, (_, j) => s.tracks.reduce((q, t) => q + at(t, a + j).x, 0) / s.tracks.length); }
        shift = Math.sign(aside) * Math.min(Math.abs(aside) * crop, Math.max(0, (crop - (all ? r - l : 2 * half)) / 2));
      } else want = Array(b - a).fill(s.motion && s.motion.spread < crop * 1.4 ? s.motion.x : s.motion || !keys.length ? 0.5 : lastX);
      const part = calm(want.map(x => lim(x + shift)), crop);
      part.forEach((k, j) => keys.push({ t: (a + k.t) / FPS, v: lim(k.v), ...(j === 0 && keys.length ? { cut: true } : {}) }));
      lastX = part[part.length - 1].v;
      a = b;
    }
  }
  return keys.length ? keys : [{ t: 0, v: 0.5 }];
}

/** A still camera when the person stays in place, else a smooth move with few corner points. */
function calm(x: number[], crop: number): Key[] {
  const lo = Math.min(...x), hi = Math.max(...x);
  if (hi - lo < crop * 0.24) return [{ t: 0, v: median(x) }];
  const sig = 0.9 * FPS, R = Math.ceil(sig * 2.5), g = Array.from({ length: 2 * R + 1 }, (_, i) => Math.exp(-((i - R) ** 2) / (2 * sig * sig)));
  const s = x.map((_, i) => { let v = 0, m = 0; for (let k = -R; k <= R; k++) { const q = x[Math.min(x.length - 1, Math.max(0, i + k))]; v += q * g[k + R]; m += g[k + R]; } return v / m; });
  const keep = new Set([0, s.length - 1]), todo: [number, number][] = [[0, s.length - 1]];
  while (todo.length) {                                        // keeps only the points a straight line would miss
    const [a, b] = todo.pop()!; let far = 0, at0 = -1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs(s[i] - (s[a] + ((s[b] - s[a]) * (i - a)) / (b - a))); if (d > far) { far = d; at0 = i; } }
    if (at0 > 0 && far > crop * 0.02) { keep.add(at0); todo.push([a, at0], [at0, b]); }
  }
  return [...keep].sort((a, b) => a - b).map(i => ({ t: i, v: s[i] }));
}

/** The path as one ffmpeg expression in `v` (the time variable): a flat sum, so long paths stay valid. `f` turns the value into pixels. */
export function pathExpr(keys: Key[], v: string, f: (x: number) => number, digits = 2): string {
  const n = (x: number) => (Math.abs(x) < 10 ** -digits / 2 ? "0" : x.toFixed(digits).replace(/\.?0+$/, "")), p = (x: number) => x.toFixed(4).replace(/\.?0+$/, "") || "0";
  let out = n(f(keys[0].v)), cur = f(keys[0].v);
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1], b = keys[i], to = f(b.v), d = to - cur;
    if (Math.abs(d) < 10 ** -digits / 2) continue;
    out += b.cut || b.t - a.t < 1e-3 ? `${d < 0 ? "-" : "+"}${n(Math.abs(d))}*gte(${v},${p(b.t - 0.001)})` : `${d < 0 ? "-" : "+"}${(Math.abs(d) / (b.t - a.t)).toFixed(digits + 2)}*clip(${v}-${p(a.t)},0,${p(b.t - a.t)})`;
    cur = to;
  }
  return out;
}

export interface Closeup { x: number; y: number; h: number }     // middle and height of a view, parts of the picture (width follows from 9:8)
/** The two views of the split layout: two people, or wide view + close-up of the subject. */
export function splitViews(look: Look, info: SourceInfo, focus: number | null): [Closeup, Closeup] {
  const ar = pictureAspect(info), maxH = Math.min(1, ar / (9 / 8)), fit = (c: Closeup): Closeup => { const h = Math.min(maxH, Math.max(0.35, c.h)), w = (h * 9) / 8 / ar; return { h, x: Math.min(1 - w / 2, Math.max(w / 2, c.x)), y: Math.min(1 - h / 2, Math.max(h / 2, c.y)) }; };
  const pairs = look.shots.map(s => ({ s, p: farPair(s, cropWidth(info)) })).filter(q => q.p).sort((a, b) => b.s.b - b.s.a - (a.s.b - a.s.a));
  const near = (t: Track): Closeup => { const s = median(t.pts.map(p => p.s)); return fit({ x: median(t.pts.map(p => p.x)), y: median(t.pts.map(p => p.y)) + s * 0.35, h: s * 2.7 }); };
  if (pairs.length && focus === null) return [near(pairs[0].p![0]), near(pairs[0].p![1])];
  const t = look.shots.flatMap(s => s.tracks).sort((a, b) => b.pts.length - a.pts.length)[0], m = look.shots.find(s => s.motion)?.motion;
  return [fit({ x: focus ?? 0.5, y: 0.5, h: 1 }), t && focus === null ? near(t) : fit({ x: focus ?? m?.x ?? 0.5, y: 0.5, h: 0.55 })];
}

/** Camera position at a time (between two keys: a straight line, as in pathExpr). */
export function cameraAt(keys: Key[], t: number): number {
  const n = keys.findIndex(k => k.t > t);
  if (n < 1) return keys[n < 0 ? keys.length - 1 : 0].v;
  const a = keys[n - 1], b = keys[n];
  return b.cut ? a.v : a.v + ((b.v - a.v) * (t - a.t)) / Math.max(1e-6, b.t - a.t);
}
/** Where faces are between two moments of the part (`t`: seconds from its start): forehead and chin as parts of the picture's height. Faces outside the crop are left out. */
export function faceBands(look: Look | null, from: number, to: number, keys: Key[], crop: number): { t: number; a: number; b: number }[] {
  const seen = (x: number, t: number) => Math.abs(x - Math.min(1 - crop / 2, Math.max(crop / 2, cameraAt(keys, t)))) < crop / 2;
  return (look?.shots ?? []).flatMap(s => s.tracks.flatMap(t => t.pts)).filter(p => p.i / FPS >= from - 0.01 && p.i / FPS <= to && seen(p.x, p.i / FPS)).map(p => ({ t: p.i / FPS, a: p.y - p.s * 0.55, b: p.y + p.s * 0.5 }));
}

/** Times (seconds) where the picture jumps: shot changes and changes of the person. Used to place the zooms. */
export const jumps = (look: Look, keys: Key[]): number[] => [...new Set([...look.shots.slice(1).map(s => s.a / FPS), ...keys.filter(k => k.cut).map(k => k.t)])].sort((a, b) => a - b);
