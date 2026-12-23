// Trend finder: what is hot right now for a US / English-speaking audience, from official sources only:
// - YouTube Data API v3 (most popular music videos + top recent videos for your niche), with your own API key
// - Google Trends daily trending searches (public RSS feed, no key)
// - TikTok has no public trends API: paste songs/hashtags from TikTok Creative Center → Trends
// Then AI (or a simple template without AI) turns the trends into song + video ideas for your page.
import { marketsOf } from "../../shared/markets";
import { z } from "zod";
import type { TrendItem, VideoIdea } from "../../shared/grow";
import type { AiJson } from "./ai";

export interface TrendDeps { fetchImpl?: typeof fetch; youtubeBase?: string; trendsUrl?: string }
const YT = "https://www.googleapis.com/youtube/v3";

async function getJson(f: typeof fetch, url: string, what: string): Promise<Record<string, unknown>> {
  const r = await f(url);
  const j = await r.json().catch(() => ({})) as Record<string, unknown> & { error?: { message?: string; errors?: { reason?: string }[] } };
  if (!r.ok || j.error) {
    const reason = j.error?.errors?.[0]?.reason;
    const hint = reason === "keyInvalid" || r.status === 400 ? " Check your YouTube API key in Settings → Connections." :
      reason === "quotaExceeded" ? " Daily YouTube quota used up; try again tomorrow." :
      reason === "accessNotConfigured" || r.status === 403 ? " Enable 'YouTube Data API v3' for this key in Google Cloud Console." : "";
    throw new Error(`${what}: ${j.error?.message ?? `HTTP ${r.status}`}.${hint}`);
  }
  return j;
}

type YtVideo = { id: string; snippet?: { title?: string; channelTitle?: string; tags?: string[]; publishedAt?: string }; statistics?: { viewCount?: string } };

function ytRows(items: YtVideo[], source: TrendItem["source"]): TrendItem[] {
  const views = items.map(v => Number(v.statistics?.viewCount ?? 0));
  const max = Math.max(1, ...views);
  return items.map((v, i) => ({
    source, title: v.snippet?.title ?? "", url: `https://www.youtube.com/watch?v=${v.id}`,
    detail: `${v.snippet?.channelTitle ?? ""} · ${fmtNum(views[i])} views`,
    score: Math.round(30 + 70 * Math.sqrt(views[i] / max)), tags: v.snippet?.tags?.slice(0, 12),
  }));
}

/** Most popular music videos on YouTube right now in a region (category 10 = Music). Costs 1 quota unit. */
export async function youtubeTrending(key: string, region = "US", d: TrendDeps = {}): Promise<TrendItem[]> {
  if (!key) throw new Error("Add a YouTube Data API key in Settings → Connections.");
  const f = d.fetchImpl ?? fetch;
  const j = await getJson(f, `${d.youtubeBase ?? YT}/videos?part=snippet,statistics&chart=mostPopular&regionCode=${encodeURIComponent(region)}&videoCategoryId=10&maxResults=25&key=${encodeURIComponent(key)}`, "YouTube");
  return ytRows((j.items ?? []) as YtVideo[], "youtube");
}

/** Most-viewed videos of the last 30 days for your niche words. Costs ~101 quota units (10,000 free per day). */
export async function youtubeNiche(key: string, niche: string, region = "US", d: TrendDeps = {}, now = Date.now(), lang = "en"): Promise<TrendItem[]> {
  if (!key) throw new Error("Add a YouTube Data API key in Settings → Connections.");
  if (!niche.trim()) return [];
  const f = d.fetchImpl ?? fetch, base = d.youtubeBase ?? YT;
  const after = new Date(now - 30 * 86400_000).toISOString();
  const s = await getJson(f, `${base}/search?part=snippet&type=video&order=viewCount&maxResults=25&relevanceLanguage=${encodeURIComponent(lang)}&regionCode=${encodeURIComponent(region)}&publishedAfter=${encodeURIComponent(after)}&q=${encodeURIComponent(niche)}&key=${encodeURIComponent(key)}`, "YouTube search");
  const ids = ((s.items ?? []) as { id?: { videoId?: string } }[]).map(x => x.id?.videoId).filter(Boolean) as string[];
  if (!ids.length) return [];
  const v = await getJson(f, `${base}/videos?part=snippet,statistics&id=${ids.join(",")}&key=${encodeURIComponent(key)}`, "YouTube");
  return ytRows((v.items ?? []) as YtVideo[], "youtube").map(t => ({ ...t, detail: `niche · ${t.detail}` }));
}

const unxml = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").trim();

/** Google Trends "Trending now" searches for a region (public RSS, no key). */
export async function googleTrends(region = "US", d: TrendDeps = {}): Promise<TrendItem[]> {
  const f = d.fetchImpl ?? fetch;
  const r = await f(d.trendsUrl ?? `https://trends.google.com/trending/rss?geo=${encodeURIComponent(region)}`);
  if (!r.ok) throw new Error(`Google Trends: HTTP ${r.status}`);
  return parseTrendsRss(await r.text());
}

export function parseTrendsRss(xml: string): TrendItem[] {
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => m[1]);
  const tag = (s: string, t: string) => unxml(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`).exec(s)?.[1] ?? "");
  const rows = items.map(it => {
    const traffic = tag(it, "ht:approx_traffic");
    const n = Number(traffic.replace(/[^\d]/g, "")) || 0;
    const news = tag(it, "ht:news_item_title");
    return { title: tag(it, "title"), traffic, n, news, link: tag(it, "ht:news_item_url") || undefined };
  }).filter(x => x.title);
  const max = Math.max(1, ...rows.map(x => x.n));
  return rows.map(x => ({ source: "google" as const, title: x.title, detail: `${x.traffic || "?"} searches${x.news ? ` · ${x.news}` : ""}`, url: x.link,
    score: Math.round(30 + 70 * Math.sqrt(x.n / max)) }));
}

/** Lines pasted from TikTok Creative Center (songs or hashtags), one per line. */
export function parseManual(text: string, source: TrendItem["source"] = "tiktok"): TrendItem[] {
  const lines = text.split(/\r?\n/).map(l => l.replace(/^\s*\d+[.)]\s*/, "").trim()).filter(Boolean).slice(0, 50);
  return lines.map((l, i) => ({ source, title: l, score: Math.max(30, 100 - i * 3) }));
}

const STOP = new Set(("a an and are as at be by for from has have he her his i in is it its me my of on or our she so that the their them they this to was we were what when where who will with you your " +
  "official video music lyrics lyric audio visualizer ft feat featuring prod remix live version hd 4k mv new full song songs performance ep album cover clip " +
  "x vs de la el en y que lo los las un una del por con para 2024 2025 2026 2027").split(" "));

/** Words and two-word phrases that repeat across trending titles and tags = what people are watching now. */
export function keywords(trends: TrendItem[], limit = 20): { word: string; score: number }[] {
  const sc = new Map<string, number>();
  for (const t of trends) {
    const words = `${t.title} ${(t.tags ?? []).join(" ")}`.toLowerCase().replace(/[“”"'’()[\]|:!?.,#@&/\\-]+/g, " ").split(/\s+/)
      .filter(w => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w));
    const seen = new Set<string>();
    for (let i = 0; i < words.length; i++) {
      for (const k of [words[i], i + 1 < words.length ? `${words[i]} ${words[i + 1]}` : ""]) {
        if (!k || seen.has(k)) continue;
        seen.add(k);
        sc.set(k, (sc.get(k) ?? 0) + t.score / 100 * (k.includes(" ") ? 1.6 : 1));
      }
    }
  }
  return [...sc.entries()].filter(([, s]) => s >= 1).sort((a, b) => b[1] - a[1]).slice(0, limit)
    .map(([word, s]) => ({ word, score: Math.round(s * 10) / 10 }));
}

export const IdeasSchema = z.object({
  ideas: z.array(z.object({
    title: z.string().describe("Working title of the video, under 70 characters, curiosity-driven, no clickbait lies."),
    songTheme: z.string().describe("What the original song is about, 1-2 sentences, ready to paste as a Music Video idea."),
    genre: z.string().describe("Music genre / mood for Suno."),
    hook: z.string().describe("What happens on screen in the first 3 seconds to stop the scroll."),
    why: z.string().describe("Which trend or keyword this rides, and why it fits the page."),
    format: z.enum(["music", "story", "compilation"]),
  })),
});

export const IDEAS_SYSTEM = `You are a growth strategist for faceless AI video pages that post original AI music videos and short stories to Facebook, YouTube and TikTok for viewers in high ad-rate (high-CPM) countries: the US and other English-speaking countries, and Western/Northern Europe.
From the trends given, suggest ORIGINAL video ideas that fit the page's niche and can become monetized content:
- Ride the trend's topic, mood or season, never copy someone else's song, lyrics, characters or brand. No real artist or celebrity names.
- Mix formats: mostly "music" (an original AI song + music video), some "story" (short episode), one "compilation" idea (a long playlist video of the page's own songs: long watch time earns more on YouTube).
- Every idea must be filmable with one consistent AI character and look.
- Advertiser-friendly: no violence, drugs, politics, tragedy or news events about real people.
- Prefer ideas that travel across the target markets: strong visuals, universal feelings, few words on screen; songs in English. Say in "why" which markets the idea suits.`;

export async function suggestIdeas(trends: TrendItem[], niche: string, count: number, ai?: AiJson, markets: string[] = ["US"]): Promise<{ ideas: VideoIdea[]; madeWith: "ai" | "template" }> {
  const n = Math.min(20, Math.max(1, count));
  if (ai) {
    const list = trends.slice(0, 60).map(t => `- [${t.source}${t.markets?.length ? ` ${t.markets.join("/")}` : ""}] ${t.title}${t.detail ? ` (${t.detail})` : ""}`).join("\n");
    const kw = keywords(trends).map(k => k.word).join(", ");
    const r = await ai(IdeasSchema, IDEAS_SYSTEM, `PAGE NICHE: ${niche || "(not set: choose a broad, family-friendly niche)"}\nTARGET MARKETS (main first): ${marketsOf(markets).map(m => `${m.name} (${m.code})`).join(", ") || "United States"}\nRISING KEYWORDS: ${kw}\nTRENDS:\n${list || "(none: use evergreen seasonal topics)"}\n\nGive exactly ${n} ideas.`);
    return { ideas: r.ideas.slice(0, n), madeWith: "ai" };
  }
  return { ideas: templateIdeas(trends, niche, n), madeWith: "template" };
}

/** Ideas without AI: rising keywords + the niche + proven song angles. */
export function templateIdeas(trends: TrendItem[], niche: string, n: number): VideoIdea[] {
  const kws = keywords(trends, n * 2).map(k => k.word);
  const base = niche.trim() || "a calm nature life";
  const angles: [string, string, string][] = [
    ["Song: {k} — {n}", "an uplifting country-pop song about {k}, told through {n}", "country pop, warm female vocal"],
    ["I Built It Alone ({k})", "a proud folk song about building something with your own hands, with {k} as the image of the chorus", "acoustic folk, hopeful"],
    ["{k} at Sunset", "a chill lo-fi love song set at sunset, about {k} and {n}", "lo-fi R&B, dreamy"],
    ["One Night of {k}", "a cinematic ballad about one night that changes everything, inspired by {k}", "cinematic pop ballad"],
  ];
  const cap = (s: string) => s.replace(/\b\w/g, c => c.toUpperCase());
  const out: VideoIdea[] = [];
  for (let i = 0; i < n; i++) {
    const k = kws[i] ?? ["rain", "summer", "home", "freedom", "the river", "stars"][i % 6];
    const [t, theme, genre] = angles[i % angles.length];
    const fill = (s: string) => s.replace("{k}", k).replace("{n}", base);
    out.push({ title: cap(fill(t)).slice(0, 70), songTheme: fill(theme), genre, hook: `Close-up of the character reacting, big text: "${cap(k)}?"`,
      why: kws[i] ? `"${k}" keeps coming up in today's trending titles.` : "Evergreen topic for the page.", format: i === n - 1 && n > 3 ? "compilation" : "music" });
  }
  return out;
}

export const fmtNum = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(Math.round(n)));
