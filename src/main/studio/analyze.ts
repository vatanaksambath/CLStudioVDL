// Looks at a source video: size, black bars, shot changes, loud and quiet parts; and picks the best clips from it, never overlapping.
import { spawn } from "node:child_process";
import { orientationOf, type Orientation } from "../../shared/studio";
import { ffmpegPath } from "../music/ffmpeg";
import { detectScenes, detectSilence, probe } from "../editor/media";
import { energyCurve } from "../grow/shorts";
import { StudioError } from "./http";

export interface Box { x: number; y: number; w: number; h: number }
export interface SourceInfo {
  width: number; height: number; duration: number; fps: number; hasAudio: boolean; orientation: Orientation;
  picture: Box;                  // the part without black bars
  sar: number;                   // width of one pixel (1 = square)
  hdr: boolean;                  // iPhone and other HDR recordings: colours are converted for normal screens
  sdColors: boolean;             // old small videos with the colours of standard TV
}
/** Shape of the visible picture: width divided by height. */
export const pictureAspect = (i: SourceInfo) => (i.picture.w * i.sar) / i.picture.h;
export interface Span { start: number; end: number }

const headerOf = (file: string) => new Promise<string>(resolve => {
  const p = spawn(ffmpegPath(), ["-hide_banner", "-i", file], { stdio: ["ignore", "ignore", "pipe"] });
  let s = ""; p.stderr.on("data", (d: Buffer) => (s += d)); p.on("close", () => resolve(s)); p.on("error", () => resolve(""));
});

/** Black bars around the picture (a wide video saved inside a portrait one, or the other way round). Checked at 5 places of the video. */
export async function pictureBox(file: string, w: number, h: number, duration: number): Promise<Box> {
  const full: Box = { x: 0, y: 0, w, h }, seen: Box[] = [];
  for (let i = 0; i < 5; i++) {
    const log = await new Promise<string>(resolve => {
      const p = spawn(ffmpegPath(), ["-hide_banner", "-ss", ((duration * (i + 0.5)) / 5).toFixed(2), "-i", file, "-an", "-vf", "cropdetect=limit=24:round=2:reset=0", "-frames:v", "6", "-f", "null", "-"], { stdio: ["ignore", "ignore", "pipe"] });
      let s = ""; p.stderr.on("data", (d: Buffer) => (s += d)); p.on("close", () => resolve(s)); p.on("error", () => resolve(""));
    });
    const m = [...log.matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g)].pop();
    if (m && +m[1] > 0 && +m[2] > 0) seen.push({ w: +m[1], h: +m[2], x: +m[3], y: +m[4] });
  }
  if (seen.length < 3) return full;
  // the largest picture seen: a dark scene must not cut anything away
  const x = Math.min(...seen.map(b => b.x)), y = Math.min(...seen.map(b => b.y)), r = Math.max(...seen.map(b => b.x + b.w)), b = Math.max(...seen.map(q => q.y + q.h));
  const box = { x, y, w: Math.min(w, r) - x, h: Math.min(h, b) - y };
  const cutW = 1 - box.w / w, cutH = 1 - box.h / h;
  return (cutW > 0.04 || cutH > 0.04) && box.w > w * 0.2 && box.h > h * 0.2 ? box : full;
}

export async function inspect(file: string): Promise<SourceInfo> {
  const m = await probe(file).catch((e: Error) => { throw new StudioError("corrupt_file", `The video cannot be read: ${e.message}`, { hint: "Download or attach it again." }); });
  if (m.kind !== "video" || !m.width || !m.height) throw new StudioError("corrupt_file", "This file has no picture track.", { retryable: false });
  if (m.duration < 3) throw new StudioError("too_short", `The video is only ${m.duration.toFixed(1)} seconds long. At least 3 seconds are needed.`, { retryable: false });
  const [picture, head] = await Promise.all([pictureBox(file, m.width, m.height, m.duration), headerOf(file)]);
  const v = /Stream #[^\n]*Video:[^\n]*/.exec(head)?.[0] ?? "", r = /SAR (\d+):(\d+)/.exec(v), sar = r && +r[1] > 0 && +r[2] > 0 ? +r[1] / +r[2] : 1;
  return {
    width: m.width, height: m.height, duration: m.duration, fps: m.fps, hasAudio: m.hasAudio, picture, sar, orientation: orientationOf(picture.w * sar, picture.h),
    hdr: /arib-std-b67|smpte2084/.test(v), sdColors: /smpte170m|bt470bg/.test(v) || (!/bt709|bt2020/.test(v) && Math.min(m.width, m.height) < 700),
  };
}

export interface Signals { cuts: number[]; silences: Span[]; energy: number[] }      // energy: loudness 0..1 per half second
export async function listen(file: string, info: SourceInfo): Promise<Signals> {
  const [cuts, silences, energy] = await Promise.all([
    detectScenes(file, 0.3).catch(() => []), info.hasAudio ? detectSilence(file, 0.5, -34).catch(() => []) : Promise.resolve([]), info.hasAudio ? energyCurve(file).catch(() => []) : Promise.resolve([]),
  ]);
  return { cuts, silences, energy };
}

// ------------------------------------------------------------ choosing clips
export interface PlanInput {
  duration: number; count: number; length: 15 | 30 | 60 | "smart"; min: number; max: number;
  signals: Signals;
  speech?: { start: number; end: number; text: string }[];      // transcript lines
  picks?: { start: number; end: number }[];                     // moments chosen by the AI, best first
}
export interface PlannedSpan extends Span { score: number }
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** Best clips of the video in time order. Never overlapping; fewer than asked (with a note) when the video is too short. */
export function planClips(p: PlanInput): { spans: PlannedSpan[]; note: string | null } {
  const D = p.duration, fixed = p.length === "smart" ? null : p.length, min = fixed ?? Math.max(5, p.min), max = fixed ?? Math.max(min, p.max);
  if (D <= min + 0.5) return { spans: [{ start: 0, end: r3(D), score: 50 }], note: p.count > 1 || D < min - 0.5 ? `The video is ${D.toFixed(0)} s long, so it makes 1 clip.` : null };
  const fit = Math.floor((D + 0.05) / min), want = Math.min(p.count, fit);
  const { cuts, silences, energy } = p.signals, speech = p.speech ?? [];
  const loud = (a: number, b: number) => { const s = energy.slice(Math.floor(a * 2), Math.max(Math.floor(a * 2) + 1, Math.ceil(b * 2))); return s.length ? s.reduce((x, y) => x + y, 0) / s.length : 0.5; };
  const near = (list: number[], t: number, d: number) => list.some(x => Math.abs(x - t) <= d);
  const quietEnds = silences.map(s => s.end), quietStarts = silences.map(s => s.start), inSpeech = (t: number) => speech.some(s => t > s.start + 0.25 && t < s.end - 0.25);
  const score = (a: number, b: number): number => {
    const mean = loud(a, b), len = b - a;
    let s = 35 * mean + 15 * Math.min(1.5, loud(a, a + 3) / Math.max(0.05, mean));                                    // lively, and a strong first 3 seconds
    s += near(cuts, a, 0.15) || a < 0.05 ? 8 : 0; s += near(quietEnds, a, 0.35) || near(speech.map(x => x.start), a, 0.35) ? 10 : 0;     // starts on a new shot / sentence
    s += near(cuts, b, 0.15) || b > D - 0.1 ? 5 : 0; s += near(quietStarts, b, 0.4) || near(speech.map(x => x.end), b, 0.4) ? 8 : 0;    // ends cleanly
    s += Math.min(12, (cuts.filter(c => c > a && c < b).length / len) * 30);                                            // pictures that change
    if (speech.length) { s += 12 * Math.min(1, speech.reduce((x, q) => x + Math.max(0, Math.min(b, q.end) - Math.max(a, q.start)), 0) / len); if (inSpeech(a)) s -= 18; if (inSpeech(b)) s -= 14; }
    if (!fixed) s -= Math.abs(len - Math.min(max, Math.max(min, 28))) * 0.25;
    return s;
  };
  // possible starts and ends
  const uniq = (a: number[]) => [...new Set(a.map(r3))].filter(t => t >= 0 && t <= D).sort((x, y) => x - y);
  const stepS = Math.max(1, Math.round(D / 240)), grid = Array.from({ length: Math.floor(D / stepS) + 1 }, (_, i) => i * stepS);
  let starts = uniq([0, ...cuts, ...quietEnds.map(t => Math.max(0, t - 0.1)), ...speech.map(s => Math.max(0, s.start - 0.1)), ...grid]);
  if (starts.length > 500) starts = starts.filter((_, i) => i % Math.ceil(starts.length / 500) === 0);
  const ends = uniq([D, ...cuts, ...quietStarts.map(t => t + 0.1), ...speech.map(s => s.end + 0.1)]);
  const cands: PlannedSpan[] = [];
  for (const a of starts) {
    if (fixed) { if (a + fixed <= D + 0.02) cands.push({ start: a, end: r3(Math.min(D, a + fixed)), score: 0 }); continue; }
    const opts = uniq([a + min, a + Math.min(max, 28), a + max, ...ends.filter(e => e >= a + min && e <= a + max)]).filter(e => e - a >= min - 0.01 && e - a <= max + 0.01);
    for (const e of opts.length > 14 ? opts.filter((_, i) => i % Math.ceil(opts.length / 14) === 0) : opts) cands.push({ start: a, end: e, score: 0 });
  }
  for (const c of cands) c.score = Math.round(score(c.start, c.end) * 10) / 10;

  // the AI's moments first (made to fit the wanted length), then the best mix for the rest
  const chosen: PlannedSpan[] = [], free = (a: number, b: number) => chosen.every(c => b <= c.start + 0.001 || a >= c.end - 0.001);
  for (const k of p.picks ?? []) {
    if (chosen.length >= want || !(k.end > k.start) || k.start < 0 || k.start >= D) continue;
    const len = fixed ?? Math.min(max, Math.max(min, k.end - k.start)), a = Math.max(0, Math.min(k.start, D - len)), b = Math.min(D, a + len);
    if (b - a >= Math.min(min, D) - 0.05 && free(a, b)) chosen.push({ start: r3(a), end: r3(b), score: 100 - chosen.length });
  }
  const rest = pickBest(cands.filter(c => free(c.start, c.end)), want - chosen.length);
  const spans = [...chosen, ...rest].sort((a, b) => a.start - b.start);
  return { spans, note: spans.length < p.count ? `The video is ${D.toFixed(0)} s long, so ${spans.length === 1 ? "1 clip fits" : `${spans.length} clips fit`}, not ${p.count}.` : null };
}

/** Largest number of non-overlapping spans up to `n`, and among those the highest total score (weighted interval scheduling). */
export function pickBest(c: PlannedSpan[], n: number): PlannedSpan[] {
  if (n <= 0 || !c.length) return [];
  const s = [...c].sort((a, b) => a.end - b.end || a.start - b.start), N = s.length;
  const prev = s.map(x => { let lo = 0, hi = N; while (lo < hi) { const m = (lo + hi) >> 1; if (s[m].end <= x.start + 0.001) lo = m + 1; else hi = m; } return lo; });   // how many end before x starts
  let row = new Float64Array(N + 1);
  const take: Uint8Array[] = [];
  let k = 0;
  for (; k < n; k++) {
    const next = new Float64Array(N + 1).fill(-Infinity), t = new Uint8Array(N + 1);
    for (let i = 1; i <= N; i++) { const w = row[prev[i - 1]] + s[i - 1].score + 1000; if (w > next[i - 1]) { next[i] = w; t[i] = 1; } else next[i] = next[i - 1]; }
    if (next[N] === -Infinity) break;
    take.push(t); row = next;
  }
  const out: PlannedSpan[] = [];
  for (let j = k - 1, i = N; j >= 0; j--) { while (!take[j][i]) i--; out.push(s[i - 1]); i = prev[i - 1]; }
  return out.reverse();
}

/** The parts of a clip that stay when long pauses are cut out. A video that is mostly quiet is left as it is (it is not a talking video). */
export function tighten(span: Span, silences: Span[], minPause = 0.7): Span[] {
  const quiet = silences.map(s => ({ start: Math.max(span.start, s.start), end: Math.min(span.end, s.end) })).filter(s => s.end - s.start >= minPause);
  const total = quiet.reduce((a, s) => a + s.end - s.start, 0);
  if (!quiet.length || total > (span.end - span.start) * 0.5) return [{ ...span }];
  const out: Span[] = [];
  let at = span.start;
  for (const q of quiet) { const end = q.start + 0.15; if (end - at > 0.4) out.push({ start: r3(at), end: r3(end) }); at = Math.max(at, q.end - 0.15); }
  if (span.end - at > 0.4) out.push({ start: r3(at), end: r3(span.end) });
  return out.length ? out : [{ ...span }];
}
