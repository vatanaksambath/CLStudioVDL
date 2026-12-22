import { test } from "node:test";
import assert from "node:assert/strict";
import { JobQueue } from "../src/main/queue.ts";
import type { NewJob } from "../src/shared/types.ts";

const jobs = (n: number): NewJob[] => Array.from({ length: n }, (_, i) => ({ project: "t", name: `J${i}`, kind: "text2video", prompt: `p${i}` }));
const opts = { concurrency: 2, maxAttempts: 2, delayMinMs: 0, delayMaxMs: 0 };

test("runs all jobs and respects concurrency", async () => {
  let running = 0, peak = 0;
  const q = new JobQueue(async j => { running++; peak = Math.max(peak, running); await new Promise(r => setTimeout(r, 20)); running--; return `/out/${j.name}.mp4`; }, opts);
  q.add(jobs(5)); q.start(); await q.idle();
  assert.equal(peak, 2);
  assert.ok(q.list().every(j => j.status === "done" && j.outputPath));
});

test("retries a failing job, then marks it failed", async () => {
  const q = new JobQueue(async () => { throw new Error("boom"); }, opts);
  q.add(jobs(1)); q.start(); await q.idle();
  const [j] = q.list();
  assert.equal(j.status, "failed"); assert.equal(j.attempts, 2); assert.equal(j.error, "boom");
});

test("succeeds on the second attempt", async () => {
  let calls = 0;
  const q = new JobQueue(async () => { if (++calls === 1) throw new Error("flaky"); return "/ok.mp4"; }, opts);
  q.add(jobs(1)); q.start(); await q.idle();
  assert.equal(q.list()[0].status, "done"); assert.equal(q.list()[0].attempts, 2);
});

test("does nothing until started, and cancel aborts a running job", async () => {
  let sawAbort = false;
  const q = new JobQueue((_j, signal) => new Promise((_res, rej) => signal.addEventListener("abort", () => { sawAbort = true; rej(new Error("cancelled")); })), opts);
  const [a] = q.add(jobs(1));
  assert.equal(q.list()[0].status, "queued");
  q.start(); await new Promise(r => setTimeout(r, 10));
  assert.equal(q.list()[0].status, "running");
  q.cancel(a.id); await q.idle();
  assert.ok(sawAbort); assert.equal(q.list()[0].status, "cancelled");
});

test("waits a human-like delay between submissions", async () => {
  const starts: number[] = [];
  const q = new JobQueue(async () => { starts.push(Date.now()); return "/x"; }, { concurrency: 3, maxAttempts: 1, delayMinMs: 80, delayMaxMs: 80 });
  q.add(jobs(3)); q.start(); await q.idle();
  assert.ok(starts[1] - starts[0] >= 70 && starts[2] - starts[1] >= 70, `gaps: ${starts.map((s, i) => s - (starts[i - 1] ?? s))}`);
});
