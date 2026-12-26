// Web requests for the source adapters: one queue per host (rate limit), timeouts, retries with growing pauses,
// and errors in plain words with a code, so the app can try the next source or tell the user what to do.
import type { StudioErrorInfo } from "../../shared/studio";

export type ErrorCode = "auth" | "cookie_expired" | "quota" | "rate_limited" | "region_blocked" | "not_found" | "private" | "network" | "timeout" | "server" | "bad_response" | "not_supported" | "not_ready"
  | "rights_not_confirmed" | "no_media_link" | "download_not_allowed" | "corrupt_file" | "too_large" | "disk_full" | "too_short" | "bad_request" | "cancelled" | "interrupted" | "render_failed" | "checklist_failed" | "conflict";

export class StudioError extends Error {
  constructor(public code: ErrorCode, message: string, public o: { hint?: string; retryable?: boolean; retryAfter?: number; status?: number } = {}) { super(message); this.name = "StudioError"; }
  get retryable() { return this.o.retryable ?? ["network", "timeout", "server", "rate_limited", "corrupt_file", "interrupted"].includes(this.code); }
}
export function errorInfo(e: unknown, fallback: ErrorCode = "render_failed"): StudioErrorInfo {
  if (e instanceof StudioError) return { code: e.code, message: e.message, ...(e.o.hint ? { hint: e.o.hint } : {}), retryable: e.retryable, ...(e.o.retryAfter ? { retry_after: e.o.retryAfter } : {}) };
  const m = String((e as Error)?.message ?? e).replace(/^Error: /, "").slice(0, 400);
  if (/^cancelled$|abort/i.test(m)) return { code: "cancelled", message: "Stopped.", retryable: true };
  if (/ENOSPC|no space left/i.test(m)) return { code: "disk_full", message: "The disk is full.", hint: "Free some space or choose another folder in Settings, then press Retry.", retryable: true };
  return { code: fallback, message: m, retryable: true };
}

export const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(new StudioError("cancelled", "Stopped."));
  const stop = () => { clearTimeout(t); reject(new StudioError("cancelled", "Stopped.")); };
  const t = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, ms);
  signal?.addEventListener("abort", stop, { once: true });
});

/** Lets one request start per `gapMs` and host. Callers wait in line; a "slow down" answer pushes the whole line back. */
export class RateLimiter {
  private next = new Map<string, number>();
  constructor(private wait: typeof sleep = sleep, private now: () => number = Date.now) {}
  async take(host: string, gapMs: number, signal?: AbortSignal): Promise<void> {
    const t = this.now(), at = Math.max(t, this.next.get(host) ?? 0);
    this.next.set(host, at + gapMs);
    if (at > t) await this.wait(at - t, signal);
  }
  pause(host: string, ms: number) { this.next.set(host, Math.max(this.next.get(host) ?? 0, this.now() + ms)); }
}

export interface RequestOptions {
  method?: "GET" | "POST"; headers?: Record<string, string>; body?: unknown;
  signal?: AbortSignal; timeoutMs?: number;
  retries?: number;              // extra tries after the first one
  gapMs?: number;                // minimum time between two requests to this host
  maxPauseMs?: number;           // a longer pause is not waited for (standard: 60 s)
  service?: string;              // name shown in messages
}
export interface HttpDeps { fetchImpl?: typeof fetch; limiter?: RateLimiter; wait?: typeof sleep; random?: () => number }
export type Http = <T = unknown>(url: string, o?: RequestOptions) => Promise<T>;

export function retryAfterSeconds(h: string | null, now = Date.now()): number | undefined {
  if (!h) return undefined;
  const n = Number(h);
  if (Number.isFinite(n)) return Math.max(0, n);
  const d = Date.parse(h);
  return Number.isFinite(d) ? Math.max(0, Math.round((d - now) / 1000)) : undefined;
}

const textOf = (body: unknown): string => {
  if (typeof body === "string") return body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
  const o = body as Record<string, unknown> | null;
  for (const k of ["error", "detail", "message_zh", "message", "msg", "error_message"]) {
    const v = o?.[k];
    if (typeof v === "string" && v.trim()) return v.slice(0, 300);
    if (v && typeof v === "object") { const t = textOf(v); if (t) return t; }
  }
  return "";
};

/** HTTP status + answer text -> a clear error. */
export function httpError(status: number, body: unknown, service: string, retryAfter?: number): StudioError {
  const said = textOf(body), more = said ? ` (${said})` : "";
  const o = { status, retryAfter };
  if (/cookie|login required|identity_login|need.?login|session.*expired|登录/i.test(said) && status < 500) return new StudioError("cookie_expired", `${service}: the sign-in (cookie) has expired${more}.`, { ...o, hint: "Renew the cookie on your own server, or use another source." });
  if (/region|country|geo|not available in your/i.test(said) && (status === 403 || status === 451 || status === 400)) return new StudioError("region_blocked", `${service} does not allow this in your country${more}.`, { ...o, hint: "Choose another region or upload the file yourself." });
  switch (status) {
    case 401: return new StudioError("auth", `${service}: the key is missing or wrong${more}.`, { ...o, hint: "Check the key in Repurpose → Sources." });
    case 402: return new StudioError("quota", `${service}: no credit left${more}.`, { ...o, hint: "Add credit on the service's website, or use another source." });
    case 403: return new StudioError(/quota|limit|balance|credit/i.test(said) ? "quota" : "auth", `${service} refused the request${more}.`, { ...o, hint: "The key may lack this permission, or the daily limit is used up." });
    case 404: return new StudioError("not_found", `${service}: not found${more}. The video may be deleted or private.`, o);
    case 429: return new StudioError("rate_limited", `${service}: too many requests, slow down${more}.`, o);
    case 451: return new StudioError("region_blocked", `${service} does not allow this in your country${more}.`, o);
  }
  if (status >= 500) return new StudioError("server", `${service} has a problem right now (${status})${more}.`, o);
  return new StudioError("bad_request", `${service} did not accept the request (${status})${more}.`, { ...o, retryable: false });
}

/** Pause before try n (1, 2, 3…): 1 s, 2 s, 4 s… up to 30 s, with some randomness so many jobs don't knock together. */
export const backoffMs = (n: number, random = Math.random) => Math.round(Math.min(30_000, 1000 * 2 ** (n - 1)) * (0.75 + random() * 0.5));

export function makeHttp(d: HttpDeps = {}): Http {
  const limiter = d.limiter ?? new RateLimiter(d.wait), wait = d.wait ?? sleep, doFetch = d.fetchImpl ?? fetch;
  return async <T>(url: string, o: RequestOptions = {}): Promise<T> => {
    const host = new URL(url).host, service = o.service ?? host, tries = 1 + (o.retries ?? 2);
    for (let n = 1; ; n++) {
      let err: StudioError;
      try {
        await limiter.take(host, o.gapMs ?? 250, o.signal);
        const timeout = AbortSignal.timeout(o.timeoutMs ?? 30_000);
        const r = await doFetch(url, {
          method: o.method ?? "GET",
          headers: { Accept: "application/json", ...(o.body !== undefined ? { "Content-Type": "application/json" } : {}), ...o.headers },
          body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
          signal: o.signal ? AbortSignal.any([o.signal, timeout]) : timeout,
        });
        const text = await r.text();
        let body: unknown = text;
        try { body = JSON.parse(text); } catch { /* not JSON */ }
        if (r.ok) {
          if (typeof body === "string") throw new StudioError("bad_response", `${service} sent something that is not data (a web page?).`, { hint: "Check the address in Repurpose → Sources." });
          return body as T;
        }
        err = httpError(r.status, body, service, retryAfterSeconds(r.headers.get("retry-after")));
      } catch (e) {
        if (o.signal?.aborted) throw new StudioError("cancelled", "Stopped.");
        if (e instanceof StudioError) err = e;
        else if ((e as Error).name === "TimeoutError") err = new StudioError("timeout", `${service} did not answer in time.`);
        else err = new StudioError("network", `Could not reach ${service}.`, { hint: "Check your internet connection (or that your own server is running)." });
      }
      const pause = err.o.retryAfter !== undefined ? err.o.retryAfter * 1000 : backoffMs(n, d.random);
      if (!err.retryable || n >= tries || pause > (o.maxPauseMs ?? 60_000)) throw err;      // a longer pause is shown to the user instead of waiting silently
      if (err.code === "rate_limited") limiter.pause(host, pause);
      await wait(pause, o.signal);
    }
  };
}
