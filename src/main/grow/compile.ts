// Long-form compilations: several finished songs/videos in one 30-60 min playlist video with chapters.
// Each part is fitted to one size, loudness-matched, faded in/out and shows "now playing"; parts are then
// joined without re-encoding and chapters are written into the MP4 and as YouTube description text.
import fs from "node:fs";
import path from "node:path";
import type { Chapter, CompilationItem, CompilationResult } from "../../shared/grow";
import { ffmpeg, filterPath, loudness, steady } from "../music/ffmpeg";
import { HD, facts, firstSteps, hdEnd, hdScale, hold, probe, stillInput } from "../editor/media";
import { chaptersText } from "./seo";

export interface CompileInput {
  items: CompilationItem[];
  out: string;
  aspect: "16:9" | "9:16" | "1:1";
  height: number;               // 1080 (16:9) / 1920 (9:16)
  fadeSec: number;              // fade between parts (0-3)
  nowPlaying: boolean;          // "♪ Title" for 6 s at the start of each part
  repeat: number;               // play the whole list this many times (1-3)
  fontsDir: string;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

const assText = (s: string) => s.replace(/\\/g, "/").replace(/[{}]/g, "");

export function compileSize(aspect: CompileInput["aspect"], height: number): [number, number] {
  const h = Math.round(height / 2) * 2;
  const r = aspect === "16:9" ? 16 / 9 : aspect === "1:1" ? 1 : 9 / 16;
  return [Math.round((h * r) / 2) * 2, h];
}

function nowPlayingAss(title: string, W: number, H: number): string {
  const size = Math.round(Math.min(W, H) * 0.045);
  return ["[Script Info]", "ScriptType: v4.00+", `PlayResX: ${W}`, `PlayResY: ${H}`, "ScaledBorderAndShadow: yes", "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: NP,Montserrat ExtraBold,${size},&H00FFFFFF,&H00FFFFFF,&H70000000,&H70000000,0,0,0,0,100,100,0,0,3,${Math.round(size * 0.45)},0,1,${Math.round(W * 0.05)},${Math.round(W * 0.05)},${Math.round(H * 0.07)},1`,
    "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    `Dialogue: 1,0:00:00.80,0:00:06.50,NP,,0,0,0,,{\\fad(400,500)}♪ ${assText(title)}`].join("\n") + "\n";
}

export async function renderCompilation(c: CompileInput): Promise<CompilationResult> {
  const items = c.items.filter(i => fs.existsSync(i.file));
  if (items.length < 2) throw new Error("Add at least 2 videos to the compilation.");
  const [W, H] = compileSize(c.aspect, c.height);
  const work = path.join(path.dirname(c.out), `${path.basename(c.out, ".mp4")}_work`);
  fs.mkdirSync(work, { recursive: true });
  const fade = Math.min(3, Math.max(0, c.fadeSec));
  const segs: { file: string; title: string; dur: number }[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i], m = await probe(it.file), know = await facts(it.file);
    const dur = m.kind === "image" ? 5 : m.duration;
    const seg = path.join(work, `part_${String(i).padStart(3, "0")}.mp4`);
    const size = (how: "increase" | "decrease") => `scale=${W}:${H}:force_original_aspect_ratio=${how}${hdScale(know)},setsar=1,format=yuv420p,${HD}`;
    let g = `[0:v]${[...firstSteps(know, W, H), hold(30, dur)].join(",")},split[a][b];[a]${size("increase")},crop=${W}:${H},boxblur=25:2,eq=brightness=-0.1,${HD}[bg];` +
      `[b]${size("decrease")}[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2`;
    if (fade > 0) g += `,fade=t=in:st=0:d=${fade},fade=t=out:st=${Math.max(0, dur - fade).toFixed(3)}:d=${fade}`;
    if (c.nowPlaying && it.title) {
      const ass = path.join(work, `np_${i}.ass`);
      fs.writeFileSync(ass, nowPlayingAss(it.title, W, H));
      g += `,subtitles=${filterPath(ass)}:fontsdir=${filterPath(c.fontsDir)}`;
    }
    g += `,${hdEnd()}[v]`;
    const af = `${steady()},${loudness(dur)},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=end=${dur.toFixed(3)}${fade > 0 ? `,afade=t=in:st=0:d=${fade},afade=t=out:st=${Math.max(0, dur - fade).toFixed(3)}:d=${fade}` : ""}`;
    const audioIn = m.hasAudio ? [] : ["-f", "lavfi", "-t", dur.toFixed(3), "-i", "anullsrc=r=48000:cl=stereo"];
    await ffmpeg([...(m.kind === "image" ? stillInput(it.file, know, 30, dur) : ["-i", it.file]), ...audioIn, "-filter_complex", `${g};[${m.hasAudio ? 0 : 1}:a]${af}[a]`,
      "-map", "[v]", "-map", "[a]", "-t", dur.toFixed(3), "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-r", "30",
      "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-video_track_timescale", "15360", seg], { signal: c.signal });
    const real = (await probe(seg)).duration;
    segs.push({ file: seg, title: it.title || path.basename(it.file, path.extname(it.file)), dur: real });
    c.onProgress?.(i + 1, items.length + 1);
  }
  const rep = Math.min(3, Math.max(1, Math.round(c.repeat || 1)));
  const order = Array.from({ length: rep }, () => segs).flat();
  const chapters: Chapter[] = [];
  let t = 0;
  for (const [k, s] of order.entries()) { chapters.push({ t, title: rep > 1 ? `${s.title}${k >= segs.length ? ` (${Math.floor(k / segs.length) + 1})` : ""}` : s.title }); t += s.dur; }
  const list = path.join(work, "list.txt");
  fs.writeFileSync(list, order.map(s => `file '${s.file.replace(/'/g, "'\\''")}'`).join("\n"));
  const meta = path.join(work, "chapters.txt");
  fs.writeFileSync(meta, ";FFMETADATA1\n" + chapters.map((ch, i) =>
    `[CHAPTER]\nTIMEBASE=1/1000\nSTART=${Math.round(ch.t * 1000)}\nEND=${Math.round((chapters[i + 1]?.t ?? t) * 1000)}\ntitle=${ch.title.replace(/[=;#\\\n]/g, " ")}`).join("\n") + "\n");
  fs.mkdirSync(path.dirname(c.out), { recursive: true });
  await ffmpeg(["-f", "concat", "-safe", "0", "-i", list, "-i", meta, "-map", "0", "-map_metadata", "1", "-map_chapters", "1", "-c", "copy", "-movflags", "+faststart", c.out], { signal: c.signal });
  c.onProgress?.(items.length + 1, items.length + 1);
  const text = chaptersText(chapters.map(ch => ({ ...ch, t: Math.floor(ch.t) })));
  fs.writeFileSync(c.out.replace(/\.mp4$/i, "_chapters.txt"), text + "\n");
  fs.rmSync(work, { recursive: true, force: true });
  return { file: c.out, chapters, seconds: t, chaptersText: text };
}
