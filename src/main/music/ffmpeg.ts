// ffmpeg helpers. Uses the ffmpeg bundled with the app (ffmpeg-static), or FAS_FFMPEG / system ffmpeg.
import { spawn } from "node:child_process";
import fs from "node:fs";

let cached: string | null = null;

export function ffmpegPath(): string {
  if (cached) return cached;
  const env = process.env.FAS_FFMPEG;
  if (env && fs.existsSync(env)) return (cached = env);
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    let p = require("ffmpeg-static") as string | null;
    if (p) p = p.replace("app.asar", "app.asar.unpacked");   // packaged app: binary is unpacked
    if (p && fs.existsSync(p)) return (cached = p);
  } catch { /* not installed */ }
  return (cached = "ffmpeg");
}

/**
 * A file path as a quoted filter option, e.g. `subtitles=${filterPath(f)}`. ffmpeg reads the text twice (filter graph, then option),
 * so ":" (as in C:\\) and "'" (as in "Zara's videos") need both levels of escaping.
 */
export const filterPath = (p: string) => `'${p.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'\\''")}'`;

/**
 * Filter that makes sound as loud as the apps want it. When the whole sound is silent and shorter than 3 seconds, ffmpeg's own filter
 * gives broken numbers and the export stops; then the sound simply stays silent. `seconds` = length of the sound (0 = not known).
 */
export const loudness = (seconds: number, target = "I=-14:TP=-1.5:LRA=11") => `loudnorm=${target}${seconds < 3.5 ? ",aeval='if(isnan(val(ch))+isinf(val(ch)),0,val(ch))':c=same" : ""}`;

/** Sound from the first moment on: sound that starts later than the picture, or has holes, stays in its place. */
export const steady = (rate = 48000) => `aresample=${rate}:async=1:first_pts=0`;

export interface RunOpts { signal?: AbortSignal; onProgress?: (sec: number) => void; cwd?: string }

/** Runs ffmpeg; rejects with the last lines of stderr on failure. */
export function ffmpeg(args: string[], opts: RunOpts = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath(), ["-hide_banner", "-y", ...args], { stdio: ["ignore", "ignore", "pipe"], cwd: opts.cwd });
    let err = "";
    p.stderr.on("data", (d: Buffer) => {
      const s = d.toString(); err = (err + s).slice(-4000);
      const m = /time=(\d+):(\d+):(\d+\.\d+)/.exec(s);
      if (m && opts.onProgress) opts.onProgress(+m[1] * 3600 + +m[2] * 60 + +m[3]);
    });
    const onAbort = () => p.kill("SIGKILL");
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    p.on("error", reject);
    p.on("close", code => {
      opts.signal?.removeEventListener("abort", onAbort);
      if (opts.signal?.aborted) reject(new Error("cancelled"));
      else if (code === 0) resolve();
      else reject(new Error(`ffmpeg failed (${code}): ${err.split("\n").filter(Boolean).slice(-4).join(" | ")}`));
    });
  });
}

/** Decodes any audio file to mono float32 PCM at `rate` Hz. */
export function decodeAudio(file: string, rate = 22050): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath(), ["-hide_banner", "-v", "error", "-i", file, "-vn", "-af", steady(rate), "-ac", "1", "-ar", String(rate), "-f", "f32le", "-"],
      { stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = []; let err = "";
    p.stdout.on("data", (d: Buffer) => chunks.push(d));
    p.stderr.on("data", (d: Buffer) => (err += d.toString()));
    p.on("error", reject);
    p.on("close", code => {
      if (code !== 0) return reject(new Error(`Could not read the audio file: ${err.trim().slice(-300)}`));
      const buf = Buffer.concat(chunks);
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength - (buf.byteLength % 4));
      resolve(new Float32Array(ab));
    });
  });
}

/** Duration in seconds of a media file (parsed from ffmpeg's header output). */
export function mediaDuration(file: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath(), ["-hide_banner", "-i", file], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d: Buffer) => (err += d.toString()));
    p.on("error", reject);
    p.on("close", () => {
      const m = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(err);
      if (!m) return reject(new Error(`Could not read the length of ${file}`));
      resolve(+m[1] * 3600 + +m[2] * 60 + +m[3]);
    });
  });
}
