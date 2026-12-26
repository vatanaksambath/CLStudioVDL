// Turns the very different answers of the platforms into the one SourceVideo shape.
// Services wrap the same video data in different envelopes and rename fields now and then, so this code looks for video objects
// anywhere in the answer and tries several names for each field.
import { NO_ENGAGEMENT, orientationOf, platformName, type HotTopic, type SourcePlatform, type SourceVideo } from "../../../shared/studio";

export type J = Record<string, unknown>;
const isObj = (v: unknown): v is J => !!v && typeof v === "object" && !Array.isArray(v);
const get = (o: unknown, path: string): unknown => path.split(".").reduce<unknown>((x, k) => (Array.isArray(x) ? x[Number(k)] : isObj(x) ? x[k] : undefined), o);
/** First of the paths that has a value. */
export function first(o: unknown, ...paths: string[]): unknown {
  for (const p of paths) { const v = get(o, p); if (v !== undefined && v !== null && v !== "") return v; }
  return undefined;
}
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" || typeof v === "bigint" ? String(v) : "");
const num = (v: unknown): number | null => { const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };

/** Counts as numbers: 12345, "1,234", "1.2K", "3.4M", "1.2万", "10w+", "3亿". null when unknown. */
export function count(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
  const m = /^([\d.,]+)\s*([kmbw万萬千亿億]?)\+?$/i.exec(str(v).replace(/\s*(views|likes|次播放|播放)$/i, ""));
  if (!m) return null;
  const n = Number(m[2] ? m[1].replace(/,/g, "") : m[1].replace(/,/g, ""));
  const mul: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9, w: 1e4, "万": 1e4, "萬": 1e4, "千": 1e3, "亿": 1e8, "億": 1e8 };
  return Number.isFinite(n) ? Math.round(n * (mul[m[2].toLowerCase()] ?? 1)) : null;
}
/** Dates as ISO text: seconds or milliseconds since 1970, or any date text. */
export function when(v: unknown): string | null {
  const n = num(v);
  if (n !== null && n > 1e8) return new Date(n > 1e12 ? n : n * 1000).toISOString();
  const d = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(d) ? new Date(d).toISOString() : null;
}
/** "PT1M5S", "3:25", "1:02:03" or a number -> seconds. */
export function seconds(v: unknown): number | null {
  const s = str(v), iso = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(s);
  if (iso && s !== "P") return (+(iso[1] ?? 0)) * 86400 + (+(iso[2] ?? 0)) * 3600 + (+(iso[3] ?? 0)) * 60 + +(iso[4] ?? 0);
  if (/^\d+(:\d+)+$/.test(s)) return s.split(":").reduce((a, x) => a * 60 + Number(x), 0);
  return num(v);
}
export const hashtagsIn = (text: string): string[] => [...text.matchAll(/#([\p{L}\p{M}\p{N}_]+)/gu)].map(m => m[1]);
const uniq = (a: (string | undefined | null)[]) => [...new Set(a.map(x => (x ?? "").replace(/^#|#$/g, "").replace(/\[话题\]/g, "").trim()).filter(Boolean))].slice(0, 30);
const plain = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
/** Web links as https. Addresses in the user's own network (a number or a port, e.g. their own server) stay as they are. */
const https = (u: unknown): string | null => { const s = str(u); return s ? (s.startsWith("//") ? `https:${s}` : /^http:\/\/(localhost|[\d.]+|[^/]+:\d+)(\/|$)/.test(s) ? s : s.replace(/^http:\/\//, "https://")) : null; };
/** Links from a url_list, a list of {url} or a single text. Pictures: formats every browser shows come first (some services send HEIC). */
export function links(v: unknown): string[] {
  const l = Array.isArray(v) ? v.map(x => (isObj(x) ? first(x, "url", "url_list.0", "master_url", "urlDefault", "url_default") : x)) : isObj(v) ? ((get(v, "url_list") ?? get(v, "urls") ?? [first(v, "url", "master_url")]) as unknown[]) : [v];
  return l.map(https).filter((x): x is string => !!x && /^https?:\/\//.test(x));
}
const picture = (...v: unknown[]) => { const l = v.flatMap(links); return l.find(u => !/heic|\.avif/i.test(u)) ?? l[0] ?? null; };

type Draft = Partial<Omit<SourceVideo, "author" | "engagement">> & { platform: SourcePlatform; video_id: string; author?: Partial<SourceVideo["author"]>; engagement?: Partial<SourceVideo["engagement"]>; width?: number | null; height?: number | null };
/** A complete record: unknown things are null, rights are always "unverified" until a person confirms them. */
export function makeSource(d: Draft): SourceVideo {
  const { width, height, author, engagement, ...r } = d;
  const w = width ?? r.dimensions?.width, h = height ?? r.dimensions?.height, dims = w && h ? { width: Math.round(w), height: Math.round(h) } : null;
  const title = plain(r.title ?? "").slice(0, 500);
  return {
    source_url: "", media_url: null, duration: null, region: null, published_at: null, license: null, license_hint: null, thumbnail_url: null, adapter: "", found_by: "",
    ...r,
    id: `${d.platform}_${d.video_id}`.replace(/[^\w.-]+/g, "-"),
    title: title || `${platformName(d.platform)} video`,
    hashtags: uniq([...(r.hashtags ?? []), ...hashtagsIn(title)]),
    author: { name: str(author?.name) || "unknown", id: author?.id || null, url: author?.url || null },
    engagement: { ...NO_ENGAGEMENT, ...engagement },
    dimensions: dims, orientation: dims ? orientationOf(dims.width, dims.height) : r.orientation ?? null,
    fetched_at: r.fetched_at ?? new Date().toISOString(),
    rights_status: "unverified", rights: null, thumbnail_file: null, file: null, content_hash: null, duplicate_of: null,
  };
}

/** Objects that pass the test, anywhere in the answer (does not look inside a match). */
export function walk(data: unknown, test: (o: J) => boolean, max = 300): J[] {
  const out: J[] = [], todo: unknown[] = [data];
  for (let seen = 0; todo.length && out.length < max && seen < 200_000; seen++) {
    const x = todo.shift();
    if (Array.isArray(x)) todo.push(...x);
    else if (isObj(x)) { if (test(x)) out.push(x); else todo.push(...Object.values(x).filter(v => v && typeof v === "object")); }
  }
  return out;
}

// ------------------------------------------------------------ Douyin + TikTok (app, web and self-hosted v5 shapes)
const isAweme = (o: J) => (!!(o.aweme_id || o.content_id) && !!(o.video || o.media)) || (!!o.id && isObj(o.video) && (o.desc !== undefined || o.createTime !== undefined));
function aweme(n: J, platform: "douyin" | "tiktok"): SourceVideo | null {
  const id = str(first(n, "aweme_id", "content_id", "id"));
  const album = Array.isArray(n.images) && n.images.length || n.image_post_info || n.imagePost || (n.kind && !/video/i.test(str(n.kind)));
  if (!id || album) return null;
  const handle = str(first(n, "author.unique_id", "author.uniqueId", "author.short_id")), sec = str(first(n, "author.sec_uid", "author.secUid"));
  const ms = num(first(n, "duration_ms", "video.duration", "duration"));
  const dur = ms === null ? null : n.duration_ms !== undefined || ms > 1000 ? ms / 1000 : ms;       // the app API uses milliseconds, the web API seconds
  const v = isObj(n.video) ? n.video : {};
  const title = str(first(n, "desc", "description", "title", "preview_title"));
  return makeSource({
    platform, video_id: id, title,
    source_url: platform === "douyin" ? `https://www.douyin.com/video/${id}` : `https://www.tiktok.com/@${handle || "_"}/video/${id}`,
    media_url: links(first(v, "download_addr", "downloadAddr"))[0] ?? null,        // the platform's own download file; the clean stream is never stored
    author: { name: str(first(n, "author.nickname", "author.nickName")) || handle, id: handle || sec || str(first(n, "author.uid", "author.id")) || null,
      url: platform === "douyin" ? (sec ? `https://www.douyin.com/user/${sec}` : null) : handle ? `https://www.tiktok.com/@${handle}` : null },
    hashtags: [...((n.text_extra ?? n.textExtra ?? []) as J[]).map?.(t => str(first(t, "hashtag_name", "hashtagName"))) ?? [], ...((n.cha_list ?? n.challenges ?? []) as J[]).map?.(c => str(first(c, "cha_name", "title"))) ?? [], ...((n.tags ?? []) as unknown[]).map?.(t => str(isObj(t) ? first(t, "name", "title") : t)) ?? []],
    duration: dur, width: num(first(v, "width", "play_addr.width") ?? get(n, "media.video.width")), height: num(first(v, "height", "play_addr.height") ?? get(n, "media.video.height")),
    engagement: { views: positive(count(first(n, "statistics.play_count", "stats.playCount", "stats.play_count", "statsV2.playCount"))), likes: count(first(n, "statistics.digg_count", "stats.diggCount", "stats.digg_count", "statsV2.diggCount")),
      comments: count(first(n, "statistics.comment_count", "stats.commentCount", "stats.comment_count")), shares: count(first(n, "statistics.share_count", "stats.shareCount", "stats.share_count")),
      saves: count(first(n, "statistics.collect_count", "stats.collectCount", "stats.collect_count")) },
    region: str(first(n, "region", "locationCreated")) || null, published_at: when(first(n, "create_time", "createTime", "created_at")),
    thumbnail_url: picture(first(v, "origin_cover", "originCover"), first(v, "cover"), get(n, "media.covers.0")),
  });
}
/** Douyin sends 0 views for everybody else's videos: that means "not told". */
const positive = (n: number | null) => (n ? n : null);

/** File links of a Douyin/TikTok answer: `marked` = the platform's own download file, `clean` = the stream without a mark. */
export function awemeFiles(data: unknown): { marked: string[]; clean: string[]; allowed: boolean } {
  const n = walk(data, isAweme, 1)[0] ?? {};
  const control = first(n, "video_control.allow_download", "status.allow_download", "downloadSetting");
  const allowed = !(control === false || control === 0 && n.video_control !== undefined || n.prevent_download === true || first(n, "video.prevent_download") === true || (typeof n.downloadSetting === "number" && n.downloadSetting === 3));
  return { marked: links(first(n, "video.download_addr", "video.downloadAddr")), clean: [...links(first(n, "video.play_addr", "video.playAddr")), ...links(get(n, "media.video"))], allowed };
}

// ------------------------------------------------------------ Kuaishou
const isKuaishou = (o: J) => !!(o.photo_id || o.photoId || (o.id && o.photoUrl)) && (o.caption !== undefined || o.main_mv_urls !== undefined || o.mainMvUrls !== undefined || o.photoUrl !== undefined || o.duration !== undefined);
export const kuaishouFiles = (data: unknown) => { const n = walk(data, isKuaishou, 1)[0] ?? {}; return [...links(first(n, "main_mv_urls", "mainMvUrls", "mainUrls")), ...links(first(n, "photoUrl", "photo_url"))]; };
function kuaishou(n: J): SourceVideo | null {
  const id = str(first(n, "photo_id", "photoId", "id"));
  if (!id || first(n, "single_picture", "ext_params.atlas", "atlas")) return null;
  const share = /photoId=([\w-]+)/.exec(str(n.share_info))?.[1] ?? id, uid = str(first(n, "kwaiId", "kwai_id", "user_id", "userId", "author.id"));
  const dur = num(n.duration);
  return makeSource({
    platform: "kuaishou", video_id: share, title: str(first(n, "caption", "title")), source_url: `https://www.kuaishou.com/short-video/${share}`,
    media_url: kuaishouFiles(n)[0] ?? null,
    author: { name: str(first(n, "user_name", "userName", "author.name", "user.name")), id: uid || null, url: uid ? `https://www.kuaishou.com/profile/${uid}` : null },
    hashtags: ((n.tags ?? []) as J[]).map?.(t => str(isObj(t) ? t.name : t)) ?? [], duration: dur === null ? null : dur > 1000 ? dur / 1000 : dur,
    width: num(first(n, "ext_params.w", "width", "coverWidth")), height: num(first(n, "ext_params.h", "height", "coverHeight")),
    engagement: { views: count(first(n, "view_count", "viewCount")), likes: count(first(n, "like_count", "likeCount", "realLikeCount")), comments: count(first(n, "comment_count", "commentCount")), shares: count(first(n, "forward_count", "forwardCount", "share_count")), saves: count(first(n, "collect_count", "collectCount")) },
    published_at: when(n.timestamp), thumbnail_url: picture(first(n, "cover_thumbnail_urls", "coverUrls", "cover_urls"), first(n, "coverUrl", "cover_url")),
  });
}

// ------------------------------------------------------------ Xiaohongshu
const isXhs = (o: J) => !!(o.note_id || o.noteId || o.id) && (o.type === "video" || o.note_type === "video" || o.video_info !== undefined || o.video_info_v2 !== undefined || (isObj(o.video) && (o.title !== undefined || o.desc !== undefined || o.display_title !== undefined)));
const XHS_VIDEO = ["video.media.stream.h264", "video.media.stream.h265", "video_info_v2.media.stream.h264", "video_info_v2.media.stream.h265", "video_info.media.stream.h264", "video.url_info_list", "video_info.url_info_list"];
export const xhsFiles = (data: unknown) => { const n = walk(data, isXhs, 1)[0] ?? {}; return XHS_VIDEO.flatMap(p => links(get(n, p))).concat(links(first(n, "video.url", "video_info.url"))); };
function xhs(n: J): SourceVideo | null {
  const id = str(first(n, "note_id", "noteId", "id"));
  if (!id) return null;
  const st = XHS_VIDEO.map(p => get(n, `${p}.0`)).find(isObj), uid = str(first(n, "user.userid", "user.user_id", "user.userId", "user.id")), token = str(first(n, "xsec_token", "xsecToken"));
  const ms = num(first(st, "duration") ?? first(n, "video.capa.duration", "video_info_v2.capa.duration", "video_info.duration", "video.duration"));
  const text = str(first(n, "title", "display_title", "displayTitle")), desc = str(n.desc).replace(/\[话题\]#/g, " ");
  return makeSource({
    platform: "xiaohongshu", video_id: id, title: text || desc, source_url: `https://www.xiaohongshu.com/explore/${id}${token ? `?xsec_token=${encodeURIComponent(token)}` : ""}`,
    media_url: xhsFiles(n)[0] ?? null, author: { name: str(first(n, "user.nickname", "user.nick_name", "user.name")), id: uid || null, url: uid ? `https://www.xiaohongshu.com/user/profile/${uid}` : null },
    hashtags: [...((first(n, "hash_tag", "tag_list", "topics") ?? []) as J[]).map?.(t => str(isObj(t) ? t.name : t)) ?? [], ...hashtagsIn(desc)],
    duration: ms === null ? null : ms > 1000 ? ms / 1000 : ms, width: num(first(st, "width") ?? first(n, "video.width", "video_info.width")), height: num(first(st, "height") ?? first(n, "video.height", "video_info.height")),
    engagement: { likes: count(first(n, "liked_count", "likes", "interact_info.liked_count", "interactInfo.likedCount")), comments: count(first(n, "comments_count", "interact_info.comment_count")), shares: count(first(n, "shared_count", "interact_info.share_count")), saves: count(first(n, "collected_count", "interact_info.collected_count")), views: count(first(n, "view_count")) },
    published_at: when(first(n, "timestamp", "time", "create_time", "last_update_time")), thumbnail_url: picture(first(n, "images_list", "image_list"), first(n, "cover.url_default", "cover.url", "cover")),
  });
}

// ------------------------------------------------------------ Bilibili
const isBili = (o: J) => typeof o.bvid === "string" && !!o.bvid && o.title !== undefined;
function bili(n: J): SourceVideo | null {
  const id = str(n.bvid), rot = num(get(n, "dimension.rotate")) === 1, w = num(get(n, "dimension.width")), h = num(get(n, "dimension.height")), mid = str(first(n, "owner.mid", "mid"));
  return makeSource({
    platform: "bilibili", video_id: id, title: str(n.title), source_url: `https://www.bilibili.com/video/${id}`,
    author: { name: str(first(n, "owner.name", "author")), id: mid || null, url: mid ? `https://space.bilibili.com/${mid}` : null },
    hashtags: str(n.tag).split(",").filter(Boolean), duration: seconds(first(n, "duration", "length")), width: rot ? h : w, height: rot ? w : h,
    engagement: { views: count(first(n, "stat.view", "play")), likes: count(first(n, "stat.like", "like")), comments: count(first(n, "stat.reply", "review", "comment")), shares: count(first(n, "stat.share")), saves: count(first(n, "stat.favorite", "favorites")) },
    region: str(n.pub_location) || null, published_at: when(first(n, "pubdate", "created", "ctime")), thumbnail_url: picture(n.pic),
    license_hint: num(n.copyright) === 2 ? "Bilibili marks it as a re-post: this uploader is not the maker. Find the real owner." : null,
  });
}

// ------------------------------------------------------------ Instagram
const isInsta = (o: J) => !!(o.code || o.shortcode || o.permalink) && (o.video_versions !== undefined || o.video_url !== undefined || o.is_video === true || o.media_type === 2 || o.media_type === "VIDEO" || o.product_type === "clips");
export const instaFiles = (data: unknown) => { const n = walk(data, isInsta, 1)[0] ?? {}; return [...links(n.video_versions), ...links(first(n, "video_url", "media_url"))]; };
function insta(n: J): SourceVideo | null {
  const code = str(first(n, "code", "shortcode")) || /\/(?:reel|p|tv)\/([\w-]+)/.exec(str(n.permalink))?.[1] || "";
  if (!code) return null;
  const who = str(first(n, "user.username", "owner.username", "username"));
  return makeSource({
    platform: "instagram", video_id: code, title: str(first(n, "caption.text", "caption_text", "edge_media_to_caption.edges.0.node.text") ?? (typeof n.caption === "string" ? n.caption : "")), source_url: `https://www.instagram.com/reel/${code}/`,
    media_url: instaFiles(n)[0] ?? null, author: { name: who || str(first(n, "user.full_name", "owner.full_name")), id: who || null, url: who ? `https://www.instagram.com/${who}/` : null },
    duration: num(n.video_duration), width: num(first(n, "original_width", "video_versions.0.width", "dimensions.width")), height: num(first(n, "original_height", "video_versions.0.height", "dimensions.height")),
    engagement: { views: count(first(n, "play_count", "ig_play_count", "video_play_count", "video_view_count", "view_count")), likes: count(first(n, "like_count", "edge_media_preview_like.count", "edge_liked_by.count")), comments: count(first(n, "comment_count", "comments_count", "edge_media_to_comment.count")), shares: count(first(n, "reshare_count")) },
    published_at: when(first(n, "taken_at", "taken_at_timestamp", "timestamp")), thumbnail_url: picture(first(n, "image_versions2.candidates", "image_versions.items"), first(n, "thumbnail_url", "display_url", "thumbnail_src")),
  });
}

const SHAPES: Partial<Record<SourcePlatform, [(o: J) => boolean, (n: J) => SourceVideo | null]>> = {
  douyin: [isAweme, n => aweme(n, "douyin")], tiktok: [isAweme, n => aweme(n, "tiktok")], kuaishou: [isKuaishou, kuaishou], xiaohongshu: [isXhs, xhs], bilibili: [isBili, bili], instagram: [isInsta, insta],
};
/** All videos of a platform inside any answer, without repeats. Pictures and albums are left out. */
export function videosIn(platform: SourcePlatform, data: unknown): SourceVideo[] {
  const s = SHAPES[platform];
  if (!s) return [];
  const out = new Map<string, SourceVideo>();
  for (const n of walk(data, s[0])) { const v = s[1](n); if (v && !out.has(v.id)) out.set(v.id, v); }
  return [...out.values()];
}

/** Hot search words anywhere in an answer. */
export function topicsIn(platform: SourcePlatform, data: unknown, limit = 30): HotTopic[] {
  const KEYS = ["word", "show_name", "hot_word", "hotWord", "trendingSearchWord", "keyword", "sentence", "title", "name"];
  const nodes = walk(data, o => KEYS.some(k => typeof o[k] === "string" && (o[k] as string).trim().length > 1) && !Object.values(o).some(v => Array.isArray(v) && v.length > 1 && isObj(v[0]) && KEYS.some(k => (v[0] as J)[k])));
  const seen = new Set<string>(), out: HotTopic[] = [];
  for (const n of nodes) {
    const topic = plain(str(first(n, ...KEYS)));
    if (!topic || seen.has(topic) || topic.length > 80) continue;
    seen.add(topic);
    out.push({ platform, topic, rank: out.length + 1, heat: count(first(n, "hot_value", "hotValue", "hot", "heat", "heat_score", "view_count", "viewCount", "score")), url: https(first(n, "url", "link")) });
    if (out.length >= limit) break;
  }
  return out;
}
