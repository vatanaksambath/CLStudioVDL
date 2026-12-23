// Saved searches ("watches") that run by themselves while the app is open. Times: "every 6h", "every 30m" or a normal 5-field cron line.
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { DiscoveryResult, Watch } from "../../shared/studio";
import { StudioError, errorInfo } from "./http";
import { readJson, writeJson } from "./library";

const RANGES: [string, number, number][] = [["minute", 0, 59], ["hour", 0, 23], ["day", 1, 31], ["month", 1, 12], ["weekday", 0, 7]];
/** One cron field ("*", "5", "1-5", "*\/15", "1,3,9-12/2") -> allowed values. */
function field(text: string, [name, lo, hi]: [string, number, number]): Set<number> {
  const out = new Set<number>();
  for (const part of text.split(",")) {
    const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part.trim());
    if (!m) throw new StudioError("bad_request", `The schedule's ${name} "${text}" is not valid.`);
    const step = m[4] ? Number(m[4]) : 1, a = m[1] === "*" ? lo : Number(m[2]), b = m[1] === "*" ? hi : m[3] ? Number(m[3]) : m[4] ? hi : a;
    if (a < lo || b > hi || a > b || step < 1) throw new StudioError("bad_request", `The schedule's ${name} must be between ${lo} and ${hi}.`);
    for (let v = a; v <= b; v += step) out.add(name === "weekday" ? v % 7 : v);
  }
  return out;
}

/** Next run after `from` (local time of the computer). Shortest interval: 15 minutes. */
export function nextRun(schedule: string, from: Date): Date {
  const s = schedule.trim(), every = /^every\s+(\d+)\s*(m|min|minutes?|h|hours?|d|days?)$/i.exec(s);
  if (every) {
    const unit = every[2][0].toLowerCase(), ms = Number(every[1]) * (unit === "m" ? 60_000 : unit === "h" ? 3_600_000 : 86_400_000);
    if (ms < 15 * 60_000) throw new StudioError("bad_request", "The shortest time between two runs is 15 minutes, so the platforms do not block you.");
    return new Date(from.getTime() + ms);
  }
  const f = s.split(/\s+/);
  if (f.length !== 5) throw new StudioError("bad_request", "Write the schedule like \"every 6h\" or as a cron line with 5 parts, e.g. \"0 9 * * 1-5\".");
  const [mi, h, d, mo, wd] = f.map((x, i) => field(x, RANGES[i]));
  const mins = [...mi].sort((a, b) => a - b);
  if (mins.length > 1 && mins.some((m, i) => (i + 1 < mins.length ? mins[i + 1] : mins[0] + 60) - m < 15)) throw new StudioError("bad_request", "The shortest time between two runs is 15 minutes, so the platforms do not block you.");
  // cron rule: when both day and weekday are limited, either of them is enough
  const dayOk = (t: Date) => (f[2] !== "*" && f[4] !== "*" ? d.has(t.getDate()) || wd.has(t.getDay()) : d.has(t.getDate()) && wd.has(t.getDay()));
  const t = new Date(from); t.setSeconds(0, 0); t.setMinutes(t.getMinutes() + 1);
  for (let i = 0; i < 200_000; i++) {
    if (!mo.has(t.getMonth() + 1)) { t.setMonth(t.getMonth() + 1, 1); t.setHours(0, 0, 0, 0); continue; }
    if (!dayOk(t)) { t.setDate(t.getDate() + 1); t.setHours(0, 0, 0, 0); continue; }
    if (!h.has(t.getHours())) { t.setHours(t.getHours() + 1, 0, 0, 0); continue; }
    if (!mi.has(t.getMinutes())) { t.setMinutes(t.getMinutes() + 1); continue; }
    return t;
  }
  throw new StudioError("bad_request", "This schedule never runs.");
}

export type WatchInput = Partial<Watch> & Pick<Watch, "platforms" | "mode" | "schedule">;

export class WatchStore {
  private list: Watch[];
  private file: string;
  constructor(dir: string, private changed: (w: Watch[]) => void = () => undefined, private now: () => Date = () => new Date()) {
    this.file = path.join(dir, "watches.json");
    this.list = readJson<Watch[]>(this.file, []);
  }
  private save() { writeJson(this.file, this.list); this.changed(this.list); }
  all(): Watch[] { return this.list; }
  get(id: string): Watch { const w = this.list.find(x => x.id === id); if (!w) throw new StudioError("not_found", "This saved search does not exist any more.", { retryable: false }); return w; }

  upsert(w: WatchInput): Watch {
    if (!w.platforms?.length) throw new StudioError("bad_request", "Choose at least one platform.");
    const keyword = (w.keyword ?? "").trim();
    if (w.mode !== "trending" && !keyword) throw new StudioError("bad_request", "Write what to look for.");
    const next = nextRun(w.schedule, this.now()), have = w.id ? this.list.find(x => x.id === w.id) : undefined;
    const base: Watch = have ?? { id: randomUUID().slice(0, 8), name: "", platforms: [], mode: "keyword", keyword: "", filters: {}, limit: 20, schedule: "", enabled: true, created_at: this.now().toISOString(), last_run: null, next_run: null, last_result: null, last_error: null, failures: 0 };
    const enabled = w.enabled ?? base.enabled;
    Object.assign(base, { name: (w.name ?? base.name).trim() || (w.mode === "trending" ? "Trending" : keyword), platforms: w.platforms, mode: w.mode, keyword, filters: w.filters ?? base.filters, limit: Math.min(50, Math.max(5, Math.round(w.limit ?? base.limit))), schedule: w.schedule.trim(), enabled, next_run: enabled ? next.toISOString() : null, ...(enabled && !have?.enabled ? { failures: 0 } : {}) });
    if (!have) this.list.push(base);
    this.save();
    return base;
  }
  remove(id: string): Watch[] { this.list = this.list.filter(w => w.id !== id); this.save(); return this.list; }

  /** Watches whose time has come (also the ones missed while the app was closed: they run once). */
  due(): Watch[] { const t = this.now().toISOString(); return this.list.filter(w => w.enabled && w.next_run && w.next_run <= t); }

  finished(id: string, r: DiscoveryResult | Error): Watch | null {
    const w = this.list.find(x => x.id === id);
    if (!w) return null;
    w.last_run = this.now().toISOString();
    if (r instanceof Error) {
      const e = errorInfo(r);
      w.failures++; w.last_error = e.hint ? `${e.message} ${e.hint}` : e.message;
      if (w.failures >= 5) { w.enabled = false; w.last_error = `Paused after 5 failed tries. ${w.last_error}`; }
    } else { w.failures = 0; w.last_error = r.notes[0]?.message ?? null; w.last_result = `${r.added} new, ${r.updated} already known${r.filtered ? `, ${r.filtered} filtered out` : ""}`; }
    // after an error wait longer each time (up to a day), never shorter than the schedule
    const next = nextRun(w.schedule, this.now()), slow = w.failures ? this.now().getTime() + Math.min(86_400_000, 15 * 60_000 * 2 ** (w.failures - 1)) : 0;
    w.next_run = w.enabled ? new Date(Math.max(next.getTime(), slow)).toISOString() : null;
    this.save();
    return w;
  }
}

/** Looks every half minute for watches to run, one after the other. */
export class Scheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  constructor(private store: WatchStore, private run: (w: Watch) => Promise<DiscoveryResult>) {}
  start(everyMs = 30_000) { this.stop(); this.timer = setInterval(() => void this.tick(), everyMs); }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
  async tick(): Promise<number> {
    if (this.busy) return 0;
    this.busy = true;
    let n = 0;
    try { for (const w of this.store.due()) { n++; await this.runNow(w).catch(() => undefined); } } finally { this.busy = false; }
    return n;
  }
  async runNow(w: Watch): Promise<DiscoveryResult> {
    try { const r = await this.run(w); this.store.finished(w.id, r); return r; }
    catch (e) { this.store.finished(w.id, e as Error); throw e; }
  }
}
