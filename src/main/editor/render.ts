// Export of an editor project. Designed for long videos (constant memory, linear time):
//  1. every clip -> one normalised segment (same size/fps/codec, PCM sound), exact frame counts
//  2. transitions -> small pieces made from the tail/head of neighbouring segments (xfade + acrossfade)
//  3. pieces joined without re-encoding (concat demuxer)
//  4. one final pass: text (ASS/libass), music/voice tracks with ducking and fades, loudness, AAC/MP4
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ffmpeg, loudness, steady } from "../music/ffmpeg";
import { HD, facts, firstSteps, hdEnd, hdScale, hold, onColor, stillInput, type Facts } from "./media";
import { layout, media } from "./timeline";
import { canvasSize, type Clip, type EditProject, type ExportOptions, type FilterPreset, type MediaItem, type TextItem } from "../../shared/editor";

const SR = 48000;
const FILTER: Record<FilterPreset, string> = {
  none: "",
  warm: "colorbalance=rs=0.06:gs=0.02:bs=-0.06,eq=saturation=1.08",
  cool: "colorbalance=rs=-0.05:gs=0:bs=0.07",
  cinematic: "eq=contrast=1.08:saturation=0.9,colorbalance=rs=-0.03:bs=0.04:rh=0.05:bh=-0.04,vignette=PI/6",
  vivid: "eq=saturation=1.35:contrast=1.06",
  bw: "hue=s=0,eq=contrast=1.1",
  vintage: "curves=preset=vintage,eq=saturation=0.85",
  fade: "eq=contrast=0.85:brightness=0.04:saturation=0.8",
};

export interface FramePlan { clip: Clip; m: MediaItem; S: number; N: number; T: number }   // start frame, frames, transition frames into next

/** Frame-exact plan: start/length of every clip in frames, so long timelines never drift. */
export function framePlan(p: EditProject, fps: number): FramePlan[] {
  const l = layout(p);
  return l.map((pl, i) => {
    const S = Math.round(pl.start * fps), E = Math.round(pl.end * fps);
    const next = l[i + 1];
    const T = next && pl.transOut ? Math.max(1, S + (E - S) - Math.round(next.start * fps)) : 0;
    return { clip: pl.clip, m: media(p, pl.clip.mediaId), S, N: Math.max(1, E - S), T };
  });
}

function atempo(speed: number): string {
  const parts: string[] = []; let s = speed;
  while (s > 2) { parts.push("atempo=2"); s /= 2; }
  while (s < 0.5) { parts.push("atempo=0.5"); s /= 0.5; }
  parts.push(`atempo=${s.toFixed(4)}`);
  return parts.join(",");
}

function zoomFilter(z: Clip["zoom"], W: number, H: number, fps: number, N: number): string {
  if (z === "none") return "";
  const zz = z === "in" ? `min(1+0.12*on/${N},1.12)` : z === "out" ? `max(1.12-0.12*on/${N},1)` : "1.12";
  const x = z === "pan-left" ? `(iw-iw/zoom)*(1-on/${N})` : z === "pan-right" ? `(iw-iw/zoom)*on/${N}` : "iw/2-(iw/zoom/2)";
  return `zoompan=z='${zz}':x='${x}':y='ih/2-(ih/zoom/2)':d=1:s=${W}x${H}:fps=${fps}`;
}

/** ffmpeg arguments that turn one clip into a normalised segment of exactly N frames. (Clips that play backwards come here already turned around.) */
export function segmentArgs(c: Clip, m: MediaItem, f: Facts, N: number, W: number, H: number, fps: number, bg: string, x264: string[], out: string): string[] {
  const len = N / fps, still = m.kind === "image", back = bg.replace("#", "0x");
  const inputs = still ? stillInput(m.path, f, fps, len + 0.5) : ["-ss", c.in.toFixed(3), "-t", (c.out - c.in + 0.1).toFixed(3), "-i", m.path];
  const useSound = !still && m.hasAudio && !c.muted && c.volume > 0;
  if (!useSound) inputs.push("-f", "lavfi", "-t", (len + 0.5).toFixed(3), "-i", `anullsrc=r=${SR}:cl=stereo`);

  const v = firstSteps(f, W, H);
  if (!still && c.speed !== 1) v.push(`setpts=PTS/${c.speed}`);
  v.push(hold(fps, len));
  if (c.rotate === 90) v.push("transpose=1"); else if (c.rotate === 270) v.push("transpose=2"); else if (c.rotate === 180) v.push("transpose=1,transpose=1");
  if (c.flipH) v.push("hflip");
  const size = (w: number, h: number, how: "increase" | "decrease") => `scale=${w}:${h}:force_original_aspect_ratio=${how}${hdScale(f.clear ? { ...f, still: true } : f)},setsar=1,format=yuv420p,${HD}`;
  const sw = Math.round(W / 4), sh = Math.round(H / 4), blur = Math.max(1, Math.min(10, Math.floor(Math.min(sw, sh) / 4) - 1));
  const fit = c.fit === "fill"
    ? `[v0]${size(W, H, "increase")},crop=${W}:${H}[v1]`
    : c.fit === "fit-black"
      ? `[v0]${size(W, H, "decrease")},pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=${back}[v1]`
      : `[v0]split[va][vb];[va]${size(sw, sh, "increase")},crop=${sw}:${sh},boxblur=${blur}:2,scale=${W}:${H},eq=brightness=-0.06,setsar=1,${HD}[bgv];` +
        `[vb]${size(W, H, "decrease")}[fgv];[bgv][fgv]overlay=(W-w)/2:(H-h)/2,${HD}[v1]`;
  const a = c.adjust, tail: string[] = [];
  const z = zoomFilter(c.zoom, W, H, fps, N); if (z) tail.push(z, HD);
  if (FILTER[c.filter]) tail.push(FILTER[c.filter]);
  if (a.brightness || a.contrast !== 1 || a.saturation !== 1) tail.push(`eq=brightness=${a.brightness}:contrast=${a.contrast}:saturation=${a.saturation}`);
  if (a.temperature) tail.push(`colorbalance=rs=${(0.1 * a.temperature).toFixed(3)}:bs=${(-0.1 * a.temperature).toFixed(3)}`);
  if (a.vignette) tail.push("vignette=PI/5");
  if (a.sharpen) tail.push("unsharp=5:5:0.8");
  if (c.fadeIn > 0) tail.push(`fade=t=in:st=0:d=${c.fadeIn}`);
  if (c.fadeOut > 0) tail.push(`fade=t=out:st=${Math.max(0, len - c.fadeOut).toFixed(3)}:d=${c.fadeOut}`);
  tail.push(hdEnd(tail.join(",")));

  const au = [steady(SR)];
  if (useSound && c.speed !== 1) au.push(atempo(c.speed));
  if (useSound && c.volume !== 1) au.push(`volume=${c.volume}`);
  if (c.fadeIn > 0) au.push(`afade=t=in:st=0:d=${c.fadeIn}`);
  if (c.fadeOut > 0) au.push(`afade=t=out:st=${Math.max(0, len - c.fadeOut).toFixed(3)}:d=${c.fadeOut}`);
  au.push(`aresample=${SR}`, "aformat=sample_fmts=s16:channel_layouts=stereo", "apad", `atrim=end_sample=${Math.round(len * SR)}`, "asetpts=PTS-STARTPTS");

  const graph = `${onColor(f, back)}${v.join(",")}[v0];${fit};[v1]${tail.join(",")}[v];[${useSound ? 0 : 1}:a]${au.join(",")}[a]`;
  return [...inputs, "-filter_complex", graph, "-map", "[v]", "-map", "[a]", "-frames:v", String(N), "-r", String(fps),
    "-c:v", "libx264", ...x264, "-pix_fmt", "yuv420p", "-g", String(fps * 2), "-c:a", "pcm_s16le", "-ar", String(SR), "-ac", "2", out];
}

/** The same clip played backwards, as a new file. Made in parts of 4 seconds, because ffmpeg keeps everything that it turns around in memory. */
async function backwards(c: Clip, m: MediaItem, f: Facts, W: number, H: number, fps: number, bg: string, dir: string, signal?: AbortSignal): Promise<{ clip: Clip; m: MediaItem }> {
  fs.mkdirSync(dir, { recursive: true });
  const rate = c.speed < 1 ? Math.max(fps, Math.min(60, Math.round(f.fps))) : fps, all = Math.max(1, Math.round((c.out - c.in) * rate)), part = 4 * rate, names: string[] = [];
  const w = f.width * f.pixel, k = Math.min(1, c.rotate % 180 ? Math.max(H / w, W / f.height) : Math.max(W / w, H / f.height)), even = (x: number) => Math.max(2, Math.round((x * k) / 2) * 2);
  const v = [...firstSteps(f, W, H), `scale=${even(w)}:${even(f.height)}${hdScale(f.clear ? { ...f, still: true } : f)}`];
  for (let from = Math.floor((all - 1) / part) * part; from >= 0; from -= part) {
    const n = Math.min(part, all - from), sec = n / rate, name = `p${String(names.length).padStart(4, "0")}.mkv`;
    await ffmpeg(["-ss", (c.in + from / rate).toFixed(4), "-t", (sec + 0.1).toFixed(4), "-i", m.path, ...(m.hasAudio ? [] : ["-f", "lavfi", "-t", (sec + 0.5).toFixed(3), "-i", `anullsrc=r=${SR}:cl=stereo`]),
      "-filter_complex", `${onColor(f, bg.replace("#", "0x"))}${[...v, hold(rate, sec), `trim=end_frame=${n}`, "reverse", hdEnd()].join(",")}[v];` +
        `[${m.hasAudio ? 0 : 1}:a]${steady(SR)},aformat=sample_fmts=s16:channel_layouts=stereo,apad,atrim=end_sample=${Math.round(sec * SR)},areverse,asetpts=PTS-STARTPTS[a]`,
      "-map", "[v]", "-map", "[a]", "-frames:v", String(n), "-r", String(rate), "-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", "-pix_fmt", "yuv420p", "-g", String(rate), "-bf", "0", "-c:a", "pcm_s16le", name], { cwd: dir, signal });
    names.push(name);
  }
  fs.writeFileSync(path.join(dir, "list.txt"), names.map(x => `file '${x}'`).join("\n"));
  await ffmpeg(["-f", "concat", "-safe", "0", "-i", "list.txt", "-c", "copy", "back.mkv"], { cwd: dir, signal });
  for (const x of names) fs.rmSync(path.join(dir, x), { force: true });
  return { clip: { ...c, in: 0, out: all / rate, reverse: false }, m: { ...m, path: path.join(dir, "back.mkv") } };
}

// ------------------------------------------------------------ text -> ASS
const assColor = (hex: string, alpha = 0) => { const m = /^#?(..)(..)(..)$/.exec(hex) ?? ["", "FF", "FF", "FF"]; return `&H${alpha.toString(16).padStart(2, "0")}${m[3]}${m[2]}${m[1]}`.toUpperCase(); };
const assTime = (t: number) => { const cs = Math.max(0, Math.round(t * 100)); return `${Math.floor(cs / 360000)}:${String(Math.floor((cs % 360000) / 6000)).padStart(2, "0")}:${String(Math.floor((cs % 6000) / 100)).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`; };
const esc = (s: string) => s.replace(/\\/g, "/").replace(/[{}]/g, "").replace(/\r?\n/g, "\\N");

export function textsToAss(texts: TextItem[], W: number, H: number): string {
  const head = [
    "[Script Info]", "ScriptType: v4.00+", `PlayResX: ${W}`, `PlayResY: ${H}`, "WrapStyle: 0", "ScaledBorderAndShadow: yes", "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: T,Montserrat ExtraBold,60,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,3,1,5,${Math.round(W * 0.06)},${Math.round(W * 0.06)},0,1`,
    `Style: B,Montserrat ExtraBold,60,&H00FFFFFF,&H00FFFFFF,&H40000000,&H40000000,0,0,0,0,100,100,0,0,3,12,0,5,${Math.round(W * 0.06)},${Math.round(W * 0.06)},0,1`,
    "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  const ev = texts.map((t, i) => {
    const x = Math.round(t.x * W), y = Math.round(t.y * H), fs = Math.round((t.size / 100) * H);
    const dur = Math.max(0.2, t.end - t.start);
    let o = `\\fn${t.font}\\fs${fs}\\c${assColor(t.color)}\\b${t.bold ? 1 : 0}\\i${t.italic ? 1 : 0}`;
    o += t.box ? `\\3c${assColor(t.boxColor, 0x30)}\\bord${Math.round(fs * 0.25)}` : `\\3c${assColor(t.outline)}\\bord${t.outlineWidth}`;
    let text = esc(t.text);
    switch (t.anim) {
      case "fade": o += `\\pos(${x},${y})\\fad(250,250)`; break;
      case "pop": o += `\\pos(${x},${y})\\fad(80,150)\\fscx70\\fscy70\\t(0,160,\\fscx106\\fscy106)\\t(160,240,\\fscx100\\fscy100)`; break;
      case "slide-up": o += `\\move(${x},${y + Math.round(H * 0.05)},${x},${y},0,260)\\fad(150,150)`; break;
      case "typewriter": {
        o += `\\pos(${x},${y})\\2a&HFF&`;
        const chars = [...text.replace(/\\N/g, "\n")];
        const per = Math.max(1, Math.round((Math.min(1.6, dur * 0.6) * 100) / Math.max(1, chars.length)));
        text = chars.map(ch => (ch === "\n" ? "\\N" : `{\\k${per}}${ch}`)).join("");
        break;
      }
      default: o += `\\pos(${x},${y})`;
    }
    return `Dialogue: ${10 + i},${assTime(t.start)},${assTime(t.end)},${t.box ? "B" : "T"},,0,0,0,,{${o}}${text}`;
  });
  return [...head, ...ev].join("\n") + "\n";
}

// ------------------------------------------------------------ export
export interface EditRenderInput {
  project: EditProject; out: string; fontsDir: string; opts: ExportOptions;
  signal?: AbortSignal; onProgress?: (stage: string, done: number, total: number) => void;
}

/** Output height: the chosen size, else the project size (drafts at most 854 px for speed). */
export function exportHeight(p: EditProject, o: ExportOptions): number {
  return o.height ?? (o.quality === "draft" ? Math.min(p.canvas.height, 854) : p.canvas.height);
}

export async function renderEdit(inp: EditRenderInput): Promise<{ file: string; seconds: number; frames: number }> {
  const p = inp.project, q = inp.opts.quality;
  if (!p.clips.length) throw new Error("The timeline is empty: add some clips first.");
  const height = exportHeight(p, inp.opts);
  const [W, H] = canvasSize({ aspect: p.canvas.aspect, height });
  const fps = p.canvas.fps;
  const x264 = q === "draft" ? ["-preset", "ultrafast", "-crf", "28"] : q === "high" ? ["-preset", "medium", "-crf", "17"] : ["-preset", "veryfast", "-crf", "20"];
  const work = path.join(p.dir, "render-work");
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  const plan = framePlan(p, fps);
  const spf = SR / fps;                                          // audio samples per video frame
  if (!Number.isInteger(spf)) throw new Error(`Frame rate ${fps} is not supported (use 24, 25, 30, 48, 50 or 60).`);

  // 1) segments
  const seg = plan.map((_, i) => path.join(work, `seg${String(i).padStart(5, "0")}.mkv`));
  let done = 0;
  const pool = Math.max(1, Math.min(3, os.cpus().length - 1));
  let next = 0;
  await Promise.all(Array.from({ length: pool }, async () => {
    while (next < plan.length) {
      const i = next++, f = plan[i], dir = path.join(work, `back${i}`);
      try {
        if (!fs.existsSync(f.m.path)) throw new Error("the file is not in its folder any more. Put it back, or remove the clip.");
        const know = await facts(f.m.path), turn = f.clip.reverse && f.m.kind === "video" ? await backwards(f.clip, f.m, know, W, H, fps, p.canvas.background, dir, inp.signal) : f;
        await ffmpeg(segmentArgs(turn.clip, turn.m, turn === f ? know : await facts(turn.m.path), f.N, W, H, fps, p.canvas.background, x264, seg[i]), { signal: inp.signal });
        if (turn !== f) fs.rmSync(dir, { recursive: true, force: true });
      } catch (e) { throw new Error(`Clip ${i + 1} (${f.m.name}): ${(e as Error).message}`); }
      inp.onProgress?.("Rendering clips", ++done, plan.length);
    }
  }));

  // 2) pieces: bodies (trimmed where a transition touches) + transitions
  const pieces: string[] = [];
  const enc = ["-c:v", "libx264", ...x264, "-pix_fmt", "yuv420p", "-g", String(fps * 2), "-r", String(fps), "-c:a", "pcm_s16le", "-ar", String(SR), "-ac", "2"];
  for (let i = 0; i < plan.length; i++) {
    const f = plan[i], h = i > 0 ? plan[i - 1].T : 0, t = f.T;
    if (!h && !t) pieces.push(seg[i]);
    else if (f.N - h - t > 0) {
      const body = path.join(work, `body${String(i).padStart(5, "0")}.mkv`);
      await ffmpeg(["-i", seg[i], "-filter_complex",
        `[0:v]trim=start_frame=${h}:end_frame=${f.N - t},setpts=PTS-STARTPTS[v];[0:a]atrim=start_sample=${h * spf}:end_sample=${(f.N - t) * spf},asetpts=PTS-STARTPTS[a]`,
        "-map", "[v]", "-map", "[a]", ...enc, body], { signal: inp.signal });
      pieces.push(body);
    }
    if (t) {
      const tr = path.join(work, `tran${String(i).padStart(5, "0")}.mkv`);
      const type = f.clip.transition?.type ?? "fade";
      const d = (t / fps).toFixed(4);
      await ffmpeg(["-i", seg[i], "-i", seg[i + 1], "-filter_complex",
        `[0:v]trim=start_frame=${f.N - t},setpts=PTS-STARTPTS,fps=${fps}[x];[1:v]trim=end_frame=${t},setpts=PTS-STARTPTS,fps=${fps}[y];` +
        `[x][y]xfade=transition=${type}:duration=${d}:offset=0[v];` +
        `[0:a]atrim=start_sample=${(f.N - t) * spf},asetpts=PTS-STARTPTS,afade=t=out:st=0:d=${d}[po];` +
        `[1:a]atrim=end_sample=${t * spf},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=${d}[qi];[po][qi]amix=inputs=2:normalize=0[a]`,
        "-map", "[v]", "-map", "[a]", "-frames:v", String(t), ...enc, tr], { signal: inp.signal });
      pieces.push(tr);
    }
    inp.onProgress?.("Joining", i + 1, plan.length);
  }
  const list = path.join(work, "list.txt");
  fs.writeFileSync(list, pieces.map(s => `file '${path.basename(s)}'`).join("\n"));
  const joined = path.join(work, "joined.mkv");
  await ffmpeg(["-f", "concat", "-safe", "0", "-i", "list.txt", "-c", "copy", joined], { cwd: work, signal: inp.signal });
  const frames = plan.reduce((s, f) => s + f.N - f.T, 0);
  const seconds = frames / fps;

  // 3) final pass: text + audio tracks + loudness
  const args: string[] = ["-i", "joined.mkv"];
  const fl: string[] = [];
  let vOut = "0:v";
  if (p.texts.length) {
    fs.writeFileSync(path.join(work, "texts.ass"), textsToAss(p.texts, W, H));
    const fonts = path.join(work, "fonts"); fs.mkdirSync(fonts, { recursive: true });
    if (fs.existsSync(inp.fontsDir)) for (const f of fs.readdirSync(inp.fontsDir)) if (/\.(ttf|otf)$/i.test(f)) fs.copyFileSync(path.join(inp.fontsDir, f), path.join(fonts, f));
    fl.push(`[0:v]ass=texts.ass:fontsdir=fonts,format=yuv420p[vo]`); vOut = "[vo]";
  }
  const tracks = p.audio.filter(a => a.volume > 0 && a.start < seconds);
  const mixIn: string[] = [];
  const anyDuck = tracks.some(a => a.duck);
  fl.push(`[0:a]volume=${p.master.clipAudio}${anyDuck ? ",asplit=2[base][sc]" : "[base]"}`);
  mixIn.push("[base]");
  tracks.forEach((a, k) => {
    const m = media(p, a.mediaId);
    args.push("-i", path.resolve(m.path));
    const len = Math.min(a.out - a.in, seconds - a.start);
    const ms = Math.round(a.start * 1000);
    let chain = `[${k + 1}:a]${steady(SR)},atrim=start=${a.in}:end=${(a.in + len).toFixed(3)},asetpts=PTS-STARTPTS,aresample=${SR},aformat=channel_layouts=stereo,volume=${a.volume}`;
    if (a.fadeIn) chain += `,afade=t=in:st=0:d=${a.fadeIn}`;
    if (a.fadeOut) chain += `,afade=t=out:st=${Math.max(0, len - a.fadeOut).toFixed(3)}:d=${a.fadeOut}`;
    chain += `,adelay=${ms}|${ms}`;
    if (a.duck) {
      const n = tracks.filter(x => x.duck).length;
      const scLabel = n > 1 ? `[sc${k}]` : "[sc]";
      chain += `[m${k}r];${scLabel}aformat=channel_layouts=stereo[scf${k}];[m${k}r][scf${k}]sidechaincompress=threshold=0.02:ratio=10:attack=30:release=500:makeup=1[m${k}]`;
    } else chain += `[m${k}]`;
    fl.push(chain);
    mixIn.push(`[m${k}]`);
  });
  // more than one ducked track needs one sidechain copy each
  const ducked = tracks.map((a, k) => (a.duck ? k : -1)).filter(k => k >= 0);
  if (ducked.length > 1) fl[0] = fl[0].replace(",asplit=2[base][sc]", `,asplit=${ducked.length + 1}[base]${ducked.map(k => `[sc${k}]`).join("")}`);
  const post = [`volume=${p.master.volume}`, p.master.normalize ? loudness(seconds) : "", `aresample=${SR}`].filter(Boolean).join(",");
  fl.push(`${mixIn.join("")}amix=inputs=${mixIn.length}:normalize=0:duration=first,${post}[ao]`);
  fs.mkdirSync(path.dirname(inp.out), { recursive: true });
  inp.onProgress?.("Final mix", 0, 1);
  await ffmpeg([...args, "-filter_complex", fl.join(";"), "-map", vOut, "-map", "[ao]",
    ...(p.texts.length ? ["-c:v", "libx264", ...x264, "-pix_fmt", "yuv420p"] : ["-c:v", "copy"]), "-c:a", "aac", "-b:a", "192k", "-t", seconds.toFixed(3), "-movflags", "+faststart", path.resolve(inp.out)],
  { cwd: work, signal: inp.signal, onProgress: s => inp.onProgress?.("Final mix", s, seconds) });
  fs.rmSync(work, { recursive: true, force: true });
  return { file: inp.out, seconds, frames };
}


/** Sound of the whole timeline as one WAV (clips' own sound only), for transcription. Linear time, any length. */
export async function mixdownAudio(p: EditProject, out: string, signal?: AbortSignal): Promise<number> {
  const work = path.join(p.dir, "mix-work");
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  const l = layout(p);
  const parts: string[] = [];
  for (const pl of l) {
    const c = pl.clip, m = media(p, c.mediaId);
    const len = Math.max(0.05, pl.len - pl.transOut);
    const f = path.join(work, `a${String(pl.index).padStart(5, "0")}.wav`);
    const sound = m.kind === "video" && m.hasAudio && !c.muted;
    const chain = [steady(16000), c.reverse ? `apad,atrim=end=${(c.out - c.in).toFixed(3)},areverse` : "", c.speed !== 1 ? atempo(c.speed) : "", "aformat=sample_fmts=s16:channel_layouts=mono", "apad", `atrim=end=${len.toFixed(3)}`].filter(Boolean).join(",");
    await ffmpeg(sound
      ? ["-ss", c.in.toFixed(3), "-t", (c.out - c.in + 0.1).toFixed(3), "-i", m.path, "-map", "0:a:0", "-af", chain, "-c:a", "pcm_s16le", f]
      : ["-f", "lavfi", "-t", len.toFixed(3), "-i", "anullsrc=r=16000:cl=mono", "-c:a", "pcm_s16le", f], { signal });
    parts.push(path.basename(f));
  }
  fs.writeFileSync(path.join(work, "list.txt"), parts.map(f => `file '${f}'`).join("\n"));
  await ffmpeg(["-f", "concat", "-safe", "0", "-i", "list.txt", "-c:a", "libmp3lame", "-b:a", "64k", path.resolve(out)], { cwd: work, signal });
  fs.rmSync(work, { recursive: true, force: true });
  return l.length ? l[l.length - 1].end : 0;
}
