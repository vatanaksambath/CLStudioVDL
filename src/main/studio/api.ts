// The local REST API (docs/API.md): only on this computer (127.0.0.1), off until the user switches it on, and only with the key from the app.
// Web pages cannot use it: a request with a foreign Host or Origin header is refused, and no CORS headers are sent.
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { timingSafeEqual } from "node:crypto";
import { SOURCE_PLATFORMS, type DiscoveryMode, type QueueQuery, type RepurposeOptions, type SourceFilters, type SourcePlatform, type StudioJob, type TrendQuery } from "../../shared/studio";
import { StudioError, errorInfo } from "./http";
import type { StudioService } from "./service";

export interface ApiStatus { running: boolean; port: number | null; url: string | null; error: string | null }
export interface ApiDeps { service: StudioService; version: string; token(): string; log(msg: string, level?: "info" | "warn" | "error"): void }

const STATUS: Record<string, number> = {
  bad_request: 400, too_short: 422, corrupt_file: 422, not_supported: 422, not_found: 404, private: 404, rights_not_confirmed: 403, download_not_allowed: 403, conflict: 409, checklist_failed: 409, interrupted: 409, cancelled: 409,
  rate_limited: 429, quota: 429, auth: 424, cookie_expired: 424, not_ready: 424, no_media_link: 424, network: 502, timeout: 504, server: 502, bad_response: 502, region_blocked: 451, disk_full: 507, too_large: 413,
};
const ROUTES = [
  "GET /api/discovery/trends", "POST /api/discovery/fetch", "GET /api/discovery/queue", "POST /api/downloads", "POST /api/downloads/batch", "GET /api/jobs", "GET /api/jobs/{job_id}",
  "POST /api/jobs/{job_id}/cancel", "POST /api/jobs/{job_id}/retry", "POST /api/repurpose", "GET /api/exports/{job_id}/zip", "GET /api/files/{name}",
];
type Body = Record<string, unknown>;
const MAX_BODY = 1_000_000;

/** A job as the API shows it: no paths of the user's private folders, only paths inside the Studio folder and links. */
export function publicJob(j: StudioJob): unknown {
  return { ...j, options: undefined, items: j.items.map(i => ({ ...i, clips: i.clips.map(({ thumbnail_file: _t, narration_file: _n, outputs, ...c }) => ({ ...c, outputs: outputs.map(({ file: _f, ...o }) => o) })) })) };
}
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const text = (v: unknown, name: string): string => { if (typeof v !== "string" || !v.trim()) throw new StudioError("bad_request", `"${name}" is missing.`); return v.trim(); };
const num = (v: string | null, name: string): number | undefined => { if (v === null || v === "") return undefined; const n = Number(v); if (!Number.isFinite(n) || n < 0) throw new StudioError("bad_request", `"${name}" must be a number.`); return n; };

export class StudioApi {
  private server: http.Server | null = null;
  private error: string | null = null;
  constructor(private d: ApiDeps) {}

  status(): ApiStatus {
    const a = this.server?.address(), port = a && typeof a === "object" ? a.port : null;
    return { running: port !== null, port, url: port ? `http://127.0.0.1:${port}` : null, error: this.error };
  }
  async start(port: number): Promise<void> {
    await this.stop();
    const s = http.createServer((q, r) => void this.answer(q, r));
    s.requestTimeout = 60_000;
    try { await new Promise<void>((ok, bad) => { s.once("error", bad); s.listen(port, "127.0.0.1", () => { s.off("error", bad); ok(); }); }); }
    catch (e) {
      this.error = (e as { code?: string }).code === "EADDRINUSE" ? `Port ${port} is used by another program. Choose another port.` : `The API could not start: ${(e as Error).message}`;
      throw new StudioError("conflict", this.error, { retryable: false });
    }
    this.server = s; this.error = null;
    this.d.log(`Local API is on: ${this.status().url}/api`);
  }
  async stop(): Promise<void> {
    const s = this.server; this.server = null; this.error = null;
    if (s) await new Promise<void>(ok => { s.close(() => ok()); s.closeAllConnections(); });
  }

  private json(r: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
    r.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers });
    r.end(JSON.stringify(body, null, 2));
  }
  private async answer(q: http.IncomingMessage, r: http.ServerResponse) {
    try {
      const { port } = this.status(), host = (q.headers.host ?? "").toLowerCase(), url = new URL(q.url ?? "/", "http://x");
      // a web page that points its own name to 127.0.0.1 has another Host; a page in a browser sends an Origin
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return this.json(r, 403, { error: { code: "forbidden", message: "Use the address http://127.0.0.1 with the port from the app." } });
      if (q.headers.origin) return this.json(r, 403, { error: { code: "forbidden", message: "Web pages cannot use this API. Call it from a program on this computer." } });
      const given = /^Bearer\s+(.+)$/i.exec(q.headers.authorization ?? "")?.[1] ?? (typeof q.headers["x-api-key"] === "string" ? q.headers["x-api-key"] : "");
      if (!same(given.trim(), this.d.token())) return this.json(r, 401, { error: { code: "unauthorized", message: "Send the API key from Repurpose → Sources: Authorization: Bearer <key>" } }, { "WWW-Authenticate": "Bearer" });
      await this.route(q, r, url, url.pathname.replace(/\/+$/, "") || "/");
    } catch (e) {
      if (r.headersSent) { r.destroy(); return; }
      const i = errorInfo(e), status = e instanceof StudioError ? STATUS[i.code] ?? 500 : 500;
      if (status === 500) this.d.log(`Local API: ${i.message}`, "error");
      this.json(r, status, { error: { code: e instanceof StudioError ? i.code : "internal", message: i.message, ...(i.hint ? { hint: i.hint } : {}), ...(i.retry_after ? { retry_after: i.retry_after } : {}) } }, i.retry_after ? { "Retry-After": String(Math.ceil(i.retry_after)) } : {});
    }
  }

  private async body(q: http.IncomingMessage): Promise<Body> {
    const parts: Buffer[] = []; let n = 0;
    // a body that is too big is still read to its end (and thrown away): the program gets the answer instead of a broken connection
    for await (const c of q) { n += (c as Buffer).length; if (n <= MAX_BODY) parts.push(c as Buffer); else if (n > 50 * MAX_BODY) break; }
    if (n > MAX_BODY) throw new StudioError("too_large", "The request is too big (1 MB at most).");
    const s = Buffer.concat(parts).toString("utf8").trim();
    if (!s) return {};
    let j: unknown;
    try { j = JSON.parse(s); } catch { throw new StudioError("bad_request", "The request body is not valid JSON."); }
    if (!j || typeof j !== "object" || Array.isArray(j)) throw new StudioError("bad_request", "The request body must be a JSON object.");
    return j as Body;
  }
  private ids(v: unknown, name = "source_ids"): string[] {
    if (!Array.isArray(v) || !v.length || v.some(x => typeof x !== "string")) throw new StudioError("bad_request", `"${name}" must be a list of source ids.`);
    return v as string[];
  }
  /** Clip settings from the body: inside "options", or directly next to the ids. */
  private options(b: Body): Partial<RepurposeOptions> & { preset?: string } {
    const { source_id: _a, source_ids: _b, auto_repurpose: _c, concurrency: _d, file_path: _e, options, ...rest } = b;
    return { ...rest, ...(options && typeof options === "object" ? options : {}) } as Partial<RepurposeOptions> & { preset?: string };
  }
  private filters(p: URLSearchParams): SourceFilters {
    const o = p.get("orientation"), f: SourceFilters = { min_views: num(p.get("min_views"), "min_views"), min_likes: num(p.get("min_likes"), "min_likes"), min_duration: num(p.get("min_duration"), "min_duration"), max_duration: num(p.get("max_duration"), "max_duration"), since_days: num(p.get("since_days"), "since_days"), region: p.get("region") || undefined };
    if (o) { if (!["portrait", "landscape", "square"].includes(o)) throw new StudioError("bad_request", "\"orientation\" must be portrait, landscape or square."); f.orientation = o as SourceFilters["orientation"]; }
    if (p.get("cc_only") === "true") f.cc_only = true;
    return f;
  }
  private platform<T extends string = never>(v: string | null, also?: T): SourcePlatform | "all" | T {
    if (!v || v === "all") return "all";
    if (v === also) return also;
    if (!SOURCE_PLATFORMS.some(p => p.id === v)) throw new StudioError("bad_request", `Unknown platform "${v}". Use one of: ${SOURCE_PLATFORMS.map(p => p.id).join(", ")}, ${also ? `${also}, ` : ""}all.`);
    return v as SourcePlatform;
  }

  private async route(q: http.IncomingMessage, r: http.ServerResponse, url: URL, p: string): Promise<void> {
    const s = this.d.service, P = url.searchParams, get = q.method === "GET" || q.method === "HEAD", post = q.method === "POST";
    let m: RegExpExecArray | null;
    if (get && (p === "/api" || p === "/")) return this.json(r, 200, { app: "CLStudioVDL", version: this.d.version, routes: ROUTES });

    if (get && p === "/api/discovery/trends") {
      const keyword = P.get("keyword") ?? "", mode = (P.get("mode") || (keyword ? "keyword" : "trending")) as DiscoveryMode;
      if (!["trending", "keyword", "hashtag", "creator", "niche"].includes(mode)) throw new StudioError("bad_request", "\"mode\" must be trending, keyword, hashtag, creator or niche.");
      return this.json(r, 200, await s.trends({ platform: this.platform(P.get("platform"), "free"), mode, keyword, limit: num(P.get("limit"), "limit"), ...this.filters(P) } as TrendQuery));
    }
    if (post && p === "/api/discovery/fetch") {
      const b = await this.body(q);
      if (b.watch_id) return this.json(r, 200, await s.runWatch(text(b.watch_id, "watch_id")));
      return this.json(r, 200, await s.links(Array.isArray(b.urls) ? b.urls.map(String).join("\n") : text(b.url, "url")));
    }
    if (get && p === "/api/discovery/queue") {
      const pl = this.platform(P.get("platform")), f = P.get("has_file");
      return this.json(r, 200, s.queue({ ...this.filters(P), platform: pl, rights_status: (P.get("rights_status") ?? "") as QueueQuery["rights_status"], q: P.get("q") ?? undefined, has_file: f === null ? undefined : f === "true", page: num(P.get("page"), "page"), per_page: num(P.get("per_page"), "per_page") ?? num(P.get("limit"), "limit"), sort: (P.get("sort") ?? undefined) as QueueQuery["sort"] }));
    }
    if (post && p === "/api/downloads") {
      const b = await this.body(q);
      return this.json(r, 202, publicJob(s.download([text(b.source_id, "source_id")], { auto_repurpose: b.auto_repurpose === true, options: this.options(b) }, false)));
    }
    if (post && p === "/api/downloads/batch") {
      const b = await this.body(q);
      return this.json(r, 202, publicJob(s.download(this.ids(b.source_ids), { auto_repurpose: b.auto_repurpose === true, options: this.options(b), concurrency: b.concurrency === undefined ? undefined : num(String(b.concurrency), "concurrency") }, true)));
    }
    if (post && p === "/api/repurpose") {
      const b = await this.body(q);
      let ids: string[];
      if (b.file_path !== undefined) {
        const f = text(b.file_path, "file_path");
        if (!path.isAbsolute(f) || !fs.existsSync(f)) throw new StudioError("bad_request", "\"file_path\" must be the full path of a video on this computer.");
        const u = await s.upload([f]), v = [...u.added, ...u.known][0];
        ids = [v.id];
        // a new file has no rights record yet: the answer tells which source a person has to confirm in the app
        try { s.library.requireRights(v.id); } catch (e) { const i = errorInfo(e); return this.json(r, 403, { error: { code: i.code, message: i.message, hint: i.hint, source_id: v.id } }); }
      } else ids = b.source_ids !== undefined ? this.ids(b.source_ids) : [text(b.source_id, "source_id")];
      return this.json(r, 202, publicJob(s.repurpose(ids, this.options(b))));
    }
    if (get && p === "/api/jobs") return this.json(r, 200, { jobs: s.jobs.list().slice(0, 100).map(j => ({ job_id: j.job_id, type: j.type, status: j.status, created_at: j.created_at, updated_at: j.updated_at, summary: j.summary })) });
    if ((m = /^\/api\/jobs\/(job_\w+)$/.exec(p)) && get) return this.json(r, 200, publicJob(s.job(m[1])));
    if ((m = /^\/api\/jobs\/(job_\w+)\/(cancel|retry)$/.exec(p)) && post) return this.json(r, 202, publicJob(m[2] === "cancel" ? s.jobs.cancel(m[1]) : s.jobs.retry(m[1])));
    if ((m = /^\/api\/exports\/(job_\w+)\/zip$/.exec(p)) && get) { const z = await s.zip(m[1]); return this.file(q, r, z.file, "application/zip", `${m[1]}.zip`); }
    if ((m = /^\/api\/files\/([\w.-]+)$/.exec(p)) && get) {
      // only finished clips have a link; the name is looked up in the jobs, never used as a path
      const o = s.jobs.list().flatMap(j => j.items.flatMap(i => i.clips.flatMap(c => c.outputs))).find(x => path.basename(x.file) === m![1]);
      if (!o || !fs.existsSync(o.file)) throw new StudioError("not_found", "There is no such file.");
      return this.file(q, r, o.file, "video/mp4", path.basename(o.file));
    }
    if (!p.startsWith("/api")) throw new StudioError("not_found", "Nothing here. The API starts at /api.");
    // the path exists, but only for another method (GET instead of POST …)
    const ways = ROUTES.filter(x => new RegExp(`^${x.split(" ")[1].replace(/\{\w+\}/g, "[^/]+")}$`).test(p)).map(x => x.split(" ")[0]);
    if (ways.length && !ways.includes(q.method === "HEAD" ? "GET" : q.method ?? "")) return this.json(r, 405, { error: { code: "method_not_allowed", message: `${q.method} is not possible here.` } });
    throw new StudioError("not_found", "There is no such route. GET /api shows the list.");
  }

  /** A file, also in parts (Range), so players can jump and broken downloads can go on. */
  private file(q: http.IncomingMessage, r: http.ServerResponse, f: string, type: string, name: string): void {
    const size = fs.statSync(f).size, m = /^bytes=(\d*)-(\d*)$/.exec(q.headers.range ?? "");
    let a = 0, b = size - 1, part = false;
    if (m && (m[1] || m[2])) {
      if (m[1]) { a = Number(m[1]); b = m[2] ? Math.min(b, Number(m[2])) : b; } else a = Math.max(0, size - Number(m[2]));
      if (a > b) { r.writeHead(416, { "Content-Range": `bytes */${size}` }); r.end(); return; }
      part = true;
    }
    r.writeHead(part ? 206 : 200, { "Content-Type": type, "Content-Length": String(b - a + 1), "Accept-Ranges": "bytes", "Content-Disposition": `attachment; filename="${name}"`, ...(part ? { "Content-Range": `bytes ${a}-${b}/${size}` } : {}) });
    if (q.method === "HEAD") { r.end(); return; }
    fs.createReadStream(f, { start: a, end: b }).on("error", () => r.destroy()).pipe(r);
  }
}
