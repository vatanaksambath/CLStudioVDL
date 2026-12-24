// Makes the finished video: new voices + old sound (without its voices, or quieter), colours, logo, subtitles.
// When the picture does not change, it is copied without any loss; then an export takes only seconds.
import fs from "node:fs";
import path from "node:path";
import { plan, samePicture, spoken, subTimes, type DubCaption, type DubExportOptions, type DubLoudness, type DubLook, type DubProject, type LookId, type Planned } from "../../shared/dub";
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
  const times = subTimes(p, pl), what = p.subs.text, wide = p.media.width > p.media.height * 1.1;
  if (what === "both") return times.map(t => { const a = plainText(spoken(p, t.line)), b = plainText(t.line.text); return { start: t.start, end: t.end, text: a || b, ...(a && b && a !== b ? { small: b } : {}) }; }).filter(x => x.text);
  const list = times.map(t => ({ start: t.start, end: t.end, text: what === "original" ? t.line.text : spoken(p, t.line) })).filter(t => t.text.trim());
  return shortCaptions(list, Math.round((wide ? 78 : 46) * Math.min(1.4, 5 / Math.max(1, p.subs.size))), 1);
}
const color = (hex: string, alpha = 0) => { const m = /^#(..)(..)(..)$/.exec(hex) ?? ["", "FF", "FF", "FF"]; return `&H${alpha.toString(16).padStart(2, "0")}${m[3]}${m[2]}${m[1]}`.toUpperCase(); };
const time = (t: number) => { const cs = Math.max(0, Math.round(t * 100)); return `${Math.floor(cs / 360000)}:${String(Math.floor((cs % 360000) / 6000)).padStart(2, "0")}:${String(Math.floor((cs % 6000) / 100)).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`; };
const FONT = "Montserrat Bold";
export function dubAss(p: Pick<DubProject, "subs">, views: DubCaption[], W: number, H: number): string {
  const s = p.subs, size = Math.round((Math.min(W, H) * s.size) / 100), width = Math.round(Math.min(W * 0.9, size * 25)), margin = Math.round((W - width) / 2), y = Math.round((H * s.y) / 100);
  const line = Math.max(2, Math.round(size * 0.075)), box = Math.max(4, Math.round(size * 0.22));
  const st = (name: string, border: number, outline: number, edge: string) => `Style: ${name},${FONT},${size},${color(s.color)},${color(s.color)},${edge},&H80000000,0,0,0,0,100,100,0,0,${border},${outline},${border === 1 ? Math.max(1, Math.round(line / 2)) : 0},2,${margin},${margin},0,1`;
  const row = (t: string, z: number) => rows(t, z, width).map(r => styled(r.join("").trim())).join("\\N");
  return `${["[Script Info]", "ScriptType: v4.00+", `PlayResX: ${W}`, `PlayResY: ${H}`, "WrapStyle: 0", "ScaledBorderAndShadow: yes", "YCbCr Matrix: TV.709", "",
    "[V4+ Styles]", "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    s.box ? st("Sub", 3, box, "&H50000000") : st("Sub", 1, line, "&H00000000"), "",
    "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...views.map(v => {
      const z = lettersOf(v.text) * size * 0.56 > width * 2.2 ? Math.round(size * 0.82) : size, small = Math.round(size * 0.68);
      return `Dialogue: 1,${time(v.start)},${time(v.end)},Sub,,0,0,0,,{\\an2\\pos(${W / 2},${y})\\fs${z}}${row(v.text, z)}${v.small ? `\\N{\\fs${small}\\c${color("#DDE3EA")}}${row(v.small, small)}` : ""}`;
    })].join("\n")}\n`;
}

// ------------------------------------------------------------ colours
const LOOK: Record<LookId, string> = {
  none: "", warm: "colorbalance=rs=0.06:gs=0.02:bs=-0.06,eq=saturation=1.08", cool: "colorbalance=rs=-0.05:gs=0:bs=0.07", cinematic: "eq=contrast=1.08:saturation=0.9,colorbalance=rs=-0.03:bs=0.04:rh=0.05:bh=-0.04",
  vivid: "eq=saturation=1.35:contrast=1.06", noir: "hue=s=0,eq=contrast=1.2:brightness=-0.02", vintage: "curves=preset=vintage,eq=saturation=0.85", soft: "eq=contrast=0.9:brightness=0.035:saturation=0.9",
};
export function lookFilters(l: DubLook): string {
  const f = [LOOK[l.id] ?? ""], n = (x: number) => Number(x.toFixed(3));
  if (l.brightness || l.contrast !== 1 || l.saturation !== 1) f.push(`eq=brightness=${n(l.brightness * 0.3)}:contrast=${n(l.contrast)}:saturation=${n(l.saturation)}`);
  if (l.warm) f.push(`colorbalance=rs=${n(0.12 * l.warm)}:gs=${n(0.02 * l.warm)}:bs=${n(-0.12 * l.warm)}`);
  const v = Math.max(l.vignette, l.id === "cinematic" ? 0.55 : l.id === "noir" ? 0.5 : 0);
  if (v > 0) f.push(`vignette=angle=${n(0.25 + v * 0.55)}`);
  return f.filter(Boolean).join(",");
}

// ------------------------------------------------------------ sound
/**
 * How much louder (dB) the old sound becomes. The new voices speak at -18 LUFS: the old sound changes so that its own voices would be as loud,
 * then music and noises keep their strength. But music never gets so loud that nobody understands the words.
 */
export function oldGain(mode: DubProject["sound"]["mode"], loud: DubLoudness | undefined): number {
  if (!loud) return 0;
  const wish = (mode === "music" ? [-18 - (loud.voices ?? NaN), -22 - (loud.music ?? NaN)] : [-18 - (loud.all ?? NaN)]).filter(Number.isFinite);
  return wish.length ? Math.max(-20, Math.min(20, ...wish)) : 0;
}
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
    g.push(`[1:a:0]${steady(SR)},${stereo},volume=${(10 ** (oldGain(s.mode, j.loud) / 20) * s.original * (s.mode === "quiet" ? 0.16 : 1)).toFixed(4)},apad,atrim=end=${T}[o]`);
    if (s.mode !== "quiet") {
      // "music": a little quieter while the new voice speaks, so every word is clear. "duck": much quieter in the whole line, because the old voice is in it
      const spoken = plan(p).filter(x => !x.guess).map(x => ({ start: x.at, end: x.at + x.seconds })), key = path.join(j.work, "duck.wav");
      duckTrack(s.mode === "music" ? spoken : [...spoken, ...p.lines.map(l => ({ start: l.start, end: l.end }))], s.mode === "music" ? 0.7 : 0.16, total, key);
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
/** Can the picture be copied as it is? */
export async function canCopy(p: DubProject, size: DubExportOptions["size"]): Promise<boolean> {
  if (!samePicture(p)) return false;
  const f = await facts(p.video);
  return f.codec === "h264" && !f.hdr && !f.fields && /mov|mp4|matroska|flv|mpegts/.test(f.format) && (size === "original" || Math.min(p.media.width, p.media.height) <= size);
}

export async function makeVideo(j: MixJob): Promise<{ file: string; copied: boolean; size: OutSize }> {
  const p = j.project, total = p.media.duration, sound = path.join(j.work, "sound.wav"), part = `${j.out}.part.mp4`, size = outSize(p.media, j.options.size), copied = await canCopy(p, j.options.size);
  const end = ["-c:a", "aac", "-b:a", "192k", "-ar", String(SR), "-ac", "2", "-map_metadata", "-1", "-map_chapters", "-1", "-metadata", `title=${p.name}`, "-movflags", "+faststart", part];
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
