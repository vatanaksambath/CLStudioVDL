// Public videos that everybody may edit and post, also on pages that earn money: Wikimedia Commons, NASA, Internet Archive (only its checked collections), PeerTube.
// No key and no login, and the app gets the real file. Only open licenses are shown (CC BY, CC BY-SA, CC0, public domain):
// "non-commercial" (NC) and "no changes" (ND) are left out. The license comes from the site; a person still says yes in the app.
// Where everybody can upload, people also put "free" on films they copied. Such videos are marked (`by: "uploader"`) and are not part of the common search.
import type { OpenLicense, SourceVideo } from "../../../shared/studio";
import { StudioError } from "../http";
import type { LinkRef } from "../urls";
import { count, first, hashtagsIn, links, makeSource, seconds, when, type J } from "./normalize";
import type { AdapterContext, MediaLink, SourceAdapter } from "./types";

/** Wikimedia refuses programs that do not say what they are. */
const HEAD = { "User-Agent": "video-studio/1.0 (desktop video editor)" };
const LICENSE_PAGE = "https://creativecommons.org";

/** Reads a link to a license or its short name ("CC BY-SA 4.0"). null = money or changes are not allowed, or the license is unknown. */
type Terms = Omit<OpenLicense, "credit" | "by">;
export function openLicense(text: unknown): Terms | null {
  const s = String(text ?? "").toLowerCase().replace(/[-_]/g, " ");
  if (!s.trim() || /\bnc\b|non ?commercial|\bnd\b|no ?deriv|all rights reserved/.test(s)) return null;
  if (/publicdomain\/zero|\bcc ?0\b|cc zero|public domain dedication/.test(s)) return { name: "CC0", url: `${LICENSE_PAGE}/publicdomain/zero/1.0/`, status: "public_domain" };
  if (/publicdomain\/mark|public ?domain|\bpdm\b|no known copyright|free of known copyright|^no restrictions$/.test(s)) return { name: "Public domain", url: `${LICENSE_PAGE}/publicdomain/mark/1.0/`, status: "public_domain" };
  const m = /licenses\/by( sa)?\/(\d\.\d)/.exec(s) ?? /^cc by( sa)?(?: (\d\.\d))?(?: |$)/.exec(s) ?? /^attribution( share ?alike)?(?:())$/.exec(s.replace(/ {2,}/g, " ").trim());
  if (!m) return null;
  const sa = !!m[1], v = m[2] || "4.0";
  return { name: `CC BY${sa ? "-SA" : ""} ${m[2] || ""}`.trim(), url: `${LICENSE_PAGE}/licenses/by${sa ? "-sa" : ""}/${v}/`, status: "licensed" };
}
/** The license together with the line that has to stand in the post. */
export function withCredit(l: Terms | null, title: string, author: string, page: string, by: OpenLicense["by"] = "site"): OpenLicense | null {
  if (!l) return null;
  const t = title.replace(/\s+/g, " ").trim(), short = t.length > 70 ? `${t.slice(0, 67)}…` : t;
  return { ...l, by, credit: `Video: "${short}"${author && l.name.startsWith(author) ? "" : ` by ${author || "unknown"}`}, ${l.name}${l.status === "licensed" ? ` (${l.url.replace(/^https:\/\/|\/$/g, "")}), changed` : ""}. ${page}` };
}
const hint = (l: OpenLicense | null) => (!l ? null : l.status === "public_domain" ? `${l.name}: free for everyone, also to earn money.` : `${l.name}: free to use, also to earn money. Name the creator.`);
const plain = (v: unknown) => String(v ?? "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const list = (v: unknown): J[] => (Array.isArray(v) ? (v.filter(x => x && typeof x === "object") as J[]) : []);
const texts = (v: unknown): string[] => (Array.isArray(v) ? v : v ? String(v).split(/[;,]/) : []).map(x => String(x).trim()).filter(x => x && x.length < 40);
/** One question. A site that is busy is not waited for longer than a few seconds: the others have their answers ready. */
async function ask(c: AdapterContext, url: string, service: string, signal?: AbortSignal): Promise<J> {
  try { return await c.http<J>(url, { service, signal, gapMs: 400, headers: HEAD, maxPauseMs: 6000 }); } catch (e) {
    if (e instanceof StudioError && (e.code === "rate_limited" || e.code === "server")) throw new StudioError(e.code, `${service} has too much to do right now.`, { ...e.o, hint: "Press the button again in a minute." });
    throw e;
  }
}
const query = (o: [string, string | number][]) => new URLSearchParams(o.map(([k, v]) => [k, String(v)])).toString();
/** Words without the signs that mean something to a search engine. */
const words = (s: string) => s.replace(/^#/, "").replace(/[^\p{L}\p{M}\p{N}\s]+/gu, " ").replace(/\s+/g, " ").trim().split(" ").filter(w => !/^(and|or|not|to)$/i.test(w)).join(" ");

/** Several words find little on small sites. When there is nothing with all of them, ask again with any of them. */
async function allOrAny<T>(w: string, find: (words: string[], any: boolean) => Promise<T[]>): Promise<T[]> {
  const l = w.split(" ").filter(Boolean), r = await find(l, false);
  return r.length || l.length < 2 ? r : find(l, true);
}

interface FileInfo { url: string; name: string; height: number; size: number; mp4: boolean; original?: boolean }
/** The best file first: sharp, but not bigger than 1080p needs, and an .mp4 before others of the same size. The original only when no copy is as sharp: it is big, and Wikimedia lets programs wait for it. */
export function bestFiles(files: FileInfo[]): FileInfo[] {
  const short = (f: FileInfo) => f.height || 480, score = (f: FileInfo) => (short(f) > 1100 ? 1080 - short(f) / 20 : short(f)) + (f.mp4 ? 60 : 0) - (f.original ? 100 : 0) - (f.size > 1_900_000_000 ? 5000 : 0);
  return [...files].sort((a, b) => score(b) - score(a) || b.size - a.size);
}
function mediaOf(files: FileInfo[]): MediaLink | null {
  const f = bestFiles(files);
  const kind = (x: FileInfo) => /\.(webm|ogv|mkv|mov|avi|mpe?g)$/i.exec(x.name)?.[0].toLowerCase() ?? ".mp4";
  return f.length ? { url: f[0].url, more: f.filter(x => kind(x) === kind(f[0])).slice(1, 4).map(x => x.url), headers: HEAD, ext: kind(f[0]) } : null;
}

// ------------------------------------------------------------ Internet Archive
const iaPage = (id: string) => `https://archive.org/details/${id}`;
/** Collections that a librarian looks after: old films and stock shots. In the rest of the site even new cinema films are called "public domain". */
const IA_CHECKED = ["prelinger", "stock_footage"];
function iaVideo(d: J, c: AdapterContext): SourceVideo | null {
  const id = String(d.identifier ?? ""), title = plain([d.title].flat()[0]) || id, author = plain([first(d, "creator")].flat().find(x => /\p{L}{2}/u.test(String(x)))) || "Internet Archive", from = texts(d.collection);
  if (!id) return null;
  const checked = from.some(x => IA_CHECKED.includes(x)), l = withCredit(openLicense(d.licenseurl), title, author, iaPage(id), checked ? "site" : "uploader");
  return makeSource({ platform: "archive", video_id: id, title, source_url: iaPage(id), author: { name: author }, hashtags: texts(d.subject).slice(0, 12), duration: seconds([d.runtime].flat()[0]), engagement: { views: count(d.downloads) }, published_at: when(d.publicdate),
    thumbnail_url: `${c.base("archive")}/services/img/${id}`, license: l, license_hint: hint(l) });
}
export const archive: SourceAdapter = {
  id: "archive", name: "Internet Archive", kind: "public", platforms: ["archive"],
  missing: () => null,
  modes: () => ["trending", "keyword", "hashtag"],
  async check(c) { return `Internet Archive answers: ${(await archive.discover!({ platform: "archive", mode: "trending", keyword: "", limit: 5, filters: {} }, c)).length} free videos.`; },
  async discover(q, c) {
    const popular = q.mode === "trending" || !words(q.keyword);
    return allOrAny(popular ? "" : words(q.keyword), async (l, any) => {
      const w = l.join(any ? " OR " : " AND "), about = popular ? "" : ` AND (title:(${w}) OR subject:(${w})${q.mode === "keyword" ? ` OR description:(${w})` : ""})`;
      const s = `mediatype:movies AND collection:(${IA_CHECKED.join(" OR ")}) AND licenseurl:*creativecommons.org* AND NOT licenseurl:*nc* AND NOT licenseurl:*nd*${about}`;
      const j = await ask(c, `${c.base("archive")}/advancedsearch.php?${query([["q", s], ...["identifier", "title", "creator", "licenseurl", "downloads", "publicdate", "subject", "runtime", "collection"].map(f => ["fl[]", f] as [string, string]), ["sort[]", popular ? "week desc" : "downloads desc"], ["rows", Math.min(100, q.limit * 2)], ["page", 1], ["output", "json"]])}`, "Internet Archive", q.signal);
      return list(first(j, "response.docs")).flatMap(d => iaVideo(d, c) ?? []).filter(v => v.license?.by === "site").slice(0, q.limit);
    });
  },
  async byLink(ref, c, signal) {
    const j = await ask(c, `${c.base("archive")}/metadata/${encodeURIComponent(ref.id)}`, "Internet Archive", signal), v = first(j, "metadata") ? iaVideo({ ...(j.metadata as J), identifier: ref.id }, c) : null;
    if (!v) throw new StudioError("not_found", "Internet Archive: this page does not exist (any more).");
    return v;
  },
  async media(v, _own, c, signal) {
    const files = list((await ask(c, `${c.base("archive")}/metadata/${encodeURIComponent(v.video_id)}`, "Internet Archive", signal)).files);
    return mediaOf(files.filter(f => /\.(mp4|m4v|mov|webm|mkv|ogv|avi|mpe?g)$/i.test(String(f.name)) && f.private !== "true").map(f => {
      const name = String(f.name); return { name, url: `${c.base("archive")}/download/${encodeURIComponent(v.video_id)}/${name.split("/").map(encodeURIComponent).join("/")}`, height: Math.min(Number(f.height) || 0, Number(f.width) || Infinity), size: Number(f.size) || 0, mp4: /\.(mp4|m4v)$/i.test(name) };
    }));
  },
};

// ------------------------------------------------------------ Wikimedia Commons
const WM_INFO: [string, string][] = [["prop", "videoinfo"], ["viprop", "url|size|mime|extmetadata|derivatives|user|timestamp"], ["viurlwidth", "500"], ["viextmetadatafilter", "LicenseShortName|LicenseUrl|Artist|ObjectName|ImageDescription"]];
async function wmAsk(c: AdapterContext, q: [string, string | number][], signal?: AbortSignal, tries = 3): Promise<J> {
  const j = await ask(c, `${c.base("commons")}/w/api.php?${query([["action", "query"], ["format", "json"], ["formatversion", 2], ...q, ...WM_INFO])}`, "Wikimedia Commons", signal);
  const e = first(j, "error.code");          // a problem also comes with "200 OK"
  if (e && tries > 1 && /busy|lag/.test(String(e))) { await c.wait(2500, signal); return wmAsk(c, q, signal, tries - 1); }
  if (e) throw /busy|limit|lag|readonly/.test(String(e)) ? new StudioError("server", "Wikimedia Commons has too much to do right now.", { hint: "Press the button again in a minute." }) : new StudioError("bad_response", `Wikimedia Commons: ${String(first(j, "error.info") ?? e).slice(0, 200)}`);
  return j;
}
/** Every answer already has the links to the files. They are kept for the download, because Wikimedia answers only a few questions a minute. */
const wmLinks = new Map<string, MediaLink>();
function wmFile(i: J | undefined): MediaLink | null {
  // the first entry is the original; the others are smaller copies. Lists for streaming (.m3u8, .mpd) are no files.
  const all = [...(i?.url ? [{ src: i.url, width: i.width, height: i.height, size: i.size, original: true } as J] : []), ...list(i?.derivatives).filter(d => d.transcodekey && !/mpegurl|dash/i.test(String(d.type)) && !/\.(m3u8|mpd)(\?|$)/i.test(String(d.src)))];
  return mediaOf(all.flatMap(d => { const url = links(d.src)[0]; return url ? [{ url, name: url.replace(/\?.*$/, ""), height: Math.min(Number(d.height) || 0, Number(d.width) || Infinity), size: Number(d.size) || 0, mp4: /\.(mp4|mov)(\?|$)/i.test(url), original: d.original === true }] : []; }));
}
function wmVideo(p: J): SourceVideo | null {
  const i = list(p.videoinfo)[0], file = String(p.title ?? "").replace(/^File:/, "");
  if (!i || !file || !p.pageid || !/^(video\/|application\/ogg)/.test(String(i.mime ?? "")) || !(Number(i.width) > 0)) return null;
  const meta = (k: string) => plain(first(i, `extmetadata.${k}.value`)), page = String(i.descriptionurl ?? `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file.replace(/ /g, "_"))}`), author = (meta("Artist") || String(i.user ?? "")).slice(0, 80);
  const title = (meta("ObjectName") || file.replace(/\.\w+$/, "")).slice(0, 200), l = withCredit(openLicense(meta("LicenseUrl")) ?? openLicense(meta("LicenseShortName")), title, author, page);
  const link = wmFile(i);
  if (link) { wmLinks.delete(String(p.pageid)); wmLinks.set(String(p.pageid), link); if (wmLinks.size > 1000) wmLinks.delete(wmLinks.keys().next().value!); }
  return makeSource({ platform: "commons", video_id: String(p.pageid), title, source_url: page, author: { name: author }, hashtags: hashtagsIn(meta("ImageDescription")), duration: seconds(i.duration), width: Number(i.width), height: Number(i.height), published_at: when(i.timestamp),
    thumbnail_url: links(i.thumburl)[0] ?? null, license: l, license_hint: hint(l) });
}
export const commons: SourceAdapter = {
  id: "commons", name: "Wikimedia Commons", kind: "public", platforms: ["commons"],
  missing: () => null,
  modes: () => ["keyword", "hashtag"],
  async check(c) { return `Wikimedia Commons answers: ${(await commons.discover!({ platform: "commons", mode: "keyword", keyword: "bamboo", limit: 5, filters: {} }, c)).length} free videos about bamboo.`; },
  async discover(q, c) {
    return allOrAny(words(q.keyword), async (l, any) => {
      const j = await wmAsk(c, [["generator", "search"], ["gsrsearch", `filetype:video ${l.join(any ? " OR " : " ")}`], ["gsrnamespace", 6], ["gsrlimit", Math.min(50, q.limit * 2)]], q.signal);
      const blurry = (v: SourceVideo) => Number(Math.min(v.dimensions?.width ?? 0, v.dimensions?.height ?? 0) < 720);          // sharp ones first, otherwise in the order of the site
      return list(first(j, "query.pages")).sort((a, b) => Number(a.index) - Number(b.index)).flatMap(p => wmVideo(p) ?? []).filter(v => v.license).sort((a, b) => blurry(a) - blurry(b)).slice(0, q.limit);
    });
  },
  async byLink(ref, c, signal) {
    const v = list(first(await wmAsk(c, [["titles", `File:${ref.id}`]], signal), "query.pages")).flatMap(p => wmVideo(p) ?? [])[0];
    if (!v) throw new StudioError("not_found", "Wikimedia Commons: there is no video on this page.");
    return v;
  },
  async media(v, _own, c, signal) {
    const known = wmLinks.get(v.video_id);
    if (known && wmLinks.delete(v.video_id)) return known;          // used once: a second try asks for fresh links
    return wmFile(list(list(first(await wmAsk(c, [["pageids", v.video_id]], signal), "query.pages"))[0]?.videoinfo)[0]);
  },
};

// ------------------------------------------------------------ NASA
const NASA: Terms = { name: "NASA, public domain", url: "https://www.nasa.gov/nasa-brand-center/images-and-media/", status: "public_domain" };
function nasaVideo(x: J): SourceVideo | null {
  const d = list(x.data)[0], id = String(d?.nasa_id ?? ""), about = `${d?.description ?? ""} ${d?.secondary_creator ?? ""} ${d?.photographer ?? ""}`;
  if (!d || !id || String(d.media_type) !== "video") return null;
  const page = `https://images.nasa.gov/details/${encodeURIComponent(id)}`, title = plain(d.title) || id, free = !/©|copyright|courtesy of|getty|all rights reserved/i.test(about), l = free ? withCredit(NASA, title, "NASA", page) : null;
  return makeSource({ platform: "nasa", video_id: id, title, source_url: page, author: { name: "NASA" }, hashtags: texts(d.keywords).slice(0, 12), published_at: when(d.date_created),
    thumbnail_url: links(list(x.links).find(k => /\.(jpe?g|png)$/i.test(String(k.href)))?.href)[0]?.replace(/ /g, "%20") ?? null, license: l, license_hint: l ? "NASA: free for everyone, also to earn money. Do not let it look as if NASA recommends you." : null });
}
export const nasa: SourceAdapter = {
  id: "nasa", name: "NASA", kind: "public", platforms: ["nasa"],
  missing: () => null,
  modes: () => ["trending", "keyword", "hashtag"],
  async check(c) { return `NASA answers: ${(await nasa.discover!({ platform: "nasa", mode: "keyword", keyword: "moon", limit: 5, filters: {} }, c)).length} free videos about the moon.`; },
  async discover(q, c) {
    const popular = q.mode === "trending" || !words(q.keyword), year = new Date(c.now()).getUTCFullYear();
    return allOrAny(popular ? "" : words(q.keyword), async (l, any) => {          // NASA knows no "or": the longest word says the most
      const w = any ? [...l].sort((a, b) => b.length - a.length)[0] : l.join(" ");
      const j = await ask(c, `${c.base("nasa")}/search?${query([["media_type", "video"], ["page_size", Math.min(100, q.limit * 2)], ...(popular ? [["year_start", year - 1] as [string, number]] : [["q", w] as [string, string]])])}`, "NASA", q.signal);
      return list(first(j, "collection.items")).flatMap(x => nasaVideo(x) ?? []).filter(v => v.license).slice(0, q.limit);
    });
  },
  async byLink(ref, c, signal) {
    const v = list(first(await ask(c, `${c.base("nasa")}/search?${query([["nasa_id", ref.id]])}`, "NASA", signal), "collection.items")).flatMap(x => nasaVideo(x) ?? [])[0];
    if (!v) throw new StudioError("not_found", "NASA: there is no video with this number.");
    return v;
  },
  async media(v, _own, c, signal) {
    const files = list(first(await ask(c, `${c.base("nasa")}/asset/${encodeURIComponent(v.video_id)}`, "NASA", signal), "collection.items")).flatMap(x => links(x.href)).filter(u => /\.(mp4|mov|m4v)$/i.test(u)).map(u => u.replace(/^http:\/\/(images-assets\.)/, "https://$1"));
    const rank = ["large", "medium", "orig", "mobile", "small", "preview"], at = (u: string) => { const i = rank.indexOf(/~(\w+)\.\w+$/.exec(u)?.[1].toLowerCase() ?? ""); return i < 0 ? rank.length : i; };      // "orig" can be many gigabytes
    const sorted = files.sort((a, b) => at(a) - at(b)).map(u => u.replace(/ /g, "%20"));
    return sorted.length ? { url: sorted[0], more: sorted.slice(1, 4), headers: HEAD } : null;
  },
};

// ------------------------------------------------------------ PeerTube: thousands of small video sites with one common search (SepiaSearch)
const PT_LICENSE: Record<number, string> = { 1: "CC BY 4.0", 2: "CC BY-SA 4.0", 7: "CC0", 8: "public domain" };          // 3 to 6: no money or no changes; 9: all rights reserved
function ptVideo(d: J): SourceVideo | null {
  const url = links(d.url)[0], id = String(d.uuid ?? "");
  if (!url || !id || d.isLive === true) return null;
  const title = plain(d.name) || id, author = plain(first(d, "channel.displayName", "account.displayName", "account.name")), kind = PT_LICENSE[Number(first(d, "licence.id"))], l = withCredit(kind ? openLicense(kind) : null, title, author, url, "uploader"), r = Number(d.aspectRatio);
  return makeSource({ platform: "peertube", video_id: id, title, source_url: url, author: { name: author, id: String(first(d, "channel.name") ?? "") || null, url: links(first(d, "channel.url", "account.url"))[0] ?? null }, hashtags: texts(d.tags), duration: seconds(d.duration),
    orientation: r ? (r > 1.05 ? "landscape" : r < 0.95 ? "portrait" : "square") : null, engagement: { views: count(d.views), likes: count(d.likes), comments: count(d.comments) }, published_at: when(d.publishedAt),
    thumbnail_url: links(first(d, "previewUrl", "thumbnailUrl", "thumbnails.0.fileUrl"))[0] ?? null, license: l, license_hint: hint(l) });
}
const ptSite = (v: Pick<SourceVideo, "source_url">) => new URL(v.source_url).origin;
export const peertube: SourceAdapter = {
  id: "peertube", name: "PeerTube", kind: "public", platforms: ["peertube"],
  missing: () => null,
  modes: () => ["trending", "keyword", "hashtag"],
  async check(c) { return `PeerTube answers: ${(await peertube.discover!({ platform: "peertube", mode: "trending", keyword: "", limit: 5, filters: {} }, c)).length} free videos.`; },
  async discover(q, c) {
    const w = words(q.keyword), since = new Date(c.now() - (q.filters.since_days ?? 90) * 86_400_000).toISOString();
    const j = await ask(c, `${c.base("peertube")}/api/v1/search/videos?${query([["count", Math.min(100, q.limit * 2)], ["start", 0], ["nsfw", "false"], ["isLive", "false"], ...Object.keys(PT_LICENSE).map(k => ["licenceOneOf", k] as [string, string]), ...(q.mode === "trending" || !w ? [["sort", "-views"], ["startDate", since]] as [string, string][] : [["search", w], ["sort", "-match"]] as [string, string][])])}`, "PeerTube", q.signal);
    return list(j.data).filter(d => d.nsfw !== true).flatMap(d => ptVideo(d) ?? []).filter(v => v.license).slice(0, q.limit);
  },
  async byLink(ref: LinkRef, c, signal) {
    const v = ptVideo(await ask(c, `${new URL(ref.url).origin}/api/v1/videos/${encodeURIComponent(ref.id)}`, "PeerTube", signal));
    if (!v) throw new StudioError("not_found", "PeerTube: there is no video on this page.");
    return v;
  },
  async media(v, _own, c, signal) {
    const site = ptSite(v), d = await ask(c, `${site}/api/v1/videos/${encodeURIComponent(v.video_id)}`, "PeerTube", signal);
    if (d.downloadEnabled === false) throw new StudioError("download_not_allowed", "The owner switched off downloads of this video.", { retryable: false, hint: "Ask the owner for the file, then use \"Attach file\"." });
    const files = [...list(d.files), ...list(d.streamingPlaylists).flatMap(p => list(p.files))], sound = files.find(f => f.hasVideo === false && f.hasAudio !== false);
    return mediaOf(files.filter(f => f.hasVideo !== false).flatMap(f => {
      // newer sites keep picture and sound apart; the site puts them together in one file
      const url = f.hasAudio === false && sound ? `${site}/download/videos/generate/${encodeURIComponent(v.video_id)}?${query([["videoFileIds", Number(f.id)], ["videoFileIds", Number(sound.id)]])}` : links(first(f, "fileDownloadUrl", "fileUrl"))[0];
      return url ? [{ url, name: "", height: Number(first(f, "resolution.id")) || Number(f.height) || 0, size: Number(f.size) || 0, mp4: true }] : [];
    }));
  },
};
