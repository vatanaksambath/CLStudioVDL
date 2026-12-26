// The voice of a clip: Gemini text-to-speech with the user's own key, or the user's own recording. Makes it fit the clip and times the captions to it.
import fs from "node:fs";
import path from "node:path";
import type { TimedText } from "../../shared/studio";
import { gemini } from "../gemini";
import { ffmpeg, mediaDuration } from "../music/ffmpeg";
import { detectSilence } from "../editor/media";
import type { Span } from "./analyze";
import { lettersOf, shortCaptions } from "./captions";
import { StudioError } from "./http";

/** Speaks the text into a sound file (wav). Tests replace it. */
/** `language` = the wanted language of the texts ("" = of the video), for voices that have to know it. */
export type Speaker = (text: string, voice: string, out: string, signal?: AbortSignal, language?: string) => Promise<void>;

const known = new Map<string, string>();
/** Newest voice model of the key: "flash" before "pro", because it is faster and has a free limit. */
export function pickVoiceModel(names: string[]): string | null {
  const v = (n: string) => Number(/gemini-(\d+(?:\.\d+)?)/.exec(n)?.[1] ?? 0), rank = (n: string) => (/flash/.test(n) && !/lite/.test(n) ? 0 : /lite/.test(n) ? 1 : 2);
  return names.map(n => n.replace(/^models\//, "")).filter(n => /tts/i.test(n)).sort((a, b) => v(b) - v(a) || rank(a) - rank(b) || a.length - b.length || b.localeCompare(a))[0] ?? null;
}
/** Since 3.8 the voice models speak every word of the text, so how to say it goes beside the text; the older ones want it in front of the text. */
const speaksEveryWord = (model: string) => { const v = Number(/gemini-(\d+(?:\.\d+)?)/.exec(model)?.[1] ?? 99); return v >= 3.8; };
function plainError(e: unknown): StudioError {
  const m = String((e as Error).message ?? e), s = Number((e as { status?: number }).status ?? (e as { statusCode?: number }).statusCode ?? /"code":\s*(\d+)/.exec(m)?.[1] ?? 0);
  if (s === 429) return new StudioError("rate_limited", "The voice limit of your Gemini key is used up for now.", { hint: "Wait a while and press Retry, or record your own voice.", retryable: true });
  if (s === 401 || s === 403 || /API key/i.test(m)) return new StudioError("auth", "Gemini did not accept the key for voices.", { hint: "Check the Gemini key in Settings → Connections, or record your own voice.", retryable: true });
  if (s >= 500) return new StudioError("server", "Gemini's voice service has a problem right now.", { hint: "Press Retry later, or record your own voice.", retryable: true });
  return new StudioError("bad_response", `The AI voice could not be made: ${m.slice(0, 200)}`, { hint: "Try another voice in Repurpose → Make clips, or record your own voice.", retryable: true });
}

/** Raw 16-bit sound -> a wav file. */
export function wav(pcm: Buffer, rate: number, channels = 1): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * channels * 2, 28); h.writeUInt16LE(channels * 2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

export function geminiSpeaker(apiKey: string, model: string, style: string): Speaker {
  return async (text, voice, out, signal) => {
    const g = gemini(apiKey);
    try {
      let name = model && model !== "auto" ? model : known.get(apiKey);
      if (!name) {
        const names: string[] = [];
        for await (const m of await g.models.list({ config: { pageSize: 200 } })) names.push(m.name ?? "");
        name = pickVoiceModel(names) ?? undefined;
        if (!name) throw new StudioError("not_supported", "Your Gemini key has no voice model.", { hint: "Record your own voice, or write the name of a voice model in Repurpose → Sources.", retryable: false });
        known.set(apiKey, name);
      }
      const r = await g.interactions.create({
        model: name,
        input: speaksEveryWord(name) ? [{ type: "text", text, annotations: [{ type: "speech_metadata", style }] }] : `Say in ${style}: ${text}`,
        response_format: { type: "audio" }, generation_config: { speech_config: [{ voice }] },
      }, { signal });
      const part = r.output_audio;
      if (!part?.data) throw new StudioError("bad_response", "Gemini sent no sound for this text.", { hint: "Press Retry, or record your own voice.", retryable: true });
      const data = Buffer.from(part.data, "base64"), rate = part.sample_rate ?? Number(/rate=(\d+)/.exec(part.mime_type ?? "")?.[1] ?? 24000);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, data.subarray(0, 4).toString("latin1") === "RIFF" ? data : wav(data, rate));
    } catch (e) {
      if (signal?.aborted) throw new StudioError("cancelled", "Stopped.");
      throw e instanceof StudioError ? e : plainError(e);
    }
  };
}

export const sentencesOf = (text: string): string[] => text.split(/(?<=[.!?…។៕。！？])["”»)]*\s*/).map(s => s.trim()).filter(Boolean);
/** The first sentences that make up about this share of the text (at least one). */
export function shorten(text: string, share: number): string {
  const s = sentencesOf(text), all = lettersOf(text), out: string[] = [];
  for (const x of s) { if (out.length && lettersOf([...out, x].join(" ")) > all * share) break; out.push(x); }
  return out.join(" ");
}

const TRIM = "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05,areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.12,areverse";
/**
 * Voice that fits into `seconds`: a little too long = spoken up to 25 % faster; much too long = the last sentences are left out and it is made once more.
 * Returns the text that is really spoken.
 */
export async function voiceThatFits(text: string, voice: string, seconds: number, out: string, speak: Speaker, signal?: AbortSignal, language?: string): Promise<{ text: string; seconds: number; note: string | null }> {
  const raw = `${out}.raw.wav`;
  let t = text.trim(), note: string | null = null;
  for (let n = 0; ; n++) {
    await speak(t, voice, raw, signal, language);
    await ffmpeg(["-i", raw, "-af", TRIM, "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", out], { signal });
    const d = await mediaDuration(out);
    if (d < 0.4) throw new StudioError("bad_response", "The AI voice is empty.", { hint: "Press Retry, or record your own voice.", retryable: true });
    if (d <= seconds + 0.05) { fs.rmSync(raw, { force: true }); return { text: t, seconds: d, note }; }
    const short = shorten(t, (seconds * 1.12) / d);
    if (d / seconds <= 1.25 || n > 0 || short === t) {
      const speed = Math.min(1.5, d / seconds);
      await ffmpeg(["-i", raw, "-af", `${TRIM},atempo=${speed.toFixed(4)}`, "-ar", "48000", "-ac", "1", "-t", seconds.toFixed(3), "-c:a", "pcm_s16le", out], { signal });
      fs.rmSync(raw, { force: true });
      return { text: t, seconds: Math.min(seconds, d / speed), note: d / speed > seconds + 0.2 ? "The voice text is too long for this clip: the end is cut. Make the text shorter." : note };
    }
    t = short; note = "The voice text was too long for the clip, so the last sentences were left out.";
  }
}

/** Captions for a spoken text: times shared out by length over the parts with sound, and moved to the pauses between sentences. */
export async function voiceCaptions(text: string, file: string, offset = 0): Promise<TimedText[]> {
  const list = sentencesOf(text);
  if (!list.length) return [];
  const seconds = await mediaDuration(file), quiet = (await detectSilence(file, 0.16, -38)).filter(q => q.start < seconds);
  const loud: Span[] = []; let at = 0;
  for (const q of quiet) { if (q.start - at > 0.05) loud.push({ start: at, end: q.start }); at = Math.max(at, Math.min(seconds, q.end)); }
  if (seconds - at > 0.05) loud.push({ start: at, end: seconds });
  if (!loud.length) return [];
  const total = loud.reduce((s, x) => s + x.end - x.start, 0), letters = list.map(s => Math.max(1, lettersOf(s))), all = letters.reduce((a, b) => a + b, 0);
  const real = (s: number) => { for (const x of loud) { const d = x.end - x.start; if (s <= d + 1e-6) return x.start + s; s -= d; } return loud[loud.length - 1].end; };
  const lines: TimedText[] = []; let sum = 0, start = loud[0].start;
  list.forEach((s, i) => {
    sum += letters[i];
    if (i === list.length - 1) { lines.push({ start, end: loud[loud.length - 1].end, text: s }); return; }
    const t = real((total * sum) / all), q = quiet.filter(x => x.start > start + 0.2 && Math.abs((x.start + x.end) / 2 - t) < 1).sort((a, b) => Math.abs((a.start + a.end) / 2 - t) - Math.abs((b.start + b.end) / 2 - t))[0];
    lines.push({ start, end: q ? q.start : t, text: s }); start = q ? Math.min(seconds, q.end) : t;
  });
  return shortCaptions(lines.map(l => ({ ...l, start: l.start + offset, end: l.end + offset })));
}
