// Download and clip jobs: several downloads at once, one render at a time, progress per video, stop, and "retry only what failed".
// Jobs are saved, so the list is still there after a restart; work that was cut off can be continued with Retry.
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { jobStatus, summarize, type RepurposeOptions, type SourceVideo, type StudioClip, type StudioJob, type StudioJobItem, type StudioJobType } from "../../shared/studio";
import { StudioError, errorInfo } from "./http";
import { readJson, writeJson } from "./library";

/** At most `size` tasks at the same time, in the order they came. */
export class Slots {
  private busy = 0;
  private line: (() => void)[] = [];
  constructor(private size: () => number) {}
  async run<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    while (this.busy >= Math.max(1, this.size())) {
      await new Promise<void>((resolve, reject) => {
        const stop = () => { this.line = this.line.filter(x => x !== go); reject(new StudioError("cancelled", "Stopped.")); };
        const go = () => { signal?.removeEventListener("abort", stop); resolve(); };
        if (signal?.aborted) return stop();
        signal?.addEventListener("abort", stop, { once: true });
        this.line.push(go);
      });
    }
    if (signal?.aborted) throw new StudioError("cancelled", "Stopped.");
    this.busy++;
    try { return await fn(); } finally { this.busy--; this.line.shift()?.(); }
  }
}

export interface ItemContext { job: StudioJob; item: StudioJobItem; index: number; signal: AbortSignal; stage(name: string, pct: number): void; save(): void }
export interface JobWork {
  /** Makes sure the video file is on this computer. Returns its paths inside the Studio folder. */
  download(source: SourceVideo, x: ItemContext): Promise<{ source_file: string; metadata_file: string | null }>;
  /** Plans the clips when the item has none yet, then renders every clip that is not ready. */
  repurpose(source: SourceVideo, options: RepurposeOptions, x: ItemContext): Promise<void>;
}
export interface JobDeps {
  dir: string;                                                  // <data>/studio/jobs
  work: JobWork;
  source(id: string): SourceVideo;
  requireRights(id: string): SourceVideo;
  /** Why there is no way to the file of this video (its platform gives none, nobody has added it); null = there is one. */
  noFile(v: SourceVideo): StudioError | null;
  downloadsAtOnce(): number;
  changed(job: StudioJob): void;
  log(msg: string, level?: "info" | "warn" | "error"): void;
}

const now = () => new Date().toISOString();
/** Sorts by time, like "job_MJ3K9Q2A7F". */
const newId = () => `job_${Date.now().toString(36)}${randomBytes(2).toString("hex")}`.toUpperCase().replace("JOB_", "job_");

export class JobManager {
  private jobs = new Map<string, StudioJob>();
  private running = new Map<string, AbortController>();
  private done = new Map<string, Promise<void>>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private downloads: Slots;
  private renders = new Slots(() => 1);                         // ffmpeg already uses every processor core
  constructor(private d: JobDeps) {
    this.downloads = new Slots(() => d.downloadsAtOnce());
    let files: string[] = [];
    try { files = fs.readdirSync(d.dir).filter(f => /^job_\w+\.json$/.test(f)); } catch { /* first start */ }
    for (const f of files) {
      const j = readJson<StudioJob | null>(path.join(d.dir, f), null);
      if (!j?.job_id) continue;
      let cut = false;
      for (const i of j.items) if (["queued", "downloading", "repurposing"].includes(i.status)) {
        cut = true;
        i.status = "failed"; i.stage = "interrupted"; i.error = { code: "interrupted", message: "The app was closed before this was done.", hint: "Press Retry to go on. Finished videos and clips are kept.", retryable: true };
        for (const c of i.clips) if (c.status === "rendering") { c.status = "planned"; c.progress_pct = 0; }
      }
      if (cut) { j.summary = summarize(j.items); j.status = jobStatus(j.items); writeJson(path.join(d.dir, f), j); }
      this.jobs.set(j.job_id, j);
    }
  }

  list(): StudioJob[] { return [...this.jobs.values()].sort((a, b) => b.created_at.localeCompare(a.created_at)); }
  get(id: string): StudioJob { const j = this.jobs.get(id); if (!j) throw new StudioError("not_found", `There is no job "${id}".`, { retryable: false }); return j; }
  isRunning(id: string): boolean { return this.running.has(id); }
  /** Resolves when the job has stopped (tests, app exit). */
  wait(id: string): Promise<void> { return this.done.get(id) ?? Promise.resolve(); }

  /** Saves and tells the window. Progress ticks are bundled (4 per second); `at once` is for real changes. */
  private touch(j: StudioJob, atOnce = false) {
    j.updated_at = now(); j.summary = summarize(j.items); j.status = jobStatus(j.items);
    const write = () => { this.timers.delete(j.job_id); if (this.jobs.has(j.job_id)) writeJson(path.join(this.d.dir, `${j.job_id}.json`), j); this.d.changed(j); };
    const t = this.timers.get(j.job_id);
    if (atOnce) { if (t) clearTimeout(t); write(); } else if (!t) this.timers.set(j.job_id, setTimeout(write, 250));
  }

  /**
   * New job. A single video without confirmed rights is refused. In a batch only those videos are skipped (with the reason);
   * when nothing is left, the batch is refused too.
   */
  create(ids: string[], o: { type: "download" | "repurpose"; options: RepurposeOptions | null; concurrency?: number; batch?: boolean }): StudioJob {
    const list = [...new Set(ids.map(String))];
    if (!list.length) throw new StudioError("bad_request", "Choose at least one video.");
    if (list.length > 100) throw new StudioError("bad_request", "At most 100 videos in one batch.");
    const batch = o.batch ?? list.length > 1, refused: StudioError[] = [];
    const items = list.map((id, i): StudioJobItem => {
      const base = { item_id: `itm_${String(i + 1).padStart(3, "0")}`, source_id: id, attempts: 0, source_file: null, metadata_file: null, clips: [], notes: [], progress_pct: 0 };
      try { const v = this.usable(id); return { ...base, platform: v.platform, title: v.title, status: "queued", stage: "waiting", error: null }; }
      catch (e) {
        if (!(e instanceof StudioError) || !batch) throw e;
        refused.push(e);
        let v: SourceVideo | null = null; try { v = this.d.source(id); } catch { /* unknown id */ }
        return { ...base, platform: v?.platform ?? "other", title: v?.title ?? id, status: "skipped", stage: e.code, error: errorInfo(e) };
      }
    });
    if (refused.length === items.length) throw new StudioError(refused[0].code, items.length > 1 ? `None of the ${items.length} videos can be used: ${refused[0].message}` : refused[0].message, refused[0].o);
    const type: StudioJobType = o.type === "repurpose" ? "repurpose" : `${batch ? "batch_" : ""}download${o.options ? "_and_repurpose" : ""}` as StudioJobType;
    const j: StudioJob = { job_id: newId(), type, status: "queued", created_at: now(), updated_at: now(), summary: summarize(items), items, concurrency: Math.min(6, Math.max(1, Math.round(o.concurrency ?? this.d.downloadsAtOnce()))), options: o.options };
    this.jobs.set(j.job_id, j);
    this.touch(j, true);
    this.start(j);
    return j;
  }

  private usable(id: string): SourceVideo {
    const v = this.d.requireRights(id), e = this.d.noFile(v);
    if (e) throw e;          // said before the start, not after a failed job
    return v;
  }

  private start(j: StudioJob) {
    const ctl = new AbortController();
    this.running.set(j.job_id, ctl);
    const p = this.run(j, ctl.signal).catch(e => this.d.log(`Job ${j.job_id}: ${(e as Error).message}`, "error")).finally(() => {
      this.running.delete(j.job_id);
      this.touch(j, true);
      const s = j.summary;
      this.d.log(`${j.status === "completed" ? "✔" : j.status === "cancelled" ? "■" : "⚠"} Job ${j.job_id}: ${s.completed} done${s.failed ? `, ${s.failed} failed` : ""}${s.cancelled ? `, ${s.cancelled} stopped` : ""}${s.skipped ? `, ${s.skipped} skipped (rights)` : ""}.`, s.failed ? "warn" : "info");
    });
    this.done.set(j.job_id, p);
  }

  private async run(j: StudioJob, signal: AbortSignal) {
    const taken = new Set<string>(), renders: Promise<void>[] = [];
    const next = () => { const i = j.items.find(x => x.status === "queued" && !taken.has(x.item_id)); if (i) taken.add(i.item_id); return i; };
    await Promise.all(Array.from({ length: Math.min(j.concurrency, j.items.length) }, async () => {
      for (let it = next(); it && !signal.aborted; it = next()) {
        const item = it, ok = await this.step(j, item, signal, "downloading", x => this.downloads.run(async () => {
          const v = this.d.requireRights(item.source_id);         // asked again: a permission can end or be taken back while the job waits
          Object.assign(item, await this.d.work.download(v, x));
        }, signal));
        if (!ok) continue;
        if (!j.options) { this.finish(j, item, "downloaded"); continue; }
        const options = j.options;
        renders.push(this.step(j, item, signal, "repurposing", x => this.renders.run(() => this.d.work.repurpose(this.d.requireRights(item.source_id), options, x), signal)).then(done => { if (done) this.finish(j, item, "ready_to_export"); }));
      }
    }));
    await Promise.all(renders);
  }

  private finish(j: StudioJob, i: StudioJobItem, stage: string) { Object.assign(i, { status: "completed", stage, progress_pct: 100, error: null }); this.touch(j, true); }

  /** One part of one item. Its own errors end only this item. */
  private async step(j: StudioJob, item: StudioJobItem, signal: AbortSignal, status: "downloading" | "repurposing", fn: (x: ItemContext) => Promise<void>): Promise<boolean> {
    // download = first 40 % of the bar when clips follow, all of it otherwise
    const [lo, hi] = !j.options ? [0, 99] : status === "downloading" ? [0, 40] : [40, 99];
    const x: ItemContext = {
      job: j, item, index: j.items.indexOf(item), signal,
      stage: (name, pct) => { if (signal.aborted) return; const before = item.stage; item.stage = name; item.progress_pct = Math.max(item.progress_pct, Math.round(lo + (hi - lo) * Math.min(1, Math.max(0, pct / 100)))); this.touch(j, before !== name); },
      save: () => this.touch(j, true),
    };
    if (status === "downloading") { item.attempts++; item.error = null; item.progress_pct = 0; }
    item.status = status; item.stage = status === "downloading" ? "waiting" : "waiting_for_render"; this.touch(j, true);
    try { await fn(x); if (signal.aborted) throw new StudioError("cancelled", "Stopped."); return true; }
    catch (e) {
      const err = signal.aborted ? errorInfo(new StudioError("cancelled", "Stopped.")) : errorInfo(e);
      item.status = err.code === "cancelled" ? "cancelled" : "failed"; item.stage = err.code === "cancelled" ? "cancelled" : "failed"; item.error = err.code === "cancelled" ? null : err;
      for (const c of item.clips) if (c.status === "rendering") { c.status = "planned"; c.progress_pct = 0; }
      if (item.status === "failed") this.d.log(`${item.title.slice(0, 50)}: ${err.message}`, "error");
      this.touch(j, true);
      return false;
    }
  }

  cancel(id: string): StudioJob {
    const j = this.get(id), ctl = this.running.get(id);
    if (!ctl) throw new StudioError("conflict", "This job is not running.", { retryable: false });
    ctl.abort();
    for (const i of j.items) if (i.status === "queued") { i.status = "cancelled"; i.stage = "cancelled"; }
    this.touch(j, true);
    return j;
  }

  /** Runs failed and stopped videos again, and skipped ones whose rights are confirmed now. Finished videos and finished clips are not made again. */
  retry(id: string): StudioJob {
    const j = this.get(id);
    if (this.running.has(id)) throw new StudioError("conflict", "This job is still running. Stop it first or wait.", { retryable: false });
    let n = 0;
    for (const i of j.items) {
      if (i.status === "skipped") { try { this.usable(i.source_id); } catch { continue; } } else if (i.status !== "failed" && i.status !== "cancelled") continue;
      for (const c of i.clips) if (c.status === "failed") { c.status = "planned"; c.error = null; }
      i.status = "queued"; i.stage = "waiting"; i.error = null; i.progress_pct = 0; n++;
    }
    if (!n) throw new StudioError("conflict", "Nothing to retry: every video in this job is done or still needs its rights confirmed.", { retryable: false });
    this.touch(j, true);
    this.start(j);
    return j;
  }

  /** Takes a finished job off the list. Files stay on the disk. */
  remove(id: string): void {
    this.get(id);
    if ([...this.running.keys()].some(k => k === id || k.startsWith(`${id}:`))) throw new StudioError("conflict", "Stop the job first.", { retryable: false });          // also while one of its clips is made again
    const t = this.timers.get(id); if (t) clearTimeout(t); this.timers.delete(id);
    this.jobs.delete(id); this.done.delete(id);
    fs.rmSync(path.join(this.d.dir, `${id}.json`), { force: true });
  }

  findClip(clipId: string): { job: StudioJob; item: StudioJobItem; clip: StudioClip } {
    for (const job of this.jobs.values()) for (const item of job.items) { const clip = item.clips.find(c => c.clip_id === clipId); if (clip) return { job, item, clip }; }
    throw new StudioError("not_found", "This clip does not exist any more.", { retryable: false });
  }

  /** A change on one clip outside a running job (trim, texts, render again). Rendering shares the one render place with the jobs. */
  async onClip(clipId: string, render: boolean, fn: (x: ItemContext, clip: StudioClip) => Promise<void> | void): Promise<StudioClip> {
    const { job, item, clip } = this.findClip(clipId);
    if (this.running.has(job.job_id)) throw new StudioError("conflict", "Wait until this job is finished, then change the clip.", { retryable: false });
    const ctl = new AbortController(), key = `${job.job_id}:${clipId}`;
    if (this.running.has(key)) throw new StudioError("conflict", "This clip is being rendered.", { retryable: false });
    const x: ItemContext = { job, item, index: job.items.indexOf(item), signal: ctl.signal, stage: (_s, pct) => { clip.progress_pct = Math.round(pct); this.touch(job); }, save: () => this.touch(job, true) };
    if (!render) { await fn(x, clip); this.touch(job, true); return clip; }
    this.running.set(key, ctl);
    clip.status = "rendering"; clip.progress_pct = 0; clip.error = null; this.touch(job, true);
    try { this.d.requireRights(item.source_id); await this.renders.run(async () => fn(x, clip), ctl.signal); }
    catch (e) { clip.status = clip.outputs.length && errorInfo(e).code === "cancelled" ? "ready" : "failed"; clip.error = errorInfo(e).message; throw e; }
    finally { this.running.delete(key); this.touch(job, true); }
    return clip;
  }
  cancelClip(clipId: string): void { const { job } = this.findClip(clipId); this.running.get(`${job.job_id}:${clipId}`)?.abort(); }

  async stopAll(): Promise<void> { for (const c of this.running.values()) c.abort(); await Promise.all([...this.done.values()]); }
}
