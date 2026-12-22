// Generic job queue: concurrency, retries, human-like delays, cancel.
// It knows nothing about Electron or Flow, so it can be unit-tested with a fake runner.
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import type { Job, NewJob, QueueOptions } from "../shared/types";

export type Runner = (job: Job, signal: AbortSignal) => Promise<string>; // resolves to output path

export class JobQueue extends EventEmitter {
  private jobs: Job[] = [];
  private running = new Map<string, AbortController>();
  private active = false;
  private lastSubmit = 0;
  private waking: NodeJS.Timeout | null = null;

  constructor(private runner: Runner, public opts: QueueOptions) { super(); }

  list(): Job[] { return this.jobs.map(j => ({ ...j })); }
  isActive(): boolean { return this.active; }

  add(items: NewJob[]): Job[] {
    const added = items.map<Job>(n => ({
      ...n, id: randomUUID(), status: "queued", attempts: 0, createdAt: Date.now(),
    }));
    this.jobs.push(...added);
    this.changed();
    this.pump();
    return added;
  }

  start(): void { this.active = true; this.changed(); this.pump(); }

  /** Stops taking new jobs; jobs already in Flow keep running unless cancelled. */
  stop(): void { this.active = false; this.changed(); }

  cancel(id: string): void {
    const job = this.jobs.find(j => j.id === id);
    if (!job) return;
    this.running.get(id)?.abort();
    if (job.status === "queued" || job.status === "running") job.status = "cancelled";
    this.changed();
  }

  retry(id: string): void {
    const job = this.jobs.find(j => j.id === id);
    if (!job || job.status === "running" || job.status === "queued") return;
    Object.assign(job, { status: "queued", attempts: 0, error: undefined });
    this.changed();
    this.pump();
  }

  remove(id: string): void {
    this.cancel(id);
    this.jobs = this.jobs.filter(j => j.id !== id);
    this.changed();
  }

  clearFinished(): void {
    this.jobs = this.jobs.filter(j => j.status === "queued" || j.status === "running");
    this.changed();
  }

  /** Resolves when nothing is queued or running (used by tests and "run all"). */
  idle(): Promise<void> {
    return new Promise(res => {
      const check = () => {
        if (!this.jobs.some(j => j.status === "queued" || j.status === "running")) {
          this.off("update", check); res();
        }
      };
      this.on("update", check); check();
    });
  }

  private changed(): void { this.emit("update", this.list()); }

  private randomDelay(): number {
    const { delayMinMs: a, delayMaxMs: b } = this.opts;
    return a + Math.random() * Math.max(0, b - a);
  }

  private pump(): void {
    if (!this.active || this.waking) return;
    const next = this.jobs.find(j => j.status === "queued");
    if (!next || this.running.size >= Math.max(1, this.opts.concurrency)) return;
    const wait = this.lastSubmit + this.randomDelay() - Date.now();
    if (this.lastSubmit && wait > 0) {
      this.waking = setTimeout(() => { this.waking = null; this.pump(); }, wait);
      return;
    }
    this.lastSubmit = Date.now();
    void this.run(next);
    this.pump();
  }

  private async run(job: Job): Promise<void> {
    const ctl = new AbortController();
    this.running.set(job.id, ctl);
    job.status = "running"; job.attempts += 1; job.startedAt = Date.now(); job.error = undefined;
    this.changed();
    try {
      job.outputPath = await this.runner({ ...job }, ctl.signal);
      if (job.status === "running") job.status = "done";
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if ((job.status as string) === "cancelled" || ctl.signal.aborted) job.status = "cancelled";
      else if (job.attempts < this.opts.maxAttempts) { job.status = "queued"; job.error = `retrying: ${msg}`; }
      else { job.status = "failed"; job.error = msg; }
    } finally {
      job.finishedAt = Date.now();
      this.running.delete(job.id);
      this.changed();
      this.pump();
    }
  }
}
