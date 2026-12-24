// Grow features without video work: trends, ideas, post kit, calendar, analytics, safety rules, brand store.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { googleTrends, keywords, parseManual, parseTrendsRss, suggestIdeas, templateIdeas, youtubeNiche, youtubeTrending } from "../src/main/grow/trends.ts";
import { buildPostPack, chaptersFromLyrics, fitPack, packText, validChapters } from "../src/main/grow/seo.ts";
import { planWeek, scheduleFor, syncStatus, CalendarStore } from "../src/main/grow/calendar.ts";
import { facebookStats, goals, insights, isoDur, youtubeStats } from "../src/main/grow/analytics.ts";
import { checkPost, licenseCheck, similarity } from "../src/main/grow/safety.ts";
import { BrandStore } from "../src/main/grow/brand.ts";
import type { AiJson } from "../src/main/grow/ai.ts";
import type { LyricLine, PostItem } from "../src/shared/music.ts";
import type { StatRow, VideoIdea } from "../src/shared/grow.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "fas-grow-"));
type Route = (url: string, init?: RequestInit) => unknown;
function fakeFetch(routes: [RegExp, Route][], calls: string[] = []): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    calls.push(url);
    for (const [re, fn] of routes) if (re.test(url)) {
      const r = fn(url, init);
      return typeof r === "string" ? new Response(r) : r instanceof Response ? r : Response.json(r);
    }
    return Response.json({ error: { message: "no route " + url } }, { status: 404 });
  }) as typeof fetch;
}

const RSS = `<?xml version="1.0"?><rss><channel>
<item><title>Christmas songs</title><ht:approx_traffic>500,000+</ht:approx_traffic><ht:news_item_title><![CDATA[Top holiday playlists &amp; more]]></ht:news_item_title><ht:news_item_url>https://news.example/1</ht:news_item_url></item>
<item><title>snow day</title><ht:approx_traffic>50,000+</ht:approx_traffic></item>
</channel></rss>`;

test("trends: Google Trends RSS, YouTube most popular + niche, plain errors, keywords", async () => {
  const t = parseTrendsRss(RSS);
  assert.equal(t.length, 2);
  assert.equal(t[0].title, "Christmas songs");
  assert.match(t[0].detail!, /500,000\+ searches · Top holiday playlists & more/);
  assert.ok(t[0].score > t[1].score);
  assert.equal((await googleTrends("US", { fetchImpl: fakeFetch([[/trends/, () => RSS]]) })).length, 2);

  const calls: string[] = [];
  const yt = fakeFetch([
    [/\/videos\?part=snippet,statistics&chart=mostPopular/, () => ({ items: [
      { id: "a", snippet: { title: "Winter Love Song (Official Video)", channelTitle: "X", tags: ["winter love", "acoustic"] }, statistics: { viewCount: "9000000" } },
      { id: "b", snippet: { title: "Winter Night Acoustic", channelTitle: "Y" }, statistics: { viewCount: "1000000" } }] })],
    [/\/search\?/, () => ({ items: [{ id: { videoId: "c" } }] })],
    [/\/videos\?part=snippet,statistics&id=c/, () => ({ items: [{ id: "c", snippet: { title: "Bamboo House Build" }, statistics: { viewCount: "5000" } }] })],
  ], calls);
  const pop = await youtubeTrending("KEY", "US", { fetchImpl: yt });
  assert.equal(pop.length, 2);
  assert.match(calls[0], /videoCategoryId=10/); assert.match(calls[0], /regionCode=US/); assert.match(calls[0], /key=KEY/);
  assert.equal(pop[0].url, "https://www.youtube.com/watch?v=a");
  assert.ok(pop[0].score > pop[1].score);
  const niche = await youtubeNiche("KEY", "bamboo house", "US", { fetchImpl: yt }, Date.parse("2026-12-20T00:00:00Z"));
  assert.equal(niche[0].title, "Bamboo House Build");
  assert.match(calls[1], /publishedAfter=2026-11-20/);
  await assert.rejects(youtubeTrending("", "US"), /YouTube Data API key/);
  const quota = fakeFetch([[/.*/, () => Response.json({ error: { message: "quota", errors: [{ reason: "quotaExceeded" }] } }, { status: 403 })]]);
  await assert.rejects(youtubeTrending("K", "US", { fetchImpl: quota }), /quota used up/);

  const kw = keywords([...pop, ...parseManual("1. winter love dance\n2) snow angel")]);
  assert.deepEqual(kw.slice(0, 2).map(k => k.word).sort(), ["winter", "winter love"]);
  assert.ok(kw.some(k => k.word === "winter love"), JSON.stringify(kw));
  assert.ok(!kw.some(k => ["official", "video", "the"].includes(k.word)));
});

test("ideas: template without AI, AI path passes trends and keeps the count", async () => {
  const trends = parseManual("bamboo raft\nrainy jungle night\nsunset river");
  const t = templateIdeas(trends, "jungle builder", 4);
  assert.equal(t.length, 4);
  assert.ok(t.every(i => i.songTheme.length > 10 && i.title.length <= 70));
  assert.equal(t[3].format, "compilation");
  let asked = "";
  const ai: AiJson = (async (_s: unknown, _sys: string, user: string) => {
    asked = user;
    return { ideas: Array.from({ length: 5 }, (_, i) => ({ title: `T${i}`, songTheme: "x", genre: "pop", hook: "h", why: "w", format: "music" })) };
  }) as AiJson;
  const r = await suggestIdeas(trends, "jungle builder", 3, ai);
  assert.equal(r.madeWith, "ai");
  assert.equal(r.ideas.length, 3);
  assert.match(asked, /PAGE NICHE: jungle builder/);
  assert.match(asked, /\[tiktok\] bamboo raft/);
  assert.match(asked, /exactly 3 ideas/);
});

const L = (start: number, end: number, section: LyricLine["section"], text = "la la") => ({ start, end, section, text });

test("post kit: YouTube chapters follow the rules; limits, #Shorts, AI line and bait are handled", async () => {
  const lyr = [L(12, 20, "verse"), L(20, 28, "verse"), L(30, 40, "pre-chorus"), L(41, 55, "chorus"), L(60, 75, "verse"), L(80, 95, "chorus"), L(92, 98, "bridge"), L(106, 120, "chorus")];
  const ch = chaptersFromLyrics(lyr, 150);
  assert.equal(ch[0].t, 0, "first chapter at 0:00");
  assert.equal(ch[0].title, "Intro");
  assert.deepEqual(ch.map(c => c.title), ["Intro", "Verse 1", "Pre-Chorus", "Chorus (the hook)", "Verse 2", "Chorus 2", "Bridge", "Chorus 3"]);
  for (let i = 1; i < ch.length; i++) assert.ok(ch[i].t - ch[i - 1].t >= 10);
  assert.deepEqual(validChapters([{ t: 0, title: "a" }, { t: 5, title: "b" }], 30), [], "fewer than 3 valid parts = no chapters");

  const inp = { title: "Bamboo Home", idea: "a song", duration: 150, lyrics: lyr, discloseAi: true, brandHashtags: ["BambooZara"] };
  const p = fitPack({
    titles: ["A".repeat(120), "Bamboo Home", "Bamboo Home"], description: "Line one.",
    tags: Array.from({ length: 60 }, (_, i) => `#long tag number ${i}`), hashtags: ["music", "#Music", "#new music"],
    pinnedComment: "Which part?", facebookCaption: "Love this. Tag a friend who builds!", tiktokCaption: "new song",
  }, inp);
  assert.equal(p.titles.length, 2);
  assert.ok(p.titles[0].length <= 100);
  const tagChars = p.tags.reduce((a, t, i) => a + t.length + (t.includes(" ") ? 2 : 0) + (i ? 1 : 0), 0);
  assert.ok(tagChars <= 500 && p.tags.every(t => !t.startsWith("#")));
  assert.deepEqual(p.hashtags, ["#music", "#newmusic", "#BambooZara"]);
  assert.match(p.description, /Chapters:\n0:00 Intro\n0:11 Verse 1/);
  assert.match(p.description, /made with AI/);
  assert.doesNotMatch(p.facebookCaption, /tag a friend/i);
  assert.match(p.tiktokCaption, /#AImusic/);
  assert.ok(p.warnings.length >= 2);
  const short = fitPack({ titles: ["x"], description: "d", tags: [], hashtags: ["#a"], pinnedComment: "", facebookCaption: "", tiktokCaption: "" }, { ...inp, isShort: true, duration: 30 });
  assert.equal(short.hashtags[0], "#Shorts");
  assert.deepEqual(short.chapters, []);

  const tpl = await buildPostPack(inp);
  assert.equal(tpl.madeWith, "template");
  assert.match(tpl.titles[0], /Bamboo Home/);
  assert.match(packText(tpl), /TITLE OPTIONS[\s\S]*YOUTUBE TAGS[\s\S]*PINNED COMMENT/);
  const ai: AiJson = (async () => ({ titles: ["One", "Two", "Three"], description: "AI desc", tags: ["bamboo"], hashtags: ["#jungle"], pinnedComment: "Q?", facebookCaption: "Cap", tiktokCaption: "tt #a" })) as AiJson;
  const withAi = await buildPostPack(inp, ai);
  assert.equal(withAi.madeWith, "ai");
  assert.deepEqual(withAi.titles, ["One", "Two", "Three"]);
});

test("calendar: a week at US Eastern times, per platform; status follows the project and Review", () => {
  const ideas: VideoIdea[] = [1, 2, 3].map(i => ({ title: `Idea ${i}`, songTheme: `theme ${i}`, genre: "pop", hook: "h", why: "w", format: "music" }));
  const rows = planWeek({ start: new Date("2026-12-28T12:00:00Z"), days: 2, perDay: 2, times: ["12:00", "19:00"], platforms: ["facebook", "youtube"], ideas });
  assert.equal(rows.length, 8);
  const et = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
  assert.deepEqual([...new Set(rows.map(r => et(r.when)))], ["12/28, 12:00", "12/28, 19:00", "12/29, 12:00", "12/29, 19:00"]);
  assert.deepEqual(rows.map(r => r.title), ["Idea 1", "Idea 1", "Idea 2", "Idea 2", "Idea 3", "Idea 3", "Idea 1", "Idea 1"]);
  assert.throws(() => planWeek({ start: new Date(), days: 1, perDay: 1, times: ["7pm"], platforms: [], ideas }), /not a time/);
  assert.throws(() => planWeek({ start: new Date(), days: 1, perDay: 1, times: [], platforms: [], ideas: [] }), /ideas first/);

  const store = new CalendarStore(tmp());
  let items = store.add(rows.slice(0, 4));
  items = store.update(items[0].id, { musicId: "m1" });
  items = store.update(items[1].id, { musicId: "m2", postId: "p1" });
  items = store.update(items[2].id, { musicId: "gone" });
  const posts = [{ id: "p1", status: "posted", scheduledAt: new Date(Date.now() + 3600_000).toISOString() }] as PostItem[];
  const synced = syncStatus(items, posts, id => (id === "m1" ? "video" : id === "gone" ? "missing" : "audio"));
  assert.deepEqual(synced.map(s => s.status), ["ready", "scheduled", "idea", "idea"]);
  assert.equal(synced[2].musicId, undefined);
  const now = Date.now();
  assert.equal(scheduleFor(new Date(now + 5 * 60_000).toISOString(), now), undefined, "too soon for Facebook");
  assert.ok(scheduleFor(new Date(now + 3 * 86400_000).toISOString(), now));
  assert.equal(scheduleFor(new Date(now + 40 * 86400_000).toISOString(), now), undefined, "more than 30 days");
});

test("analytics: YouTube channel + videos, Facebook videos/reels + insights, what works, goals", async () => {
  assert.equal(isoDur("PT1H2M3S"), 3723); assert.equal(isoDur("PT45S"), 45); assert.equal(isoDur("P1DT1M"), 86460);
  const yt = fakeFetch([
    [/\/channels\?/, () => ({ items: [{ snippet: { title: "Bamboo Zara" }, statistics: { subscriberCount: "420", viewCount: "99000", videoCount: "2" }, contentDetails: { relatedPlaylists: { uploads: "UU1" } } }] })],
    [/\/playlistItems\?/, () => ({ items: [{ contentDetails: { videoId: "v1" } }, { contentDetails: { videoId: "v2" } }] })],
    [/\/videos\?/, () => ({ items: [
      { id: "v1", snippet: { title: "Song?", publishedAt: "2026-12-01T00:00:00Z" }, statistics: { viewCount: "1000", likeCount: "50", commentCount: "4" }, contentDetails: { duration: "PT3M10S" } },
      { id: "v2", snippet: { title: "Short", publishedAt: "2026-12-10T00:00:00Z" }, statistics: { viewCount: "300" }, contentDetails: { duration: "PT40S" } }] })],
  ]);
  const y = await youtubeStats("K", "UCabcdefghijklmnop", { fetchImpl: yt });
  assert.equal(y.channel.followers, 420);
  assert.deepEqual(y.rows.map(r => [r.id, r.views, r.seconds]), [["v1", 1000, 190], ["v2", 300, 40]]);
  await assert.rejects(youtubeStats("K", "bad"), /channel ID/);

  const fbCalls: string[] = [];
  const fb = fakeFetch([
    [/\/v24\.0\/PAGE\?fields/, () => ({ name: "Bamboo Zara", followers_count: 3200 })],
    [/\/PAGE\/videos\?/, () => ({ data: [{ id: "f1", title: "", description: "Rain song\nmore", created_time: "2026-12-05T23:00:00+0000", length: 180, permalink_url: "/reel/f1" }] })],
    [/\/PAGE\/video_reels\?/, () => ({ data: [{ id: "f2", description: "Reel one", created_time: "2026-12-06T17:00:00+0000", length: 30 }] })],
    [/\/f1\/video_insights/, () => ({ data: [{ name: "total_video_views", values: [{ value: 5000 }] }, { name: "total_video_avg_time_watched", values: [{ value: 42000 }] }, { name: "total_video_view_total_time", values: [{ value: 600000 }] }] })],
    [/\/f2\/video_insights/, () => Response.json({ error: { message: "perm" } }, { status: 400 })],
  ], fbCalls);
  const f = await facebookStats("PAGE", "TOK", "v24.0", { fetchImpl: fb });
  assert.equal(f.channel.followers, 3200);
  const f1 = f.rows.find(r => r.id === "f1")!;
  assert.equal(f1.title, "Rain song");
  assert.equal(f1.views, 5000); assert.equal(f1.avgViewSec, 42); assert.equal(f1.watchMinutes, 10);
  assert.equal(f1.url, "https://www.facebook.com/reel/f1");
  assert.equal(f.rows.find(r => r.id === "f2")!.views, 0, "a video without insight permission still shows");
  assert.ok(fbCalls.every(u => u.includes("access_token=TOK")));

  const now = Date.parse("2026-12-20T00:00:00Z");
  const row = (i: number, views: number, seconds: number, hourUtc: number, title = `Video ${i}`): StatRow =>
    ({ platform: "facebook", id: String(i), title, published: new Date(Date.UTC(2026, 11, 10, hourUtc)).toISOString(), seconds, views });
  const rows = [row(1, 9000, 30, 0), row(2, 8000, 45, 1), row(3, 7000, 20, 23), row(4, 500, 200, 14), row(5, 400, 240, 15), row(6, 300, 180, 13)];
  const ins = insights(rows, now);
  assert.match(ins[0].detail, /Video 1/);
  const len = ins.find(i => i.label.startsWith("Length"))!;
  assert.match(len.label, /Shorts\/Reels/);
  assert.ok(ins.some(i => /Post time/.test(i.label) && /evening/.test(i.label)), JSON.stringify(ins));
  assert.match(insights(rows.slice(0, 2), now)[0].label, /Not enough/);
  assert.deepEqual(goals([f.channel, y.channel]).map(g => [g.have, g.need]), [[3200, 10000], [420, 1000]]);
});

test("safety: Suno free plan blocks, re-posts and bait are caught, AI label checked", () => {
  assert.equal(licenseCheck({ source: "suno", plan: "free" }).level, "fail");
  assert.equal(licenseCheck({ source: "suno", plan: "pro", songUrl: "https://suno.com/song/x" }).level, "ok");
  assert.equal(licenseCheck(undefined).level, "warn");
  assert.equal(licenseCheck({ source: "own", plan: "other" }).level, "ok");
  const h = ["00ff00ff00ff00ff", "123456789abcdef0", "0f0f0f0f0f0f0f0f"];
  assert.equal(similarity(h, h), 1);
  assert.equal(similarity(h, ["ffffffff00000000"]), 0);
  assert.equal(similarity(["123456789abcdef1"], ["123456789abcdef0"]), 1, "1 bit off = same frame");
  const item = { id: "p2", project: "m", kind: "full", video: "/x.mp4", aspect: "9:16", title: "Song", caption: "New song! Tag a friend 🎵", status: "pending", createdAt: 0 } as PostItem;
  const base = { discloseAi: false, isMusic: true, license: { source: "suno" as const, plan: "free" as const }, hashes: h, posted: [{ file: "/old.mp4", hashes: h, kind: "posted" as const, title: "Old", at: 0, postId: "p1" }],
    outsideShare: 0.7, outsideFiles: ["/Downloads/clip.mp4"], width: 640, height: 360, duration: 120 };
  const r = checkPost(item, base);
  const lv = Object.fromEntries(r.items.map(i => [i.id, i.level]));
  assert.equal(r.ok, false);
  assert.deepEqual(lv, { disclose: "warn", license: "fail", reuse: "fail", original: "warn", bait: "warn", format: "warn", elsewhere: "info" });
  const good = checkPost({ ...item, caption: "Which line? 🎵 Music and video made with AI. #music" },
    { ...base, discloseAi: true, license: { source: "suno", plan: "premier" }, posted: [], outsideShare: 0, outsideFiles: [], width: 1080, height: 1920, duration: 45 });
  assert.equal(checkPost({ ...item, caption: "ផ្ទះឫស្សី\n\n🤖 សំឡេងបង្កើតដោយ AI។" }, base).items.find(i => i.id === "disclose")!.level, "ok", "the AI note of a dubbed video, in its own language");
  assert.equal(good.ok, true);
  assert.ok(good.items.filter(i => i.id !== "elsewhere").every(i => i.level === "ok"), JSON.stringify(good.items));
});

test("brand store: copies files in, keeps them when edited, cleans up on delete", () => {
  const d = tmp(), logo = path.join(d, "logo.png"), ref = path.join(d, "zara.jpg");
  fs.writeFileSync(logo, "png"); fs.writeFileSync(ref, "jpg");
  const s = new BrandStore(path.join(d, "data"));
  const b = s.save({ name: " BambooZara ", handle: "@BambooZara", logo, characters: [{ name: "Zara", dna: "white crop tank", refs: [ref] }], hashtags: ["bamboo", "#jungle life"], lyricColor: "nope" });
  assert.equal(b.name, "BambooZara");
  assert.notEqual(b.logo, logo); assert.ok(fs.existsSync(b.logo!));
  assert.ok(b.characters[0].refs[0].includes(b.id));
  assert.deepEqual(b.hashtags, ["#bamboo", "#junglelife"]);
  assert.equal(b.lyricColor, "#FFFFFF");
  const b2 = s.save({ id: b.id, name: "BambooZara", style: "golden jungle light" });
  assert.equal(b2.logo, b.logo, "unchanged files are kept");
  assert.equal(b2.style, "golden jungle light");
  assert.equal(s.save({ id: b.id, name: "BambooZara", logo: "" }).logo, undefined, "empty removes the logo");
  assert.throws(() => s.save({ name: "x", logo: path.join(d, "missing.png") }), /not found/);
  assert.throws(() => s.save({ name: "  " }), /name/);
  s.remove(b.id);
  assert.equal(s.list().length, 0);
  assert.ok(!fs.existsSync(path.dirname(b.characters[0].refs[0])));
});
