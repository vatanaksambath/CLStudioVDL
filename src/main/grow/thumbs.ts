// Thumbnails: 2-3 variants per video (character picture + big bold text), sized for YouTube (1280x720)
// and for Reels / Shorts / TikTok covers (1080x1920). Uses the scene pictures, or the best frames of the video.
import fs from "node:fs";
import path from "node:path";
import { ffmpeg, filterPath } from "../music/ffmpeg";
import { facts, firstSteps, jpgScale } from "../editor/media";

export type ThumbSize = "youtube" | "cover";
export const THUMB_SIZES: Record<ThumbSize, [number, number, string]> = {
  youtube: [1280, 720, "YouTube / Facebook video (1280×720)"],
  cover: [1080, 1920, "Reels / Shorts / TikTok cover (1080×1920)"],
};

export interface ThumbInput {
  sources: string[];            // pictures (best first); frames of a video are used when empty
  video?: string;
  text: string;                 // 2-6 words work best
  outDir: string;
  sizes: ThumbSize[];
  variants: number;             // 1-3
  fontsDir: string;
  color?: string;               // highlight colour (#RRGGBB)
  logo?: string;
  handle?: string;
  signal?: AbortSignal;
}

const assColor = (hex: string) => { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex) ?? ["", "FF", "C8", "3C"]; return `&H00${m[3]}${m[2]}${m[1]}`.toUpperCase(); };
const assText = (s: string) => s.replace(/\\/g, "/").replace(/[{}]/g, "").replace(/\n/g, "\\N");

/** Picks `n` good, different frames of a video (detail-rich frames make bigger JPEGs; very dark ones are skipped). */
export async function bestFrames(video: string, n: number, dir: string, signal?: AbortSignal): Promise<string[]> {
  const know = await facts(video), dur = know.seconds, vf = [...firstSteps(know, 1280, 720), `scale=1280:-2${jpgScale(know)}`].join(",");
  fs.mkdirSync(dir, { recursive: true });
  const cands: { f: string; t: number; size: number }[] = [];
  const count = Math.max(n * 3, 8);
  for (let i = 0; i < count; i++) {
    const t = dur * (0.1 + (0.8 * i) / Math.max(1, count - 1));
    const f = path.join(dir, `cand_${i}.jpg`);
    await ffmpeg(["-ss", t.toFixed(2), "-i", video, "-frames:v", "1", "-vf", vf, "-q:v", "3", f], { signal }).catch(() => undefined);
    if (fs.existsSync(f)) cands.push({ f, t, size: fs.statSync(f).size });
  }
  if (!cands.length) throw new Error("Could not read frames from the video.");
  const picked: typeof cands = [];
  for (const c of [...cands].sort((a, b) => b.size - a.size)) {
    if (picked.length >= n) break;
    if (picked.every(p => Math.abs(p.t - c.t) > dur * 0.12)) picked.push(c);
  }
  for (const c of cands) if (picked.length < n && !picked.includes(c)) picked.push(c);
  return picked.map(p => p.f);
}

/** Splits the text in two lines and colours the last word(s), like most high-CTR thumbnails. */
export function thumbLines(text: string): [string, string] {
  const w = text.trim().replace(/\s+/g, " ").toUpperCase().split(" ").filter(Boolean).slice(0, 7);
  if (w.length <= 2) return ["", w.join(" ")];
  const cut = Math.ceil(w.length / 2);
  return [w.slice(0, cut).join(" "), w.slice(cut).join(" ")];
}

const LAYOUTS = [
  { align: 1, x: 0.05, y: 0.08, box: false, gradient: "bottom" },   // bottom-left, highlight colour
  { align: 7, x: 0.05, y: 0.08, box: true, gradient: "top" },       // top-left on colour boxes
  { align: 3, x: 0.05, y: 0.10, box: false, gradient: "bottom" },   // bottom-right
] as const;

export function thumbAss(text: string, W: number, H: number, v: number, color: string, handle?: string): string {
  const L = LAYOUTS[v % LAYOUTS.length];
  const [a, b] = thumbLines(text);
  const big = Math.round(Math.min(W, H) * (W > H ? 0.17 : 0.12) * (Math.max(a.length, b.length) > 14 ? 0.8 : 1));
  const hi = assColor(color);
  const lines = [
    "[Script Info]", "ScriptType: v4.00+", `PlayResX: ${W}`, `PlayResY: ${H}`, "WrapStyle: 0", "ScaledBorderAndShadow: yes", "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: T,Anton,${big},&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,0,0,0,0,100,100,1,0,${L.box ? 3 : 1},${L.box ? Math.round(big * 0.16) : Math.round(big * 0.09)},${L.box ? 0 : Math.round(big * 0.05)},${L.align},${Math.round(W * L.x)},${Math.round(W * L.x)},${Math.round(H * L.y)},1`,
    `Style: Handle,Montserrat Bold,${Math.round(H * 0.035)},&H30FFFFFF,&H30FFFFFF,&H80000000,&H80000000,0,0,0,0,100,100,0,0,1,2,0,${L.align === 7 ? 3 : 9},${Math.round(W * 0.03)},${Math.round(W * 0.03)},${Math.round(H * 0.04)},1`,
    "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  // the second line is the "punch": highlight colour, or black text on a highlight box
  const punch = L.box ? `{\\3c${hi}&\\c&H00101010&}` : `{\\c${hi}&}`;
  const body = (a ? `${assText(a)}\\N` : "") + punch + assText(b);
  const ev = [`Dialogue: 1,0:00:00.00,0:00:10.00,T,,0,0,0,,${body}`];
  if (handle) ev.push(`Dialogue: 1,0:00:00.00,0:00:10.00,Handle,,0,0,0,,${assText(handle)}`);
  return [...lines, ...ev].join("\n") + "\n";
}


export async function makeThumbnails(inp: ThumbInput): Promise<{ file: string; size: ThumbSize; variant: number }[]> {
  if (!inp.text.trim()) throw new Error("Write the thumbnail text (2-6 words work best).");
  const n = Math.min(3, Math.max(1, Math.round(inp.variants)));
  const work = path.join(inp.outDir, "work");
  fs.mkdirSync(work, { recursive: true });
  let src = inp.sources.filter(f => fs.existsSync(f));
  if (src.length < n && inp.video && fs.existsSync(inp.video)) src = [...src, ...await bestFrames(inp.video, n - src.length, work, inp.signal)];
  if (!src.length) throw new Error("No picture to use: make the scene pictures or render the video first.");
  const out: { file: string; size: ThumbSize; variant: number }[] = [];
  for (const size of inp.sizes) {
    const [W, H] = THUMB_SIZES[size];
    for (let v = 0; v < n; v++) {
      const ass = path.join(work, `t_${size}_${v}.ass`);
      fs.writeFileSync(ass, thumbAss(inp.text, W, H, v, inp.color ?? "#FFC83C", inp.handle));
      const L = LAYOUTS[v % LAYOUTS.length];
      const grad = L.gradient === "bottom" ? `if(gt(Y,H*0.4),(Y-H*0.4)/(H*0.6)*215,0)` : `if(lt(Y,H*0.6),(H*0.6-Y)/(H*0.6)*190,0)`;
      const args = ["-loop", "1", "-i", src[v % src.length], "-f", "lavfi", "-i", `color=black:s=${W}x${H}:d=1,format=rgba,geq=r=0:g=0:b=0:a='${grad}'`];
      let g = `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},scale=iw*${(1.04 + v * 0.03).toFixed(2)}:-2,crop=${W}:${H},eq=contrast=1.12:saturation=1.28:brightness=0.02,unsharp=5:5:0.8[b];[b][1:v]overlay=0:0:format=auto[g]`;
      let last = "[g]";
      if (inp.logo && fs.existsSync(inp.logo)) {
        args.push("-i", inp.logo);
        const lw = Math.round(W * 0.12), m = Math.round(Math.min(W, H) * 0.04);
        g += `;[2:v]scale=${lw}:-2,format=rgba[lg];[g][lg]overlay=${L.align === 3 ? `${m}:${m}` : `W-w-${m}:${m}`}:format=auto[gl]`;
        last = "[gl]";
      }
      g += `;${last}subtitles=${filterPath(ass)}:fontsdir=${filterPath(inp.fontsDir)},format=yuvj420p[o]`;
      const file = path.join(inp.outDir, `thumb_${size}_${"ABC"[v]}.jpg`);
      for (const q of [2, 4, 7]) {
        await ffmpeg([...args, "-filter_complex", g, "-map", "[o]", "-frames:v", "1", "-q:v", String(q), file], { signal: inp.signal });
        if (size !== "youtube" || fs.statSync(file).size < 2_000_000) break;    // YouTube: thumbnails under 2 MB
      }
      out.push({ file, size, variant: v });
    }
  }
  return out;
}
