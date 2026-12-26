// Dubbing Studio projects: <output>/Dubbing/<id>/project.json + sound/ (music and voices of the video) + voices/ + finished/ + export/.
// Every change is read, made and written in one step, so nothing is lost when the user edits while a slow job is running.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  aiNote, COLORS, DEFAULT_LOOK, DEFAULT_SOUND, DEFAULT_SUBS, dubLangName, dubLanguage, LOCAL_VOICES, plan, preset, readSubs, ROLES, spoken, subTimes, toSrt, toVtt, voiceService,
  type DubCharacter, type DubExport, type DubExportOptions, type DubLine, type DubListenOptions, type DubListItem, type DubProgress, type DubProject, type DubRights, type DubSoundFile, type DubState, type DubView, type Gender, type ModelInfo, type SpeechModelId, type VoiceEngine, type VoiceInfo, type VoiceRef,
  type EarModel, NEEDS_OMNI, type ListenWith, DUB_LANGUAGES,
} from "../../shared/dub";
import type { RepurposeUse } from "../../shared/grow";
import type { Settings } from "../../shared/types";
import type { EditorService } from "../editor/service";
import { facts, probe } from "../editor/media";
import { aiOrFree, aiWithKey, type AiJson } from "../grow/ai";
import { ffmpeg } from "../music/ffmpeg";
import { SpeechProcess } from "../speech/client";
import { joinTexts, languageOf, OWN_LETTERS, type HeardLine } from "../speech/lines";
import { SpeechModels } from "../speech/models";
import { words } from "../studio/captions";
import { StudioError } from "../studio/http";
import { cleanTags } from "../studio/localize";
import { hear, listen, plainSound, speakers, splitSound, type Ears, type ListenRun, type Person } from "./listen";
import { makeVideo, mixSound, outSize, subViews } from "./mix";
import { readWav, type Placed } from "./sound";
import { shortenLines, translateDub } from "./translate";
import { azureVoices, chooseVoice, cleanVoice, engineName, finishVoice, say, styleOf, voiceKey, voicesFor, type AzureAccess, type SayWith } from "./voices";

/** Listening without a key needs this model first. */
export class NeedsEar extends StudioError {
  constructor(public ear: EarModel) { super("auth", `The app has to download the free speech model first (${ear.name}, ${ear.mb} MB).`, { hint: "Press \"Auto captions\" in the Video Editor: the app asks and then gets it. Or add a Gemini key in Settings → Connections." }); }
}
export interface DubDeps {
  settings(): Settings;
  keys(): { geminiKey?: string; claudeKey?: string };
  azureKey(): string | undefined;
  dataDir: string;               // models and the list of Microsoft's voices
  speechFile: string;            // the built speech process (dist/speech.js, not inside app.asar)
  vadFile: string; fontsDir: string;
  editor: Pick<EditorService, "create" | "importMedia">;
  queueFile(video: string, title: string, caption: string, aspect: string, seconds: number, project: string, from: "dub", source: string): unknown;
  /** The page of the app that still needs a file of this folder ("" = none). */
  inUse?(dir: string): string;
  log(msg: string, level?: "info" | "warn" | "error"): void;
  emit(channel: string, data: unknown): void;
  ai?: AiJson;                   // tests
  test?: { azureBase?: string; modelHome?: string; modelSums?: Record<string, string> };
}
type AzureList = (VoiceInfo & { locale: string })[];

const slug = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 40) || "video";
const uid = (p: string) => `${p}${crypto.randomBytes(5).toString("hex")}`;
const r2 = (x: number) => Math.round(x * 100) / 100, clamp = (x: unknown, lo: number, hi: number, d: number) => (Number.isFinite(Number(x)) ? Math.min(hi, Math.max(lo, Number(x))) : d);
/** When two characters have to share one voice, the next ones speak a little lower or higher. */
const SHARED_PITCH = [0, -2.5, 2, -4, 3.5];

export class DubService {
  readonly engine: SpeechProcess;
  readonly models: SpeechModels;
  private undo = new Map<string, string[]>();
  private redo = new Map<string, string[]>();
  private running = new Map<string, { ctl: AbortController; now: DubProgress }>();
  private azure: { region: string; list: AzureList } | null = null;
  constructor(private d: DubDeps) {
    this.engine = new SpeechProcess(d.speechFile);
    this.models = new SpeechModels(path.join(d.dataDir, "speech"), this.engine, { home: d.test?.modelHome, sums: d.test?.modelSums, log: m => d.log(m) });
  }

  // ------------------------------------------------------------ projects
  root(): string { return path.join(this.d.settings().outputDir, "Dubbing"); }
  private file(p: Pick<DubProject, "dir">, ...n: string[]): string { return path.join(p.dir, ...n); }
  get(id: string): DubProject {
    const dir = path.join(this.root(), path.basename(id));
    let p: DubProject;
    try { p = JSON.parse(fs.readFileSync(path.join(dir, "project.json"), "utf8")) as DubProject; } catch { throw new Error("This dubbing project cannot be opened. Its folder may have been deleted."); }
    return { ...p, dir, sound: { ...DEFAULT_SOUND, ...p.sound }, subs: { ...DEFAULT_SUBS, ...p.subs }, look: { ...DEFAULT_LOOK, ...p.look } };
  }
  list(): DubListItem[] {
    if (!fs.existsSync(this.root())) return [];
    return fs.readdirSync(this.root()).flatMap(id => {
      try { const p = this.get(id); return [{ id, name: p.name, updatedAt: p.updatedAt, duration: p.media.duration, lines: p.lines.length, target: p.target, voices: p.lines.filter(l => l.voice).length, exported: !!p.lastExport && fs.existsSync(p.lastExport.file) }]; } catch { return []; }
    }).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  /** For the check before posting: a finished video of this page, or a video that was dubbed. Whose is it, and what did the person say about the rights? */
  origin(file: string): { video: string; use: RepurposeUse } | null {
    const f = path.resolve(file), root = path.resolve(this.root()) + path.sep;
    const p = this.list().map(x => { try { return this.get(x.id); } catch { return null; } }).find(x => x && (f.startsWith(root) ? f.startsWith(path.resolve(x.dir) + path.sep) : path.resolve(x.video) === f));
    if (!p) return null;
    const { kind, note, at } = p.rights, on = new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }), own = kind === "own", rights = { id: "rights", label: "Rights" };
    return { video: p.video, use: { file: f, title: p.name, own, credit: "", names: [], rights: own ? { ...rights, level: "ok", detail: `You said on ${on} that this is your own video.` }
      : note.trim() ? { ...rights, level: "ok", detail: `You said on ${on} that you have the permission of the owner: ${note.trim()}` } : { ...rights, level: "warn", detail: `You said on ${on} that the owner gave you permission, but not who and how. Keep a proof, for example a contract or a message.` } } };
  }
  uses(file: string): boolean { const f = path.resolve(file); return this.list().some(x => { try { return path.resolve(this.get(x.id).video) === f; } catch { return false; } }); }

  /** What the window shows: the project with the state of every voice, the voices in use, and the subtitles as they will look. */
  view(id: string, from?: DubProject): DubView {
    const p = from ?? this.get(id), used = this.used(p), music = this.file(p, "sound", "music.flac");
    const lines = p.lines.map(l => ({ ...l, state: !l.voice || !fs.existsSync(this.file(p, "voices", l.voice.file)) ? "none" as const : l.voice.from !== "ai" || l.voice.key === this.keyFor(p, l, used) ? "ok" as const : "old" as const }));
    return { ...p, lines: lines.map(l => (l.state === "none" ? { ...l, voice: undefined } : l)), used: Object.fromEntries(used), captions: subViews(p), music: p.split && fs.existsSync(music) ? music : null, missing: !fs.existsSync(p.video), canUndo: !!this.undo.get(p.id)?.length, canRedo: !!this.redo.get(p.id)?.length };
  }

  private save(p: DubProject): DubView {
    p.updatedAt = Date.now();
    p.lines.sort((a, b) => a.start - b.start || a.end - b.end);
    fs.mkdirSync(p.dir, { recursive: true });
    const tmp = this.file(p, "project.json.tmp");
    fs.writeFileSync(tmp, JSON.stringify(p, null, 1));
    fs.renameSync(tmp, this.file(p, "project.json"));
    const v = this.view(p.id, p);
    this.d.emit("dub:project", v);
    return v;
  }
  /** What "undo" brings back: everything the user can edit. */
  private snapshot(p: DubProject): string { const { name, source, target, lines, characters, sound, subs, logo, look } = p; return JSON.stringify({ name, source, target, lines, characters, sound, subs, logo, look }); }
  private change(id: string, fn: (p: DubProject) => void, undo = true): DubView {
    const p = this.get(id), before = this.snapshot(p);
    fn(p);
    if (undo && this.snapshot(p) !== before) { const u = this.undo.get(id) ?? []; u.push(before); if (u.length > 100) u.shift(); this.undo.set(id, u); this.redo.set(id, []); }
    return this.save(p);
  }
  private step(id: string, from: Map<string, string[]>, to: Map<string, string[]>, nothing: string): DubView {
    const s = from.get(id); if (!s?.length) throw new Error(nothing);
    const p = this.get(id), now = this.snapshot(p);
    (to.get(id) ?? to.set(id, []).get(id)!).push(now);
    return this.save({ ...p, ...(JSON.parse(s.pop()!) as Partial<DubProject>) });
  }
  undoStep(id: string): DubView { return this.step(id, this.undo, this.redo, "Nothing to undo."); }
  redoStep(id: string): DubView { return this.step(id, this.redo, this.undo, "Nothing to redo."); }

  /** A new project. The rights must be confirmed by the person first: their own video, or permission from its owner. */
  async create(video: string, rights: Pick<DubRights, "kind" | "note">): Promise<DubView> {
    if (rights?.kind !== "own" && rights?.kind !== "permission") throw new StudioError("rights_not_confirmed", "Please say first whether this is your own video or you have the permission of its owner.");
    const m = await probe(video);
    if (m.kind !== "video") throw new StudioError("bad_request", `${path.basename(video)} is not a video.`, { hint: "Choose an MP4, MOV, MKV or WebM file." });
    const name = path.basename(video).replace(/\.[^.]+$/, ""), stamp = new Date().toISOString().slice(0, 10), now = Date.now();
    let id = `${stamp}_${slug(name)}`;
    for (let i = 2; fs.existsSync(path.join(this.root(), id)); i++) id = `${stamp}_${slug(name)}-${i}`;
    return this.save({
      id, name, dir: path.join(this.root(), id), createdAt: now, updatedAt: now, video, media: { duration: m.duration, width: m.width, height: m.height, fps: m.fps, hasAudio: m.hasAudio },
      rights: { kind: rights.kind, note: String(rights.note ?? "").trim().slice(0, 300), at: now }, source: "", target: this.d.settings().dub.target, lines: [], characters: [],
      sound: { ...DEFAULT_SOUND, mode: m.hasAudio ? "music" : "off" }, subs: { ...DEFAULT_SUBS }, logo: null, look: { ...DEFAULT_LOOK },
    });
  }
  remove(id: string): void {
    if (this.running.has(id)) throw new Error("This project is still working. Press Stop first.");
    const p = this.get(id), page = this.d.inUse?.(p.dir);
    if (page) throw new Error(`A finished video of this project is still in ${page}. Remove it there first.`);
    fs.rmSync(p.dir, { recursive: true, force: true }); this.undo.delete(id); this.redo.delete(id);
  }
  /** The video was moved: use this file. */
  async relink(id: string, video: string): Promise<DubView> {
    const m = await probe(video), p = this.get(id);
    if (m.kind !== "video") throw new Error("This is not a video.");
    if (Math.abs(m.duration - p.media.duration) > 1) throw new Error(`This is another video: it is ${Math.round(m.duration)} seconds long, the project's video was ${Math.round(p.media.duration)} seconds long.`);
    return this.change(id, q => { q.video = video; }, false);
  }

  /** Changes settings of the project. Only known fields, and only values that make sense. */
  patch(id: string, x: Partial<Pick<DubProject, "name" | "source" | "target">> & { sound?: Partial<DubProject["sound"]>; subs?: Partial<DubProject["subs"]>; look?: Partial<DubProject["look"]>; logo?: Partial<NonNullable<DubProject["logo"]>> | null }): DubView {
    return this.change(id, p => {
      if (x.name !== undefined) p.name = x.name.replace(/\s+/g, " ").trim().slice(0, 100) || p.name;
      if (x.source !== undefined) p.source = x.source;
      if (x.target !== undefined && dubLanguage(x.target) && x.target !== p.target) {
        // translations and voices belong to the old language ("Undo" brings them back)
        p.target = x.target;
        for (const l of p.lines) { l.translation = ""; delete l.voice; delete l.error; }
        const by = voicesFor(p.target, this.azureList());
        for (const c of p.characters) if (c.voice && !by[c.voice.engine].some(v => v.id === c.voice!.id)) c.voice = null;
        this.spread(p);
      }
      if (x.sound) { const s = { ...p.sound, ...x.sound }; p.sound = { mode: ["music", "duck", "quiet", "off"].includes(s.mode) ? s.mode : "music", original: clamp(s.original, 0, 1.5, 1), voice: clamp(s.voice, 0, 2, 1) }; }
      if (x.subs) { const s = { ...p.subs, ...x.subs }; p.subs = { on: !!s.on, text: ["translation", "original", "both"].includes(s.text) ? s.text : "translation", size: clamp(s.size, 2.5, 14, 7), y: clamp(s.y, 8, 98, 93), color: /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : "#FFFFFF", box: !!s.box }; }
      if (x.look) {
        const l = { ...p.look, ...x.look }, long = p.media.duration / 2;
        p.look = { id: l.id, brightness: clamp(l.brightness, -1, 1, 0), contrast: clamp(l.contrast, 0.5, 1.6, 1), saturation: clamp(l.saturation, 0, 2, 1), warm: clamp(l.warm, -1, 1, 0), vignette: clamp(l.vignette, 0, 1, 0), fadeIn: clamp(l.fadeIn, 0, Math.min(5, long), 0), fadeOut: clamp(l.fadeOut, 0, Math.min(5, long), 0) };
      }
      if (x.logo !== undefined) { const l = x.logo && { corner: "tr" as const, size: 14, opacity: 0.9, ...p.logo, ...x.logo }; p.logo = l && l.file ? { file: l.file, corner: ["tl", "tr", "bl", "br"].includes(l.corner) ? l.corner : "tr", size: clamp(l.size, 3, 50, 14), opacity: clamp(l.opacity, 0.1, 1, 0.9) } : null; }
    });
  }
  async setLogo(id: string, file: string): Promise<DubView> { const f = await facts(file); if (!f.still || !f.width) throw new Error("This picture cannot be read. Use a PNG or JPG."); return this.patch(id, { logo: { file } }); }

  // ------------------------------------------------------------ lines
  setLine(id: string, line: string, x: Partial<Pick<DubLine, "start" | "end" | "text" | "translation" | "speaker">>): DubView {
    return this.change(id, p => {
      const l = p.lines.find(y => y.id === line); if (!l) return;
      if (x.text !== undefined) l.text = x.text.replace(/\s+/g, " ").trim();
      if (x.translation !== undefined) l.translation = x.translation.replace(/\s+/g, " ").trim();
      if (x.speaker !== undefined && p.characters.some(c => c.id === x.speaker)) l.speaker = x.speaker;
      if (x.start !== undefined) l.start = r2(clamp(x.start, 0, Math.min(p.media.duration, x.end ?? l.end) - 0.2, l.start));
      if (x.end !== undefined) l.end = r2(clamp(x.end, l.start + 0.2, p.media.duration, l.end));
      if (x.text !== undefined || x.translation !== undefined || x.speaker !== undefined) delete l.error;
    });
  }
  setSpeaker(id: string, lines: string[], speaker: string): DubView {
    const ids = new Set(lines);
    return this.change(id, p => { if (p.characters.some(c => c.id === speaker)) for (const l of p.lines) if (ids.has(l.id)) { l.speaker = speaker; delete l.error; } });
  }
  addLine(id: string, at: number): { project: DubView; line: string } {
    const line = uid("l");
    const project = this.change(id, p => {
      const start = r2(clamp(at, 0, Math.max(0, p.media.duration - 0.5), 0)), next = p.lines.find(l => l.start > start + 0.3)?.start ?? p.media.duration, before = [...p.lines].reverse().find(l => l.start <= start);
      p.lines.push({ id: line, start, end: r2(Math.min(next, p.media.duration, start + 2.5)), speaker: before?.speaker ?? this.firstCharacter(p).id, text: "", translation: "" });
    });
    return { project, line };
  }
  removeLines(id: string, lines: string[]): DubView { const ids = new Set(lines); return this.change(id, p => { p.lines = p.lines.filter(l => !ids.has(l.id)); }); }
  /** Cuts a line in two at a time: the texts are shared out by sentences or words. */
  splitLine(id: string, line: string, at?: number): DubView {
    return this.change(id, p => {
      const l = p.lines.find(x => x.id === line); if (!l) return;
      const share = at !== undefined && at > l.start + 0.2 && at < l.end - 0.2 ? (at - l.start) / (l.end - l.start) : 0.5, cut = r2(l.start + (l.end - l.start) * share);
      if (l.end - l.start < 0.6) throw new Error("This line is too short to cut.");
      const two = (t: string): [string, string] => {
        const marks = [...t.matchAll(/[.!?…។៕。！？]["”»)]*\s*|[,;:،，、]\s*|\s+/g)].map(m => ({ i: m.index! + m[0].length, w: /[.!?…។៕。！？]/.test(m[0]) ? 0 : /[,;:،，、]/.test(m[0]) ? 0.08 : 0.16 }));
        let i = 0; for (const w of words(t)) marks.push({ i: (i += w.length), w: 0.2 });          // between words, also in Khmer, Thai or Chinese, which have no spaces there
        const best = marks.filter(m => m.i > 0 && m.i < t.length).sort((a, b) => Math.abs(a.i / t.length - share) + a.w - Math.abs(b.i / t.length - share) - b.w)[0]?.i ?? (share < 0.5 ? 0 : t.length);
        return [t.slice(0, best).trim(), t.slice(best).trim()];
      };
      const [t1, t2] = two(l.text), [s1, s2] = two(l.translation), end = l.end;
      Object.assign(l, { end: cut, text: t1, translation: s1 }); delete l.voice; delete l.error;
      p.lines.push({ id: uid("l"), start: cut, end, speaker: l.speaker, text: t2, translation: s2 });
    });
  }
  /** Joins lines that follow each other. The voice has to be made again. */
  joinLines(id: string, lines: string[]): DubView {
    const ids = new Set(lines);
    return this.change(id, p => {
      const l = p.lines.filter(x => ids.has(x.id)); if (l.length < 2) return;
      const join = (t: string[]) => t.filter(Boolean).reduce(joinTexts, "");
      const one: DubLine = { id: l[0].id, start: l[0].start, end: Math.max(...l.map(x => x.end)), speaker: l[0].speaker, text: join(l.map(x => x.text)), translation: join(l.map(x => x.translation)) };
      p.lines = [...p.lines.filter(x => !ids.has(x.id)), one];
    });
  }

  // ------------------------------------------------------------ characters
  private newCharacter(p: Pick<DubProject, "characters">, x: Partial<DubCharacter> & { name: string }): DubCharacter {
    const color = COLORS.find(c => !p.characters.some(y => y.color === c)) ?? COLORS[p.characters.length % COLORS.length], s = preset(x.preset ?? "natural");
    return { id: uid("c"), gender: "unknown", color, voice: null, preset: s.id, pitch: s.pitch, speed: s.speed, volume: 1, effect: "none", ...x };
  }
  private firstCharacter(p: DubProject): DubCharacter { if (!p.characters.length) p.characters.push(this.newCharacter(p, { name: "Narrator", preset: "narrator" })); return p.characters[0]; }
  /** Characters that would get the same voice speak a little lower or higher, so they can be told apart. The user sees and changes it in "Pitch". */
  private spread(p: DubProject): void {
    const used = this.used(p), seen = new Map<string, number>();
    for (const c of p.characters) {
      const v = used.get(c.id); if (!v) continue;
      const k = `${v.engine}|${v.id}`, n = seen.get(k) ?? 0; seen.set(k, n + 1);
      if (n && !c.voice && c.pitch === preset(c.preset).pitch) c.pitch += SHARED_PITCH[n % SHARED_PITCH.length];
    }
  }
  addCharacter(id: string, x: { name: string; gender?: Gender; preset?: string }): DubView {
    return this.change(id, p => {
      const base = x.name.replace(/\s+/g, " ").trim().slice(0, 40) || "Person", same = p.characters.filter(c => c.name === base || c.name.startsWith(`${base} `)).length;
      p.characters.push(this.newCharacter(p, { name: same ? `${base} ${same + 1}` : base, gender: x.gender ?? ROLES.find(r => r.name === base)?.gender ?? "unknown", preset: x.preset ?? ROLES.find(r => r.name === base)?.preset ?? "natural" }));
      this.spread(p);
    });
  }
  setCharacter(id: string, character: string, x: Partial<Omit<DubCharacter, "id">>): DubView {
    return this.change(id, p => {
      const c = p.characters.find(y => y.id === character); if (!c) return;
      if (x.name !== undefined) c.name = x.name.replace(/\s+/g, " ").trim().slice(0, 40) || c.name;
      if (x.gender && ["male", "female", "unknown"].includes(x.gender)) c.gender = x.gender;
      if (x.color && /^#[0-9a-f]{6}$/i.test(x.color)) c.color = x.color;
      if (x.voice !== undefined) c.voice = x.voice && { engine: x.voice.engine, id: x.voice.id };
      if (x.preset !== undefined) { const s = preset(x.preset); Object.assign(c, { preset: s.id, pitch: s.pitch, speed: s.speed }); }
      if (x.pitch !== undefined) c.pitch = clamp(Math.round(Number(x.pitch) * 2) / 2, -8, 8, 0);
      if (x.speed !== undefined) c.speed = r2(clamp(x.speed, 0.7, 1.4, 1));
      if (x.volume !== undefined) c.volume = r2(clamp(x.volume, 0, 2, 1));
      if (x.effect !== undefined) c.effect = x.effect;
    });
  }
  /** Removes a character; its lines go to another one. */
  removeCharacter(id: string, character: string, to?: string): DubView {
    return this.change(id, p => {
      const other = p.characters.find(c => c.id === to && c.id !== character) ?? p.characters.find(c => c.id !== character), has = p.lines.some(l => l.speaker === character);
      if (has && !other) throw new Error("This is the only character, and it has lines. Add another one first.");
      for (const l of p.lines) if (l.speaker === character) l.speaker = other!.id;
      p.characters = p.characters.filter(c => c.id !== character);
    });
  }

  // ------------------------------------------------------------ voices
  private azureAccess(): AzureAccess | null { const key = this.d.azureKey(); return key ? { key, region: this.d.settings().dub.azureRegion, base: this.d.test?.azureBase } : null; }
  private azureFile(region: string): string { return path.join(this.d.dataDir, "dub", `azure-voices-${region}.json`); }
  /** Microsoft's voices of the user's region, from the last time they were loaded. */
  private azureList(): AzureList | null {
    const region = this.d.settings().dub.azureRegion;
    if (!this.d.azureKey()) return null;
    if (this.azure?.region !== region) { try { this.azure = { region, list: JSON.parse(fs.readFileSync(this.azureFile(region), "utf8")) as AzureList }; } catch { return null; } }
    return this.azure!.list;
  }
  /** Loads the list again (new voices appear every few months). Works without it too: then the standard voices are offered. */
  async loadAzure(force = false): Promise<void> {
    const a = this.azureAccess(); if (!a) return;
    const f = this.azureFile(a.region);
    if (!force && fs.existsSync(f) && Date.now() - fs.statSync(f).mtimeMs < 7 * 86400_000) return;
    const list = await azureVoices(a);
    fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(list));
    this.azure = { region: a.region, list };
  }
  /** Voices that can speak this language, by service. */
  async voices(lang: string): Promise<Record<VoiceEngine, VoiceInfo[]>> { await this.loadAzure().catch(e => this.d.log(`Microsoft's list of voices could not be loaded: ${(e as Error).message}`, "warn")); return voicesFor(lang, this.azureList()); }
  private used(p: Pick<DubProject, "characters" | "target">): Map<string, VoiceInfo | null> {
    const by = voicesFor(p.target, this.azureList()), out = new Map<string, VoiceInfo | null>(), taken: VoiceRef[] = [];
    for (const c of p.characters) { const v = c.voice && by[c.voice.engine].find(x => x.id === c.voice!.id); if (v) { out.set(c.id, v); taken.push(v); } }
    const list = by[voiceService(this.d.settings().dub.engine, { azure: !!this.d.azureKey(), gemini: !!this.d.keys().geminiKey }, p.target)];
    for (const c of p.characters) if (!out.has(c.id)) { const v = chooseVoice(c, list, taken); out.set(c.id, v); if (v) taken.push(v); }
    return out;
  }
  private keyFor(p: DubProject, l: DubLine, used: Map<string, VoiceInfo | null>): string {
    const v = used.get(l.speaker), c = p.characters.find(x => x.id === l.speaker), t = spoken(p, l);
    return v && c && t ? voiceKey(t, v, styleOf(v, c.preset, this.azureList()), p.target) : "";
  }
  private sayWith(): SayWith { return { azure: this.azureAccess(), geminiKey: this.d.keys().geminiKey, geminiModel: this.d.settings().dub.geminiVoiceModel, engine: this.engine, models: this.models }; }

  /** Makes the voices of these lines (none given = all that are missing or old). Voices that were made before are taken again and cost nothing. */
  async makeVoices(id: string, only?: string[], again = false): Promise<{ made: number; failed: number }> {
    return this.task(id, "Making the voices", async (signal, stage) => {
      await this.loadAzure().catch(() => undefined);
      // the first voices of this project: characters that share a voice get different heights
      if (!this.get(id).lines.some(l => l.voice?.from === "ai")) this.change(id, q => this.spread(q), false);
      const p = this.get(id), used = this.used(p), want = only && new Set(only), jobs = p.lines.filter(l => (!want || want.has(l.id)) && spoken(p, l)).filter(l => again || this.view(id, p).lines.find(x => x.id === l.id)?.state !== "ok");
      if (!jobs.length) { if (!p.lines.some(l => spoken(p, l))) throw new Error("There is no translated text yet. Translate the lines first."); return { made: 0, failed: 0 }; }
      const none = jobs.map(l => p.characters.find(c => c.id === l.speaker)).find(c => c && !used.get(c.id));
      if (none) throw new StudioError("not_supported", `There is no voice for ${dubLangName(p.target)} yet.`, { hint: "Add your Azure Speech key or Gemini key in Settings → Connections. Or record the lines yourself." });
      const w = this.sayWith(), azure = this.azureList();
      let made = 0, failed = 0, done = 0, stop: unknown = null, next = 0;
      const one = async (l: DubLine) => {
        const v = used.get(l.speaker)!, c = p.characters.find(x => x.id === l.speaker)!, text = spoken(p, l), style = styleOf(v, c.preset, azure), key = voiceKey(text, v, style, p.target), name = `${key}.wav`, f = this.file(p, "voices", name);
        try {
          const seconds = !again && fs.existsSync(f) ? readWav(f).samples.length / 48000 : await say(text, v, style, p.target, f, w, { signal, onModel: (x, what) => stage(what === "download" ? "Getting the free voices (129 MB, only once)" : "Unpacking the free voices", x) });
          this.change(id, q => { const y = q.lines.find(x => x.id === l.id); if (y && this.keyFor(q, y, this.used(q)) === key) { y.voice = { file: name, seconds: Math.round(seconds * 1000) / 1000, from: "ai", key }; delete y.error; } }, false);
          made++;
        } catch (e) {
          if (signal.aborted) throw e;
          // only this text is the problem: go on with the others
          if (e instanceof StudioError && ["bad_request", "bad_response"].includes(e.code) && jobs.length > 1) { failed++; this.change(id, q => { const y = q.lines.find(x => x.id === l.id); if (y) y.error = e.message; }, false); } else throw e;
        }
        stage("Making the voices", ++done / jobs.length, `${done} of ${jobs.length}`);
      };
      const before = this.snapshot(p), lanes = { azure: 3, gemini: 2, local: 1 }[used.get(jobs[0].speaker)!.engine];
      stage("Making the voices", 0, `0 of ${jobs.length}`);
      await Promise.all(Array.from({ length: Math.min(lanes, jobs.length) }, async () => { while (next < jobs.length && !stop) { const l = jobs[next++]; try { await one(l); } catch (e) { stop ??= e; } } }));
      if (made) this.remember(id, before);
      if (stop) { if (made && !signal.aborted) this.d.log(`${made} voices are finished, then it stopped.`, "warn"); throw stop; }
      this.d.log(`✔ ${made} ${made === 1 ? "voice" : "voices"} made with ${engineName(used.get(jobs[0].speaker)!.engine)}${failed ? `, ${failed} did not work` : ""}.`);
      return { made, failed };
    });
  }
  /** One undo step for a whole job that saved its results bit by bit. */
  private remember(id: string, before: string): void { const u = this.undo.get(id) ?? []; u.push(before); if (u.length > 100) u.shift(); this.undo.set(id, u); this.redo.set(id, []); this.save(this.get(id)); }

  /** The user's own recording or a sound file as the voice of a line. */
  async ownVoice(id: string, line: string, x: { file: string } | { data: Uint8Array; ext: string }): Promise<DubView> {
    const p = this.get(id), name = `own-${uid("")}.wav`, tmp = "data" in x ? this.file(p, "voices", `rec-${uid("")}.${x.ext.replace(/\W/g, "") || "webm"}`) : null;
    fs.mkdirSync(this.file(p, "voices"), { recursive: true });
    if (tmp && "data" in x) fs.writeFileSync(tmp, x.data);
    try {
      const seconds = await cleanVoice(tmp ?? (x as { file: string }).file, this.file(p, "voices", name));
      return this.change(id, q => { const l = q.lines.find(y => y.id === line); if (l) { l.voice = { file: name, seconds, from: tmp ? "recording" : "file", key: "" }; delete l.error; } });
    } finally { if (tmp) fs.rmSync(tmp, { force: true }); }
  }
  dropVoices(id: string, lines: string[]): DubView { const ids = new Set(lines); return this.change(id, p => { for (const l of p.lines) if (ids.has(l.id)) { delete l.voice; delete l.error; } }); }

  /** Lets the user hear a character: with one of its lines, or a short hello. */
  async tryVoice(id: string, character: string): Promise<string> {
    const p = this.get(id), c = p.characters.find(x => x.id === character), v = c && this.used(p).get(c.id);
    if (!c || !v) throw new StudioError("not_supported", `There is no voice for ${dubLangName(p.target)} yet.`, { hint: "Add your Azure Speech key or Gemini key in Settings → Connections." });
    const mine = p.lines.filter(l => l.speaker === c.id).map(l => spoken(p, l)).filter(t => t.length >= 8 && t.length <= 90), text = mine[0] ?? dubLanguage(p.target)?.hello ?? "Hello!";
    const style = styleOf(v, c.preset, this.azureList()), f = this.file(p, "voices", `${voiceKey(text, v, style, p.target)}.wav`);
    if (!fs.existsSync(f)) await say(text, v, style, p.target, f, this.sayWith(), { onModel: (x, what) => this.d.emit("dub:model", { id: "voices", share: x, what }) }).finally(() => this.d.emit("dub:model", { id: "voices", share: 1, what: "done" }));
    return finishVoice(f, c, c.speed, this.file(p, "finished"));
  }
  /** The finished voices of these lines (pitch, speed, effect), for the player. */
  async sounds(id: string, lines: string[]): Promise<DubSoundFile[]> { const p = this.get(id), ids = new Set(lines); return this.finish(p, p.lines.filter(l => ids.has(l.id))); }
  private async finish(p: DubProject, lines: DubLine[], signal?: AbortSignal, onDone?: (n: number) => void): Promise<DubSoundFile[]> {
    const at = new Map(plan(p).map(x => [x.id, x])), out: DubSoundFile[] = [], list = lines.filter(l => l.voice && fs.existsSync(this.file(p, "voices", l.voice.file)));
    let next = 0, n = 0;
    await Promise.all(Array.from({ length: Math.min(3, list.length) }, async () => {
      while (next < list.length) {
        const l = list[next++], x = at.get(l.id)!, c = p.characters.find(y => y.id === l.speaker) ?? this.newCharacter(p, { name: "" });
        const f = await finishVoice(this.file(p, "voices", l.voice!.file), c, x.tempo, this.file(p, "finished"), signal);
        out.push({ id: l.id, file: f, at: x.at, seconds: x.seconds }); onDone?.(++n);
      }
    }));
    return out.sort((a, b) => a.at - b.at);
  }

  // ------------------------------------------------------------ slow jobs
  private async task<T>(id: string, name: string, fn: (signal: AbortSignal, stage: (s: string, share: number, note?: string) => void) => Promise<T>): Promise<T> {
    if (this.running.has(id)) throw new Error("This project is already working. Wait until it is done, or press Stop.");
    const ctl = new AbortController(), run = { ctl, now: { id, stage: name, share: 0 } as DubProgress };
    this.running.set(id, run);
    const stage = (s: string, share: number, note?: string) => { if (ctl.signal.aborted) return; run.now = { id, stage: s, share: Math.min(1, Math.max(0, share)), ...(note ? { note } : {}) }; this.d.emit("dub:progress", run.now); };
    stage(name, 0);
    try { return await fn(ctl.signal, stage); }
    catch (e) { if (ctl.signal.aborted) throw new StudioError("cancelled", "Stopped."); this.d.log(`${name}: ${(e as Error).message}`, "error"); throw e; }
    finally { this.running.delete(id); this.d.emit("dub:progress", { id, stage: "", share: 1 }); }
  }
  cancel(id: string): void { this.running.get(id)?.ctl.abort(); }
  /** The app closes. */
  stop(): void { this.stopModel(); for (const r of this.running.values()) r.ctl.abort(); this.engine.stop(); }

  private ears(): Ears { return { engine: this.engine, models: this.models, vad: this.d.vadFile, geminiKey: this.d.keys().geminiKey, geminiModel: this.d.settings().ai.geminiModel, log: this.d.log }; }
  /** The voices of the video alone (16,000 values per second), for listening. Takes the sound apart when that has not been done yet. */
  private async voicesOnly(id: string, o: ListenRun): Promise<string> {
    const p = this.get(id), dir = this.file(p, "sound"), flac = path.join(dir, "voices.flac"), raw = path.join(dir, "listen.raw"), pcm = ["-f", "s16le", "-ar", "16000", "-ac", "1"];
    if (p.split && fs.existsSync(flac)) { await ffmpeg(["-i", flac, ...pcm, raw], { signal: o.signal }); return raw; }
    try { return await this.takeApart(id, o); }
    catch (e) {
      if (o.signal?.aborted || (e instanceof StudioError && e.code === "disk_full")) throw e;
      this.d.log(`The voices could not be taken out of the music: ${(e as Error).message}`, "warn");
      return plainSound(p.video, raw, p.media.duration, o);
    }
  }
  /** Sound of the video -> music and noises (sound/music.flac) and voices (sound/voices.flac). Returns the voices as raw sound for listening. */
  private async takeApart(id: string, o: ListenRun): Promise<string> {
    const p = this.get(id), dir = this.file(p, "sound"), flac = path.join(dir, "voices.flac"), s = await splitSound(p.video, p.media.duration, dir, this.ears(), o);
    await ffmpeg(["-f", "s16le", "-ar", "16000", "-ac", "1", "-i", s.voices16, "-c:a", "flac", `${flac}.part.flac`], { signal: o.signal });
    fs.renameSync(`${flac}.part.flac`, flac);
    this.change(id, q => { q.split = s.loud; }, false);
    return s.voices16;
  }
  /** Takes the old voices out of the sound now, so the player can play the music without them (else it happens while listening or at the export). */
  async prepareMusic(id: string): Promise<void> {
    await this.task(id, "Taking the voices out of the music", async (signal, onStage) => {
      const p = this.get(id);
      this.needVideo(p); this.needSound(p);
      if (!this.view(id, p).music) fs.rmSync(await this.takeApart(id, { signal, onStage }), { force: true });
    });
  }
  private needVideo(p: DubProject): void { if (!fs.existsSync(p.video)) throw new StudioError("not_found", `The video file is gone: ${p.video}`, { hint: "Press \"Find the video\" and choose it again." }); }
  private needSound(p: DubProject): void { if (!p.media.hasAudio) throw new StudioError("not_supported", "This video has no sound, so there is nothing to hear.", { hint: "Write the lines yourself with \"Add line\", or import an SRT file." }); }

  /** For the captions of the other pages, without a key: the model that hears this language, and what has to be downloaded first. */
  ear(language = ""): EarModel {
    const all = ["turbo", "base", "tiny"] as const, want = all.find(m => m === this.d.settings().dub.listen), id = NEEDS_OMNI.includes(language) ? "omni" : want && this.models.ready(want) ? want : all.find(m => this.models.ready(m)) ?? "base";
    const m = this.models.list().find(x => x.id === id)!;
    return { id, name: m.name, mb: m.ready ? 0 : m.mb };
  }
  /** The free voices of this computer for other pages, with the names of Google's voices (the first of them is the first free voice). Null = they have to be downloaded first. */
  freeVoice(names: string[]): ((text: string, voice: string, out: string, signal?: AbortSignal, language?: string) => Promise<void>) | null {
    if (!this.models.ready("voices")) return null;
    return async (text, voice, out, signal, language) => {
      const lang = languageOf(text) || language || "en", l = dubLanguage(lang);
      if (!l?.free) throw new StudioError("not_supported", `The free voices do not speak ${l?.name ?? lang}.`, { hint: "Record your own voice, or add a Gemini key in Settings → Connections.", retryable: false });
      await say(text, { engine: "local", id: LOCAL_VOICES[Math.max(0, names.indexOf(voice)) % LOCAL_VOICES.length].id }, "", lang, out, this.sayWith(), { signal });
    };
  }
  /** What is said in this file, heard on this computer. Downloads nothing: the window asks the user first (`ear`). */
  async hearFile(file: string, seconds: number, language = "", o: ListenRun = {}): Promise<HeardLine[]> {
    const raw = path.join(this.d.dataDir, `hear-${Date.now()}-${Math.round(Math.random() * 1e6)}.raw`), code = DUB_LANGUAGES.find(l => l.code === language || l.name.toLowerCase() === language.toLowerCase())?.code ?? "";
    const ready = (lang: string) => { const m = this.ear(lang); if (m.mb) throw new NeedsEar(m); return m; }, once = async (lang: string) => { const m = ready(lang); return hear(raw, seconds, { with: m.id as ListenWith, language: lang }, this.ears(), o); };
    ready(code); fs.mkdirSync(this.d.dataDir, { recursive: true });
    try {
      await ffmpeg(["-i", file, "-map", "0:a:0", "-f", "s16le", "-ar", "16000", "-ac", "1", raw], { signal: o.signal });
      const r = await once(code);
      return (r.needs ? await once(r.language) : r).lines;
    } finally { fs.rmSync(raw, { force: true }); }
  }

  /** Listens to the video and makes new lines and characters. `needs` = this language needs another model first. */
  async listen(id: string, want: DubListenOptions): Promise<{ lines: number; language: string; notes: string[]; needs?: "omni" }> {
    return this.task(id, "Listening", async (signal, onStage) => {
      const p = this.get(id), o: ListenRun = { signal, onStage };
      this.needVideo(p); this.needSound(p);
      let raw = "";
      try {
        raw = await this.voicesOnly(id, o);
        let r = await listen(raw, p.media.duration, want, this.ears(), o);
        if (r.needs && this.models.ready(r.needs)) r = await listen(raw, p.media.duration, { ...want, with: r.needs, language: r.language }, this.ears(), o);
        if (r.needs) return { lines: 0, language: r.language, notes: r.notes, needs: r.needs };
        if (!r.lines.length) throw new StudioError("bad_response", "Nobody speaks in this video, or nothing could be understood.", { hint: "Try a better model or choose the language yourself. You can also add lines yourself or import an SRT file." });
        this.change(id, q => {
          q.source = r.language || q.source;
          q.characters = this.people(r.people);
          q.lines = r.lines.map(l => ({ id: uid("l"), start: l.start, end: l.end, speaker: (q.characters[l.speaker] ?? q.characters[0]).id, text: l.text, translation: "" }));
          this.spread(q);
        });
        this.d.log(`✔ ${r.lines.length} lines in ${dubLangName(r.language) || "an unknown language"}, ${r.people.length} ${r.people.length === 1 ? "speaker" : "speakers"}.`);
        return { lines: r.lines.length, language: r.language, notes: r.notes };
      } finally { if (raw) fs.rmSync(raw, { force: true }); }
    });
  }
  private people(list: Person[]): DubCharacter[] {
    const out: DubCharacter[] = [], n = { male: 0, female: 0, unknown: 0 };
    for (const x of list) { n[x.gender]++; out.push(this.newCharacter({ characters: out }, { name: `${{ male: "Man", female: "Woman", unknown: "Speaker" }[x.gender]} ${n[x.gender]}`, gender: x.gender })); }
    return out;
  }
  /** Finds out again who speaks (also for lines from an SRT file). Texts and translations stay. `count` 0 = the app finds the number of people. */
  async findSpeakers(id: string, count = 0): Promise<number> {
    return this.task(id, "Finding out who speaks", async (signal, onStage) => {
      const p = this.get(id), o: ListenRun = { signal, onStage };
      this.needVideo(p); this.needSound(p);
      if (!p.lines.length) throw new Error("There are no lines yet.");
      let raw = "";
      try {
        raw = await this.voicesOnly(id, o);
        const r = await speakers(raw, p.lines.map(l => ({ start: l.start, end: l.end, text: "", id: l.id })), count, this.ears(), o);
        this.change(id, q => {
          const of = new Map(r.lines.map(l => [l.id, l.speaker]));
          q.characters = this.people(r.people);
          for (const l of q.lines) { l.speaker = (q.characters[of.get(l.id) ?? 0] ?? q.characters[0]).id; delete l.error; }
          this.spread(q);
        });
        return r.people.length;
      } finally { if (raw) fs.rmSync(raw, { force: true }); }
    });
  }

  /** The AI for texts. Without a key, or when its service is busy, the user takes the request to a free AI chat, when there is a `title` for it. */
  private ai(title = "", signal?: AbortSignal): AiJson {
    const own = this.d.ai ?? aiWithKey(this.d.settings().ai, this.d.keys()), ai = title ? aiOrFree(own, title, signal) : own;
    if (!ai) throw new StudioError("auth", "Translating needs a Gemini key (free) or a Claude key.", { hint: "Add one in Settings → Connections. Or save the lines as SRT, translate the file somewhere else, and import it again." });
    return ai;
  }
  /** Translates these lines (none given = all without a translation). Returns how many are still missing. */
  async translate(id: string, only?: string[], again = false): Promise<{ done: number; missing: number }> {
    return this.task(id, "Translating", async (signal, stage) => {
      const p = this.get(id), ids = p.lines.filter(l => l.text.trim() && (only ? only.includes(l.id) : again || !l.translation.trim())).map(l => l.id);
      if (!p.lines.some(l => l.text.trim())) throw new Error("There is no text to translate yet. Press \"Listen\" first, add lines, or import an SRT file.");
      if (!ids.length) return { done: 0, missing: 0 };
      const ai = this.ai("Translation", signal), before = this.snapshot(p), was = new Map(p.lines.map(l => [l.id, l.translation]));
      let done = 0;
      const missing = await translateDub(p, ids, ai, { signal, onDone: (texts, n, total) => {
        // a translation the user has typed in the meantime stays
        this.change(id, q => { for (const l of q.lines) { const t = texts.get(l.id); if (t && l.translation === was.get(l.id)) { l.translation = t; delete l.error; done++; } } }, false);
        stage("Translating", n / total, `${n} of ${total}`);
      } }).finally(() => { if (done) this.remember(id, before); });
      this.d.log(`✔ ${done} lines translated into ${dubLangName(p.target)}${missing ? `, ${missing} are missing` : ""}.`);
      return { done, missing };
    });
  }
  /** Makes texts shorter whose voice is too long for the video, and their voices again. */
  async shorten(id: string, only?: string[]): Promise<{ done: number; missing: number }> {
    const r = await this.task(id, "Making the texts shorter", async (signal, stage) => {
      const p = this.get(id), long = new Set(plan(p).filter(x => x.fit === "long").map(x => x.id)), ids = only ?? [...long];
      if (!ids.length) return { done: 0, missing: 0, ids: [] as string[] };
      const before = this.snapshot(p), changed: string[] = [];
      const missing = await shortenLines(p, ids, this.ai("Shorter lines", signal), { signal, onDone: (texts, n, total) => {
        this.change(id, q => { for (const l of q.lines) { const t = texts.get(l.id); if (t) { if (l.translation.trim()) l.translation = t; else if (q.source === q.target) l.translation = t; changed.push(l.id); } } }, false);
        stage("Making the texts shorter", n / total);
      } }).finally(() => { if (changed.length) this.remember(id, before); });
      return { done: changed.length, missing, ids: changed.filter(x => p.lines.find(l => l.id === x)?.voice?.from === "ai") };
    });
    if (r.ids.length) await this.makeVoices(id, r.ids);
    return { done: r.done, missing: r.missing };
  }

  // ------------------------------------------------------------ SRT and VTT
  /** Reads a subtitles file. Tells first what is in it, so the window can ask how to use it. `late` = lines that come after the end of this video (they are left out). */
  peekSubs(id: string, file: string): { lines: number; late: number; language: string; first: string; as: "original" | "translation" } {
    const s = readSubs(fs.readFileSync(file, "utf8")), p = this.get(id), language = languageOf(s.slice(0, 60).map(x => x.text).join(" "));
    if (!s.length) throw new Error("There are no subtitles in this file. Use an .srt or .vtt file.");
    // what it probably is: a text in the new language, or, when the letters do not tell it, something for the lines that are there already
    const translated = p.source !== p.target && (language ? language === p.target : !OWN_LETTERS.includes(p.target) && p.lines.some(l => l.text.trim()));
    return { lines: s.length, late: s.filter(x => x.start >= p.media.duration - 0.1).length, language, first: s[0].text, as: translated ? "translation" : "original" };
  }
  importSubs(id: string, file: string, as: "original" | "translation"): DubView {
    const s = readSubs(fs.readFileSync(file, "utf8"));
    if (!s.length) throw new Error("There are no subtitles in this file. Use an .srt or .vtt file.");
    if (s.every(x => x.start >= this.get(id).media.duration - 0.1)) throw new Error("All lines of this file come after the end of the video. Does the file belong to another video?");
    return this.change(id, p => {
      const end = p.media.duration, list = s.filter(x => x.start < end - 0.1).map(x => ({ ...x, end: Math.min(end, Math.max(x.end, x.start + 0.2)) }));
      const who = (name?: string) => { if (!name) return this.firstCharacter(p).id; const c = p.characters.find(x => x.name.toLowerCase() === name.toLowerCase()); if (c) return c.id; const n = this.newCharacter(p, { name: name.slice(0, 40), gender: ROLES.find(r => r.name.toLowerCase() === name.toLowerCase())?.gender ?? "unknown" }); p.characters.push(n); return n.id; };
      const fresh = (x: (typeof list)[number]): DubLine => ({ id: uid("l"), start: r2(x.start), end: r2(x.end), speaker: who(x.speaker), text: as === "original" ? x.text : "", translation: as === "translation" ? x.text : "" });
      if (as === "original" || !p.lines.length) {
        p.lines = list.map(fresh);
        if (as === "original") p.source = languageOf(list.map(x => x.text).join(" ")) || p.source;
        return;
      }
      // the translation of lines that are there: one by one when the number is the same, else by time
      const mine = [...p.lines].sort((a, b) => a.start - b.start), overlap = (a: { start: number; end: number }, b: { start: number; end: number }) => Math.min(a.end, b.end) - Math.max(a.start, b.start);
      if (mine.length === list.length && mine.filter((l, i) => Math.abs(l.start - list[i].start) < 1.5).length > mine.length * 0.6) { mine.forEach((l, i) => { l.translation = list[i].text; }); return; }
      const got = new Map<string, string[]>();
      for (const x of list) { const best = [...mine].sort((a, b) => overlap(b, x) - overlap(a, x))[0]; if (best && overlap(best, x) > Math.min(0.3, (x.end - x.start) * 0.3)) got.set(best.id, [...(got.get(best.id) ?? []), x.text]); else p.lines.push(fresh(x)); }
      for (const l of mine) { const t = got.get(l.id); if (t) l.translation = t.reduce(joinTexts, ""); }
    });
  }
  /** Saves the lines as a subtitles file in the export folder of the project. */
  exportSubs(id: string, what: "original" | "translation", format: "srt" | "vtt"): string {
    const p = this.get(id), f = this.file(p, "export", `${slug(p.name)}.${(what === "original" ? p.source : p.target) || "original"}.${format}`);
    const list = this.subLines(p, what);
    if (!list.length) throw new Error(what === "original" ? "There are no lines yet." : "There is no translation yet.");
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, (format === "srt" ? toSrt : toVtt)(list));
    return f;
  }
  private subLines(p: DubProject, what: "original" | "translation") { return subTimes(p, plan(p)).map(t => ({ start: t.start, end: t.end, text: what === "original" ? t.line.text : spoken(p, t.line) })).filter(x => x.text.trim()); }

  // ------------------------------------------------------------ the finished video
  async export(id: string, options: DubExportOptions): Promise<DubExport> {
    return this.task(id, "Exporting", async (signal, stage) => {
      const p = this.get(id), t0 = Date.now(), work = this.file(p, "work"), secs = p.media.duration;
      this.needVideo(p);
      const lines = this.view(id, p).lines.filter(l => l.voice);
      if (!lines.length) throw new Error("There are no voices yet. Press \"Make all voices\" first.");
      try { const s = fs.statfsSync(p.dir), need = secs * 2.4e6 + 200e6; if (s.bavail * s.bsize < need) throw new StudioError("disk_full", `Not enough free space: the export needs about ${Math.ceil(need / 1e6)} MB.`, { hint: "Free some space, or choose another folder in Settings." }); } catch (e) { if (e instanceof StudioError) throw e; }
      const o: ListenRun = { signal, onStage: stage };
      if (p.sound.mode === "music" && p.media.hasAudio && !(p.split && fs.existsSync(this.file(p, "sound", "music.flac")))) {
        fs.rmSync(await this.takeApart(id, o), { force: true });
        p.split = this.get(id).split;
      }
      fs.rmSync(work, { recursive: true, force: true }); fs.mkdirSync(work, { recursive: true });
      try {
        stage("Preparing the voices", 0);
        const sounds = await this.finish(p, lines, signal, n => stage("Preparing the voices", n / lines.length, `${n} of ${lines.length}`)), voices: Placed[] = sounds.map(s => ({ file: s.file, at: s.at }));
        const size = outSize(p.media, options.size), stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19), out = this.file(p, "export", `${slug(p.name)}_${p.target}_${size.W}x${size.H}_${stamp}.mp4`);
        const music = p.sound.mode === "music" && p.media.hasAudio ? this.file(p, "sound", "music.flac") : null, job = { project: p, voices, music, loud: p.split ?? (await this.loudness(p, signal)), work, out, fontsDir: this.d.fontsDir, options, signal };
        await mixSound({ ...job, onProgress: x => stage("Mixing the sound", x) });
        const r = await makeVideo({ ...job, onProgress: x => stage("Making the video", x) });
        const subs: string[] = [];
        if (options.subsFiles) for (const what of ["translation", "original"] as const) { const list = this.subLines(p, what), lang = what === "original" ? p.source || "original" : p.target; if (list.length && !(what === "original" && p.source === p.target)) for (const [ext, make] of [["srt", toSrt], ["vtt", toVtt]] as const) { const f = out.replace(/\.mp4$/, `.${lang}.${ext}`); fs.writeFileSync(f, make(list)); subs.push(f); } }
        const e: DubExport = { file: r.file, at: Date.now(), seconds: secs, mb: Math.round(fs.statSync(r.file).size / 1e5) / 10, subs };
        this.change(id, q => { q.lastExport = e; }, false);
        this.d.log(`✔ Dubbed video saved: ${path.basename(r.file)} (${secs.toFixed(1)} s in ${((Date.now() - t0) / 1000).toFixed(0)} s${r.copied ? ", picture copied without loss" : ""}).`);
        return e;
      } finally { fs.rmSync(work, { recursive: true, force: true }); }
    });
  }
  /** Loudness of the old sound when it was not taken apart. */
  private async loudness(p: DubProject, signal: AbortSignal) {
    if (!p.media.hasAudio || p.sound.mode === "off") return undefined;
    const { measureLoudness } = await import("../studio/render");
    return { all: (await measureLoudness(p.video, signal).catch(() => null))?.i ?? null, voices: null, music: null };
  }

  private exported(id: string): { p: DubProject; e: DubExport } { const p = this.get(id), e = p.lastExport; if (!e || !fs.existsSync(e.file)) throw new Error("Export the video first."); return { p, e }; }
  /** Puts the finished video on the Review & Post page. Nothing is posted before the user approves it there. */
  async toReview(id: string): Promise<{ caption: boolean }> {
    const { p, e } = this.exported(id), r = p.media.width / p.media.height, aspect = r > 1.2 ? "16:9" : r < 0.72 ? "9:16" : r < 0.9 ? "4:5" : "1:1";
    let caption = "";
    try { caption = await postText(p, this.ai()); } catch (x) { this.d.log(`No post text was written: ${(x as Error).message}`, "warn"); }
    const note = p.lines.some(l => l.voice?.from === "ai") ? aiNote(p.target) : "";          // own recordings need no note
    this.d.queueFile(e.file, p.name, [caption, note].filter(Boolean).join("\n\n"), aspect, e.seconds, p.id, "dub", p.video);
    return { caption: !!caption };
  }
  /** Opens the finished video as a new project of the Video Editor. */
  async toEditor(id: string): Promise<string> {
    const { p, e } = this.exported(id), r = p.media.width / p.media.height, q = this.d.editor.create(p.name, r > 1.2 ? "16:9" : r < 0.72 ? "9:16" : r < 0.9 ? "4:5" : "1:1");
    await this.d.editor.importMedia(q.id, [e.file]);
    return q.id;
  }

  // ------------------------------------------------------------ the page
  state(): DubState {
    const s = this.d.settings(), k = this.d.keys(), { hasAzureKey, ...dub } = s.dub;
    return { models: this.models.list(), hasAi: !!this.d.ai || !!k.geminiKey || !!k.claudeKey, hasGemini: !!k.geminiKey, hasAzure: hasAzureKey, running: [...this.running.values()].map(r => r.now), settings: dub };
  }
  private loading: AbortController | null = null;
  /** Downloads one model before it is needed. */
  async getModel(id: SpeechModelId): Promise<ModelInfo[]> {
    if (this.loading) throw new Error("A download is running. Wait until it is done.");
    const ctl = (this.loading = new AbortController());
    try { await this.models.get(id, { signal: ctl.signal, onProgress: (share, what) => this.d.emit("dub:model", { id, share, what }) }); return this.models.list(); }
    finally { this.loading = null; this.d.emit("dub:model", { id, share: 1, what: "done" }); }
  }
  stopModel(): void { this.loading?.abort(); }
  removeModel(model: SpeechModelId): ModelInfo[] { if (this.running.size) throw new Error("The app is still working. Wait until it is done."); this.models.remove(model); return this.models.list(); }
}

const PostSchema = z.object({ caption: z.string().describe("Post text without hashtags."), hashtags: z.array(z.string()).describe("4 to 6 hashtags.") });
/** Post text and hashtags in the language of the new voices, from what is said in the video. */
export async function postText(p: DubProject, ai: AiJson): Promise<string> {
  const said = [...p.lines].sort((a, b) => a.start - b.start).map(l => spoken(p, l)).filter(Boolean).join(" ").slice(0, 6000);
  const r = await ai(PostSchema, `You write the post text for a video on Facebook, TikTok or YouTube.
1 to 3 short sentences in natural spoken language that make people curious, then one honest question about the topic. No "like and share", no "tag a friend". Use only what the text of the video says.
Hashtags: 4 to 6, the most specific ones first, in the language of the text and in English.`, `LANGUAGE: ${dubLangName(p.target)}\nTITLE: "${p.name}"\nWHAT IS SAID IN THE VIDEO:\n${said}`);
  return [r.caption.replace(/(^|\s)#[^\s#]+/g, "").trim().slice(0, 1500), cleanTags(r.hashtags, 6).join(" ")].filter(Boolean).join("\n\n");
}
