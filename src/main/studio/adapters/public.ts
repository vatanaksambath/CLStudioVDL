// Sources without any key: Bilibili's public popular list and video page data, TikTok and YouTube link previews (official oEmbed),
// direct links to a video file, and JSON feeds of licensed libraries.
import type { SourcePlatform, SourceVideo } from "../../../shared/studio";
import { StudioError } from "../http";
import { count, first, links, makeSource, seconds, topicsIn, videosIn, walk, when, type J } from "./normalize";
import type { AdapterContext, SourceAdapter } from "./types";

async function biliGet(c: AdapterContext, url: string, signal?: AbortSignal): Promise<J> {
  const r = await c.http<J>(url, { service: "Bilibili", signal, gapMs: 1500, headers: { Referer: "https://www.bilibili.com/", "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36" } });
  const code = Number(r.code ?? 0);
  if (code === 0) return r;
  const msg = String(r.message ?? code);
  if (code === -404 || code === 62002 || code === 62004) throw new StudioError(code === 62002 ? "private" : "not_found", `Bilibili: this video is hidden or deleted (${msg}).`, { retryable: false });
  if (code === -412 || code === -352 || code === -799) throw new StudioError("rate_limited", `Bilibili asks to slow down (${msg}).`, { retryAfter: 120 });
  if (code === -10403) throw new StudioError("region_blocked", `Bilibili does not show this in your country (${msg}).`);
  throw new StudioError("server", `Bilibili: ${msg}`);
}

export const bilibili: SourceAdapter = {
  id: "bilibili", name: "Bilibili public pages", kind: "public", platforms: ["bilibili"], topicPlatforms: ["bilibili"],
  missing: () => null,
  modes: () => ["trending"],
  async check(c) { return `Bilibili answers: ${videosIn("bilibili", (await biliGet(c, `${c.base("bilibili")}/x/web-interface/popular?pn=1&ps=10`)).data).length} popular videos.`; },
  async discover(q, c) { return videosIn("bilibili", (await biliGet(c, `${c.base("bilibili")}/x/web-interface/popular?pn=1&ps=${Math.min(50, Math.max(10, q.limit))}`, q.signal)).data); },
  async byLink(ref, c, signal) {
    const id = /^av/i.test(ref.id) ? `aid=${ref.id.slice(2)}` : `bvid=${ref.id}`, v = videosIn("bilibili", (await biliGet(c, `${c.base("bilibili")}/x/web-interface/view?${id}`, signal)).data)[0];
    if (!v) throw new StudioError("not_found", "Bilibili: video not found.");
    return v;
  },
  async topics(p, _r, c, signal) { return topicsIn(p, await biliGet(c, `${c.base("bilibiliSearch")}/main/hotword`, signal)); },
};

export const oembed: SourceAdapter = {
  id: "oembed", name: "Link preview (official, no key)", kind: "public", platforms: ["tiktok", "youtube"],
  missing: () => null,
  modes: () => [],
  async byLink(ref, c, signal) {
    const yt = ref.platform === "youtube";
    const j = await c.http<J>(yt ? `${c.base("youtubeWeb")}/oembed?format=json&url=${encodeURIComponent(ref.url)}` : `${c.base("tiktokWeb")}/oembed?url=${encodeURIComponent(ref.url)}`, { service: yt ? "YouTube" : "TikTok", signal });
    if (!j.title && !j.author_name) throw new StudioError("not_found", "This video is private, deleted or does not exist.");
    const handle = /@([\w.-]+)/.exec(String(j.author_url ?? ""))?.[1] ?? null, w = Number(j.width), h = Number(j.height);
    return makeSource({ platform: ref.platform, video_id: ref.id, title: String(j.title ?? ""), source_url: ref.url.replace("/@_/", handle ? `/@${handle}/` : "/@_/"), author: { name: String(j.author_name ?? handle ?? ""), id: handle, url: links(j.author_url)[0] ?? null },
      thumbnail_url: links(j.thumbnail_url)[0] ?? null, orientation: yt ? (w && h ? (h > w ? "portrait" : "landscape") : null) : "portrait" });
  },
};

/** A plain link to a video file, e.g. from a stock library you pay for. */
export const direct: SourceAdapter = {
  id: "direct", name: "Direct file link", kind: "public", platforms: ["other"],
  missing: () => null,
  modes: () => [],
  async byLink(ref, c, signal) {
    if (ref.kind !== "video") throw new StudioError("not_supported", "This page is not one of the supported platforms.", { hint: "Paste a link that ends with .mp4, .mov or .webm, or add the file from your computer." });
    const u = new URL(ref.url);
    let type = "";
    try { const r = await c.fetchImpl(ref.url, { method: "HEAD", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000) }); type = r.headers.get("content-type") ?? ""; if (r.status === 404) throw new StudioError("not_found", "There is no file at this link."); }
    catch (e) { if (e instanceof StudioError) throw e; throw new StudioError("network", `Could not reach ${u.host}.`); }
    if (/^text\/html/.test(type)) throw new StudioError("not_supported", "This link opens a web page, not a video file.");
    return makeSource({ platform: "other", video_id: `${u.host}-${ref.id}`.replace(/[^\w.-]+/g, "-").slice(0, 100), title: ref.id.replace(/[-_]+/g, " "), source_url: ref.url, media_url: ref.url, author: { name: u.host, url: u.origin } });
  },
  async media(v) { return v.media_url ? { url: v.media_url } : null; },
};

/** Feeds: a JSON list of videos ({items:[…]} or […]) from a library you have the rights to. Field names: see docs/API.md. */
export const feed: SourceAdapter = {
  id: "feed", name: "Your licensed libraries (JSON feeds)", kind: "feed", platforms: ["other"],
  missing: c => (c.studio().feeds.length ? null : "Add the address of a JSON feed in Repurpose → Sources."),
  modes: () => ["trending", "keyword", "hashtag", "creator"],
  async check(c) {
    const out: string[] = [];
    for (const f of c.studio().feeds) out.push(`${f.name}: ${feedItems(await c.http(f.url, { service: f.name, retries: 0 }), f.name).length} videos`);
    return `${out.join(", ")}.`;
  },
  async discover(q, c) {
    const out: SourceVideo[] = [], errors: string[] = [];
    for (const f of c.studio().feeds) {
      try { out.push(...feedItems(await c.http(f.url, { service: f.name, signal: q.signal }), f.name)); }
      catch (e) { if (e instanceof StudioError && e.code === "cancelled") throw e; errors.push((e as Error).message); }
    }
    if (!out.length && errors.length) throw new StudioError("server", errors.join(" "));
    const w = q.keyword.toLowerCase().replace(/^[#@]/, "").trim();
    return w ? out.filter(v => `${v.title} ${v.hashtags.join(" ")} ${v.author.name}`.toLowerCase().includes(w)) : out;
  },
  async media(v) { return v.media_url ? { url: v.media_url } : null; },
};
export function feedItems(data: unknown, name: string): SourceVideo[] {
  return walk(data, o => !!first(o, "media_url", "file", "download_url", "video_url") && !!first(o, "id", "video_id", "media_url", "file", "download_url", "video_url"), 500).flatMap(o => {
    const url = links(first(o, "media_url", "file", "download_url", "video_url"))[0];
    if (!url) return [];
    const id = String(first(o, "video_id", "id") ?? url.split("/").pop()), tags = first(o, "hashtags", "tags"), a = first(o, "author.name", "author", "creator");
    return [makeSource({ platform: "other" as SourcePlatform, video_id: `${name}-${id}`.replace(/[^\p{L}\p{N}.-]+/gu, "-").slice(0, 120), title: String(first(o, "title", "name", "description") ?? id), source_url: links(first(o, "source_url", "url", "page_url"))[0] ?? url, media_url: url,
      author: { name: typeof a === "string" ? a : name }, hashtags: Array.isArray(tags) ? tags.map(String) : typeof tags === "string" ? tags.split(",") : [], duration: seconds(first(o, "duration", "length")),
      width: Number(first(o, "dimensions.width", "width")) || null, height: Number(first(o, "dimensions.height", "height")) || null, engagement: { views: count(first(o, "views", "engagement.views")), likes: count(first(o, "likes", "engagement.likes")) },
      published_at: when(first(o, "published_at", "created_at", "date")), thumbnail_url: links(first(o, "thumbnail_url", "thumbnail", "cover"))[0] ?? null, license_hint: String(first(o, "license", "rights") ?? `From your library "${name}"`) })];
  });
}
