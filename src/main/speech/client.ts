// Starts the speech process (worker.ts) when it is needed, gives it one job after the other, and stops it when nothing happens for a while.
import { fork, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Jobs } from "./worker";

export interface JobOpts { signal?: AbortSignal; onProgress?: (share: number) => void }
interface Waiting { id: number; job: string; in: unknown; o: JobOpts; ok: (v: never) => void; bad: (e: Error) => void }

/** Half of the processor (at least 2, at most 6 threads): fast, and the computer can still be used. */
export const threads = (): number => Math.max(2, Math.min(6, Math.ceil(os.cpus().length / 2)));

export class SpeechProcess {
  private p: ChildProcess | null = null;
  private line: Waiting[] = [];
  private now: Waiting | null = null;
  private n = 0;
  private idle: NodeJS.Timeout | null = null;
  private said = "";
  private last = "";
  /** `file` = the built worker (dist/speech.js). `idleMs`: after this time without a job its memory is given back. */
  constructor(private file: string, private idleMs = 90_000) {}

  run<K extends keyof Jobs>(job: K, input: Jobs[K]["in"], o: JobOpts = {}): Promise<Jobs[K]["out"]> {
    return new Promise((ok, bad) => {
      if (o.signal?.aborted) return bad(new Error("cancelled"));
      const w: Waiting = { id: ++this.n, job, in: input, o, ok: ok as (v: never) => void, bad };
      const stop = () => {
        if (this.now === w) { this.now = null; this.end(); w.bad(new Error("cancelled")); this.next(); }          // the engine cannot be asked to stop: the process is ended
        else if (this.line.includes(w)) { this.line = this.line.filter(x => x !== w); w.bad(new Error("cancelled")); }
      };
      o.signal?.addEventListener("abort", stop, { once: true });
      const free = () => o.signal?.removeEventListener("abort", stop);
      w.ok = (v => { free(); ok(v); }) as (v: never) => void; w.bad = e => { free(); bad(e); };
      this.line.push(w); this.next();
    });
  }

  private next(): void {
    if (this.idle) { clearTimeout(this.idle); this.idle = null; }
    if (this.now) return;
    const w = this.line.shift();
    if (!w) { this.idle = setTimeout(() => this.end(), this.idleMs); this.idle.unref?.(); return; }
    this.now = w;
    // big models of another kind of work are not needed any more: a new process gives their memory back
    if ((this.last === "listen" || this.last === "separate") && w.job !== this.last && w.job !== "speech") this.end();
    this.last = w.job;
    try { this.start().send({ id: w.id, job: w.job, in: w.in }); } catch (e) { this.now = null; w.bad(e as Error); this.next(); }
  }

  private start(): ChildProcess {
    if (this.p?.connected) return this.p;
    if (!fs.existsSync(this.file)) throw new Error(`The speech engine is missing (${path.basename(this.file)}). Download the app again.`);
    this.said = "";
    const p = fork(this.file, [], { stdio: ["ignore", "ignore", "pipe", "ipc"], env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, execArgv: [] });
    if (p.pid) try { os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* only slower for the others */ }
    p.stderr?.on("data", (d: Buffer) => { this.said = (this.said + d.toString()).slice(-2000); });
    p.on("message", (m: { id?: number; share?: number; out?: unknown; error?: string }) => {
      const w = this.now;
      if (!w || m.id !== w.id) return;
      if (m.share !== undefined) { w.o.onProgress?.(m.share); return; }
      this.now = null;
      if (m.error !== undefined) w.bad(new Error(plain(m.error))); else w.ok(m.out as never);
      this.next();
    });
    const gone = () => {
      if (this.p !== p) return;
      this.p = null;
      const w = this.now; if (!w) return;
      this.now = null;
      const why = this.said.trim().split("\n").filter(l => /error|fail|memory|alloc|terminate|what\(\)/i.test(l)).pop() ?? "";
      w.bad(new Error(`The speech engine stopped. ${/alloc|memory/i.test(why) || w.job === "listen" ? "Often there is not enough free memory: close other programs, or choose a smaller model." : "Please try again."}${why ? ` (${why.slice(0, 200)})` : ""}`));
      this.next();
    };
    p.on("exit", gone); p.on("error", gone);
    return (this.p = p);
  }

  /** Ends the process. Jobs that wait get a new one. */
  end(): void { const p = this.p; this.p = null; if (p) try { p.kill("SIGKILL"); } catch { /* it has ended */ } }
  /** The app closes. */
  stop(): void {
    if (this.idle) clearTimeout(this.idle);
    const all = [this.now, ...this.line]; this.now = null; this.line = [];
    this.end();
    for (const w of all) w?.bad(new Error("cancelled"));
  }
}

const plain = (m: string) => (/Could not find sherpa-onnx|dlopen|not a valid Win32|specified module|ERR_DLOPEN/i.test(m) ? `The speech engine does not start on this computer. It needs ${process.platform === "darwin" ? "macOS 13 or newer" : "Windows 10 or 11 (64-bit)"}.` : m);
