// Analytics: your own YouTube channel (YouTube Data API v3, API key, public numbers) and Facebook Page
// (Graph API with your Page token: views, watch time, followers). Revenue is NOT available here: YouTube
// revenue needs the YouTube Analytics API with Google sign-in (OAuth), and Facebook earnings are in Meta Business Suite.
import fs from "node:fs";
import path from "node:path";
import type { ChannelStat, Insight, StatRow, StatsSnapshot } from "../../shared/grow";

const YT = "https://www.googleapis.com/youtube/v3";
const GRAPH = "https://graph.facebook.com";

async function json(f: typeof fetch, url: string, what: string): Promise<Record<string, unknown>> {
  const r = await f(url);
  const j = await r.json().catch(() => ({})) as Record<string, unknown> & { error?: { message?: string } };
  if (!r.ok || j.error) throw new Error(`${what}: ${j.error?.message ?? `HTTP ${r.status}`}`);
  return j;
}

/** ISO 8601 duration (PT1H2M3S) to seconds. */
export function isoDur(s: string): number {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(s ?? "");
  return m ? (+(m[1] ?? 0)) * 86400 + (+(m[2] ?? 0)) * 3600 + (+(m[3] ?? 0)) * 60 + (+(m[4] ?? 0)) : 0;
}

export async function youtubeStats(key: string, channelId: string, o: { fetchImpl?: typeof fetch; base?: string } = {}): Promise<{ channel: ChannelStat; rows: StatRow[] }> {
  if (!key) throw new Error("YouTube: add a YouTube Data API key in Settings → Connections.");
  if (!/^UC[\w-]{10,}$/.test(channelId)) throw new Error("YouTube: put your channel ID (starts with UC…, YouTube Studio → Settings → Channel → Advanced) in Settings.");
  const f = o.fetchImpl ?? fetch, b = o.base ?? YT, k = encodeURIComponent(key);
  const c = await json(f, `${b}/channels?part=snippet,statistics,contentDetails&id=${channelId}&key=${k}`, "YouTube");
  const ch = (c.items as { snippet?: { title?: string }; statistics?: Record<string, string>; contentDetails?: { relatedPlaylists?: { uploads?: string } } }[] | undefined)?.[0];
  if (!ch) throw new Error("YouTube: channel not found. Check the channel ID.");
  const uploads = ch.contentDetails?.relatedPlaylists?.uploads;
  const channel: ChannelStat = { platform: "youtube", name: ch.snippet?.title ?? channelId, followers: Number(ch.statistics?.subscriberCount ?? 0),
    views: Number(ch.statistics?.viewCount ?? 0), videos: Number(ch.statistics?.videoCount ?? 0) };
  if (!uploads) return { channel, rows: [] };
  const pl = await json(f, `${b}/playlistItems?part=contentDetails&playlistId=${uploads}&maxResults=50&key=${k}`, "YouTube");
  const ids = ((pl.items ?? []) as { contentDetails?: { videoId?: string } }[]).map(x => x.contentDetails?.videoId).filter(Boolean) as string[];
  if (!ids.length) return { channel, rows: [] };
  const v = await json(f, `${b}/videos?part=snippet,statistics,contentDetails&id=${ids.join(",")}&key=${k}`, "YouTube");
  const rows = ((v.items ?? []) as { id: string; snippet?: { title?: string; publishedAt?: string }; statistics?: Record<string, string>; contentDetails?: { duration?: string } }[])
    .map(x => ({ platform: "youtube" as const, id: x.id, title: x.snippet?.title ?? "", url: `https://www.youtube.com/watch?v=${x.id}`,
      published: x.snippet?.publishedAt ?? "", seconds: isoDur(x.contentDetails?.duration ?? ""), views: Number(x.statistics?.viewCount ?? 0),
      likes: Number(x.statistics?.likeCount ?? 0), comments: Number(x.statistics?.commentCount ?? 0) }));
  return { channel, rows };
}

type FbVideo = { id: string; title?: string; description?: string; created_time?: string; length?: number; permalink_url?: string };
type FbInsight = { name: string; values?: { value?: number }[] };

export async function facebookStats(pageId: string, token: string, version: string, o: { fetchImpl?: typeof fetch; base?: string; max?: number } = {}): Promise<{ channel: ChannelStat; rows: StatRow[] }> {
  if (!pageId || !token) throw new Error("Facebook: connect your Page (Page ID + token) in Settings.");
  const f = o.fetchImpl ?? fetch, b = `${o.base ?? GRAPH}/${version}`, t = `access_token=${encodeURIComponent(token)}`;
  const page = await json(f, `${b}/${pageId}?fields=name,followers_count,fan_count&${t}`, "Facebook");
  const channel: ChannelStat = { platform: "facebook", name: String(page.name ?? pageId), followers: Number(page.followers_count ?? page.fan_count ?? 0) };
  const fields = "fields=id,title,description,created_time,length,permalink_url&limit=50";
  const vids = await json(f, `${b}/${pageId}/videos?${fields}&${t}`, "Facebook");
  const reels = await json(f, `${b}/${pageId}/video_reels?${fields}&${t}`, "Facebook").catch(() => ({ data: [] }));
  const all = new Map<string, FbVideo>();
  for (const v of [...((reels.data ?? []) as FbVideo[]), ...((vids.data ?? []) as FbVideo[])]) all.set(v.id, { ...all.get(v.id), ...v });
  const list = [...all.values()].sort((a, c) => (c.created_time ?? "").localeCompare(a.created_time ?? "")).slice(0, o.max ?? 25);
  const rows: StatRow[] = [];
  for (const v of list) {
    let m = new Map<string, number>();
    try {
      const ins = await json(f, `${b}/${v.id}/video_insights?${t}`, "Facebook");
      m = new Map(((ins.data ?? []) as FbInsight[]).map(x => [x.name, Number(x.values?.[0]?.value ?? 0)]));
    } catch { /* insights need pages_read_engagement; keep the row without them */ }
    const views = m.get("blue_reels_play_count") || m.get("total_video_views") || m.get("fb_reels_total_plays") || 0;
    const avgMs = m.get("post_video_avg_time_watched") || m.get("total_video_avg_time_watched") || 0;
    const totalMs = m.get("post_video_view_time") || m.get("total_video_view_total_time") || 0;
    rows.push({ platform: "facebook", id: v.id, title: v.title || (v.description ?? "").split("\n")[0].slice(0, 90) || v.id,
      url: v.permalink_url ? (v.permalink_url.startsWith("http") ? v.permalink_url : `https://www.facebook.com${v.permalink_url}`) : undefined,
      published: v.created_time ?? "", seconds: Number(v.length ?? 0), views, avgViewSec: avgMs ? Math.round(avgMs / 100) / 10 : undefined,
      watchMinutes: totalMs ? Math.round(totalMs / 6000) / 10 : undefined });
  }
  return { channel, rows };
}

export class StatsStore {
  constructor(private dataDir: string) {}
  private file() { return path.join(this.dataDir, "stats.json"); }
  all(): StatsSnapshot[] { try { return JSON.parse(fs.readFileSync(this.file(), "utf8")) as StatsSnapshot[]; } catch { return []; } }
  latest(): StatsSnapshot | undefined { return this.all().at(-1); }
  add(s: StatsSnapshot): StatsSnapshot[] {
    const all = [...this.all(), s].slice(-30);
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.file(), JSON.stringify(all));
    return all;
  }
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };
const etHour = (iso: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(new Date(iso)));
const etDay = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "long" }).format(new Date(iso));
const EMOJI = /\p{Extended_Pictographic}/u;

/** Views per day since posting: fair way to compare new and old videos. */
export const perDay = (r: StatRow, now = Date.now()) => r.views / Math.max(1, (now - Date.parse(r.published || new Date(now).toISOString())) / 86400_000);

function compare(rows: StatRow[], name: string, groups: [string, (r: StatRow) => boolean][], now: number): Insight | null {
  const res = groups.map(([label, fn]) => { const g = rows.filter(fn); return { label, n: g.length, med: median(g.map(r => perDay(r, now))) }; }).filter(g => g.n >= 2);
  if (res.length < 2) return null;
  res.sort((a, b) => b.med - a.med);
  const [best, next] = res;
  if (next.med > 0 && best.med / next.med < 1.2) return null;           // no real difference
  const x = next.med > 0 ? `${(best.med / next.med).toFixed(1)}×` : "more";
  return { label: `${name}: ${best.label}`, detail: `${best.label} get ${x} the views per day of ${next.label} (median of ${best.n} vs ${next.n} videos).` };
}

/** What works best on this page, from the numbers (needs a few videos in each group). */
export function insights(rows: StatRow[], now = Date.now()): Insight[] {
  const r = rows.filter(x => x.published);
  if (r.length < 4) return [{ label: "Not enough videos yet", detail: "Post at least 4 videos, then refresh to see what works best." }];
  const out: Insight[] = [];
  const top = [...r].sort((a, b) => perDay(b, now) - perDay(a, now)).slice(0, 3);
  out.push({ label: "Best videos (views per day)", detail: top.map(t => `"${t.title.slice(0, 50)}" (${Math.round(perDay(t, now))}/day)`).join(" · ") });
  for (const i of [
    compare(r, "Length", [["Shorts/Reels (≤ 90 s)", x => x.seconds > 0 && x.seconds <= 90], ["long videos (> 90 s)", x => x.seconds > 90]], now),
    compare(r, "Post time (US Eastern)", [["morning posts (6–11 AM)", x => etHour(x.published) >= 6 && etHour(x.published) < 11], ["midday posts (11 AM–3 PM)", x => etHour(x.published) >= 11 && etHour(x.published) < 15],
      ["afternoon posts (3–7 PM)", x => etHour(x.published) >= 15 && etHour(x.published) < 19], ["evening posts (7 PM–midnight)", x => etHour(x.published) >= 19], ["night posts (midnight–6 AM)", x => etHour(x.published) < 6]], now),
    compare(r, "Day", ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map(d => [`${d} posts`, (x: StatRow) => etDay(x.published) === d] as [string, (x: StatRow) => boolean]), now),
    compare(r, "Titles", [["titles with a question", x => x.title.includes("?")], ["titles without a question", x => !x.title.includes("?")]], now),
    compare(r, "Titles", [["titles with an emoji", x => EMOJI.test(x.title)], ["titles without emoji", x => !EMOJI.test(x.title)]], now),
    compare(r, "Title length", [["short titles (< 45 characters)", x => x.title.length < 45], ["long titles (45+ characters)", x => x.title.length >= 45]], now),
    compare(r, "Platform", [["YouTube videos", x => x.platform === "youtube"], ["Facebook videos", x => x.platform === "facebook"]], now),
  ]) if (i) out.push(i);
  const fb = r.filter(x => x.avgViewSec && x.seconds);
  if (fb.length >= 3) {
    const ret = fb.map(x => ({ x, p: Math.min(1, x.avgViewSec! / x.seconds) })).sort((a, b) => b.p - a.p);
    out.push({ label: "Best kept attention (Facebook)", detail: ret.slice(0, 2).map(y => `"${y.x.title.slice(0, 40)}" watched ${Math.round(y.p * 100)}% on average`).join(" · ") + ". Copy their first 3 seconds." });
  }
  if (out.length === 1) out.push({ label: "No clear pattern yet", detail: "The groups are too close. Keep posting at different times and lengths, then compare again." });
  return out;
}

/** Monetization goals the user asked about (followers only; view-based goals must be checked in the platforms' own tools). */
export function goals(channels: ChannelStat[]): { label: string; have: number; need: number }[] {
  const out: { label: string; have: number; need: number }[] = [];
  const yt = channels.find(c => c.platform === "youtube"), fb = channels.find(c => c.platform === "facebook");
  if (fb) out.push({ label: "Facebook followers (content monetization: 10,000)", have: fb.followers, need: 10_000 });
  if (yt) out.push({ label: "YouTube subscribers (Partner Program: 1,000)", have: yt.followers, need: 1_000 });
  return out;
}
