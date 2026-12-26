// Video Editor projects: <output>/Edits/<id>/project.json + thumbs/ + export/.
// Every change goes through apply(), which keeps undo/redo history (in memory, 100 steps).
import fs from "node:fs";
import path from "node:path";
import type { EarModel } from "../../shared/dub";
import type { Settings } from "../../shared/types";
import { projectFormats } from "../../shared/music";
import { heightFor } from "../music/service";
import type { MusicProject } from "../../shared/music";
import { canvasSize, type EditProject, type ExportOptions, type MediaItem } from "../../shared/editor";
import { applyOp, type EditOp } from "./ops";
import { probe, thumbnail, detectSilence, detectScenes } from "./media";
import { renderEdit, mixdownAudio, exportHeight } from "./render";
import { hearOrOwn } from "../ai/free";
import { transcribeWithGemini, captionsFromSegments, type CaptionStyle } from "./captions";
import * as T from "./timeline";
import { ffmpeg, steady } from "../music/ffmpeg";

export interface EditorDeps {
  settings(): Settings;
  keys(): { geminiKey?: string; claudeKey?: string };
  fontsDir: string;
  log(msg: string, level?: "info" | "warn" | "error"): void;
  emit(channel: string, data: unknown): void;
  /** Hears a sound on this computer, for captions without a key. */
  hear?(file: string, seconds: number, language: string | undefined, o: { signal?: AbortSignal; onStage(stage: string, share: number): void }): Promise<{ start: number; end: number; text: string }[]>;
}

const slug = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 40) || "edit";

export class EditorService {
  private undo = new Map<string, string[]>();
  private redo = new Map<string, string[]>();
  private running = new Map<string, AbortController>();
  private held = new Set<string>();
  constructor(private d: EditorDeps) {}

  /** Claude works on its own copy of an edit. Until that copy is saved no other change is taken: it would be lost. */
  hold(id: string, on: boolean): void { if (on) this.held.add(id); else this.held.delete(id); }
  private free(id: string): void { if (this.held.has(id)) throw new Error("Claude is working on this edit. Wait until it is done, or press Stop."); }

  root(): string { return path.join(this.d.settings().outputDir, "Edits"); }

  list(): { id: string; name: string; updatedAt: number; duration: number; clips: number }[] {
    if (!fs.existsSync(this.root())) return [];
    return fs.readdirSync(this.root()).flatMap(id => {
      try { const p = this.get(id); return [{ id, name: p.name, updatedAt: p.updatedAt, duration: T.duration(p), clips: p.clips.length }]; } catch { return []; }
    }).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** Is this file on the timeline or in the media list of a project? */
  uses(file: string): boolean { const f = path.resolve(file); return this.list().some(p => { try { return this.get(p.id).media.some(m => path.resolve(m.path) === f); } catch { return false; } }); }

  get(id: string): EditProject {
    const p = JSON.parse(fs.readFileSync(path.join(this.root(), id, "project.json"), "utf8")) as EditProject;
    p.dir = path.join(this.root(), id);
    return p;
  }

  private write(p: EditProject): EditProject {
    p.updatedAt = Date.now();
    fs.mkdirSync(p.dir, { recursive: true });
    const tmp = path.join(p.dir, "project.json.tmp");
    fs.writeFileSync(tmp, JSON.stringify(p, null, 1));
    fs.renameSync(tmp, path.join(p.dir, "project.json"));
    this.d.emit("editor:project", { ...p, canUndo: !!this.undo.get(p.id)?.length, canRedo: !!this.redo.get(p.id)?.length, duration: T.duration(p) });
    return p;
  }

  create(name = "New edit", aspect: EditProject["canvas"]["aspect"] = "9:16"): EditProject {
    const stamp = new Date().toISOString().slice(0, 10);
    let id = `${stamp}_${slug(name)}`;
    for (let i = 2; fs.existsSync(path.join(this.root(), id)); i++) id = `${stamp}_${slug(name)}-${i}`;
    return this.write({
      id, name, dir: path.join(this.root(), id), createdAt: Date.now(), updatedAt: Date.now(),
      canvas: { aspect, height: aspect === "16:9" ? 1080 : 1920, fps: 30, background: "#000000" },
      media: [], clips: [], texts: [], audio: [], master: { volume: 1, normalize: true, clipAudio: 1 },
    });
  }

  rename(id: string, name: string): EditProject { this.free(id); const p = this.get(id); p.name = name.trim() || p.name; return this.write(p); }
  remove(id: string): void { this.free(id); fs.rmSync(path.join(this.root(), id), { recursive: true, force: true }); this.undo.delete(id); this.redo.delete(id); }

  /** Runs operations as ONE undo step. If any fails, nothing is changed. */
  apply(id: string, ops: EditOp[]): { project: EditProject; results: string[] } {
    this.free(id);
    const p = this.get(id);
    const before = JSON.stringify(p);
    const results = ops.map(op => applyOp(p, op));         // throws -> nothing saved
    this.pushUndo(id, before);
    return { project: this.write(p), results };
  }

  private pushUndo(id: string, snap: string) {
    const u = this.undo.get(id) ?? [];
    u.push(snap); if (u.length > 100) u.shift();
    this.undo.set(id, u); this.redo.set(id, []);
  }

  /** Saves a whole project (e.g. after the assistant's turn) as one undo step. */
  replace(id: string, next: EditProject, before: string): EditProject { this.pushUndo(id, before); return this.write(next); }

  undoStep(id: string): EditProject {
    this.free(id);
    const u = this.undo.get(id); if (!u?.length) throw new Error("Nothing to undo.");
    const cur = this.get(id);
    (this.redo.get(id) ?? this.redo.set(id, []).get(id)!).push(JSON.stringify(cur));
    return this.write({ ...(JSON.parse(u.pop()!) as EditProject), dir: cur.dir });
  }
  redoStep(id: string): EditProject {
    this.free(id);
    const r = this.redo.get(id); if (!r?.length) throw new Error("Nothing to redo.");
    const cur = this.get(id);
    (this.undo.get(id) ?? this.undo.set(id, []).get(id)!).push(JSON.stringify(cur));
    return this.write({ ...(JSON.parse(r.pop()!) as EditProject), dir: cur.dir });
  }

  // ------------------------------------------------------------ media
  /** Adds files. `problems` names the files that cannot be used; when none can be used, nothing changes and the error says why. */
  async importMedia(id: string, files: string[], addToTimeline = true): Promise<EditProject & { problems: string[] }> {
    this.free(id);
    const { dir } = this.get(id), found: MediaItem[] = [], problems: string[] = [];
    const failed = (f: string, e: unknown) => { const why = (e as Error).message, name = path.basename(f); problems.push(why.includes(name) ? why : `${name}: ${why}`); };
    for (const f of files) {
      try { const m = await probe(f); await this.thumb({ dir }, m).catch(() => undefined); found.push(m); } catch (e) { failed(f, e); }
    }
    this.free(id);
    const p = this.get(id), before = JSON.stringify(p), first = !p.media.length;            // read now, not before: big files take time, and the person goes on with the edit
    for (const m of found) {
      p.media.push(m);
      try { if (addToTimeline) { if (m.kind === "audio") T.addAudio(p, m.id, 0, { role: "music", fadeOut: 2 }); else T.addClip(p, m.id); } } catch (e) { failed(m.path, e); }
    }
    if (problems.length) this.d.log(`Could not import: ${problems.join("; ")}`, "warn");
    if (files.length && problems.length === files.length) throw new Error(problems.join(" "));
    if (p.clips.length && p.audio.some(a => a.role === "music")) T.fitMusicToVideo(p);
    // a first video sets the canvas shape
    const firstV = p.media.find(m => m.kind === "video" && m.width);
    if (firstV && first) {
      const r = firstV.width / firstV.height;
      p.canvas.aspect = r > 1.3 ? "16:9" : r < 0.7 ? "9:16" : r < 0.9 ? "4:5" : "1:1";
      p.canvas.height = p.canvas.aspect === "16:9" ? Math.min(1080, firstV.height || 1080) : 1920;
    }
    this.pushUndo(id, before);
    return { ...this.write(p), problems };
  }

  private async thumb(p: Pick<EditProject, "dir">, m: MediaItem): Promise<string | undefined> {
    const out = path.join(p.dir, "thumbs", `${m.id}.jpg`);
    if (fs.existsSync(out)) return out;
    if (m.kind === "audio") {
      fs.mkdirSync(path.dirname(out), { recursive: true });
      await ffmpeg(["-i", m.path, "-filter_complex", `${steady()},aformat=channel_layouts=mono,showwavespic=s=480x80:colors=0x7aa2ff`, "-frames:v", "1", out]);
      return out;
    }
    return thumbnail(m, m.kind === "image" ? 0 : Math.min(1, m.duration / 2), out, 240);
  }

  thumbs(id: string): Record<string, string> {
    const p = this.get(id);
    return Object.fromEntries(p.media.map(m => [m.id, path.join(p.dir, "thumbs", `${m.id}.jpg`)]).filter(([, f]) => fs.existsSync(f)));
  }

  /** Small filmstrip of a clip (for the timeline). */
  async filmstrip(id: string, mediaId: string, n = 6): Promise<string[]> {
    const p = this.get(id), m = T.media(p, mediaId);
    if (m.kind !== "video") return [];
    const out: string[] = [];
    for (let i = 0; i < n; i++) {
      const f = path.join(p.dir, "thumbs", `${m.id}_${i}.jpg`);
      if (!fs.existsSync(f)) await thumbnail(m, (m.duration * (i + 0.5)) / n, f, 120);
      out.push(f);
    }
    return out;
  }

  /** JPEG of the source picture under timeline time t (no text or colour effects). */
  async frameAt(p: EditProject, t: number, w = 480): Promise<string | null> {
    const hit = T.at(p, Math.min(t, T.duration(p) - 0.01));
    if (!hit) return null;
    const m = T.media(p, hit.placed.clip.mediaId);
    const f = path.join(p.dir, "frames", `f_${Math.round(t * 1000)}_${w}.jpg`);
    return thumbnail(m, hit.source, f, w);
  }

  // ------------------------------------------------------------ analysis
  /** Silences in the timeline's own sound, as timeline ranges. */
  async silences(id: string, minSec = 0.6, noiseDb = -35): Promise<{ start: number; end: number }[]> {
    return this.silencesOf(this.get(id), minSec, noiseDb);
  }
  async silencesOf(p: EditProject, minSec = 0.6, noiseDb = -35): Promise<{ start: number; end: number }[]> {
    const out: { start: number; end: number }[] = [];
    for (const pl of T.layout(p)) {
      const c = pl.clip, m = T.media(p, c.mediaId);
      if (m.kind !== "video" || !m.hasAudio || c.muted || c.reverse) continue;
      for (const s of await detectSilence(m.path, minSec, noiseDb)) {
        const a = Math.max(s.start, c.in), b = Math.min(s.end, c.out);
        if (b - a < minSec) continue;
        // keep a little air around speech
        const ta = pl.start + (a - c.in) / c.speed + 0.12, tb = pl.start + (b - c.in) / c.speed - 0.12;
        if (tb - ta > 0.2) out.push({ start: round(ta), end: round(tb) });
      }
    }
    return out;
  }

  async sceneCuts(id: string, mediaId: string, threshold = 0.3): Promise<number[]> {
    const p = this.get(id); return detectScenes(T.media(p, mediaId).path, threshold);
  }

  // ------------------------------------------------------------ long tasks
  private async task<T>(id: string, name: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.running.has(id)) throw new Error("This edit is already busy. Wait or press Stop.");
    const ctl = new AbortController();
    this.running.set(id, ctl);
    this.d.emit("editor:progress", { id, stage: name, done: 0, total: 1 });
    try { return await fn(ctl.signal); }
    catch (e) { this.d.log(`${name}: ${(e as Error).message}`, "error"); throw e; }
    finally { this.running.delete(id); this.d.emit("editor:progress", { id, stage: "idle", done: 1, total: 1 }); }
  }
  cancel(id: string) { this.running.get(id)?.abort(); }

  /** `moved`: the clips were changed while the AI was listening, so the captions may not fit any more. */
  async autoCaptions(id: string, style: CaptionStyle = "bold-pop", maxWords = 4, language?: string): Promise<{ project: EditProject; count: number; moved: boolean; needs?: EarModel }> {
    this.free(id);
    return this.task(id, "Making captions", async signal => {
      const q = this.get(id), count = await this.captionsFor(q, style, maxWords, language, signal).catch(e => { const ear = (e as { ear?: EarModel }).ear; if (ear) return ear; throw e; });
      if (typeof count === "object") return { project: q, count: 0, moved: false, needs: count };
      this.free(id);
      const p = this.get(id), before = JSON.stringify(p), moved = JSON.stringify(p.clips) !== JSON.stringify(q.clips);        // with all changes that were made in the meantime
      p.texts = [...p.texts.filter(t => t.kind !== "caption"), ...q.texts.filter(t => t.kind === "caption")].sort((a, b) => a.start - b.start);
      return { project: this.replace(id, p, before), count, moved };
    });
  }

  /** Transcribes the timeline's sound and replaces the captions of project `p` (in memory). */
  async captionsFor(p: EditProject, style: CaptionStyle = "bold-pop", maxWords = 4, language?: string, signal?: AbortSignal): Promise<number> {
    const key = this.d.keys().geminiKey;
    if (!key && !this.d.hear) throw new Error("Auto captions use Gemini to listen. Add a Gemini API key in Settings.");
    const mp3 = path.join(p.dir, "captions-audio.mp3");
    const dur = await mixdownAudio(p, mp3, signal);
    const own = this.d.hear && (() => this.d.hear!(mp3, dur, language, { signal, onStage: (stage, share) => this.d.emit("editor:progress", { id: p.id, stage, done: Math.round(share * 100), total: 100 }) }));
    const segs = await (key ? hearOrOwn(() => transcribeWithGemini(mp3, key, this.d.settings().ai.geminiModel, dur, language), own, this.d.log) : own!());
    const items = captionsFromSegments(segs, style, maxWords);
    p.texts = p.texts.filter(t => t.kind !== "caption");
    for (const it of items) T.addText(p, it);
    this.d.log(`Captions: ${items.length} added.`);
    return items.length;
  }

  /** Shows an unsaved working copy in the UI (used while the assistant works). */
  preview(p: EditProject) { this.d.emit("editor:project", { ...p, duration: T.duration(p), canUndo: true, canRedo: false, preview: true }); }

  async export(id: string, opts: ExportOptions): Promise<{ file: string; seconds: number }> {
    return this.task(id, "Exporting", async signal => {
      const p = this.get(id);
      const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 16);
      const [w, h] = canvasSize({ aspect: p.canvas.aspect, height: exportHeight(p, opts) });
      const out = path.join(p.dir, "export", `${slug(p.name)}_${w}x${h}_${stamp}.mp4`);
      const t0 = Date.now();
      const r = await renderEdit({ project: p, out, fontsDir: this.d.fontsDir, opts, signal,
        onProgress: (stage, done, total) => this.d.emit("editor:progress", { id, stage, done, total }) });
      const q = this.get(id); q.lastExport = r.file; this.write(q);
      this.d.log(`✔ Exported ${path.basename(r.file)} (${r.seconds.toFixed(1)} s video in ${((Date.now() - t0) / 1000).toFixed(0)} s).`);
      return { file: r.file, seconds: r.seconds };
    });
  }

  // ------------------------------------------------------------ from a music video project
  /** Opens a Music Video project in the editor: scene clips cut on the beat, the song, and the lyrics as captions. */
  /** A music project as an editor project: one shape (0 = main, 1 = second shape), clips on the beat, lip-synced singing in time. */
  async fromMusic(mp: MusicProject, variant: 0 | 1 = 0): Promise<EditProject> {
    if (!mp.audio || !mp.analysis) throw new Error("This music project has no song yet.");
    const formats = projectFormats(mp);
    if (variant === 1 && formats.length < 2) throw new Error("This music project makes only one video shape.");
    const aspect = formats[variant];
    const p = this.create(`${mp.song?.title ?? "Music video"}${formats.length > 1 ? ` ${aspect}` : ""}`, aspect);
    p.canvas.height = variant === 0 ? mp.render.height : heightFor(aspect, mp.render);
    p.canvas.fps = [24, 25, 30, 48, 50, 60].includes(mp.render.fps) ? mp.render.fps : 30;
    const byScene = new Map<number, { m: MediaItem; lip: boolean }>();
    for (const sc of mp.scenes) {
      const alt = variant === 1 ? sc.alt : undefined;
      const lip = sc.sing ? (alt?.lipsync ?? (alt?.clip ? undefined : sc.lipsync)) : undefined;
      const f = lip ?? (alt?.clip ?? (alt?.image ? undefined : sc.clip)) ?? alt?.image ?? sc.image;
      if (f && fs.existsSync(f)) { const m = await probe(f); p.media.push(m); byScene.set(sc.id, { m, lip: !!lip && f === lip }); await this.thumb(p, m).catch(() => undefined); }
    }
    for (const sh of mp.shots) {
      const got = byScene.get(sh.scene);
      const len = sh.end - sh.start;
      if (!got) continue;
      const { m } = got;
      if (m.kind === "image") { T.addClip(p, m.id, undefined, { in: 0, out: len, zoom: "in", fit: "fill" }); continue; }
      if (got.lip) {
        // lip-synced singing plays at real speed, from the time since the scene started, so the mouth matches the song
        const sc = mp.scenes[sh.scene];
        const start = Math.min(Math.max(0, sh.start - sc.start), Math.max(0, m.duration - 0.1));
        T.addClip(p, m.id, undefined, { in: start, out: Math.min(m.duration, start + len), fit: "fill", muted: true });
        continue;
      }
      const avail = Math.max(0.1, m.duration - (sh.offset % Math.max(0.1, m.duration)));
      const start = sh.offset % Math.max(0.1, m.duration);
      const use = Math.min(avail, len);
      T.addClip(p, m.id, undefined, { in: start, out: start + use, speed: Math.max(0.25, use / len), fit: "fill", muted: true });
    }
    const song = await probe(mp.audio); p.media.push(song); await this.thumb(p, song).catch(() => undefined);
    T.addAudio(p, song.id, 0, { role: "music", fadeOut: mp.render.fadeOutSec || 2 });
    for (const l of mp.lyrics ?? []) T.addText(p, { text: mp.render.uppercase ? l.text.toUpperCase() : l.text, start: l.start, end: l.end, kind: "caption", y: 0.78, anim: "pop" });
    p.master.clipAudio = 0;
    T.fitMusicToVideo(p);
    return this.write(p);
  }
}

const round = (x: number) => Math.round(x * 1000) / 1000;
