// From a source video to finished clips: gets the file, looks and listens, plans the clips, writes the words, makes the voice, renders and checks.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { shortCredit, orientationOf, presetSpec, type ClipPatch, type ClipPreset, type ClipSource, type RepurposeOptions, type SourceVideo, type StudioClip, type StudioJob, type StudioSettings, type TimedText } from "../../shared/studio";
import type { MediaItem } from "../../shared/editor";
import type { AiJson } from "../grow/ai";
import { frameHashes, similarity } from "../grow/safety";
import { ffmpeg, loudness, mediaDuration } from "../music/ffmpeg";
import { probe, thumbnail } from "../editor/media";
import { firstThatWorks, type AdapterContext, type Note, type SourceAdapter } from "./adapters/index";
import { makeSource } from "./adapters/normalize";
import { inspect, listen, planClips, type Signals, type SourceInfo, type Span } from "./analyze";
import { shortCaptions, tidyTimes } from "./captions";
import { checkClip, facesCovered, type RenderFacts } from "./checklist";
import { downloadVideo } from "./download";
import { StudioError, errorInfo } from "./http";
import type { ItemContext, JobWork } from "./jobs";
import { readJson, sha256, writeJson, type Library } from "./library";
import { hear, partPictures, pickMoments, simpleWords, translate, writeWords, type Listener } from "./localize";
import type { FaceFinder } from "./pico";
import { HOOK_CARD, OUTRO, mapLines, outFps, renderClip, timeline, toSource, voiceRoom, type Timeline } from "./render";
import { chooseLayout, cropWidth, grayFrames, lookAt, type Look } from "./track";
import { voiceCaptions, voiceThatFits, type Speaker } from "./tts";

export interface MakerDeps {
  root(): string;                               // the Studio folder in the user's output folder
  dataDir: string;                              // cache and small files of the app
  fontsDir: string;
  ctx: AdapterContext;
  adapters?: SourceAdapter[];
  library: Library;
  studio(): StudioSettings;
  ai(): AiJson | undefined;
  listener(): Listener | undefined;             // hears what is said (Gemini, or the free speech model on this computer)
  speaker(): Speaker | undefined;               // AI voice (Gemini, or the free voices on this computer)
  finder(): FaceFinder | null;
  niche(): string;
  aiMade(): boolean;                            // the user's own videos are made with AI
  inUse(file: string): boolean;                 // waits in Review, or is used in the Video Editor
  log(msg: string, level?: "info" | "warn" | "error"): void;
}
interface ClipData { facts: RenderFacts; voice: { key: string; seconds: number; ai: boolean } | null }
const NO_FACTS: RenderFacts = { aiVoice: false, ownVoice: false, covered: 0, sourceLines: 0, music: null, broll: 0, pip: false, notes: [] };

const safeId = (s: string) => s.replace(/[^\w.-]+/g, "_").replace(/^\.+/, "").slice(0, 80) || "video";
const today = () => new Date().toISOString().slice(0, 10);
const said = (lines: TimedText[], s: Span) => lines.filter(l => l.end > s.start + 0.2 && l.start < s.end - 0.2).map(l => l.text).join(" ");

/** Captions of a clip that was trimmed: the old ones (also changed by hand) stay where they belong; new parts get the lines of the transcript. */
export function recut(caps: TimedText[], a: Timeline, b: Timeline, lines: TimedText[]): TimedText[] {
  const old = caps.flatMap(c => { const s = toSource(a, c.start + 0.01), e = toSource(a, Math.max(c.start + 0.02, c.end - 0.02)); return s === null || e === null || e < s ? [] : [{ start: s, end: e + 0.02, text: c.text }]; });
  const fresh = shortCaptions(lines).filter(l => { const m = (l.start + l.end) / 2; return !a.parts.some(p => m >= p.src.start && m <= p.src.end); });
  return tidyTimes([...mapLines(old, b), ...mapLines(fresh, b)], b.total - b.outro);
}

export class ClipMaker implements JobWork {
  private looks = new Map<string, Look>();
  private loading = new Map<string, Promise<unknown>>();         // downloads that run now, by source id
  constructor(private d: MakerDeps) {}

  // ------------------------------------------------------------ files
  /** Path inside the Studio folder, with "/" on every system (for the API). */
  rel(file: string): string { const r = path.relative(this.d.root(), file); return r.startsWith("..") || path.isAbsolute(r) ? file : r.split(path.sep).join("/"); }
  private place(platform: string, id: string, ext = ".mp4") { return path.join(this.d.root(), "storage", platform, today(), `${safeId(id)}${ext}`); }
  private meta(file: string) { return file.replace(/\.\w+$/, ".json"); }
  clipsDir(job: StudioJob) { return path.join(this.d.root(), "clips", job.job_id); }
  private dataFile(job: StudioJob, clip: StudioClip) { return path.join(this.clipsDir(job), "data", `${clip.clip_id}.json`); }

  /** Record of the source and its rights, next to the video file. */
  writeMeta(v: SourceVideo): string | null {
    if (!v.file || !fs.existsSync(v.file)) return null;
    const { thumbnail_file: _t, media_url: _m, ...rest } = v, f = this.meta(v.file);
    writeJson(f, { ...rest, file: path.basename(v.file) });
    return f;
  }

  /** The same video in two jobs is loaded once: the second job waits for the first one's file. */
  async download(source: SourceVideo, x: ItemContext): Promise<{ source_file: string; metadata_file: string | null }> {
    for (let other = this.loading.get(source.id); other; other = this.loading.get(source.id)) await other.catch(() => undefined);
    const p = this.load(source, x);
    this.loading.set(source.id, p);
    try { return await p; } finally { this.loading.delete(source.id); }
  }
  private async load(source: SourceVideo, x: ItemContext): Promise<{ source_file: string; metadata_file: string | null }> {
    const paths = (v: SourceVideo) => { const m = this.writeMeta(v); return { source_file: this.rel(v.file!), metadata_file: m ? this.rel(m) : null }; };
    if (source.file && fs.existsSync(source.file)) { x.stage("already_downloaded", 100); return paths(source); }
    if (source.platform === "upload") throw new StudioError("no_media_link", "This file is not on the disk any more.", { retryable: true, hint: "Use \"Attach file\" to add it again." });
    x.stage("finding_link", 2);
    const notes: Note[] = [], own = source.rights_status === "owned";
    let out = this.place(source.platform, source.video_id);
    // the link is asked for right before the download, because these links expire; when one source's file cannot be loaded, the next source is asked
    const { value: m } = await firstThatWorks<MediaItem>(this.d.ctx, source.platform, "media", undefined, async a => {
      const link = await a.media!(source, own, this.d.ctx, x.signal);
      if (!link) return null;
      out = this.place(source.platform, source.video_id, link.ext);
      return downloadVideo(link, out, { fetchImpl: this.d.ctx.fetchImpl, signal: x.signal, wait: this.d.ctx.wait, onPause: () => x.stage("site_pause", 3), onProgress: (done, total) => x.stage("fetching_stream", total ? 4 + (90 * done) / total : 20) });
    }, notes, this.d.adapters);
    x.stage("checking_file", 95);
    const v = await this.adopt(source.id, out, m);
    if (v.duplicate_of) x.item.notes.push(`Same video as "${this.titleOf(v.duplicate_of)}", which is already in your list.`);
    return paths(v);
  }
  private titleOf(id: string) { return this.d.library.has(id) ? this.d.library.get(id).title.slice(0, 60) : id; }

  /** Takes a file into the list: size, length, fingerprint, doubles, preview picture, record file. */
  async adopt(id: string, file: string, m: MediaItem, hash?: string): Promise<SourceVideo> {
    const content_hash = hash ?? (await sha256(file)), dir = this.cache(content_hash), prints = await frameHashes(file).catch(() => []);
    writeJson(path.join(dir, "frames.json"), prints);
    let twin = this.d.library.sameFile(content_hash, id)?.id ?? null;
    if (!twin && prints.length) twin = this.d.library.all().find(v => {
      if (v.id === id || !v.content_hash || !v.file || (v.duration && Math.abs(v.duration - m.duration) > Math.max(2, m.duration * 0.1))) return false;
      const b = readJson<string[]>(path.join(this.cache(v.content_hash), "frames.json"), []);
      return b.length > 0 && Math.min(similarity(prints, b), similarity(b, prints)) >= 0.92;
    })?.id ?? null;
    const have = this.d.library.get(id);
    let thumb = have.thumbnail_file;
    if (!thumb || !fs.existsSync(thumb)) { thumb = path.join(this.d.dataDir, "thumbs", `${safeId(id)}.jpg`); await thumbnail({ ...m, path: file }, Math.min(1, m.duration / 3), thumb, 360).catch(() => { thumb = null; }); }
    const v = this.d.library.patch(id, { file, content_hash, duplicate_of: twin, duration: Math.round(m.duration * 100) / 100, dimensions: { width: m.width, height: m.height }, orientation: orientationOf(m.width, m.height), thumbnail_file: thumb });
    this.writeMeta(v);
    return v;
  }
  private async readable(file: string): Promise<MediaItem> {
    const m = await probe(file).catch(() => null);
    if (!m || m.kind !== "video" || !m.width) throw new StudioError("corrupt_file", `"${path.basename(file)}" is not a video that the app can read.`, { retryable: false, hint: "Use mp4, mov, webm, mkv or m4v." });
    return m;
  }
  /** No second copy on the disk when possible (hard link), else a copy. */
  private bring(from: string, to: string) {
    if (path.resolve(from) === path.resolve(to)) return;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.rmSync(to, { force: true });
    try { fs.linkSync(from, to); } catch { fs.copyFileSync(from, to); }
  }
  /** A video from the user's computer. The same file is never added twice. */
  async upload(file: string): Promise<{ source: SourceVideo; known: boolean }> {
    const m = await this.readable(file), hash = await sha256(file), id = `upload_${hash.slice(0, 12)}`, twin = this.d.library.has(id) ? this.d.library.get(id) : this.d.library.sameFile(hash, "");
    if (twin?.file && fs.existsSync(twin.file)) return { source: twin, known: true };
    const out = this.place("upload", hash.slice(0, 12), path.extname(file).toLowerCase() || ".mp4");
    this.bring(file, out);
    if (!this.d.library.has(id)) this.d.library.upsert([{ ...makeSource({ platform: "upload", video_id: hash.slice(0, 12), source_url: "", title: path.basename(file, path.extname(file)).replace(/[_]+/g, " ").trim(), author: { name: this.d.studio().handle || "My files" } }), adapter: "file", found_by: "file" }]);
    return { source: await this.adopt(id, out, m, hash), known: false };
  }
  /** The original file for a video that was found online (from the owner, or the user's own phone). */
  async attach(id: string, file: string): Promise<SourceVideo> {
    const v = this.d.library.get(id), m = await this.readable(file), out = this.place(v.platform, v.video_id, path.extname(file).toLowerCase() || ".mp4");
    this.bring(file, out);
    return this.adopt(id, out, m);
  }

  // ------------------------------------------------------------ what the app knows about a file (kept, so nothing is done or paid for twice)
  private cache(hash: string) { return path.join(this.d.dataDir, "cache", hash.slice(0, 20)); }
  private async key(v: SourceVideo): Promise<string> {
    if (!v.file || !fs.existsSync(v.file)) throw new StudioError("no_media_link", "The video file is not on the disk any more.", { retryable: true, hint: "Press Retry to download it again, or use \"Attach file\"." });
    return v.content_hash ?? this.d.library.patch(v.id, { content_hash: await sha256(v.file) }).content_hash!;
  }
  private async cached<T>(key: string, name: string, make: () => Promise<T>): Promise<T> {
    const f = path.join(this.cache(key), `${name}.json`), have = readJson<T | null>(f, null);
    if (have !== null) return have;
    const v = await make();
    writeJson(f, v);
    return v;
  }
  private facts(key: string, file: string) { return this.cached(key, "info", () => inspect(file)).then(async info => ({ info, signals: await this.cached<Signals>(key, "signals", () => listen(file, info)) })); }

  /** What is said in the video. Empty when nobody speaks, or no key is there to listen. */
  private async talk(key: string, file: string, info: SourceInfo, signals: Signals, o: { signal?: AbortSignal; notes: string[]; onPart?: (d: number, t: number) => void }): Promise<TimedText[]> {
    const have = readJson<TimedText[] | null>(path.join(this.cache(key), "talk.json"), null);
    if (have) return have;
    const ear = this.d.listener();
    if (!info.hasAudio) return [];
    if (!ear) { o.notes.push("No automatic captions: get the free speech model in \"Make clips\", or add a Gemini key (free) in Settings → Connections. You can also type captions in \"Change clip\"."); return []; }
    try {
      const lines = await hear(file, info, signals.silences, ear, path.join(this.cache(key), "hear"), o);
      writeJson(path.join(this.cache(key), "talk.json"), lines);
      return lines;
    } catch (e) {
      const i = errorInfo(e);
      if (i.code === "cancelled") throw e;
      o.notes.push(`No automatic captions: the app could not listen to the video (${i.message.slice(0, 160)}).`);
      return [];
    }
  }
  /** The lines around these parts in the wanted language. Every line is translated only once. */
  private async linesFor(key: string, lang: string, spans: Span[], talk: TimedText[], notes: string[]): Promise<TimedText[]> {
    const near = talk.map((l, i) => ({ ...l, i })).filter(l => spans.some(s => l.end > s.start - 15 && l.start < s.end + 15));
    if (!lang || !near.length) return near;
    const f = path.join(this.cache(key), `talk-${safeId(lang)}.json`), done = readJson<Record<string, string>>(f, {}), todo = near.filter(l => done[l.i] === undefined), ai = this.d.ai();
    if (todo.length && !ai) { notes.push("The captions are not translated: this needs a Gemini or Claude key in Settings → Connections."); return near; }
    if (todo.length) try { const t = await translate(todo, lang, ai!); todo.forEach((l, k) => { done[l.i] = t[k].text; }); writeJson(f, done); }
    catch (e) { notes.push(`The captions are not translated: ${errorInfo(e).message.slice(0, 160)}`); return near; }
    return near.map(l => ({ start: l.start, end: l.end, text: done[l.i] || l.text }));
  }

  // ------------------------------------------------------------ job step
  async repurpose(source: SourceVideo, o: RepurposeOptions, x: ItemContext): Promise<void> {
    x.stage("analyzing", 1);
    const key = await this.key(source), { info, signals } = await this.facts(key, source.file!);
    if (x.signal.aborted) throw new StudioError("cancelled", "Stopped.");
    if (!x.item.clips.length) { await this.plan(source, key, info, signals, o, x); x.save(); }
    const list = x.item.clips; let bad: StudioClip[] = [];
    for (const [i, c] of list.entries()) {
      if (c.status === "ready") continue;
      Object.assign(c, { status: "rendering", progress_pct: 0, error: null }); x.save();
      try {
        await this.render(source, o, c, i, x.job, x.signal, pct => { c.progress_pct = Math.round(pct); x.stage("rendering_clips", 25 + (75 * (i + pct / 100)) / list.length); }, x.item.notes);
        Object.assign(c, { status: "ready", progress_pct: 100 });
      } catch (e) {
        const err = errorInfo(e);
        if (err.code === "cancelled" || err.code === "disk_full") throw e;
        Object.assign(c, { status: "failed", error: err.hint ? `${err.message} ${err.hint}` : err.message }); bad.push(c);
      }
      x.save();
    }
    if (bad.length) throw new StudioError("render_failed", `${bad.length} of ${list.length} clips failed: ${bad[0].error}`, { retryable: true, hint: "Press Retry: finished clips are kept." });
  }

  /** Chooses the parts and writes the words. Problems with the AI never stop a job: simpler texts are used and a note says so. */
  private async plan(v: SourceVideo, key: string, info: SourceInfo, signals: Signals, o: RepurposeOptions, x: ItemContext): Promise<void> {
    const notes: string[] = [], ai = this.d.ai(), stop = () => { if (x.signal.aborted) throw new StudioError("cancelled", "Stopped."); };
    const aiNote = (e: unknown) => { const i = errorInfo(e); if (i.code === "cancelled") throw e; const t = `The AI could not write the texts (${i.message.slice(0, 160)}). Simple texts are used; you can change them.`; if (!notes.includes(t)) notes.push(t); };
    x.stage("listening", 5);
    const talk = await this.talk(key, v.file!, info, signals, { signal: x.signal, notes, onPart: (d, t) => x.stage("listening", 5 + (9 * d) / t) });
    stop();
    // the cards count: a "30 s" clip is 30 s long with its hook card and end card
    const cards = (o.hook === "card" ? HOOK_CARD : 0) + (o.outro.trim() ? OUTRO : 0), limit = Math.min(...o.presets.map(p => presetSpec(p).maxSec)) - cards;
    const fixed = o.length === "smart" ? null : Math.min(limit, Math.max(5, o.length - cards)), min = Math.min(o.min_sec, limit), max = Math.min(o.max_sec, limit);
    x.stage("choosing_moments", 15);
    let picks: Span[] = [];
    if (ai && talk.length >= 4 && info.duration > (fixed ?? min) * 1.4) try { picks = await pickMoments(talk, { duration: info.duration, count: o.count, min: fixed ?? min, max: fixed ?? max, title: v.title }, ai); } catch (e) { aiNote(e); }
    stop();
    const { spans, note } = planClips({ duration: info.duration, count: o.count, length: fixed ?? "smart", min, max, signals, speech: talk, picks });
    if (note) notes.push(note);
    x.stage("writing_texts", 18);
    let words = simpleWords(v, spans.length);
    const wantsVoice = o.narration === "ai" && !!this.d.speaker();
    if (ai) try {
      const texts = spans.map(s => said(talk, s)), silent = texts.some(t => t.length < 25), pictures = silent ? await partPictures(v.file!, spans, path.join(this.cache(key), "see")) : undefined;
      words = await writeWords({ source: v, spans, said: texts, options: { ...o, narration: wantsVoice ? "ai" : "none" }, pictures, niche: v.rights_status === "owned" ? this.d.niche() : "" }, ai);
    } catch (e) { aiNote(e); } finally { fs.rmSync(path.join(this.cache(key), "see"), { recursive: true, force: true }); }
    else notes.push("Hooks and post texts come from the video's title. With a Gemini or Claude key (Settings → Connections) the app writes better ones.");
    if (o.narration === "ai" && !wantsVoice) notes.push("No AI voice: get the free voices in \"Make clips\", or add a Gemini key in Settings → Connections. You can record your own voice in \"Change clip\".");
    if (wantsVoice && !ai) notes.push("Write what the AI voice should say: \"Change clip\" → Voice. Then press \"Make again\".");
    if (o.narration === "own" && spans.length > (o.narration_file ? 1 : 0)) notes.push("Record your voice for each clip in \"Change clip\".");
    stop();
    x.stage("writing_texts", 22);
    const lines = o.captions ? await this.linesFor(key, o.language, spans, talk, notes) : [], fps = outFps(info.fps, Math.min(...o.presets.map(p => presetSpec(p).fps)));
    const job = x.job.job_id.replace(/^job_/, ""), no = String(x.index + 1).padStart(3, "0"), credit = v.rights?.attribution ?? "";
    x.item.notes = [...new Set([...x.item.notes, ...notes])];
    x.item.clips = spans.map((s, i): StudioClip => {
      const w = words[i], t = timeline(s, signals.silences, o, fps, o.hook !== "none" && !!w.hook);
      return {
        clip_id: `clip_${job}_${no}_${String.fromCharCode(97 + i)}`, status: "planned", progress_pct: 0, output_url: null, outputs: [], duration_sec: Math.round(t.total * 100) / 100, aspect_ratio: "9:16", resolution: "1080x1920",
        start_sec: s.start, end_sec: s.end, hook_title: w.hook, caption_draft: w.caption, hashtags: w.hashtags, layout: o.layout === "auto" ? "center" : o.layout, layout_reason: o.layout === "auto" ? "" : "Chosen by you.", focus: null,
        captions: tidyTimes(mapLines(shortCaptions(lines), t), t.total - t.outro), narration_text: w.narration, narration_file: o.narration === "own" && i === 0 ? o.narration_file : null, attribution: credit,
        disclosure: { ai_voice: false, ai_edited: v.rights_status === "owned" && this.d.aiMade(), paid_partnership: false }, reviewed: false, needs_render: false, checks: [], loudness_lufs: null, thumbnail_file: null, error: null,
      };
    });
  }

  // ------------------------------------------------------------ one clip
  private async look(key: string, file: string, span: Span, info: SourceInfo, signals: Signals, signal?: AbortSignal): Promise<Look> {
    const k = `${key}:${span.start.toFixed(2)}:${span.end.toFixed(2)}`, have = this.looks.get(k);
    if (have) return have;
    const g = await grayFrames(file, span, info, signal), l = await lookAt(g, this.d.finder(), signals.cuts.filter(c => c > span.start + 0.05 && c < span.end - 0.05).map(c => c - span.start), signal);
    this.looks.set(k, l);
    if (this.looks.size > 40) this.looks.delete(this.looks.keys().next().value!);
    return l;
  }

  /** Voice file of the clip, made only when its text or recording changed (or it no longer fits). New voice = new captions. */
  private async voice(clip: StudioClip, o: RepurposeOptions, tl: Timeline, job: StudioJob, data: ClipData, notes: string[], signal?: AbortSignal): Promise<string | null> {
    const text = clip.narration_text.trim(), own = clip.narration_file;
    if (!text && !own) { data.voice = null; clip.disclosure.ai_voice = false; return null; }
    if (own && !fs.existsSync(own)) throw new StudioError("not_found", "Your voice recording is not on the disk any more.", { retryable: false, hint: "Record it again, or remove it from the clip." });
    const room = voiceRoom(tl), out = path.join(this.clipsDir(job), "data", `${clip.clip_id}-voice.wav`);
    const id = (t: string) => createHash("sha1").update([own ?? "", own ? fs.statSync(own).mtimeMs : "", t, own ? "" : o.voice, room.at].join("|")).digest("hex");
    if (data.voice?.key === id(text) && fs.existsSync(out) && data.voice.seconds <= room.seconds + 0.05) return out;
    let caps: TimedText[] = [], seconds: number;
    fs.mkdirSync(path.dirname(out), { recursive: true });
    if (own) {
      await ffmpeg(["-i", own, "-map", "0:a:0", "-af", `highpass=f=70,${loudness(0, "I=-16:TP=-2:LRA=9")},aresample=48000`, "-ac", "1", "-t", room.seconds.toFixed(3), "-c:a", "pcm_s16le", out], { signal }).catch(e => { if (signal?.aborted) throw e; throw new StudioError("corrupt_file", "Your voice recording cannot be read.", { retryable: false, hint: "Record it again or use an mp3, wav or m4a file." }); });
      seconds = await mediaDuration(out);
      const full = await mediaDuration(own).catch(() => seconds);
      if (full > room.seconds + 0.5) notes.push(`${clip.clip_id}: your recording is ${full.toFixed(0)} s long, the clip has room for ${room.seconds.toFixed(0)} s. The end is cut.`);
      const ear = this.d.listener();
      if (text) caps = await voiceCaptions(text, out, room.at);
      else if (ear && o.captions) try { const mp3 = `${out}.mp3`; await ffmpeg(["-i", out, "-c:a", "libmp3lame", "-b:a", "64k", mp3], { signal }); caps = shortCaptions((await ear(mp3, seconds)).map(l => ({ ...l, start: l.start + room.at, end: l.end + room.at }))); fs.rmSync(mp3, { force: true }); }
      catch (e) { notes.push(`${clip.clip_id}: no captions for your voice (${errorInfo(e).message.slice(0, 120)}).`); }
      clip.disclosure.ai_voice = false;
    } else {
      const speak = this.d.speaker();
      if (!speak) throw new StudioError("not_ready", "The AI voice needs the free voices or a Gemini key.", { retryable: true, hint: "Get the free voices in Repurpose → Make clips → Voice-over, add the key in Settings → Connections, record your own voice, or delete the voice text." });
      const r = await voiceThatFits(text, o.voice, room.seconds, out, speak, signal, o.language);
      clip.narration_text = r.text; seconds = r.seconds; caps = await voiceCaptions(r.text, out, room.at);
      if (r.note) notes.push(`${clip.clip_id}: ${r.note}`);
      clip.disclosure.ai_voice = true;
    }
    // nothing was heard in the user's recording: the captions they have stay, so no work is lost
    if (o.captions && (caps.length || !own)) clip.captions = tidyTimes(caps, tl.total - tl.outro);
    else if (o.captions && clip.captions.length) notes.push(`${clip.clip_id}: no captions could be made for your voice, so the old ones stay. Write what you say on the page "Voice" and press "Make again".`);
    data.voice = { key: id(clip.narration_text.trim()), seconds, ai: !own };
    return out;
  }

  async render(v: SourceVideo, o: RepurposeOptions, clip: StudioClip, index: number, job: StudioJob, signal: AbortSignal, pct: (n: number) => void, notes: string[] = []): Promise<void> {
    const key = await this.key(v), { info, signals } = await this.facts(key, v.file!), span: Span = { start: clip.start_sec, end: Math.min(info.duration, clip.end_sec) };
    const look = await this.look(key, v.file!, span, info, signals, signal), main = presetSpec(o.presets[0]), hook = o.hook === "none" ? "" : clip.hook_title.trim();
    pct(10);
    if (!clip.layout_reason) { const c = chooseLayout(info, look, main.safe); clip.layout = c.layout; clip.layout_reason = c.reason; }
    const file = this.dataFile(job, clip), data = readJson<ClipData>(file, { facts: NO_FACTS, voice: null });
    const tl = this.line(clip, o, info, signals), narration = await this.voice(clip, o, tl, job, data, notes, signal);
    writeJson(file, data);
    pct(20);
    clip.captions = tidyTimes(clip.captions, tl.total - tl.outro);
    // a quiet source is meant for clips with a voice or music; without them it plays at full volume
    const volume = narration || o.music || o.source_volume === 0 ? o.source_volume : 1, handle = this.d.studio().handle, own = v.rights_status === "owned";
    const dir = this.clipsDir(job), version = Math.max(0, ...clip.outputs.map(x => Number(/_v(\d+)(?:-\w+)?\.mp4$/.exec(x.file)?.[1] ?? 1))) + 1;
    const name = (p: ClipPreset) => `${clip.clip_id}${version > 1 ? `_v${version}` : ""}${p === "all_9_16" ? "" : `-${presetSpec(p).short}`}.mp4`, cover = path.join(dir, "data", `${clip.clip_id}_v${version}.jpg`);
    fs.mkdirSync(path.dirname(cover), { recursive: true });
    const ai = [data.voice?.ai ? "voice" : "", clip.disclosure.ai_edited ? "pictures" : ""].filter(Boolean);
    const r = await renderClip({
      file: v.file!, info, signals, span, look, layout: clip.layout, focus: clip.focus, options: { ...o, source_volume: volume }, hook, captions: clip.captions, credit: o.credit && clip.attribution.trim() && !own ? shortCredit(clip.attribution) : "", handle, narration, index,
      tags: { title: hook || v.title.slice(0, 120), artist: handle, copyright: clip.attribution.trim(), comment: [`Source: ${v.source_url || (own ? "own video" : v.title)}`, ai.length ? `Made with AI: ${ai.join(", ")}` : ""].filter(Boolean).join(" | ") },
      work: path.join(this.d.dataDir, "work", clip.clip_id), out: p => path.join(dir, name(p)), cover, fontsDir: this.d.fontsDir, signal, onProgress: n => pct(20 + n * 0.79),
    });
    clip.outputs = r.files.map(f => ({ preset: f.preset, file: f.file, url: `/api/files/${path.basename(f.file)}`, size_mb: Math.round(fs.statSync(f.file).size / 1e5) / 10 }));
    Object.assign(clip, { output_url: clip.outputs[0]?.url ?? null, duration_sec: Math.round(r.seconds * 100) / 100, loudness_lufs: r.lufs === null ? null : Math.round(r.lufs * 10) / 10, thumbnail_file: cover, needs_render: false, reviewed: false });
    // older versions go, but not one that another page uses. What cannot be deleted now (open in the player on Windows) goes next time.
    const mine = new RegExp(`^${clip.clip_id}(_v\\d+)?(-\\w+)?\\.mp4$`);
    for (const f of fs.readdirSync(dir).filter(n => mine.test(n)).map(n => path.join(dir, n))) if (!clip.outputs.some(n => n.file === f) && !this.d.inUse(f)) try { fs.rmSync(f, { force: true }); } catch { /* open somewhere */ }
    data.facts = { aiVoice: !!data.voice?.ai, ownVoice: !!data.voice && !data.voice.ai, covered: facesCovered(look, main.safe), sourceLines: Math.round(clip.layout === "blur" || clip.layout === "safe-pad" ? Math.min(info.picture.w * info.sar, info.picture.h * 1.2) : info.picture.h), music: o.music, broll: o.broll.length, pip: !!o.pip, notes: [] };
    writeJson(file, data);
    clip.checks = this.check(clip, o, job, v);
  }

  /** The checklist, worked out again from what is true now (rights can end, texts can change). */
  check(clip: StudioClip, o: RepurposeOptions, job: StudioJob, v: SourceVideo | null): StudioClip["checks"] {
    const c = checkClip(clip, v, o, readJson<ClipData>(this.dataFile(job, clip), { facts: NO_FACTS, voice: null }).facts);
    if (clip.needs_render) c.unshift({ id: "render", label: "New version", level: "fail", detail: "You changed this clip. Press \"Make again\", so the video shows the change." });
    return c;
  }

  private line(clip: StudioClip, o: RepurposeOptions, info: SourceInfo, signals: Signals): Timeline {
    return timeline({ start: clip.start_sec, end: Math.min(info.duration, clip.end_sec) }, signals.silences, o, outFps(info.fps, Math.min(...o.presets.map(p => presetSpec(p).fps))), o.hook !== "none" && !!clip.hook_title.trim());
  }
  async sourceOf(v: SourceVideo, o: RepurposeOptions, clip: StudioClip): Promise<ClipSource> {
    const { info, signals } = await this.facts(await this.key(v), v.file!);
    return {
      file: v.file!, duration: info.duration, width: info.width, height: info.height, fps: info.fps, sound: info.hasAudio, picture: info.picture, crop: cropWidth(info),
      max_sec: Math.min(...o.presets.map(p => presetSpec(p).maxSec)), voice_sec: voiceRoom(this.line(clip, o, info, signals)).seconds,
    };
  }

  /** Changes a clip. Post text and ticks are done at once; `needs_render` says that the video has to be made again. */
  async change(v: SourceVideo, o: RepurposeOptions, clip: StudioClip, p: ClipPatch, job: StudioJob): Promise<void> {
    const key = await this.key(v), { info, signals } = await this.facts(key, v.file!), line = () => this.line(clip, o, info, signals), before = line(), was = JSON.stringify([clip.start_sec, clip.end_sec, clip.hook_title, clip.layout, clip.layout_reason, clip.focus, clip.captions, clip.narration_text, clip.narration_file, o.credit ? clip.attribution : ""]);
    const num = (n: unknown, d: number) => (Number.isFinite(Number(n)) ? Math.round(Number(n) * 1000) / 1000 : d), str = (s: unknown, max: number) => String(s ?? "").slice(0, max);
    if (p.start_sec !== undefined || p.end_sec !== undefined) {
      const a = Math.max(0, num(p.start_sec, clip.start_sec)), b = Math.min(info.duration, num(p.end_sec, clip.end_sec)), most = Math.min(...o.presets.map(x => presetSpec(x).maxSec));
      if (b - a < 3) throw new StudioError("bad_request", "A clip must be at least 3 seconds long.", { retryable: false });
      if (b - a > most) throw new StudioError("bad_request", `For ${presetSpec(o.presets[0]).name} a clip can be at most ${most} seconds long.`, { retryable: false });
      clip.start_sec = a; clip.end_sec = b;
    }
    if (p.hook_title !== undefined) clip.hook_title = str(p.hook_title, 120).trim();
    if (p.caption_draft !== undefined) clip.caption_draft = str(p.caption_draft, 2200);
    if (p.hashtags) clip.hashtags = p.hashtags.map(t => str(t, 60).trim()).filter(Boolean).map(t => (t.startsWith("#") ? t : `#${t}`)).slice(0, 30);
    if (p.attribution !== undefined) clip.attribution = str(p.attribution, 400).trim();
    if (p.layout === "auto") clip.layout_reason = ""; else if (p.layout && (p.layout !== clip.layout || !clip.layout_reason)) { clip.layout = p.layout; clip.layout_reason = "Chosen by you."; }
    if (p.focus !== undefined) clip.focus = p.focus === null ? null : Math.min(1, Math.max(0, num(p.focus, 0.5)));
    if (p.disclosure) clip.disclosure = { ai_voice: !!p.disclosure.ai_voice, ai_edited: !!p.disclosure.ai_edited, paid_partnership: !!p.disclosure.paid_partnership };
    if (p.reviewed !== undefined) clip.reviewed = !!p.reviewed;
    const hadVoice = !!(clip.narration_text.trim() || clip.narration_file);
    if (p.narration_text !== undefined) clip.narration_text = str(p.narration_text, 4000).trim();
    if (p.narration_file !== undefined) clip.narration_file = p.narration_file || null;
    const hasVoice = !!(clip.narration_text.trim() || clip.narration_file), after = line();
    const lines = async () => (o.captions ? this.linesFor(key, o.language, [{ start: clip.start_sec, end: clip.end_sec }], await this.talk(key, v.file!, info, signals, { notes: [] }), []) : []);
    if (p.captions) clip.captions = tidyTimes(p.captions.map(c => ({ start: Math.max(0, num(c.start, 0)), end: num(c.end, 0), text: str(c.text, 200) })).filter(c => c.end > c.start && c.text.trim()), after.total - after.outro);
    else if (hadVoice && !hasVoice) clip.captions = tidyTimes(mapLines(shortCaptions(await lines()), after), after.total - after.outro);       // the voice was taken away: back to what is said in the video
    else if (!hasVoice && (before.total !== after.total || before.intro !== after.intro || before.parts[0].src.start !== after.parts[0].src.start)) clip.captions = recut(clip.captions, before, after, await lines());
    if (JSON.stringify([clip.start_sec, clip.end_sec, clip.hook_title, clip.layout, clip.layout_reason, clip.focus, clip.captions, clip.narration_text, clip.narration_file, o.credit ? clip.attribution : ""]) !== was) { clip.needs_render = true; clip.reviewed = false; }
    clip.checks = this.check(clip, o, job, v);
  }
}
