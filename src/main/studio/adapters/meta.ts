// Instagram and Facebook through Meta's official Graph API with the user's own Page token:
// own Page videos and own Instagram Reels (with file links), hashtag top videos and public business accounts (numbers only).
import type { SourceVideo } from "../../../shared/studio";
import { StudioError } from "../http";
import { count, first, links, makeSource, videosIn, when, type J } from "./normalize";
import type { AdapterContext, DiscoverInput, SourceAdapter } from "./types";

const IG_FIELDS = "id,media_type,media_product_type,media_url,permalink,caption,like_count,comments_count,timestamp";
const FB_FIELDS = "id,title,description,created_time,length,permalink_url,source,picture,format";

async function graph(c: AdapterContext, path: string, signal?: AbortSignal): Promise<J> {
  const url = `${c.base("graph")}/${c.facebook().graphVersion}/${path}${path.includes("?") ? "&" : "?"}access_token=${encodeURIComponent(c.secret("facebook") ?? "")}`;
  try { return await c.http<J>(url, { service: "Facebook / Instagram", signal }); }
  catch (e) {
    if (e instanceof StudioError && e.o.status === 400) {
      if (/expired|session|access token|OAuth/i.test(e.message)) throw new StudioError("auth", e.message, { ...e.o, hint: "Your Page token ended or is wrong. Make a new one and save it in Settings → Connections." });
      if (/permission/i.test(e.message)) throw new StudioError("auth", e.message, { ...e.o, hint: "The Page token needs the permissions instagram_basic, instagram_manage_insights and pages_read_engagement." });
    }
    throw e;
  }
}

function fbVideo(v: J, pageName: string): SourceVideo {
  const id = String(v.id), f = ((first(v, "format") ?? []) as J[]).filter(x => x.width && x.height).pop();
  const link = String(v.permalink_url ?? "");
  return makeSource({
    platform: "facebook", video_id: id, title: String(first(v, "title", "description") ?? ""), source_url: link ? new URL(link, "https://www.facebook.com").href : `https://www.facebook.com/reel/${id}`,
    media_url: links(v.source)[0] ?? null, author: { name: pageName, id: null, url: null }, duration: Number(v.length) || null, width: Number(f?.width) || null, height: Number(f?.height) || null,
    engagement: { views: count(first(v, "views")), likes: count(first(v, "likes.summary.total_count")), comments: count(first(v, "comments.summary.total_count")) }, published_at: when(v.created_time), thumbnail_url: links(v.picture)[0] ?? null,
    license_hint: "It is on your own Facebook Page.",
  });
}

export const meta: SourceAdapter = {
  id: "meta", name: "Facebook + Instagram (official)", kind: "official", platforms: ["instagram", "facebook"],
  missing(c, p) {
    if (!c.secret("facebook")) return "Add your Facebook Page token in Settings → Connections.";
    if (p === "instagram" && !c.studio().instagramUserId) return "Add your Instagram account ID in Repurpose → Sources.";
    if (p === "facebook" && !c.facebook().pageId) return "Add your Facebook Page ID in Settings → Connections.";
    return null;
  },
  modes: p => (p === "instagram" ? ["hashtag", "creator"] : ["creator"]),        // Meta has no public trending list or keyword search

  async check(c) {
    const page = c.facebook().pageId, ig = c.studio().instagramUserId, out: string[] = [];
    if (page) out.push(`Page "${String((await graph(c, `${page}?fields=id,name`)).name ?? page)}"`);
    if (ig) out.push(`Instagram @${String((await graph(c, `${ig}?fields=username`)).username ?? ig)}`);
    return out.length ? `Connected: ${out.join(" and ")}.` : "The token is saved. Add the Page ID or the Instagram account ID.";
  },

  async discover(q: DiscoverInput, c) {
    const n = Math.min(50, q.limit);
    if (q.platform === "facebook") {
      const page = c.facebook().pageId, who = q.keyword.replace(/\/+$/, "").split("/").pop()?.replace(/^@/, "") ?? "";
      if (who && who !== page && who.toLowerCase() !== "me") {
        const me = await graph(c, `${page}?fields=id,name,username`, q.signal);
        if (![me.id, me.name, me.username].some(x => String(x ?? "").toLowerCase() === who.toLowerCase())) throw new StudioError("not_supported", "Facebook lets apps read only your own Page's videos.", { hint: "For another page's video: paste its link, get the owner's permission and the file, then use Attach file." });
      }
      const r = await graph(c, `${page}/videos?fields=${FB_FIELDS},from&limit=${n}`, q.signal);
      return ((r.data ?? []) as J[]).map(v => fbVideo(v, String(first(v, "from.name") ?? "My Page")));
    }
    const ig = c.studio().instagramUserId;
    if (q.mode === "hashtag") {
      const tag = q.keyword.trim().replace(/^#/, "").replace(/\s+/g, "");
      const h = await graph(c, `ig_hashtag_search?user_id=${ig}&q=${encodeURIComponent(tag)}`, q.signal), id = first(h, "data.0.id");
      if (!id) throw new StudioError("not_found", `Instagram has no hashtag #${tag}.`);
      const r = await graph(c, `${id}/top_media?user_id=${ig}&fields=id,media_type,media_url,permalink,caption,like_count,comments_count,timestamp&limit=${n}`, q.signal);
      return videosIn("instagram", r);
    }
    const who = q.keyword.replace(/\/+$/, "").split("/").pop()?.replace(/^@/, "") ?? "";
    const mine = await graph(c, `${ig}?fields=username`, q.signal);
    if (!who || who.toLowerCase() === "me" || who.toLowerCase() === String(mine.username ?? "").toLowerCase()) {
      const r = await graph(c, `${ig}/media?fields=${IG_FIELDS},thumbnail_url,username&limit=${n}`, q.signal);
      return videosIn("instagram", r).map(v => ({ ...v, license_hint: "It is on your own Instagram account." }));
    }
    const r = await graph(c, `${ig}?fields=business_discovery.username(${encodeURIComponent(who)}){username,media.limit(${n}){${IG_FIELDS}}}`, q.signal);
    const url = `https://www.instagram.com/${who}/`;
    return videosIn("instagram", r).map(v => ({ ...v, author: { name: who, id: who, url } }));
  },

  async byLink(ref, c, signal) {
    if (ref.platform !== "facebook") throw new StudioError("not_supported", "Instagram's official service cannot open one single link.");
    const v = await graph(c, `${ref.id}?fields=${FB_FIELDS},from`, signal);
    return fbVideo(v, String(first(v, "from.name") ?? "My Page"));
  },

  async media(v, own, c, signal) {
    if (!own) return null;                          // Meta hands out files of the user's own account only
    if (v.platform === "facebook") { const r = await graph(c, `${v.video_id}?fields=source`, signal); const u = links(r.source)[0]; return u ? { url: u } : null; }
    const r = await graph(c, `${c.studio().instagramUserId}/media?fields=media_type,media_url,permalink&limit=100`, signal);
    const hit = ((r.data ?? []) as J[]).find(x => String(x.permalink ?? "").includes(`/${v.video_id}`)), u = links(hit?.media_url)[0];
    return u ? { url: u } : null;
  },
};
