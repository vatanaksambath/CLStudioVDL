// Lyric lines and their timing: parse Suno-tagged lyrics, auto-time with Gemini (listens to the song),
// spread evenly as a fallback, LRC import/export. Fine-tuning happens in the app's tap-to-sync editor.
import { z } from "zod";
import { GoogleGenAI } from "@google/genai";
import type { AudioAnalysis, LyricLine, SongSection } from "../../shared/music";

export interface ParsedLine { text: string; section: SongSection }

export function sectionOf(tag: string): SongSection {
  const t = tag.toLowerCase();
  if (t.includes("pre")) return "pre-chorus";
  if (t.includes("chorus") || t.includes("hook") || t.includes("refrain")) return "chorus";
  if (t.includes("verse")) return "verse";
  if (t.includes("bridge")) return "bridge";
  if (t.includes("intro")) return "intro";
  if (t.includes("outro") || t.includes("end")) return "outro";
  return "instrumental";
}

/** Sung lines only (section tags removed), each tagged with its section. */
export function parseLyrics(lyrics: string): ParsedLine[] {
  let section: SongSection = "verse";
  const out: ParsedLine[] = [];
  for (const raw of lyrics.replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const tag = /^\[(.+)\]$/.exec(line);
    if (tag) { section = sectionOf(tag[1]); continue; }
    out.push({ text: line.replace(/\[[^\]]*\]/g, "").trim(), section });
  }
  return out.filter(l => l.text);
}

const syl = (s: string) => Math.max(1, (s.toLowerCase().match(/[aeiouy]+/g) ?? []).length);

/** Fallback timing: lines spread over the part of the song with vocals, by syllable count, snapped to beats. */
export function spreadLyrics(lines: ParsedLine[], a: AudioAnalysis, vocalStart?: number, vocalEnd?: number): LyricLine[] {
  if (!lines.length) return [];
  const loud = a.beats.filter((_, i) => a.energy[i] > 0.25);
  const start = vocalStart ?? Math.min(a.duration * 0.15, loud[0] ?? a.duration * 0.08);
  const end = vocalEnd ?? Math.max(start + 10, a.duration - Math.min(12, a.duration * 0.08));
  const weights = lines.map(l => syl(l.text) + 2);
  const total = weights.reduce((x, y) => x + y, 0);
  const snap = (t: number) => a.beats.length ? a.beats.reduce((best, b) => (Math.abs(b - t) < Math.abs(best - t) ? b : best), a.beats[0]) : t;
  let t = start;
  return lines.map((l, i) => {
    const d = ((end - start) * weights[i]) / total;
    const s = i === 0 ? start : snap(t);
    t += d;
    return { start: round(s), end: round(Math.min(end, t)), text: l.text, section: l.section };
  }).map((l, i, arr) => ({ ...l, end: i < arr.length - 1 ? Math.min(l.end, arr[i + 1].start) : l.end }));
}

const round = (x: number) => Math.round(x * 100) / 100;

const TimingSchema = z.object({
  lines: z.array(z.object({ i: z.number().int(), start: z.number(), end: z.number() })),
});

/** Gemini listens to the song and returns when each numbered line is sung. */
export async function alignWithGemini(audioPath: string, lines: ParsedLine[], apiKey: string, model: string, duration: number): Promise<LyricLine[]> {
  const g = new GoogleGenAI({ apiKey });
  const file = await g.files.upload({ file: audioPath, config: { mimeType: audioPath.toLowerCase().endsWith(".wav") ? "audio/wav" : "audio/mpeg" } });
  // wait until the file is processed
  for (let i = 0; i < 30 && file.state && String(file.state) === "PROCESSING"; i++) {
    await new Promise(r => setTimeout(r, 2000));
    Object.assign(file, await g.files.get({ name: file.name! }));
  }
  const numbered = lines.map((l, i) => `${i}: ${l.text}`).join("\n");
  const res = await g.models.generateContent({
    model,
    contents: [{
      role: "user",
      parts: [
        { fileData: { fileUri: file.uri!, mimeType: file.mimeType! } },
        { text: `Listen to this song (${Math.round(duration)} seconds). Here are its sung lyric lines in order, numbered:\n${numbered}\n\n` +
          `For EVERY line, give the time in seconds when the singer starts it and finishes it. Lines that repeat (choruses) appear several times: time each occurrence in order. ` +
          `Times must increase. Return JSON.` },
      ],
    }],
    config: { responseMimeType: "application/json", responseJsonSchema: z.toJSONSchema(TimingSchema), temperature: 0 },
  });
  if (!res.text) throw new Error("Gemini could not time the lyrics.");
  const timing = TimingSchema.parse(JSON.parse(res.text)).lines;
  return cleanTiming(lines, timing, duration);
}

/** Makes AI timings safe: every line present, increasing, inside the song, gaps interpolated. */
export function cleanTiming(lines: ParsedLine[], timing: { i: number; start: number; end: number }[], duration: number): LyricLine[] {
  const by = new Map<number, { start: number; end: number }>();
  for (const t of timing) if (t.i >= 0 && t.i < lines.length && Number.isFinite(t.start)) by.set(t.i, t);
  const starts: (number | null)[] = lines.map((_, i) => by.get(i)?.start ?? null);
  // enforce increasing starts (drop values that go backwards)
  let last = -1;
  for (let i = 0; i < starts.length; i++) {
    const s = starts[i];
    if (s === null || s <= last || s >= duration) starts[i] = null; else last = s;
  }
  // interpolate missing starts
  for (let i = 0; i < starts.length; i++) {
    if (starts[i] !== null) continue;
    let j = i; while (j < starts.length && starts[j] === null) j++;
    const a = i > 0 ? (starts[i - 1] as number) : 0;
    const b = j < starts.length ? (starts[j] as number) : Math.max(a + 2 * (j - i + 1), duration - 1);
    for (let k = i; k < j; k++) starts[k] = a + ((b - a) * (k - i + 1)) / (j - i + 1);
    i = j - 1;
  }
  return lines.map((l, i) => {
    const s = starts[i] as number;
    const next = i < lines.length - 1 ? (starts[i + 1] as number) : duration;
    const e = by.get(i)?.end;
    const end = e && e > s && e <= next ? e : Math.min(next, s + 6);
    return { start: round(s), end: round(end), text: l.text, section: l.section };
  });
}

export function toLrc(lines: LyricLine[]): string {
  const ts = (t: number) => { const m = Math.floor(t / 60); const s = t - m * 60; return `${String(m).padStart(2, "0")}:${s.toFixed(2).padStart(5, "0")}`; };
  return lines.map(l => `[${ts(l.start)}]${l.text}`).join("\n") + "\n";
}

export function fromLrc(lrc: string, sections: ParsedLine[] = [], duration = Infinity): LyricLine[] {
  const rows: { start: number; text: string }[] = [];
  for (const raw of lrc.split("\n")) {
    const tags = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const text = raw.replace(/\[[^\]]*\]/g, "").trim();
    for (const m of tags) if (text) rows.push({ start: +m[1] * 60 + +m[2], text });
  }
  rows.sort((a, b) => a.start - b.start);
  return rows.map((r, i) => ({
    start: round(r.start), end: round(Math.min(rows[i + 1]?.start ?? r.start + 5, r.start + 8, duration)),
    text: r.text, section: sections.find(s => s.text === r.text)?.section ?? "verse",
  }));
}
