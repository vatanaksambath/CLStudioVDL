// The models of the speech engine: files the app downloads once, when they are needed. After that everything works without internet.
// They come from the releases of the engine on GitHub (k2-fsa/sherpa-onnx); the check sums are the ones published there.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ModelInfo, SpeechModelId } from "../../shared/dub";
import { oneLink } from "../studio/download";
import { StudioError } from "../studio/http";
import type { SpeechProcess } from "./client";

const HOME = "https://github.com/k2-fsa/sherpa-onnx/releases/download";
interface Model extends Omit<ModelInfo, "ready"> { url: string; sha256: string; files: string[]; disk: number }
const whisper = (name: string) => [`${name}-encoder.int8.onnx`, `${name}-decoder.int8.onnx`, `${name}-tokens.txt`];
export const MODELS: Model[] = [
  { id: "tiny", use: "listen", name: "Tiny", hint: "very fast, makes more mistakes", mb: 116, disk: 104, url: "asr-models/sherpa-onnx-whisper-tiny.tar.bz2", sha256: "c46116994e539aa165266d96b325252728429c12535eb9d8b6a2b10f129e66b1", files: whisper("tiny") },
  { id: "base", use: "listen", name: "Base", hint: "balanced, good for most videos", mb: 208, disk: 161, url: "asr-models/sherpa-onnx-whisper-base.tar.bz2", sha256: "911b2083efd7c0dca2ac3b358b75222660dc09fb716d64fbfc417ba6c99ff3de", files: whisper("base") },
  { id: "turbo", use: "listen", name: "Large turbo", hint: "best, slower, needs 8 GB memory", mb: 564, disk: 1037, url: "asr-models/sherpa-onnx-whisper-turbo.tar.bz2", sha256: "b11acbbcd660b44a8e0df33724feb5aaa709cf65668f2823d59f656312544f22", files: whisper("turbo") },
  { id: "omni", use: "listen", name: "Khmer and 1,600 languages", hint: "for Khmer, Lao, Burmese and small languages; no full stops", mb: 292, disk: 366, url: "asr-models/sherpa-onnx-omnilingual-asr-1600-languages-300M-ctc-v2-int8-2026-02-05.tar.bz2", sha256: "951b32409aade32bd525310bb39e9666773ba3fc611a39e817f620936d76c631", files: ["model.int8.onnx", "tokens.txt"] },
  { id: "speakers", use: "who", name: "Speaker finder", hint: "finds out who speaks", mb: 28, disk: 28, url: "speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx", sha256: "53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b", files: ["3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx"] },
  { id: "music", use: "music", name: "Voice remover", hint: "takes the voices out and keeps the music", mb: 49, disk: 53, url: "source-separation-models/sherpa-onnx-spleeter-2stems-int8.tar.bz2", sha256: "c5dc8edfa08cc9a6d82670fcca15cfe671e446385e1a28c9da8c1816d238ea17", files: ["vocals.int8.onnx", "accompaniment.int8.onnx"] },
  { id: "voices", use: "voices", name: "Free voices", hint: "10 voices in 31 languages (not Khmer)", mb: 129, disk: 146, url: "tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2", sha256: "82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427", files: ["duration_predictor.int8.onnx", "text_encoder.int8.onnx", "vector_estimator.int8.onnx", "vocoder.int8.onnx", "tts.json", "unicode_indexer.bin", "voice.bin"] },
];
export const model = (id: SpeechModelId): Model => { const m = MODELS.find(x => x.id === id); if (!m) throw new Error(`Unknown model: ${id}`); return m; };

/** Check sum of a big file, without reading it into memory. */
export const sha256 = (file: string, signal?: AbortSignal) => new Promise<string>((ok, bad) => { const h = crypto.createHash("sha256"), s = fs.createReadStream(file, { highWaterMark: 1 << 20, signal }); s.on("data", d => h.update(d)); s.on("error", bad); s.on("end", () => ok(h.digest("hex"))); });

export interface GetOpts { signal?: AbortSignal; onProgress?: (share: number, what: "download" | "unpack") => void }
export class SpeechModels {
  private busy = new Map<SpeechModelId, Promise<string>>();
  /** `dir` = folder of all models. `o.home` and `o.sums` are for tests: another address with small files. */
  constructor(private dir: string, private engine: SpeechProcess, private o: { home?: string; sums?: Record<string, string>; log?: (m: string) => void } = {}) {}

  folder(id: SpeechModelId): string { return path.join(this.dir, id); }
  file(id: SpeechModelId, name: string): string { return path.join(this.folder(id), name); }
  /** A model counts only when its last step was finished ("ready.json" is written at the very end) and all files are still there. */
  ready(id: SpeechModelId): boolean {
    try { const r = JSON.parse(fs.readFileSync(this.file(id, "ready.json"), "utf8")) as { url: string; sizes: Record<string, number> }; return r.url === model(id).url && model(id).files.every(f => fs.statSync(this.file(id, f)).size === r.sizes[f]); } catch { return false; }
  }
  list(): ModelInfo[] { return MODELS.map(({ id, use, name, hint, mb }) => ({ id, use, name, hint, mb, ready: this.ready(id) })); }
  remove(id: SpeechModelId): void { if (this.busy.has(id)) throw new Error("This download is still running. Stop it first."); this.engine.end(); fs.rmSync(this.folder(id), { recursive: true, force: true }); }

  /** Downloads and unpacks a model if it is not there yet. Returns its folder. An unfinished download goes on where it stopped. */
  get(id: SpeechModelId, o: GetOpts = {}): Promise<string> {
    if (this.ready(id)) return Promise.resolve(this.folder(id));
    const running = this.busy.get(id);
    if (running) return running;
    const p = this.fetch(id, o).finally(() => this.busy.delete(id));
    this.busy.set(id, p);
    return p;
  }

  private async fetch(id: SpeechModelId, o: GetOpts): Promise<string> {
    const m = model(id), dir = this.folder(id), name = m.url.split("/").pop()!, part = path.join(this.dir, `${name}.part`), url = `${this.o.home ?? HOME}/${m.url}`, sum = this.o.sums?.[id] ?? m.sha256;
    fs.mkdirSync(this.dir, { recursive: true });
    try { const s = fs.statfsSync(this.dir); if (s.bavail * s.bsize < (m.mb + m.disk + 300) * 1e6) throw new StudioError("disk_full", `Not enough free space: "${m.name}" needs ${m.mb + m.disk} MB for a moment.`, { hint: "Free some space on the drive with your user folder." }); } catch (e) { if (e instanceof StudioError) throw e; }
    this.o.log?.(`Getting "${m.name}" (${m.mb} MB, only once)…`);
    try { await oneLink(url, {}, part, { signal: o.signal, tries: 5, onProgress: (d, t) => o.onProgress?.(d / (t || m.mb * 1e6), "download") }); }
    catch (e) {
      if (o.signal?.aborted) throw new Error("cancelled");
      const c = e instanceof StudioError ? e.code : "";
      throw c === "disk_full" ? e : new Error(`"${m.name}" could not be downloaded: ${(e as Error).message} Check your internet connection and try again; it goes on where it stopped.`);
    }
    if ((await sha256(part, o.signal)) !== sum) { fs.rmSync(part, { force: true }); throw new Error(`The download of "${m.name}" is damaged. Please try again.`); }
    // unpack into a new folder, and use it only when everything is there
    const fresh = `${dir}.new`;
    fs.rmSync(fresh, { recursive: true, force: true }); fs.mkdirSync(fresh, { recursive: true });
    if (/\.tar\.bz2$/.test(name)) {
      const got = await this.engine.run("unpack", { archive: part, dir: fresh, files: m.files }, { signal: o.signal, onProgress: x => o.onProgress?.(x, "unpack") });
      const miss = m.files.filter(f => !got.includes(f));
      if (miss.length) throw new Error(`The download of "${m.name}" has no ${miss[0]}. Please try again.`);
      fs.rmSync(part, { force: true });
    } else fs.renameSync(part, path.join(fresh, m.files[0]));
    fs.writeFileSync(path.join(fresh, "ready.json"), JSON.stringify({ url: m.url, sizes: Object.fromEntries(m.files.map(f => [f, fs.statSync(path.join(fresh, f)).size])) }));
    fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(fresh, dir);
    this.o.log?.(`"${m.name}" is ready.`);
    return dir;
  }
}
