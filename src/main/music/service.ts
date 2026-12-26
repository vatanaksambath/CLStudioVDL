// Music Video projects: each project is a folder with project.json + audio + refs/ + images/ + clips/ + render/.
// Every step can be re-run on its own; the project file is saved after every change.
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Aspect, MusicProject, PostItem, Scene, SceneMedia, LyricLine, MusicRenderSettings } from "../../shared/music";
import { projectFormats } from "../../shared/music";
import type { Settings } from "../../shared/types";
import { writeSong, lyricStats, type SongRequest } from "./songwriter";
import { analyzePcm, retempo } from "./beats";
import { decodeAudio, ffmpeg, mediaDuration } from "./ffmpeg";
import { parseLyrics, spreadLyrics, alignWithGemini, fromLrc, toLrc } from "./lyrics";
import { planCuts, buildStoryboard, writeScenePrompts, splitSingScenes } from "./storyboard";
import { generateImage } from "./images";
import { KlingProvider, OmniProvider, FlowProvider, KenBurnsProvider, estimateCost, type FlowLike, type VideoProvider } from "./videoProviders";
import { renderMusicVideo, frameSize } from "./render";
import { FalLipSync, smallClip } from "./lipsync";
import { FacebookClient, buildCaption } from "./facebook";

export interface MusicDeps {
  settings(): Settings;
  keys(): { geminiKey?: string; claudeKey?: string };
  secret(name: "klingAccess" | "klingSecret" | "facebook" | "fal"): string | undefined;
  flow?: () => FlowLike;
  fontsDir: string;
  dataDir: string;                       // where posts.json lives (app userData)
  log(msg: string, level?: "info" | "warn" | "error"): void;
  emit(channel: string, data: unknown): void;
  fbFetch?: typeof fetch;                // tests
  falFetch?: typeof fetch;               // tests
  falBaseUrl?: string;                   // tests
}

/** Which video shape: 0 = main video (render.aspect), 1 = second video (e.g. 16:9 for YouTube). */
export type Variant = 0 | 1;
const EMPTY_MEDIA: SceneMedia = { imageStatus: "todo", clipStatus: "todo" };
export function mediaOf(s: Scene, v: Variant): SceneMedia {
  if (v === 0) return s;
  return s.alt ?? EMPTY_MEDIA;
}
/** Output height for a shape, keeping the short side of the main video (1080p stays 1080p). */
export function heightFor(aspect: Aspect, main: Pick<MusicRenderSettings, "aspect" | "height">): number {
  const [w, h] = frameSize(main);
  const short = Math.min(w, h);
  return aspect === "9:16" ? Math.round((short * 16) / 9 / 2) * 2 : short;
}

export interface Progress { id: string; stage: string; done: number; total: number; message?: string }

const slug = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 40) || "song";

export class MusicService {
  private running = new Map<string, AbortController>();
  constructor(private d: MusicDeps) {}

  root(): string { return path.join(this.d.settings().outputDir, "MusicVideos"); }
  private file(id: string) { return path.join(this.root(), id, "project.json"); }

  // ------------------------------------------------------------ projects
  list(): { id: string; title: string; createdAt: number; hasAudio: boolean; hasVideo: boolean }[] {
    if (!fs.existsSync(this.root())) return [];
    return fs.readdirSync(this.root()).flatMap(id => {
      try {
        const p = this.get(id);
        return [{ id, title: p.song?.title ?? (p.idea.split("\n")[0] || p.idea).slice(0, 60), createdAt: p.createdAt, hasAudio: !!p.audio, hasVideo: !!p.outputs.full }];
      } catch { return []; }
    }).sort((a, b) => b.createdAt - a.createdAt);
  }

  get(id: string): MusicProject {
    const p = JSON.parse(fs.readFileSync(this.file(id), "utf8")) as MusicProject;
    p.dir = path.join(this.root(), id);       // folder may have moved with the output folder
    return p;
  }

  save(p: MusicProject): MusicProject {
    fs.mkdirSync(p.dir, { recursive: true });
    fs.writeFileSync(path.join(p.dir, "project.json"), JSON.stringify(p, null, 2));
    this.d.emit("music:project", p);
    return p;
  }

  create(idea: string): MusicProject {
    const stamp = new Date().toISOString().slice(0, 10);
    let id = `${stamp}_${slug(idea)}`;
    for (let i = 2; fs.existsSync(path.join(this.root(), id)); i++) id = `${stamp}_${slug(idea)}-${i}`;
    const s = this.d.settings();
    const formats = (s.music.formats?.length ? s.music.formats : [s.musicRender.aspect]).slice(0, 2);
    const render = { ...s.musicRender, aspect: formats[0] };
    if (render.aspect !== s.musicRender.aspect) render.height = heightFor(render.aspect, s.musicRender);
    const license = s.grow ? { source: "suno" as const, plan: s.grow.sunoPlan, madeOn: stamp } : undefined;
    return this.save({ id, dir: path.join(this.root(), id), createdAt: Date.now(), idea, scenes: [], shots: [], characterRefs: [], outputs: {}, render, formats, license });
  }

  /** Edits from the UI (song text, render settings, scene prompts). Analysis/outputs are not editable here. */
  patch(id: string, patch: Partial<Pick<MusicProject, "idea" | "song" | "render" | "scenes" | "lyrics" | "formats" | "license" | "brandId">>): MusicProject {
    const p = this.get(id);
    if (patch.formats) {
      const f = patch.formats.filter((a, i, all) => ["9:16", "16:9", "1:1"].includes(a) && all.indexOf(a) === i).slice(0, 2);
      if (!f.length) throw new Error("Choose at least one video shape.");
      if (f[0] !== p.render.aspect) {
        // the main shape changed: swap the media if the old second shape becomes the main one
        const swap = projectFormats(p)[1] === f[0];
        p.scenes = p.scenes.map(s => {
          const main: SceneMedia = { image: s.image, imageStatus: s.imageStatus, imageError: s.imageError, clip: s.clip, clipStatus: s.clipStatus, clipError: s.clipError,
            klingVideoId: s.klingVideoId, lipsync: s.lipsync, lipsyncStatus: s.lipsyncStatus, lipsyncError: s.lipsyncError };
          const next = swap ? (s.alt ?? EMPTY_MEDIA) : EMPTY_MEDIA;
          return { ...s, ...EMPTY_MEDIA, image: undefined, clip: undefined, klingVideoId: undefined, lipsync: undefined, ...next,
            lipsyncStatus: s.sing ? (next.lipsyncStatus ?? "todo") : undefined, alt: swap ? main : undefined };
        });
        p.render = { ...p.render, aspect: f[0], height: heightFor(f[0], p.render) };
        p.outputs = {};
      }
      if (f[1] !== projectFormats(p)[1]) { p.scenes = p.scenes.map(s => ({ ...s, alt: undefined })); p.outputs = { ...p.outputs, alt: undefined }; }
      p.formats = f;
    }
    if (patch.idea !== undefined) p.idea = patch.idea;
    if (patch.license !== undefined) p.license = patch.license ?? undefined;
    if (patch.brandId !== undefined) p.brandId = patch.brandId || undefined;
    if (patch.song) p.song = { ...p.song!, ...patch.song };
    if (patch.render) p.render = { ...p.render, ...patch.render } as MusicRenderSettings;
    if (patch.lyrics) p.lyrics = [...patch.lyrics].sort((a, b) => a.start - b.start);
    if (patch.scenes) {
      const by = new Map(patch.scenes.map(s => [s.id, s]));
      const maxSing = this.d.settings().music.clipSeconds + 0.05;
      p.scenes = p.scenes.map(s => {
        const n = by.get(s.id);
        if (!n) return s;
        // singing can be switched on only for scenes that fit in one clip (re-plan splits longer ones)
        const sing = n.sing === undefined ? s.sing : n.sing && s.end - s.start <= maxSing;
        return { ...s, imagePrompt: n.imagePrompt, motionPrompt: n.motionPrompt, camera: n.camera, sing,
          ...(sing !== s.sing ? { lipsyncStatus: sing ? "todo" as const : undefined, lipsync: sing ? s.lipsync : undefined,
            alt: s.alt ? { ...s.alt, lipsyncStatus: sing ? "todo" as const : undefined, lipsync: sing ? s.alt.lipsync : undefined } : undefined } : {}) };
      });
    }
    return this.save(p);
  }

  remove(id: string): void {
    this.cancel(id);
    fs.rmSync(path.join(this.root(), id), { recursive: true, force: true });
  }

  cancel(id: string): void { this.running.get(id)?.abort(); }

  private async task<T>(id: string, name: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.running.has(id)) throw new Error("This project is already working on something. Wait or press Stop.");
    const ctl = new AbortController();
    this.running.set(id, ctl);
    this.progress({ id, stage: name, done: 0, total: 1 });
    try { return await fn(ctl.signal); }
    catch (e) { this.d.log(`${name}: ${(e as Error).message}`, "error"); throw e; }
    finally { this.running.delete(id); this.progress({ id, stage: "idle", done: 1, total: 1 }); }
  }

  private progress(p: Progress) { this.d.emit("music:progress", p); }

  // ------------------------------------------------------------ 1. song
  async writeSong(id: string, req: Omit<SongRequest, "audience"> & { audience?: string }): Promise<MusicProject> {
    return this.task(id, "Writing the song", async () => {
      const s = this.d.settings();
      this.d.log(`Writing a full song with ${s.ai.provider === "claude" ? s.ai.claudeModel : s.ai.geminiModel}…`);
      const song = await writeSong({ audience: "US / English-speaking", ...req }, s.ai, this.d.keys());
      const p = this.get(id);
      p.song = song; p.idea = req.idea;
      const st = lyricStats(song.lyrics);
      this.d.log(`Song "${song.title}": ${st.sections} sections, ${st.choruses} choruses, ~${st.estMinutes} min.`);
      fs.writeFileSync(path.join(p.dir, "suno_kit.txt"), [
        `TITLE:\n${song.title}`, `STYLE OF MUSIC:\n${song.sunoStyle}`, `EXCLUDE STYLES:\n${song.sunoExclude}`, `LYRICS:\n${song.lyrics}`,
        `CAPTION:\n${song.caption}\n\n${song.hashtags.join(" ")}`, `YOUTUBE TITLE:\n${song.youtubeTitle}`, `YOUTUBE DESCRIPTION:\n${song.youtubeDescription}`,
      ].join("\n\n----------------\n\n"));
      return this.save(p);
    });
  }

  // ------------------------------------------------------------ 2. audio
  async importAudio(id: string, file: string): Promise<MusicProject> {
    return this.task(id, "Reading the song", async () => {
      const p = this.get(id);
      const ext = path.extname(file).toLowerCase() || ".mp3";
      const dest = path.join(p.dir, `song${ext}`);
      if (path.resolve(file) !== path.resolve(dest)) fs.copyFileSync(file, dest);
      const pcm = await decodeAudio(dest, 22050);
      if (pcm.length < 22050 * 5) throw new Error("This audio is shorter than 5 seconds.");
      p.audio = dest;
      p.analysis = analyzePcm(pcm, 22050);
      const mins = p.analysis.duration / 60;
      this.d.log(`Song loaded: ${Math.floor(mins)}:${String(Math.round((mins % 1) * 60)).padStart(2, "0")} min, ${p.analysis.bpm} BPM, ${p.analysis.beats.length} beats.`);
      if (p.analysis.duration < 100) this.d.log("This song is under 1:40. If Suno cut it short, use Extend + Get Whole Song for the full version.", "warn");
      if (p.song && !p.lyrics?.length) p.lyrics = spreadLyrics(parseLyrics(p.song.lyrics), p.analysis);
      p.shots = []; p.outputs = {};
      return this.save(p);
    });
  }

  retempo(id: string, factor: 0.5 | 2): MusicProject {
    const p = this.get(id);
    if (!p.analysis) throw new Error("Load the song first.");
    p.analysis = retempo(p.analysis, factor);
    p.shots = [];
    this.d.log(`Tempo set to ${p.analysis.bpm} BPM.`);
    return this.save(p);
  }

  // ------------------------------------------------------------ 3. lyrics timing
  async syncLyrics(id: string, mode: "ai" | "spread", lyricsText?: string): Promise<MusicProject> {
    return this.task(id, "Timing the lyrics", async () => {
      const p = this.get(id);
      if (!p.analysis || !p.audio) throw new Error("Load the song first.");
      const text = lyricsText ?? p.song?.lyrics ?? "";
      const lines = parseLyrics(text);
      if (!lines.length) throw new Error("No lyrics. Paste the lyrics you used in Suno (Suno may have changed some words).");
      if (mode === "ai") {
        const key = this.d.keys().geminiKey;
        if (!key) throw new Error("Auto-timing listens to the song with Gemini: add your Gemini API key in Settings → Connections. Without a key: press \"Spread evenly\", then play the song and tap Space at the start of every line.");
        this.d.log("Gemini is listening to the song to time each line…");
        p.lyrics = await alignWithGemini(p.audio, lines, key, this.d.settings().ai.geminiModel, p.analysis.duration);
      } else {
        p.lyrics = spreadLyrics(lines, p.analysis);
      }
      if (lyricsText && p.song) p.song = { ...p.song, lyrics: lyricsText };
      this.d.log(`${p.lyrics.length} lyric lines timed. Check them in the editor (tap Space on each line to fix).`);
      return this.save(p);
    });
  }

  setLyrics(id: string, lines: LyricLine[]): MusicProject { return this.patch(id, { lyrics: lines }); }

  importLrc(id: string, file: string): MusicProject {
    const p = this.get(id);
    p.lyrics = fromLrc(fs.readFileSync(file, "utf8"), parseLyrics(p.song?.lyrics ?? ""), p.analysis?.duration);
    return this.save(p);
  }

  exportLrc(id: string): string {
    const p = this.get(id);
    const f = path.join(p.dir, "lyrics.lrc");
    fs.writeFileSync(f, toLrc(p.lyrics ?? []));
    return f;
  }

  // ------------------------------------------------------------ 4. character + storyboard
  addRefs(id: string, files: string[]): MusicProject {
    const p = this.get(id);
    const dir = path.join(p.dir, "refs"); fs.mkdirSync(dir, { recursive: true });
    for (const f of files) {
      const dest = path.join(dir, path.basename(f));
      fs.copyFileSync(f, dest);
      if (!p.characterRefs.includes(dest)) p.characterRefs.push(dest);
    }
    return this.save(p);
  }

  removeRef(id: string, file: string): MusicProject {
    const p = this.get(id);
    p.characterRefs = p.characterRefs.filter(f => f !== file);
    return this.save(p);
  }

  async planStoryboard(id: string, useAi = true): Promise<MusicProject> {
    return this.task(id, "Planning scenes", () => this.doPlan(id, useAi));
  }

  private async doPlan(id: string, useAi: boolean): Promise<MusicProject> {
    {
      const p = this.get(id);
      if (!p.analysis) throw new Error("Load the song first.");
      const g = this.d.settings().music;
      const cuts = planCuts(p.analysis, p.lyrics ?? [], p.render);
      const { scenes, shots } = buildStoryboard(cuts, p.lyrics ?? [], g.maxScenes, g.clipSeconds);
      const dna = p.song?.character.dna ?? "";
      let filled: Scene[] = scenes.map(s => ({ ...s,
        imagePrompt: `${s.section === "chorus" ? "Wide cinematic shot" : "Medium shot"}. ${dna}. ${p.song?.visualConcept ?? ""}. Moment: ${s.lyric || "instrumental mood"}.`,
        motionPrompt: "Slow cinematic camera push-in, gentle natural movement, soft light changes." }));
      const singing = g.lipSync && this.canLipSync();
      if (g.lipSync && !singing) this.d.log("🎤 Singing close-ups are off: lip-sync needs a fal.ai key (any clip) or Kling keys with Kling as the video maker. Add one in Settings → Connections.", "warn");
      if (useAi && p.song) {
        this.d.log(`Writing prompts for ${scenes.length} scenes…`);
        filled = await writeScenePrompts(p.song, filled, p.render.aspect, g.clipSeconds, dna, this.d.settings().ai, this.d.keys(), singing);
      }
      let finalShots = shots;
      if (filled.some(s => s.sing)) {
        const split = splitSingScenes(filled, shots, g.clipSeconds);
        filled = split.scenes; finalShots = split.shots;
        this.d.log(`🎤 ${filled.filter(s => s.sing).length} singing close-ups will be lip-synced to the song.`);
      }
      // keep pictures/clips already made for scenes that still exist
      const old = new Map(p.scenes.map(s => [s.id, s]));
      p.scenes = filled.map(s => {
        const o = old.get(s.id);
        return o && o.imagePrompt === s.imagePrompt && !s.imageOf && !!o.sing === !!s.sing && o.start === s.start
          ? { ...s, image: o.image, imageStatus: o.imageStatus, clip: o.clip, clipStatus: o.clipStatus, klingVideoId: o.klingVideoId, lipsync: o.lipsync, lipsyncStatus: o.lipsyncStatus, alt: o.alt } : s;
      });
      p.shots = finalShots;
      this.d.log(`${finalShots.length} cuts on the beat, ${p.scenes.length} scenes.`);
      return this.save(p);
    }
  }

  // ------------------------------------------------------------ 5. pictures and clips
  private async pool<T>(items: T[], n: number, signal: AbortSignal, fn: (x: T) => Promise<void>) {
    let i = 0;
    await Promise.all(Array.from({ length: Math.max(1, n) }, async () => {
      while (i < items.length && !signal.aborted) await fn(items[i++]);
    }));
    if (signal.aborted) throw new Error("Stopped.");
  }

  /** Variants (shapes) to work on: one given, or all shapes of the project, main first. */
  private variants(p: MusicProject, v?: Variant): Variant[] {
    const n = projectFormats(p).length;
    return v === undefined ? (n > 1 ? [0, 1] : [0]) as Variant[] : v < n ? [v] : [];
  }

  async generateImages(id: string, sceneIds?: number[], force = false, variant?: Variant): Promise<MusicProject> {
    return this.task(id, "Making pictures", async signal => {
      const key = this.d.keys().geminiKey;
      if (!key) throw new Error("Pictures are made with Gemini (Nano Banana Pro): add your Gemini API key in Settings → Connections. Without a key: press \"Animate all\", then Flow makes every clip from the words. Or use your own pictures.");
      const p0 = this.get(id);
      const formats = projectFormats(p0);
      const jobs = this.variants(p0, variant).flatMap(v => p0.scenes
        .filter(s => s.imageOf === undefined && (sceneIds ? sceneIds.includes(s.id) : true) && (force || sceneIds || mediaOf(s, v).imageStatus !== "done"))
        .map(s => ({ s, v })));
      let done = 0;
      const shareImages = () => {
        const p = this.get(id);
        let changed = false;
        p.scenes = p.scenes.map(s => {
          if (s.imageOf === undefined) return s;
          const src = p.scenes[s.imageOf];
          if (!src) return s;
          let next = s;
          for (const v of this.variants(p)) {
            const a = mediaOf(src, v), b = mediaOf(next, v);
            if (!a.image || a.image === b.image) continue;
            changed = true;
            const m: SceneMedia = { ...b, image: a.image, imageStatus: a.imageStatus, clip: undefined, clipStatus: "todo", klingVideoId: undefined, lipsync: undefined, lipsyncStatus: s.sing ? "todo" : undefined };
            next = v === 0 ? { ...next, ...m } : { ...next, alt: m };
          }
          return next;
        });
        if (changed) this.save(p);
      };
      // main shape first, so the second shape can use the main picture as its reference
      for (const v of [0, 1] as Variant[]) {
        const todo = jobs.filter(j => j.v === v);
        if (!todo.length) continue;
        const tag = v === 1 ? `_${formats[1].replace(":", "x")}` : "";
        await this.pool(todo, this.d.settings().music.concurrency, signal, async ({ s: sc }) => {
          this.markMedia(id, sc.id, v, { imageStatus: "working", imageError: undefined });
          try {
            const p = this.get(id);
            const out = path.join(p.dir, "images", `scene_${String(sc.id + 1).padStart(2, "0")}${tag}_${Date.now() % 100000}.png`);
            await generateImage({ apiKey: key, model: this.d.settings().music.imageModel, prompt: p.scenes[sc.id].imagePrompt, refs: p.characterRefs, aspect: formats[v], out, signal,
              sceneRef: v === 1 ? p.scenes[sc.id].image : undefined });
            // a new picture means the old clip no longer matches
            this.markMedia(id, sc.id, v, { image: out, imageStatus: "done", clip: undefined, clipStatus: "todo", klingVideoId: undefined, lipsync: undefined, lipsyncStatus: sc.sing ? "todo" : undefined });
          } catch (e) {
            this.markMedia(id, sc.id, v, { imageStatus: "failed", imageError: (e as Error).message });
            this.d.log(`Scene ${sc.id + 1}${v ? ` (${formats[1]})` : ""} picture: ${(e as Error).message}`, "warn");
          }
          this.progress({ id, stage: `Making pictures${v ? ` (${formats[1]})` : ""}`, done: ++done, total: jobs.length });
        });
      }
      shareImages();
      return this.get(id);
    });
  }

  provider(): VideoProvider {
    const g = this.d.settings().music;
    switch (g.videoProvider) {
      case "kling": return new KlingProvider({ accessKey: this.d.secret("klingAccess") ?? "", secretKey: this.d.secret("klingSecret") ?? "", baseUrl: g.klingBaseUrl, model: g.klingModel, mode: g.klingMode });
      case "veo": return new OmniProvider({ apiKey: this.d.keys().geminiKey ?? "", model: g.veoModel });
      case "flow": if (!this.d.flow) throw new Error("Flow is not available."); return new FlowProvider(this.d.flow());
      default: return new KenBurnsProvider();
    }
  }

  /** Without a Gemini key the app makes no pictures. Then Flow makes the clips from the words alone. */
  fromWords(): boolean { return this.d.settings().music.videoProvider === "flow" && !this.d.keys().geminiKey; }

  async animate(id: string, sceneIds?: number[], force = false, variant?: Variant): Promise<MusicProject> {
    return this.task(id, "Animating scenes", async signal => {
      const g = this.d.settings().music;
      const prov = this.provider(), words = this.fromWords();
      const p0 = this.get(id);
      const formats = projectFormats(p0);
      const jobs = this.variants(p0, variant).flatMap(v => p0.scenes
        .filter(s => (mediaOf(s, v).image || words) && (sceneIds ? sceneIds.includes(s.id) : true) && (force || sceneIds || mediaOf(s, v).clipStatus !== "done"))
        .map(s => ({ s, v })));
      if (!jobs.length) throw new Error(words ? "Every scene has its clip." : "Make the pictures first (scenes without a picture are skipped).");
      let done = 0;
      // Flow makes one clip at a time in its window; one shape after the other (fewer shape switches in Flow)
      for (const v of [0, 1] as Variant[]) {
        const todo = jobs.filter(j => j.v === v);
        if (!todo.length) continue;
        const tag = v === 1 ? `_${formats[1].replace(":", "x")}` : "";
        await this.pool(todo, prov.id === "flow" ? 1 : g.concurrency, signal, async ({ s: sc }) => {
          this.markMedia(id, sc.id, v, { clipStatus: "working", clipError: undefined });
          try {
            const p = this.get(id);
            const s = p.scenes[sc.id], m = mediaOf(s, v);
            const out = path.join(p.dir, "clips", `scene_${String(sc.id + 1).padStart(2, "0")}${tag}_${prov.id}_${Date.now() % 100000}.mp4`);
            let videoId: string | undefined;
            await prov.animate({ image: m.image ?? "", prompt: m.image ? s.motionPrompt || s.imagePrompt : [s.imagePrompt, s.motionPrompt].filter(Boolean).join("\n"), seconds: g.clipSeconds, aspect: formats[v], out, signal, log: msg => this.d.log(msg),
              sing: !!s.sing, onMeta: meta => { videoId = meta.videoId; } });
            this.markMedia(id, sc.id, v, { clip: out, clipStatus: "done", klingVideoId: videoId, lipsync: undefined, lipsyncStatus: s.sing ? "todo" : undefined });
          } catch (e) {
            this.markMedia(id, sc.id, v, { clipStatus: "failed", clipError: (e as Error).message });
            this.d.log(`Scene ${sc.id + 1}${v ? ` (${formats[1]})` : ""} clip: ${(e as Error).message}`, "warn");
            if ((e as { pause?: boolean }).pause) throw e;          // Flow needs the user (sign in, credits, a break): the next scenes would fail too
          }
          this.progress({ id, stage: `Animating (${prov.id}${v ? `, ${formats[1]}` : ""})`, done: ++done, total: jobs.length });
        });
      }
      const p1 = this.get(id);
      if (g.lipSync && this.canLipSync() && this.variants(p1, variant).some(v => p1.scenes.some(s => s.sing && mediaOf(s, v).clip && mediaOf(s, v).lipsyncStatus !== "done"))) {
        this.d.log("🎤 Lip-syncing the singing close-ups…");
        await this.doLipSync(id, undefined, signal, variant);
      }
      return this.get(id);
    });
  }

  // ------------------------------------------------------------ lip-sync
  /** Optional vocals-only stem (e.g. Suno "Get Stems"). Kling matches the mouth better without the band. */
  async importVocals(id: string, file: string): Promise<MusicProject> {
    const p = this.get(id);
    const d = await mediaDuration(file);
    if (p.analysis && Math.abs(d - p.analysis.duration) > 3) throw new Error(`The vocals file is ${d.toFixed(0)} s but the song is ${p.analysis.duration.toFixed(0)} s. Use the vocals stem of the same song.`);
    const dest = path.join(p.dir, `vocals${path.extname(file) || ".mp3"}`);
    fs.copyFileSync(file, dest);
    p.vocals = dest;
    p.scenes = p.scenes.map(s => (s.sing && s.lipsyncStatus === "done" ? { ...s, lipsyncStatus: "todo" } : s));
    this.d.log("Vocals stem added. Run lip-sync again for a cleaner mouth match.");
    return this.save(p);
  }

  async lipSync(id: string, sceneIds?: number[], variant?: Variant): Promise<MusicProject> {
    return this.task(id, "Lip-syncing", signal => this.doLipSync(id, sceneIds, signal, variant));
  }

  private kling(): KlingProvider | null {
    const g = this.d.settings().music;
    const a = this.d.secret("klingAccess"), b = this.d.secret("klingSecret");
    return a && b ? new KlingProvider({ accessKey: a, secretKey: b, baseUrl: g.klingBaseUrl, model: g.klingModel, mode: g.klingMode }) : null;
  }
  private fal(): FalLipSync | null {
    const k = this.d.secret("fal");
    return k ? new FalLipSync({ apiKey: k, model: this.d.settings().music.falModel || "fal-ai/sync-lipsync/v2", fetchImpl: this.d.falFetch, baseUrl: this.d.falBaseUrl, pollMs: this.d.falFetch ? 5 : undefined }) : null;
  }
  /** Is there a way to lip-sync the clips this project will get? */
  canLipSync(): boolean {
    const g = this.d.settings().music;
    if (g.lipSyncProvider === "kling") return g.videoProvider === "kling" && !!this.kling();
    if (g.lipSyncProvider === "fal") return !!this.fal();
    return !!this.fal() || (g.videoProvider === "kling" && !!this.kling());
  }

  private async doLipSync(id: string, sceneIds: number[] | undefined, signal: AbortSignal, variant?: Variant): Promise<MusicProject> {
    const g = this.d.settings().music;
    const p0 = this.get(id);
    if (!p0.audio) throw new Error("Load the song first.");
    const formats = projectFormats(p0);
    const kling = g.lipSyncProvider === "fal" ? null : this.kling();
    const fal = g.lipSyncProvider === "kling" ? null : this.fal();
    if (!kling && !fal) throw new Error(g.lipSyncProvider === "kling"
      ? "Lip-sync with Kling needs your Kling Access Key and Secret Key (Settings → Connections)."
      : "Lip-sync needs a fal.ai API key (works with Flow, Veo and your own clips) or Kling keys for Kling clips. Add one in Settings → Connections.");
    const jobs = this.variants(p0, variant).flatMap(v => p0.scenes
      .filter(s => s.sing && mediaOf(s, v).clip && (sceneIds ? sceneIds.includes(s.id) : mediaOf(s, v).lipsyncStatus !== "done"))
      .map(s => ({ s, v })));
    const noClip = p0.scenes.filter(s => s.sing && !mediaOf(s, 0).clip).length;
    if (noClip) this.d.log(`${noClip} singing scene(s) have no clip yet: animate them first.`, "warn");
    let done = 0;
    await this.pool(jobs, g.concurrency, signal, async ({ s: sc, v }) => {
      this.markMedia(id, sc.id, v, { lipsyncStatus: "working", lipsyncError: undefined });
      try {
        const p = this.get(id);
        const m = mediaOf(p.scenes[sc.id], v);
        const dir = path.join(p.dir, "lipsync"); fs.mkdirSync(dir, { recursive: true });
        const tag = `scene_${String(sc.id + 1).padStart(2, "0")}${v ? `_${formats[1].replace(":", "x")}` : ""}`;
        const clipLen = await mediaDuration(m.clip!).catch(() => g.clipSeconds);
        const useKling = !!kling && !!m.klingVideoId && (g.lipSyncProvider === "kling" || !fal || g.videoProvider === "kling");
        const maxLen = (useKling ? Math.min(clipLen, g.clipSeconds) : clipLen) - 0.05;
        const len = Math.max(0.5, Math.min(sc.end - sc.start, maxLen));
        // the part of the song sung in this scene (vocals stem if there is one), from the scene start
        const audio = path.join(dir, `${tag}.mp3`);
        await ffmpeg(["-ss", sc.start.toFixed(3), "-t", len.toFixed(3), "-i", p.vocals ?? p.audio!, "-map", "0:a:0", "-ac", "1", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "128k", audio], { signal });
        const out = path.join(dir, `${tag}_${Date.now() % 100000}.mp4`);
        if (useKling) {
          await kling!.lipSync({ videoId: m.klingVideoId!, audio, out, signal, log: msg => this.d.log(msg) });
        } else if (fal) {
          const small = await smallClip(m.clip!, path.join(dir, `${tag}_upload.mp4`), len, signal);
          await fal.lipSync({ video: small, audio, out, signal, log: msg => this.d.log(msg) });
        } else {
          throw new Error("This clip was not made by Kling, so Kling cannot lip-sync it. Add a fal.ai key (Settings → Connections) to lip-sync Flow / Veo clips.");
        }
        this.markMedia(id, sc.id, v, { lipsync: out, lipsyncStatus: "done" });
      } catch (e) {
        this.markMedia(id, sc.id, v, { lipsyncStatus: "failed", lipsyncError: (e as Error).message });
        this.d.log(`Scene ${sc.id + 1}${v ? ` (${formats[1]})` : ""} lip-sync: ${(e as Error).message}`, "warn");
      }
      this.progress({ id, stage: "Lip-syncing", done: ++done, total: jobs.length });
    });
    return this.get(id);
  }

  private markMedia(id: string, sceneId: number, v: Variant, patch: Partial<SceneMedia>) {
    if (v === 0) return this.mark(id, sceneId, patch);
    const p = this.get(id);
    p.scenes = p.scenes.map(s => (s.id === sceneId ? { ...s, alt: { ...(s.alt ?? EMPTY_MEDIA), ...patch } } : s));
    this.save(p);
  }

  private mark(id: string, sceneId: number, patch: Partial<Scene>) {
    const p = this.get(id);
    p.scenes = p.scenes.map(s => (s.id === sceneId ? { ...s, ...patch } : s));
    this.save(p);
  }

  /** Use a picture/clip the user made elsewhere (e.g. in Flow by hand). */
  setSceneMedia(id: string, sceneId: number, kind: "image" | "clip", file: string, v: Variant = 0): MusicProject {
    const p = this.get(id);
    if (v === 1 && projectFormats(p).length < 2) throw new Error("This project makes only one video shape.");
    const dir = path.join(p.dir, kind === "image" ? "images" : "clips"); fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, `scene_${String(sceneId + 1).padStart(2, "0")}${v ? "_alt" : ""}_own_${Date.now() % 100000}${path.extname(file)}`);
    fs.copyFileSync(file, dest);
    const sc = p.scenes.find(s => s.id === sceneId);
    if (!sc) throw new Error("Scene not found.");
    this.markMedia(id, sceneId, v, kind === "image"
      ? { image: dest, imageStatus: "done", imageError: undefined }
      : { clip: dest, clipStatus: "done", clipError: undefined, klingVideoId: undefined, lipsync: undefined, lipsyncStatus: sc.sing ? "todo" : undefined });
    return this.get(id);
  }

  estimate(id: string): string {
    const p = this.get(id), g = this.d.settings().music;
    const vs = this.variants(p);
    const per = (v: Variant) => p.scenes.filter(s => mediaOf(s, v).clipStatus !== "done").length;
    const need = vs.reduce((a: number, v) => a + per(v), 0) || p.scenes.length * vs.length || g.maxScenes * vs.length;
    const pics = vs.reduce((a: number, v) => a + p.scenes.filter(s => s.imageOf === undefined && mediaOf(s, v).imageStatus !== "done").length, 0);
    const sing = p.scenes.filter(s => s.sing).length * vs.length;
    return `${this.fromWords() ? "no pictures: Flow makes the clips from the words" : `${pics} pictures (Gemini)`} · ${estimateCost(g.videoProvider, need, g.clipSeconds, g.klingMode)}${sing ? ` · ${sing} lip-sync clips` : ""}${vs.length > 1 ? " · 2 shapes" : ""}`;
  }

  // ------------------------------------------------------------ 6. render
  /** Renders the main video (+ hook clip) and, if the project has a second shape, that video too (same song, same cuts). */
  async render(id: string, quality: "draft" | "final" = "final", which: "all" | "main" | "alt" = "all"): Promise<MusicProject> {
    return this.task(id, "Rendering", async signal => {
      let p = this.get(id);
      if (!p.audio || !p.analysis) throw new Error("Load the song first.");
      const audio = p.audio, analysis = p.analysis;
      if (!p.shots.length) p = await this.doPlan(id, false);
      const formats = projectFormats(p);
      const doMain = which !== "alt", doAlt = which !== "main" && formats.length > 1;
      if (which === "alt" && formats.length < 2) throw new Error("This project makes only one video shape.");
      const base = { dir: p.dir, audio, analysis, lyrics: p.lyrics ?? [], shots: p.shots, title: p.song?.title ?? "Music video", fontsDir: this.d.fontsDir, quality, signal };
      if (doMain) {
        const out = await renderMusicVideo({ ...base, scenes: p.scenes, settings: p.render,
          onProgress: (stage, done, total) => this.progress({ id, stage: `${stage}${doAlt ? ` (${formats[0]})` : ""}`, done, total }) });
        p = this.get(id);
        p.outputs = { ...p.outputs, full: out.full, hook: out.hook };
        this.d.log(`✔ Video ready: ${out.full}${out.hook ? ` (+ hook clip)` : ""}`);
        p = this.save(p);
      }
      if (doAlt) {
        const a = formats[1];
        // the second shape uses its own pictures/clips; scenes not made yet fall back to the main ones (cropped to fit)
        const scenes = p.scenes.map(s => {
          const m = s.alt;
          if (!m?.image && !m?.clip) return s;
          return { ...s, image: m.image ?? s.image, clip: m.clip, lipsync: m.lipsync };
        });
        const settings: MusicRenderSettings = { ...p.render, aspect: a, height: heightFor(a, p.render), hookClip: false };
        const out = await renderMusicVideo({ ...base, scenes, settings,
          onProgress: (stage, done, total) => this.progress({ id, stage: `${stage} (${a})`, done, total }) });
        p = this.get(id);
        p.outputs = { ...p.outputs, alt: out.full };
        this.d.log(`✔ ${a} video ready: ${out.full}`);
        p = this.save(p);
      }
      fs.writeFileSync(path.join(p.dir, "render", "post.txt"), this.caption(p));
      return p;
    });
  }

  caption(p: MusicProject): string {
    const fb = this.d.settings().facebook;
    return buildCaption(p.song?.caption ?? p.idea, p.song?.hashtags ?? [], fb.discloseAi);
  }

  // ------------------------------------------------------------ 7. review + post (approval required)
  private postsFile() { return path.join(this.d.dataDir, "posts.json"); }
  posts(): PostItem[] { try { return JSON.parse(fs.readFileSync(this.postsFile(), "utf8")) as PostItem[]; } catch { return []; } }
  private savePosts(items: PostItem[]) {
    fs.mkdirSync(this.d.dataDir, { recursive: true });
    fs.writeFileSync(this.postsFile(), JSON.stringify(items, null, 2));
    this.d.emit("music:posts", items);
  }

  /** Puts a finished video in the Review list. It is NOT posted until the user approves it. */
  queuePost(id: string, kind: "full" | "hook" | "alt"): PostItem {
    const p = this.get(id);
    const video = kind === "hook" ? p.outputs.hook : kind === "alt" ? p.outputs.alt : p.outputs.full;
    if (!video || !fs.existsSync(video)) throw new Error("Render the video first.");
    const aspect = kind === "alt" ? projectFormats(p)[1] : p.render.aspect;
    const item: PostItem = { id: randomUUID(), project: id, kind: kind === "alt" ? "full" : kind, video, aspect, title: p.song?.youtubeTitle ?? p.song?.title ?? id, caption: this.caption(p), status: "pending", createdAt: Date.now() };
    this.savePosts([item, ...this.posts()]);
    this.d.log(`Added to Review: ${path.basename(video)}. It will be posted only after you approve it.`);
    return item;
  }

  /** Adds any finished video (e.g. a Video Editor export) to Review. It is posted only after approval. */
  queueFile(video: string, title: string, caption: string, aspect: string, duration: number, project = "editor", from: NonNullable<PostItem["from"]> = "editor", source?: string): PostItem {
    if (!fs.existsSync(video)) throw new Error("Export the video first.");
    // Repurpose clips carry their own AI note. Dubbed videos too, but only about the voices.
    const note = this.d.settings().facebook.discloseAi && from !== "repurpose" && !(from === "dub" ? /made with ai video/i : /made with ai/i).test(caption) ? "🎬 Made with AI video tools." : "";
    const item: PostItem = { id: randomUUID(), project, kind: "edit", video, title, caption: note ? [caption.trim(), note].filter(Boolean).join("\n\n") : caption, status: "pending", createdAt: Date.now(), aspect, duration, from, ...(source ? { source } : {}) };
    this.savePosts([item, ...this.posts()]);
    this.d.log(`Added to Review: ${path.basename(video)}. It will be posted only after you approve it.`);
    return item;
  }

  updatePost(postId: string, patch: Partial<Pick<PostItem, "caption" | "title" | "scheduledAt">>): PostItem[] {
    const items = this.posts().map(x => (x.id === postId && (x.status === "pending" || x.status === "failed") ? { ...x, ...patch } : x));
    this.savePosts(items); return items;
  }

  /** The user has posted it by hand on the website. */
  postedByHand(postId: string): PostItem[] {
    const items = this.posts().map(x => (x.id === postId ? { ...x, status: "posted" as const, byHand: true, error: undefined } : x));
    this.savePosts(items); return items;
  }

  rejectPost(postId: string): PostItem[] {
    const items = this.posts().map(x => (x.id === postId && x.status !== "posted" ? { ...x, status: "rejected" as const } : x));
    this.savePosts(items); return items;
  }

  removePost(postId: string): PostItem[] {
    const items = this.posts().filter(x => x.id !== postId);
    this.savePosts(items); return items;
  }

  fb(): FacebookClient {
    const f = this.d.settings().facebook;
    return new FacebookClient({ pageId: f.pageId, token: this.d.secret("facebook") ?? "", graphVersion: f.graphVersion, fetchImpl: this.d.fbFetch });
  }

  /** The only path that publishes. Triggered by the user's "Approve & post" click for one item. */
  async approvePost(postId: string): Promise<PostItem[]> {
    const item = this.posts().find(x => x.id === postId);
    if (!item) throw new Error("Post not found.");
    if (item.status !== "pending" && item.status !== "failed") throw new Error(`This post is ${item.status}.`);
    const set = (patch: Partial<PostItem>) => { const items = this.posts().map(x => (x.id === postId ? { ...x, ...patch } : x)); this.savePosts(items); return items; };
    set({ status: "posting", error: undefined });
    try {
      const p = (() => { try { return this.get(item.project); } catch { return null; } })();
      const short = item.kind === "edit"
        ? item.aspect === "9:16" && (item.duration ?? 999) <= 90
        : (item.aspect ?? p?.render.aspect ?? "9:16") === "9:16" && (item.kind === "hook" || (p?.analysis?.duration ?? 999) <= 90);
      const r = await this.fb().publish({ file: item.video, caption: item.caption, title: item.title, asReel: short,
        scheduledAt: item.scheduledAt ? new Date(item.scheduledAt) : undefined });
      this.d.log(`✔ ${r.scheduled ? "Scheduled" : "Posted"} on Facebook as a ${r.kind} (id ${r.id}).`);
      return set({ status: "posted", postId: r.id });
    } catch (e) {
      this.d.log(`Facebook: ${(e as Error).message}`, "error");
      return set({ status: "failed", error: (e as Error).message });
    }
  }
}
