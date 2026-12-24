// Small copies of files that a player in the app window cannot show: HEVC videos (iPhone, Douyin) on a PC without HEVC, ProRes,
// Dolby sound, Apple Lossless. Only the players use the copies: every export reads the original file.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { PlayerProblem, PreviewProgress } from "../shared/types";
import { HD, facts, firstSteps, hdScale, type Facts } from "./editor/media";
import { ffmpeg, steady } from "./music/ffmpeg";

/** What the app window always plays. HEVC pictures are not in the list: that depends on the PC, and the player says so itself. */
const PICTURES = /^(h264|vp8|vp9|av1)$/, SOUNDS = /^(aac|mp3|opus|vorbis|flac|pcm_\w+)$/;
/** Names that people know. */
const NAMES: Record<string, string> = {
  hevc: "HEVC", prores: "ProRes", dnxhd: "DNxHD", mpeg4: "MPEG-4", mpeg2video: "MPEG-2", mjpeg: "Motion JPEG", ac3: "Dolby", eac3: "Dolby", truehd: "Dolby", dts: "DTS", alac: "Apple Lossless",
};
const SIZE = 960, FPS = 30, KEEP_MS = 14 * 86_400_000, KEEP_BYTES = 3e9;
const isVideo = (f: Facts) => f.width > 0 && !f.still && !f.cover;

interface Job { target: string; done: Promise<string>; run: () => Promise<void> }
type Lane = "now" | "later";

export class PreviewCopies {
  private jobs = new Map<string, Job>();                                          // waiting or running, by the file they make
  private lanes: Record<Lane, Job[]> = { now: [], later: [] };                    // now = a player waits for it
  private busy: Record<Lane, boolean> = { now: false, later: false };
  private bad = new Set<string>();                                                // kinds of pictures that did not work in this window
  private stopped = new AbortController();
  constructor(private dir: string, private emit: (p: PreviewProgress) => void = () => undefined, private log: (m: string) => void = () => undefined) {}

  /** The file that a player shall use in place of `file`. null = nothing to repair (a sound file has no picture, a silent video has no sound). */
  async get(file: string, problem: PlayerProblem): Promise<string | null> {
    const f = await facts(file), video = isVideo(f);
    if (f.still || (!video && !f.sound) || (problem === "no-picture" && !video) || (problem === "no-sound" && (!f.sound || SOUNDS.test(f.soundCodec)))) return null;
    if (problem !== "no-sound" && video && !PICTURES.test(f.codec)) this.bad.add(f.codec);
    return this.copy(file, f, "now", problem !== "no-sound" && video);
  }

  /** The other files of a project: copies of the kinds that do not work here are made in the background, before somebody waits for them. */
  async more(files: string[]): Promise<void> {
    for (const file of files) {
      const f = await facts(file).catch(() => null);
      if (!f || f.still) continue;
      const picture = isVideo(f) && this.bad.has(f.codec);
      if (picture || (f.sound && !SOUNDS.test(f.soundCodec))) void this.copy(file, f, "later", picture).catch(() => undefined);
    }
  }

  private copy(file: string, f: Facts, lane: Lane, picture: boolean): Promise<string> {
    const s = fs.statSync(file), id = crypto.createHash("sha1").update(`${file.replace(/\\/g, "/")}|${s.size}|${s.mtimeMs}`).digest("hex").slice(0, 20);
    const target = path.join(this.dir, `${id}.${isVideo(f) ? "mp4" : "m4a"}`);
    if (fs.existsSync(target)) { const now = new Date(); try { fs.utimesSync(target, now, now); } catch { /* only its age */ } return Promise.resolve(target); }
    let job = this.jobs.get(target);
    if (!job) {
      let ok!: (file: string) => void, no!: (e: Error) => void;
      const done = new Promise<string>((a, b) => { ok = a; no = b; }), name = NAMES[picture ? f.codec : f.soundCodec] ?? "";
      const say = (pct: number, more: Partial<PreviewProgress> = {}) => this.emit({ file, kind: picture ? "picture" : "sound", name, pct, ...more });
      job = { target, done, run: () => this.make(file, f, target, say).finally(() => this.jobs.delete(target)).then(() => { say(100, { copy: target }); ok(target); }, (e: Error) => { say(0, { failed: true }); no(e); }) };
      this.jobs.set(target, job); this.lanes[lane].push(job); say(0);
    } else if (lane === "now" && this.lanes.later.includes(job)) {                 // it was waiting for later, now somebody looks at it
      this.lanes.later.splice(this.lanes.later.indexOf(job), 1); this.lanes.now.push(job);
    }
    void this.work(lane);
    return job.done;
  }
  /** One copy at a time in each lane; the newest wish of a player first. */
  private async work(lane: Lane): Promise<void> {
    if (this.busy[lane]) return;
    this.busy[lane] = true;
    for (let j; (j = lane === "now" ? this.lanes.now.pop() : this.lanes.later.shift()); ) await j.run();
    this.busy[lane] = false;
  }

  private async make(file: string, f: Facts, target: string, say: (pct: number) => void): Promise<void> {
    const part = target.replace(/(\.\w+)$/, ".part$1"), w = f.width * f.pixel, k = Math.min(1, SIZE / Math.max(w, f.height)), even = (x: number) => Math.max(2, Math.round((x * k) / 2) * 2);
    // the same times as in the original: both start at 0, also when the picture or the sound comes later. Many key pictures: jumping is fast.
    const picture = isVideo(f) ? ["-map", "0:v:0", "-vf", [`fps=${Math.min(FPS, f.fps)}:start_time=0`, ...firstSteps(f, even(w), even(f.height)), `scale=${even(w)}:${even(f.height)}${hdScale(f)}`, "setsar=1,format=yuv420p", HD].join(","),
      "-c:v", "libx264", "-preset", "ultrafast", "-crf", "26", "-g", "15"] : ["-vn"];
    const sound = f.sound ? ["-map", "0:a:0", "-af", steady(), "-c:a", "aac", "-b:a", "128k", "-ac", "2"] : [];
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      await ffmpeg(["-i", file, ...picture, ...sound, "-map_metadata", "-1", "-movflags", "+faststart", part],
        { signal: this.stopped.signal, low: true, onProgress: s => say(Math.min(99, Math.max(0, Math.round((100 * s) / (f.seconds || s || 1))))) });
      const c = await facts(part);                                                // of a damaged file there can be only one grey picture
      if (isVideo(c) !== isVideo(f) || c.seconds < Math.min(1, f.seconds / 2)) throw new Error("there is nothing to see in the file");
      fs.renameSync(part, target);
    } catch (e) {
      fs.rmSync(part, { force: true });
      const why = (e as Error).message;
      if (!this.stopped.signal.aborted) this.log(`No preview copy of ${file}: ${why}`);
      throw new Error(/no space left|ENOSPC/i.test(why) ? "The disk is full: there is no space for a small preview copy of this file." : "The preview cannot show this file. It may be damaged or not complete.");
    }
  }

  /** At the start of the app: removes copies that nobody used for two weeks, the oldest ones when all together are too big, and half-made ones. */
  clean(now = Date.now()): void {
    let sum = 0;
    const all = (fs.existsSync(this.dir) ? fs.readdirSync(this.dir) : []).filter(n => /^[0-9a-f]{20}(\.part)?\.(mp4|m4a)$/.test(n))
      .map(n => { const file = path.join(this.dir, n), s = fs.statSync(file); return { file, size: s.size, used: s.mtimeMs }; }).sort((a, b) => b.used - a.used);
    for (const c of all) {
      if (/\.part\./.test(c.file) || now - c.used > KEEP_MS || (sum += c.size) > KEEP_BYTES) try { fs.rmSync(c.file); } catch { /* in use: next time */ }
    }
  }
  stop(): void { this.stopped.abort(); this.lanes = { now: [], later: [] }; }
}
