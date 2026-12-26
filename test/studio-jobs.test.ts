// Repurpose Studio, part 2: downloads (one, many, broken connection, dead link, stop, retry, restart), the rights gate, and the local REST API with the job format.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fakePlatforms } from "./fixtures/fake-platforms.mjs";
import { ffmpeg } from "../src/main/music/ffmpeg.ts";
import { probe } from "../src/main/editor/media.ts";
import { downloadVideo } from "../src/main/studio/download.ts";
import { StudioService, type StudioDeps } from "../src/main/studio/service.ts";
import { DEFAULT_STUDIO, type StudioJob, type StudioSettings } from "../src/shared/studio.ts";
import type { Settings } from "../src/shared/types.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "fas-jobs Zara's វីដេអូ-"));
let fake: Awaited<ReturnType<typeof fakePlatforms>>, clipA = "", clipB = "";
const open: StudioService[] = [];
before(async () => {
  fake = await fakePlatforms();
  clipA = path.join(root, "a.mp4"); clipB = path.join(root, "b.mp4");
  await ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=640x360:r=25:d=7", "-f", "lavfi", "-i", "sine=f=300:d=7", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", clipA]);
  await ffmpeg(["-f", "lavfi", "-i", "mandelbrot=s=360x640:r=25", "-t", "6", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", clipB]);
  fake.state.files.set("*", clipA);
});
after(async () => { for (const s of open) await s.stop(); await fake.close(); fs.rmSync(root, { recursive: true, force: true }); });

let n = 0;
function service(studio: Partial<StudioSettings> = {}, dir = path.join(root, `s${n++}`), more: Partial<StudioDeps> = {}) {
  const secrets: Record<string, string> = { tikhub: "tk-good", youtube: "yt-good", facebook: "EAA-good" }, logs: string[] = [], events: [string, unknown][] = [], queued: unknown[][] = [];
  const settings = { outputDir: path.join(dir, "out"), ai: { provider: "gemini", geminiModel: "g", claudeModel: "c" }, facebook: { pageId: "page1", graphVersion: "v25.0", discloseAi: true }, grow: { niche: "bamboo", markets: ["US"] }, studio: { ...DEFAULT_STUDIO, tikhubBase: `${fake.base}/tikhub`, handle: "@BambooZara", accounts: ["BambooZara", "@forestmaker"], ...studio, hasTikhubKey: true, hasDtkKey: false } } as unknown as Settings;
  const at = (p: string) => `${fake.base}/${p}`;
  const s = new StudioService({
    settings: () => settings, updateSettings: p => Object.assign(settings, p), keys: () => ({}), secret: k => secrets[k], setSecret: (k, v) => { secrets[k] = v; }, dataDir: path.join(dir, "data"), fontsDir: path.resolve("assets/fonts"), faceFile: path.resolve("assets/vision/facefinder"), version: "9.9.9",
    queueFile: (...a) => { queued.push(a); return { id: "p1", project: a[5], kind: "edit", video: a[0], title: a[1], caption: a[2], status: "pending", createdAt: 1, from: "repurpose" }; },
    log: m => logs.push(m), emit: (c, d) => events.push([c, d]), wait: async (_ms, signal) => { if (signal?.aborted) throw new Error("cancelled"); await new Promise(r => setTimeout(r, 1)); },
    bases: { youtube: at("yt"), graph: at("graph"), bilibili: at("bili"), bilibiliSearch: at("bilisearch"), tiktokWeb: at("ttweb"), youtubeWeb: at("ytweb") }, ...more,
  });
  open.push(s);
  return { s, dir, logs, events, queued, settings };
}
const approve = (s: StudioService, ...ids: string[]) => s.setRights(ids, { status: "approved", proof: "message of 2026-12-20", confirm: true });
const until = async (test: () => boolean, ms = 8000) => { const t = Date.now(); while (!test()) { if (Date.now() - t > ms) throw new Error("timeout"); await new Promise(r => setTimeout(r, 10)); } };
const files = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, encoding: "utf8" }).map(f => f.split(path.sep).join("/")).sort() : []);
const tiktok = (id: number | string) => `https://www.tiktok.com/@maker/video/${id}`;

test("one download: only with confirmed rights, continues after a broken connection, record next to the file, second time from the disk", async () => {
  const { s } = service(), id = "tiktok_7399988877760001112";
  await s.links(tiktok("7399988877760001112"));
  assert.throws(() => s.download([id]), /Nobody has confirmed the rights/);
  assert.equal(s.jobs.list().length, 0, "a refused download leaves no job behind");
  assert.throws(() => s.setRights([id], { status: "approved", proof: "ok yes", confirm: false }), /Tick the box/);
  assert.throws(() => s.setRights([id], { status: "owned", confirm: true }), /not in your account list/);
  approve(s, id);
  fake.state.flaky.add("marked-7399988877760001112.mp4");
  const from = fake.calls.length, j = s.download([id]);
  assert.deepEqual([j.type, j.status, j.items[0].status], ["download", "processing", "downloading"]);
  await s.jobs.wait(j.job_id);
  const i = s.job(j.job_id).items[0];
  assert.deepEqual([j.status, i.status, i.stage, i.progress_pct, i.error], ["completed", "completed", "downloaded", 100, null], JSON.stringify(i.error));
  const got = fake.calls.slice(from).filter(c => c.path.startsWith("/files/") && /mp4/.test(c.path));
  assert.deepEqual(got.map(c => c.path), ["/files/marked-7399988877760001112.mp4", "/files/marked-7399988877760001112.mp4"], "other people's video: only the file the platform offers");
  assert.match(got[1].headers.range, /^bytes=\d+-$/, "goes on where it stopped");
  assert.match(i.source_file!, /^storage\/tiktok\/\d{4}-\d\d-\d\d\/7399988877760001112\.mp4$/);
  const file = path.join(s.root(), i.source_file!), record = JSON.parse(fs.readFileSync(path.join(s.root(), i.metadata_file!), "utf8"));
  assert.ok(fs.readFileSync(file).equals(fs.readFileSync(clipA)), "complete and unchanged");
  assert.deepEqual([record.id, record.rights_status, record.rights.proof, record.rights.attribution, record.orientation, record.file], [id, "approved", "message of 2026-12-20", "Video: @maker (TikTok)", "landscape", "7399988877760001112.mp4"]);
  assert.deepEqual(files(path.join(s.root(), "storage")).filter(f => /\.part/.test(f)), []);
  const before = fake.calls.length, again = s.download([id]);
  await s.jobs.wait(again.job_id);
  assert.equal(again.status, "completed"); assert.equal(fake.calls.length, before, "nothing is loaded twice");
});

test("own video: the clean original; same content under another id is marked as a double", async () => {
  const { s } = service();
  await s.links("https://www.instagram.com/reel/DAbc123/ https://www.kuaishou.com/short-video/3xabc99");
  const ig = "instagram_DAbc123", ks = s.library.all().find(v => v.platform === "kuaishou")!.id;
  s.setRights([ig], { status: "owned", confirm: true });
  approve(s, ks);
  const j = s.download([ig, ks], { concurrency: 1 });
  await s.jobs.wait(j.job_id);
  assert.deepEqual([j.type, j.status], ["batch_download", "completed"], JSON.stringify(j.items.map(i => i.error)));
  assert.equal(s.library.get(ks).duplicate_of, ig);
  assert.match(j.items[1].notes.join(), /Same video as/);
});

test("batch: videos without rights are skipped, a dead link fails alone, retry runs only what failed", async () => {
  const { s } = service();
  const ids = ["111111", "222222", "333333", "444444"].map(x => `tiktok_${x}`);
  await s.links(ids.map(i => tiktok(i.slice(7))).join("\n"));
  approve(s, ids[0], ids[1], ids[3]);
  fake.state.files.set("marked-222222.mp4", path.join(root, "nowhere.mp4"));           // the file server answers with an error
  const real = fake.state.files;
  fake.state.files = new Map([...real].filter(([k]) => k !== "marked-222222.mp4"));
  fake.state.down.add("/files/marked-222222");
  const j = s.download(ids, { concurrency: 3 });
  assert.equal(j.concurrency, 3);
  await s.jobs.wait(j.job_id);
  assert.deepEqual(j.items.map(i => i.status), ["completed", "failed", "skipped", "completed"]);
  assert.deepEqual([j.status, j.summary.total, j.summary.completed, j.summary.failed, j.summary.skipped], ["partial", 4, 2, 1, 1]);
  assert.deepEqual([j.items[1].error!.code, j.items[1].error!.retryable, j.items[2].error!.code], ["server", true, "rights_not_confirmed"]);
  fake.state.down.clear();
  const seen = fake.calls.length;
  s.jobs.retry(j.job_id);
  await s.jobs.wait(j.job_id);
  assert.deepEqual(j.items.map(i => i.status), ["completed", "completed", "skipped", "completed"]);
  assert.deepEqual(j.items.map(i => i.attempts), [1, 2, 0, 1]);
  assert.ok(fake.calls.slice(seen).filter(c => /mp4$/.test(c.path)).every(c => c.path.includes("222222")), "finished videos are not loaded again");
  assert.equal(j.status, "completed", "a job with only skipped and finished videos is finished");
  approve(s, ids[2]);
  s.jobs.retry(j.job_id); await s.jobs.wait(j.job_id);
  assert.deepEqual(j.items.map(i => i.status), ["completed", "completed", "completed", "completed"], "retry also takes videos whose rights are confirmed now");
  assert.throws(() => s.jobs.retry(j.job_id), /Nothing to retry/);
  assert.throws(() => s.download(["tiktok_555", "tiktok_556"]), /None of the 2 videos/);
});

test("a platform that gives no files (Bilibili): said before the start, and it works with the attached file", async () => {
  const { s } = service(), bili = "bilibili_BV1xx411c7mD", tt = "tiktok_7399988877760001112";
  await s.links(`https://www.bilibili.com/video/BV1xx411c7mD ${tiktok("7399988877760001112")}`);
  approve(s, bili, tt);
  assert.deepEqual(["bilibili", "youtube", "tiktok"].map(p => s.state().platforms.find(x => x.id === p)!.can.files), [null, null, "TikHub"]);
  for (const start of [() => s.download([bili]), () => s.download([bili], {})]) assert.throws(start, (e: any) => e.code === "no_media_link" && /Bilibili gives no file/.test(e.message) && /Attach file/.test(e.o.hint));
  assert.equal(s.jobs.list().length, 0, "no job that can only fail");
  const j = s.download([bili, tt]); await s.jobs.wait(j.job_id);
  assert.deepEqual(j.items.map(i => [i.status, i.error?.code]), [["skipped", "no_media_link"], ["completed", undefined]]);
  assert.throws(() => s.jobs.retry(j.job_id), /Nothing to retry/);
  await s.attach(bili, clipB); s.jobs.retry(j.job_id); await s.jobs.wait(j.job_id);
  assert.deepEqual(j.items.map(i => i.status), ["completed", "completed"]);
});

test("downloads switched off by the creator, web page or broken file instead of a video: clear errors, and Attach file as the way out", async () => {
  const { s } = service();
  await s.links("https://www.douyin.com/video/7410 https://www.douyin.com/video/7411000001");
  const off = "douyin_7410", ok = "douyin_7411000001";
  approve(s, off, ok);
  const j = s.download([off], {}); await s.jobs.wait(j.job_id);
  assert.equal(j.items[0].error!.code, "download_not_allowed"); assert.match(j.items[0].error!.hint!, /Attach file/);
  assert.ok(!fake.calls.some(c => c.path.includes("clean-7410.")), "the app does not take the file behind the creator's back");
  await assert.rejects(s.attach(off, path.resolve("package.json")), /not a video/);
  await s.attach(off, clipB);
  s.jobs.retry(j.job_id); await s.jobs.wait(j.job_id);
  assert.deepEqual([j.status, s.library.get(off).orientation], ["completed", "portrait"]);
  assert.match(j.items[0].source_file!, /^storage\/douyin\/.*\/7410\.mp4$/);

  // the first link is a web page, the second a broken file
  const bad = service({}, undefined, { adapters: [{ id: "x", name: "X", kind: "public", platforms: ["douyin"], missing: () => null, modes: () => [], media: async () => ({ url: `${fake.base}/files/webpage.mp4`, more: [`${fake.base}/files/garbage.mp4`] }) }] });
  bad.s.library.upsert([{ ...s.library.get(ok), rights_status: "approved" }]);
  approve(bad.s, ok);
  const b = bad.s.download([ok]); await bad.s.jobs.wait(b.job_id);
  assert.equal(b.items[0].error!.code, "corrupt_file"); assert.match(b.items[0].error!.message, /not a readable video/);
  assert.deepEqual(files(path.join(bad.s.root(), "storage")).filter(f => /\./.test(path.basename(f)) && !/^\d{4}-/.test(path.basename(f))), [], "no broken files stay behind");
});

test("stop and go on: a stopped download leaves nothing half done; after a restart the job can be retried", async () => {
  const dir = path.join(root, "restart"), { s } = service({ downloadsAtOnce: 1 }, dir);
  const ids = ["610001", "610002", "610003"].map(x => `tiktok_${x}`);
  await s.links(ids.map(i => tiktok(i.slice(7))).join(" "));
  approve(s, ...ids);
  fake.state.slow = 25;
  const j = s.download(ids);
  await until(() => j.items[0].progress_pct > 15);
  assert.ok(j.items[0].stage === "fetching_stream" && j.items[1].status === "downloading" || j.items[1].status === "queued");
  s.jobs.cancel(j.job_id); await s.jobs.wait(j.job_id);
  assert.deepEqual([j.status, ...j.items.map(i => i.status)], ["cancelled", "cancelled", "cancelled", "cancelled"]);
  assert.throws(() => s.jobs.cancel(j.job_id), /not running/);
  assert.deepEqual(files(path.join(s.root(), "storage")).filter(f => /mp4/.test(f)), []);
  s.jobs.retry(j.job_id);
  await until(() => j.items.some(i => i.status === "completed"));
  // the app is closed in the middle: the job file on the disk still says "downloading"
  const file = path.join(dir, "data", "jobs", `${j.job_id}.json`), cut = JSON.stringify({ ...j, items: j.items.map((i, k) => (k === 2 ? { ...i, status: "downloading" } : i)) });
  await s.stop(); fs.writeFileSync(file, cut);
  fake.state.slow = 0;
  const next = service({}, dir).s, k = next.job(j.job_id);
  assert.equal(k.items[2].error?.code, "interrupted"); assert.match(k.items[2].error!.hint!, /Retry/);
  next.jobs.retry(k.job_id); await next.jobs.wait(k.job_id);
  assert.equal(k.status, "completed", JSON.stringify(k.items.map(i => i.error)));
  assert.equal(next.library.all().length, 3, "the list of videos is still there");
});

test("the same video in two jobs is loaded once; an ended permission stops a waiting job", async () => {
  const { s } = service(), id = "tiktok_777001";
  await s.links(tiktok("777001")); approve(s, id);
  const from = fake.calls.length, a = s.download([id]), b = s.download([id]);
  await Promise.all([s.jobs.wait(a.job_id), s.jobs.wait(b.job_id)]);
  assert.deepEqual([a.status, b.status], ["completed", "completed"]);
  assert.equal(fake.calls.slice(from).filter(c => c.path === "/files/marked-777001.mp4").length, 1);
  s.setRights([id], { status: "unverified" });
  assert.throws(() => s.repurpose([id]), /Nobody has confirmed/);
});

// ------------------------------------------------------------ local REST API
interface Answer { status: number; body: any; headers: http.IncomingHttpHeaders; raw: Buffer }
const call = (port: number, method: string, p: string, o: { key?: string; body?: unknown; headers?: Record<string, string> } = {}) => new Promise<Answer>((ok, bad) => {
  const q = http.request({ host: "127.0.0.1", port, method, path: p, headers: { ...(o.key ? { Authorization: `Bearer ${o.key}` } : {}), ...(o.body !== undefined ? { "Content-Type": "application/json" } : {}), ...o.headers } }, r => {
    const parts: Buffer[] = []; r.on("data", d => parts.push(d)); r.on("end", () => { const raw = Buffer.concat(parts); let body: unknown = null; try { body = JSON.parse(raw.toString("utf8")); } catch { /* a file */ } ok({ status: r.statusCode!, body, headers: r.headers, raw }); });
  });
  q.on("error", bad); q.end(o.body === undefined ? undefined : typeof o.body === "string" ? o.body : JSON.stringify(o.body));
});

test("a site that wants a pause: a short one is waited for, a long one means the next link; the message says how long", async () => {
  const bytes = fs.readFileSync(clipA), asked: string[] = [], waits: number[] = [], out = path.join(root, "pause", "v.mp4");
  const site = (rule: (url: string, n: number) => number) => ({ wait: async (ms: number) => { waits.push(ms); }, fetchImpl: (async (u: string) => {
    asked.push(u); const s = rule(u, asked.filter(x => x === u).length);
    return s ? new Response("", { status: 429, headers: { "retry-after": String(s) } }) : new Response(bytes, { headers: { "content-type": "video/mp4", "content-length": String(bytes.length) } });
  }) as unknown as typeof fetch });
  const m = await downloadVideo({ url: "https://a.example/original.mp4", more: ["https://a.example/copy.mp4"] }, out, site((u, n) => (/original/.test(u) ? 600 : n < 3 ? 10 : 0)));
  assert.deepEqual([asked.map(u => u.split("/").pop()), waits, m.width], [["original.mp4", "copy.mp4", "copy.mp4", "copy.mp4"], [10_000, 10_000], 640]);
  asked.length = waits.length = 0;
  await assert.rejects(downloadVideo({ url: "https://a.example/hd.mp4", more: ["https://a.example/small.mp4"] }, out, site(() => 10)), (e: Error & { code: string }) => e.code === "rate_limited" && /short pause/.test(e.message));
  assert.deepEqual([waits.length, asked.some(u => /small/.test(u))], [15, false], "waits two and a half minutes for the sharp file and does not take the blurry one");
  await assert.rejects(downloadVideo({ url: "https://a.example/x.mp4" }, out, site(() => 600)), (e: Error & { code: string; o: { hint: string } }) => e.code === "rate_limited" && /pause of 10 minutes/.test(e.message) && /Retry/.test(e.o.hint));
});

test("Test buttons: one small request, and the reason when a source cannot be used", async () => {
  const { s, settings } = service({ dtkBase: `${fake.base}/dtk5`, feeds: [{ name: "Forest stock", url: `${fake.base}/feed.json` }], instagramUserId: "178" });
  assert.match(await s.testSource("tikhub"), /key works\. Credit left: \$4\.20\.$/);
  assert.match(await s.testSource("youtube"), /key works/); assert.match(await s.testSource("bilibili"), /\d+ popular videos/);
  assert.equal(await s.testSource("meta"), 'Connected: Page "BambooZara" and Instagram @bamboozara.');
  assert.equal(await s.testSource("feed"), "Forest stock: 2 videos.");
  await assert.rejects(s.testSource("dtk"), /key/i, "version 5 needs a key");
  settings.studio.dtkBase = `${fake.base}/dtk4`; assert.match(await s.testSource("dtk"), /version 4/);
  settings.studio.dtkBase = ""; await assert.rejects(s.testSource("dtk"), /Repurpose → Sources/);
  assert.match(await s.testSource("direct"), /needs no key/); await assert.rejects(s.testSource("nope"), /Unknown source/);
  const st = s.state();
  assert.deepEqual([st.sources.find(x => x.id === "tikhub")!.missing, st.platforms.length, st.platforms.find(p => p.id === "youtube")!.can.files, st.api.running], [null, 13, null, false], "YouTube has no files: Attach file");
});

test("local API: key, address and origin are checked; errors are JSON with a code", async () => {
  const { s } = service();
  await s.api.start(0);
  const { port } = s.api.status(), key = s.apiKey();
  assert.match(s.api.status().url!, /^http:\/\/127\.0\.0\.1:\d+$/); assert.match(key, /^cls_[\w-]{32}$/);
  assert.equal((await call(port!, "GET", "/api")).status, 401);
  assert.equal((await call(port!, "GET", "/api", { key: `${key}x` })).status, 401);
  assert.equal((await call(port!, "GET", "/api", { key, headers: { Host: "evil.example" } })).status, 403, "a web page that points its name to 127.0.0.1");
  assert.equal((await call(port!, "GET", "/api", { key, headers: { Origin: "https://evil.example" } })).status, 403);
  const home = await call(port!, "GET", "/api", { headers: { "X-API-Key": key } });
  assert.equal(home.status, 200);
  for (const r of ["GET /api/discovery/trends", "POST /api/discovery/fetch", "GET /api/discovery/queue", "POST /api/downloads", "POST /api/downloads/batch", "GET /api/jobs/{job_id}", "POST /api/jobs/{job_id}/cancel", "POST /api/jobs/{job_id}/retry", "POST /api/repurpose", "GET /api/exports/{job_id}/zip"]) assert.ok(home.body.routes.includes(r), r);
  const e = async (m: string, p: string, body?: unknown) => { const r = await call(port!, m, p, { key, body }); return [r.status, r.body?.error?.code]; };
  assert.deepEqual(await e("GET", "/api/nope"), [404, "not_found"]);
  assert.deepEqual(await e("GET", "/api/downloads"), [405, "method_not_allowed"]);
  assert.deepEqual(await e("POST", "/api/downloads", "{oops"), [400, "bad_request"]);
  assert.deepEqual(await e("POST", "/api/downloads", {}), [400, "bad_request"]);
  assert.deepEqual(await e("POST", "/api/downloads", { source_id: "tiktok_404" }), [404, "not_found"]);
  assert.deepEqual(await e("POST", "/api/downloads/batch", { source_ids: "tiktok_1" }), [400, "bad_request"]);
  assert.deepEqual(await e("GET", "/api/discovery/trends?platform=myspace"), [400, "bad_request"]);
  assert.deepEqual(await e("GET", "/api/discovery/trends?platform=douyin&min_views=abc"), [400, "bad_request"]);
  assert.deepEqual(await e("GET", "/api/jobs/job_NOPE"), [404, "not_found"]);
  for (const p of ["/api/files/..%2f..%2fsettings.json", "/api/files/../../settings.json", "/api/files/settings.json", "/api/exports/..%2fx/zip"]) assert.equal((await call(port!, "GET", p, { key })).status, 404, p);
  assert.deepEqual(await e("POST", "/api/downloads", { x: "y".repeat(1_100_000) }), [413, "too_large"]);
  const old = key, fresh = s.newApiKey();
  assert.equal((await call(port!, "GET", "/api", { key: old })).status, 401, "the old key stops at once"); assert.equal((await call(port!, "GET", "/api", { key: fresh })).status, 200);
  await assert.rejects(service().s.api.start(port!), /used by another program/);
  await s.api.stop();
  await assert.rejects(call(port!, "GET", "/api", { key: fresh }));
});

test("local API from the trend list to the ZIP, with the job format of the specification", async () => {
  const { s, queued } = service();
  await s.api.start(0);
  const port = s.api.status().port!, key = s.apiKey(), get = (p: string) => call(port, "GET", p, { key }), post = (p: string, body: unknown = {}) => call(port, "POST", p, { key, body });

  const trends = await get("/api/discovery/trends?platform=douyin&max_duration=60&region=CN&limit=10");
  assert.equal(trends.status, 200); assert.deepEqual(trends.body.items.map((v: { id: string }) => v.id), ["douyin_7411", "douyin_7413"]);
  const v = trends.body.items[0];
  for (const k of ["platform", "video_id", "source_url", "media_url", "author", "title", "hashtags", "duration", "dimensions", "orientation", "engagement", "fetched_at", "rights_status"]) assert.ok(k in v, k);
  assert.equal(v.rights_status, "unverified");
  assert.equal((await post("/api/discovery/fetch", { url: tiktok("880001") })).body.items[0].id, "tiktok_880001");
  const w = s.saveWatch({ platforms: ["tiktok"], mode: "trending", schedule: "every 6h" });
  assert.equal((await post("/api/discovery/fetch", { watch_id: w.id })).body.added, 1);
  const q = await get("/api/discovery/queue?platform=douyin&per_page=1&page=2");
  assert.deepEqual([q.body.total, q.body.pages, q.body.page, q.body.items.length, q.body.counts.unverified], [2, 2, 2, 1, 2]);

  const refused = await post("/api/downloads", { source_id: "douyin_7411", auto_repurpose: true, preset: "tiktok_9_16" });
  assert.deepEqual([refused.status, refused.body.error.code], [403, "rights_not_confirmed"]); assert.match(refused.body.error.hint, /Check rights/);
  approve(s, "douyin_7411", "tiktok_880001");
  const made = await post("/api/downloads/batch", { source_ids: ["douyin_7411", "douyin_7413", "tiktok_880001"], auto_repurpose: true, concurrency: 3, preset: "tiktok_9_16", count: 1, zoom: false });
  assert.equal(made.status, 202, JSON.stringify(made.body)); assert.match(made.body.job_id, /^job_\w+$/);
  assert.equal(made.body.type, "batch_download_and_repurpose");
  let j = made.body as StudioJob, polls = 0; const states = new Set<string>();
  while (["queued", "processing"].includes(j.status)) { await new Promise(r => setTimeout(r, 60)); j = (await get(`/api/jobs/${j.job_id}`)).body; j.items.forEach(i => states.add(i.status)); assert.ok(++polls < 1500); }
  assert.equal(j.status, "completed", JSON.stringify(j.items.map(i => i.error)));
  assert.ok(states.has("repurposing"));
  assert.deepEqual(Object.keys(j.summary).slice(0, 6), ["total", "queued", "downloading", "repurposing", "completed", "failed"]); assert.deepEqual([j.summary.total, j.summary.completed, j.summary.skipped], [3, 2, 1]);
  const i = j.items[0], c = i.clips[0];
  for (const k of ["item_id", "source_id", "platform", "status", "stage", "progress_pct", "source_file", "metadata_file", "clips", "error"]) assert.ok(k in i, k);
  for (const k of ["clip_id", "output_url", "duration_sec", "aspect_ratio", "resolution", "start_sec", "end_sec", "hook_title", "caption_draft", "hashtags"]) assert.ok(k in c, k);
  assert.deepEqual([i.item_id, i.source_id, i.stage, i.progress_pct, i.error, c.aspect_ratio, c.resolution], ["itm_001", "douyin_7411", "ready_to_export", 100, null, "9:16", "1080x1920"]);
  assert.match(c.output_url!, /^\/api\/files\/clip_\w+_001_a-tiktok\.mp4$/);
  assert.ok(!JSON.stringify(j).includes(root.slice(1)), "no private folders in the answers");

  const all = await get(c.output_url!), part = await call(port, "GET", c.output_url!, { key, headers: { Range: "bytes=100-199" } });
  assert.deepEqual([all.status, all.headers["content-type"], part.status, part.headers["content-range"], part.raw.length], [200, "video/mp4", 206, `bytes 100-199/${all.raw.length}`, 100]);
  assert.ok(all.raw.subarray(100, 200).equals(part.raw));
  const f = path.join(root, "from-api.mp4"); fs.writeFileSync(f, all.raw);
  const m = await probe(f); assert.deepEqual([m.width, m.height, m.hasAudio], [1080, 1920, true]);

  const zip = await get(`/api/exports/${j.job_id}/zip`);
  assert.deepEqual([zip.status, zip.headers["content-type"], zip.raw.subarray(0, 2).toString()], [200, "application/zip", "PK"]);
  assert.match(String(zip.headers["content-disposition"]), /attachment; filename="job_\w+\.zip"/);
  // the permission is taken back: no export any more
  s.setRights(["tiktok_880001"], { status: "rejected" });
  const no = await get(`/api/exports/${j.job_id}/zip`);
  assert.deepEqual([no.status, no.body.error.code], [409, "checklist_failed"]); assert.match(no.body.error.message, /Rights/);
  assert.throws(() => s.toReview(j.items[2].clips[0].clip_id), /confirmed the rights/);
  assert.equal(s.toReview(c.clip_id).status, "pending"); assert.match(String(queued[0][2]), /Video: @zhujiang \(Douyin\)/);
  assert.deepEqual([(await post(`/api/jobs/${j.job_id}/cancel`)).status, (await post(`/api/jobs/${j.job_id}/retry`)).status], [409, 409]);

  // a file from this computer: a person has to confirm it once, then it works
  const up = await post("/api/repurpose", { file_path: clipB, count: 1 });
  assert.deepEqual([up.status, up.body.error.code], [403, "rights_not_confirmed"]); assert.match(up.body.error.source_id, /^upload_[0-9a-f]{12}$/);
  assert.equal((await post("/api/repurpose", { file_path: "relative.mp4" })).status, 400);
  s.setRights([up.body.error.source_id], { status: "owned", confirm: true });
  const own = await post("/api/repurpose", { file_path: clipB, count: 1, length: 15, preset: "facebook_reels_9_16", hook: "none" });
  assert.equal(own.status, 202); await s.jobs.wait(own.body.job_id);
  const o = (await get(`/api/jobs/${own.body.job_id}`)).body as StudioJob;
  assert.deepEqual([o.type, o.status, o.items[0].clips.length, o.items[0].clips[0].layout], ["repurpose", "completed", 1, "fill"], JSON.stringify(o.items[0].error));
  assert.match(o.items[0].notes.join(" "), /The video is 6 s long, so it makes 1 clip/);
});
