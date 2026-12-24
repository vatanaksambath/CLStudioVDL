// Lip-sync for ANY clip (Google Flow / Veo, your own clips), through fal.ai with the user's own fal key.
// Model: Sync Labs lipsync on fal ("fal-ai/sync-lipsync/v2" by default, changeable in Settings).
// fal queue API: POST https://queue.fal.run/<model> -> { request_id, status_url, response_url },
// poll status_url until COMPLETED, then GET response_url -> { video: { url } }.
// Files go inline as base64 data URIs (fal accepts data URIs for file inputs), so nothing has to be hosted.
// Written from fal's public docs and tested against a mock server, not yet against a live fal account.
import fs from "node:fs";
import path from "node:path";
import { ffmpeg } from "./ffmpeg";
import { facts, firstSteps, hdEnd, hdScale } from "../editor/media";

export interface AnyLipSyncJob { video: string; audio: string; out: string; signal?: AbortSignal; log?: (m: string) => void }

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((res, rej) => {
  const t = setTimeout(res, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); rej(new Error("cancelled")); }, { once: true });
});

const dataUri = (file: string, mime: string) => `data:${mime};base64,${fs.readFileSync(file).toString("base64")}`;

/** A small copy of the clip for upload: short side 720 px, no sound, H.264. Keeps the request a few MB. */
export async function smallClip(src: string, out: string, seconds: number, signal?: AbortSignal): Promise<string> {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const know = await facts(src);
  await ffmpeg(["-i", src, "-t", seconds.toFixed(3), "-an", "-vf", [...firstSteps(know, 1280, 1280), `scale='if(gt(iw,ih),-2,720)':'if(gt(iw,ih),720,-2)'${hdScale(know)}`, "fps=30", hdEnd()].join(","),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out], { signal });
  return out;
}

export class FalLipSync {
  constructor(private o: { apiKey: string; model: string; baseUrl?: string; fetchImpl?: typeof fetch; pollMs?: number }) {}

  private async req(url: string, init: RequestInit & { signal?: AbortSignal }): Promise<Record<string, unknown>> {
    const f = this.o.fetchImpl ?? fetch;
    const r = await f(url, { ...init, headers: { authorization: `Key ${this.o.apiKey}`, "content-type": "application/json", ...(init.headers ?? {}) } });
    const j = await r.json().catch(() => ({})) as Record<string, unknown>;
    if (!r.ok) {
      const d = j.detail;
      const msg = typeof d === "string" ? d : Array.isArray(d) ? d.map(x => (x as { msg?: string }).msg ?? JSON.stringify(x)).join("; ") : (j.error as string) ?? `HTTP ${r.status}`;
      throw new Error(`fal lip-sync: ${msg}${r.status === 401 || r.status === 403 ? " (check your fal API key in Settings)" : ""}`);
    }
    return j;
  }

  async lipSync(job: AnyLipSyncJob): Promise<string> {
    if (!this.o.apiKey) throw new Error("Lip-sync for Flow / Veo clips uses fal.ai: add your fal API key in Settings → Connections.");
    const base = (this.o.baseUrl ?? "https://queue.fal.run").replace(/\/$/, "");
    const created = await this.req(`${base}/${this.o.model}`, {
      method: "POST", signal: job.signal,
      body: JSON.stringify({ video_url: dataUri(job.video, "video/mp4"), audio_url: dataUri(job.audio, "audio/mpeg"), sync_mode: "cut_off" }),
    });
    const id = String(created.request_id ?? "");
    const statusUrl = String(created.status_url ?? (id ? `${base}/${this.o.model}/requests/${id}/status` : ""));
    const responseUrl = String(created.response_url ?? (id ? `${base}/${this.o.model}/requests/${id}` : ""));
    if (!id || !statusUrl) throw new Error("fal lip-sync did not return a request id.");
    job.log?.(`fal lip-sync request ${id} started`);
    const deadline = Date.now() + 20 * 60_000;
    while (Date.now() < deadline) {
      await sleep(this.o.pollMs ?? 5000, job.signal);
      const st = await this.req(statusUrl, { method: "GET", signal: job.signal });
      const status = String(st.status ?? "");
      if (status === "COMPLETED") {
        const res = await this.req(responseUrl, { method: "GET", signal: job.signal });
        const url = (res.video as { url?: string } | undefined)?.url;
        if (!url) throw new Error("fal lip-sync finished without a video.");
        const f = this.o.fetchImpl ?? fetch;
        const r = await f(url, { signal: job.signal });
        if (!r.ok) throw new Error(`Lip-sync download failed: HTTP ${r.status}`);
        fs.mkdirSync(path.dirname(job.out), { recursive: true });
        fs.writeFileSync(job.out, Buffer.from(await r.arrayBuffer()));
        return job.out;
      }
      if (status && !["IN_QUEUE", "IN_PROGRESS"].includes(status)) throw new Error(`fal lip-sync: ${status}`);
    }
    throw new Error("fal lip-sync took longer than 20 minutes.");
  }

  /** Cheap key check: the status of a request id that does not exist answers 401/403 for a bad key, 404/422 for a good one. */
  async check(): Promise<boolean> {
    const f = this.o.fetchImpl ?? fetch;
    const base = (this.o.baseUrl ?? "https://queue.fal.run").replace(/\/$/, "");
    const r = await f(`${base}/${this.o.model}/requests/00000000-0000-0000-0000-000000000000/status`, { headers: { authorization: `Key ${this.o.apiKey}` } });
    if (r.status === 401 || r.status === 403) throw new Error("fal rejected the key.");
    return true;
  }
}
