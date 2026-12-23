// Words for the clips: hears what is said in the source video, translates it, and writes hooks, post texts and the script of the voice.
// Everything works without an AI key too, with simpler texts; the user can change every text before the export.
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { platformName, type RepurposeOptions, type SourceVideo, type TimedText } from "../../shared/studio";
import type { AiJson } from "../grow/ai";
import { langName, translateLines } from "../grow/subtitles";
import { ffmpeg } from "../music/ffmpeg";
import { probe, thumbnail } from "../editor/media";
import type { SourceInfo, Span } from "./analyze";
import { plainText } from "./captions";
import { StudioError } from "./http";

// ------------------------------------------------------------ hearing
/** Listens to a sound file (mp3) and returns lines with times. Tests replace it. */
export type Listener = (audio: string, seconds: number) => Promise<TimedText[]>;

/** Long videos are heard in parts of about 5 minutes, cut in a pause, so the times stay exact. */
export function hearingParts(duration: number, silences: Span[], part = 300): Span[] {
  const out: Span[] = [];
  let at = 0;
  while (duration - at > part * 1.3) {
    const goal = at + part, near = silences.map(s => (s.start + s.end) / 2).filter(t => Math.abs(t - goal) < 30).sort((a, b) => Math.abs(a - goal) - Math.abs(b - goal))[0];
    out.push({ start: at, end: near ?? goal }); at = near ?? goal;
  }
  out.push({ start: at, end: duration });
  return out;
}
export async function hear(file: string, info: SourceInfo, silences: Span[], listen: Listener, work: string, o: { signal?: AbortSignal; onPart?: (done: number, total: number) => void } = {}): Promise<TimedText[]> {
  if (!info.hasAudio) return [];
  fs.mkdirSync(work, { recursive: true });
  const parts = hearingParts(info.duration, silences), out: TimedText[] = [];
  for (const [i, p] of parts.entries()) {
    const mp3 = path.join(work, `hear${i}.mp3`);
    await ffmpeg(["-ss", p.start.toFixed(3), "-t", (p.end - p.start).toFixed(3), "-i", file, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "libmp3lame", "-b:a", "48k", mp3], { signal: o.signal });
    const lines = await listen(mp3, p.end - p.start);
    if (o.signal?.aborted) throw new StudioError("cancelled", "Stopped.");
    for (const l of lines) if (l.text.trim() && l.end > l.start) out.push({ start: p.start + Math.max(0, l.start), end: p.start + Math.min(p.end - p.start, l.end), text: l.text.trim() });
    fs.rmSync(mp3, { force: true });
    o.onPart?.(i + 1, parts.length);
  }
  return out;
}

// ------------------------------------------------------------ translation
export const CAPTION_SYSTEM = `You translate what people say in short videos, for captions on the screen.
Use natural, spoken words that a native speaker would really say. Short lines. Keep names, brands and numbers.
A line that is already in the target language stays as it is.
Return exactly one translated line per input line, in the same order. Do not merge or split lines.`;
export async function translate(lines: TimedText[], code: string, ai: AiJson): Promise<TimedText[]> {
  if (!lines.length || !code) return lines;
  const t = await translateLines(lines.map(l => l.text), code, ai, CAPTION_SYSTEM);
  return lines.map((l, i) => ({ ...l, text: t[i] || l.text }));
}

// ------------------------------------------------------------ the best moments
export const MomentsSchema = z.object({ moments: z.array(z.object({ start: z.number().describe("Second where the clip starts."), end: z.number().describe("Second where the clip ends."), why: z.string().describe("Reason, a few words.") })) });
const MOMENTS_SYSTEM = `You choose the best parts of a video for short clips (TikTok, Instagram Reels, Facebook Reels).
A good part can be understood alone, starts with a strong or surprising sentence, has one idea and ends when the idea is finished.
Use the times of the transcript: start at the beginning of a sentence and end after a sentence. Parts must not overlap. Best part first.`;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export async function pickMoments(lines: TimedText[], o: { duration: number; count: number; min: number; max: number; title: string }, ai: AiJson): Promise<Span[]> {
  let text = "";
  for (const l of lines) { const row = `[${l.start.toFixed(1)}-${l.end.toFixed(1)}] ${l.text}\n`; if (text.length + row.length > 60_000) break; text += row; }
  const r = await ai(MomentsSchema, MOMENTS_SYSTEM, `VIDEO: "${o.title}", ${o.duration.toFixed(0)} seconds long.\nChoose up to ${o.count} parts, each ${o.min === o.max ? `about ${o.min}` : `${o.min} to ${o.max}`} seconds long.\n\nTRANSCRIPT (seconds):\n${text}`);
  return r.moments.filter(m => Number.isFinite(m.start) && m.end > m.start).map(m => ({ start: Math.max(0, m.start - 0.15), end: Math.min(o.duration, m.end + 0.25) })).slice(0, o.count);
}

// ------------------------------------------------------------ hooks, post texts, voice script
export interface ClipWords { hook: string; caption: string; hashtags: string[]; narration: string }
export const WordsSchema = z.object({ clips: z.array(z.object({
  hook: z.string().describe("Text on the screen in the first 3 seconds, at most 8 words."),
  caption: z.string().describe("Post text without hashtags."),
  hashtags: z.array(z.string()).describe("4 to 6 hashtags."),
  narration: z.string().describe("Script of the voice-over; empty when no voice is wanted."),
})) });
export const WRITER_SYSTEM = `You write the words for short portrait videos (TikTok, Instagram Reels, Facebook Reels).
You get parts of a source video: what is said in them, or pictures from them. Write for every part:
- hook: the text on the screen in the first 3 seconds. At most 8 words. Name the most surprising or useful thing that really happens in this part. No emoji, no quotation marks, nothing the clip does not show.
- caption: the post text. 1 to 3 short sentences, then one honest question about the topic. No hashtags, no "like and share", no "tag a friend", no "comment yes".
- hashtags: 4 to 6, the most specific ones first.
- narration: only when asked for, else empty. The script of an original voice-over that adds something new: background, an explanation, a fact you are sure of, or an opinion. Do not just describe the picture or repeat what is said. Strongest sentence first. Spoken language, short sentences, no stage directions.
Use only what the transcript or the pictures show. Leave out facts you are not sure of.
If the video was made by someone else, never say or suggest that the page owner filmed it or is in it.
Every part gets different texts.`;

/** How much a voice can say in this time, in the unit that fits the language. */
export function voiceBudget(seconds: number, code: string): string {
  const free = Math.max(2, seconds - 1.2);
  if (["km", "th", "lo"].includes(code)) return `at most ${Math.round(free * 12)} characters`;
  if (["zh", "ja"].includes(code)) return `at most ${Math.round(free * 4.5)} characters`;
  if (code === "ko") return `at most ${Math.round(free * 6)} characters`;
  return `at most ${Math.round(free * 2.3)} words`;
}
export const cleanTags = (tags: string[], max = 8): string[] => [...new Set(tags.flatMap(t => t.split(/[\s,]+/)).map(t => t.replace(/[^\p{L}\p{M}\p{N}_]/gu, "")).filter(Boolean).map(t => `#${t}`))].filter((t, i, a) => a.findIndex(x => x.toLowerCase() === t.toLowerCase()) === i).slice(0, max);
const cut = (s: string, n: number) => { const t = plainText(s).replace(/^["'“”«]+|["'“”»]+$/g, "").trim(); if ([...t].length <= n) return t; const c = [...t].slice(0, n).join(""), k = c.lastIndexOf(" "); return `${(k > n * 0.5 ? c.slice(0, k) : c).trim()}…`; };

export interface WriteInput { source: SourceVideo; spans: Span[]; said: string[]; options: Pick<RepurposeOptions, "language" | "template" | "narration">; pictures?: string[][]; niche?: string }
export async function writeWords(p: WriteInput, ai: AiJson): Promise<ClipWords[]> {
  const v = p.source, own = v.rights_status === "owned", voice = p.options.narration === "ai", pics = p.pictures ?? [];
  let k = 0;
  const parts = p.spans.map((s, i) => {
    const n = pics[i]?.length ?? 0, shown = n ? ` Pictures ${k + 1}-${k + n} are from this part.` : ""; k += n;
    return `PART ${i + 1}: ${clock(s.start)}-${clock(s.end)}, ${(s.end - s.start).toFixed(0)} seconds.${shown}${voice ? ` Voice-over: ${voiceBudget(s.end - s.start, p.options.language)}.` : ""}\nSaid: ${p.said[i]?.trim() ? `"${p.said[i].slice(0, 3000)}"` : "(nothing, or unknown)"}`;
  });
  const r = await ai(WordsSchema, WRITER_SYSTEM, [
    `LANGUAGE OF ALL TEXTS: ${p.options.language ? langName(p.options.language) : "the language spoken in the video (or of its title when nobody speaks)"}. Hashtags: in this language and in English.`,
    `SOURCE VIDEO: "${v.title}" by ${v.author.name}${v.platform === "upload" ? "" : ` on ${platformName(v.platform)}`}. ${own ? "The page owner made this video." : "Made by someone else and used with permission."}${v.hashtags.length ? ` Its hashtags: ${v.hashtags.slice(0, 8).join(" ")}` : ""}`,
    p.niche ? `THE PAGE IS ABOUT: ${p.niche}` : "",
    `VOICE-OVER WANTED: ${voice ? "yes, for every part" : "no (leave narration empty)"}. STYLE: ${p.options.template === "remix" ? "fast and energetic" : p.options.template === "commentary" ? "a friendly expert who explains" : "simple and direct"}.`,
    "", ...parts, "", `Return exactly ${p.spans.length} clips, in this order.`,
  ].filter((x, i) => x || i > 3).join("\n"), pics.flat());
  const plain = simpleWords(v, p.spans.length);
  return p.spans.map((_, i) => {
    const c = r.clips[i];
    if (!c) return plain[i];
    return { hook: cut(c.hook, 90) || plain[i].hook, caption: c.caption.replace(/(^|\s)#[^\s#]+/g, "").trim().slice(0, 1500) || plain[i].caption, hashtags: cleanTags(c.hashtags).length ? cleanTags(c.hashtags) : plain[i].hashtags, narration: voice ? c.narration.replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/\s+/g, " ").trim() : "" };
  });
}

/** Texts without AI: from the title and the hashtags of the source. */
export function simpleWords(v: SourceVideo, n: number): ClipWords[] {
  const title = v.title.replace(/#[^\s#]+/g, " ").replace(/\s+/g, " ").trim() || `${platformName(v.platform)} video`;
  return Array.from({ length: n }, (_, i) => ({ hook: cut(title, 60) + (n > 1 && i ? ` (${i + 1})` : ""), caption: title + (n > 1 ? ` (${i + 1}/${n})` : ""), hashtags: cleanTags(v.hashtags, 6), narration: "" }));
}

/** A few small pictures of every part, for the AI, when nobody speaks in it. */
export async function partPictures(file: string, spans: Span[], work: string, max = 12): Promise<string[][]> {
  const m = await probe(file), per = Math.max(1, Math.min(3, Math.floor(max / Math.max(1, spans.length))));
  fs.mkdirSync(work, { recursive: true });
  const out: string[][] = [];
  for (const [i, s] of spans.entries()) {
    const row: string[] = [];
    for (let k = 0; k < per; k++) { const f = path.join(work, `see${i}-${k}.jpg`); await thumbnail(m, s.start + ((s.end - s.start) * (k + 0.5)) / per, f, 384).then(() => row.push(f)).catch(() => undefined); }
    out.push(row);
  }
  return out;
}

// ------------------------------------------------------------ post text
export interface PostParts { caption: string; attribution: string; hashtags: string[]; ai_voice: boolean; ai_edited: boolean; paid_partnership: boolean }
/** The whole text to paste into the post: caption, credit, honest notes about AI and ads, hashtags. */
export function postText(p: PostParts): string {
  const notes = [p.attribution && !p.caption.includes(p.attribution) ? `🎥 ${p.attribution}` : "", p.ai_voice && p.ai_edited ? "🤖 Made with AI: voice and pictures" : p.ai_voice ? "🤖 Voice made with AI" : p.ai_edited ? "🤖 Contains pictures made with AI" : "", p.paid_partnership ? "💼 Paid partnership" : ""].filter(Boolean);
  return [p.caption.trim(), notes.join("\n"), p.hashtags.join(" ")].filter(Boolean).join("\n\n");
}
