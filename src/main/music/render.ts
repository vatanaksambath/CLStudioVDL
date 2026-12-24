// Final edit: beat-cut shots from the scene clips (or Ken Burns over pictures) + on-screen lyrics (ASS / libass)
// + song audio (normalised to -14 LUFS) + fades. Also exports a 30-60 s chorus "hook" clip, .srt and .lrc.
import fs from "node:fs";
import path from "node:path";
import { ffmpeg, loudness, mediaDuration } from "./ffmpeg";
import { HD, facts, firstSteps, hdEnd, hdScale, stillInput } from "../editor/media";
import { kenBurnsFilter } from "./videoProviders";
import { toLrc } from "./lyrics";
import type { AudioAnalysis, LyricLine, MusicRenderSettings, Scene, Shot } from "../../shared/music";

export function frameSize(r: Pick<MusicRenderSettings, "aspect" | "height">): [number, number] {
  const ratio = r.aspect === "16:9" ? 16 / 9 : r.aspect === "1:1" ? 1 : 9 / 16;
  const h = Math.round(r.height / 2) * 2;
  return [Math.round((h * ratio) / 2) * 2, h];
}

// ---------------------------------------------------------------- ASS subtitles
const assColor = (hex: string, alpha = 0) => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex) ?? ["", "FF", "FF", "FF"];
  return `&H${alpha.toString(16).padStart(2, "0").toUpperCase()}${m[3]}${m[2]}${m[1]}`.toUpperCase();
};
const assTime = (t: number) => {
  const cs = Math.max(0, Math.round(t * 100));
  const h = Math.floor(cs / 360000), m = Math.floor((cs % 360000) / 6000), s = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
};
const assText = (s: string) => s.replace(/\\/g, "/").replace(/[{}]/g, "").replace(/\n/g, "\\N");
const syllables = (w: string) => Math.max(1, (w.toLowerCase().match(/[aeiouy]+/g) ?? []).length);

export interface AssOptions { title?: string; duration: number }

export function buildAss(lines: LyricLine[], r: MusicRenderSettings, o: AssOptions): string {
  const [W, H] = frameSize(r);
  const size = Math.round((H * r.lyricSize) / 1000 * (r.lyricStyle === "bold-center" ? 1.35 : r.lyricStyle === "minimal" ? 0.8 : 1));
  const font = r.lyricStyle === "bold-center" ? "Anton" : r.lyricFont || "Montserrat ExtraBold";
  const align = r.lyricPosition === "center" || r.lyricStyle === "bold-center" ? 5 : r.lyricPosition === "upper" ? 8 : 2;
  const marginV = align === 2 ? Math.round(H * (r.aspect === "9:16" ? 0.2 : 0.08)) : align === 8 ? Math.round(H * 0.12) : 0;
  const marginLR = Math.round(W * 0.08);
  const card = r.lyricStyle === "lyric-card";
  const primary = r.lyricStyle === "karaoke" ? assColor(r.highlightColor) : assColor(r.lyricColor);
  const secondary = assColor(r.lyricColor);
  const outline = card ? Math.round(size * 0.35) : Math.max(2, Math.round(size * 0.07));
  const header = [
    "[Script Info]", "ScriptType: v4.00+", `PlayResX: ${W}`, `PlayResY: ${H}`, "WrapStyle: 0", "ScaledBorderAndShadow: yes", "YCbCr Matrix: TV.709", "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Lyric,${font},${size},${primary},${secondary},${card ? assColor("#000000", 0x60) : assColor("#000000", 0x10)},${assColor("#000000", 0x80)},0,0,0,0,100,100,${r.lyricStyle === "bold-center" ? 2 : 0},0,${card ? 3 : 1},${outline},${card ? 0 : Math.max(1, Math.round(size * 0.04))},${align},${marginLR},${marginLR},${marginV},1`,
    `Style: Title,Montserrat ExtraBold,${Math.round(H * 0.055)},${assColor("#FFFFFF")},${assColor("#FFFFFF")},${assColor("#000000", 0x20)},${assColor("#000000", 0x80)},0,0,0,0,100,100,1,0,1,${Math.round(H * 0.003)},${Math.round(H * 0.002)},8,${marginLR},${marginLR},${Math.round(H * 0.1)},1`,
    `Style: Handle,Montserrat Bold,${Math.round(H * 0.022)},${assColor("#FFFFFF", 0x50)},${assColor("#FFFFFF", 0x50)},${assColor("#000000", 0xA0)},${assColor("#000000", 0xC0)},0,0,0,0,100,100,0,0,1,1,0,9,${Math.round(W * 0.04)},${Math.round(W * 0.04)},${Math.round(H * 0.04)},1`,
    "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  const ev: string[] = [];
  for (const l of lines) {
    const dur = Math.max(0.3, l.end - l.start);
    let text = r.uppercase || r.lyricStyle === "bold-center" ? l.text.toUpperCase() : l.text;
    text = assText(text);
    let body: string;
    if (r.lyricStyle === "karaoke") {
      // word-by-word fill over ~90% of the line, weighted by syllables
      const words = text.split(/\s+/).filter(Boolean);
      const weights = words.map(w => syllables(w) + 0.5);
      const total = weights.reduce((a, b) => a + b, 0);
      const sing = Math.min(dur * 0.9, words.length * 0.55);
      body = `{\\fad(120,150)}` + words.map((w, i) => `{\\kf${Math.max(1, Math.round((sing * 100 * weights[i]) / total))}}${w}`).join(" ");
    } else if (r.lyricStyle === "bold-center") {
      body = `{\\fad(60,120)\\fscx85\\fscy85\\t(0,140,\\fscx100\\fscy100)}${text}`;
    } else {
      body = `{\\fad(220,220)}${text}`;
    }
    ev.push(`Dialogue: 1,${assTime(l.start)},${assTime(l.end)},Lyric,,0,0,0,,${body}`);
  }
  if (r.showTitle && o.title) {
    const first = Math.min(4, Math.max(2.5, (lines[0]?.start ?? 5) - 0.3));
    ev.push(`Dialogue: 2,${assTime(0.2)},${assTime(first)},Title,,0,0,0,,{\\fad(400,400)}${assText(o.title)}`);
  }
  if (r.handle) ev.push(`Dialogue: 0,${assTime(0)},${assTime(o.duration)},Handle,,0,0,0,,${assText(r.handle)}`);
  return [...header, ...ev].join("\n") + "\n";
}

export function toSrt(lines: LyricLine[]): string {
  const t = (x: number) => { const ms = Math.round(x * 1000); const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`; };
  return lines.map((l, i) => `${i + 1}\n${t(l.start)} --> ${t(l.end)}\n${l.text}\n`).join("\n");
}

// ---------------------------------------------------------------- hook clip window
/** Best 30-60 s window for a Reel: from just before the first chorus to the end of it, on bar lines. */
export function hookWindow(a: AudioAnalysis, lines: LyricLine[], minSec = 30, maxSec = 60): { start: number; end: number } {
  const bar = (4 * 60) / (a.bpm || 120);
  const prevDown = (t: number) => [...a.downbeats].reverse().find(d => d <= t + 0.01) ?? Math.max(0, t);
  const nextDown = (t: number) => a.downbeats.find(d => d >= t - 0.01) ?? t;
  const ch = lines.filter(l => l.section === "chorus");
  let start: number, end: number;
  if (ch.length) {
    const first = ch[0];
    let last = first;
    for (const l of ch) { if (l.start - last.end < 4) last = l; else if (l !== first) break; }
    start = prevDown(Math.max(0, first.start - bar));          // one bar of lead-in (pre-chorus tail)
    end = nextDown(last.end + bar * 0.5);
  } else {
    // no lyrics: loudest stretch of the song
    const win = Math.min(maxSec, Math.max(minSec, 40));
    let best = 0, bestT = 0;
    for (let i = 0; i < a.beats.length; i++) {
      let s = 0, n = 0;
      for (let j = i; j < a.beats.length && a.beats[j] < a.beats[i] + win; j++) { s += a.energy[j]; n++; }
      if (n && s > best) { best = s; bestT = a.beats[i]; }
    }
    start = prevDown(bestT); end = start + win;
  }
  if (end - start < minSec) end = nextDown(start + minSec);
  if (end - start > maxSec) end = prevDown(start + maxSec);
  end = Math.min(end, a.duration);
  if (end - start < Math.min(minSec, a.duration)) start = Math.max(0, end - minSec);
  return { start: Math.round(start * 1000) / 1000, end: Math.round(end * 1000) / 1000 };
}

// ---------------------------------------------------------------- render
const GRADES: Record<MusicRenderSettings["grade"], string> = {
  none: "",
  warm: "eq=saturation=1.08:contrast=1.03,colorbalance=rs=0.04:gs=0.01:bs=-0.04",
  cinematic: "eq=contrast=1.06:saturation=0.94,colorbalance=rs=-0.02:bs=0.03:rh=0.04:bh=-0.03,vignette=PI/5",
  vivid: "eq=saturation=1.25:contrast=1.05",
};

export interface RenderInput {
  dir: string;                    // project folder
  audio: string;
  analysis: AudioAnalysis;
  lyrics: LyricLine[];
  scenes: Scene[];
  shots: Shot[];
  title: string;
  settings: MusicRenderSettings;
  fontsDir: string;
  quality?: "draft" | "final";
  signal?: AbortSignal;
  onProgress?: (stage: string, done: number, total: number) => void;
}

export interface RenderOutput { full: string; hook?: string; srt: string; lrc: string; seconds: number }

export async function renderMusicVideo(inp: RenderInput): Promise<RenderOutput> {
  const r = inp.settings, [W, H] = frameSize(r), fps = r.fps;
  const work = path.join(inp.dir, "render", "work");
  const outDir = path.join(inp.dir, "render");
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  const draft = inp.quality === "draft";
  const x264 = draft ? ["-preset", "ultrafast", "-crf", "26"] : ["-preset", "veryfast", "-crf", "17"];
  const duration = inp.analysis.duration;

  // 1) one segment per shot, exact frame counts so the picture never drifts from the music
  const shots = inp.shots.length ? inp.shots : [{ start: 0, end: duration, scene: 0, offset: 0, punch: false }];
  const segs: string[] = [];
  const clipLen = new Map<string, number>();
  let k = 0;
  const pool = Math.max(1, Math.min(3, (await import("node:os")).cpus().length - 1));
  const tasks = shots.map((sh, i) => async () => {
    const frames = Math.max(1, Math.round(sh.end * fps) - Math.round(sh.start * fps));
    const len = frames / fps;
    const sc = inp.scenes[sh.scene];
    const out = path.join(work, `s${String(i).padStart(4, "0")}.mp4`);
    const post = [GRADES[r.grade], sh.punch ? `eq=brightness='0.22*max(0,1-t/0.18)':eval=frame` : ""].filter(Boolean).join(",");
    const look = async (file: string, time: string[]) => { const f = await facts(file); return [...firstSteps(f, W, H), ...time, `scale=${W}:${H}:force_original_aspect_ratio=increase${hdScale(f)},setsar=1,format=yuv420p,${HD},crop=${W}:${H}`, post, hdEnd(post)].filter(Boolean).join(","); };
    let args: string[];
    const lip = sc?.sing && sc.lipsync && fs.existsSync(sc.lipsync) ? sc.lipsync : undefined;
    if (lip) {
      // lip-synced singing: play in real time, aligned with the song (offset = time since the scene started)
      const off = Math.max(0, sh.start - sc!.start);
      args = ["-ss", off.toFixed(3), "-i", lip, "-an", "-vf", await look(lip, [`fps=${fps}:start_time=0`, `tpad=stop=-1:stop_mode=clone`])];
    } else if (sc?.clip && fs.existsSync(sc.clip)) {
      let cl = clipLen.get(sc.clip);
      if (cl === undefined) { cl = await mediaDuration(sc.clip).catch(() => 5); clipLen.set(sc.clip, cl); }
      const avail = Math.max(0.5, cl - sh.offset);
      const slow = avail < len ? Math.min(1.6, len / avail) : 1;          // gentle slow-motion, then loop if still short
      const off = avail < len ? 0 : sh.offset;
      args = ["-stream_loop", "-1", "-ss", off.toFixed(3), "-i", sc.clip, "-an",
        "-vf", await look(sc.clip, [`setpts=${slow.toFixed(4)}*(PTS-STARTPTS)`, `fps=${fps}`])];
    } else if (sc?.image && fs.existsSync(sc.image)) {
      args = [...stillInput(sc.image, await facts(sc.image), fps, len + 0.5), "-vf", [kenBurnsFilter(W, H, fps, frames, i), post, hdEnd(post)].filter(Boolean).join(",")];
    } else {
      args = ["-f", "lavfi", "-i", `color=c=0x101418:s=${W}x${H}:r=${fps}`, "-vf", [post, hdEnd(post)].filter(Boolean).join(",")];
    }
    await ffmpeg([...args, "-frames:v", String(frames), "-r", String(fps), "-c:v", "libx264", ...x264, "-pix_fmt", "yuv420p", "-g", String(fps * 2), out], { signal: inp.signal });
    segs[i] = out;
    inp.onProgress?.("Cutting shots", ++k, shots.length);
  });
  let next = 0;
  await Promise.all(Array.from({ length: pool }, async () => { while (next < tasks.length) await tasks[next++](); }));

  // 2) join the shots (same codec, no re-encode)
  const list = path.join(work, "list.txt");
  fs.writeFileSync(list, segs.map(s => `file '${path.basename(s)}'`).join("\n"));
  const joined = path.join(work, "joined.mp4");
  await ffmpeg(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", joined], { signal: inp.signal });

  // 3) lyrics + audio + fades (run inside the work folder so filter paths need no escaping)
  fs.writeFileSync(path.join(work, "lyrics.ass"), buildAss(inp.lyrics, r, { title: inp.title, duration }));
  const fonts = path.join(work, "fonts");
  fs.mkdirSync(fonts, { recursive: true });
  if (fs.existsSync(inp.fontsDir)) for (const f of fs.readdirSync(inp.fontsDir)) if (/\.(ttf|otf)$/i.test(f)) fs.copyFileSync(path.join(inp.fontsDir, f), path.join(fonts, f));
  const fade = Math.min(r.fadeOutSec, duration / 4);
  const vf = [`ass=lyrics.ass:fontsdir=fonts`, fade > 0 ? `fade=t=out:st=${(duration - fade).toFixed(3)}:d=${fade.toFixed(3)}` : "", "format=yuv420p"].filter(Boolean).join(",");
  const af = [loudness(duration), fade > 0 ? `afade=t=out:st=${(duration - fade).toFixed(3)}:d=${fade.toFixed(3)}` : "", "aresample=48000"].filter(Boolean).join(",");
  const safeTitle = inp.title.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "_").slice(0, 60) || "music_video";
  const full = path.join(outDir, `${safeTitle}_${r.aspect.replace(":", "x")}.mp4`);
  inp.onProgress?.("Adding lyrics and music", 0, 1);
  await runIn(work, ["-i", "joined.mp4", "-i", path.resolve(inp.audio), "-map", "0:v:0", "-map", "1:a:0",
    "-vf", vf, "-af", af, "-c:v", "libx264", ...x264, "-profile:v", "high", "-c:a", "aac", "-b:a", "256k",
    "-t", duration.toFixed(3), "-movflags", "+faststart", path.resolve(full)], inp, duration);

  // 4) side files + hook clip
  const srt = path.join(outDir, `${safeTitle}.srt`); fs.writeFileSync(srt, toSrt(inp.lyrics));
  const lrc = path.join(outDir, `${safeTitle}.lrc`); fs.writeFileSync(lrc, toLrc(inp.lyrics));
  let hook: string | undefined;
  if (r.hookClip && duration > 35) {
    const w = hookWindow(inp.analysis, inp.lyrics);
    const len = w.end - w.start;
    hook = path.join(outDir, `${safeTitle}_hook_${Math.round(len)}s.mp4`);
    inp.onProgress?.("Making the hook clip", 0, 1);
    await ffmpeg(["-ss", w.start.toFixed(3), "-i", full, "-t", len.toFixed(3),
      "-vf", `fade=t=in:st=0:d=0.25,fade=t=out:st=${(len - 1).toFixed(3)}:d=1`, "-af", `afade=t=in:st=0:d=0.3,afade=t=out:st=${(len - 1.5).toFixed(3)}:d=1.5`,
      "-c:v", "libx264", ...x264, "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", hook], { signal: inp.signal });
  }
  if (!draft) fs.rmSync(work, { recursive: true, force: true });
  return { full, hook, srt, lrc, seconds: duration };
}

function runIn(cwd: string, args: string[], inp: RenderInput, duration: number): Promise<void> {
  return ffmpeg(args, { cwd, signal: inp.signal, onProgress: s => inp.onProgress?.("Adding lyrics and music", Math.min(s, duration), duration) });
}
