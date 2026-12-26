// Understands links from every supported platform, also inside a whole share text ("3.20 abc:/ … https://v.douyin.com/xyz/ copy this…").
import type { SourcePlatform } from "../../shared/studio";
import { StudioError } from "./http";

export interface LinkRef {
  platform: SourcePlatform;
  kind: "video" | "creator" | "short" | "page";   // short = share link that points to the real one
  id: string;                    // video id, creator name / id, or "" when unknown
  url: string;                   // clean link without tracking parts
}

const HOSTS: [RegExp, SourcePlatform][] = [
  [/^(www\.)?archive\.org$/, "archive"], [/^commons\.(m\.)?wikimedia\.org$/, "commons"], [/^images\.nasa\.gov$/, "nasa"],
  [/(^|\.)(douyin|iesdouyin)\.com$/, "douyin"], [/(^|\.)(kuaishou|chenzhongtech|gifshow)\.com$/, "kuaishou"],
  [/(^|\.)(xiaohongshu\.com|xhslink\.com)$/, "xiaohongshu"], [/(^|\.)(bilibili\.com|b23\.tv)$/, "bilibili"],
  [/(^|\.)tiktok\.com$/, "tiktok"], [/(^|\.)instagram\.com$/, "instagram"],
  [/(^|\.)(facebook\.com|fb\.watch|fb\.com)$/, "facebook"], [/(^|\.)(youtube\.com|youtu\.be)$/, "youtube"],
];
const SHORT = /^(v\.douyin\.com|vm\.tiktok\.com|vt\.tiktok\.com|v\.kuaishou\.com|xhslink\.com|b23\.tv|fb\.watch)$/;
const VIDEO_FILE = /\.(mp4|mov|m4v|webm|mkv)$/i;

export const platformOf = (host: string): SourcePlatform | null => HOSTS.find(([re]) => re.test(host.toLowerCase()))?.[1] ?? null;

/** One link -> platform, kind and id. null = not a web link. */
export function parseLink(raw: string): LinkRef | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.host.toLowerCase(), p = u.pathname.replace(/\/+$/, ""), platform = platformOf(host);
  const m = (re: RegExp) => re.exec(p)?.[1] ?? "";
  const ref = (kind: LinkRef["kind"], id: string, url: string): LinkRef => ({ platform: platform ?? "other", kind, id, url });
  const tube = platform ? null : /^\/(?:w|videos\/watch)\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[1-9A-HJ-NP-Za-km-z]{22})$/.exec(p);          // a PeerTube site can have any name
  if (tube) return { platform: "peertube", kind: "video", id: tube[1], url: `${u.origin}${p}` };
  if (!platform) { const f = p.split("/").pop() ?? ""; return ref(VIDEO_FILE.test(p) ? "video" : "page", decodeURIComponent(f.replace(/\.\w+$/, "")).slice(0, 80), u.href); }
  if (SHORT.test(host) || (platform === "tiktok" && /^\/t\//.test(p)) || (platform === "facebook" && /^\/share\//.test(p)) || (platform === "instagram" && /^\/share\//.test(p))) return ref("short", "", `${u.origin}${p}/`);
  switch (platform) {
    case "archive": { const id = m(/^\/(?:details|download|embed)\/([\w.-]+)/); return id ? ref("video", id, `https://archive.org/details/${id}`) : ref("page", "", u.href); }
    case "commons": { const id = decodeURIComponent(m(/^\/wiki\/File:(.+)$/)).replace(/_/g, " "); return id ? ref("video", id, `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(id.replace(/ /g, "_"))}`) : ref("page", "", u.href); }
    case "nasa": { const id = decodeURIComponent(m(/^\/details\/([^/]+)/)).replace(/\.html$/, ""); return id ? ref("video", id, `https://images.nasa.gov/details/${encodeURIComponent(id)}`) : ref("page", "", u.href); }
    case "douyin": {
      const id = m(/\/(?:share\/)?(?:video|note|slides)\/(\d+)/) || u.searchParams.get("modal_id") || u.searchParams.get("aweme_id") || "";
      if (/^\d+$/.test(id)) return ref("video", id, `https://www.douyin.com/video/${id}`);
      const who = m(/\/(?:share\/)?user\/([\w-]+)/);
      return who ? ref("creator", who, `https://www.douyin.com/user/${who}`) : ref("page", "", u.href);
    }
    case "kuaishou": {
      const id = m(/\/(?:short-video|fw\/photo|photo\/[\w-]+)\/([\w-]+)/) || u.searchParams.get("photoId") || "";
      if (id) return ref("video", id, `https://www.kuaishou.com/short-video/${id}`);
      const who = m(/\/profile\/([\w-]+)/);
      return who ? ref("creator", who, `https://www.kuaishou.com/profile/${who}`) : ref("page", "", u.href);
    }
    case "xiaohongshu": {
      const id = m(/\/(?:explore|discovery\/item|search_result|user\/profile\/\w+)\/([0-9a-f]{16,})/i);
      const token = u.searchParams.get("xsec_token");      // the page does not open without it
      if (id) return ref("video", id, `https://www.xiaohongshu.com/explore/${id}${token ? `?xsec_token=${encodeURIComponent(token)}&xsec_source=${encodeURIComponent(u.searchParams.get("xsec_source") ?? "pc_share")}` : ""}`);
      const who = m(/\/user\/profile\/(\w+)/);
      return who ? ref("creator", who, `https://www.xiaohongshu.com/user/profile/${who}`) : ref("page", "", u.href);
    }
    case "bilibili": {
      const id = m(/\/video\/(BV\w{10}|av\d+)/i) || m(/^\/(BV\w{10})/i);
      if (id) return ref("video", id, `https://www.bilibili.com/video/${id}`);
      const who = host.startsWith("space.") ? m(/^\/(\d+)/) : m(/\/space\/(\d+)/);
      return who ? ref("creator", who, `https://space.bilibili.com/${who}`) : ref("page", "", u.href);
    }
    case "tiktok": {
      const v = /\/@([\w.-]+)\/(?:video|photo)\/(\d+)/.exec(p);
      if (v) return ref("video", v[2], `https://www.tiktok.com/@${v[1]}/video/${v[2]}`);
      const id = m(/\/(?:v|embed(?:\/v2)?|video)\/(\d+)/);
      if (id) return ref("video", id, `https://www.tiktok.com/@_/video/${id}`);
      const who = m(/^\/@([\w.-]+)$/);
      return who ? ref("creator", who, `https://www.tiktok.com/@${who}`) : ref("page", "", u.href);
    }
    case "instagram": {
      const id = m(/\/(?:reels?|p|tv)\/([\w-]+)/);
      if (id && !/^(audio|explore)$/.test(id)) return ref("video", id, `https://www.instagram.com/reel/${id}/`);
      const who = m(/^\/([\w.]+)$/) || m(/^\/([\w.]+)\/reels$/);
      return who && !/^(explore|reels|accounts|stories)$/.test(who) ? ref("creator", who, `https://www.instagram.com/${who}/`) : ref("page", "", u.href);
    }
    case "facebook": {
      const id = m(/\/reel\/(\d+)/) || m(/\/videos\/(?:[^/]+\/)?(\d+)/) || (/^\/(watch|video\.php)/.test(p) ? u.searchParams.get("v") ?? "" : "");
      if (/^\d+$/.test(id)) return ref("video", id, `https://www.facebook.com/reel/${id}`);
      const who = p === "/profile.php" ? u.searchParams.get("id") ?? "" : m(/^\/([\w.-]+)$/) || m(/^\/([\w.-]+)\/(?:reels|videos)$/);
      return who && !/^(watch|reel|groups|marketplace|share)$/.test(who) ? ref("creator", who, `https://www.facebook.com/${who}`) : ref("page", "", u.href);
    }
    case "youtube": {
      const id = host === "youtu.be" ? m(/^\/([\w-]{11})/) : m(/\/(?:shorts|embed|live|v)\/([\w-]{11})/) || (p === "/watch" ? u.searchParams.get("v") ?? "" : "");
      if (/^[\w-]{11}$/.test(id)) return ref("video", id, /\/shorts\//.test(p) ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`);
      const who = m(/^\/(@[^/]+)/) || m(/^\/channel\/(UC[\w-]+)/) || m(/^\/(?:c|user)\/([^/]+)/);
      return who ? ref("creator", decodeURIComponent(who), `https://www.youtube.com/${who.startsWith("@") ? who : who.startsWith("UC") ? `channel/${who}` : `c/${who}`}`) : ref("page", "", u.href);
    }
  }
  return ref("page", "", u.href);
}

/** Every link inside a pasted text, in order, without repeats. */
export function findLinks(text: string): LinkRef[] {
  const out: LinkRef[] = [];
  for (const m of text.matchAll(/https?:\/\/[^\s"'<>，。！？、；）】》]+/gi)) {
    const r = parseLink(m[0].replace(/[),.;:!?\]}]+$/, ""));
    if (r && !out.some(x => x.url === r.url)) out.push(r);
  }
  return out;
}

/** Follows a share link (v.douyin.com, vm.tiktok.com, b23.tv…) to the real page: only the redirect is read, never the page itself. */
export async function expandShort(ref: LinkRef, fetchImpl: typeof fetch = fetch, signal?: AbortSignal): Promise<LinkRef> {
  let cur = ref;
  for (let i = 0; i < 4 && cur.kind === "short"; i++) {
    let loc: string | null = null;
    try {
      const t = AbortSignal.timeout(15_000);
      const r = await fetchImpl(cur.url, { redirect: "manual", headers: { "User-Agent": "Mozilla/5.0" }, signal: signal ? AbortSignal.any([signal, t]) : t });
      loc = r.headers.get("location");
      await r.body?.cancel().catch(() => undefined);
    } catch { if (signal?.aborted) throw new StudioError("cancelled", "Stopped."); throw new StudioError("network", `Could not open the share link ${cur.url}`, { hint: "Open it in your browser and paste the long link instead." }); }
    const next = loc ? parseLink(new URL(loc, cur.url).href) : null;
    if (!next || next.platform !== ref.platform) break;        // never follow a share link to another website
    cur = next;
  }
  if (cur.kind === "short" || cur.kind === "page") throw new StudioError("not_found", "This share link does not lead to a video. It may have expired.", { hint: "Open it in your browser and paste the long link." });
  return cur;
}
