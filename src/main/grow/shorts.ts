// Auto Shorts: finds the best moments of a full video (the choruses of a song, or the loudest / busiest parts
// of any video) and cuts 15-60 s portrait clips with captions, ready for Shorts, Reels and TikTok.
import fs from "node:fs";
import path from "node:path";
import type { ShortMoment } from "../../shared/grow";
import type { AudioAnalysis, LyricLine, MusicRenderSettings } from "../../shared/music";
import { DEFAULT_RENDER } from "../../shared/music";
import { decodeAudio, ffmpeg, filterPath, steady } from "../music/ffmpeg";
import { buildAss } from "../music/render";
import { HD, facts, firstSteps, hdEnd, hdScale, hold, probe } from "../editor/media";

/** Loudness per half second (0..1), the "energy" of any video's sound. */
export async function energyCurve(file: string, step = 0.5): Promise<number[]> {
  const rate = 8000;
  const pcm = await decodeAudio(file, rate).catch(() => new Float32Array());
  const n = Math.floor(rate * step), out: number[] = [];
  for (let i = 0; i + n <= pcm.length; i += n) { let s = 0; for (let j = i; j < i + n; j++) s += pcm[j] * pcm[j]; out.push(Math.sqrt(s / n)); }
  const max = Math.max(1e-9, ...out);
  return out.map(x => x / max);
}

export interface MomentInput {
  duration: number;
  lyrics?: LyricLine[];
  analysis?: AudioAnalysis;
  energy?: number[];            // per 0.5 s, when there are no lyrics
  count: number;
  minSec: number;               // 15-60
  maxSec: number;
}

const overlap = (a: ShortMoment, b: ShortMoment) => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start)) / Math.min(a.end - a.start, b.end - b.start);

export function findMoments(m: MomentInput): ShortMoment[] {
  const min = Math.min(60, Math.max(10, m.minSec)), max = Math.min(90, Math.max(min, m.maxSec));
  const dur = m.duration;
  const cands: ShortMoment[] = [];
  const clamp = (start: number, end: number): [number, number] => {
    start = Math.max(0, start); end = Math.min(dur, end);
    if (end - start < min) { end = Math.min(dur, start + min); start = Math.max(0, end - min); }
    if (end - start > max) end = start + max;
    return [Math.round(start * 100) / 100, Math.round(end * 100) / 100];
  };
  const bar = m.analysis ? (4 * 60) / (m.analysis.bpm || 120) : 2;
  const snap = (t: number) => (m.analysis?.downbeats.length ? [...m.analysis.downbeats].reverse().find(d => d <= t + 0.01) ?? t : t);
  const energyAt = (a: number, b: number) => {
    if (m.energy?.length) { const s = m.energy.slice(Math.floor(a * 2), Math.ceil(b * 2)); return s.length ? s.reduce((x, y) => x + y, 0) / s.length : 0.5; }
    if (m.analysis) { const i = m.analysis.beats.map((t, k) => [t, k] as const).filter(([t]) => t >= a && t < b).map(([, k]) => m.analysis!.energy[k] ?? 0); return i.length ? i.reduce((x, y) => x + y, 0) / i.length : 0.5; }
    return 0.5;
  };
  const lines = [...(m.lyrics ?? [])].sort((a, b) => a.start - b.start);
  if (lines.length) {
    // blocks of the same section (chorus 1, verse 1, …)
    const blocks: { section: string; start: number; end: number; first: string }[] = [];
    for (const l of lines) {
      const last = blocks[blocks.length - 1];
      if (last && last.section === l.section && l.start - last.end < 4) last.end = l.end;
      else blocks.push({ section: l.section, start: l.start, end: l.end, first: l.text });
    }
    let chorusN = 0;
    blocks.forEach((b, i) => {
      const isChorus = b.section === "chorus";
      if (isChorus) chorusN++;
      const lead = isChorus ? bar : 0.4;
      // a chorus with the lines just before it (pre-chorus build-up) is the classic hook clip
      const prev = blocks[i - 1];
      const from = isChorus && prev && prev.section === "pre-chorus" && b.end - prev.start <= max ? prev.start : b.start - lead;
      const [s, e] = clamp(snap(from), b.end + bar * 0.5);
      const score = (isChorus ? 70 : b.section === "bridge" ? 45 : 35) + 30 * energyAt(s, e) - (isChorus ? (chorusN - 1) * 6 : 0);
      cands.push({ start: s, end: e, score: Math.round(score), label: isChorus ? `Chorus ${chorusN}` : `${b.section[0].toUpperCase()}${b.section.slice(1)}: "${b.first.slice(0, 30)}"` });
    });
  } else {
    const len = Math.min(max, Math.max(min, 30)), stepS = 2;
    for (let t = 0; t + len <= dur + 0.01; t += stepS) cands.push({ start: t, end: Math.min(dur, t + len), score: Math.round(100 * energyAt(t, t + len)), label: `${fmt(t)}–${fmt(t + len)}` });
    if (!cands.length) { const [s, e] = clamp(0, dur); cands.push({ start: s, end: e, score: 50, label: "Whole video" }); }
  }
  const picked: ShortMoment[] = [];
  for (const c of cands.sort((a, b) => b.score - a.score)) {
    if (picked.length >= m.count) break;
    if (picked.every(p => overlap(p, c) < 0.25)) picked.push(c);
  }
  return picked.sort((a, b) => a.start - b.start);
}
const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

export interface ShortInput {
  video: string;
  start: number; end: number;
  out: string;
  fontsDir: string;
  lyrics?: LyricLine[];         // timed to the source video
  render?: Partial<MusicRenderSettings>;
  hookText?: string;            // big text in the first 2.5 s
  handle?: string;
  mode?: "auto" | "crop" | "blur";
  signal?: AbortSignal;
}


/** One 1080x1920 clip. A landscape source is cropped to the middle ("crop") or fitted over a blurred copy ("blur"). */
export async function cutShort(s: ShortInput): Promise<string> {
  const v = await probe(s.video), know = await facts(s.video);
  const len = Math.max(1, Math.min(s.end, v.duration) - s.start);
  const W = 1080, H = 1920, fps = 30;
  const portrait = v.height > v.width * 1.3;
  const mode = s.mode === "auto" || !s.mode ? (portrait ? "crop" : "blur") : s.mode;
  const ready = `${hdScale(know)},setsar=1,format=yuv420p,${HD}`, full = `scale=${W}:${H}:force_original_aspect_ratio=increase${ready},crop=${W}:${H}`;
  let g = `[0:v]${[...firstSteps(know, W, H), hold(fps, len)].join(",")},` + (mode === "crop" ? full
    : `split[a][b];[a]${full},boxblur=25:2,eq=brightness=-0.08,${HD}[bg];[b]scale=${W}:-2${ready}[fg];[bg][fg]overlay=0:(H-h)/2`);
  g += `,fade=t=in:st=0:d=0.25,fade=t=out:st=${(len - 0.4).toFixed(2)}:d=0.4`;
  const lines = (s.lyrics ?? []).filter(l => l.end > s.start + 0.2 && l.start < s.end - 0.2)
    .map(l => ({ ...l, start: Math.max(0, l.start - s.start), end: Math.min(len, l.end - s.start) }));
  const work = path.join(path.dirname(s.out), "work");
  fs.mkdirSync(work, { recursive: true });
  if (lines.length || s.hookText || s.handle) {
    const r: MusicRenderSettings = { ...DEFAULT_RENDER, ...s.render, aspect: "9:16", height: H, lyricPosition: "lower", showTitle: !!s.hookText, handle: s.handle ?? "" };
    const ass = path.join(work, `${path.basename(s.out, ".mp4")}.ass`);
    fs.writeFileSync(ass, buildAss(lines, r, { title: s.hookText, duration: len }));
    g += `,subtitles=${filterPath(ass)}:fontsdir=${filterPath(s.fontsDir)}`;
  }
  g += `,${hdEnd()}[v]`;
  const audio = v.hasAudio ? ["-map", "0:a:0", "-af", `${steady()},afade=t=in:st=0:d=0.3,afade=t=out:st=${Math.max(0, len - 1).toFixed(2)}:d=1`, "-c:a", "aac", "-b:a", "192k"] : ["-an"];
  fs.mkdirSync(path.dirname(s.out), { recursive: true });
  await ffmpeg(["-ss", s.start.toFixed(3), "-t", len.toFixed(3), "-i", s.video, "-filter_complex", g, "-map", "[v]", ...audio, "-t", len.toFixed(3),
    "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", s.out], { signal: s.signal });
  return s.out;
}
