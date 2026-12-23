// Post kit text: A/B titles, description, tags, hashtags, YouTube chapters, pinned comment and captions.
// AI writes it when a key is set; otherwise a template fills it from the song. Platform limits are enforced here.
import { marketLanguages, marketsOf } from "../../shared/markets";
import { LANGUAGES } from "../../shared/grow";
import { z } from "zod";
import type { Chapter, LocalizedText, PostPack } from "../../shared/grow";
import type { LyricLine, SongPlan, SongSection } from "../../shared/music";
import type { AiJson } from "./ai";

export interface PackInput {
  title: string;
  idea: string;
  song?: SongPlan;
  lyrics?: LyricLine[];
  duration: number;           // seconds
  chapters?: Chapter[];       // given (compilations); otherwise made from the lyric sections
  brandHashtags?: string[];
  handle?: string;            // @page name for the pinned comment
  discloseAi: boolean;
  isShort?: boolean;          // Shorts / Reels: no chapters, #Shorts tag
  markets?: string[];         // target countries (main first)
}

export const fmtTime = (t: number) => {
  const s = Math.max(0, Math.floor(t)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`;
};

const SECTION_NAME: Record<SongSection, string> = { intro: "Intro", verse: "Verse", "pre-chorus": "Pre-Chorus", chorus: "Chorus", bridge: "Bridge", outro: "Outro", instrumental: "Instrumental" };

/** One chapter per song section (Verse 1, Chorus, Verse 2, …), following YouTube's rules. */
export function chaptersFromLyrics(lines: LyricLine[], duration: number): Chapter[] {
  const out: Chapter[] = [];
  const count = new Map<string, number>();
  let prev: SongSection | undefined;
  for (const l of [...lines].sort((a, b) => a.start - b.start)) {
    if (l.section === prev) continue;
    prev = l.section;
    const n = (count.get(l.section) ?? 0) + 1;
    count.set(l.section, n);
    const name = SECTION_NAME[l.section] + (l.section === "verse" || (l.section === "chorus" && n > 1) ? ` ${n}` : "");
    out.push({ t: Math.max(0, l.start - 0.5), title: l.section === "chorus" && n === 1 ? "Chorus (the hook)" : name });
  }
  return validChapters(out, duration);
}

/** YouTube chapters: first at 0:00, at least 3, each at least 10 s long. Returns [] when that is not possible. */
export function validChapters(ch: Chapter[], duration: number): Chapter[] {
  const s = [...ch].filter(c => c.t < duration - 10).sort((a, b) => a.t - b.t);
  if (!s.length) return [];
  if (s[0].t > 0) { if (s[0].t < 10) s[0] = { ...s[0], t: 0 }; else s.unshift({ t: 0, title: "Intro" }); }
  const out: Chapter[] = [];
  for (const c of s) {
    const last = out[out.length - 1];
    if (last && c.t - last.t < 10) continue;          // too short: merged into the previous chapter
    out.push({ t: Math.floor(c.t), title: c.title.replace(/[\r\n]+/g, " ").trim().slice(0, 80) });
  }
  if (duration - out[out.length - 1].t < 10) out.pop();
  return out.length >= 3 ? out : [];
}

export const chaptersText = (ch: Chapter[]) => ch.map(c => `${fmtTime(c.t)} ${c.title}`).join("\n");

export const PackSchema = z.object({
  titles: z.array(z.string()).describe("3 different title options to A/B test, each under 90 characters: 1) curiosity, 2) emotion/benefit, 3) keyword-first for search. No ALL CAPS sentences, no fake claims."),
  description: z.string().describe("YouTube description: first 2 lines hook + keywords (they show in search), then 2-4 lines about the song/video, then a call to subscribe. No chapters, no hashtags (added separately)."),
  tags: z.array(z.string()).describe("15-25 YouTube tags: song title, genre, mood, niche keywords, long-tail search phrases. No # signs."),
  hashtags: z.array(z.string()).describe("5-8 hashtags starting with #, most important first."),
  pinnedComment: z.string().describe("A friendly pinned comment from the channel that asks viewers a specific question about the video to start replies. No 'like and subscribe' bait."),
  facebookCaption: z.string().describe("Facebook/Reels caption: 1-3 short lines + a real question. No engagement bait (no 'tag a friend', 'type yes', 'share if')."),
  tiktokCaption: z.string().describe("TikTok caption under 150 characters, casual, with 3-5 hashtags at the end."),
});

export const PACK_SYSTEM = `You write YouTube SEO and social captions for an AI music and story video page with a US / English-speaking audience.
Write for real people first, search second. Use the words people search for (genre, mood, topic, "song", "music video", "lyrics").
Never claim the video is something it is not. Never use real artist names, brands or celebrities. Advertiser-friendly language only.`;

const BAIT = /\b(tag (a|your) friend|type (yes|amen|1)|comment (yes|amen|below if)|share if|like if|smash (that|the) like|like and share)\b/i;

/** Cleans tags/hashtags/titles to each platform's limits and lists what was fixed. */
export function fitPack(p: Omit<PostPack, "warnings" | "madeWith" | "chapters">, inp: PackInput): Omit<PostPack, "madeWith"> {
  const warnings: string[] = [];
  const titles = p.titles.map(t => t.replace(/\s+/g, " ").trim()).filter(Boolean).filter((t, i, a) => a.indexOf(t) === i).map(t => {
    if (t.length > 100) { warnings.push(`A title was cut to YouTube's 100 characters.`); return t.slice(0, 97).replace(/\s+\S*$/, "") + "…"; }
    return t;
  }).slice(0, 3);
  if (!titles.length) titles.push(inp.title.slice(0, 100));
  // tags: no '#', unique (case-insensitive), 500 characters total (YouTube counts quotes around tags with spaces)
  const tags: string[] = []; let used = 0;
  for (const raw of p.tags) {
    const t = raw.replace(/^#/, "").replace(/[<>,]/g, "").replace(/\s+/g, " ").trim();
    if (!t || tags.some(x => x.toLowerCase() === t.toLowerCase())) continue;
    const cost = t.length + (t.includes(" ") ? 2 : 0) + (tags.length ? 1 : 0);
    if (used + cost > 500) { warnings.push("Some tags were dropped to stay under YouTube's 500-character limit."); break; }
    tags.push(t); used += cost;
  }
  let hashtags = [...p.hashtags, ...(inp.brandHashtags ?? [])].map(h => "#" + h.replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "")).filter(h => h.length > 1)
    .filter((h, i, a) => a.findIndex(x => x.toLowerCase() === h.toLowerCase()) === i);
  if (inp.isShort && !hashtags.some(h => /^#shorts$/i.test(h))) hashtags = ["#Shorts", ...hashtags];
  if (hashtags.length > 15) { warnings.push("Hashtags cut to 15 (YouTube ignores all of them above 60, and fewer works better)."); hashtags = hashtags.slice(0, 15); }
  const chapters = inp.isShort ? [] : inp.chapters?.length ? validChapters(inp.chapters, inp.duration) : chaptersFromLyrics(inp.lyrics ?? [], inp.duration);
  if (!inp.isShort && inp.duration >= 60 && !chapters.length) warnings.push("No chapters: YouTube needs at least 3 parts of 10 s or more.");
  const ai = inp.discloseAi ? "🎵 The music and video are made with AI tools (original song, original character)." : "";
  const description = [p.description.trim(), chapters.length ? `Chapters:\n${chaptersText(chapters)}` : "", ai, hashtags.slice(0, 3).join(" ")].filter(Boolean).join("\n\n").slice(0, 5000);
  const fbTags = hashtags.slice(0, 5).join(" ");
  let facebookCaption = [p.facebookCaption.trim(), inp.discloseAi ? "🎵 Music and video made with AI." : "", fbTags].filter(Boolean).join("\n\n");
  if (BAIT.test(facebookCaption)) { warnings.push("Engagement-bait words removed from the Facebook caption (Facebook shows such posts to fewer people)."); facebookCaption = facebookCaption.replace(BAIT, "").replace(/ {2,}/g, " "); }
  let tiktokCaption = p.tiktokCaption.trim();
  if (inp.discloseAi && !/\bai\b/i.test(tiktokCaption)) tiktokCaption = `${tiktokCaption} #AImusic`.trim();
  if (tiktokCaption.length > 2200) tiktokCaption = tiktokCaption.slice(0, 2200);
  return { titles, description, tags, hashtags, chapters, pinnedComment: p.pinnedComment.trim(), facebookCaption, tiktokCaption, warnings: [...new Set(warnings)] };
}

export async function buildPostPack(inp: PackInput, ai?: AiJson): Promise<PostPack> {
  if (ai) {
    const lyric = (inp.lyrics ?? []).slice(0, 40).map(l => l.text).join(" / ");
    const user = [
      `VIDEO TITLE (working): ${inp.title}`,
      `IDEA: ${inp.idea}`,
      inp.song ? `SONG: ${inp.song.title} · ${inp.song.genre} · ${inp.song.concept}` : "",
      lyric ? `LYRICS (start): ${lyric}` : "",
      `LENGTH: ${fmtTime(inp.duration)} ${inp.isShort ? "(a Short / Reel)" : "(full video)"}`,
      inp.handle ? `PAGE: ${inp.handle}` : "",
      inp.markets?.length ? `TARGET MARKETS: ${marketsOf(inp.markets).map(m => m.name).join(", ")}. Write in English, and add 3-6 tags in the other languages of these markets (${marketLanguages(inp.markets).map(langName).join(", ") || "none"}).` : "",
    ].filter(Boolean).join("\n");
    const r = await ai(PackSchema, PACK_SYSTEM, user);
    return { ...fitPack(r, inp), madeWith: "ai" };
  }
  return { ...fitPack(templatePack(inp), inp), madeWith: "template" };
}

/** Post kit without AI, from the song plan (or just the title). */
export function templatePack(inp: PackInput): Omit<PostPack, "warnings" | "madeWith" | "chapters"> {
  const s = inp.song, t = s?.title ?? inp.title, g = s?.genre ?? "original song";
  const hook = (inp.lyrics ?? []).find(l => l.section === "chorus")?.text;
  return {
    titles: [s?.youtubeTitle ?? `${t} (Official AI Music Video)`, `${t}${hook ? ` – "${hook.slice(0, 50)}"` : ""}`, `${t} | ${g} ${inp.isShort ? "" : "Music Video"}`.trim()],
    description: [s?.youtubeDescription ?? `${t}: ${inp.idea}`, s?.concept ?? "", "Subscribe for a new original song every week."].filter(Boolean).join("\n"),
    tags: [t, `${t} song`, `${t} lyrics`, g, `${g} music`, "original song", "ai music video", "new music", ...(s?.hashtags ?? []).map(h => h.replace(/^#/, ""))],
    hashtags: s?.hashtags?.length ? s.hashtags : ["#music", "#newmusic", "#aimusic"],
    pinnedComment: `Which line of "${t}" stayed with you? 👇`,
    facebookCaption: s?.caption ?? `${t} 🎵 What do you think of this one?`,
    tiktokCaption: `${t} 🎵 ${(s?.hashtags ?? ["#music", "#newmusic"]).slice(0, 4).join(" ")}`,
  };
}

/** Plain text file with everything, ready to copy into YouTube / Facebook / TikTok. */
export function packText(p: PostPack): string {
  return [
    "TITLE OPTIONS (test one, change after 48 h if views are low)", ...p.titles.map((t, i) => `${"ABC"[i]}) ${t}`), "",
    "YOUTUBE DESCRIPTION", p.description, "",
    "YOUTUBE TAGS", p.tags.join(", "), "",
    "HASHTAGS", p.hashtags.join(" "), "",
    "PINNED COMMENT", p.pinnedComment, "",
    "FACEBOOK CAPTION", p.facebookCaption, "",
    "TIKTOK CAPTION", p.tiktokCaption, "",
    ...(p.localized ?? []).flatMap(l => [`TITLE + DESCRIPTION IN ${l.name.toUpperCase()} (YouTube Studio → Translations → ${l.name})`, l.title, "", l.description, ""]),
    ...(p.warnings.length ? ["NOTES", ...p.warnings.map(w => `- ${w}`)] : []),
  ].join("\n");
}

const langName = (code: string) => LANGUAGES.find(l => l.code === code)?.name ?? code;

export const LocalizeSchema = z.object({
  items: z.array(z.object({
    lang: z.string().describe("The language code, exactly as given."),
    title: z.string().describe("The title in that language, under 100 characters, natural for local viewers."),
    description: z.string().describe("The whole description in that language. Keep every line break, timestamp (0:00) and hashtag as they are."),
  })),
});
export const LOCALIZE_SYSTEM = `You translate YouTube titles and descriptions for local viewers in other countries.
Keep the meaning and the hook; use the words people in that country would search for. Keep timestamps, hashtags, @handles and line breaks unchanged.
Never add claims, links or names that are not in the original.`;

/** Title A + description in each language (YouTube Studio → Translations). One AI call; languages it skips are left out. */
export async function localizePack(pack: Pick<PostPack, "titles" | "description">, langs: string[], ai: AiJson): Promise<LocalizedText[]> {
  const want = [...new Set(langs)].filter(l => l && l !== "en").slice(0, 8);
  if (!want.length) return [];
  const r = await ai(LocalizeSchema, LOCALIZE_SYSTEM, `Languages: ${want.map(l => `${l} (${langName(l)})`).join(", ")}\n\nTITLE:\n${pack.titles[0]}\n\nDESCRIPTION:\n${pack.description}`);
  return want.map(l => r.items.find(i => i.lang.toLowerCase() === l))
    .filter((i): i is { lang: string; title: string; description: string } => !!i && !!i.title.trim())
    .map(i => ({ lang: i.lang.toLowerCase(), name: langName(i.lang.toLowerCase()), title: [...i.title.trim()].slice(0, 100).join(""), description: i.description.trim().slice(0, 5000) }));
}
