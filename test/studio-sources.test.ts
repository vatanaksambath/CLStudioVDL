// Repurpose Studio, part 1: links, source adapters (against a local fake of every service), fallback, filters, review queue, rights, auto-fetch.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakePlatforms } from "./fixtures/fake-platforms.mjs";
import { makeHttp, RateLimiter, StudioError, backoffMs, errorInfo } from "../src/main/studio/http.ts";
import { expandShort, findLinks, parseLink } from "../src/main/studio/urls.ts";
import { count, makeSource, seconds, when } from "../src/main/studio/adapters/normalize.ts";
import { ADAPTERS, candidates, givesFiles, type AdapterContext } from "../src/main/studio/adapters/index.ts";
import { bestFiles, openLicense } from "../src/main/studio/adapters/open.ts";
import { tikhub } from "../src/main/studio/adapters/tikhub.ts";
import { dtk, dtkVersion } from "../src/main/studio/adapters/dtk.ts";
import { meta } from "../src/main/studio/adapters/meta.ts";
import { Discovery } from "../src/main/studio/discover.ts";
import { Library, passes } from "../src/main/studio/library.ts";
import { nextRun, Scheduler, WatchStore } from "../src/main/studio/schedule.ts";
import { shortCredit, DEFAULT_STUDIO, isMyAccount, rightsOk, type SourceVideo, type StudioSettings } from "../src/shared/studio.ts";
import type { AiJson } from "../src/main/grow/ai.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "fas-studio Zara's វីដេអូ-"));
type Fake = Awaited<ReturnType<typeof fakePlatforms>>;
let fake: Fake;
before(async () => { fake = await fakePlatforms(); });
after(async () => { await fake.close(); fs.rmSync(root, { recursive: true, force: true }); });

function ctx(studio: Partial<StudioSettings> = {}, secrets: Record<string, string> = {}): AdapterContext {
  const waits = async () => undefined;
  return {
    http: makeHttp({ wait: waits, limiter: new RateLimiter(waits) }), studio: () => ({ ...DEFAULT_STUDIO, tikhubBase: `${fake.base}/tikhub`, ...studio }), secret: n => secrets[n],
    facebook: () => ({ pageId: "page1", graphVersion: "v25.0" }), fetchImpl: fetch, wait: waits, now: () => Date.now(),
    base: n => `${fake.base}/${{ youtube: "yt", graph: "graph", bilibili: "bili", bilibiliSearch: "bilisearch", tiktokWeb: "ttweb", youtubeWeb: "ytweb", archive: "ia", commons: "wm", nasa: "nasa", peertube: "pt" }[n]}`,
  };
}
const ALL = { tikhub: "tk-good", youtube: "yt-good", facebook: "EAA-good" };
let n = 0;
function studio(c: AdapterContext, ai?: AiJson, accounts: string[] = []) {
  const dir = path.join(root, `lib${n++}`), library = new Library(path.join(dir, "sources.json"), () => accounts);
  return { dir, library, d: new Discovery({ ctx: c, library, dir, ai: () => ai, log: () => undefined }) };
}

test("links of all platforms, share texts and share links", async () => {
  const ok: [string, string, string, string][] = [
    ["https://www.douyin.com/video/7412345678901234567?x=1", "douyin", "video", "7412345678901234567"], ["https://www.douyin.com/discover?modal_id=7412345678901234567", "douyin", "video", "7412345678901234567"],
    ["https://www.douyin.com/user/MS4wLjABAAAA-x_y", "douyin", "creator", "MS4wLjABAAAA-x_y"], ["https://www.kuaishou.com/short-video/3xabc99", "kuaishou", "video", "3xabc99"],
    ["https://www.xiaohongshu.com/explore/66b0c1d2000000001f00abcd?xsec_token=AB%3D", "xiaohongshu", "video", "66b0c1d2000000001f00abcd"], ["https://www.bilibili.com/video/BV1xx411c7mD/?p=1", "bilibili", "video", "BV1xx411c7mD"],
    ["https://space.bilibili.com/12", "bilibili", "creator", "12"], ["https://www.tiktok.com/@maker/video/7399988877760001112?q=1", "tiktok", "video", "7399988877760001112"], ["https://www.tiktok.com/@maker", "tiktok", "creator", "maker"],
    ["https://www.instagram.com/reel/DAbc123/?igsh=1", "instagram", "video", "DAbc123"], ["https://www.instagram.com/forestmaker/", "instagram", "creator", "forestmaker"], ["https://www.facebook.com/reel/1234567890", "facebook", "video", "1234567890"],
    ["https://www.youtube.com/shorts/aaaaaaaaaa1?si=1", "youtube", "video", "aaaaaaaaaa1"], ["https://youtu.be/aaaaaaaaaa1?t=3", "youtube", "video", "aaaaaaaaaa1"], ["https://www.youtube.com/@BambooZara", "youtube", "creator", "@BambooZara"],
    ["https://cdn.example.com/a/Forest%20walk.mp4", "other", "video", "Forest walk"],
    ["https://archive.org/details/bamboo-workshop-1958?autoplay=1", "archive", "video", "bamboo-workshop-1958"], ["https://commons.wikimedia.org/wiki/File:Bamboo_bridge_(2).webm", "commons", "video", "Bamboo bridge (2).webm"],
    ["https://commons.m.wikimedia.org/wiki/File:%E1%9E%9F%E1%9F%92%E1%9E%96%E1%9E%B6%E1%9E%93.webm", "commons", "video", "ស្ពាន.webm"], ["https://images.nasa.gov/details/jsc2024m000101", "nasa", "video", "jsc2024m000101"],
    ["https://videos.example.net/w/kkGMgK9ZtnKfYAgnEtQxbv", "peertube", "video", "kkGMgK9ZtnKfYAgnEtQxbv"], ["https://videos.example.net/videos/watch/9c9de5e8-0a1e-484a-b099-e80766180a6d", "peertube", "video", "9c9de5e8-0a1e-484a-b099-e80766180a6d"],
  ];
  for (const [url, platform, kind, id] of ok) { const r = parseLink(url)!; assert.deepEqual([r.platform, r.kind, r.id], [platform, kind, id], url); }
  assert.equal(parseLink("javascript:alert(1)"), null);
  assert.equal(parseLink("file:///etc/passwd"), null);
  assert.equal(parseLink("https://notdouyin.com/video/123")!.platform, "other", "a look-alike host is not the platform");
  const share = findLinks("3.20 abC:/ 竹屋 # 手工 https://v.douyin.com/iRabc/ 复制此链接，打开Dou音搜索，直接观看视频！ and https://vm.tiktok.com/ZMabc/.");
  assert.deepEqual(share.map(r => [r.platform, r.kind]), [["douyin", "short"], ["tiktok", "short"]]);

  const via = (to: string) => ((_u: string, _o: unknown) => fetch(`${fake.base}/s/${to}`, { redirect: "manual" })) as unknown as typeof fetch;
  const real = await expandShort(share[0], via("dy"));
  assert.equal(real.url, "https://www.douyin.com/video/7419999999999999999");
  await assert.rejects(expandShort(share[0], via("evil")), /does not lead to a video/);
});

test("numbers, dates and lengths in every spelling", () => {
  assert.deepEqual(["1.2万", "10w+", "3亿", "1,234", "3.4M", 57, "", "abc", -1].map(count), [12000, 100000, 300000000, 1234, 3400000, 57, null, null, null]);
  assert.deepEqual(["PT1M5S", "3:25", "1:02:03", 41, "x"].map(seconds), [65, 205, 3723, 41, null]);
  assert.equal(when(1766500000), when(1766500000_000));
  assert.equal(when("nope"), null);
});

test("web requests: retry with growing pauses, wait when told, no retry for a wrong key, web page instead of data", async () => {
  const pauses: number[] = [], http = makeHttp({ wait: async ms => { pauses.push(ms); }, limiter: new RateLimiter(async () => undefined), random: () => 0.5 });
  let hits = 0;
  const seq = (...codes: [number, unknown, Record<string, string>?][]) => makeHttp({ wait: async ms => { pauses.push(ms); }, limiter: new RateLimiter(async () => undefined), random: () => 0.5, fetchImpl: (async () => { const [s, b, h] = codes[Math.min(hits++, codes.length - 1)]; return new Response(typeof b === "string" ? b : JSON.stringify(b), { status: s, headers: h }); }) as unknown as typeof fetch });
  assert.deepEqual(await seq([503, "x"], [502, "x"], [200, { ok: 1 }])("https://a.example/x"), { ok: 1 });
  assert.deepEqual(pauses.splice(0), [1000, 2000]);
  hits = 0;
  await seq([429, {}, { "Retry-After": "7" }], [200, {}])("https://a.example/x");
  assert.deepEqual(pauses.splice(0), [7000]);
  hits = 0;
  await assert.rejects(seq([429, {}, { "Retry-After": "600" }])("https://a.example/x"), (e: StudioError) => e.code === "rate_limited" && errorInfo(e).retry_after === 600);
  assert.equal(hits, 1, "a very long pause is told to the user, not waited for");
  hits = 0;
  await assert.rejects(seq([401, { detail: "bad key" }])("https://a.example/x"), (e: StudioError) => e.code === "auth" && /bad key/.test(e.message));
  assert.equal(hits, 1);
  await assert.rejects(seq([200, "<html>login</html>"])("https://a.example/x"), (e: StudioError) => e.code === "bad_response");
  await assert.rejects(seq([400, { detail: { message: "Cookie expired, please log in again" } }])("https://a.example/x"), (e: StudioError) => e.code === "cookie_expired");
  await assert.rejects(http("http://127.0.0.1:9/x", { retries: 0 }), (e: StudioError) => e.code === "network");
  const stop = new AbortController(); stop.abort();
  await assert.rejects(http(`${fake.base}/feed.json`, { signal: stop.signal }), (e: StudioError) => e.code === "cancelled");
  assert.ok(backoffMs(20, () => 1) <= 37_500);
  // one request per gap and host
  const at: number[] = []; let clock = 0;
  const lim = new RateLimiter(async ms => { at.push(ms); }, () => clock);
  await lim.take("a", 100); await lim.take("a", 100); await lim.take("a", 100); await lim.take("b", 100);
  assert.deepEqual(at, [100, 200]); clock = 1000; await lim.take("a", 100); assert.equal(at.length, 2);
});

test("TikHub: trending, search, hashtag, creator, link and topics for six platforms in one shape", async () => {
  const c = ctx({}, ALL), f = { filters: {}, limit: 10 };
  const got: Record<string, SourceVideo> = {};
  for (const platform of tikhub.platforms) for (const mode of ["trending", "keyword", "hashtag", "creator"] as const) {
    const r = await tikhub.discover!({ platform, mode, keyword: mode === "trending" ? "" : mode === "hashtag" ? "#diy" : "bamboo", ...f }, c);
    assert.ok(r.length >= 1, `${platform} ${mode}`);
    for (const v of r) { assert.equal(v.platform, platform); assert.equal(v.rights_status, "unverified"); assert.match(v.source_url, /^https:\/\//); assert.ok(v.title && v.author.name !== "unknown", `${platform} ${mode}`); }
    got[`${platform}_${mode}`] = r[0];
  }
  const d = got.douyin_trending;
  assert.deepEqual([d.id, d.duration, d.orientation, d.engagement.likes, d.engagement.views], ["douyin_7411", 30, "portrait", 900000, null], "0 views from Douyin means not told");
  assert.deepEqual(d.hashtags, ["竹子", "手工"]);
  assert.equal((await tikhub.discover!({ platform: "douyin", mode: "keyword", keyword: "竹", ...f }, c)).length, 1, "picture posts are left out");
  assert.deepEqual([got.kuaishou_trending.video_id, got.kuaishou_trending.duration, got.kuaishou_trending.engagement.views], ["3xabc99", 48, 880000]);
  assert.deepEqual([got.xiaohongshu_trending.engagement.likes, got.xiaohongshu_trending.duration, got.xiaohongshu_trending.dimensions?.height], [12000, 25, 1440]);
  assert.ok(got.xiaohongshu_trending.source_url.includes("xsec_token="));
  assert.deepEqual([got.bilibili_trending.title, got.bilibili_trending.duration, got.bilibili_trending.engagement.views], ["竹屋建造", 751, 352000]);
  assert.deepEqual([got.instagram_trending.video_id, got.instagram_trending.engagement.views, got.instagram_trending.author.id], ["DAbc123", 640000, "forestmaker"]);
  assert.deepEqual([got.tiktok_trending.duration, got.tiktok_trending.source_url], [41, "https://www.tiktok.com/@maker/video/8101"]);
  const b = await tikhub.byLink!(parseLink("https://www.bilibili.com/video/BV1xx411c7mD")!, c);
  assert.equal(b.orientation, "landscape"); assert.match(b.license_hint ?? "", /re-post/);
  assert.deepEqual((await tikhub.topics!("douyin", "", c)).map(t => [t.topic, t.heat]), [["竹子做的房子", 11800000], ["手工达人", 9900000]]);
  assert.equal((await tikhub.topics!("tiktok", "", c))[0].topic, "bamboo life hack");
  assert.equal((await tikhub.topics!("kuaishou", "", c))[0].heat, 9800000);
});

test("file links: other people's videos only with the platform's own mark and only when downloads are on; own videos clean", async () => {
  const c = ctx({}, ALL), v = await tikhub.byLink!(parseLink("https://www.douyin.com/video/7419")!, c);
  assert.match((await tikhub.media!(v, false, c))!.url, /marked-7419/);
  assert.ok(!(await tikhub.media!(v, false, c))!.more?.length, "the clean stream is never offered for somebody else's video");
  assert.match((await tikhub.media!(v, true, c))!.url, /clean-7419/);
  const off = await tikhub.byLink!(parseLink("https://www.douyin.com/video/7420")!, c);
  await assert.rejects(tikhub.media!(off, false, c), (e: StudioError) => e.code === "download_not_allowed" && /Attach file/.test(e.o.hint ?? ""));
  assert.deepEqual([givesFiles(c, "bilibili", [tikhub]), givesFiles(c, "douyin", [tikhub])?.id], [null, "tikhub"]);
  assert.ok(!/clean/.test(v.media_url ?? ""), "the list keeps only the marked link");
});

test("your own Douyin/TikTok server: version 4 and 5 are recognised; expired cookies are explained", async () => {
  const four = ctx({ dtkBase: `${fake.base}/dtk4/` }), five = ctx({ dtkBase: `${fake.base}/dtk5` }, { dtk: "dtk_good" });
  assert.equal(await dtkVersion(four), 4); assert.equal(await dtkVersion(five), 5);
  const link = parseLink("https://www.douyin.com/video/7419001")!;
  const a = await dtk.byLink!(link, four), b = await dtk.byLink!(link, five);
  assert.deepEqual([a.id, b.id], ["douyin_7419001", "douyin_7419001"]);
  assert.deepEqual([b.duration, b.engagement.likes, b.hashtags], [42, 50, ["bamboo", "build"]]);
  assert.match((await dtk.media!(a, false, four))!.url, /marked/); assert.match((await dtk.media!(a, true, four))!.url, /clean/);
  assert.equal(await dtk.media!(b, false, five), null, "version 5 only has the clean stream");
  assert.match((await dtk.media!(b, true, five))!.url, /clean/);
  assert.equal(await dtk.media!({ ...b, platform: "tiktok", source_url: "https://www.tiktok.com/@me/video/900111" }, true, five), null, "TikTok links of version 5 work only on that server");
  assert.equal((await dtk.discover!({ platform: "tiktok", mode: "hashtag", keyword: "#bamboo", limit: 5, filters: {} }, five)).length, 2);
  assert.equal((await dtk.discover!({ platform: "tiktok", mode: "creator", keyword: "@me", limit: 5, filters: {} }, four))[0].id, "tiktok_8501");
  assert.equal((await dtk.topics!("douyin", "", five))[0].topic, "竹子挑战");
  fake.state.cookieExpired = true;
  await assert.rejects(dtk.byLink!(link, four), (e: StudioError) => e.code === "cookie_expired" && /another source/.test(e.o.hint ?? ""));
  fake.state.cookieExpired = false;
});

test("a source that fails is replaced by the next one, and the user reads why", async () => {
  const c = ctx({ dtkBase: `${fake.base}/dtk4` }, ALL), { d, library } = studio(c);
  assert.deepEqual(candidates(c, "douyin", "byLink").map(a => a.id), ["dtk", "tikhub"]);
  assert.deepEqual(candidates(ctx({ prefer: ["tikhub"] }, ALL), "douyin", "byLink").map(a => a.id), ["tikhub", "dtk"]);
  fake.state.cookieExpired = true;
  const r = await d.links("看看 https://www.douyin.com/video/7419001 和 https://www.douyin.com/video/7419001?x=2");
  fake.state.cookieExpired = false;
  assert.equal(r.added, 1);
  assert.equal(r.items[0].adapter, "tikhub");
  assert.ok(r.notes.some(x => x.adapter === "dtk" && x.code === "cookie_expired"), JSON.stringify(r.notes));
  // nothing connected: the link is still added, so the user can attach the file
  const none = studio(ctx());
  const q = await none.d.links("https://www.douyin.com/video/7419002");
  assert.equal(q.items[0].id, "douyin_7419002"); assert.equal(q.items[0].adapter, "link"); assert.match(q.notes[0].message, /Added the link without details/);
  await assert.rejects(none.d.trends({ platform: "douyin", mode: "trending" }), (e: StudioError) => e.code === "not_ready" && /TikHub/.test(e.o.hint ?? ""));
  await assert.rejects(none.d.links("no link here"), /No link found/);
  // TikTok and YouTube links work without any key
  const free = await none.d.links("https://www.tiktok.com/@maker/video/7399988877760001112 https://youtu.be/aaaaaaaaaa1");
  assert.deepEqual(free.items.map(v => [v.platform, v.author.name]), [["tiktok", "Maker"], ["youtube", "Zara"]]);
  await assert.rejects(studio(ctx({ disabled: ["douyin"] }, ALL)).d.trends({ platform: "douyin", mode: "trending" }), /switched off/);
  assert.equal(library.all().length, 1);
});

test("trends: all platforms at once, filters, no doubles, numbers refreshed, hidden videos explained", async () => {
  const c = ctx({ instagramUserId: "178", feeds: [{ name: "Stock", url: `${fake.base}/feed.json` }] }, ALL), { d, library } = studio(c);
  const r = await d.trends({ platform: "all", mode: "trending", limit: 10 });
  assert.deepEqual([...new Set(r.items.map(v => v.platform))].sort(), ["archive", "bilibili", "douyin", "instagram", "kuaishou", "nasa", "other", "peertube", "tiktok", "xiaohongshu", "youtube"]);
  assert.equal(r.items.find(v => v.platform === "bilibili")!.adapter, "bilibili", "the free source goes first");
  const again = await d.trends({ platform: "all", mode: "trending", limit: 10 });
  assert.equal(again.added, 0); assert.equal(again.updated, r.added); assert.equal(library.all().length, r.added);
  const few = await studio(c).d.trends({ platform: "douyin", mode: "trending", min_likes: 1000, max_duration: 60 });
  assert.deepEqual([few.items.length, few.filtered], [2, 1]);
  assert.equal((await studio(c).d.trends({ platform: "youtube", mode: "keyword", keyword: "bamboo", cc_only: true })).items.length, 1);
  assert.equal((await studio(c).d.trends({ platform: "other", mode: "keyword", keyword: "forest" })).items[0].license_hint, "Stock license 5521");
  await assert.rejects(d.links("https://www.bilibili.com/video/BV1zz411c7mZ"), (e: StudioError) => e.code === "private" && /hidden or deleted/.test(e.message));
  const t = await d.topics("all", "");
  assert.ok(t.topics.length >= 5);
});

test("open licenses: only the ones that allow changes and earning money", () => {
  const yes: [string, string, string][] = [["https://creativecommons.org/licenses/by/4.0/", "CC BY 4.0", "licensed"], ["http://creativecommons.org/licenses/by-sa/3.0/us/", "CC BY-SA 3.0", "licensed"], ["CC BY 2.0", "CC BY 2.0", "licensed"], ["CC BY-SA 3.0 igo", "CC BY-SA 3.0", "licensed"],
    ["Attribution", "CC BY", "licensed"], ["Attribution - Share Alike", "CC BY-SA", "licensed"], ["https://creativecommons.org/publicdomain/zero/1.0/", "CC0", "public_domain"], ["CC0", "CC0", "public_domain"], ["Public domain", "Public domain", "public_domain"], ["http://creativecommons.org/licenses/publicdomain/", "Public domain", "public_domain"]];
  for (const [text, name, status] of yes) { const l = openLicense(text); assert.deepEqual([l?.name, l?.status], [name, status], text); assert.match(l!.url, /^https:\/\/creativecommons\.org\/.+\/$/); }
  for (const no of ["https://creativecommons.org/licenses/by-nc/4.0/", "https://creativecommons.org/licenses/by-nd/4.0/", "CC BY-NC-SA 4.0", "Attribution - Non Commercial", "Attribution - No Derivatives", "All Rights Reserved", "Fair use", "GFDL", "", null]) assert.equal(openLicense(no), null, String(no));
});

test("public videos without a login: checked sites, only free ones, the credit line, and a file of the right size", async () => {
  const c = ctx(), { d, library: l } = studio(c), r = await d.trends({ platform: "free", mode: "keyword", keyword: "bamboo", limit: 10 });
  assert.deepEqual(r.items.map(v => v.id), ["commons_102", "nasa_jsc2024m000101", "archive_bamboo-workshop-1958", "commons_101", "archive_bamboo_house_timelapse"], "one from each site in turn; copied films, non-commercial and fair use are left out");
  assert.ok(r.items.every(v => v.license!.by === "site"), "only sites where somebody checks the rights");
  // PeerTube: everybody can upload, so it is asked only when the user chooses it, and the page has to be looked at
  r.items.push(...(await d.trends({ platform: "peertube", mode: "keyword", keyword: "bamboo" })).items);
  assert.deepEqual(r.items.slice(5).map(v => [v.id, v.license!.by]), [["peertube_9c9de5e8-0a1e-484a-b099-e80766180a6d", "uploader"]], "all rights reserved and adult videos are left out");
  assert.ok(r.items.every(v => v.license && v.rights_status === "unverified" && v.thumbnail_url), "nothing is confirmed by the app itself");
  const by = (id: string) => r.items.find(v => v.id.startsWith(id))!;
  assert.equal(by("commons_101").license!.credit, 'Video: "Bamboo bridge in the forest" by Dara & Kim, CC BY-SA 4.0 (creativecommons.org/licenses/by-sa/4.0), changed. https://commons.wikimedia.org/wiki/File:Bamboo_bridge_in_the_forest.webm');
  assert.deepEqual([by("archive_bamboo-w").duration, by("archive_bamboo-w").engagement.views, by("peertube").orientation, by("commons_102").title], [751, 48210, "portrait", "ស្ពានឫស្សី"]);
  const link = async (id: string) => { const v = by(id); return ADAPTERS.find(a => a.id === v.platform)!.media!(v, false, c); }, name = (u?: string) => decodeURIComponent(u!.split("/").pop()!);
  assert.deepEqual([name((await link("commons_101"))!.url), (await link("commons_101"))!.ext], ["wm-101-1080p.vp9.webm", ".webm"], "not the original with 512 MB, and no streaming list");
  const asked = () => fake.calls.filter(x => x.path === "/wm/w/api.php").length, before = asked(); await d.trends({ platform: "commons", mode: "keyword", keyword: "bamboo" }); await link("commons_102");
  assert.equal(asked(), before + 1, "the link comes with the search answer: Wikimedia is asked once"); await link("commons_102"); assert.equal(asked(), before + 2, "a second try asks for a fresh link");
  assert.deepEqual([(await link("archive_bamboo-w"))!.url, (await link("archive_bamboo-w"))!.ext], [`${fake.base}/ia/download/bamboo-workshop-1958/Master%20copy.mp4`, ".mp4"]);
  assert.equal(name((await link("nasa"))!.url), "nasa~large.mp4");
  assert.equal(name((await link("peertube"))!.url), "pt-1080.mp4");
  fake.state.apart = true;
  assert.equal((await link("peertube"))!.url, `${fake.base}/download/videos/generate/9c9de5e8-0a1e-484a-b099-e80766180a6d?videoFileIds=13&videoFileIds=11`, "picture and sound in one file");
  fake.state.apart = false; fake.state.noDownload = true;
  await assert.rejects(link("peertube"), (e: StudioError) => e.code === "download_not_allowed");
  fake.state.noDownload = false;
  // on the picture the line is short; a line that is only a link stays
  assert.deepEqual([by("commons_101").license!.credit, by("nasa").license!.credit, "https://x.example/a", "Video: @maker (TikTok)"].map(shortCredit), ['Video: "Bamboo bridge in the forest" by Dara & Kim, CC BY-SA 4.0', 'Video: "Forests seen from space", NASA, public domain', "https://x.example/a", "Video: @maker (TikTok)"]);
  // a ready copy goes before an original of the same size (Wikimedia lets programs wait for originals); a sharper original goes first
  const f = (height: number, original = false) => ({ url: "", name: "", height, size: 0, mp4: false, original });
  assert.deepEqual([bestFiles([f(1080, true), f(1080)])[0].original, bestFiles([f(720, true), f(480)])[0].original, bestFiles([f(2160, true), f(1080), f(480)])[0].height], [false, true, 1080]);
  // preview pictures: one that is refused ("too fast") is asked for once more
  fake.state.coverBusy = 2; const shown = r.items.filter(v => /cover/.test(v.thumbnail_url ?? "")); assert.ok(shown.length >= 4); assert.equal(await d.thumbs(shown), shown.length); assert.equal(fake.state.coverBusy, 0);
  // links of the same sites; the same video is not added twice
  const again = await d.links(`${by("archive_bamboo_h").source_url} ${by("commons_101").source_url} https://images.nasa.gov/details/jsc2024m000101 ${by("peertube").source_url}`);
  assert.deepEqual([again.added, again.updated], [0, 4]);
  // one click takes the license of the site, with the proof; a video without one still needs the usual questions
  const ok = l.setRights("commons_101", { status: "licensed", from_license: true, confirm: true });
  assert.ok(rightsOk(ok)); assert.match(ok.rights!.proof, /^CC BY-SA 4\.0 https:\/\/creativecommons\.org.+shown on https:\/\/commons/); assert.equal(ok.rights!.attribution, ok.license!.credit);
  assert.equal(l.setRights("commons_102", { status: "licensed", from_license: true, confirm: true }).rights_status, "public_domain");
  assert.throws(() => l.setRights("nasa_jsc2024m000101", { status: "licensed", from_license: true }), /Tick the box|confirm/);
  l.upsert([V("77")]); assert.throws(() => l.setRights("douyin_77", { status: "licensed", from_license: true, confirm: true }), /no open license/);
  // popular ones come from checked collections; Khmer words are explained; one site that is down does not stop the others
  const pop = await d.trends({ platform: "free", mode: "trending" });
  assert.deepEqual([...new Set(pop.items.map(v => v.platform))], ["nasa", "archive"]);
  // a video where only the uploader says "free": the page has to be checked first
  const film = (await d.links("https://archive.org/details/bamboo-film-copy")).items[0]; assert.deepEqual([film.license!.name, film.license!.by], ["Public domain", "uploader"]);
  assert.throws(() => l.setRights(film.id, { status: "public_domain", from_license: true, confirm: true }), /Only the uploader says/);
  assert.equal(l.setRights(film.id, { status: "public_domain", from_license: true, confirm: true, page_checked: true }).rights_status, "public_domain");
  // nothing has both words: any of them. A busy Wikimedia is asked again; when it stays busy, the others still come and a line says why
  assert.deepEqual((await d.trends({ platform: "free", mode: "keyword", keyword: "bamboo zebra" })).items.length, 5);
  fake.state.wmBusy = 2; assert.equal((await d.trends({ platform: "commons", mode: "keyword", keyword: "bamboo" })).items.length, 2);
  fake.state.wmBusy = 3; const busy = await d.trends({ platform: "free", mode: "keyword", keyword: "bamboo" });
  assert.equal(busy.items.length, 3); assert.ok(busy.notes.some(x => x.platform === "commons" && /too much to do right now\. Press the button again/.test(x.message)), JSON.stringify(busy.notes));
  assert.ok((await d.trends({ platform: "free", mode: "keyword", keyword: "ឫស្សី" })).notes.some(x => /English words/.test(x.message)));
  fake.state.down.add("/ia");
  const rest = await d.trends({ platform: "free", mode: "keyword", keyword: "bamboo" });
  assert.ok(rest.items.length === 3 && rest.notes.some(x => x.platform === "archive")); fake.state.down.clear();
});

test("Meta: own Page and own Instagram videos have files; other pages are refused in plain words", async () => {
  const c = ctx({ instagramUserId: "178" }, ALL);
  const own = await meta.discover!({ platform: "facebook", mode: "creator", keyword: "me", limit: 5, filters: {} }, c);
  assert.deepEqual([own[0].id, own[0].source_url, own[0].orientation], ["facebook_700100", "https://www.facebook.com/reel/700100/", "portrait"]);
  assert.ok((await meta.media!(own[0], true, c))!.url.endsWith("/files/fb.mp4")); assert.equal(await meta.media!(own[0], false, c), null);
  await assert.rejects(meta.discover!({ platform: "facebook", mode: "creator", keyword: "https://www.facebook.com/somebody", limit: 5, filters: {} }, c), /only your own Page/);
  const ig = await meta.discover!({ platform: "instagram", mode: "creator", keyword: "@bamboozara", limit: 5, filters: {} }, c);
  assert.deepEqual([ig.length, ig[0].video_id, ig[0].author.id], [1, "DOwn111", "bamboozara"]);
  assert.equal((await meta.media!(ig[0], true, c))!.url, `${fake.base}/files/ig.mp4`);
  assert.equal((await meta.discover!({ platform: "instagram", mode: "creator", keyword: "@other", limit: 5, filters: {} }, c))[0].author.name, "other");
  assert.equal((await meta.discover!({ platform: "instagram", mode: "hashtag", keyword: "#bamboo", limit: 5, filters: {} }, c)).length, 1);
  await assert.rejects(meta.discover!({ platform: "instagram", mode: "hashtag", keyword: "x", limit: 5, filters: {} }, ctx({ instagramUserId: "178" }, { facebook: "old" })), (e: StudioError) => e.code === "auth" && /new one/.test(e.o.hint ?? ""));
});

test("niche and English words are searched in Chinese on Chinese platforms, asked only once", async () => {
  let asked = 0;
  const ai = (async () => { asked++; return { words: ["竹屋 建造", "竹子 手工"] }; }) as unknown as AiJson;
  const { d } = studio(ctx({}, ALL), ai);
  const r = await d.trends({ platform: "douyin", mode: "niche", keyword: "bamboo house" });
  assert.ok(r.items.length && /竹/.test(r.items[0].found_by), r.items[0]?.found_by);
  await d.trends({ platform: "douyin", mode: "niche", keyword: "bamboo house" });
  assert.equal(asked, 1);
  assert.deepEqual(await d.searchWords("竹屋", "douyin", false), ["竹屋"], "Chinese words stay as they are");
  assert.deepEqual(await d.searchWords("bamboo", "tiktok", false), ["bamboo"]);
  const notes: { code: string }[] = [];
  assert.deepEqual(await studio(ctx({}, ALL)).d.searchWords("bamboo", "douyin", false, notes as never), ["bamboo"]);
  assert.equal(notes[0].code, "tip");
});

const V = (id: string, o: Partial<SourceVideo> = {}): SourceVideo => ({ ...makeSource({ platform: "douyin", video_id: id, title: `Video ${id}`, author: { name: "Ming", id: "ming" } }), ...o });
test("rights: nothing is usable until a person confirms; own videos only from own accounts; proof, credit and end date", () => {
  const { library: l } = studio(ctx(), undefined, ["https://www.tiktok.com/@BambooZara", "My Page"]);
  l.upsert([V("1"), V("2", { author: { name: "Zara", id: "bamboozara", url: null } })]);
  assert.throws(() => l.requireRights("douyin_1"), (e: StudioError) => e.code === "rights_not_confirmed" && !e.retryable);
  assert.throws(() => l.setRights("douyin_1", { status: "licensed", proof: "License 88" }), /Tick the box/);
  assert.throws(() => l.setRights("douyin_1", { status: "licensed", proof: " ", confirm: true }), /Write the proof/);
  assert.throws(() => l.setRights("douyin_1", { status: "owned", confirm: true }), /not in your account list/);
  assert.throws(() => l.setRights("douyin_1", { status: "approved", proof: "chat 3 Dec", expires_on: "2020-01-01", confirm: true }), /already ended/);
  assert.throws(() => l.setRights("douyin_1", { status: "approved", proof: "chat 3 Dec", expires_on: "tomorrow", confirm: true }), /look like/);
  const ok = l.setRights("douyin_1", { status: "approved", proof: "He said yes in chat, 3 Dec", confirm: true, expires_on: "2099-01-01" });
  assert.equal(ok.rights!.attribution, "Video: @ming (Douyin)"); assert.ok(rightsOk(ok));
  assert.ok(!rightsOk(ok, Date.parse("2099-01-03")), "a permission that ended counts no more");
  assert.equal(l.requireRights("douyin_1").id, "douyin_1");
  assert.ok(l.setRights("douyin_2", { status: "owned", confirm: true }).rights);
  assert.ok(isMyAccount(V("9", { author: { name: "my page", id: null, url: null } }), ["My Page"]));
  // found again later: the rights stay
  l.upsert([V("1", { engagement: { views: 5, likes: 6, comments: null, shares: null, saves: null } })]);
  assert.equal(l.get("douyin_1").rights_status, "approved"); assert.equal(l.get("douyin_1").engagement.views, 5);
  l.setRights("douyin_1", { status: "rejected" });
  assert.throws(() => l.requireRights("douyin_1"));
});

test("queue: filters, unknown numbers stay, paging, counts, survives a restart and a damaged file", () => {
  const { library: l, dir } = studio(ctx());
  l.upsert(Array.from({ length: 30 }, (_, i) => V(`${i}`, { engagement: { views: i % 3 ? i * 1000 : null, likes: null, comments: null, shares: null, saves: null }, duration: i, fetched_at: new Date(1e12 + i * 1000).toISOString() })));
  const p2 = l.query({ page: 2, per_page: 12 });
  assert.deepEqual([p2.total, p2.pages, p2.items.length, p2.page], [30, 3, 12, 2]);
  assert.equal(l.query({ page: 1 }).items[0].id, "douyin_29", "newest first");
  assert.equal(l.query({ min_views: 20_000 }).items.filter(v => v.engagement.views !== null && v.engagement.views < 20_000).length, 0);
  assert.ok(l.query({ min_views: 20_000 }).items.some(v => v.engagement.views === null), "unknown numbers are shown, not hidden");
  assert.equal(l.query({ sort: "views" }).items[0].id, "douyin_29");
  l.setRights("douyin_3", { status: "rejected" }); l.setRights("douyin_4", { status: "public_domain", proof: "NASA", confirm: true });
  assert.deepEqual([l.query({}).total, l.query({ rights_status: "rejected" }).total, l.query({ rights_status: "ready" }).total, l.query({}).counts.unverified], [29, 1, 1, 28]);
  assert.equal(l.query({ q: "video 12" }).total, 1); assert.equal(l.query({ page: 99 }).page, 2);
  const file = path.join(dir, "sources.json");
  assert.equal(new Library(file, () => []).all().length, 30);
  fs.writeFileSync(file, "{ broken");
  assert.equal(new Library(file, () => []).all().length, 0); assert.ok(fs.existsSync(`${file}.broken`), "the damaged file is kept");
  assert.ok(passes(V("x"), { min_views: 1e6, max_duration: 5, orientation: "portrait", region: "US", since_days: 1 }));
  assert.ok(!passes(V("x", { region: "CN" }), { region: "US" })); assert.ok(!passes(V("x", { published_at: "2020-01-01T00:00:00Z" }), { since_days: 7 }));
});

test("auto-fetch: schedules, missed runs, pause after five failures", async () => {
  const at = (s: string) => new Date(s);
  assert.equal(nextRun("every 6h", at("2026-12-23T10:00:00")).getTime(), at("2026-12-23T16:00:00").getTime());
  assert.equal(nextRun("0 9 * * 1-5", at("2026-12-25T10:00:00")).getTime(), at("2026-12-28T09:00:00").getTime(), "Friday 10:00 -> Monday 9:00");
  assert.equal(nextRun("30 8,20 * * *", at("2026-12-23T09:00:00")).getTime(), at("2026-12-23T20:30:00").getTime());
  assert.equal(nextRun("*/15 * * * *", at("2026-12-23T09:07:00")).getTime(), at("2026-12-23T09:15:00").getTime());
  assert.equal(nextRun("0 0 1 1 *", at("2026-12-23T09:00:00")).getTime(), at("2027-01-01T00:00:00").getTime());
  assert.equal(nextRun("0 7 * * 0", at("2026-12-23T09:00:00")).getDay(), 0); assert.equal(nextRun("0 7 * * 7", at("2026-12-23T09:00:00")).getDay(), 0);
  for (const bad of ["every 5m", "* * * * *", "0,5 * * * *", "0 25 * * *", "hello", "0 9 * *", "0 0 31 2 *", "a b c d e"]) assert.throws(() => nextRun(bad, at("2026-12-23T09:00:00")), StudioError, bad);

  let now = at("2026-12-23T09:00:00");
  const dir = path.join(root, "watch"), store = new WatchStore(dir, undefined, () => now);
  assert.throws(() => store.upsert({ platforms: [], mode: "trending", schedule: "every 1h" }), /at least one/);
  assert.throws(() => store.upsert({ platforms: ["douyin"], mode: "keyword", keyword: " ", schedule: "every 1h" }), /what to look for/);
  const w = store.upsert({ platforms: ["douyin"], mode: "keyword", keyword: "竹屋", schedule: "every 1h", limit: 500 });
  assert.equal(w.limit, 50); assert.equal(store.due().length, 0);
  let runs = 0, fail = false;
  const s = new Scheduler(store, async () => { runs++; if (fail) throw new StudioError("quota", "No credit left."); return { items: [], added: 3, updated: 1, filtered: 0, notes: [] }; });
  now = at("2026-12-24T18:00:00");                               // the computer was off for a day: one run, not 33
  assert.equal(await s.tick(), 1); assert.equal(await s.tick(), 0); assert.equal(runs, 1);
  assert.match(store.get(w.id).last_result!, /3 new, 1 already known/);
  fail = true;
  for (let i = 0; i < 8; i++) { now = new Date(now.getTime() + 86_400_000 * 2); await s.tick(); }
  const p = new WatchStore(dir).get(w.id);
  assert.deepEqual([p.enabled, p.failures, p.next_run, runs], [false, 5, null, 6]); assert.match(p.last_error!, /Paused after 5 failed tries. No credit left/);
  store.upsert({ ...p, enabled: true }); assert.equal(store.get(w.id).failures, 0);
});
