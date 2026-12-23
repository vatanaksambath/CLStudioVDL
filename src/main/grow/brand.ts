// Brand kits: saved character(s), look, watermark, logo, intro/outro and hashtags, so every video on a page looks the same.
// `brandFinish` adds the logo and the intro/outro clips to a finished video.
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { BrandKit } from "../../shared/grow";
import { ffmpeg } from "../music/ffmpeg";
import { probe } from "../editor/media";

const COPYABLE = /\.(png|jpe?g|webp|mp4|mov|webm|m4v)$/i;

export class BrandStore {
  constructor(private dataDir: string) {}
  private dir() { return path.join(this.dataDir, "brands"); }
  private file() { return path.join(this.dir(), "brands.json"); }
  list(): BrandKit[] { try { return JSON.parse(fs.readFileSync(this.file(), "utf8")) as BrandKit[]; } catch { return []; } }
  get(id: string): BrandKit | undefined { return this.list().find(b => b.id === id); }
  private write(all: BrandKit[]) { fs.mkdirSync(this.dir(), { recursive: true }); fs.writeFileSync(this.file(), JSON.stringify(all, null, 2)); return all; }

  /** Copies a picture/clip into the brand folder so the kit keeps working if the original is moved. */
  private keep(id: string, f?: string): string | undefined {
    if (!f) return undefined;
    if (!fs.existsSync(f)) throw new Error(`File not found: ${f}`);
    if (!COPYABLE.test(f)) throw new Error(`Use a picture (png/jpg/webp) or a clip (mp4/mov/webm): ${path.basename(f)}`);
    const d = path.join(this.dir(), id);
    if (path.resolve(f).startsWith(path.resolve(d))) return f;
    fs.mkdirSync(d, { recursive: true });
    const out = path.join(d, `${Date.now().toString(36)}_${path.basename(f)}`);
    fs.copyFileSync(f, out);
    return out;
  }

  save(kit: Partial<BrandKit> & { name: string }): BrandKit {
    if (!kit.name.trim()) throw new Error("Give the brand a name.");
    const all = this.list();
    const id = kit.id ?? randomUUID();
    const old = all.find(b => b.id === id);
    const b: BrandKit = {
      id, name: kit.name.trim(), handle: (kit.handle ?? old?.handle ?? "").trim(),
      logo: kit.logo === "" ? undefined : this.keep(id, kit.logo ?? old?.logo),
      logoPos: kit.logoPos ?? old?.logoPos ?? "tr", logoSize: Math.min(30, Math.max(5, Number(kit.logoSize ?? old?.logoSize ?? 12))),
      intro: kit.intro === "" ? undefined : this.keep(id, kit.intro ?? old?.intro),
      outro: kit.outro === "" ? undefined : this.keep(id, kit.outro ?? old?.outro),
      characters: (kit.characters ?? old?.characters ?? []).map(c => ({ name: c.name.trim(), dna: c.dna.trim(), refs: c.refs.map(r => this.keep(id, r)!).slice(0, 3) })).filter(c => c.name || c.dna),
      style: (kit.style ?? old?.style ?? "").trim(),
      lyricColor: /^#[0-9a-f]{6}$/i.test(kit.lyricColor ?? "") ? kit.lyricColor! : old?.lyricColor ?? "#FFFFFF",
      highlightColor: /^#[0-9a-f]{6}$/i.test(kit.highlightColor ?? "") ? kit.highlightColor! : old?.highlightColor ?? "#FFC83C",
      hashtags: (kit.hashtags ?? old?.hashtags ?? []).map(h => "#" + h.replace(/^#+/, "").replace(/\s+/g, "")).filter(h => h.length > 1).slice(0, 10),
      createdAt: old?.createdAt ?? Date.now(),
    };
    this.write(old ? all.map(x => (x.id === id ? b : x)) : [...all, b]);
    return b;
  }

  remove(id: string): BrandKit[] {
    fs.rmSync(path.join(this.dir(), id), { recursive: true, force: true });
    return this.write(this.list().filter(b => b.id !== id));
  }
}

/** True when the kit changes the finished video (logo or intro/outro). */
export const brandChangesVideo = (b?: BrandKit) => !!b && !!(b.logo || b.intro || b.outro);

/**
 * Logo on top of the whole video, intro clip before it, outro clip after it. Intro/outro are fitted
 * (with a blurred fill) to the video's size and frame rate, so any clip can be used for any shape.
 */
export async function brandFinish(input: string, out: string, b: BrandKit, o: { intro?: boolean; outro?: boolean; logo?: boolean; signal?: AbortSignal } = {}): Promise<string> {
  const v = await probe(input);
  const W = v.width, H = v.height, fps = v.fps || 30;
  const useIntro = o.intro !== false && b.intro && fs.existsSync(b.intro);
  const useOutro = o.outro !== false && b.outro && fs.existsSync(b.outro);
  const useLogo = o.logo !== false && b.logo && fs.existsSync(b.logo);
  if (!useIntro && !useOutro && !useLogo) { if (input !== out) fs.copyFileSync(input, out); return out; }
  const args: string[] = [];
  const parts: string[] = [];
  const fit = (i: number, label: string) =>
    `[${i}:v]split[${label}a][${label}b];[${label}a]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=20:2[${label}bg];` +
    `[${label}b]scale=${W}:${H}:force_original_aspect_ratio=decrease[${label}fg];[${label}bg][${label}fg]overlay=(W-w)/2:(H-h)/2,fps=${fps},setsar=1,format=yuv420p[${label}v]`;
  const audio = async (i: number, file: string, label: string) => {
    const m = await probe(file);
    if (m.hasAudio) return `[${i}:a]aformat=sample_rates=48000:channel_layouts=stereo[${label}a]`;
    return `anullsrc=r=48000:cl=stereo,atrim=0:${Math.max(0.1, m.duration || 3).toFixed(3)}[${label}a]`;
  };
  let n = 0;
  const seq: string[] = [];
  if (useIntro) { args.push("-i", b.intro!); parts.push(fit(n, "in"), await audio(n, b.intro!, "in")); seq.push("[inv][ina]"); n++; }
  args.push("-i", input);
  const main = n++;
  let mainV = `[${main}:v]fps=${fps},setsar=1,format=yuv420p[mv0]`;
  if (useLogo) {
    args.push("-i", b.logo!);
    const lw = Math.round((W * b.logoSize) / 100 / 2) * 2, m = Math.round(Math.min(W, H) * 0.035);
    const pos = { tl: `${m}:${m}`, tr: `W-w-${m}:${m}`, bl: `${m}:H-h-${m}`, br: `W-w-${m}:H-h-${m}` }[b.logoPos];
    mainV += `;[${n}:v]scale=${lw}:-2,format=rgba,colorchannelmixer=aa=0.9[logo];[mv0][logo]overlay=${pos}:format=auto,format=yuv420p[mv]`;
    n++;
  } else mainV = mainV.replace("[mv0]", "[mv]");
  parts.push(mainV, v.hasAudio ? `[${main}:a]aformat=sample_rates=48000:channel_layouts=stereo[ma]` : `anullsrc=r=48000:cl=stereo,atrim=0:${v.duration.toFixed(3)}[ma]`);
  seq.push("[mv][ma]");
  if (useOutro) { args.push("-i", b.outro!); parts.push(fit(n, "out"), await audio(n, b.outro!, "out")); seq.push("[outv][outa]"); n++; }
  const graph = [...parts, `${seq.join("")}concat=n=${seq.length}:v=1:a=1[v][a]`].join(";");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tmp = out.replace(/(\.\w+)$/, ".part$1");
  await ffmpeg([...args, "-filter_complex", graph, "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", tmp], { signal: o.signal });
  fs.renameSync(tmp, out);
  return out;
}
