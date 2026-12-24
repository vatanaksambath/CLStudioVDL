// Makes the finished video: new voices + old sound (without its voices, or quieter), colours, logo, subtitles.
// When the picture does not change, it is copied without any loss; then an export takes only seconds.
import fs from "node:fs";
import path from "node:path";
import { DUCK, lookSteps, oldGain, plan, QUIET, samePicture, spoken, subTimes, vignetteOf, type DubCaption, type DubExportOptions, type DubLoudness, type DubLook, type DubProject, type DubSubs, type Planned } from "../../shared/dub";
import { LOUDNESS } from "../../shared/studio";
import { facts, firstSteps, HD, hdEnd, hdScale, hold } from "../editor/media";
import { ffmpeg, steady } from "../music/ffmpeg";
import { lettersOf, plainText, rows, shortCaptions, styled } from "../studio/captions";
import { measureLoudness } from "../studio/render";
import { duckTrack, voiceTrack, type Placed } from "./sound";

const SR = 48000, even = (x: number) => Math.max(2, Math.round(x / 2) * 2);

// ------------------------------------------------------------ subtitles
/** What stands on the screen, and when. Long lines come in parts of at most two rows. */
export function subViews(p: Pick<DubProject, "lines" | "characters" | "media" | "source" | "target" | "subs">, pl: Planned[] = plan(p)): DubCaption[] {
  const times = subTimes(p, pl), what = p.subs.text, wide = p.media.width > p.media.height * 1.1, inRows = (x: { start: number; end: number; text: string; small?: string }): DubCaption => ({ ...x, ...rowsOf(x, p.subs, p.media.width || 1920, p.media.height || 1080) });
  if (what === "both") return times.map(t => { const a = plainText(spoken(p, t.line)), b = plainText(t.line.text); return { start: t.start, end: t.end, text: a || b, ...(a && b && a !== b ? { small: b } : {}) }; }).filter(x => x.text).map(inRows);
  const list = times.map(t => ({ start: t.start, end: t.end, text: what === "original" ? t.line.text : spoken(p, t.line) })).filter(t => t.text.trim());
  return shortCaptions(list, Math.round((wide ? 78 : 46) * Math.min(1.4, 5 / Math.max(1, p.subs.size))), 1).map(inRows);
}
/** Size of the letters, and how wide a row may be. */
const measure = (s: DubSubs, W: number, H: number) => { const size = Math.round((Math.min(W, H) * s.size) / 100); return { size, width: Math.round(Math.min(W * 0.9, size * 25)) }; };
const SMALL = 0.68;
function rowsOf(v: { text: string; small?: string }, s: DubSubs, W: number, H: number): Pick<DubCaption, "rows" | "scale" | "smallRows"> {
  const { size, width } = measure(s, W, H), scale = lettersOf(v.text) * size * 0.56 > width * 2.2 ? 0.82 : 1, cut = (t: string, z: number) => rows(t, z, width).map(r => r.join("").trim());
  return { scale, rows: cut(v.text, size * scale), ...(v.small ? { smallRows: cut(v.small, size * SMALL) } : {}) };
}
const color = (hex: string, alpha = 0) => { const m = /^#(..)(..)(..)$/.exec(hex) ?? ["", "FF", "FF", "FF"]; return `&H${alpha.toString(16).padStart(2, "0")}${m[3]}${m[2]}${m[1]}`.toUpperCase(); };
const time = (t: number) => { const cs = Math.max(0, Math.round(t * 100)); return `${Math.floor(cs / 360000)}:${String(Math.floor((cs % 360000) / 6000)).padStart(2, "0")}:${String(Math.floor((cs % 6000) / 100)).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`; };
const FONT = "Montserrat Bold";
export function dubAss(p: Pick<DubProject, "subs">, views: DubCaption[], W: number, H: number): string {
  const s = p.subs, { size, width } = measure(s, W, H), margin = Math.round((W - width) / 2), y = Math.round((H * s.y) / 100);
  const line = Math.max(2, Math.round(size * 0.075)), n = (x: number) => (size * x).toFixed(1);
  // the dark box: BorderStyle 4 of libass draws one box behind all rows of a text (with 3, the boxes of two rows lie on top of each other). Its size around the text = the "shadow". The page draws the same box (.dsub.box in styles.css).
  const st = (name: string, border: number, outline: number, shadow: number, back: string) => `Style: ${name},${FONT},${size},${color(s.color)},${color(s.color)},&H00000000,${back},0,0,0,0,100,100,0,0,${border},${outline},${shadow},2,${margin},${margin},0,1`;
  const row = (r: string[]) => r.map(styled).join("\\N");
  return `${["[Script Info]", "ScriptType: v4.00+", `PlayResX: ${W}`, `PlayResY: ${H}`, "WrapStyle: 0", "ScaledBorderAndShadow: yes", "YCbCr Matrix: TV.709", "",
    "[V4+ Styles]", "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    s.box ? st("Sub", 4, 0, 1, "&H50000000") : st("Sub", 1, line, Math.max(1, Math.round(line / 2)), "&H80000000"), "",
    "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...views.map(v => {
      return `Dialogue: 1,${time(v.start)},${time(v.end)},Sub,,0,0,0,,{\\an2\\pos(${W / 2},${y})\\fs${Math.round(size * v.scale)}${s.box ? `\\xshad${n(0.3)}\\yshad${n(0.12)}` : ""}}${row(v.rows)}${v.smallRows ? `\\N{\\fs${Math.round(size * SMALL)}\\c${color("#DDE3EA")}}${row(v.smallRows)}` : ""}`;
    })].join("\n")}\n`;
}

// ------------------------------------------------------------ colours
/** The look as ffmpeg filters. The window paints the same steps with `lookMatrix`. */
export function lookFilters(l: DubLook): string {
  const n = (x: number) => Number(x.toFixed(4)), v = vignetteOf(l);
  // darkest and brightest value of a colour: values below 0 and above 1 are cut off at the entrance
  const level = ([lo, hi]: [number, number], c: string) => { const g = hi - lo; return [`${c}imin=${n(lo < 0 ? -lo / g : 0)}`, `${c}imax=${n(hi > 1 ? (1 - lo) / g : 1)}`, `${c}omin=${n(Math.max(0, lo))}`, `${c}omax=${n(Math.min(1, hi))}`].join(":"); };
  const f = lookSteps(l).map(x => ("rgb" in x ? `colorlevels=${x.rgb.map((r, i) => level(r, "rgb"[i])).join(":")}` : `eq=brightness=${n(x.b)}:contrast=${n(x.c)}:saturation=${n(x.s)}`));
  if (v > 0) f.push(`vignette=angle=${n(0.25 + v * 0.55)}`);
  return f.join(",");
}

// ------------------------------------------------------------ sound
export interface MixJob {
  project: DubProject;
  voices: Placed[];              // finished voices with their times
  music: string | null;          // the sound without voices (mode "music")
  loud?: DubLoudness;            // how loud the old sound is
  work: string; out: string; fontsDir: string; options: DubExportOptions;
  signal?: AbortSignal; onProgress?: (share: number) => void;
}
/** Voices + old sound -> sound.wav, as loud as Facebook, TikTok and YouTube play it. Returns the loudness (null = silence). */
export async function mixSound(j: MixJob): Promise<number | null> {
  const p = j.project, total = p.media.duration, s = p.sound, track = path.join(j.work, "voices.wav"), out = path.join(j.work, "sound.wav"), T = total.toFixed(3);
  await voiceTrack(j.voices, total, track, j.signal);
  const old = p.media.hasAudio && s.mode !== "off" && s.original > 0 && (s.mode !== "music" || !!j.music), args = ["-i", track], g: string[] = [], stereo = `aformat=sample_fmts=fltp:channel_layouts=stereo`;
  g.push(`[0:a]${stereo},volume=${s.voice.toFixed(3)}[v]`);
  if (old) {
    args.push("-i", s.mode === "music" ? j.music! : p.video);
    g.push(`[1:a:0]${steady(SR)},${stereo},volume=${(10 ** (oldGain(s.mode, j.loud) / 20) * s.original * (s.mode === "quiet" ? QUIET : 1)).toFixed(4)},apad,atrim=end=${T}[o]`);
    if (s.mode !== "quiet") {
      // "music": a little quieter while the new voice speaks, so every word is clear. "duck": much quieter in the whole line, because the old voice is in it
      const spoken = plan(p).filter(x => !x.guess).map(x => ({ start: x.at, end: x.at + x.seconds })), key = path.join(j.work, "duck.wav");
      duckTrack(s.mode === "music" ? spoken : [...spoken, ...p.lines.map(l => ({ start: l.start, end: l.end }))], DUCK[s.mode], total, key);
      args.push("-i", key);
      g.push(`[2:a]aresample=${SR},aformat=sample_fmts=fltp,pan=stereo|c0=c0|c1=c0,apad,atrim=end=${T}[d]`, "[o][d]amultiply[od]");
    }
  }
  const fades = `${p.look.fadeIn > 0 ? `,afade=t=in:d=${p.look.fadeIn}` : ""}${p.look.fadeOut > 0 ? `,afade=t=out:st=${Math.max(0, total - p.look.fadeOut).toFixed(3)}:d=${p.look.fadeOut}` : ""}`;
  g.push(`${old ? `[v]${s.mode === "quiet" ? "[o]" : "[od]"}amix=inputs=2:normalize=0:duration=first` : "[v]anull"}${fades},atrim=end=${T},alimiter=limit=0.97:level=0[a]`);
  const mix = path.join(j.work, "mix.wav");
  await ffmpeg([...args, "-filter_complex", g.join(";"), "-map", "[a]", "-c:a", "pcm_s24le", "-ar", String(SR), mix], { signal: j.signal, onProgress: x => j.onProgress?.((x / total) * 0.6) });
  // One volume for the whole video, and only the highest peaks are pressed down: ffmpeg's own "loudnorm" would make the quiet old sound louder whenever nobody speaks.
  let now = (await measureLoudness(mix, j.signal))?.i ?? null, gain = 0;
  for (let turn = 0; turn < 3; turn++) {
    if (now !== null) gain = Math.max(-30, Math.min(30, gain + LOUDNESS.lufs - now));
    await ffmpeg(["-i", mix, "-af", `volume=${gain.toFixed(2)}dB,alimiter=limit=${(10 ** ((LOUDNESS.peak - 0.4) / 20)).toFixed(3)}:attack=4:release=90:level=0,aresample=${SR},aformat=sample_fmts=s16`, "-c:a", "pcm_s16le", out], { signal: j.signal, onProgress: x => j.onProgress?.(0.6 + (turn ? 0.4 : (x / total) * 0.4)) });
    if (now === null) break;
    now = (await measureLoudness(out, j.signal))?.i ?? null;
    if (now === null || Math.abs(now - LOUDNESS.lufs) < 0.5 || Math.abs(gain) >= 30) break;
  }
  fs.rmSync(mix, { force: true }); fs.rmSync(track, { force: true });
  return now;
}

// ------------------------------------------------------------ picture
export interface OutSize { W: number; H: number }
/** Size of the new video: never bigger than the old one, and at most 4K. */
export function outSize(m: { width: number; height: number }, size: DubExportOptions["size"]): OutSize {
  const small = Math.min(m.width, m.height) || 1, k = Math.min(size === "original" ? 2160 : size, small) / small;
  return { W: even(m.width * k), H: even(m.height * k) };
}
/** Can the picture be copied as it is? Only when every phone and website can play it. */
export async function canCopy(p: DubProject, size: DubExportOptions["size"]): Promise<boolean> {
  if (!samePicture(p)) return false;
  const f = await facts(p.video);
  return f.codec === "h264" && f.usual && f.pixel === 1 && !f.hdr && !f.fields && /mov|mp4|matroska|flv|mpegts/.test(f.format) && (size === "original" || Math.min(p.media.width, p.media.height) <= size);
}

export async function makeVideo(j: MixJob): Promise<{ file: string; copied: boolean; size: OutSize }> {
  const p = j.project, total = p.media.duration, sound = path.join(j.work, "sound.wav"), part = `${j.out}.part.mp4`, size = outSize(p.media, j.options.size), copied = await canCopy(p, j.options.size);
  const end = ["-c:a", "aac", "-b:a", "192k", "-ar", String(SR), "-ac", "2", "-map_metadata", "-1", "-map_chapters", "-1", "-metadata", `title=${p.name}`, ...(p.lines.some(l => l.voice?.from === "ai") ? ["-metadata", "comment=Voices made with AI"] : []), "-movflags", "+faststart", part];
  const run = (args: string[]) => ffmpeg(args, { cwd: j.work, signal: j.signal, onProgress: x => j.onProgress?.(Math.min(1, x / total)) }).catch(e => { fs.rmSync(part, { force: true }); throw e; });
  fs.mkdirSync(path.dirname(j.out), { recursive: true });
  if (copied) await run(["-i", p.video, "-i", sound, "-map", "0:v:0", "-map", "1:a", "-c:v", "copy", ...end]);
  else {
    const f = await facts(p.video), { W, H } = size, fps = Math.min(60, f.fps || 30), look = lookFilters(p.look), args = ["-i", p.video, "-i", sound], g: string[] = [];
    let v = "[v0]";
    g.push(`[0:v:0]${[...firstSteps(f, W, H), hold(fps, 1)].join(",")},scale=${W}:${H}${hdScale(f)},setsar=1,format=yuv420p,${HD}${look ? `,${look},${hdEnd(look)}` : ""}[v0]`);
    if (p.logo && fs.existsSync(p.logo.file)) {
      const l = await facts(p.logo.file), w = even((W * p.logo.size) / 100), h = even((w * l.height) / Math.max(1, l.width)), edge = Math.round(Math.min(W, H) * 0.035), x = /l$/.test(p.logo.corner) ? edge : W - w - edge, y = p.logo.corner.startsWith("t") ? edge : H - h - edge;
      args.push("-i", p.logo.file);
      g.push(`[2:v]format=rgba,colorchannelmixer=aa=${p.logo.opacity.toFixed(3)},scale=${w}:${h}:out_color_matrix=bt709:out_range=tv,format=yuva420p[logo]`, `${v}[logo]overlay=${x}:${y}:format=yuv420:eof_action=repeat,${HD}[v1]`);
      v = "[v1]";
    }
    const tail: string[] = [], views = p.subs.on ? subViews(p) : [];
    if (views.length) {
      const fonts = path.join(j.work, "fonts");
      fs.mkdirSync(fonts, { recursive: true });
      if (fs.existsSync(j.fontsDir)) for (const n of fs.readdirSync(j.fontsDir)) if (/\.(ttf|otf)$/i.test(n)) fs.copyFileSync(path.join(j.fontsDir, n), path.join(fonts, n));
      fs.writeFileSync(path.join(j.work, "subs.ass"), dubAss(p, views, W, H));
      tail.push("ass=subs.ass:fontsdir=fonts");
    }
    if (p.look.fadeIn > 0) tail.push(`fade=t=in:d=${p.look.fadeIn}`);
    if (p.look.fadeOut > 0) tail.push(`fade=t=out:st=${Math.max(0, total - p.look.fadeOut).toFixed(3)}:d=${p.look.fadeOut}`);
    g.push(`${v}${[...tail, hdEnd()].join(",")}[v]`);
    await run([...args, "-filter_complex", g.join(";"), "-map", "[v]", "-map", "1:a", "-t", total.toFixed(3), "-r", String(fps), "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-profile:v", "high", "-pix_fmt", "yuv420p", "-g", String(Math.round(fps * 2)),
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv", ...end]);
  }
  fs.rmSync(j.out, { force: true }); fs.renameSync(part, j.out);
  return { file: j.out, copied, size };
}
