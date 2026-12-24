// Reading media files: length, size, colours, sound, thumbnails, silence and scene-change detection (ffmpeg only).
import fs from "node:fs";
import path from "node:path";
import { ffmpeg, ffmpegSays, headerLength, realLength, steady } from "../music/ffmpeg";
import type { MediaItem, MediaKind } from "../../shared/editor";
import { uid } from "./timeline";

const IMG = /\.(png|jpe?g|jfif|webp|bmp|gif|avif|tiff?)$/i, AUD = /\.(mp3|wav|m4a|aac|flac|ogg|opus)$/i;

// ------------------------------------------------------------ what is in a file
export interface Facts {
  format: string;                     // how ffmpeg reads it: "mov,mp4,…", "gif", "png_pipe"
  still: boolean;                     // a picture (a GIF too)
  seconds: number;                    // 0 = not known
  width: number; height: number;      // pixels in the file, the right way up (phones often save a video lying down, with a note to turn it)
  pixel: number;                      // width of one pixel (1 = square, nearly always)
  fps: number; sound: boolean; cover: boolean;
  codec: string; soundCodec: string;  // how picture and sound are packed: "h264", "hevc", "aac"; "" = there is none
  fields: boolean;                    // old camera or TV recording: every picture is two half pictures (interlaced)
  hdr: boolean;                       // iPhone and other HDR recordings: colours are converted for normal screens
  sd: boolean;                        // colours in the old standard (small TV videos)
  clear: boolean;                     // can have see-through parts
  usual: boolean;                     // the usual way to save colours (8 bit, 4:2:0): phones and websites play nothing else
}
/** ffmpeg reads "%03d" or "{1}" in the name of a picture as a list of pictures; this says that it is only a name. */
const plainName = (file: string) => (IMG.test(file) && !/\.(gif|avif)$/i.test(file) && /[%*?{]/.test(file) ? ["-f", "image2", "-pattern_type", "none"] : []);

const seen = new Map<string, Promise<Facts>>();
/** Facts from the header of a file (remembered as long as the file does not change). */
export function facts(file: string): Promise<Facts> {
  if (!fs.existsSync(file)) return Promise.reject(new Error(`File not found: ${file}`));
  const s = fs.statSync(file), key = `${file}|${s.size}|${s.mtimeMs}`, old = seen.get(key);
  if (old) return old;
  if (seen.size > 300) seen.clear();
  const f = readFacts(file);
  seen.set(key, f); f.catch(() => seen.delete(key));
  return f;
}
async function readFacts(file: string): Promise<Facts> {
  const info = await ffmpegSays([...plainName(file), "-i", file]);
  const format = /Input #0, (\S+), from/.exec(info)?.[1] ?? "", v = /Stream #[^\n]*Video:[^\n]*?(\d{2,5})x(\d{2,5})[^\n]*/.exec(info), line = v?.[0] ?? "";
  const soundCodec = /Stream #[^\n]*Audio: (\w+)/.exec(info)?.[1] ?? "", sound = !!soundCodec, header = headerLength(info);
  const still = !(/mov|matroska|avi|mpegts|asf|flv/.test(format) && header > 0.2) && (IMG.test(file) || /_pipe$|^image2$|^gif$/.test(format));
  const seconds = !still && (v || sound) ? await realLength(file, info) : header;
  const turned = /rotate\s*:\s*-?90|displaymatrix: rotation of -?90/.test(info), a = Number(v?.[1] ?? 0), b = Number(v?.[2] ?? 0), [width, height] = turned ? [b, a] : [a, b];
  const r = /SAR (\d+):(\d+)/.exec(line), wide = r && +r[1] > 0 && +r[2] > 0 ? (turned ? +r[2] / +r[1] : +r[1] / +r[2]) : 1;
  return {
    format, still, seconds, width, height, pixel: Math.abs(wide - 1) < 0.01 ? 1 : wide, sound, cover: /attached pic/.test(line),
    codec: /Video: (\w+)/.exec(line)?.[1] ?? "", soundCodec, fields: /\b(top|bottom) (coded )?first\b/.test(line),
    fps: Math.round(Number((/([\d.]+) fps/.exec(line) ?? /([\d.]+) tbr/.exec(line) ?? [])[1] ?? 30) * 100) / 100 || 30,
    hdr: /arib-std-b67|smpte2084/.test(line), sd: /smpte170m|bt470bg/.test(line) || (!/bt709|bt2020/.test(line) && Math.min(width, height) < 700),
    clear: /\b(rgba|bgra|argb|abgr|gbrap|ya8|ya16|pal8|yuva)/.test(line), usual: /\byuvj?420p\b/.test(line),
  };
}

export async function probe(file: string): Promise<MediaItem> {
  const f = await facts(file), name = path.basename(file);
  const kind: MediaKind = f.still ? "image" : AUD.test(file) || (f.sound && (f.cover || !f.width)) ? "audio" : "video";     // cover = mp3 with a picture
  if (kind !== "audio" && !f.width) throw new Error(f.still ? `Cannot read the picture ${name}. Open it on your computer and save it as JPG or PNG.` : `Cannot read ${name} (not a video, picture or sound file?)`);
  if (kind !== "image" && !f.seconds) throw new Error(`Cannot read the length of ${name}`);
  return { id: uid("m"), path: file, name, kind, duration: kind === "image" ? 0 : f.seconds, width: Math.round(f.width * f.pixel), height: f.height, fps: f.fps, hasAudio: kind !== "image" && f.sound };
}

// ------------------------------------------------------------ filters that every tool uses for pictures and clips
/** ffmpeg input for a picture that is shown for some seconds. A GIF moves, and starts again when it ends. Needs `hold` in the filters. */
export function stillInput(file: string, f: Facts, fps: number, sec: number): string[] {
  const t = ["-t", sec.toFixed(3), "-i", file];
  if (f.format === "gif") return ["-ignore_loop", "0", ...t];
  return /_pipe$|^image2$/.test(f.format) ? [...plainName(file), "-loop", "1", "-framerate", String(fps), ...t] : t;
}
/** Even frames from the first moment on. When the picture ends too early, its last frame stays. */
export const hold = (fps: number, sec: number) => `fps=${fps}:start_time=0,tpad=stop_mode=clone:stop_duration=${Math.max(0.1, sec).toFixed(3)}`;

/** HDR to the colours of normal screens. The picture must have even sizes. */
export const HDR = "setparams=color_primaries=bt2020:colorspace=bt2020nc,zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p";
/** Notes "colours of HD video" in the frames and in the file, so every player shows the same. */
export const HD = "setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709";
/** Two half pictures to one clean picture. Without it, everything that moves has stripes. Only touches the pictures that need it. */
export const WHOLE = "bwdif=mode=send_frame:deint=interlaced";
/** The first filters for a picture or clip that will fill W×H: whole pictures, square pixels, and normal colours for HDR. */
export const firstSteps = (f: Pick<Facts, "pixel" | "hdr" | "fields">, W: number, H: number) => [f.fields ? WHOLE : "", f.pixel === 1 ? "" : "scale=iw*sar:ih,setsar=1", f.hdr ? `scale=${W}:${H}:force_original_aspect_ratio=increase:force_divisible_by=2,${HDR}` : ""].filter(Boolean);
/** See-through pictures and videos stand on the colour `back` ("0x000000"); goes in front of the first filter, in place of "[0:v]". The picture is RGB after it. */
export const onColor = (f: Pick<Facts, "clear">, back: string) => (f.clear ? `[0:v]format=rgba,split[p0][p1];[p0]drawbox=x=0:y=0:w=iw:h=ih:color=${back}@1:t=fill:replace=1[p2];[p2][p1]overlay=format=rgb[p3];[p3]` : "[0:v]");
/** Options for the scale filter after `firstSteps`: pictures and old videos get the colours of HD video, else players show their greens and reds wrong. */
export const hdScale = (f: Pick<Facts, "hdr" | "still" | "sd">) => (f.hdr ? "" : f.still ? ":out_color_matrix=bt709:out_range=tv" : `:in_color_matrix=${f.sd ? "bt601" : "bt709"}:out_color_matrix=bt709:out_range=tv`);
/** The end of every filter chain. Looks that work in RGB come back to the colours of HD video. */
export const hdEnd = (looks = "") => `${/curves|colorbalance|colorchannelmixer|colorlevels/.test(looks) ? "scale=out_color_matrix=bt709:out_range=tv," : ""}setsar=1,format=yuv420p,${HD}`;

/** JPEG frame at time t (seconds), `w` pixels wide. */
export async function thumbnail(m: MediaItem, t: number, out: string, w = 320): Promise<string> {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const f = await facts(m.path), args = m.kind === "image" ? stillInput(m.path, f, 25, 1) : ["-ss", Math.max(0, Math.min(t, m.duration - 0.05)).toFixed(3), "-i", m.path];
  await ffmpeg([...args, "-frames:v", "1", "-vf", [...firstSteps(f, w, w), `scale=${w}:-2${jpgScale(f)}`].join(","), "-q:v", "4", out]);
  return out;
}
/** Options for the scale filter that makes a JPG of a video: JPG has the colours of the old standard, the way there goes over RGB. */
export const jpgScale = (f: Pick<Facts, "hdr" | "still" | "sd">) => (f.still || (f.sd && !f.hdr) ? "" : ":in_color_matrix=bt709,format=rgb24,scale=out_color_matrix=bt601:out_range=pc,format=yuvj420p");

/** Quiet parts of the sound (seconds in the source file); a part without any sound is quiet too. A file can have more than one sound track: every tool uses the first one. */
export async function detectSilence(file: string, minSec = 0.6, noiseDb = -35): Promise<{ start: number; end: number }[]> {
  const log = await ffmpegSays(["-i", file, "-map", "0:a:0", "-af", `${steady()},silencedetect=n=${noiseDb}dB:d=${minSec}`, "-f", "null", "-"]);
  const out: { start: number; end: number }[] = [];
  let s: number | null = null;
  for (const line of log.split("\n")) {
    const a = /silence_start: (-?[\d.]+)/.exec(line); if (a) s = Math.max(0, +a[1]);
    const b = /silence_end: ([\d.]+)/.exec(line); if (b && s !== null) { out.push({ start: round(s), end: round(+b[1]) }); s = null; }
  }
  if (s !== null) { const end = (await facts(file)).seconds; if (end > s) out.push({ start: round(s), end: round(end) }); }
  return out;
}

/** Times where the picture changes a lot (shot changes) in a video. */
export async function detectScenes(file: string, threshold = 0.3): Promise<number[]> {
  const log = await ffmpegSays(["-i", file, "-an", "-vf", `scale=160:-2,select='gt(scene,${threshold})',showinfo`, "-f", "null", "-"]);
  return [...log.matchAll(/pts_time:([\d.]+)/g)].map(m => round(+m[1]));
}

const round = (x: number) => Math.round(x * 1000) / 1000;
