// Downloads one video file: continues after a broken connection, checks that it really is a complete video, and never leaves a half file behind.
import fs from "node:fs";
import path from "node:path";
import { probe } from "../editor/media";
import type { MediaItem } from "../../shared/editor";
import { StudioError, backoffMs, retryAfterSeconds, sleep } from "./http";
import type { MediaLink } from "./adapters/types";

export interface DownloadOptions {
  fetchImpl?: typeof fetch; signal?: AbortSignal; wait?: typeof sleep;
  onPause?: () => void; onProgress?: (done: number, total: number | null) => void;
  maxBytes?: number;             // default 2 GB
  tries?: number;                // per link
}
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

function checkSpace(dir: string, need: number) {
  let free = Infinity;
  try { const s = fs.statfsSync(dir); free = s.bavail * s.bsize; } catch { return; }
  if (free < need + 200_000_000) throw new StudioError("disk_full", `Not enough free space: the video needs ${Math.ceil(need / 1e6)} MB.`, { hint: "Free some space or choose another folder in Settings, then press Retry.", retryable: true });
}

/** Seconds. A longer pause is not waited for. */
const SHORT = 60;
/** Saves what is behind a link in `part`. A broken connection goes on where it stopped (also after a restart of the app, when the unfinished file is still there). */
export async function oneLink(url: string, headers: Record<string, string>, part: string, o: DownloadOptions): Promise<void> {
  const doFetch = o.fetchImpl ?? fetch, wait = o.wait ?? sleep, tries = o.tries ?? 3, max = o.maxBytes ?? 2_000_000_000;
  let paused = 0;
  for (let n = 1; ; n++) {
    let err: StudioError;
    try {
      let have = fs.existsSync(part) ? fs.statSync(part).size : 0;
      const stall = new AbortController();
      let timer = setTimeout(() => stall.abort(), 45_000);
      const alive = () => { clearTimeout(timer); timer = setTimeout(() => stall.abort(), 45_000); };      // no data for 45 s = broken connection
      try {
        const r = await doFetch(url, { headers: { "User-Agent": UA, Accept: "*/*", ...headers, ...(have ? { Range: `bytes=${have}-` } : {}) }, signal: o.signal ? AbortSignal.any([o.signal, stall.signal]) : stall.signal });
        if (r.status === 416 && have) { fs.rmSync(part, { force: true }); throw new StudioError("network", "The connection broke. Starting this file again."); }
        if (r.status === 403 || r.status === 410 || r.status === 404) throw new StudioError("no_media_link", `The link to the file does not work any more (${r.status}).`, { retryable: true });
        if (r.status === 429) { const s = retryAfterSeconds(r.headers.get("retry-after")) ?? 5; throw new StudioError("rate_limited", s > 90 ? `The site wants a pause of ${Math.ceil(s / 60)} minutes.` : "The site wants a short pause.", { retryAfter: s, hint: "Press Retry a little later." }); }
        if (!r.ok) throw new StudioError("server", `The file server answered ${r.status}.`);
        const type = r.headers.get("content-type") ?? "";
        if (/^(text\/|application\/json)/.test(type)) throw new StudioError("no_media_link", "The link leads to a web page, not to a video file.", { retryable: true });
        if (have && r.status !== 206) { fs.rmSync(part, { force: true }); have = 0; }           // the server cannot continue: from the start
        const len = Number(r.headers.get("content-length")) || 0, total = len ? have + len : null;
        if (total && total > max) throw new StudioError("too_large", `The video is too big (${Math.round(total / 1e6)} MB).`, { retryable: false });
        if (len) checkSpace(path.dirname(part), len);
        if (!r.body) throw new StudioError("network", "The file server sent nothing.");
        const fd = fs.openSync(part, have ? "a" : "w");
        try {
          for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
            alive();
            fs.writeSync(fd, chunk);
            have += chunk.length;
            if (have > max) throw new StudioError("too_large", "The video is too big.", { retryable: false });
            o.onProgress?.(have, total);
          }
        } finally { fs.closeSync(fd); }
        if (total !== null && have < total) throw new StudioError("network", "The connection broke before the end.");
        return;
      } finally { clearTimeout(timer); }
    } catch (e) {
      if (o.signal?.aborted) throw new StudioError("cancelled", "Stopped.");
      if (e instanceof StudioError) err = e;
      else if (/ENOSPC/.test(String((e as { code?: string }).code ?? e))) throw new StudioError("disk_full", "The disk is full.", { hint: "Free some space or choose another folder in Settings, then press Retry.", retryable: true });
      else err = new StudioError("network", "The connection broke.");
    }
    if (err.code === "rate_limited") {          // the site wants a pause: that is no failed try. All pauses together: two and a half minutes at most
      const s = Math.max(1, err.o.retryAfter ?? 5);
      if (s > SHORT || paused + s > 150) throw err;
      paused += s; n--; o.onPause?.();
      await wait(s * 1000, o.signal);
      continue;
    }
    if (n >= tries || !["network", "server", "timeout"].includes(err.code)) throw err;
    await wait(backoffMs(n), o.signal);
  }
}

/** Saves the video as `out` (.mp4). Tries every link; the result is a checked, readable video. */
export async function downloadVideo(link: MediaLink, out: string, o: DownloadOptions = {}): Promise<MediaItem> {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const part = `${out}.part`;
  let last: StudioError | null = null;
  for (const url of [link.url, ...(link.more ?? [])].slice(0, 6)) {
    fs.rmSync(part, { force: true });
    try {
      await oneLink(url, link.headers ?? {}, part, o);
      if (fs.statSync(part).size < 2000) throw new StudioError("corrupt_file", "The file is empty.");
      const m = await probe(part).catch(() => null);
      if (!m || m.kind !== "video" || m.duration < 0.5 || !m.width) throw new StudioError("corrupt_file", "The downloaded file is not a readable video.", { hint: "Press Retry. If it happens again, ask the owner for the file and use \"Attach file\"." });
      fs.renameSync(part, out);
      return { ...m, path: out, name: path.basename(out) };
    } catch (e) {
      fs.rmSync(part, { force: true });
      if (e instanceof StudioError && (["cancelled", "disk_full", "too_large"].includes(e.code) || (e.code === "rate_limited" && (e.o.retryAfter ?? 0) <= SHORT))) throw e;          // a long pause: another link may work at once; a short one: better wait than take a blurry copy
      last = e instanceof StudioError ? e : new StudioError("network", (e as Error).message);
    }
  }
  throw last ?? new StudioError("no_media_link", "There is no link to the file.");
}
