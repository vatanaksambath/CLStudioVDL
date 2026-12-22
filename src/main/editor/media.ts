// Reading media files: length, size, sound, thumbnails, silence and scene-change detection (ffmpeg only).
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { ffmpeg, ffmpegPath } from "../music/ffmpeg";
import type { MediaItem, MediaKind } from "../../shared/editor";
import { uid } from "./timeline";

const IMG = /\.(png|jpe?g|webp|bmp|gif)$/i, AUD = /\.(mp3|wav|m4a|aac|flac|ogg|opus)$/i;

function stderrOf(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath(), ["-hide_banner", ...args], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d: Buffer) => (err += d.toString()));
    p.on("error", reject);
    p.on("close", () => resolve(err));
  });
}

export async function probe(file: string): Promise<MediaItem> {
  if (!fs.existsSync(file)) throw new Error(`File not found: ${file}`);
  const info = await stderrOf(["-i", file]);
  const dur = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(info);
  const v = /Stream #[^\n]*Video:[^\n]*?(\d{2,5})x(\d{2,5})[^\n]*/.exec(info);
  const fps = v ? Number((/([\d.]+) fps/.exec(v[0]) ?? /([\d.]+) tbr/.exec(v[0]) ?? [])[1] ?? 30) : 0;
  const hasAudio = /Stream #[^\n]*Audio:/.test(info);
  let kind: MediaKind = IMG.test(file) ? "image" : AUD.test(file) ? "audio" : v ? "video" : hasAudio ? "audio" : "video";
  if (kind === "video" && !v) throw new Error(`Cannot read ${path.basename(file)} (not a video, picture or sound file?)`);
  if (kind === "video" && /attached pic|mjpeg.*\(attached/.test(info) && hasAudio) kind = "audio";   // mp3 with cover art
  let width = v ? Number(v[1]) : 0, height = v ? Number(v[2]) : 0;
  if (/rotate\s*:\s*-?90|displaymatrix: rotation of -?90/.test(info)) [width, height] = [height, width];
  const duration = kind === "image" ? 0 : dur ? +dur[1] * 3600 + +dur[2] * 60 + +dur[3] : 0;
  if (kind !== "image" && !duration) throw new Error(`Cannot read the length of ${path.basename(file)}`);
  return { id: uid("m"), path: file, name: path.basename(file), kind, duration, width, height, fps: Math.round(fps * 100) / 100 || 30, hasAudio: kind === "image" ? false : hasAudio };
}

/** JPEG frame at time t (seconds), `w` pixels wide. */
export async function thumbnail(m: MediaItem, t: number, out: string, w = 320): Promise<string> {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const args = m.kind === "image" ? ["-i", m.path] : ["-ss", Math.max(0, Math.min(t, m.duration - 0.05)).toFixed(3), "-i", m.path];
  await ffmpeg([...args, "-frames:v", "1", "-vf", `scale=${w}:-2`, "-q:v", "4", out]);
  return out;
}

/** Quiet parts of the sound (seconds in the source file). */
export async function detectSilence(file: string, minSec = 0.6, noiseDb = -35): Promise<{ start: number; end: number }[]> {
  const log = await stderrOf(["-i", file, "-vn", "-af", `silencedetect=n=${noiseDb}dB:d=${minSec}`, "-f", "null", "-"]);
  const out: { start: number; end: number }[] = [];
  let s: number | null = null;
  for (const line of log.split("\n")) {
    const a = /silence_start: (-?[\d.]+)/.exec(line); if (a) s = Math.max(0, +a[1]);
    const b = /silence_end: ([\d.]+)/.exec(line); if (b && s !== null) { out.push({ start: round(s), end: round(+b[1]) }); s = null; }
  }
  if (s !== null) { const d = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(log); if (d) out.push({ start: round(s), end: round(+d[1] * 3600 + +d[2] * 60 + +d[3]) }); }
  return out;
}

/** Times where the picture changes a lot (shot changes) in a video. */
export async function detectScenes(file: string, threshold = 0.3): Promise<number[]> {
  const log = await stderrOf(["-i", file, "-an", "-vf", `scale=160:-2,select='gt(scene,${threshold})',showinfo`, "-f", "null", "-"]);
  return [...log.matchAll(/pts_time:([\d.]+)/g)].map(m => round(+m[1]));
}

const round = (x: number) => Math.round(x * 1000) / 1000;
