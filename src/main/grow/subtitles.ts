// Multi-language subtitles: translate the timed lyrics/captions with AI, save one .srt per language
// (upload them to YouTube as subtitles), and optionally burn a two-language version into the video.
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { LANGUAGES } from "../../shared/grow";
import type { LyricLine, MusicRenderSettings } from "../../shared/music";
import { toSrt } from "../music/render";
import { ffmpeg, filterPath } from "../music/ffmpeg";
import { facts, firstSteps, hdEnd, hdScale, probe } from "../editor/media";
import type { AiJson } from "./ai";

export interface TimedLine { start: number; end: number; text: string }

const MORE_NAMES: Record<string, string> = { en: "English", zh: "Chinese (Simplified)" };
export const langName = (code: string) => LANGUAGES.find(l => l.code === code)?.name ?? MORE_NAMES[code] ?? code;

export const TranslateSchema = z.object({ lines: z.array(z.string()).describe("The translated lines, same count and order as the input.") });
export const TRANSLATE_SYSTEM = `You translate song lyrics and video captions for subtitles.
Keep the meaning, feeling and imagery; natural, singable wording in the target language; short lines.
Return exactly one translated line per input line, in the same order. Do not merge or split lines. Keep names as they are.`;

/** Translates in chunks of 50 lines; a chunk with the wrong line count is retried once, then fails clearly. */
export async function translateLines(lines: string[], code: string, ai: AiJson, system = TRANSLATE_SYSTEM): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 50) {
    const chunk = lines.slice(i, i + 50);
    const ask = () => ai(TranslateSchema, system, `Translate into ${langName(code)}. ${chunk.length} lines:\n${chunk.map((l, k) => `${k + 1}. ${l}`).join("\n")}`);
    let r = await ask();
    if (r.lines.length !== chunk.length) r = await ask();
    if (r.lines.length !== chunk.length) throw new Error(`The ${langName(code)} translation came back with ${r.lines.length} lines instead of ${chunk.length}. Try again.`);
    out.push(...r.lines.map(l => l.replace(/^\s*\d+[.)]\s*/, "").trim()));
  }
  return out;
}

/** Reads an .srt file (any captions from another tool). */
export function parseSrt(text: string): TimedLine[] {
  const t = (s: string) => { const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(s); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000 : 0; };
  return text.replace(/\r/g, "").split(/\n\s*\n/).flatMap(b => {
    const ls = b.trim().split("\n");
    const i = ls.findIndex(l => l.includes("-->"));
    if (i < 0) return [];
    const [a, c] = ls[i].split("-->");
    const txt = ls.slice(i + 1).join(" ").replace(/<[^>]+>/g, "").trim();
    return txt ? [{ start: t(a), end: t(c), text: txt }] : [];
  });
}

export function writeSrt(lines: TimedLine[], file: string): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, toSrt(lines.map(l => ({ ...l, section: "verse" as const }))));
  return file;
}

const assText = (s: string) => s.replace(/\\/g, "/").replace(/[{}]/g, "").replace(/\n/g, "\\N");
const assTime = (t: number) => { const cs = Math.max(0, Math.round(t * 100)); return `${Math.floor(cs / 360000)}:${String(Math.floor((cs % 360000) / 6000)).padStart(2, "0")}:${String(Math.floor((cs % 6000) / 100)).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`; };

export function dualAss(orig: TimedLine[], tr: string[], W: number, H: number, r?: Partial<MusicRenderSettings>): string {
  const big = Math.round(H * (W > H ? 0.05 : 0.034)), small = Math.round(big * 0.72);
  const mv = Math.round(H * (W > H ? 0.07 : 0.16));
  const st = (n: string, f: string, s: number, c: string, mvv: number) => `Style: ${n},${f},${s},${c},${c},&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,${Math.max(2, Math.round(s * 0.08))},1,2,${Math.round(W * 0.06)},${Math.round(W * 0.06)},${mvv},1`;
  const hex = (h?: string) => { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(h ?? "") ?? ["", "FF", "C8", "3C"]; return `&H00${m[3]}${m[2]}${m[1]}`.toUpperCase(); };
  const head = ["[Script Info]", "ScriptType: v4.00+", `PlayResX: ${W}`, `PlayResY: ${H}`, "WrapStyle: 0", "ScaledBorderAndShadow: yes", "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    st("Orig", "Montserrat ExtraBold", big, "&H00FFFFFF", mv + Math.round(small * 1.5)), st("Tr", "Montserrat Bold", small, hex(r?.highlightColor), mv),
    "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"];
  const ev = orig.flatMap((l, i) => [
    `Dialogue: 1,${assTime(l.start)},${assTime(l.end)},Orig,,0,0,0,,{\\fad(150,150)}${assText(l.text)}`,
    tr[i] ? `Dialogue: 1,${assTime(l.start)},${assTime(l.end)},Tr,,0,0,0,,{\\fad(150,150)}${assText(tr[i])}` : "",
  ]).filter(Boolean);
  return [...head, ...ev].join("\n") + "\n";
}

/** Burns the original line + its translation into a copy of the video (Latin-script languages only: bundled fonts). */
export async function burnDual(video: string, orig: TimedLine[], tr: string[], code: string, out: string, fontsDir: string, r?: Partial<MusicRenderSettings>, signal?: AbortSignal): Promise<string> {
  const lang = LANGUAGES.find(l => l.code === code);
  if (!lang?.latin) throw new Error(`${langName(code)} needs fonts the app does not include. Upload the ${code}.srt file to YouTube as subtitles instead.`);
  const v = await probe(video);
  const ass = out.replace(/\.mp4$/i, ".ass");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(ass, dualAss(orig, tr, v.width, v.height, r));
  const know = await facts(video), even = (x: number) => Math.max(2, Math.round(x / 2) * 2), W = even(v.width), H = even(v.height);
  await ffmpeg(["-i", video, "-map", "0:v:0", "-map", "0:a:0?", "-vf", [...firstSteps(know, W, H), `scale=${W}:${H}${hdScale(know)}`, `subtitles=${filterPath(ass)}:fontsdir=${filterPath(fontsDir)}`, hdEnd()].join(","), "-c:v", "libx264", "-preset", "medium", "-crf", "19",
    ...(/^(aac|mp3)$/.test(know.soundCodec) ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "192k"]), "-movflags", "+faststart", out], { signal });
  fs.rmSync(ass, { force: true });
  return out;
}

export const lyricLines = (l: LyricLine[]): TimedLine[] => l.map(x => ({ start: x.start, end: x.end, text: x.text }));
