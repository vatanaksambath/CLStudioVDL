// Music Video projects: each project is a folder with project.json + audio + refs/ + images/ + clips/ + render/.
// Every step can be re-run on its own; the project file is saved after every change.
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { MusicProject, PostItem, Scene, LyricLine, MusicRenderSettings } from "../../shared/music";
import type { Settings } from "../../shared/types";
import { writeSong, lyricStats, type SongRequest } from "./songwriter";
import { analyzePcm, retempo } from "./beats";
import { decodeAudio, ffmpeg, mediaDuration } from "./ffmpeg";
import { parseLyrics, spreadLyrics, alignWithGemini, fromLrc, toLrc } from "./lyrics";
import { planCuts, buildStoryboard, writeScenePrompts, splitSingScenes } from "./storyboard";
import { generateImage } from "./images";
import { KlingProvider, VeoProvider, FlowProvider, KenBurnsProvider, estimateCost, type FlowLike, type VideoProvider } from "./videoProviders";
import { renderMusicVideo } from "./render";
import { FacebookClient, buildCaption } from "./facebook";

export interface MusicDeps {
  settings(): Settings;
  keys(): { geminiKey?: string; claudeKey?: string };
  secret(name: "klingAccess" | "klingSecret" | "facebook"): string | undefined;
  flow?: () => FlowLike;
  fontsDir: string;
  dataDir: string;                       // where posts.json lives (app userData)
  log(msg: string, level?: "info" | "warn" | "error"): void;
  emit(channel: string, data: unknown): void;
  fbFetch?: typeof fetch;                // tests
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
        return [{ id, title: p.song?.title ?? p.idea.slice(0, 60), createdAt: p.createdAt, hasAudio: !!p.audio, hasVideo: !!p.outputs.full }];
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
    return this.save({ id, dir: path.join(this.root(), id), createdAt: Date.now(), idea, scenes: [], shots: [], characterRefs: [], outputs: {}, render: { ...s.musicRender } });
  }

  /** Edits from the UI (song text, render settings, scene prompts). Analysis/outputs are not editable here. */
  patch(id: string, patch: Partial<Pick<MusicProject, "idea" | "song" | "render" | "scenes" | "lyrics">>): MusicProject {
    const p = this.get(id);
    if (patch.idea !== undefined) p.idea = patch.idea;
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
          ...(sing !== s.sing ? { lipsyncStatus: sing ? "todo" as const : undefined, lipsync: sing ? s.lipsync : undefined } : {}) };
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
        if (!key) throw new Error("Auto-timing listens to the song with Gemini: add your Gemini API key in Settings.");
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
      const singing = g.lipSync && g.videoProvider === "kling";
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
          ? { ...s, image: o.image, imageStatus: o.imageStatus, clip: o.clip, clipStatus: o.clipStatus, klingVideoId: o.klingVideoId, lipsync: o.lipsync, lipsyncStatus: o.lipsyncStatus } : s;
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

  async generateImages(id: string, sceneIds?: number[], force = false): Promise<MusicProject> {
    return this.task(id, "Making pictures", async signal => {
      const key = this.d.keys().geminiKey;
      if (!key) throw new Error("Pictures are made with Gemini: add your Gemini API key in Settings.");
      const p0 = this.get(id);
      const todo = p0.scenes.filter(s => s.imageOf === undefined && (sceneIds ? sceneIds.includes(s.id) : true) && (force || sceneIds || s.imageStatus !== "done"));
      let done = 0;
      const shareImages = () => {
        const p = this.get(id);
        let changed = false;
        p.scenes = p.scenes.map(s => {
          if (s.imageOf === undefined) return s;
          const src = p.scenes[s.imageOf];
          if (!src?.image || s.image === src.image) return s;
          changed = true;
          return { ...s, image: src.image, imageStatus: src.imageStatus, clip: undefined, clipStatus: "todo", klingVideoId: undefined, lipsync: undefined, lipsyncStatus: undefined };
        });
        if (changed) this.save(p);
      };
      await this.pool(todo, this.d.settings().music.concurrency, signal, async sc => {
        this.mark(id, sc.id, { imageStatus: "working", imageError: undefined });
        try {
          const p = this.get(id);
          const out = path.join(p.dir, "images", `scene_${String(sc.id + 1).padStart(2, "0")}_${Date.now() % 100000}.png`);
          await generateImage({ apiKey: key, model: this.d.settings().music.imageModel, prompt: p.scenes[sc.id].imagePrompt, refs: p.characterRefs, aspect: p.render.aspect, out, signal });
          // a new picture means the old clip no longer matches
          this.mark(id, sc.id, { image: out, imageStatus: "done", clip: undefined, clipStatus: "todo" });
        } catch (e) {
          this.mark(id, sc.id, { imageStatus: "failed", imageError: (e as Error).message });
          this.d.log(`Scene ${sc.id + 1} picture: ${(e as Error).message}`, "warn");
        }
        this.progress({ id, stage: "Making pictures", done: ++done, total: todo.length });
      });
      shareImages();
      return this.get(id);
    });
  }

  provider(): VideoProvider {
    const g = this.d.settings().music;
    switch (g.videoProvider) {
      case "kling": return new KlingProvider({ accessKey: this.d.secret("klingAccess") ?? "", secretKey: this.d.secret("klingSecret") ?? "", baseUrl: g.klingBaseUrl, model: g.klingModel, mode: g.klingMode });
      case "veo": return new VeoProvider({ apiKey: this.d.keys().geminiKey ?? "", model: g.veoModel });
      case "flow": if (!this.d.flow) throw new Error("Flow is not available."); return new FlowProvider(this.d.flow());
      default: return new KenBurnsProvider();
    }
  }

  async animate(id: string, sceneIds?: number[], force = false): Promise<MusicProject> {
    return this.task(id, "Animating scenes", async signal => {
      const g = this.d.settings().music;
      const prov = this.provider();
      const p0 = this.get(id);
      const todo = p0.scenes.filter(s => s.image && (sceneIds ? sceneIds.includes(s.id) : true) && (force || sceneIds || s.clipStatus !== "done"));
      if (!todo.length) throw new Error("Make the pictures first (scenes without a picture are skipped).");
      let done = 0;
      // Flow runs one at a time through the single Flow window
      await this.pool(todo, prov.id === "flow" ? 1 : g.concurrency, signal, async sc => {
        this.mark(id, sc.id, { clipStatus: "working", clipError: undefined });
        try {
          const p = this.get(id);
          const s = p.scenes[sc.id];
          const out = path.join(p.dir, "clips", `scene_${String(sc.id + 1).padStart(2, "0")}_${prov.id}_${Date.now() % 100000}.mp4`);
          let videoId: string | undefined;
          await prov.animate({ image: s.image!, prompt: s.motionPrompt || s.imagePrompt, seconds: g.clipSeconds, aspect: p.render.aspect, out, signal, log: m => this.d.log(m),
            sing: !!s.sing, onMeta: m => { videoId = m.videoId; } });
          this.mark(id, sc.id, { clip: out, clipStatus: "done", klingVideoId: videoId, lipsync: undefined, lipsyncStatus: s.sing ? "todo" : undefined });
        } catch (e) {
          this.mark(id, sc.id, { clipStatus: "failed", clipError: (e as Error).message });
          this.d.log(`Scene ${sc.id + 1} clip: ${(e as Error).message}`, "warn");
        }
        this.progress({ id, stage: `Animating (${prov.id})`, done: ++done, total: todo.length });
      });
      if (g.lipSync && prov.id === "kling" && this.get(id).scenes.some(s => s.sing && s.klingVideoId && s.lipsyncStatus !== "done")) {
        this.d.log("🎤 Lip-syncing the singing close-ups…");
        await this.doLipSync(id, undefined, signal);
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

  async lipSync(id: string, sceneIds?: number[]): Promise<MusicProject> {
    return this.task(id, "Lip-syncing", signal => this.doLipSync(id, sceneIds, signal));
  }

  private async doLipSync(id: string, sceneIds: number[] | undefined, signal: AbortSignal): Promise<MusicProject> {
    const g = this.d.settings().music;
    const prov = this.provider();
    if (!(prov instanceof KlingProvider)) throw new Error("Lip-sync works with Kling clips. Choose Kling as the video maker in Settings.");
    const p0 = this.get(id);
    if (!p0.audio) throw new Error("Load the song first.");
    const todo = p0.scenes.filter(s => s.sing && (sceneIds ? sceneIds.includes(s.id) : s.lipsyncStatus !== "done"));
    const noId = todo.filter(s => !s.klingVideoId);
    if (noId.length) this.d.log(`${noId.length} singing scene(s) have no Kling clip yet (or the clip was made elsewhere): animate them with Kling first.`, "warn");
    const ready = todo.filter(s => s.klingVideoId);
    let done = 0;
    await this.pool(ready, g.concurrency, signal, async sc => {
      this.mark(id, sc.id, { lipsyncStatus: "working", lipsyncError: undefined });
      try {
        const p = this.get(id);
        const dir = path.join(p.dir, "lipsync"); fs.mkdirSync(dir, { recursive: true });
        const tag = `scene_${String(sc.id + 1).padStart(2, "0")}`;
        const audio = path.join(dir, `${tag}.mp3`);
        const len = Math.min(sc.end - sc.start, g.clipSeconds - 0.05);
        // the part of the song sung in this scene (vocals stem if there is one), from the scene start
        await ffmpeg(["-ss", sc.start.toFixed(3), "-t", len.toFixed(3), "-i", p.vocals ?? p.audio!, "-ac", "1", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "128k", audio], { signal });
        const out = path.join(dir, `${tag}_${Date.now() % 100000}.mp4`);
        await prov.lipSync({ videoId: sc.klingVideoId!, audio, out, signal, log: m => this.d.log(m) });
        this.mark(id, sc.id, { lipsync: out, lipsyncStatus: "done" });
      } catch (e) {
        this.mark(id, sc.id, { lipsyncStatus: "failed", lipsyncError: (e as Error).message });
        this.d.log(`Scene ${sc.id + 1} lip-sync: ${(e as Error).message}`, "warn");
      }
      this.progress({ id, stage: "Lip-syncing", done: ++done, total: ready.length });
    });
    return this.get(id);
  }

  private mark(id: string, sceneId: number, patch: Partial<Scene>) {
    const p = this.get(id);
    p.scenes = p.scenes.map(s => (s.id === sceneId ? { ...s, ...patch } : s));
    this.save(p);
  }

  /** Use a picture/clip the user made elsewhere (e.g. in Flow by hand). */
  setSceneMedia(id: string, sceneId: number, kind: "image" | "clip", file: string): MusicProject {
    const p = this.get(id);
    const dir = path.join(p.dir, kind === "image" ? "images" : "clips"); fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, `scene_${String(sceneId + 1).padStart(2, "0")}_own_${Date.now() % 100000}${path.extname(file)}`);
    fs.copyFileSync(file, dest);
    p.scenes = p.scenes.map(s => (s.id !== sceneId ? s : kind === "image"
      ? { ...s, image: dest, imageStatus: "done", imageError: undefined }
      : { ...s, clip: dest, clipStatus: "done", clipError: undefined, klingVideoId: undefined, lipsync: undefined, lipsyncStatus: s.sing ? "todo" : undefined }));
    return this.save(p);
  }

  estimate(id: string): string {
    const p = this.get(id), g = this.d.settings().music;
    const need = p.scenes.filter(s => s.clipStatus !== "done").length || p.scenes.length || g.maxScenes;
    return `${p.scenes.filter(s => s.imageStatus !== "done").length || 0} pictures (Gemini) · ${estimateCost(g.videoProvider, need, g.clipSeconds, g.klingMode)}`;
  }

  // ------------------------------------------------------------ 6. render
  async render(id: string, quality: "draft" | "final" = "final"): Promise<MusicProject> {
    return this.task(id, "Rendering", async signal => {
      let p = this.get(id);
      if (!p.audio || !p.analysis) throw new Error("Load the song first.");
      const audio = p.audio, analysis = p.analysis;
      if (!p.shots.length) p = await this.doPlan(id, false);
      const out = await renderMusicVideo({
        dir: p.dir, audio, analysis, lyrics: p.lyrics ?? [], scenes: p.scenes, shots: p.shots,
        title: p.song?.title ?? "Music video", settings: p.render, fontsDir: this.d.fontsDir, quality, signal,
        onProgress: (stage, done, total) => this.progress({ id, stage, done, total }),
      });
      p = this.get(id);
      p.outputs = { full: out.full, hook: out.hook };
      fs.writeFileSync(path.join(p.dir, "render", "post.txt"), this.caption(p));
      this.d.log(`✔ Video ready: ${out.full}${out.hook ? ` (+ hook clip)` : ""}`);
      return this.save(p);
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
  queuePost(id: string, kind: "full" | "hook"): PostItem {
    const p = this.get(id);
    const video = kind === "hook" ? p.outputs.hook : p.outputs.full;
    if (!video || !fs.existsSync(video)) throw new Error("Render the video first.");
    const item: PostItem = { id: randomUUID(), project: id, kind, video, title: p.song?.youtubeTitle ?? p.song?.title ?? id, caption: this.caption(p), status: "pending", createdAt: Date.now() };
    this.savePosts([item, ...this.posts()]);
    this.d.log(`Added to Review: ${path.basename(video)}. It will be posted only after you approve it.`);
    return item;
  }

  /** Adds any finished video (e.g. a Video Editor export) to Review. It is posted only after approval. */
  queueFile(video: string, title: string, caption: string, aspect: string, duration: number, project = "editor"): PostItem {
    if (!fs.existsSync(video)) throw new Error("Export the video first.");
    const discl = this.d.settings().facebook.discloseAi;
    const item: PostItem = { id: randomUUID(), project, kind: "edit", video, title, caption: discl && !/made with ai/i.test(caption) ? `${caption.trim()}\n\n🎬 Made with AI video tools.` : caption, status: "pending", createdAt: Date.now(), aspect, duration };
    this.savePosts([item, ...this.posts()]);
    this.d.log(`Added to Review: ${path.basename(video)}. It will be posted only after you approve it.`);
    return item;
  }

  updatePost(postId: string, patch: Partial<Pick<PostItem, "caption" | "title" | "scheduledAt">>): PostItem[] {
    const items = this.posts().map(x => (x.id === postId && (x.status === "pending" || x.status === "failed") ? { ...x, ...patch } : x));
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
        : (p?.render.aspect ?? "9:16") === "9:16" && (item.kind === "hook" || (p?.analysis?.duration ?? 999) <= 90);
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
