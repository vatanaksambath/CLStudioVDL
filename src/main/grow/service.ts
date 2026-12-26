// The "Grow" tab: one service over trends, post kits, thumbnails, Shorts, compilations, subtitles, brand kits,
// the content calendar, analytics, the monetization safety check and the music release export.
// Nothing here posts anything: videos only go to Review, and Review posts only after the user approves each one.
import fs from "node:fs";
import path from "node:path";
import type { BrandKit, CalendarItem, CheckItem, CompilationItem, Platform, PostPack, ReleaseMeta, RepurposeUse, SafetyReport, ShortMoment, StatsSnapshot, TrendItem, VideoIdea } from "../../shared/grow";
import type { MusicProject, PostItem } from "../../shared/music";
import { projectFormats } from "../../shared/music";
import type { SecretName, Settings } from "../../shared/types";
import type { MusicService } from "../music/service";
import type { EditorService } from "../editor/service";
import { duration as timelineDuration } from "../editor/timeline";
import { probe } from "../editor/media";
import { generateImage } from "../music/images";
import { aiOrFree, aiWithKey, type AiJson, type AiKeys } from "./ai";
import { googleTrends, keywords, parseManual, suggestIdeas, youtubeNiche, youtubeTrending } from "./trends";
import { buildPostPack, localizePack, packText } from "./seo";
import { mainZone, marketLanguages, marketsOf } from "../../shared/markets";
import { makeThumbnails, type ThumbSize } from "./thumbs";
import { cutShort, energyCurve, findMoments } from "./shorts";
import { renderCompilation } from "./compile";
import { burnDual, lyricLines, parseSrt, translateLines, writeSrt, langName, type TimedLine } from "./subtitles";
import { BrandStore, brandChangesVideo, brandFinish } from "./brand";
import { CalendarStore, planWeek, scheduleFor, syncStatus } from "./calendar";
import { StatsStore, facebookStats, goals, insights, youtubeStats } from "./analytics";
import { FingerprintStore, checkPost, frameHashes } from "./safety";
import { exportRelease } from "./release";

export interface GrowDeps {
  settings(): Settings;
  keys(): AiKeys;
  secret(n: SecretName): string | undefined;
  music: MusicService;
  editor?: EditorService;
  dataDir: string;
  fontsDir: string;
  log(msg: string, level?: "info" | "warn" | "error"): void;
  emit(channel: string, data: unknown): void;
  fetchImpl?: typeof fetch;                 // tests
  youtubeBase?: string; trendsUrl?: string; graphBase?: string;
  aiJson?: AiJson;                          // tests
  /** Rights, credit, AI label and own value of a Repurpose clip (null = the post is not from there). */
  clipChecks?(project: string, video: string): CheckItem[] | null;
  /** Which of these files come from Repurpose, and may they still be used? */
  repurposed?(files: string[]): RepurposeUse[];
}

/** What a post-kit tool works on: a music project's video (main or second shape) or any video file. */
export type GrowSource = { kind: "music"; id: string; variant?: 0 | 1 } | { kind: "file"; file: string; title?: string };

interface Resolved {
  video: string; title: string; idea: string; duration: number; aspect: string; dir: string;
  project?: MusicProject; lyrics?: TimedLine[];
}

const slug = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 40) || "video";

export class GrowService {
  readonly brands: BrandStore;
  readonly calendar: CalendarStore;
  readonly stats: StatsStore;
  readonly prints: FingerprintStore;
  private running = new Map<string, AbortController>();
  constructor(private d: GrowDeps) {
    this.brands = new BrandStore(d.dataDir);
    this.calendar = new CalendarStore(d.dataDir);
    this.stats = new StatsStore(d.dataDir);
    this.prints = new FingerprintStore(d.dataDir);
  }

  private ai(): AiJson | undefined {
    if (this.d.aiJson) return this.d.aiJson;
    const s = this.d.settings();
    return aiWithKey(s.ai, this.d.keys());
  }
  private get f() { return this.d.fetchImpl; }
  private progress(stage: string, done: number, total: number) { this.d.emit("grow:progress", { stage, done, total }); }

  private async task<T>(name: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.running.has(name)) throw new Error(`"${name}" is already running.`);
    const ac = new AbortController();
    this.running.set(name, ac);
    try { return await fn(ac.signal); } finally { this.running.delete(name); this.d.emit("grow:progress", { stage: "", done: 0, total: 0 }); }
  }
  cancel(): void { for (const a of this.running.values()) a.abort(); }

  // ------------------------------------------------------------ 1. trends + ideas
  async trends(o: { youtube: boolean; niche: boolean; google: boolean; manual?: string }): Promise<{ items: TrendItem[]; keywords: { word: string; score: number }[]; errors: string[] }> {
    const g = this.d.settings().grow, key = this.d.secret("youtube") ?? "";
    const deps = { fetchImpl: this.f, youtubeBase: this.d.youtubeBase, trendsUrl: this.d.trendsUrl };
    const items: TrendItem[] = [], errors: string[] = [];
    // every target market (max 6: the niche search costs 100 of the 10,000 free YouTube units per day)
    const ms = marketsOf(g.markets?.length ? g.markets : [g.region]).slice(0, 6);
    const jobs: { on: boolean; name: string; code: string; run: () => Promise<TrendItem[]> }[] = ms.flatMap(m => [
      { on: o.youtube, name: "YouTube trending music", code: m.code, run: () => youtubeTrending(key, m.code, deps) },
      { on: o.niche && !!g.niche.trim(), name: "YouTube niche", code: m.code, run: () => youtubeNiche(key, g.niche, m.code, deps, Date.now(), m.langs[0] ?? "en") },
      { on: o.google, name: "Google Trends", code: m.code, run: () => googleTrends(m.code, deps) },
    ]);
    const found: TrendItem[] = [];
    await Promise.all(jobs.filter(j => j.on).map(async j => {
      try { found.push(...(await j.run()).map(t => ({ ...t, markets: [j.code] }))); }
      catch (e) { errors.push(`${j.name}: ${(e as Error).message.replace(/^[^:]+: /, "")}`); }
    }));
    // the same video / search in several markets = one row listing those markets (a bonus for travelling well)
    const merged = new Map<string, TrendItem>();
    for (const t of found) {
      const k = `${t.source}|${t.url ?? t.title.toLowerCase()}`, have = merged.get(k);
      if (!have) merged.set(k, { ...t });
      else { have.markets = [...new Set([...(have.markets ?? []), ...(t.markets ?? [])])]; have.score = Math.max(have.score, t.score); }
    }
    for (const t of merged.values()) { if ((t.markets?.length ?? 0) > 1) t.score = Math.round(t.score * (1 + 0.1 * (t.markets!.length - 1))); items.push(t); }
    // an error repeated for every market is shown once
    const errs = [...new Set(errors)]; errors.length = 0; errors.push(...errs);
    if (o.manual?.trim()) items.push(...parseManual(o.manual));
    items.sort((a, b) => b.score - a.score);
    this.d.log(`Trends: ${items.length} found${errors.length ? ` (${errors.length} source(s) failed)` : ""}.`);
    return { items, keywords: keywords(items), errors };
  }

  async ideas(items: TrendItem[], count: number): Promise<{ ideas: VideoIdea[]; madeWith: "ai" | "template" }> {
    const g = this.d.settings().grow;
    const own = this.ai(), r = await suggestIdeas(items, g.niche, count, own && aiOrFree(own, "Ideas"), g.markets);
    if (r.madeWith === "template") this.d.log("Ideas made without AI (add a Gemini or Claude key for better ideas).", "warn");
    return r;
  }

  /** New music project from an idea, with the default brand kit applied. */
  ideaToMusic(idea: VideoIdea, brandId?: string): MusicProject {
    const text = `${idea.title}\n${idea.songTheme}${idea.genre ? ` (${idea.genre})` : ""}${idea.hook ? `\nFirst 3 seconds: ${idea.hook}` : ""}`;
    let p = this.d.music.create(text);
    const b = brandId ?? this.d.settings().grow.defaultBrand;
    if (b && this.brands.get(b)) p = this.applyBrand(p.id, b);
    return p;
  }

  // ------------------------------------------------------------ brand kits
  listBrands(): BrandKit[] { return this.brands.list(); }
  saveBrand(k: Partial<BrandKit> & { name: string }): BrandKit { return this.brands.save(k); }
  removeBrand(id: string): BrandKit[] { return this.brands.remove(id); }

  /** Character, look, watermark and colours of a brand kit on a music project. */
  applyBrand(musicId: string, brandId: string): MusicProject {
    const b = this.brands.get(brandId);
    if (!b) throw new Error("Brand kit not found.");
    const m = this.d.music;
    let p = m.get(musicId);
    const ch = b.characters[0];
    const refs = (ch?.refs ?? []).filter(f => fs.existsSync(f));
    if (refs.length) p = m.addRefs(musicId, refs.filter(r => !p.characterRefs.some(x => path.basename(x).endsWith(path.basename(r)))));
    const lookLine = [b.style && `Look: ${b.style}`, ch && `Character: ${ch.name}. ${ch.dna}`].filter(Boolean).join("\n");
    p = m.patch(musicId, {
      brandId: b.id,
      render: { ...p.render, handle: b.handle || p.render.handle, lyricColor: b.lyricColor, highlightColor: b.highlightColor },
      idea: lookLine && !p.idea.includes(lookLine) ? `${p.idea}\n${lookLine}` : p.idea,
      ...(p.song && ch ? { song: { ...p.song, character: { name: ch.name, dna: ch.dna }, visualConcept: b.style ? `${b.style}. ${p.song.visualConcept}` : p.song.visualConcept,
        hashtags: [...new Set([...p.song.hashtags, ...b.hashtags])] } } : {}),
    });
    this.d.log(`Brand "${b.name}" applied to ${p.song?.title ?? p.idea.slice(0, 40)}.`);
    return p;
  }

  /** Logo + intro/outro of the project's brand kit on its rendered videos (full and second shape). */
  async brandVideos(musicId: string): Promise<MusicProject> {
    return this.task("Brand", async signal => {
      let p = this.d.music.get(musicId);
      const b = p.brandId ? this.brands.get(p.brandId) : undefined;
      if (!b) throw new Error("Choose a brand kit for this project first.");
      if (!brandChangesVideo(b)) throw new Error(`Brand "${b.name}" has no logo, intro or outro to add.`);
      const outs: ("full" | "alt" | "hook")[] = ["full", "alt", "hook"];
      for (const [i, k] of outs.entries()) {
        const v = p.outputs[k];
        if (!v || !fs.existsSync(v) || /_brand\.mp4$/.test(v)) continue;
        this.progress(`Adding brand (${k})`, i, outs.length);
        const out = v.replace(/\.mp4$/i, "_brand.mp4");
        await brandFinish(v, out, b, { intro: k !== "hook", outro: k !== "hook", signal });
        p = this.d.music.get(musicId);
        p.outputs = { ...p.outputs, [k]: out };
        p = this.d.music.save(p);
      }
      this.d.log(`✔ Brand added: logo${b.intro ? " + intro" : ""}${b.outro ? " + outro" : ""}.`);
      return p;
    });
  }

  // ------------------------------------------------------------ post kit sources
  async resolve(src: GrowSource): Promise<Resolved> {
    if (src.kind === "file") {
      if (!fs.existsSync(src.file)) throw new Error("Video file not found.");
      const m = await probe(src.file);
      const t = src.title ?? path.basename(src.file, path.extname(src.file)).replace(/[_-]+/g, " ");
      const srt = src.file.replace(/\.\w+$/, ".srt");
      return { video: src.file, title: t, idea: t, duration: m.duration, aspect: m.width > m.height ? "16:9" : m.width === m.height ? "1:1" : "9:16",
        dir: path.join(path.dirname(src.file), `${path.basename(src.file, path.extname(src.file))}_kit`), lyrics: fs.existsSync(srt) ? parseSrt(fs.readFileSync(srt, "utf8")) : undefined };
    }
    const p = this.d.music.get(src.id);
    const v = src.variant === 1 ? p.outputs.alt : p.outputs.full;
    if (!v || !fs.existsSync(v)) throw new Error(`Render the ${src.variant === 1 ? "second-shape " : ""}video first (Music Video step ⑤).`);
    const m = await probe(v);
    return { video: v, title: p.song?.title ?? p.idea.split("\n")[0].slice(0, 60), idea: p.song?.concept ?? p.idea, duration: m.duration,
      aspect: projectFormats(p)[src.variant ?? 0], dir: path.join(p.dir, "kit"), project: p, lyrics: p.lyrics ? lyricLines(p.lyrics) : undefined };
  }

  // ------------------------------------------------------------ 2. SEO + post pack
  async postPack(src: GrowSource, isShort = false): Promise<PostPack & { file: string }> {
    const r = await this.resolve(src);
    const brand = r.project?.brandId ? this.brands.get(r.project.brandId) : undefined, own = this.ai();          // without a key: templates; while the key's service is busy: the free AI chat
    const pack = await buildPostPack({ title: r.title, idea: r.idea, song: r.project?.song, lyrics: r.project?.lyrics, duration: r.duration,
      brandHashtags: brand?.hashtags, handle: brand?.handle || r.project?.render.handle, discloseAi: this.d.settings().facebook.discloseAi, isShort,
      markets: this.d.settings().grow.markets }, own && aiOrFree(own, "Post kit"));
    // title + description in the target markets' languages (YouTube Studio → Translations)
    const langs = marketLanguages(this.d.settings().grow.markets ?? []);
    if (langs.length) {
      if (!own) pack.warnings.push(`Titles and descriptions in ${langs.map(langName).join(", ")} need a Gemini or Claude key (Settings → Connections).`);
      else try { pack.localized = await localizePack(pack, langs, own); }
      catch (e) { pack.warnings.push(`Translations of the title/description failed: ${(e as Error).message}`); }
    }
    fs.mkdirSync(r.dir, { recursive: true });
    const base = path.join(r.dir, isShort ? "post-kit-short" : "post-kit");
    fs.writeFileSync(`${base}.json`, JSON.stringify(pack, null, 2));
    fs.writeFileSync(`${base}.txt`, packText(pack));
    this.d.log(`✔ Post kit ready (${pack.madeWith === "ai" ? "AI" : "template"}): ${base}.txt`);
    return { ...pack, file: `${base}.txt` };
  }

  // ------------------------------------------------------------ 3. thumbnails
  async thumbnails(src: GrowSource, o: { text: string; sizes: ThumbSize[]; variants: number; aiPicture?: boolean }): Promise<string[]> {
    return this.task("Thumbnails", async signal => {
      const r = await this.resolve(src);
      const p = r.project;
      const brand = p?.brandId ? this.brands.get(p.brandId) : undefined;
      const v = src.kind === "music" ? src.variant ?? 0 : 0;
      const pic = (s: MusicProject["scenes"][number]) => (v === 1 ? s.alt?.image ?? s.image : s.image);
      // singing close-ups first (the face), then chorus scenes, then the rest
      const scenes = p ? [...p.scenes].sort((a, b) => Number(!!b.sing) - Number(!!a.sing) || Number(b.section === "chorus") - Number(a.section === "chorus")) : [];
      const sources = scenes.map(pic).filter((f): f is string => !!f && fs.existsSync(f)).filter((f, i, a) => a.indexOf(f) === i);
      if (o.aiPicture) {
        const key = this.d.keys().geminiKey;
        if (!key) throw new Error("AI thumbnail pictures need a Gemini API key (Settings → Connections).");
        this.progress("Nano Banana Pro thumbnail picture", 0, 1);
        const dna = p?.song?.character.dna ?? "";
        const f = await generateImage({ apiKey: key, model: this.d.settings().music.imageModel, refs: p?.characterRefs ?? [], aspect: o.sizes.includes("youtube") ? "16:9" : "9:16",
          out: path.join(r.dir, "thumbs", `ai_${Date.now()}.png`), signal,
          prompt: `YouTube thumbnail picture for "${r.title}": ${r.idea}. ${dna}. Close-up, strong emotion on the face, eyes to camera, bright saturated colours, high contrast, simple uncluttered background on one side for big text.` });
        sources.unshift(f);
      }
      const files = await makeThumbnails({ sources, video: r.video, text: o.text, outDir: path.join(r.dir, "thumbs"), sizes: o.sizes, variants: o.variants,
        fontsDir: this.d.fontsDir, color: brand?.highlightColor ?? p?.render.highlightColor, logo: brand?.logo, handle: brand?.handle || p?.render.handle || undefined, signal });
      this.d.log(`✔ ${files.length} thumbnails made in ${path.join(r.dir, "thumbs")}`);
      return files.map(f => f.file);
    });
  }

  // ------------------------------------------------------------ 4. auto Shorts
  async moments(src: GrowSource, count = 3, minSec = 20, maxSec = 45): Promise<ShortMoment[]> {
    const r = await this.resolve(src);
    const p = r.project;
    return findMoments({ duration: r.duration, lyrics: p?.lyrics ?? r.lyrics?.map(l => ({ ...l, section: "verse" as const })), analysis: p?.analysis,
      energy: p?.lyrics?.length ? undefined : await energyCurve(r.video), count, minSec, maxSec });
  }

  async makeShorts(src: GrowSource, moments: ShortMoment[], o: { hookText?: string; mode?: "auto" | "crop" | "blur"; captions?: boolean } = {}): Promise<string[]> {
    if (!moments.length) throw new Error("Pick at least one moment.");
    return this.task("Shorts", async signal => {
      let r = await this.resolve(src);
      // a music project with a portrait main video: cut from that (no cropping needed)
      if (src.kind === "music" && r.project) {
        const f = projectFormats(r.project);
        const portrait = f.indexOf("9:16");
        if (portrait >= 0 && portrait !== (src.variant ?? 0)) { try { r = await this.resolve({ ...src, variant: portrait as 0 | 1 }); } catch { /* use the one given */ } }
      }
      const brand = r.project?.brandId ? this.brands.get(r.project.brandId) : undefined;
      const out: string[] = [];
      for (const [i, m] of moments.entries()) {
        this.progress(`Cutting Short ${i + 1}/${moments.length}`, i, moments.length);
        const file = path.join(r.dir, "shorts", `short_${i + 1}_${Math.round(m.start)}s.mp4`);
        await cutShort({ video: r.video, start: m.start, end: m.end, out: file, fontsDir: this.d.fontsDir, signal, mode: o.mode,
          lyrics: o.captions === false ? undefined : r.project?.lyrics ?? r.lyrics?.map(l => ({ ...l, section: "verse" as const })),
          render: r.project?.render, hookText: i === 0 || o.hookText ? (o.hookText || r.title) : undefined, handle: brand?.handle || r.project?.render.handle || undefined });
        if (brand?.logo) await brandFinish(file, file.replace(/\.mp4$/, "_brand.mp4"), brand, { intro: false, outro: false, signal }).then(f => { fs.renameSync(f, file); });
        out.push(file);
      }
      this.d.log(`✔ ${out.length} Shorts ready in ${path.dirname(out[0])}`);
      return out;
    });
  }

  /** A Short (or any file made here) goes to Review; it is posted only after approval. */
  async queueClip(file: string, title: string, src: GrowSource): Promise<PostItem> {
    const m = await probe(file);
    const r = await this.resolve(src).catch(() => undefined);
    const caption = r?.project ? this.d.music.caption(r.project) : title;
    const aspect = m.width > m.height ? "16:9" : m.width === m.height ? "1:1" : "9:16";
    return this.d.music.queueFile(file, title, caption, aspect, m.duration, src.kind === "music" ? src.id : "grow", "short", src.kind === "file" ? src.file : undefined);
  }

  // ------------------------------------------------------------ 5. compilations
  compilationSources(): (CompilationItem & { shape: string })[] {
    return this.d.music.list().flatMap(x => {
      try {
        const p = this.d.music.get(x.id), f = projectFormats(p), t = p.song?.title ?? x.title;
        const out: (CompilationItem & { shape: string })[] = [];
        if (p.outputs.full && fs.existsSync(p.outputs.full)) out.push({ file: p.outputs.full, title: t, shape: f[0] });
        if (p.outputs.alt && fs.existsSync(p.outputs.alt)) out.push({ file: p.outputs.alt, title: t, shape: f[1] });
        return out;
      } catch { return []; }
    });
  }

  async compilation(o: { title: string; items: CompilationItem[]; aspect: "16:9" | "9:16" | "1:1"; fade: number; nowPlaying: boolean; repeat: number; brandId?: string }): Promise<{ file: string; chaptersText: string; seconds: number; warnings: string[] }> {
    return this.task("Compilation", async signal => {
      const dir = path.join(this.d.settings().outputDir, "Compilations");
      const out = path.join(dir, `${new Date().toISOString().slice(0, 10)}_${slug(o.title || "playlist")}.mp4`);
      const r = await renderCompilation({ items: o.items, out, aspect: o.aspect, height: o.aspect === "9:16" ? 1920 : 1080, fadeSec: o.fade, nowPlaying: o.nowPlaying,
        repeat: o.repeat, fontsDir: this.d.fontsDir, signal, onProgress: (a, b) => this.progress("Compilation", a, b) });
      let file = r.file;
      const b = o.brandId ? this.brands.get(o.brandId) : undefined;
      if (brandChangesVideo(b)) {
        this.progress("Adding brand", 0, 1);
        file = await brandFinish(r.file, r.file.replace(/\.mp4$/, "_brand.mp4"), b!, { signal });
      }
      const warnings: string[] = [];
      if (r.seconds < 20 * 60) warnings.push(`Only ${Math.round(r.seconds / 60)} minutes: playlist videos of 30-60 min keep viewers longer (more ad breaks after 8 min on YouTube).`);
      if (o.repeat > 1) warnings.push("Songs are repeated: YouTube may see repeated parts as repetitive content. Prefer more different songs.");
      if (o.items.length < 5) warnings.push("Add more songs (8-15 is typical) so it is a real playlist.");
      this.d.log(`✔ Compilation ready (${Math.round(r.seconds / 60)} min, ${r.chapters.length} chapters): ${file}`);
      return { file, chaptersText: r.chaptersText, seconds: r.seconds, warnings };
    });
  }

  // ------------------------------------------------------------ 7. subtitles
  async subtitles(src: GrowSource, langs: string[], burn?: string): Promise<{ srt: string[]; burned?: string }> {
    if (!langs.length) throw new Error("Choose at least one language.");
    return this.task("Subtitles", async signal => {
      const r = await this.resolve(src);
      const lines = r.lyrics ?? [];
      if (!lines.length) throw new Error(src.kind === "music" ? "Time the lyrics first (Music Video step ③)." : "This video has no captions: put a .srt with the same name next to the video.");
      const ai = aiOrFree(this.ai(), "Subtitles", signal);
      if (!ai) throw new Error("Translation needs a Gemini or Claude API key (Settings → Connections).");
      const dir = path.join(r.dir, "subtitles");
      const base = slug(r.title);
      const srt = [writeSrt(lines, path.join(dir, `${base}.en.srt`))];
      let burned: string | undefined;
      for (const [i, code] of langs.entries()) {
        this.progress(`Translating to ${langName(code)}`, i, langs.length + (burn ? 1 : 0));
        const tr = await translateLines(lines.map(l => l.text), code, ai);
        srt.push(writeSrt(lines.map((l, k) => ({ ...l, text: tr[k] })), path.join(dir, `${base}.${code}.srt`)));
        if (burn === code) {
          this.progress(`Burning ${langName(code)} into the video`, langs.length, langs.length + 1);
          burned = await burnDual(r.video, lines, tr, code, path.join(dir, `${base}_${code}.mp4`), this.d.fontsDir, r.project?.render, signal);
        }
      }
      this.d.log(`✔ Subtitles: ${srt.length} languages${burned ? " + one video with two-language lyrics" : ""}. Upload the .srt files in YouTube Studio → Subtitles.`);
      return { srt, burned };
    });
  }

  // ------------------------------------------------------------ 8. calendar
  listCalendar(): CalendarItem[] {
    const items = syncStatus(this.calendar.list(), this.d.music.posts(), id => {
      try { const p = this.d.music.get(id); return p.outputs.full ? "video" : p.audio ? "audio" : "none"; } catch { return "missing"; }
    });
    return items;
  }
  planWeek(o: { start: string; days: number; perDay: number; platforms: Platform[]; ideas: VideoIdea[] }): CalendarItem[] {
    const start = o.start ? new Date(`${o.start}T12:00:00Z`) : new Date();
    if (Number.isNaN(start.getTime())) throw new Error("Pick a start date.");
    const g = this.d.settings().grow;
    this.calendar.add(planWeek({ start, days: o.days, perDay: o.perDay, times: g.postTimes, tz: mainZone(g.markets ?? []), platforms: o.platforms, ideas: o.ideas }));
    return this.listCalendar();
  }
  updateCalendar(id: string, patch: Partial<CalendarItem>): CalendarItem[] { this.calendar.update(id, patch); return this.listCalendar(); }
  removeCalendar(id: string): CalendarItem[] { this.calendar.remove(id); return this.listCalendar(); }

  /** Batch step 1: a music project per planned idea (+ the full song text for Suno when AI is set up). Rows of the same idea share one project. */
  async calendarSongs(ids: string[], writeSong: boolean): Promise<CalendarItem[]> {
    return this.task("Calendar songs", async () => {
      const items = this.calendar.list().filter(x => ids.includes(x.id) && !x.musicId);
      const byKey = new Map<string, string>();
      for (const [i, it] of items.entries()) {
        this.progress(`Song ${i + 1}/${items.length}`, i, items.length);
        const key = `${it.when}|${it.title}`;
        let mid = byKey.get(key);
        if (!mid) {
          const p = this.ideaToMusic({ title: it.title, songTheme: it.idea, genre: it.genre ?? "", hook: it.note ?? "", why: "", format: "music" });
          mid = p.id;
          if (writeSong) {
            try { await this.d.music.writeSong(mid, { idea: it.idea, genre: it.genre ?? "", mood: "", vocal: "", targetMinutes: 3 }); }
            catch (e) { this.d.log(`Song text for "${it.title}": ${(e as Error).message}`, "warn"); }
          }
          byKey.set(key, mid);
        }
        this.calendar.update(it.id, { musicId: mid, status: "making" });
      }
      this.d.log(`✔ ${byKey.size} music project(s) ready. Make each song in Suno and drop the MP3 into its project (Music Video step ②).`);
      return this.listCalendar();
    });
  }

  /** Batch step 2: for projects that have their song: scenes, pictures, clips and the final video, one after another. */
  async calendarVideos(ids: string[]): Promise<CalendarItem[]> {
    return this.task("Calendar videos", async signal => {
      const music = [...new Set(this.calendar.list().filter(x => ids.includes(x.id) && x.musicId).map(x => x.musicId!))];
      const ready = music.filter(id => { try { const p = this.d.music.get(id); return !!p.audio && !p.outputs.full; } catch { return false; } });
      if (!ready.length) throw new Error("No planned video has its song yet. Drop each song file into its music project first.");
      const ai = !!this.ai();
      for (const [i, id] of ready.entries()) {
        if (signal.aborted) break;
        const t = this.d.music.get(id).song?.title ?? id;
        this.progress(`Video ${i + 1}/${ready.length}: ${t}`, i, ready.length);
        try {
          await this.d.music.planStoryboard(id, ai);
          if (!this.d.music.fromWords()) await this.d.music.generateImages(id);
          await this.d.music.animate(id);
          if (this.d.music.canLipSync()) await this.d.music.lipSync(id);
          await this.d.music.render(id, "final");
        } catch (e) { this.d.log(`"${t}": ${(e as Error).message}`, "error"); }
      }
      return this.listCalendar();
    });
  }

  /** Batch step 3: finished Facebook items go to Review with their planned time. Others: post them yourself. */
  toReview(ids: string[]): CalendarItem[] {
    let n = 0;
    for (const it of this.calendar.list().filter(x => ids.includes(x.id) && x.musicId && !x.postId)) {
      if (it.platform !== "facebook") continue;
      let p: MusicProject;
      try { p = this.d.music.get(it.musicId!); } catch { continue; }
      if (!p.outputs.full) continue;
      const item = this.d.music.queuePost(p.id, "full");
      const when = scheduleFor(it.when);
      this.d.music.updatePost(item.id, { title: it.title, scheduledAt: when });
      this.calendar.update(it.id, { postId: item.id });
      n++;
    }
    this.d.log(n ? `${n} video(s) added to Review with their planned time. Approve each one there.` : "Nothing new to send: Facebook items need a finished video.", n ? "info" : "warn");
    return this.listCalendar();
  }

  // ------------------------------------------------------------ 9. analytics
  async refreshStats(): Promise<StatsSnapshot> {
    const s = this.d.settings();
    const snap: StatsSnapshot = { at: Date.now(), rows: [], channels: [], errors: [] };
    const yt = this.d.secret("youtube");
    if (yt || s.grow.youtubeChannelId) {
      try { const r = await youtubeStats(yt ?? "", s.grow.youtubeChannelId, { fetchImpl: this.f, base: this.d.youtubeBase }); snap.channels.push(r.channel); snap.rows.push(...r.rows); }
      catch (e) { snap.errors.push((e as Error).message); }
    }
    const fbToken = this.d.secret("facebook");
    if (s.facebook.pageId || fbToken) {
      try { const r = await facebookStats(s.facebook.pageId, fbToken ?? "", s.facebook.graphVersion, { fetchImpl: this.f, base: this.d.graphBase }); snap.channels.push(r.channel); snap.rows.push(...r.rows); }
      catch (e) { snap.errors.push((e as Error).message); }
    }
    if (!snap.channels.length && !snap.errors.length) snap.errors.push("Connect YouTube (API key + channel ID) or your Facebook Page in Settings → Connections first.");
    this.stats.add(snap);
    this.d.log(`Analytics refreshed: ${snap.rows.length} videos${snap.errors.length ? `, ${snap.errors.length} problem(s)` : ""}.`);
    return snap;
  }
  statsView() {
    const all = this.stats.all(), latest = all.at(-1), prev = all.at(-2);
    if (!latest) return { latest: undefined, insights: [], goals: [], gained: {} as Record<string, number> };
    const gained: Record<string, number> = {};
    if (prev) for (const r of latest.rows) { const o = prev.rows.find(x => x.id === r.id && x.platform === r.platform); if (o) gained[`${r.platform}:${r.id}`] = r.views - o.views; }
    return { latest, insights: insights(latest.rows), goals: goals(latest.channels), gained, previousAt: prev?.at };
  }

  // ------------------------------------------------------------ 10. monetization safety
  async safety(postId: string): Promise<SafetyReport> {
    const item = this.d.music.posts().find(x => x.id === postId);
    if (!item) throw new Error("Post not found.");
    const s = this.d.settings();
    let project: MusicProject | undefined;
    try { project = this.d.music.get(item.project); } catch { /* not a music project */ }
    // what an edit or a Short is made of: file → part of the video (0..1)
    const parts = new Map<string, number>(), out = path.resolve(s.outputDir) + path.sep;
    if (item.kind === "edit" && item.source) parts.set(path.resolve(item.source), 1);
    else if (item.kind === "edit" && item.from !== "repurpose" && this.d.editor) {
      try {
        const e = this.d.editor.get(item.project), total = Math.max(0.1, timelineDuration(e));
        for (const c of e.clips) { const m = e.media.find(x => x.id === c.mediaId); if (m) { const f = path.resolve(m.path); parts.set(f, (parts.get(f) ?? 0) + (c.out - c.in) / (c.speed || 1) / total); } }
      } catch { /* editor project removed */ }
    }
    const repurposed = parts.size ? this.d.repurposed?.([...parts.keys()]) ?? [] : [], known = new Set(repurposed.map(u => u.file));
    const outsideFiles = [...parts.keys()].filter(f => !known.has(f) && !f.startsWith(out) && !this.prints.isMade(f)), share = (files: string[]) => Math.min(1, files.reduce((a, f) => a + (parts.get(f) ?? 0), 0));
    const [m, hashes] = await Promise.all([probe(item.video).catch(() => undefined), frameHashes(item.video).catch(() => [])]);
    const rep = checkPost(item, { discloseAi: s.facebook.discloseAi, license: project?.license, isMusic: !!project, hashes,
      posted: this.prints.all().filter(x => x.kind === "posted"), sameProject: this.d.music.posts().filter(x => x.project === item.project).map(x => x.id), outsideShare: share(outsideFiles), outsideFiles, repurposed, othersShare: share(repurposed.filter(u => !u.own).map(u => u.file)), width: m?.width ?? 0, height: m?.height ?? 0, duration: m?.duration ?? item.duration ?? 0 });
    const own = item.from === "repurpose" ? this.d.clipChecks?.(item.project, item.video) : null;      // Repurpose knows more about its clips than the general check
    if (own) { rep.items = [...own, ...rep.items.filter(i => !["disclose", "license", "original"].includes(i.id))]; rep.ok = !rep.items.some(i => i.level === "fail"); }
    const file = path.join(this.d.dataDir, "safety.json");
    let all: Record<string, SafetyReport> = {};
    try { all = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* first one */ }
    all[postId] = rep;
    fs.mkdirSync(this.d.dataDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(all));
    return rep;
  }
  safetyReports(): Record<string, SafetyReport> { try { return JSON.parse(fs.readFileSync(path.join(this.d.dataDir, "safety.json"), "utf8")); } catch { return {}; } }

  /**
   * Approve & post, with the safety check first: a failed check blocks posting; warnings must be accepted
   * by the user (the UI shows them and asks). Posting itself is MusicService.approvePost.
   */
  async approve(postId: string, acceptWarnings: boolean): Promise<{ posts: PostItem[]; report: SafetyReport; posted: boolean }> {
    const report = await this.safety(postId);
    const fails = report.items.filter(i => i.level === "fail"), warns = report.items.filter(i => i.level === "warn");
    if (fails.length) throw new Error(`Not posted. Fix first: ${fails.map(f => `${f.label}: ${f.detail}`).join(" ")}`);
    if (warns.length && !acceptWarnings) return { posts: this.d.music.posts(), report, posted: false };
    const posts = await this.d.music.approvePost(postId);
    const it = posts.find(x => x.id === postId);
    if (it?.status === "posted") await this.prints.add(it.video, "posted", it.title, it.id);
    return { posts, report, posted: it?.status === "posted" };
  }

  // ------------------------------------------------------------ 11. release export
  async release(musicId: string, meta: ReleaseMeta, cover?: string) {
    return this.task("Release", async signal => {
      const p = this.d.music.get(musicId);
      const r = await exportRelease(p, { ...meta, artist: meta.artist || this.d.settings().grow.artist }, p.license, { cover, signal });
      this.d.log(`✔ Release files ready: ${r.dir}`);
      return r;
    });
  }
}
