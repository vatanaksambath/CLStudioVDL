// Image -> video clip providers: Kling (official API), Gemini Omni (Gemini API), Flow (user's own account), Ken Burns (free).
import fs from "node:fs";
import path from "node:path";
import { createHmac } from "node:crypto";
import { gemini } from "../gemini";
import { ffmpeg } from "./ffmpeg";
import { HD, facts, stillInput } from "../editor/media";
import type { Aspect, VideoProviderId } from "../../shared/music";

export interface AnimateJob {
  /** "" = Flow makes the clip from the words alone. */
  image: string; prompt: string; seconds: number; aspect: Aspect; out: string; signal?: AbortSignal; log?: (m: string) => void;
  sing?: boolean;                                   // the character sings to camera (mouth movement allowed)
  onMeta?: (m: { videoId?: string }) => void;       // Kling's id of the made video (needed for lip-sync)
}
export interface LipSyncJob { videoId: string; audio: string; out: string; signal?: AbortSignal; log?: (m: string) => void }
export interface VideoProvider { id: VideoProviderId; animate(job: AnimateJob): Promise<string> }

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((res, rej) => {
  const t = setTimeout(res, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); rej(new Error("cancelled")); }, { once: true });
});

async function downloadTo(url: string, out: string, signal?: AbortSignal, f: typeof fetch = fetch): Promise<string> {
  const r = await f(url, { signal });
  if (!r.ok) throw new Error(`Download failed: HTTP ${r.status}`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
  return out;
}

// ---------------- Kling (official API: api-singapore.klingai.com, JWT from Access Key + Secret Key) ----------------
const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

export function klingJwt(accessKey: string, secretKey: string, now = Math.floor(Date.now() / 1000)): string {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64url(JSON.stringify({ iss: accessKey, exp: now + 1800, nbf: now - 5 }));
  const sig = b64url(createHmac("sha256", secretKey).update(`${header}.${payload}`).digest());
  return `${header}.${payload}.${sig}`;
}

export class KlingProvider implements VideoProvider {
  id = "kling" as const;
  constructor(private o: { accessKey: string; secretKey: string; baseUrl: string; model: string; mode: "std" | "pro"; fetchImpl?: typeof fetch; pollMs?: number }) {}

  private async call(method: "GET" | "POST", p: string, body?: object, signal?: AbortSignal) {
    const f = this.o.fetchImpl ?? fetch;
    const r = await f(`${this.o.baseUrl.replace(/\/$/, "")}${p}`, {
      method, signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${klingJwt(this.o.accessKey, this.o.secretKey)}` },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({})) as { code?: number; message?: string; data?: Record<string, unknown> };
    if (!r.ok || (j.code !== undefined && j.code !== 0)) throw new Error(`Kling: ${j.message ?? `HTTP ${r.status}`} (code ${j.code ?? r.status})`);
    return j.data ?? {};
  }

  /** Key check: lists one recent image-to-video task. */
  async check(): Promise<void> {
    if (!this.o.accessKey || !this.o.secretKey) throw new Error("Kling keys are not set.");
    await this.call("GET", "/v1/videos/image2video?pageNum=1&pageSize=1");
  }

  async animate(job: AnimateJob): Promise<string> {
    if (!this.o.accessKey || !this.o.secretKey) throw new Error("Add your Kling Access Key and Secret Key in Settings.");
    const created = await this.call("POST", "/v1/videos/image2video", {
      model_name: this.o.model,
      mode: this.o.mode,
      duration: job.seconds >= 8 ? "10" : "5",
      image: fs.readFileSync(job.image).toString("base64"),
      prompt: job.prompt.slice(0, 2400),
      negative_prompt: `text, subtitles, watermark, logo, distorted face, extra fingers, morphing, flicker${job.sing ? ", closed mouth, frozen face" : ", talking, singing"}`,
      cfg_scale: 0.5,
    }, job.signal);
    const id = String(created.task_id ?? "");
    if (!id) throw new Error("Kling did not return a task id.");
    job.log?.(`Kling task ${id} started`);
    const deadline = Date.now() + 20 * 60_000;
    while (Date.now() < deadline) {
      await sleep(this.o.pollMs ?? 8000, job.signal);
      const d = await this.call("GET", `/v1/videos/image2video/${id}`, undefined, job.signal) as {
        task_status?: string; task_status_msg?: string; task_result?: { videos?: { id?: string; url: string }[] };
      };
      if (d.task_status === "succeed") {
        const v = d.task_result?.videos?.[0];
        if (!v?.url) throw new Error("Kling finished without a video URL.");
        job.onMeta?.({ videoId: v.id });
        return downloadTo(v.url, job.out, job.signal, this.o.fetchImpl);
      }
      if (d.task_status === "failed") throw new Error(`Kling failed: ${d.task_status_msg ?? "unknown reason"}`);
    }
    throw new Error("Kling took longer than 20 minutes.");
  }

  /**
   * Lip-sync: Kling re-animates the mouth of a video it made (by video id) to match an audio file.
   * Endpoint and fields follow Kling's lip-sync API as documented when this was written
   * (POST /v1/videos/lip-sync, input.mode "audio2video", audio_type "file"); not checked against a live account.
   * The audio must not be longer than the video. Works only on videos made by Kling (it needs the video id).
   */
  async lipSync(job: LipSyncJob): Promise<string> {
    if (!this.o.accessKey || !this.o.secretKey) throw new Error("Add your Kling Access Key and Secret Key in Settings.");
    const created = await this.call("POST", LIPSYNC_PATH, {
      input: { video_id: job.videoId, mode: "audio2video", audio_type: "file", audio_file: fs.readFileSync(job.audio).toString("base64") },
    }, job.signal);
    const id = String(created.task_id ?? "");
    if (!id) throw new Error("Kling lip-sync did not return a task id.");
    job.log?.(`Kling lip-sync task ${id} started`);
    const deadline = Date.now() + 20 * 60_000;
    while (Date.now() < deadline) {
      await sleep(this.o.pollMs ?? 8000, job.signal);
      const d = await this.call("GET", `${LIPSYNC_PATH}/${id}`, undefined, job.signal) as {
        task_status?: string; task_status_msg?: string; task_result?: { videos?: { url: string }[] };
      };
      if (d.task_status === "succeed") {
        const url = d.task_result?.videos?.[0]?.url;
        if (!url) throw new Error("Kling lip-sync finished without a video URL.");
        return downloadTo(url, job.out, job.signal, this.o.fetchImpl);
      }
      if (d.task_status === "failed") throw new Error(`Kling lip-sync failed: ${d.task_status_msg ?? "unknown reason"}`);
    }
    throw new Error("Kling lip-sync took longer than 20 minutes.");
  }
}

export const LIPSYNC_PATH = "/v1/videos/lip-sync";

// ---------------- Gemini Omni (Gemini API) ----------------
/** Omni makes 3 to 15 whole seconds. */
export const omniSeconds = (s: number) => Math.min(15, Math.max(3, Math.round(s)));
export class OmniProvider implements VideoProvider {
  id = "veo" as const;                              // the name in saved settings: Omni took the place of Veo on the Gemini API in 2026
  constructor(private o: { apiKey: string; model: string; waitMs?: number }) {}
  async animate(job: AnimateJob): Promise<string> {
    if (!this.o.apiKey) throw new Error("Add your Gemini API key in Settings (videos need a key with billing).");
    const g = gemini(this.o.apiKey), wait = this.o.waitMs ?? 5000;
    let r;
    try {
      r = await g.interactions.create({
        model: this.o.model,
        input: [
          { type: "image", data: fs.readFileSync(job.image).toString("base64"), mime_type: /\.png$/i.test(job.image) ? "image/png" : /\.webp$/i.test(job.image) ? "image/webp" : "image/jpeg" },
          { type: "text", text: `${job.prompt}\nThe picture is the first frame. A single unbroken scene, continuous camera, no scene cuts.` },
        ],
        response_format: { type: "video", aspect_ratio: job.aspect === "16:9" ? "16:9" : "9:16", duration: `${omniSeconds(job.seconds)}s`, delivery: "uri" },
        generation_config: { video_config: { task: "image_to_video" } },
      }, { retries: { strategy: "none" }, signal: job.signal });          // every request is paid: never sent twice by itself
      for (const end = Date.now() + 15 * 60_000; ["in_progress", "queued"].includes(r.status) && Date.now() < end;) { await sleep(wait, job.signal); r = await g.interactions.get(r.id, undefined, { signal: job.signal }); }
    } catch (e) { throw job.signal?.aborted ? new Error("cancelled") : omniError(e, this.o.model); }
    const video = r.output_video, said = [...(r.errors ?? []).map(e => e.message), ...(r.steps ?? []).map(s => (s.type === "model_output" ? s.error?.message : undefined)), r.output_text].find(Boolean);
    if (!video?.uri && !video?.data) throw new Error(`Gemini Omni made no video: ${said ? said.slice(0, 200) : `status "${r.status}"`}. Change the motion prompt and try again.`);
    fs.mkdirSync(path.dirname(job.out), { recursive: true });
    if (video.data) { fs.writeFileSync(job.out, Buffer.from(video.data, "base64")); return job.out; }
    for (let n = 0; ; n++) {                        // the video is paid for: a network problem while loading it must not lose it
      try { await g.files.download({ file: video.uri!, downloadPath: job.out }); return job.out; }
      catch (e) { if (n >= 11 || job.signal?.aborted) throw new Error(`The video is ready at Google but could not be loaded: ${String((e as Error).message ?? e).slice(0, 160)}`); await sleep(wait, job.signal); }
    }
  }
}
function omniError(e: unknown, model: string): Error {
  const m = String((e as Error).message ?? e), s = Number((e as { status?: number; statusCode?: number }).status ?? (e as { statusCode?: number }).statusCode ?? 0);
  if (s === 404) return new Error(`Google does not know the video model "${model}". Check its name in Settings → Music video.`);
  if (s === 401 || s === 403) return new Error("Gemini did not accept the key for videos. Videos need a key with billing (aistudio.google.com).");
  if (s === 429) return new Error("The video limit of your Gemini key is used up for now, or the key has no billing.");
  return new Error(`Gemini Omni: ${m.slice(0, 240)}`);
}

// ---------------- Flow (the user's own Google account, in the user's own browser) ----------------
export interface FlowLike {
  generate(prompt: string, opts: { imagePath?: string; aspect?: string; seconds?: number; signal: AbortSignal }): Promise<string>;
  download(url: string, dest: string): Promise<string>;
}
export class FlowProvider implements VideoProvider {
  id = "flow" as const;
  constructor(private driver: FlowLike) {}
  async animate(job: AnimateJob): Promise<string> {
    const url = await this.driver.generate(job.prompt, { imagePath: job.image || undefined, aspect: job.aspect, seconds: Math.round(job.seconds), signal: job.signal ?? new AbortController().signal });
    return this.driver.download(url, job.out);
  }
}

// ---------------- Ken Burns (free, offline): slow zoom/pan over the still picture ----------------
export function kenBurnsFilter(w: number, h: number, fps: number, frames: number, variant: number): string {
  const zoomIn = variant % 2 === 0;
  const z = zoomIn ? `min(1.0+0.12*on/${frames},1.12)` : `max(1.12-0.12*on/${frames},1.0)`;
  const pans = [
    ["iw/2-(iw/zoom/2)", "ih/2-(ih/zoom/2)"],
    [`(iw-iw/zoom)*on/${frames}`, "ih/2-(ih/zoom/2)"],
    [`(iw-iw/zoom)*(1-on/${frames})`, "ih/2-(ih/zoom/2)"],
    ["iw/2-(iw/zoom/2)", `(ih-ih/zoom)*on/${frames}`],
  ][variant % 4];
  // upscale first so the zoom is smooth, then zoompan outputs the final size
  return `scale=${w * 2}:${h * 2}:force_original_aspect_ratio=increase:out_color_matrix=bt709:out_range=tv,setsar=1,format=yuv420p,${HD},crop=${w * 2}:${h * 2},` +
    `zoompan=z='${z}':x='${pans[0]}':y='${pans[1]}':d=${frames}:s=${w}x${h}:fps=${fps},setsar=1,${HD}`;
}

export class KenBurnsProvider implements VideoProvider {
  id = "kenburns" as const;
  private n = 0;
  async animate(job: AnimateJob): Promise<string> {
    const [w, h] = job.aspect === "16:9" ? [1280, 720] : job.aspect === "1:1" ? [1080, 1080] : [720, 1280];
    const fps = 30, frames = Math.round(job.seconds * fps);
    fs.mkdirSync(path.dirname(job.out), { recursive: true });
    await ffmpeg([...stillInput(job.image, await facts(job.image), fps, job.seconds + 0.5), "-vf", kenBurnsFilter(w, h, fps, frames, this.n++), "-frames:v", String(frames),
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", job.out], { signal: job.signal });
    return job.out;
  }
}

export function estimateCost(provider: VideoProviderId, scenes: number, seconds: number, mode: "std" | "pro"): string {
  switch (provider) {
    case "kling": return `${scenes} Kling clips × ${seconds >= 8 ? 10 : 5} s (${mode}). Check the price per clip on your Kling API plan.`;
    case "veo": return `${scenes} Gemini Omni clips × ${omniSeconds(seconds)} s = ${scenes * omniSeconds(seconds)} s of video, billed by Google on your Gemini key.`;
    case "flow": return `${scenes} generations from your own Flow credits (no API bill).`;
    default: return "Free: slow zoom over the pictures, no AI video.";
  }
}
