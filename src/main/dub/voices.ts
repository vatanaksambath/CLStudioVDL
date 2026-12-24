// The voices of the dubbing: Microsoft Azure and Google Gemini (with the user's own key), or the free voices on this PC.
// A voice file is made once per text; pitch, speed, loudness and effects are added afterwards by ffmpeg, so changing them costs nothing.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { dubLanguage, ENGINES, GEMINI_VOICES, LOCAL_VOICES, preset, type DubCharacter, type VoiceEffect, type VoiceEngine, type VoiceInfo, type VoiceRef } from "../../shared/dub";
import { ffmpeg, hasFilter } from "../music/ffmpeg";
import { StudioError, retryAfterSeconds, sleep } from "../studio/http";
import { geminiSpeaker } from "../studio/tts";
import { threads, type SpeechProcess } from "../speech/client";
import type { SpeechModels } from "../speech/models";
import { louder, readWav, speechLevel, VOICE_LEVEL, writeWav } from "./sound";

// ------------------------------------------------------------ Microsoft Azure (official interface, the user's own key)
export interface AzureAccess { key: string; region: string; base?: string }          // base: only for tests
const azureBase = (a: AzureAccess) => a.base ?? `https://${a.region}.tts.speech.microsoft.com`;
const xml = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]!));
export function azureText(text: string, voice: string, style?: string): string {
  const locale = /^([a-z]{2,3}-(?:[A-Za-z]+-)?[A-Z0-9]{2,})/.exec(voice)?.[1] ?? "en-US", said = xml(text);
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="${locale}"><voice name="${xml(voice)}">${style ? `<mstts:express-as style="${xml(style)}">${said}</mstts:express-as>` : said}</voice></speak>`;
}
function azureError(status: number, said: string, retryAfter?: number): StudioError {
  if (status === 401 || status === 403) return new StudioError("auth", "Microsoft Azure did not accept the key.", { hint: "Check the Azure Speech key and its region in Settings → Connections. The region must be the one of your Speech resource.", status });
  if (status === 429) return new StudioError("rate_limited", "Microsoft Azure: too many requests, or the free amount of this month is used up.", { hint: "Wait a little and press the button again: finished voices stay.", retryAfter, status });
  if (status >= 500) return new StudioError("server", "Microsoft's voice service has a problem right now.", { hint: "Try again in a few minutes.", status });
  return new StudioError("bad_request", `Microsoft Azure did not accept the text (${status})${said ? `: ${said.slice(0, 160)}` : "."}`, { hint: "Try another voice or a shorter text.", status });
}
async function azureAsk(a: AzureAccess, where: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
  for (let n = 1; ; n++) {
    let e: StudioError;
    try {
      const time = AbortSignal.timeout(60_000);
      const r = await fetch(`${azureBase(a)}${where}`, { ...init, headers: { "Ocp-Apim-Subscription-Key": a.key, "User-Agent": "CLStudioVDL", ...init.headers }, signal: signal ? AbortSignal.any([signal, time]) : time });
      if (r.ok) return r;
      e = azureError(r.status, (await r.text().catch(() => "")).replace(/<[^>]+>/g, " ").trim(), retryAfterSeconds(r.headers.get("retry-after")));
    } catch (x) {
      if (signal?.aborted) throw new Error("cancelled");
      if (x instanceof StudioError) throw x;
      e = new StudioError("network", `Could not reach Microsoft Azure (${a.region}).`, { hint: "Check your internet connection, and the region in Settings → Connections." });
    }
    if (n >= 4 || !["rate_limited", "server", "network"].includes(e.code)) throw e;
    await sleep(Math.min(20_000, e.o.retryAfter ? e.o.retryAfter * 1000 : 1500 * 2 ** (n - 1)), signal);
  }
}
/** All voices of the user's region. */
export async function azureVoices(a: AzureAccess, signal?: AbortSignal): Promise<(VoiceInfo & { locale: string })[]> {
  const list = await (await azureAsk(a, "/cognitiveservices/voices/list", {}, signal)).json() as { ShortName: string; DisplayName?: string; LocalName?: string; Gender?: string; Locale: string; StyleList?: string[]; Status?: string }[];
  return list.filter(v => v.ShortName && v.Locale && v.Status !== "Deprecated").map(v => ({ engine: "azure" as const, id: v.ShortName, name: v.DisplayName || v.ShortName, gender: v.Gender === "Male" ? "male" as const : v.Gender === "Female" ? "female" as const : "unknown" as const, locale: v.Locale, ...(v.StyleList?.length ? { styles: v.StyleList } : {}) }));
}
async function azureSay(a: AzureAccess, text: string, voice: string, style: string | undefined, out: string, signal?: AbortSignal): Promise<void> {
  const r = await azureAsk(a, "/cognitiveservices/v1", { method: "POST", headers: { "Content-Type": "application/ssml+xml", "X-Microsoft-OutputFormat": "riff-24khz-16bit-mono-pcm" }, body: azureText(text, voice, style) }, signal);
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length < 1000 || b.subarray(0, 4).toString("latin1") !== "RIFF") throw new StudioError("bad_response", "Microsoft Azure sent no sound for this text.", { hint: "Is the text in the language of this voice?" });
  fs.writeFileSync(out, b);
}

// ------------------------------------------------------------ which voices are there
/** Short codes and Microsoft's codes for the same language. */
const inLanguage = (locale: string, lang: string) => { const l = dubLanguage(lang)?.locale ?? lang, two = l.split("-")[0]; return locale.toLowerCase().split("-")[0] === two.toLowerCase() && (lang !== "zh" || /^zh-(CN|TW|HK)$/.test(locale)); };
const nice = (id: string) => id.replace(/^.*-/, "").replace(/(Multilingual)?Neural$/, "");
/** Microsoft's voices for a language: from the list of the region, or the two standard voices when there is no list yet. */
export function azureFor(lang: string, all: (VoiceInfo & { locale: string })[] | null): VoiceInfo[] {
  const L = dubLanguage(lang);
  const own = all?.filter(v => inLanguage(v.locale, lang)).sort((a, b) => Number(b.locale === L?.locale) - Number(a.locale === L?.locale) || Number(b.id.endsWith(L?.male ?? "?") || b.id.endsWith(L?.female ?? "?")) - Number(a.id.endsWith(L?.male ?? "?") || a.id.endsWith(L?.female ?? "?")) || a.id.localeCompare(b.id)) ?? [];
  if (own.length) return own.map(({ locale, ...v }) => ({ ...v, ...(locale === L?.locale ? {} : { hint: locale }) }));
  return L ? [...(L.male ? [{ engine: "azure" as const, id: `${L.locale}-${L.male}`, name: nice(L.male), gender: "male" as const }] : []), ...(L.female ? [{ engine: "azure" as const, id: `${L.locale}-${L.female}`, name: nice(L.female), gender: "female" as const }] : [])] : [];
}
export const localFor = (lang: string): VoiceInfo[] => (dubLanguage(lang)?.free ? LOCAL_VOICES : []);
export const voicesFor = (lang: string, azure: (VoiceInfo & { locale: string })[] | null): Record<VoiceEngine, VoiceInfo[]> => ({ azure: azureFor(lang, azure), gemini: GEMINI_VOICES, local: localFor(lang) });

/** A voice for a character that has none: the right gender, and not the voice of another character as long as there are enough. */
export function chooseVoice(c: Pick<DubCharacter, "gender">, list: VoiceInfo[], taken: VoiceRef[]): VoiceInfo | null {
  if (!list.length) return null;
  const fit = list.filter(v => c.gender === "unknown" || v.gender === c.gender), pool = fit.length ? fit : list, uses = (v: VoiceInfo) => taken.filter(t => t.engine === v.engine && t.id === v.id).length;
  return [...pool].sort((a, b) => uses(a) - uses(b) || pool.indexOf(a) - pool.indexOf(b))[0];
}

// ------------------------------------------------------------ making one voice file
export interface SayWith { azure: AzureAccess | null; geminiKey: string | undefined; geminiModel: string; engine: SpeechProcess; models: SpeechModels }
const TRIM = "silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.03,areverse,silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.08,areverse";
type AzureList = (VoiceInfo & { locale: string })[] | null;
/** How this voice is asked to speak: words for Gemini, a style name for Microsoft (only some voices have them), nothing for the free voices. */
export function styleOf(v: VoiceRef, presetId: string, voices: AzureList): string {
  const p = preset(presetId);
  if (v.engine === "gemini") return p.style;
  if (v.engine !== "azure") return "";
  const has = voices?.find(x => x.id === v.id)?.styles ?? [];
  return p.azure?.find(s => has.includes(s)) ?? "";
}
/** Changes when the text, the voice or its style changes, but not with pitch, speed, loudness or effect. */
export const voiceKey = (text: string, v: VoiceRef, style: string, lang: string): string => crypto.createHash("sha256").update(JSON.stringify([text.trim(), v.engine, v.id, style, v.engine === "azure" ? "" : lang])).digest("hex").slice(0, 20);

/** Speaks a text into `out` (wav, 48 kHz, one track, without silence at the ends). Returns its length in seconds. */
export async function say(text: string, v: VoiceRef, style: string, lang: string, out: string, w: SayWith, o: { signal?: AbortSignal; onModel?: (share: number, what: "download" | "unpack") => void } = {}): Promise<number> {
  const raw = `${out}.raw.wav`, { signal } = o;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  try {
    if (v.engine === "azure") {
      if (!w.azure) throw new StudioError("auth", "The voices of Microsoft Azure need your Azure Speech key.", { hint: "Add the key in Settings → Connections (there is a free plan), or choose another voice." });
      await azureSay(w.azure, text, v.id, style || undefined, raw, signal);
    } else if (v.engine === "gemini") {
      if (!w.geminiKey) throw new StudioError("auth", "The voices of Google need your Gemini key.", { hint: "Add the Gemini key in Settings → Connections, or choose another voice." });
      await geminiSpeaker(w.geminiKey, w.geminiModel, style)(text, v.id, raw, signal).catch(e => { throw e instanceof StudioError ? new StudioError(e.code, e.message, { ...e.o, hint: GEMINI_HINT[e.code] ?? e.o.hint }) : e; });
    } else {
      if (!dubLanguage(lang)?.free) throw new StudioError("not_supported", `The free voices on this PC do not speak ${dubLanguage(lang)?.name ?? lang}.`, { hint: "Choose a voice of Microsoft Azure or Google Gemini.", retryable: false });
      const dir = await w.models.get("voices", { signal, onProgress: o.onModel });
      await w.engine.run("speak", { text, voice: Number(v.id) || 0, language: lang, speed: 1, dir, out: raw, threads: threads() }, { signal });
    }
    return await cleanVoice(raw, out, signal);
  } finally { fs.rmSync(raw, { force: true }); }
}
const GEMINI_HINT: Partial<Record<string, string>> = {
  rate_limited: "Finished voices stay. Wait a while and press the button again, or use a voice of Microsoft Azure: its free plan allows much more.",
  auth: "Check the Gemini key in Settings → Connections, or choose another voice.", server: "Try again in a few minutes, or choose another voice.", bad_response: "Try again, or choose another voice.", not_supported: "Choose a voice of Microsoft Azure, or record your own voice.",
};
/** Any sound file -> a voice file for the project: 48 kHz, one track, without silence at the ends. Returns its length in seconds. */
export async function cleanVoice(from: string, out: string, signal?: AbortSignal): Promise<number> {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await ffmpeg(["-i", from, "-map", "0:a:0", "-af", `aresample=48000,aformat=channel_layouts=mono,${TRIM}`, "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", out], { signal });
  const sec = readWav(out).samples.length / 48000;
  if (sec < 0.12) { fs.rmSync(out, { force: true }); throw new StudioError("bad_response", "There is no voice in this sound.", { hint: "Is the text in the language of the voice? Try again, or choose another voice." }); }
  return Math.round(sec * 1000) / 1000;
}
export const engineName = (e: VoiceEngine): string => ENGINES.find(x => x.id === e)!.name;

// ------------------------------------------------------------ pitch, speed, loudness, effect
/** `tail` = seconds that an echo sounds after the last word, `pitch` = how high the voice is for this effect (1 = no change). */
const EFFECT: Record<VoiceEffect, { f: string; tail: number; pitch?: number }> = {
  none: { f: "", tail: 0 },
  phone: { f: "highpass=f=350,lowpass=f=3200,acompressor=threshold=0.09:ratio=5:attack=5:release=80:makeup=2", tail: 0 },
  radio: { f: "highpass=f=500,lowpass=f=2600,acrusher=level_in=3:level_out=1:bits=9:mode=log:aa=1,acompressor=threshold=0.1:ratio=6:makeup=1.6", tail: 0 },
  echo: { f: "aecho=0.85:0.75:180|360:0.32|0.16", tail: 0.5 },
  hall: { f: "aecho=0.8:0.85:43|71|113|167|229:0.34|0.28|0.22|0.16|0.1", tail: 0.4 },
  thought: { f: "highpass=f=180,lowpass=f=5200,aecho=0.85:0.8:55|110:0.42|0.24", tail: 0.25 },
  robot: { f: "afftfilt=real='hypot(re,im)*sin(0)':imag='hypot(re,im)*cos(0)':win_size=512:overlap=0.75", tail: 0 },
  monster: { f: "chorus=0.6:0.9:45|60:0.4|0.32:0.25|0.4:2|1.3", tail: 0.1, pitch: 0.7 },
};
function tempoSteps(t: number): string { const p: string[] = []; while (t > 2) { p.push("atempo=2"); t /= 2; } while (t < 0.5) { p.push("atempo=0.5"); t /= 0.5; } if (Math.abs(t - 1) > 0.004) p.push(`atempo=${t.toFixed(4)}`); return p.join(","); }
/** Makes a voice higher or lower, as long as before. Without "rubberband" (Mac) the sound is played faster and then stretched, which sounds the same for a voice. */
const higher = (by: number, rubberband: boolean) => (rubberband ? `rubberband=pitch=${+by.toFixed(5)}` : [`aresample=48000`, `asetrate=${Math.round(48000 * by)}`, `aresample=48000`, tempoSteps(1 / by)].filter(Boolean).join(","));
export function voiceFilter(c: Pick<DubCharacter, "pitch" | "volume" | "effect">, tempo: number, rubberband = true): { f: string; tail: number } {
  const e = EFFECT[c.effect] ?? EFFECT.none;
  const parts = [
    // effects count on a normal loudness, and every service speaks with another one
    c.effect === "none" ? "" : "speechnorm=peak=0.7:expansion=6:compression=2",
    c.pitch ? higher(2 ** (c.pitch / 12), rubberband) : "", tempoSteps(tempo),
    e.tail ? `apad=pad_dur=${e.tail}` : "", e.pitch ? higher(e.pitch, rubberband) : "", e.f, "aresample=48000",
  ];
  return { f: parts.filter(Boolean).join(","), tail: e.tail };
}
/** The voice as it will be heard in the video. Remembered under a name made of all its settings. */
export async function finishVoice(raw: string, c: Pick<DubCharacter, "pitch" | "volume" | "effect">, tempo: number, dir: string, signal?: AbortSignal): Promise<string> {
  const f = voiceFilter(c, tempo, !(c.pitch || EFFECT[c.effect]?.pitch) || (await hasFilter("rubberband"))), s = fs.statSync(raw), key = crypto.createHash("sha256").update(JSON.stringify([path.basename(raw), s.size, s.mtimeMs, f.f, c.volume, VOICE_LEVEL])).digest("hex").slice(0, 20), out = path.join(dir, `${key}.wav`);
  if (fs.existsSync(out)) return out;
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `${key}.${crypto.randomBytes(3).toString("hex")}.tmp.wav`);
  try {
    if (f.f === "aresample=48000") fs.copyFileSync(raw, tmp); else await ffmpeg(["-i", raw, "-af", f.f, "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", tmp], { signal });
    // every service and every recording has another loudness: here all voices get the same, then the volume of the character
    const x = readWav(tmp), now = speechLevel(x.samples, x.rate);
    writeWav(tmp, now === null || c.volume <= 0 ? new Int16Array(x.samples.length) : louder(x.samples, Math.min(40, VOICE_LEVEL - now) + 20 * Math.log10(c.volume)), x.rate);
    fs.renameSync(tmp, out);
  } finally { fs.rmSync(tmp, { force: true }); }
  return out;
}
