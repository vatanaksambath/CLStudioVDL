// TikHub (tikhub.io): a paid service with one key for Douyin, Kuaishou, Xiaohongshu, Bilibili, TikTok and Instagram.
// The user brings their own key and pays TikHub per request; the app never buys anything.
import type { SourcePlatform, SourceVideo } from "../../../shared/studio";
import { StudioError } from "../http";
import { awemeFiles, first, instaFiles, kuaishouFiles, topicsIn, videosIn, walk, xhsFiles, type J } from "./normalize";
import { notAllowed } from "./dtk";
import type { AdapterContext, DiscoverInput, MediaLink, SourceAdapter } from "./types";

type Q = Record<string, string | number | undefined>;
async function api(c: AdapterContext, path: string, q: Q | null, signal?: AbortSignal, body?: J): Promise<unknown> {
  const qs = q ? `?${Object.entries(q).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&")}` : "";
  const r = await c.http<J>(`${c.studio().tikhubBase.replace(/\/+$/, "")}/api/v1/${path}${qs}`, { method: body ? "POST" : "GET", body, signal, service: "TikHub", timeoutMs: 60_000, gapMs: 150, headers: { Authorization: `Bearer ${c.secret("tikhub") ?? ""}` } });
  const code = Number(r.code ?? 200);
  if (code !== 200 && code !== 0) throw new StudioError(code === 404 ? "not_found" : "server", `TikHub: ${String(first(r, "message_zh", "message", "detail") ?? code)}`);
  return r.data ?? r;
}

/** 0 = any time, 1 = last day, 7 = last week, 180 = last half year (Douyin and TikTok search). */
const recency = (days?: number) => (!days || days > 180 ? 0 : days <= 1 ? 1 : days <= 7 ? 7 : 180);
const tag = (s: string) => s.trim().replace(/^#/, "").replace(/\s+/g, "");
const last = (s: string) => s.replace(/[/?].*$/, "") || s;
const idFrom = (link: string, re: RegExp) => re.exec(link)?.[1] ?? last(link.replace(/^@/, "").trim());

async function hashtagId(c: AdapterContext, p: "douyin" | "tiktok", name: string, signal?: AbortSignal): Promise<string> {
  const r = p === "douyin" ? await api(c, "douyin/search/fetch_challenge_search_v2", null, signal, { keyword: name, cursor: 0 }) : await api(c, "tiktok/app/v3/fetch_hashtag_search_result", { keyword: name, offset: 0, count: 10 }, signal);
  const all = walk(r, o => !!o.cid && !!(o.cha_name || o.title)), hit = all.find(x => String(x.cha_name ?? x.title).toLowerCase() === name.toLowerCase()) ?? all[0];
  if (!hit) throw new StudioError("not_found", `No hashtag #${name} found.`);
  return String(hit.cid);
}

async function find(q: DiscoverInput, c: AdapterContext): Promise<unknown> {
  const n = Math.min(50, Math.max(10, q.limit)), kw = q.keyword.trim(), s = q.signal, d = q.filters;
  switch (q.platform) {
    case "douyin":
      if (q.mode === "trending") return api(c, "douyin/billboard/fetch_hot_total_video_list", null, s, { page: 1, page_size: n, date_window: (d.since_days ?? 1) <= 1 ? 24 : 72, sub_type: 1001, tags: [] });
      if (q.mode === "creator") return api(c, "douyin/app/v3/fetch_user_post_videos", { sec_user_id: idFrom(kw, /\/user\/([\w-]+)/), max_cursor: 0, count: n }, s);
      if (q.mode === "hashtag") return api(c, "douyin/app/v3/fetch_hashtag_video_list", { ch_id: await hashtagId(c, "douyin", tag(kw), s), cursor: 0, sort_type: 0, count: n }, s);
      return api(c, "douyin/search/fetch_video_search_v2", null, s, { keyword: kw, cursor: 0, sort_type: "0", publish_time: String(recency(d.since_days)), filter_duration: (d.max_duration ?? 999) <= 60 ? "0-1" : "0", content_type: "1", search_id: "", backtrace: "" });
    case "tiktok":
      if (q.mode === "trending") return api(c, "tiktok/web/fetch_explore_post", { categoryType: "120", count: Math.min(30, n) }, s);
      if (q.mode === "creator") return api(c, "tiktok/app/v3/fetch_user_post_videos", { unique_id: idFrom(kw, /@([\w.-]+)/), max_cursor: 0, count: n, sort_type: 0 }, s);
      if (q.mode === "hashtag") return api(c, "tiktok/app/v3/fetch_hashtag_video_list", { ch_id: await hashtagId(c, "tiktok", tag(kw), s), cursor: 0, count: n, region: d.region }, s);
      return api(c, "tiktok/app/v3/fetch_video_search_result", { keyword: kw, offset: 0, count: Math.min(30, n), sort_type: 0, publish_time: recency(d.since_days), region: d.region }, s);
    case "kuaishou":
      if (q.mode === "trending") return api(c, "kuaishou/app/fetch_hot_board_detail", { boardType: 1, boardId: 1 }, s);
      if (q.mode === "creator") return api(c, "kuaishou/app/fetch_user_post_v2", { user_id: idFrom(kw, /\/profile\/([\w-]+)/) }, s);
      return api(c, "kuaishou/app/search_video_v2", { keyword: q.mode === "hashtag" ? `#${tag(kw)}` : kw }, s);
    case "xiaohongshu":
      if (q.mode === "trending") return api(c, "xiaohongshu/web_v3/fetch_homefeed", { num: Math.min(40, n), category: "homefeed_recommend" }, s);
      if (q.mode === "creator") return api(c, "xiaohongshu/app_v2/get_user_posted_notes", /^https?:/.test(kw) ? { share_text: kw } : { user_id: kw }, s);
      return api(c, "xiaohongshu/app_v2/search_notes", { keyword: q.mode === "hashtag" ? `#${tag(kw)}` : kw, page: 1, note_type: "视频笔记", time_filter: (d.since_days ?? 999) <= 1 ? "一天内" : (d.since_days ?? 999) <= 7 ? "一周内" : (d.since_days ?? 999) <= 180 ? "半年内" : "不限" }, s);
    case "bilibili":
      if (q.mode === "trending") return api(c, "bilibili/web/fetch_com_popular", { pn: 1 }, s);
      if (q.mode === "creator") return api(c, "bilibili/web/fetch_user_post_videos", { uid: idFrom(kw, /space\.bilibili\.com\/(\d+)/), pn: 1, ps: Math.min(30, n), order: "pubdate" }, s);
      return api(c, "bilibili/web/fetch_general_search", { keyword: kw.replace(/^#/, ""), order: "click", page: 1, page_size: Math.min(42, n), duration: (d.max_duration ?? 9999) <= 600 ? 1 : 0, pubtime_begin_s: d.since_days ? Math.floor(c.now() / 1000 - d.since_days * 86_400) : undefined, pubtime_end_s: d.since_days ? Math.floor(c.now() / 1000) : undefined }, s);
    case "instagram":
      if (q.mode === "trending") return api(c, "instagram/v3/get_explore", {}, s);
      if (q.mode === "creator") return api(c, "instagram/v2/fetch_user_reels", { username: idFrom(kw, /instagram\.com\/([\w.]+)/) }, s);
      if (q.mode === "hashtag") return api(c, "instagram/v2/fetch_hashtag_posts", { keyword: tag(kw), feed_type: "clips" }, s);
      return api(c, "instagram/v2/search_reels", { keyword: kw }, s);
    default: throw new StudioError("not_supported", `TikHub cannot search ${q.platform} here.`);
  }
}

const one = (p: SourcePlatform, id: string, url: string, c: AdapterContext, s?: AbortSignal): Promise<unknown> => {
  switch (p) {
    case "douyin": return api(c, "douyin/app/v3/fetch_one_video", { aweme_id: id }, s);
    case "tiktok": return api(c, "tiktok/app/v3/fetch_one_video", { aweme_id: id }, s);
    case "kuaishou": return api(c, "kuaishou/app/fetch_one_video_by_url", { share_text: url }, s);
    case "xiaohongshu": return api(c, "xiaohongshu/app_v2/get_video_note_detail", /xsec_token/.test(url) ? { share_text: url } : { note_id: id }, s);
    case "bilibili": return api(c, "bilibili/web/fetch_one_video", { bv_id: id }, s);
    case "instagram": return api(c, "instagram/v2/fetch_post_info", { code_or_url: id }, s);
    default: throw new StudioError("not_supported", `TikHub cannot open ${p} links here.`);
  }
};

export const tikhub: SourceAdapter = {
  id: "tikhub", name: "TikHub", kind: "paid-service", platforms: ["douyin", "kuaishou", "xiaohongshu", "bilibili", "tiktok", "instagram"],
  files: ["douyin", "kuaishou", "xiaohongshu", "tiktok", "instagram"],          // Bilibili streams picture and sound separately: attach the file
  topicPlatforms: ["douyin", "kuaishou", "bilibili", "tiktok"],
  missing: c => (c.secret("tikhub") ? null : "Add your TikHub key in Repurpose → Sources (tikhub.io, paid per request)."),
  modes: () => ["trending", "keyword", "hashtag", "creator"],
  async check(c) {
    const left = first(await api(c, "tikhub/user/get_user_info", {}), "user_data.balance", "balance", "data.user_data.balance"), n = Number(left);
    return `The TikHub key works${left !== undefined && left !== null && left !== "" && Number.isFinite(n) ? `. Credit left: $${n.toFixed(2)}` : ""}.`;
  },
  async discover(q, c): Promise<SourceVideo[]> { return videosIn(q.platform, await find(q, c)); },
  async byLink(ref, c, signal) {
    const v = videosIn(ref.platform, await one(ref.platform, ref.id, ref.url, c, signal))[0];
    if (!v) throw new StudioError("not_found", "No video found behind this link. It may be a picture post, private or deleted.");
    return v;
  },
  async topics(p, _region, c, signal) {
    const path: Partial<Record<SourcePlatform, [string, Q]>> = { douyin: ["douyin/app/v3/fetch_hot_search_list", {}], kuaishou: ["kuaishou/web/fetch_kuaishou_hot_list_v2", { board_type: "1" }], bilibili: ["bilibili/web/fetch_hot_search", { limit: 20 }], tiktok: ["tiktok/web/fetch_trending_searchwords", {}] };
    const x = path[p];
    return x ? topicsIn(p, await api(c, x[0], x[1], signal)) : [];
  },
  async media(v, own, c, signal): Promise<MediaLink | null> {
    const data = await one(v.platform, v.video_id, v.source_url, c, signal);
    if (v.platform === "douyin" || v.platform === "tiktok") {
      const f = awemeFiles(data), headers = { Referer: v.platform === "douyin" ? "https://www.douyin.com/" : "https://www.tiktok.com/" };
      if (!own && !f.allowed) throw notAllowed();
      const l = own ? [...f.clean, ...f.marked] : f.marked;
      return l.length ? { url: l[0], more: l.slice(1), headers } : null;
    }
    const l = v.platform === "kuaishou" ? kuaishouFiles(data) : v.platform === "xiaohongshu" ? xhsFiles(data) : instaFiles(data);
    return l.length ? { url: l[0], more: l.slice(1), ...(v.platform === "xiaohongshu" ? { headers: { Referer: "https://www.xiaohongshu.com/" } } : {}) } : null;
  },
};
