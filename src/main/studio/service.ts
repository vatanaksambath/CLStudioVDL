// Repurpose Studio: one service for the app's window (IPC) and for the local REST API.
// Finds videos -> a person confirms the rights -> download -> 9:16 clips -> checklist -> ZIP, Review & Post or the Video Editor.
// Nothing is posted from here: clips only go to Review, and Review posts only after the user approves each one.
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import {
  SOURCE_PLATFORMS, cleanOptions, postText, type ClipPatch, type ClipSource, type DiscoveryResult, type QueuePage, type QueueQuery, type RepurposeOptions, type RightsInput,
  type SourcePlatform, type SourceVideo, type StudioClip, type StudioJob, type StudioSettings, type TrendQuery, type Watch, VOICES,
} from "../../shared/studio";
import type { CheckItem, RepurposeUse } from "../../shared/grow";
import type { PostItem } from "../../shared/music";
import type { SecretName, Settings } from "../../shared/types";
import { aiWithKey, type AiJson, type AiKeys } from "../grow/ai";
import { ffmpeg, mediaDuration } from "../music/ffmpeg";
import { hearOrOwn } from "../ai/free";
import { transcribeWithGemini } from "../editor/captions";
import { ADAPTERS, givesFiles, noFile, type AdapterContext, type SourceAdapter } from "./adapters/index";
import { StudioApi, type ApiStatus } from "./api";
import { writeBundle, type BundleClip } from "./bundle";
import { blocking, rightsCheck } from "./checklist";
import { Discovery } from "./discover";
import { StudioError, errorInfo, makeHttp, sleep } from "./http";
import { JobManager } from "./jobs";
import { Library } from "./library";
import type { Listener } from "./localize";
import { ClipMaker } from "./make";
import { loadFaceFinder, type FaceFinder } from "./pico";
import { Scheduler, WatchStore, type WatchInput } from "./schedule";
import { geminiSpeaker, type Speaker } from "./tts";

const BASES: Record<Parameters<AdapterContext["base"]>[0], string> = {
  youtube: "https://www.googleapis.com/youtube/v3", graph: "https://graph.facebook.com", bilibili: "https://api.bilibili.com", bilibiliSearch: "https://s.search.bilibili.com",
  tiktokWeb: "https://www.tiktok.com", youtubeWeb: "https://www.youtube.com",
  archive: "https://archive.org", commons: "https://commons.wikimedia.org", nasa: "https://images-api.nasa.gov", peertube: "https://sepiasearch.org",
};

export interface StudioDeps {
  settings(): Settings;
  updateSettings(p: Partial<Settings>): Settings;
  keys(): AiKeys;
  secret(n: SecretName): string | undefined;
  setSecret(n: SecretName, value: string): void;
  dataDir: string;                              // <app data>/studio
  fontsDir: string;
  faceFile: string;
  version: string;
  queueFile(video: string, title: string, caption: string, aspect: string, duration: number, project: string, from: "repurpose"): PostItem;
  fileInUse?(file: string): boolean;            // a post in Review or a Video Editor project needs this file
  editor?: { create(name: string, aspect: "9:16"): { id: string }; importMedia(id: string, files: string[], add: boolean): Promise<unknown> };
  /** Hears a sound on this computer, for captions without a key. Null = its model has to be downloaded first. */
  ear?(): Listener | null;
  /** The free voices of this computer, for an AI voice without a key. Null = they have to be downloaded first. */
  freeVoice?(names: string[]): Speaker | null;
  log(msg: string, level?: "info" | "warn" | "error"): void;
  emit(channel: string, data: unknown): void;
  // replaced in tests (and by the UI test's local fake services)
  fetchImpl?: typeof fetch; bases?: Partial<typeof BASES>; adapters?: SourceAdapter[]; aiJson?: AiJson; listener?: Listener; speaker?: Speaker; wait?: typeof sleep;
}

export interface SourceStatus { id: string; name: string; kind: SourceAdapter["kind"]; platforms: SourcePlatform[]; missing: string | null }
export interface PlatformStatus { id: SourcePlatform; name: string; group: string; on: boolean; can: Record<"trending" | "keyword" | "hashtag" | "creator" | "links" | "files", string | null> }    // text = the adapter that does it
export interface StudioState { sources: SourceStatus[]; platforms: PlatformStatus[]; watches: Watch[]; jobs: StudioJob[]; counts: QueuePage["counts"]; root: string; api: ApiStatus; ai: boolean; hears: boolean; speaks: boolean; /** The AI voice speaks with the free voices of this computer (no key). */ freeVoices: boolean }
export interface DownloadRequest { auto_repurpose?: boolean; options?: Partial<RepurposeOptions> & { preset?: string }; concurrency?: number }

export class StudioService {
  readonly library: Library;
  readonly discovery: Discovery;
  readonly watches: WatchStore;
  readonly scheduler: Scheduler;
  readonly jobs: JobManager;
  readonly maker: ClipMaker;
  readonly api: StudioApi;
  private ctx: AdapterContext;
  private finder: FaceFinder | null | undefined;

  constructor(private d: StudioDeps) {
    const studio = () => { const { hasTikhubKey: _a, hasDtkKey: _b, ...s } = d.settings().studio; return s as StudioSettings; }, fetchImpl = d.fetchImpl ?? fetch, wait = d.wait ?? sleep;
    this.ctx = {
      http: makeHttp({ fetchImpl, wait }), studio, secret: d.secret, facebook: () => d.settings().facebook, fetchImpl, wait, now: () => Date.now(),
      base: n => (d.bases?.[n] ?? BASES[n]).replace(/\/+$/, ""),
    };
    this.library = new Library(path.join(d.dataDir, "sources.json"), () => studio().accounts, () => d.emit("studio:library", null));
    this.discovery = new Discovery({ ctx: this.ctx, library: this.library, dir: d.dataDir, ai: () => this.ai(), adapters: d.adapters, log: d.log });
    this.watches = new WatchStore(d.dataDir, w => d.emit("studio:watches", w));
    this.scheduler = new Scheduler(this.watches, async w => { const r = await this.discovery.runWatch(w); this.pictures(r.items); return r; });
    this.maker = new ClipMaker({
      root: () => this.root(), dataDir: d.dataDir, fontsDir: d.fontsDir, ctx: this.ctx, adapters: d.adapters, library: this.library, studio, ai: () => this.ai(), listener: () => this.listener(), speaker: () => this.speaker(),
      finder: () => (this.finder === undefined ? (this.finder = loadFaceFinder(d.faceFile)) : this.finder), niche: () => d.settings().grow.niche, aiMade: () => d.settings().facebook.discloseAi, inUse: f => d.fileInUse?.(f) ?? false, log: d.log,
    });
    this.jobs = new JobManager({
      dir: path.join(d.dataDir, "jobs"), work: this.maker, source: id => this.library.get(id), requireRights: id => this.library.requireRights(id),
      noFile: v => (v.platform === "upload" || (v.file && fs.existsSync(v.file)) || givesFiles(this.ctx, v.platform, d.adapters) ? null : noFile(v.platform)), downloadsAtOnce: () => studio().downloadsAtOnce,
      changed: j => d.emit("studio:job", j), log: d.log,
    });
    this.api = new StudioApi({ service: this, version: d.version, token: () => this.token(), log: d.log });
  }

  /** Auto-fetch and the local API (when it is switched on). Called once the window is ready. */
  async start(): Promise<void> {
    this.scheduler.start();
    void this.scheduler.tick();
    if (this.d.settings().studio.apiEnabled) await this.api.start(this.d.settings().studio.apiPort).catch(e => this.d.log(`Local API: ${errorInfo(e).message}`, "error"));
  }
  async stop(): Promise<void> { this.scheduler.stop(); await this.api.stop(); await this.jobs.stopAll(); }

  root(): string { return path.join(this.d.settings().outputDir, "Studio"); }
  private ai(): AiJson | undefined { if (this.d.aiJson) return this.d.aiJson; return aiWithKey(this.d.settings().ai, this.d.keys()); }
  private listener(): Listener | undefined {
    if (this.d.listener) return this.d.listener;
    const key = this.d.keys().geminiKey, own = this.d.ear?.() ?? undefined;
    return key ? (audio, seconds) => hearOrOwn(() => transcribeWithGemini(audio, key, this.d.settings().ai.geminiModel, seconds), own && (() => own(audio, seconds)), this.d.log) : own;
  }
  private speaker(): Speaker | undefined {
    if (this.d.speaker) return this.d.speaker;
    const key = this.d.keys().geminiKey;
    return key ? geminiSpeaker(key, this.d.settings().studio.ttsModel, "a warm, lively storyteller voice") : this.d.freeVoice?.(VOICES.map(v => v.id)) ?? undefined;
  }

  // ------------------------------------------------------------ overview
  state(): StudioState {
    const list = this.d.adapters ?? ADAPTERS, c = this.ctx, s = this.d.settings().studio, ready = (a: SourceAdapter, p: SourcePlatform) => a.platforms.includes(p) && !a.missing(c, p);
    const by = (p: SourcePlatform, test: (a: SourceAdapter) => boolean) => list.find(a => ready(a, p) && test(a))?.name ?? null;
    return {
      sources: list.map(a => ({ id: a.id, name: a.name, kind: a.kind, platforms: a.platforms, missing: a.missing(c) })),
      platforms: SOURCE_PLATFORMS.filter(p => p.id !== "upload").map(p => ({
        id: p.id, name: p.name, group: p.group, on: !s.disabled.includes(p.id),
        can: { ...(Object.fromEntries((["trending", "keyword", "hashtag", "creator"] as const).map(m => [m, by(p.id, a => !!a.discover && a.modes(p.id).includes(m))])) as Record<"trending" | "keyword" | "hashtag" | "creator", string | null>), links: by(p.id, a => !!a.byLink), files: givesFiles(c, p.id, list)?.name ?? null },
      })),
      watches: this.watches.all(), jobs: this.jobs.list(), counts: this.library.query({ per_page: 1 }).counts, root: this.root(), api: this.api.status(), ai: !!this.ai(), hears: !!this.listener(), speaks: !!this.speaker(), freeVoices: !this.d.speaker && !this.d.keys().geminiKey,
    };
  }

  /** "Test" in Repurpose → Sources and in Settings: one small request that costs nothing. */
  async testSource(id: string): Promise<string> {
    const a = (this.d.adapters ?? ADAPTERS).find(x => x.id === id);
    if (!a) throw new StudioError("not_found", "Unknown source.", { retryable: false });
    const missing = a.missing(this.ctx);
    if (missing) throw new StudioError("not_ready", missing, { retryable: false });
    return a.check ? a.check(this.ctx) : "Ready: this source needs no key.";
  }

  // ------------------------------------------------------------ finding videos
  /** Preview pictures load in the background, so the list appears at once. */
  private pictures(items: SourceVideo[]) { void this.discovery.thumbs(items).then(n => { if (n) this.d.emit("studio:library", null); }).catch(() => undefined); }
  async trends(q: TrendQuery): Promise<DiscoveryResult> { const r = await this.discovery.trends(q); this.pictures(r.items); return r; }
  async links(text: string): Promise<DiscoveryResult> { const r = await this.discovery.links(text); this.pictures(r.items); return r; }
  topics(p: SourcePlatform | "all", region: string) { return this.discovery.topics(p, region); }
  queue(q: QueueQuery): QueuePage { return this.library.query(q); }
  /** These videos as they are now. Ids that are not in the list (any more) are left out. */
  videos(ids: string[]): SourceVideo[] { return ids.filter(id => this.library.has(id)).map(id => this.library.get(id)); }
  saveWatch(w: WatchInput): Watch { return this.watches.upsert(w); }
  removeWatch(id: string): Watch[] { return this.watches.remove(id); }
  runWatch(id: string): Promise<DiscoveryResult> { return this.scheduler.runNow(this.watches.get(id)); }

  async upload(files: string[]): Promise<{ added: SourceVideo[]; known: SourceVideo[]; errors: string[] }> {
    const added: SourceVideo[] = [], known: SourceVideo[] = [], errors: string[] = [];
    for (const f of files) try { const r = await this.maker.upload(f); (r.known ? known : added).push(r.source); } catch (e) { errors.push(errorInfo(e).message); }
    if (!added.length && !known.length && errors.length) throw new StudioError("bad_request", errors.join(" "), { retryable: false });
    return { added, known, errors };
  }
  attach(id: string, file: string): Promise<SourceVideo> { return this.maker.attach(id, file); }
  removeSources(ids: string[]): void { this.library.remove(ids); }

  // ------------------------------------------------------------ rights: only a person in the app confirms them, never the API
  setRights(ids: string[], r: RightsInput): { done: string[]; errors: { id: string; title: string; message: string }[] } {
    const done: string[] = [], errors: { id: string; title: string; message: string }[] = [];
    for (const id of ids) try { this.maker.writeMeta(this.library.setRights(id, r)); done.push(id); }
    catch (e) { const i = errorInfo(e); if (ids.length === 1) throw e; errors.push({ id, title: this.library.has(id) ? this.library.get(id).title : id, message: i.hint ? `${i.message} ${i.hint}` : i.message }); }
    return { done, errors };
  }

  // ------------------------------------------------------------ jobs
  download(ids: string[], r: DownloadRequest = {}, batch?: boolean): StudioJob {
    return this.jobs.create(ids, { type: "download", options: r.auto_repurpose ? cleanOptions(r.options) : null, concurrency: r.concurrency, batch });
  }
  repurpose(ids: string[], options?: Partial<RepurposeOptions> & { preset?: string }): StudioJob {
    const o = cleanOptions(options);
    for (const f of [o.music, o.narration_file, o.pip?.file, ...o.broll]) if (f && !fs.existsSync(f)) throw new StudioError("bad_request", `File not found: ${path.basename(f)}`, { retryable: false });
    return this.jobs.create(ids, { type: "repurpose", options: o });
  }
  private optionsOf(j: StudioJob): RepurposeOptions { return j.options ?? cleanOptions(); }
  private sourceOf(id: string): SourceVideo | null { return this.library.has(id) ? this.library.get(id) : null; }

  /** The job with the checklist worked out again (rights can end, texts can change). */
  job(id: string): StudioJob {
    const j = this.jobs.get(id);
    if (!this.jobs.isRunning(id)) for (const i of j.items) for (const c of i.clips) if (c.outputs.length) c.checks = this.maker.check(c, this.optionsOf(j), j, this.sourceOf(i.source_id));
    return j;
  }
  patchClip(clipId: string, p: ClipPatch): Promise<StudioClip> {
    return this.jobs.onClip(clipId, false, (x, clip) => this.maker.change(this.library.requireRights(x.item.source_id), this.optionsOf(x.job), clip, p, x.job));
  }
  /** The source file and its facts, for trimming and moving the picture. */
  clipSource(clipId: string): Promise<ClipSource> { const { job, item, clip } = this.jobs.findClip(clipId); return this.maker.sourceOf(this.library.get(item.source_id), this.optionsOf(job), clip); }
  renderClip(clipId: string): Promise<StudioClip> {
    return this.jobs.onClip(clipId, true, async (x, clip) => { await this.maker.render(this.library.requireRights(x.item.source_id), this.optionsOf(x.job), clip, x.item.clips.indexOf(clip), x.job, x.signal, pct => x.stage("rendering_clips", pct), x.item.notes); clip.status = "ready"; clip.progress_pct = 100; });
  }
  /** Own voice recorded in the window -> a file next to the clip. The window's recorder writes no length into the file, so it is copied once with ffmpeg. */
  async saveRecording(clipId: string, data: Uint8Array, ext: string): Promise<string> {
    const { job, clip } = this.jobs.findClip(clipId), kind = /^(webm|wav|ogg|mp4|m4a)$/.test(ext) ? ext : "webm", f = path.join(this.maker.clipsDir(job), "data", `${clip.clip_id}-own-${Date.now()}.${kind}`), raw = `${f}.raw`;
    const empty = new StudioError("bad_request", "The recording is empty. Check the microphone.", { retryable: false });
    if (data.byteLength < 1000) throw empty;
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(raw, data);
    try { await ffmpeg(["-i", raw, "-map", "0:a", "-c", "copy", f]); if ((await mediaDuration(f)) < 0.5) throw empty; }
    catch (e) { fs.rmSync(f, { force: true }); throw e instanceof StudioError ? e : new StudioError("corrupt_file", "The recording cannot be read.", { retryable: false, hint: "Record it again, or choose a sound file." }); }
    finally { fs.rmSync(raw, { force: true }); }
    return f;
  }

  // ------------------------------------------------------------ export
  /** ZIP with all finished clips. Refused while a checklist has a blocking problem (rights, credit, not rendered again). */
  async zip(jobId: string): Promise<{ file: string; size_mb: number; clips: number }> {
    const j = this.job(jobId), clips: BundleClip[] = j.items.flatMap(i => i.clips.filter(c => c.status === "ready" && c.outputs.length).map(clip => ({ clip, source: this.sourceOf(i.source_id), item_id: i.item_id })));
    if (this.jobs.isRunning(jobId)) throw new StudioError("conflict", "The job is still running.", { retryable: true, hint: "Wait until it is done." });
    const bad = clips.flatMap(c => blocking(c.clip.checks).map(k => ({ clip: c.clip, k })));
    if (bad.length) throw new StudioError("checklist_failed", `${bad.length === 1 ? "One thing" : `${bad.length} things`} to fix before the export: ${[...new Set(bad.map(b => `${b.k.label}: ${b.k.detail}`))].slice(0, 3).join(" ")}`, { retryable: true });
    const r = await writeBundle(j, clips, path.join(this.root(), "exports", `${j.job_id}.zip`), this.d.version);
    this.d.log(`✔ Export ready: ${r.file} (${clips.length} clips, ${r.size_mb} MB)`);
    return { file: r.file, size_mb: r.size_mb, clips: clips.length };
  }
  private ready(clipId: string): { clip: StudioClip; job: StudioJob; source: SourceVideo } {
    const { job, item, clip } = this.jobs.findClip(clipId), source = this.library.requireRights(item.source_id);
    if (clip.status !== "ready" || !clip.outputs.length) throw new StudioError("conflict", "This clip is not finished yet.", { retryable: true });
    clip.checks = this.maker.check(clip, this.optionsOf(job), job, source);
    const bad = blocking(clip.checks);
    if (bad.length) throw new StudioError("checklist_failed", bad.map(b => `${b.label}: ${b.detail}`).join(" "), { retryable: true });
    return { clip, job, source };
  }
  /** Adds the clip to Review & Post (Facebook file first). It is posted only after the user approves it there. */
  toReview(clipId: string): PostItem {
    const { clip } = this.ready(clipId), o = clip.outputs.find(x => x.preset === "facebook_reels_9_16") ?? clip.outputs.find(x => x.preset === "all_9_16") ?? clip.outputs[0];
    return this.d.queueFile(o.file, clip.hook_title || "Clip", postText(clip), "9:16", clip.duration_sec, `studio:${clip.clip_id}`, "repurpose");
  }
  async toEditor(clipId: string): Promise<string> {
    if (!this.d.editor) throw new StudioError("not_supported", "The Video Editor is not available.");
    const { clip } = this.ready(clipId), p = this.d.editor.create(clip.hook_title.slice(0, 40) || "Clip", "9:16");
    await this.d.editor.importMedia(p.id, [clip.outputs[0].file], true);
    return p.id;
  }
  /** For the safety check in Review: rights, credit, AI label and own value of a clip made here. null = not from here (any more). */
  postChecks(project: string, video?: string): CheckItem[] | null {
    if (!project.startsWith("studio:")) return null;
    try {
      const { job, item, clip } = this.jobs.findClip(project.slice(7)), out = this.maker.check(clip, this.optionsOf(job), job, this.sourceOf(item.source_id)).filter(c => ["rights", "credit", "ai", "value", "music"].includes(c.id));
      if (video && !clip.outputs.some(o => path.resolve(o.file) === path.resolve(video))) out.push({ id: "version", label: "Older version", level: "warn", detail: "You made this clip again after you sent it here. To post the new one, send it again from Repurpose and remove this one." });
      return out;
    }
    catch { return [{ id: "rights", label: "Rights", level: "warn", detail: "The Repurpose job of this clip was removed, so the app cannot check the rights again. Post it only if you still have the permission." }]; }
  }
  /** Which of these files come from Repurpose (clips and downloaded videos), whose they are, and may they still be used? For videos that other pages make from them. */
  usedIn(files: string[]): RepurposeUse[] {
    const root = path.resolve(this.root()) + path.sep, clips = this.jobs.list().flatMap(j => j.items.flatMap(item => item.clips.map(clip => ({ item, clip }))));
    return [...new Set(files.map(f => path.resolve(f)))].flatMap((file): RepurposeUse[] => {
      const inside = file.startsWith(root), hit = inside ? clips.find(x => path.basename(file).startsWith(x.clip.clip_id)) : undefined;
      const v = hit ? this.sourceOf(hit.item.source_id) : this.library.all().find(x => x.file && path.resolve(x.file) === file) ?? null;
      if (!v) return inside ? [{ file, title: hit?.clip.hook_title || path.basename(file), own: null, credit: "", names: [], rights: { id: "rights", label: "Rights", level: "warn", detail: "This Repurpose video is not in the list any more, so the app cannot check the rights again. Post it only if you still have the permission." } }] : [];
      const credit = v.rights_status === "licensed" || v.rights_status === "approved" ? (hit?.clip.attribution || v.rights?.attribution || "").trim() : "";
      return [{ file, title: hit?.clip.hook_title || v.title, own: v.rights_status === "owned", credit, names: [credit, v.author.name].filter(n => n && n !== "unknown"), rights: rightsCheck(v) }];
    });
  }

  // ------------------------------------------------------------ local API
  private token(): string {
    const have = this.d.secret("studioApi");
    if (have) return have;
    const t = `cls_${randomBytes(24).toString("base64url")}`;
    this.d.setSecret("studioApi", t);
    return t;
  }
  apiKey(): string { return this.token(); }
  newApiKey(): string { this.d.setSecret("studioApi", `cls_${randomBytes(24).toString("base64url")}`); return this.token(); }
  async setApi(on: boolean, port?: number): Promise<ApiStatus> {
    const s = this.d.updateSettings({ studio: { ...this.d.settings().studio, apiEnabled: on, ...(port ? { apiPort: port } : {}) } }).studio;
    await this.api.stop();
    if (on) await this.api.start(s.apiPort);
    return this.api.status();
  }
}
