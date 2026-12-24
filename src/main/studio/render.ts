// Makes one finished 1080x1920 clip from a part of a source video:
//  1. every kept part -> exact-frame segment in the chosen layout (follow, blur, split…), with zooms, plus hook / end card
//  2. segments joined; sound mixed (source, voice, music; the voice pushes the others down) and set to -14 LUFS in two passes
//  3. one encode per platform preset: B-roll, reaction window, texts, bitrate, clean file info
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { LOUDNESS, presetSpec, type ClipLayout, type ClipPreset, type RepurposeOptions, type TimedText } from "../../shared/studio";
import { ffmpeg, ffmpegPath } from "../music/ffmpeg";
import { probe, thumbnail } from "../editor/media";
import { pictureAspect, tighten, type Signals, type SourceInfo, type Span } from "./analyze";
import { clipAss, H, hookClearOfFaces, places, W, type Places } from "./captions";
import { StudioError } from "./http";
import { ASIDE, cameraAt, cameraPath, cropWidth, faceBands, jumps, pathExpr, splitViews, type Key, type Look } from "./track";

const SR = 48000;
const IMG = /\.(png|jpe?g|webp|bmp)$/i;
export const HOOK_CARD = 1.5, OUTRO = 2, HOOK_TEXT = 2.8, VOICE_AT = 0.25;

// ------------------------------------------------------------ time
/** What part of the source plays when. `intro` / `outro` = seconds of the cards. */
export interface Timeline { fps: number; intro: number; outro: number; parts: { src: Span; at: number; frames: number }[]; total: number }
/** The clip keeps the source's own rhythm (24, 25 or 30 pictures per second), so movement stays smooth. 50 becomes 25, 60 becomes 30. */
export function outFps(src: number, max = 30): number {
  const f = src > 22.5 && src < 24.5 ? 24 : (src >= 24.5 && src < 25.5) || (src > 47 && src < 52) ? 25 : 30;
  return Math.min(f, max);
}
export function timeline(span: Span, silences: Span[], o: Pick<RepurposeOptions, "tighten" | "hook" | "outro">, fps: number, hook = true): Timeline {
  const intro = o.hook === "card" && hook ? Math.round(HOOK_CARD * fps) / fps : 0, outro = o.outro.trim() ? Math.round(OUTRO * fps) / fps : 0;
  let at = intro;
  const parts = (o.tighten ? tighten(span, silences) : [span]).map(src => { const frames = Math.max(1, Math.round((src.end - src.start) * fps)), p = { src, at, frames }; at += frames / fps; return p; });
  return { fps, intro, outro, parts, total: at + outro };
}
/** When the voice starts, and how long it may speak. */
export const voiceRoom = (t: Timeline) => { const at = t.intro ? 0.1 : VOICE_AT; return { at, seconds: Math.max(1, t.total - t.outro - at - 0.3) }; };
/** Source time -> time in the clip. null = this moment is not in the clip. */
export function toClip(t: Timeline, src: number): number | null {
  const p = t.parts.find(q => src >= q.src.start - 1e-6 && src <= q.src.end + 1e-6);
  return p ? p.at + (src - p.src.start) : null;
}
export function toSource(t: Timeline, at: number): number | null {
  const p = t.parts.find(q => at >= q.at - 1e-6 && at < q.at + q.frames / t.fps + 1e-6);
  return p ? p.src.start + (at - p.at) : null;
}
/** Lines timed to the source -> captions timed to the clip; lines cut in half keep the part that is left. */
export function mapLines(lines: TimedText[], t: Timeline): TimedText[] {
  const out: TimedText[] = [];
  for (const l of lines) {
    let a = Infinity, b = -Infinity;
    for (const p of t.parts) { const s = Math.max(l.start, p.src.start), e = Math.min(l.end, p.src.end); if (e - s > 0.12) { a = Math.min(a, p.at + s - p.src.start); b = Math.max(b, p.at + e - p.src.start); } }
    if (b > a) out.push({ start: a, end: b, text: l.text });
  }
  return out;
}

// ------------------------------------------------------------ picture
/** Zooms: calm push-ins, or (lively) a change every few seconds so the picture never stands still. */
export function zoomKeys(marks: number[], len: number, lively: boolean): Key[] {
  const edges = [0, ...marks.filter(t => t > 0.4 && t < len - 0.4), len], keys: Key[] = [];
  let k = 0;
  for (let i = 1; i < edges.length; i++) {
    const a = edges[i - 1], b = edges[i], n = lively ? Math.max(1, Math.round((b - a) / 4.5)) : 1;
    for (let j = 0; j < n; j++, k++) {
      const s = a + ((b - a) * j) / n, e = a + ((b - a) * (j + 1)) / n, push = Math.min(lively ? 0.09 : 0.05, (e - s) * 0.02);
      const [v0, v1] = !lively || k % 3 === 0 ? [1, 1 + push] : k % 3 === 1 ? [1.13, 1.13] : [1.08, 1];
      keys.push({ t: s, v: v0, ...(keys.length ? { cut: true } : {}) }, { t: e, v: v1 });
    }
  }
  return keys;
}

const HDR = "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p";
const even = (x: number) => Math.max(2, Math.round(x / 2) * 2);

/** Zoom is around this point of the screen; tall pictures lose more at the bottom than at the top. */
const ZOOM_AT = { x: 0.5, y: 0.4 }, TALL_CUT = 0.35;
export interface View { layout: ClipLayout; keys: Key[]; zoom: Key[] | null; look: Look | null; focus: number | null }
/** Filter graph [0:v] -> [v]: one part of the source in the chosen layout. `off` = seconds from the clip's first source moment (camera times count from there). */
export function viewGraph(info: SourceInfo, view: View, place: Places, fps: number, off: number): string {
  const b = info.picture, ar = pictureAspect(info), full = b.w === info.width && b.h === info.height;
  const colors = info.hdr ? "" : info.sdColors ? ":in_color_matrix=bt601:out_color_matrix=bt709:out_range=tv" : ":out_range=tv";
  const pre = [full ? "" : `crop=${b.w}:${b.h}:${b.x}:${b.y}`, `fps=${fps}:start_time=0`, "tpad=stop_mode=clone:stop_duration=3", info.hdr ? HDR : ""].filter(Boolean).join(",");
  const post = "setsar=1,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709,format=yuv420p";
  if (view.layout === "blur" || view.layout === "safe-pad") {
    const p = place.picture!;
    return `[0:v]${pre},split=2[a][b];[a]scale=270:480:force_original_aspect_ratio=increase${colors},crop=270:480,gblur=sigma=11,scale=${W}:${H}:flags=bilinear,eq=brightness=-0.1:saturation=1.08,setsar=1[bg];` +
      `[b]scale=${p.w}:${p.h}${colors},setsar=1[fg];[bg][fg]overlay=${p.x}:${p.y},${post}[v]`;
  }
  if (view.layout === "split") {
    const views = splitViews(view.look ?? { frames: 0, aspect: ar, shots: [], speaker: [] }, info, view.focus);
    const chain = views.map((c, i) => {
      const h = even(c.h * b.h), w = Math.min(even(b.w), even((c.h * 9) / 8 / ar * b.w)), x = Math.max(0, Math.min(b.w - w, Math.round(c.x * b.w - w / 2))), y = Math.max(0, Math.min(b.h - h, Math.round(c.y * b.h - h / 2)));
      return `[s${i}]crop=${w}:${h}:${x}:${y}:exact=1,scale=${W}:${H / 2 - 4}${colors},setsar=1,pad=${W}:${H / 2}:0:${i ? 4 : 0}:color=white[t${i}]`;
    });
    return `[0:v]${pre},split=2[s0][s1];${chain.join(";")};[t0][t1]vstack,${post}[v]`;
  }
  const k = Math.max(W / (b.w * info.sar), H / b.h), sw = Math.max(W, even(b.w * info.sar * k)), sh = Math.max(H, even(b.h * k));
  const clock = off ? `(t+${off.toFixed(4)})` : "t", x = sw > W ? pathExpr(view.keys, clock, v => Math.min(sw - W, Math.max(0, v * sw - W / 2)), 1) : "0";
  let g = `[0:v]${pre},scale=${sw}:${sh}${colors},setsar=1,crop=${W}:${H}:x='${x}':y=${Math.round((sh - H) * TALL_CUT)}:exact=1`;
  if (view.zoom?.some(z => Math.abs(z.v - 1) > 0.002)) {
    const z = pathExpr(view.zoom, `(on/${fps}+${off.toFixed(4)})`, v => v, 4), fx = ZOOM_AT.x, fy = ZOOM_AT.y;
    g += `,perspective=x0='W*${fx}-W*${fx}/(${z})':x2='W*${fx}-W*${fx}/(${z})':x1='W*${fx}+W*${1 - fx}/(${z})':x3='W*${fx}+W*${1 - fx}/(${z})':y0='H*${fy}-H*${fy}/(${z})':y1='H*${fy}-H*${fy}/(${z})':y2='H*${fy}+H*${1 - fy}/(${z})':y3='H*${fy}+H*${1 - fy}/(${z})':eval=frame:interpolation=linear`;
  }
  return `${g},${post}[v]`;
}

/** Faces on the finished screen between two moments (source seconds from the start of the clip): forehead and chin in pixels. */
export function facesOnScreen(info: SourceInfo, view: View, place: Places, from: number, to: number): { a: number; b: number }[] {
  const box = place.picture;
  if (box) return faceBands(view.look, from, to, [{ t: 0, v: 0.5 }], 1).map(f => ({ a: box.y + f.a * box.h, b: box.y + f.b * box.h }));
  const high = Math.max(H, W / pictureAspect(info)), at = (y: number, t: number) => { const s = y * high - (high - H) * TALL_CUT, z = view.zoom?.length ? cameraAt(view.zoom, t) : 1; return ZOOM_AT.y * H + (s - ZOOM_AT.y * H) * z; };
  return faceBands(view.look, from, to, view.keys, cropWidth(info)).map(f => ({ a: at(f.a, f.t), b: at(f.b, f.t) }));
}

// ------------------------------------------------------------ sound
export interface Loudness { i: number; tp: number; lra: number; thresh: number; offset: number }
export function measureLoudness(file: string, signal?: AbortSignal): Promise<Loudness | null> {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath(), ["-hide_banner", "-nostats", "-i", file, "-vn", "-af", `loudnorm=I=${LOUDNESS.lufs}:TP=${LOUDNESS.peak}:LRA=11:print_format=json`, "-f", "null", "-"], { stdio: ["ignore", "ignore", "pipe"], signal });
    let s = "";
    p.stderr.on("data", (d: Buffer) => (s += d));
    p.on("error", e => reject(signal?.aborted ? new StudioError("cancelled", "Stopped.") : e));
    p.on("close", () => {
      const m = /\{[^{}]*"input_i"[^{}]*\}/.exec(s);
      if (!m) return resolve(null);
      const j = JSON.parse(m[0]) as Record<string, string>, n = (k: string) => Number(j[k]);
      const r = { i: n("input_i"), tp: n("input_tp"), lra: n("input_lra"), thresh: n("input_thresh"), offset: n("target_offset") };
      resolve(Object.values(r).every(Number.isFinite) && r.i > -60 ? r : null);           // null = silence
    });
  });
}

export interface ClipJob {
  file: string; info: SourceInfo; signals: Pick<Signals, "silences">;
  span: Span; look: Look | null; layout: ClipLayout; focus: number | null;
  options: RepurposeOptions;
  hook: string; captions: TimedText[]; credit: string; handle: string;
  narration: string | null;                       // sound file of the voice for this clip
  tags: { title: string; artist: string; comment: string; copyright: string };
  index: number;                                  // 0, 1, 2…: other clips get other B-roll
  work: string; out: (p: ClipPreset) => string; cover: string; fontsDir: string;
  signal?: AbortSignal; onProgress?: (pct: number) => void;
}

/** Times (in the clip) for cutaway shots: never in the first 3 seconds, never two in a row. */
export function brollTimes(total: number, intro: number, outro: number, n: number): { at: number; len: number }[] {
  const out: { at: number; len: number }[] = [];
  for (let t = intro + 3.5; t + 2.4 < total - outro - 1.5 && out.length < n; t += 7) out.push({ at: Math.round(t * 100) / 100, len: 2.4 });
  return out;
}

export interface RenderResult { files: { preset: ClipPreset; file: string }[]; seconds: number; timeline: Timeline; lufs: number | null }
export async function renderClip(j: ClipJob): Promise<RenderResult> {
  const { info, options: o, signal } = j, presets = o.presets.map(presetSpec), fps = outFps(info.fps, Math.min(...presets.map(p => p.fps)));
  const tl = timeline(j.span, j.signals.silences, o, fps, !!j.hook), len = j.span.end - j.span.start;
  fs.rmSync(j.work, { recursive: true, force: true });
  fs.mkdirSync(j.work, { recursive: true });
  const step = (a: number, b: number) => (x: number) => j.onProgress?.(a + (b - a) * Math.min(1, Math.max(0, x)));

  // camera
  const follow = j.layout === "track" || (j.layout === "fill" && cropWidth(info) < 0.97);
  const beside = o.pip && fs.existsSync(o.pip.file) ? (/l/.test(o.pip.corner) ? -ASIDE : ASIDE) : 0;          // room for the reaction window
  const keys: Key[] = j.focus !== null ? [{ t: 0, v: j.focus }] : follow && j.look ? cameraPath(j.look, cropWidth(info), beside) : [{ t: 0, v: 0.5 }];
  const covers = ["track", "center", "fill"].includes(j.layout);
  const zoom = o.zoom && covers ? zoomKeys(j.look ? jumps(j.look, keys) : [], len, o.template !== "light") : null;
  const view: View = { layout: j.layout, keys, zoom, look: j.look, focus: j.focus };
  const place = places(j.layout, presets[0].safe, pictureAspect(info));

  // 1. parts
  const enc = ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", "-pix_fmt", "yuv420p", "-g", String(fps), "-bf", "0", "-r", String(fps), "-c:a", "pcm_s16le", "-ar", String(SR), "-ac", "2"];
  const names = tl.parts.map((_, i) => `part${String(i).padStart(3, "0")}.mkv`), prog = step(0, 45), did = tl.parts.map(() => 0), all = tl.parts.reduce((s, p) => s + p.frames, 0) / fps;
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(2, tl.parts.length) }, async () => {
    while (next < tl.parts.length) {
      const i = next++, p = tl.parts[i], sec = p.frames / fps, src = info.hasAudio && o.source_volume > 0;
      const fade = Math.min(0.012, sec / 4), samples = Math.round((p.frames * SR) / fps);
      const sound = `[${src ? 0 : 1}:a]aresample=${SR}:async=1:first_pts=0,aformat=sample_fmts=s16:channel_layouts=stereo,afade=t=in:d=${fade}${tl.parts.length > 1 ? `,afade=t=out:st=${(sec - fade).toFixed(4)}:d=${fade}` : ""},apad,atrim=end_sample=${samples},asetpts=PTS-STARTPTS[a]`;
      await ffmpeg(["-ss", p.src.start.toFixed(4), "-t", (sec + 0.2).toFixed(4), "-i", j.file, ...(src ? [] : ["-f", "lavfi", "-t", (sec + 0.2).toFixed(3), "-i", `anullsrc=r=${SR}:cl=stereo`]),
        "-filter_complex", `${viewGraph(info, view, place, fps, p.src.start - j.span.start)};${sound}`, "-map", "[v]", "-map", "[a]", "-frames:v", String(p.frames), ...enc, names[i]],
      { cwd: j.work, signal, onProgress: s => { did[i] = Math.min(sec, s); prog(did.reduce((a, b) => a + b, 0) / all); } });
      did[i] = sec;
    }
  }));
  const quiet = (n: number) => ["-f", "lavfi", "-t", String(n + 1), "-i", `anullsrc=r=${SR}:cl=stereo`];
  const card = async (from: string[], sec: number, out: string) => ffmpeg([...from, ...quiet(sec), "-filter_complex", `[0:v]scale=540:960,tpad=stop_mode=clone:stop_duration=${sec + 1},gblur=sigma=9,scale=${W}:${H}:flags=bilinear,eq=brightness=-0.2:saturation=0.9,setsar=1,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709,format=yuv420p[v];[1:a]atrim=end_sample=${Math.round(sec * SR)}[a]`,
    "-map", "[v]", "-map", "[a]", "-frames:v", String(Math.round(sec * fps)), ...enc, out], { cwd: j.work, signal });
  if (tl.intro) await card(["-i", names[0]], tl.intro, "intro.mkv");
  if (tl.outro) await card(["-sseof", "-0.3", "-i", names[names.length - 1]], tl.outro, "outro.mkv");
  fs.writeFileSync(path.join(j.work, "list.txt"), [...(tl.intro ? ["intro.mkv"] : []), ...names, ...(tl.outro ? ["outro.mkv"] : [])].map(n => `file '${n}'`).join("\n"));
  await ffmpeg(["-f", "concat", "-safe", "0", "-i", "list.txt", "-c", "copy", "base.mkv"], { cwd: j.work, signal });

  // 2. sound
  const pip = o.pip && fs.existsSync(o.pip.file) ? { ...o.pip, m: await probe(o.pip.file) } : null;
  // a reaction filmed while watching the whole video stays in sync with it
  const pipAt = pip && pip.m.kind === "video" && pip.m.duration > info.duration * 0.8 ? Math.min(j.span.start, Math.max(0, pip.m.duration - 1)) : 0;
  const lufs = await mix(j, tl, pip && pip.sound && pip.m.hasAudio ? { file: pip.file, from: pipAt } : null);
  step(45, 55)(1);

  // 3. texts + one file per preset
  const fonts = path.join(j.work, "fonts");
  fs.mkdirSync(fonts, { recursive: true });
  if (fs.existsSync(j.fontsDir)) for (const f of fs.readdirSync(j.fontsDir)) if (/\.(ttf|otf)$/i.test(f)) fs.copyFileSync(path.join(j.fontsDir, f), path.join(fonts, f));
  const shots = o.broll.filter(f => fs.existsSync(f)), cut = shots.length ? brollTimes(tl.total, tl.intro, tl.outro, Math.max(shots.length, 3)).map((t, i) => ({ ...t, file: shots[(i + j.index * 3) % shots.length] })) : [];
  const files: { preset: ClipPreset; file: string }[] = [], hookEnd = Math.min(HOOK_TEXT, tl.total), hookText = o.hook === "text" ? j.hook : "";
  // faces on the screen while the hook text is there (a reaction window at the bottom needs the place below them itself)
  const faceSpan = hookText && j.layout !== "split" && !pip?.corner.startsWith("b") ? (toSource(tl, hookEnd) ?? j.span.start + hookEnd) - j.span.start : 0;
  for (const [n, spec] of presets.entries()) {
    const flat = places(j.layout, spec.safe, pictureAspect(info)), spot = faceSpan ? hookClearOfFaces(flat, hookText, spec.safe, facesOnScreen(info, view, flat, 0, faceSpan)) : flat, texts = `texts${n}.ass`, share = step(55 + (45 * n) / presets.length, 55 + (45 * (n + 1)) / presets.length);
    fs.writeFileSync(path.join(j.work, texts), clipAss({
      safe: spec.safe, layout: j.layout, look: o.caption_look, captions: j.captions, handle: j.handle,
      hook: j.hook && o.hook !== "none" ? (tl.intro ? { text: j.hook, start: 0, end: tl.intro, card: true } : { text: j.hook, start: 0, end: hookEnd, card: false }) : null,
      outro: tl.outro ? { text: o.outro, start: tl.total - tl.outro, end: tl.total } : null, credit: j.credit ? { text: j.credit, start: tl.intro, end: tl.total - tl.outro } : null,
    }, spot));
    const args: string[] = ["-i", "base.mkv", "-i", "sound.wav"], g: string[] = [];
    let v = "[0:v]", k = 2;
    for (const c of cut) {
      const picture = IMG.test(c.file);
      args.push(...(picture ? ["-loop", "1", "-framerate", String(fps), "-t", String(c.len)] : ["-t", String(c.len + 0.2)]), "-i", c.file);
      g.push(`[${k}:v]scale=${W}:${H}:force_original_aspect_ratio=increase:out_range=tv,crop=${W}:${H},setsar=1,fps=${fps},format=yuv420p,setpts=PTS-STARTPTS+${c.at}/TB[b${k}]`, `${v}[b${k}]overlay=0:0:eof_action=pass:enable='between(t,${c.at},${(c.at + c.len - 0.01).toFixed(2)})'[o${k}]`);
      v = `[o${k}]`; k++;
    }
    if (pip) {
      const w = even((W * pip.size) / 100), h = even(w * 1.25), x = /l/.test(pip.corner) ? Math.max(24, spec.safe.left) : W - Math.max(24, spec.safe.right) - w - 8, y = pip.corner.startsWith("t") ? spot.hookTop + (o.hook === "text" && spot.hookBottom === null ? 190 : 10) : spot.captionBottom - 220 - h;
      args.push(...(pip.m.kind === "image" ? ["-loop", "1", "-framerate", String(fps), "-t", tl.total.toFixed(2)] : ["-ss", pipAt.toFixed(3), "-t", tl.total.toFixed(2)]), "-i", pip.file);
      g.push(`[${k}:v]scale=${w}:${h}:force_original_aspect_ratio=increase:out_range=tv,crop=${w}:${h},setsar=1,fps=${fps},format=yuv420p,pad=${w + 8}:${h + 8}:4:4:color=white,setpts=PTS-STARTPTS+${tl.intro}/TB[pip]`, `${v}[pip]overlay=${x}:${y}:eof_action=pass:enable='between(t,${tl.intro},${(tl.total - tl.outro - 0.01).toFixed(2)})'[p]`);
      v = "[p]";
    }
    g.push(`${v}ass=${texts}:fontsdir=fonts,format=yuv420p[v]`);
    const out = path.resolve(j.out(spec.id)), t = j.tags;
    fs.mkdirSync(path.dirname(out), { recursive: true });
    await ffmpeg([...args, "-filter_complex", g.join(";"), "-map", "[v]", "-map", "1:a", "-t", tl.total.toFixed(4), "-c:v", "libx264", "-preset", "fast", "-crf", String(spec.crf), "-maxrate", `${spec.maxKbps}k`, "-bufsize", `${spec.maxKbps * 2}k`,
      "-profile:v", "high", "-pix_fmt", "yuv420p", "-r", String(fps), "-g", String(fps * 2), "-bf", "0", "-flags", "+cgop", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
      "-c:a", "aac", "-b:a", `${spec.audioKbps}k`, "-ar", String(SR), "-ac", "2", "-map_metadata", "-1", "-map_chapters", "-1", "-metadata", `title=${t.title}`, "-metadata", `artist=${t.artist}`, "-metadata", `comment=${t.comment}`, "-metadata", `copyright=${t.copyright}`,
      "-movflags", "+faststart", `${out}.part.mp4`], { cwd: j.work, signal, onProgress: s => share(s / tl.total) }).catch(e => { fs.rmSync(`${out}.part.mp4`, { force: true }); throw e; });
    fs.renameSync(`${out}.part.mp4`, out);
    files.push({ preset: spec.id, file: out });
  }
  await thumbnail(await probe(files[0].file), Math.min(1.2, tl.total / 2), j.cover, 360);
  fs.rmSync(j.work, { recursive: true, force: true });
  j.onProgress?.(100);
  return { files, seconds: tl.total, timeline: tl, lufs };
}

/** base.mkv sound + voice + music + reaction -> sound.wav, set to the loudness the apps play at. Returns the loudness that was reached (null = no sound). */
async function mix(j: ClipJob, tl: Timeline, pip: { file: string; from: number } | null): Promise<number | null> {
  const o = j.options, total = tl.total.toFixed(4), args = ["-i", "base.mkv"], g: string[] = [], out: string[] = [];
  const stereo = `aresample=${SR},aformat=sample_fmts=fltp:channel_layouts=stereo`;
  let k = 1;
  const music = o.music && fs.existsSync(o.music) ? o.music : null, keys = (j.narration ? 1 : 0) + (music && j.narration ? 1 : 0);
  if (j.narration) {
    args.push("-i", path.resolve(j.narration));
    const ms = Math.round(voiceRoom(tl).at * 1000);
    g.push(`[${k}:a]${stereo},adelay=${ms}|${ms},apad,atrim=end=${total},asplit=${keys + 1}[voice]${Array.from({ length: keys }, (_, i) => `[k${i}]`).join("")}`);
    out.push("[voice]"); k++;
  }
  const own = `[0:a]${stereo},volume=${o.source_volume}`;
  if (j.narration) g.push(`${own}[s0]`, "[s0][k0]sidechaincompress=threshold=0.02:ratio=9:attack=25:release=420[src]");
  else g.push(`${own}[${music ? "s1" : "src"}]`);
  if (!j.narration && music) g.push("[s1]asplit=2[src][k1]");
  out.push("[src]");
  if (music) {
    args.push("-stream_loop", "-1", "-i", path.resolve(music));
    g.push(`[${k}:a]${stereo},atrim=end=${total},asetpts=PTS-STARTPTS,volume=${o.music_volume},afade=t=in:d=0.3,afade=t=out:st=${Math.max(0, tl.total - 1).toFixed(3)}:d=1[m0]`, "[m0][k1]sidechaincompress=threshold=0.03:ratio=5:attack=40:release=600[mus]");
    out.push("[mus]"); k++;
  }
  if (pip) { args.push("-ss", pip.from.toFixed(3), "-i", path.resolve(pip.file)); g.push(`[${k}:a]${stereo},apad,atrim=end=${total}[react]`); out.push("[react]"); k++; }
  g.push(`${out.join("")}${out.length > 1 ? `amix=inputs=${out.length}:normalize=0:duration=longest,` : ""}atrim=end=${total},afade=t=out:st=${Math.max(0, tl.total - 0.25).toFixed(3)}:d=0.25,alimiter=limit=0.97:level=0[a]`);
  await ffmpeg([...args, "-filter_complex", g.join(";"), "-map", "[a]", "-c:a", "pcm_s24le", "-ar", String(SR), "mix.wav"], { cwd: j.work, signal: j.signal });
  const l = await measureLoudness(path.join(j.work, "mix.wav"), j.signal);
  const level = l ? `loudnorm=I=${LOUDNESS.lufs}:TP=${LOUDNESS.peak}:LRA=11:measured_I=${l.i}:measured_TP=${l.tp}:measured_LRA=${l.lra}:measured_thresh=${l.thresh}:offset=${l.offset}:linear=true,` : "";
  await ffmpeg(["-i", "mix.wav", "-af", `${level}aresample=${SR},aformat=sample_fmts=s16`, "-c:a", "pcm_s16le", "sound.wav"], { cwd: j.work, signal: j.signal });
  return l ? (await measureLoudness(path.join(j.work, "sound.wav"), j.signal))?.i ?? null : null;
}
