// Listening: what is said in a video, when, in which language, and by whom.
// Everything runs on this computer (src/main/speech/), or Gemini listens over the internet with the user's own key.
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { NEEDS_OMNI, sameCode, type DubListenOptions, type DubLoudness, type Gender, type ListenWith } from "../../shared/dub";
import { gemini } from "../gemini";
import { ffmpeg, steady } from "../music/ffmpeg";
import { threads, type SpeechProcess } from "../speech/client";
import { languageOf, linesPerSpeaker, placeTexts, tidy, type HeardLine, type Span } from "../speech/lines";
import type { SpeechModels } from "../speech/models";
import { StudioError } from "../studio/http";
import { hearingParts } from "../studio/localize";
import { measureLoudness } from "../studio/render";

export interface Ears { engine: SpeechProcess; models: SpeechModels; vad: string; geminiKey?: string; geminiModel: string; log?: (m: string, level?: "info" | "warn" | "error") => void }
export interface ListenRun { signal?: AbortSignal; onStage?: (stage: string, share: number, note?: string) => void }
export interface FoundLine extends HeardLine { speaker: number }
export interface Person { gender: Gender; pitch: number }
export interface Found { language: string; lines: FoundLine[]; people: Person[]; notes: string[]; needs?: "omni" }

const stopped = (o: ListenRun) => { if (o.signal?.aborted) throw new StudioError("cancelled", "Stopped."); };
const s16 = (rate: number, channels: number) => ["-f", "s16le", "-ar", String(rate), "-ac", String(channels)];

/** Downloads a model when it is missing, and shows how far it is. */
export async function modelFor(id: Parameters<SpeechModels["get"]>[0], w: Pick<Ears, "models">, o: ListenRun): Promise<string> {
  const m = w.models.list().find(x => x.id === id)!;
  return w.models.get(id, { signal: o.signal, onProgress: (x, what) => o.onStage?.(what === "download" ? `Getting "${m.name}" (${m.mb} MB, only once)` : `Unpacking "${m.name}"`, x) });
}

// ------------------------------------------------------------ the sound in two parts: voices, and everything else
export interface SplitSound { music: string; voices16: string; loud: DubLoudness }
/** Takes the voices out of the sound. `music` stays in the project (it goes into the new video), `voices16` is only for listening. */
export async function splitSound(file: string, seconds: number, dir: string, w: Ears, o: ListenRun = {}): Promise<SplitSound> {
  const model = await modelFor("music", w, o), f = (n: string) => path.join(dir, n);
  fs.mkdirSync(dir, { recursive: true });
  try { const s = fs.statfsSync(dir), need = seconds * 44100 * 11 + 200e6; if (s.bavail * s.bsize < need) throw new StudioError("disk_full", `Not enough free space: this step needs ${Math.ceil(need / 1e6)} MB for a moment.`, { hint: "Free some space, or choose another folder in Settings." }); } catch (e) { if (e instanceof StudioError) throw e; }
  const raw = { all: f("all.raw"), music: f("music.raw"), voices: f("voices.raw") }, music = f("music.flac"), voices16 = f("voices16.raw"), stage = "Taking the voices out of the music";
  try {
    o.onStage?.(stage, 0);
    await ffmpeg(["-i", file, "-map", "0:a:0", "-af", steady(44100), ...s16(44100, 2), raw.all], { signal: o.signal, onProgress: s => o.onStage?.(stage, (s / seconds) * 0.15) });
    await w.engine.run("separate", { sound: raw.all, out: raw.music, voices: raw.voices, vocals: path.join(model, "vocals.int8.onnx"), music: path.join(model, "accompaniment.int8.onnx"), threads: threads() }, { signal: o.signal, onProgress: x => o.onStage?.(stage, 0.15 + x * 0.7) });
    await Promise.all([
      ffmpeg([...s16(44100, 2), "-i", raw.music, "-c:a", "flac", "-compression_level", "3", `${music}.part.flac`], { signal: o.signal }),
      ffmpeg([...s16(44100, 1), "-i", raw.voices, ...s16(16000, 1), voices16], { signal: o.signal }),
    ]);
    fs.renameSync(`${music}.part.flac`, music);
    const wavOf = async (src: string, channels: number) => { const x = `${src}.wav`; await ffmpeg([...s16(44100, channels), "-i", src, "-c:a", "copy", x], { signal: o.signal }); try { return (await measureLoudness(x, o.signal))?.i ?? null; } finally { fs.rmSync(x, { force: true }); } };
    const [all, voices, rest] = await Promise.all([wavOf(raw.all, 2), wavOf(raw.voices, 1), wavOf(raw.music, 2)]);
    o.onStage?.(stage, 1);
    return { music, voices16, loud: { all, voices, music: rest } };
  } catch (e) { stopped(o); throw e; } finally { for (const x of [...Object.values(raw), `${music}.part.flac`]) fs.rmSync(x, { force: true }); }
}

// ------------------------------------------------------------ Gemini
export const HeardSchema = z.object({ language: z.string().describe("Two-letter code of the language that is spoken, e.g. en, km, zh."), lines: z.array(z.object({ start: z.number(), end: z.number(), text: z.string() })) });
/** Listens over the internet. Its times are only rough, so every sentence is moved to where somebody really speaks. */
export async function hearWithGemini(sound16: string, seconds: number, speech: Span[], language: string, w: Ears, o: ListenRun): Promise<{ language: string; lines: HeardLine[] }> {
  if (!w.geminiKey) throw new StudioError("auth", "Listening with Gemini needs your Gemini key.", { hint: "Add it in Settings → Connections, or choose a model that works on this PC." });
  const g = gemini(w.geminiKey), pauses = speech.slice(1).map((s, i) => ({ start: speech[i].end, end: s.start })), parts = hearingParts(seconds, pauses), out: HeardLine[] = [], votes = new Map<string, number>();
  for (const [i, p] of parts.entries()) {
    stopped(o);
    const mp3 = `${sound16}.${i}.mp3`, len = p.end - p.start;
    try {
      await ffmpeg([...s16(16000, 1), "-ss", p.start.toFixed(3), "-t", len.toFixed(3), "-i", sound16, "-c:a", "libmp3lame", "-b:a", "48k", mp3], { signal: o.signal });
      const r = await g.models.generateContent({
        model: w.geminiModel,
        contents: [{ role: "user", parts: [{ inlineData: { mimeType: "audio/mpeg", data: fs.readFileSync(mp3).toString("base64") } }, { text: `Write down everything that is said in this sound (${Math.round(len)} seconds), sentence by sentence, in the language that is spoken${language ? ` (${language})` : ""}. Do not translate. `
          + `Every sentence is one line, with the start and end in seconds when it is heard, and normal punctuation. A new line starts when another person speaks. Leave out songs, noises and music. Times must increase and stay within 0-${len.toFixed(1)}. If nobody speaks, return no lines.` }] }],
        config: { responseMimeType: "application/json", responseJsonSchema: z.toJSONSchema(HeardSchema), temperature: 0, abortSignal: o.signal },
      });
      if (!r.text) throw new StudioError("bad_response", "Gemini sent no text.", { hint: "Try again, or choose a model that works on this PC." });
      const h = HeardSchema.parse(JSON.parse(r.text)), said = h.lines.map(l => ({ start: p.start + Math.max(0, l.start), end: p.start + Math.min(len, Math.max(l.end, l.start + 0.2)), text: l.text.replace(/\s+/g, " ").trim() })).filter(l => l.text).sort((a, b) => a.start - b.start);
      const code = /^[a-z]{2,3}/.exec(h.language.trim().toLowerCase())?.[0] ?? "";
      if (code) votes.set(code, (votes.get(code) ?? 0) + said.length);
      const here = speech.map(s => ({ start: Math.max(s.start, p.start), end: Math.min(s.end, p.end) })).filter(s => s.end - s.start > 0.1);
      const spans = said.length && here.length ? placeTexts(said.map(l => l.text), here, said.map(l => l.end), true) : said;
      out.push(...said.map((l, k) => ({ ...spans[k], text: l.text })));
    } catch (e) { stopped(o); throw e instanceof StudioError ? e : geminiError(e); } finally { fs.rmSync(mp3, { force: true }); }
    o.onStage?.("Listening", (i + 1) / parts.length);
  }
  return { language: language || ([...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ""), lines: tidy(out) };
}
export function geminiError(e: unknown): StudioError {
  const m = String((e as Error)?.message ?? e), s = Number((e as { status?: number })?.status ?? /"code":\s*(\d+)/.exec(m)?.[1] ?? 0);
  if (s === 429) return new StudioError("rate_limited", "The limit of your Gemini key is used up for now.", { hint: "Wait a while and try again, or choose something that works on this PC." });
  if (s === 401 || s === 403 || /API key/i.test(m)) return new StudioError("auth", "Gemini did not accept the key.", { hint: "Check the Gemini key in Settings → Connections." });
  if (s >= 500) return new StudioError("server", "Gemini has a problem right now.", { hint: "Try again in a few minutes." });
  return new StudioError("bad_response", `Gemini could not do this: ${m.slice(0, 200)}`, { hint: "Try again." });
}

// ------------------------------------------------------------ all steps
const WHISPER: Partial<Record<ListenWith, string>> = { tiny: "tiny", base: "base", turbo: "turbo" };
/** These languages need the model for 1,600 languages: Whisper writes them wrong. */
export const listenModel = (o: Pick<DubListenOptions, "with" | "language">): ListenWith => (WHISPER[o.with] && NEEDS_OMNI.includes(o.language) ? "omni" : o.with);

/** `sound16` = the voices alone or the whole sound: one track, 16,000 values per second, 16 bit. */
export async function hear(sound16: string, seconds: number, want: Pick<DubListenOptions, "with" | "language">, w: Ears, o: ListenRun = {}): Promise<{ language: string; lines: HeardLine[]; notes: string[]; needs?: "omni" }> {
  const notes: string[] = [], how = listenModel(want);
  let r: { language: string; lines: HeardLine[] };
  if (how === "gemini") {
    if (!w.geminiKey) throw new StudioError("auth", "Listening with Gemini needs your Gemini key.", { hint: "Add it in Settings → Connections, or choose a model that works on this PC." });
    o.onStage?.("Listening", 0);
    const speech = await w.engine.run("speech", { sound: sound16, vad: w.vad }, { signal: o.signal });
    r = speech.length ? await hearWithGemini(sound16, seconds, speech, want.language, w, o) : { language: want.language, lines: [] };
  } else {
    const dir = await modelFor(how, w, o), letters = how === "omni";
    o.onStage?.("Listening", 0);
    const x = await w.engine.run("listen", { sound: sound16, vad: w.vad, kind: letters ? "letters" : "whisper", dir, name: WHISPER[how] ?? "", language: letters ? "" : whisperCode(want.language), threads: threads(), skip: want.language ? [] : NEEDS_OMNI }, { signal: o.signal, onProgress: s => o.onStage?.("Listening", s) });
    if (!want.language && NEEDS_OMNI.includes(x.language) && !letters) return { language: x.language, lines: [], notes, needs: "omni" };
    if (x.unclear) notes.push(`${x.unclear} ${x.unclear === 1 ? "part" : "parts"} could not be understood. Listen to the video and add the missing lines yourself.`);
    r = { language: letters ? want.language || languageOf(x.lines.map(l => l.text).join(" ")) : x.language, lines: x.lines };
  }
  stopped(o);
  return { language: sameCode(want.language || r.language), lines: r.lines, notes };
}
/** Hears what is said, and finds out who speaks. */
export async function listen(sound16: string, seconds: number, want: DubListenOptions, w: Ears, o: ListenRun = {}): Promise<Found> {
  const r = await hear(sound16, seconds, want, w, o), { language, notes } = r;
  if (r.needs || !r.lines.length) return { ...r, lines: [], people: [] };
  const s = await speakers(sound16, r.lines, want.speakers, w, o).catch(e => { stopped(o); w.log?.(`Finding the speakers did not work: ${(e as Error).message}`, "warn"); notes.push("The app could not find out who speaks. All lines have the same speaker; you can change it in the list."); return null; });
  return { language, notes, lines: s?.lines ?? r.lines.map(l => ({ ...l, speaker: 0 })), people: s?.people ?? [{ gender: "unknown", pitch: 0 }] };
}
const whisperCode = (c: string) => ({ fil: "tl" } as Record<string, string>)[c] ?? c;

/** Who speaks which line. */
export async function speakers<T extends HeardLine>(sound16: string, lines: T[], count: number, w: Ears, o: ListenRun = {}): Promise<{ lines: (T & { speaker: number; cut?: boolean })[]; people: Person[] }> {
  const dir = await modelFor("speakers", w, o);
  o.onStage?.("Finding out who speaks", 0);
  const r = await w.engine.run("who", { sound: sound16, vad: w.vad, model: path.join(dir, fs.readdirSync(dir).find(f => f.endsWith(".onnx"))!), lines: lines.map(l => ({ start: l.start, end: l.end })), count, threads: threads() }, { signal: o.signal, onProgress: x => o.onStage?.("Finding out who speaks", x) });
  return { lines: linesPerSpeaker(lines, r.parts), people: r.people.map(p => ({ gender: p.gender, pitch: p.pitch })) };
}

/** The whole sound for listening, when the voices are not taken out. */
export async function plainSound(file: string, out: string, seconds: number, o: ListenRun = {}): Promise<string> {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await ffmpeg(["-i", file, "-map", "0:a:0", "-af", steady(16000), ...s16(16000, 1), out], { signal: o.signal, onProgress: s => o.onStage?.("Reading the sound", s / seconds) });
  return out;
}
