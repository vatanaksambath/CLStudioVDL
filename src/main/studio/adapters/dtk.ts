// Your own server of the open-source project Douyin_TikTok_Download_API (Apache-2.0), version 4 or 5.
// It uses the cookies you gave to that server, so nothing goes through a paid service. Douyin and TikTok (version 4 also Bilibili links).
import { StudioError, type ErrorCode } from "../http";
import { awemeFiles, first, links, topicsIn, videosIn, type J } from "./normalize";
import type { AdapterContext, DiscoverInput, SourceAdapter } from "./types";

const SERVICE = "Your Douyin/TikTok server";
const base = (c: AdapterContext) => c.studio().dtkBase.trim().replace(/\/+$/, "");
const headers = (c: AdapterContext): Record<string, string> => { const k = c.secret("dtk"); return k ? { "X-API-Key": k } : {}; };

const CODES: Record<string, ErrorCode> = {
  UNAUTHENTICATED: "auth", FORBIDDEN_SCOPE: "auth", IDENTITY_LOGIN_REQUIRED: "cookie_expired", IDENTITY_POOL_EXHAUSTED: "cookie_expired", RATE_LIMITED: "rate_limited", QUEUE_FULL: "rate_limited",
  NOT_FOUND: "not_found", CONTENT_PRIVATE: "private", MEDIA_WITHHELD: "private", INVALID_URL: "bad_request", INVALID_PARAM: "bad_request", UNSUPPORTED_CONTENT: "not_supported", NOT_CONFIGURED: "not_supported",
  UPSTREAM_RISK_CONTROL: "server", UPSTREAM_UNREACHABLE: "server", UPSTREAM_CHANGED: "server", SIGNING_FAILED: "server", ENDPOINT_CIRCUIT_OPEN: "server", INTERNAL: "server",
};
function fail(e: unknown): StudioError {
  const code = String(first(e, "code") ?? ""), msg = String(first(e, "message") ?? "The server could not do it"), wait = Number(first(e, "retry_after", "details.retry_after")) || undefined;
  return new StudioError(CODES[code] ?? "server", `${SERVICE}: ${msg}`, { retryAfter: wait, ...(first(e, "retryable") === false ? { retryable: false } : {}),
    ...(CODES[code] === "cookie_expired" ? { hint: "Add a fresh cookie / account on your server, or use another source." } : {}) });
}

const versions = new Map<string, { v: 4 | 5; at: number }>();
/** Version 5 has /api/v1/auth/me; version 4 answers 404 there. */
export async function dtkVersion(c: AdapterContext, signal?: AbortSignal): Promise<4 | 5> {
  const b = base(c), have = versions.get(b);
  if (have && c.now() - have.at < 600_000) return have.v;
  let v: 4 | 5 = 5;
  try { await c.http(`${b}/api/v1/auth/me`, { headers: headers(c), service: SERVICE, signal, retries: 0, timeoutMs: 8000 }); }
  catch (e) {
    if (!(e instanceof StudioError)) throw e;
    if (e.code === "not_found") v = 4;
    else if (e.o.status === undefined && e.code !== "bad_response") throw e;           // not running / not reachable
  }
  versions.set(b, { v, at: c.now() });
  return v;
}

/** Version 5 answers {success, data}, or a task id when the work takes longer. */
async function v5(c: AdapterContext, path: string, o: { method?: "GET" | "POST"; body?: unknown; signal?: AbortSignal } = {}): Promise<unknown> {
  const call = (p: string, q = o) => c.http<J>(`${base(c)}/api/v1/${p}`, { ...q, headers: headers(c), service: SERVICE, timeoutMs: 45_000, retries: 1 });
  let r = await call(path);
  const id = first(r, "data.task_id");
  if (r.success === false) throw fail(r.error);
  if (!id || first(r, "data.items", "data.content_id")) return r.data;
  for (let i = 0; i < 60; i++) {
    await c.wait(Math.min(4000, 800 + i * 400), o.signal);
    r = await call(`tasks/${String(id)}`, { signal: o.signal });
    const st = first(r, "data.state");
    if (st === "failed") throw fail(first(r, "data.error"));
    if (st === "done") return first(r, "data.data");
  }
  throw new StudioError("timeout", `${SERVICE} is still working on it. Try again in a few minutes.`);
}
const v4 = (c: AdapterContext, path: string, signal?: AbortSignal) => c.http(`${base(c)}/api/${path}`, { service: SERVICE, signal, timeoutMs: 45_000, retries: 1 });

export const dtk: SourceAdapter = {
  id: "dtk", name: "Your own Douyin/TikTok server", kind: "own-server", platforms: ["douyin", "tiktok", "bilibili"], topicPlatforms: ["douyin"],
  missing: c => (base(c) ? null : "Add the address of your own Douyin_TikTok_Download_API server in Repurpose → Sources."),
  modes: p => (p === "douyin" ? ["creator"] : p === "tiktok" ? ["keyword", "hashtag", "creator"] : []),

  async check(c) {
    versions.delete(base(c));
    if (await dtkVersion(c) === 4) return "Your server works (version 4): it opens links and creators.";
    await c.http(`${base(c)}/api/v1/auth/me`, { headers: headers(c), service: SERVICE, retries: 0, timeoutMs: 8000 });
    return "Your server works (version 5): links, creators, TikTok search and Douyin hot topics.";
  },

  async discover(q: DiscoverInput, c) {
    const v = await dtkVersion(c, q.signal), n = Math.min(35, Math.max(5, q.limit)), kw = encodeURIComponent(q.keyword.trim().replace(/^#/, ""));
    const who = /^https?:/.test(q.keyword) ? q.keyword : q.platform === "douyin" ? `https://www.douyin.com/user/${q.keyword}` : `https://www.tiktok.com/@${q.keyword.replace(/^@/, "")}`;
    if (v === 4) {
      if (q.mode !== "creator") throw new StudioError("not_supported", `${SERVICE} is version 4: it can only open links and creators. Version 5 can also search TikTok.`);
      if (q.platform === "douyin") return videosIn("douyin", await v4(c, `douyin/web/fetch_user_post_videos?sec_user_id=${encodeURIComponent(who.split("/user/")[1] ?? q.keyword)}&max_cursor=0&count=${n}`, q.signal));
      const sec = await v4(c, `tiktok/web/get_sec_user_id?url=${encodeURIComponent(who)}`, q.signal);
      return videosIn("tiktok", await v4(c, `tiktok/web/fetch_user_post?secUid=${encodeURIComponent(String(first(sec, "data") ?? ""))}&cursor=0&count=${n}&coverFormat=2`, q.signal));
    }
    let path: string;
    if (q.mode === "creator") path = `${q.platform}/user/posts?url=${encodeURIComponent(who)}&count=${n}&wait=20`;
    else if (q.mode === "hashtag") {
      const h = await v5(c, `tiktok/hashtag?name=${kw}&wait=20`, { signal: q.signal }), id = first(h, "hashtag_id", "id", "challenge_id");
      if (!id) throw new StudioError("not_found", `TikTok has no hashtag #${q.keyword.replace(/^#/, "")}.`);
      path = `tiktok/hashtag/posts?hashtag_id=${String(id)}&count=${n}&wait=20`;
    } else path = `tiktok/search/posts?keyword=${kw}&count=${n}&wait=20`;
    return videosIn(q.platform, await v5(c, path, { signal: q.signal }));
  },

  async byLink(ref, c, signal) {
    const data = await dtkVersion(c, signal) === 4 ? await v4(c, `hybrid/video_data?url=${encodeURIComponent(ref.url)}&minimal=false`, signal) : await v5(c, "parse?wait=20", { method: "POST", body: { url: ref.url }, signal });
    const v = videosIn(ref.platform, data)[0];
    if (!v) throw new StudioError("not_supported", "This link is a picture post, not a video.");
    return v;
  },

  async topics(p, _region, c, signal) {
    if (await dtkVersion(c, signal) === 4) throw new StudioError("not_supported", `${SERVICE} is version 4: hot topics need version 5.`);
    return topicsIn(p, await v5(c, `${p}/trending?board=hot&wait=20`, { signal }));
  },

  async media(v, own, c, signal) {
    if (v.platform === "bilibili") return null;
    const referer: Record<string, string> = v.platform === "douyin" ? { Referer: "https://www.douyin.com/" } : { Referer: "https://www.tiktok.com/" };
    if (await dtkVersion(c, signal) === 4) {
      const f = awemeFiles(await v4(c, `hybrid/video_data?url=${encodeURIComponent(v.source_url)}&minimal=false`, signal));
      if (own) return f.clean.length ? { url: f.clean[0], more: [...f.clean.slice(1), ...f.marked], headers: referer } : null;
      if (!f.allowed) throw notAllowed();
      return f.marked.length ? { url: f.marked[0], more: f.marked.slice(1), headers: referer } : null;
    }
    if (!own) return null;                          // version 5 stores only the clean stream, which is for the user's own videos
    try {
      const r = await v5(c, "downloads", { method: "POST", body: { url: v.source_url }, signal }), id = first(r, "download_id");
      for (let i = 0; id && i < 150; i++) {
        const d = first(await c.http<J>(`${base(c)}/api/v1/downloads/${String(id)}`, { headers: headers(c), service: SERVICE, signal }), "data") as J | undefined, st = String(first(d, "state", "status") ?? "");
        if (/done|completed|partial/.test(st)) {
          const name = ((first(d, "files") ?? []) as J[]).find(x => /video/i.test(String(x.kind ?? x.name ?? "")))?.name;
          if (name) return { url: `${base(c)}/api/v1/downloads/${String(id)}/files/${encodeURIComponent(String(name))}`, headers: headers(c) };
          break;
        }
        if (/failed|cancelled/.test(st)) break;
        await c.wait(2000, signal);
      }
    } catch (e) { if (!(e instanceof StudioError) || e.code === "cancelled") throw e; /* no download part installed: use the link below */ }
    const data = await v5(c, "parse?wait=20", { method: "POST", body: { url: v.source_url }, signal });
    if (first(data, "media.access.session_bound")) return null;
    const l = links(first(data, "media.video"));
    return l.length ? { url: l[0], more: l.slice(1), headers: referer } : null;
  },
};
export const notAllowed = () => new StudioError("download_not_allowed", "The creator switched downloads off for this video.", { retryable: false, hint: "Ask them for the original file, then use \"Attach file\"." });
