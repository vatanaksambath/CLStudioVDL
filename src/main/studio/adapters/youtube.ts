// YouTube Data API v3 (official, free key). It finds videos and their numbers, and can ask for Creative Commons videos only.
// YouTube gives no file links: the user attaches the original file (own videos: YouTube Studio -> Download).
import type { SourceVideo } from "../../../shared/studio";
import { StudioError } from "../http";
import { count, first, links, makeSource, seconds, when, type J } from "./normalize";
import type { AdapterContext, DiscoverInput, SourceAdapter } from "./types";

const DETAILS = "part=snippet,statistics,contentDetails,status,player&maxHeight=1000&maxWidth=1000";

async function call(c: AdapterContext, path: string, signal?: AbortSignal): Promise<J> {
  try { return await c.http<J>(`${c.base("youtube")}/${path}&key=${encodeURIComponent(c.secret("youtube") ?? "")}`, { service: "YouTube", signal, gapMs: 120 }); }
  catch (e) {
    if (e instanceof StudioError && e.o.status === 403) throw new StudioError("quota", e.message, { ...e.o, hint: "Today's free YouTube requests are used up, or \"YouTube Data API v3\" is not switched on for this key." });
    if (e instanceof StudioError && e.o.status === 400) throw new StudioError("auth", e.message, { ...e.o, hint: "Check the YouTube key in Settings → Connections." });
    throw e;
  }
}

function toSource(v: J): SourceVideo {
  const id = String(v.id), dur = seconds(first(v, "contentDetails.duration")), w = Number(first(v, "player.embedWidth")), h = Number(first(v, "player.embedHeight"));
  const ch = String(first(v, "snippet.channelId") ?? ""), cc = first(v, "status.license") === "creativeCommon", short = dur !== null && dur <= 180 && (!w || h >= w);
  return makeSource({
    platform: "youtube", video_id: id, title: String(first(v, "snippet.title") ?? ""), source_url: short ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`,
    author: { name: String(first(v, "snippet.channelTitle") ?? ""), id: ch || null, url: ch ? `https://www.youtube.com/channel/${ch}` : null },
    hashtags: ((first(v, "snippet.tags") ?? []) as string[]).slice(0, 15), duration: dur, orientation: w && h ? (w > h ? "landscape" : h > w ? "portrait" : "square") : null,
    engagement: { views: count(first(v, "statistics.viewCount")), likes: count(first(v, "statistics.likeCount")), comments: count(first(v, "statistics.commentCount")) },
    published_at: when(first(v, "snippet.publishedAt")), thumbnail_url: links(first(v, "snippet.thumbnails.maxres.url", "snippet.thumbnails.standard.url", "snippet.thumbnails.high.url", "snippet.thumbnails.medium.url", "snippet.thumbnails.default.url"))[0] ?? null,
    license_hint: cc ? "YouTube lists it as Creative Commons (CC BY): you may edit and repost it if you name the creator. Check that the uploader really made it." : null,
  });
}

async function details(ids: string[], c: AdapterContext, signal?: AbortSignal): Promise<SourceVideo[]> {
  const out: SourceVideo[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const j = await call(c, `videos?${DETAILS}&id=${ids.slice(i, i + 50).join(",")}`, signal);
    out.push(...((j.items ?? []) as J[]).map(toSource));
  }
  return out;
}

export const youtube: SourceAdapter = {
  id: "youtube", name: "YouTube (official)", kind: "official", platforms: ["youtube"],
  missing: c => (c.secret("youtube") ? null : "Add a free YouTube Data API key in Settings → Connections."),
  modes: () => ["trending", "keyword", "hashtag", "creator"],

  async check(c) { await call(c, "videos?part=id&chart=mostPopular&maxResults=1"); return "The YouTube key works."; },

  async discover(q: DiscoverInput, c) {
    if (q.mode === "creator") {
      const who = /(@[^/\s]+|UC[\w-]{20,})/.exec(q.keyword)?.[1] ?? `@${q.keyword.trim().replace(/^@/, "")}`;
      const ch = await call(c, `channels?part=contentDetails&${who.startsWith("UC") ? `id=${who}` : `forHandle=${encodeURIComponent(who)}`}`, q.signal);
      const list = first((ch.items as J[] | undefined)?.[0], "contentDetails.relatedPlaylists.uploads");
      if (!list) throw new StudioError("not_found", `YouTube: no channel called ${who}.`);
      const it = await call(c, `playlistItems?part=contentDetails&playlistId=${list}&maxResults=${Math.min(50, q.limit)}`, q.signal);
      return details(((it.items ?? []) as J[]).map(x => String(first(x, "contentDetails.videoId") ?? "")).filter(Boolean), c, q.signal);
    }
    // the most watched Shorts of the last days (the "most popular" list of the API has almost no Shorts)
    const days = q.filters.since_days ?? (q.mode === "trending" ? 7 : 90), after = new Date(c.now() - days * 86_400_000).toISOString();
    const words = q.mode === "trending" ? "#shorts" : q.mode === "hashtag" ? `#${q.keyword.trim().replace(/^#/, "")}` : q.keyword;
    const s = await call(c, `search?part=snippet&type=video&order=viewCount&videoDuration=${(q.filters.max_duration ?? 240) <= 240 ? "short" : "any"}&maxResults=${Math.min(50, Math.max(10, q.limit))}` +
      `&publishedAfter=${encodeURIComponent(after)}&q=${encodeURIComponent(words)}${q.filters.region ? `&regionCode=${encodeURIComponent(q.filters.region)}` : ""}${q.filters.cc_only ? "&videoLicense=creativeCommon" : ""}`, q.signal);
    return details(((s.items ?? []) as J[]).map(x => String(first(x, "id.videoId") ?? "")).filter(Boolean), c, q.signal);
  },

  async byLink(ref, c, signal) {
    const [v] = await details([ref.id], c, signal);
    if (!v) throw new StudioError("not_found", "YouTube: this video is private, deleted or does not exist.");
    return v;
  },
};
