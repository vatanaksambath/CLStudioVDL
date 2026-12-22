import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseLyrics, spreadLyrics, cleanTiming, toLrc, fromLrc } from "../src/main/music/lyrics.ts";
import { planCuts, buildStoryboard, splitSingScenes } from "../src/main/music/storyboard.ts";
import { buildAss, hookWindow, frameSize, toSrt } from "../src/main/music/render.ts";
import { checkSong, lyricStats, SongPlanSchema } from "../src/main/music/songwriter.ts";
import { KlingProvider, klingJwt } from "../src/main/music/videoProviders.ts";
import { FacebookClient, checkSchedule, buildCaption, etToUtc } from "../src/main/music/facebook.ts";
import { DEFAULT_RENDER, type AudioAnalysis, type LyricLine } from "../src/shared/music.ts";

const LYRICS = `[Intro]
[Verse 1]
Bamboo in my hands at the break of day
River singing softly, I'm on my way
[Pre-Chorus]
Every knot I tie, every beam I raise
[Chorus]
I build my home where the wild things grow
Under jungle stars, I'm never alone
[Verse 2]
Rain on the roof that I made myself
No walls of stone, just the forest's wealth
[Chorus]
I build my home where the wild things grow
Under jungle stars, I'm never alone
[Bridge]
And if the storm comes, let it come
[Final Chorus]
I build my home where the wild things grow
Under jungle stars, I'm never alone
[Outro]
Never alone
[End]`;

/** 120 BPM, 3 minutes, loud in the middle (chorus-like). */
function analysis(duration = 180, bpm = 120): AudioAnalysis {
  const beats: number[] = [];
  for (let t = 0.25; t < duration; t += 60 / bpm) beats.push(Math.round(t * 1000) / 1000);
  return { duration, bpm, beats, downbeats: beats.filter((_, i) => i % 4 === 0), energy: beats.map(t => (t > 40 && t < 70) || (t > 110 && t < 140) ? 0.9 : 0.4) };
}

test("lyrics: tags become sections, tags are not sung lines", () => {
  const lines = parseLyrics(LYRICS);
  assert.equal(lines.length, 13);
  assert.equal(lines[0].section, "verse");
  assert.equal(lines[2].section, "pre-chorus");
  assert.equal(lines[3].section, "chorus");
  assert.equal(lines.at(-1)!.section, "outro");
  assert.ok(!lines.some(l => l.text.includes("[")));
});

test("lyrics: spread timing is increasing, inside the song, on beats", () => {
  const a = analysis();
  const t = spreadLyrics(parseLyrics(LYRICS), a);
  assert.equal(t.length, 13);
  for (let i = 1; i < t.length; i++) assert.ok(t[i].start >= t[i - 1].end - 1e-6 && t[i].start > t[i - 1].start);
  assert.ok(t.at(-1)!.end <= a.duration);
  for (const l of t.slice(1)) assert.ok(a.beats.some(b => Math.abs(b - l.start) < 0.011), `line at ${l.start} not on a beat`);
});

test("lyrics: AI timing with gaps and a backwards value is repaired", () => {
  const lines = parseLyrics(LYRICS).slice(0, 5);
  const out = cleanTiming(lines, [{ i: 0, start: 10, end: 13 }, { i: 1, start: 14, end: 17 }, { i: 2, start: 5, end: 6 }, { i: 4, start: 30, end: 33 }], 60);
  assert.deepEqual(out.map(l => l.start), [10, 14, 19.33, 24.67, 30]);
  assert.ok(out.every(l => l.end > l.start));
});

test("lyrics: LRC round trip", () => {
  const t = spreadLyrics(parseLyrics(LYRICS), analysis());
  const back = fromLrc(toLrc(t), parseLyrics(LYRICS), 180);
  assert.equal(back.length, t.length);
  back.forEach((l, i) => { assert.ok(Math.abs(l.start - t[i].start) < 0.011); assert.equal(l.text, t[i].text); });
  assert.equal(back[3].section, "chorus");
});

test("song: full-length check and Suno clean-up", () => {
  const st = lyricStats(LYRICS);
  assert.equal(st.choruses, 3);
  assert.ok(st.sections >= 9);
  const fixed = checkSong({ title: "T", concept: "", genre: "", sunoStyle: "x, ".repeat(400), sunoExclude: "", lyrics: "[Verse]\nhi\n\n\n\nthere", targetMinutes: 3,
    character: { name: "Z", dna: "d" }, visualConcept: "", caption: "", hashtags: ["music video", "#ai"], youtubeTitle: "", youtubeDescription: "" });
  assert.ok(fixed.lyrics.endsWith("[End]"));
  assert.ok(!fixed.lyrics.includes("\n\n\n"));
  assert.ok(fixed.sunoStyle.length <= 1000);
  assert.deepEqual(fixed.hashtags, ["#musicvideo", "#ai"]);
  assert.ok(JSON.stringify((SongPlanSchema as unknown as { toJSONSchema?: unknown }) ?? {}).length > 0);
});

test("cuts: every cut is on a beat, faster in the chorus, covers the whole song", () => {
  const a = analysis();
  const lyr = spreadLyrics(parseLyrics(LYRICS), a);
  const cuts = planCuts(a, lyr, DEFAULT_RENDER);
  assert.equal(cuts[0].start, 0);
  assert.equal(cuts.at(-1)!.end, a.duration);
  for (let i = 1; i < cuts.length; i++) {
    assert.equal(cuts[i].start, cuts[i - 1].end);
    assert.ok(a.beats.includes(cuts[i].start), `cut ${cuts[i].start} not on a beat`);
  }
  const avg = (s: string) => { const c = cuts.filter(x => x.section === s); return c.reduce((x, y) => x + y.end - y.start, 0) / c.length; };
  assert.ok(avg("chorus") < avg("verse"), `chorus ${avg("chorus")} vs verse ${avg("verse")}`);
  assert.ok(cuts.some(c => c.punch));
});

test("storyboard: scene limit respected, shots point to scenes, lyrics attached", () => {
  const a = analysis();
  const lyr = spreadLyrics(parseLyrics(LYRICS), a);
  const { scenes, shots } = buildStoryboard(planCuts(a, lyr, DEFAULT_RENDER), lyr, 12, 5);
  assert.ok(scenes.length <= 12 && scenes.length >= 8, `scenes ${scenes.length}`);
  assert.ok(shots.every(s => s.scene >= 0 && s.scene < scenes.length));
  assert.ok(shots.every(s => s.offset >= 0 && s.offset <= 5));
  assert.ok(scenes.filter(s => s.lyric).length >= scenes.length / 2);
  scenes.forEach((s, i) => assert.equal(s.id, i));
});

test("ASS: karaoke timing, colors, positions, escaping", () => {
  const lines: LyricLine[] = [{ start: 1, end: 4, text: "Hello {world} \\ again", section: "verse" }];
  const ass = buildAss(lines, { ...DEFAULT_RENDER, highlightColor: "#FFC83C", handle: "@BambooZara" }, { title: "Never Alone", duration: 10 });
  assert.match(ass, /PlayResX: 1080\nPlayResY: 1920/);
  assert.match(ass, /Style: Lyric,Montserrat ExtraBold,\d+,&H003CC8FF,&H00FFFFFF/);  // highlight = primary in karaoke
  assert.match(ass, /Dialogue: 1,0:00:01\.00,0:00:04\.00,Lyric,,0,0,0,,\{\\fad\(120,150\)\}\{\\kf\d+\}Hello/);
  assert.ok(!/\{world\}/.test(ass) && ass.includes("world") && !ass.includes(" \\ "));
  assert.match(ass, /,Title,.*Never Alone/);
  assert.match(ass, /,Handle,.*@BambooZara/);
  const kf = [...ass.matchAll(/\\kf(\d+)/g)].reduce((s, m) => s + Number(m[1]), 0);
  assert.ok(kf <= 300, `karaoke ${kf}cs longer than the line`);
  const center = buildAss(lines, { ...DEFAULT_RENDER, lyricStyle: "bold-center", aspect: "16:9", height: 1080 }, { duration: 10 });
  assert.match(center, /PlayResX: 1920\nPlayResY: 1080/);
  assert.match(center, /Style: Lyric,Anton,/);
  assert.ok(center.includes("HELLO"));
  assert.deepEqual(frameSize({ aspect: "1:1", height: 1080 }), [1080, 1080]);
  assert.match(toSrt(lines), /00:00:01,000 --> 00:00:04,000/);
});

test("hook clip: 30-60 s around the first chorus, on bar lines", () => {
  const a = analysis();
  const lyr = spreadLyrics(parseLyrics(LYRICS), a);
  const w = hookWindow(a, lyr);
  const firstChorus = lyr.find(l => l.section === "chorus")!;
  assert.ok(w.end - w.start >= 30 - 1e-6 && w.end - w.start <= 60 + 1e-6, `len ${w.end - w.start}`);
  assert.ok(w.start <= firstChorus.start && w.end >= firstChorus.end);
  assert.ok(a.downbeats.some(d => Math.abs(d - w.start) < 0.01));
});

test("Kling: valid JWT, create + poll + download", async () => {
  const jwt = klingJwt("AK", "SK", 1000);
  const [h, p, sig] = jwt.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(p, "base64url").toString()), { iss: "AK", exp: 2800, nbf: 995 });
  assert.equal(createHmac("sha256", "SK").update(`${h}.${p}`).digest("base64url"), sig);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kling-"));
  const img = path.join(dir, "a.png"); fs.writeFileSync(img, Buffer.from([1, 2, 3]));
  const calls: { url: string; body?: Record<string, unknown>; auth?: string }[] = [];
  let polls = 0;
  const fake = (async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined, auth: (init?.headers as Record<string, string> | undefined)?.authorization });
    const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
    if (url.endsWith("/v1/videos/image2video") && init?.method === "POST") return json({ code: 0, data: { task_id: "T1" } });
    if (url.endsWith("/v1/videos/image2video/T1")) return json({ code: 0, data: ++polls < 2 ? { task_status: "processing" } : { task_status: "succeed", task_result: { videos: [{ id: "VID9", url: "https://cdn.example/v.mp4" }] } } });
    if (url === "https://cdn.example/v.mp4") return new Response(Buffer.from("MP4DATA"));
    throw new Error("unexpected " + url);
  }) as typeof fetch;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (u: string) => { assert.equal(u, "https://cdn.example/v.mp4"); return new Response(Buffer.from("MP4DATA")); }) as typeof fetch;
  try {
    const k = new KlingProvider({ accessKey: "AK", secretKey: "SK", baseUrl: "https://api-singapore.klingai.com", model: "kling-v2-1", mode: "pro", fetchImpl: fake, pollMs: 1 });
    let meta: { videoId?: string } = {};
    const out = await k.animate({ image: img, prompt: "she smiles", seconds: 10, aspect: "9:16", out: path.join(dir, "o.mp4"), onMeta: m => (meta = m) });
    assert.equal(fs.readFileSync(out, "utf8"), "MP4DATA");
    assert.equal(meta.videoId, "VID9");
  } finally { globalThis.fetch = realFetch; }
  assert.equal(calls[0].body!.duration, "10");
  assert.equal(calls[0].body!.mode, "pro");
  assert.equal(calls[0].body!.image, Buffer.from([1, 2, 3]).toString("base64"));
  assert.match(calls[0].auth!, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  assert.equal(polls, 2);
});

test("Kling: API error message is shown", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kling-"));
  const img = path.join(dir, "a.png"); fs.writeFileSync(img, "x");
  const fake = (async () => new Response(JSON.stringify({ code: 1102, message: "Account balance not enough" }), { status: 200 })) as unknown as typeof fetch;
  const k = new KlingProvider({ accessKey: "A", secretKey: "S", baseUrl: "https://x", model: "m", mode: "std", fetchImpl: fake, pollMs: 1 });
  await assert.rejects(k.animate({ image: img, prompt: "p", seconds: 5, aspect: "9:16", out: path.join(dir, "o.mp4") }), /balance not enough/);
});

function fbFake() {
  const calls: { url: string; params: Record<string, string>; headers: Record<string, string>; bytes?: number }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    const params: Record<string, string> = {};
    if (init?.body instanceof URLSearchParams) init.body.forEach((v, k) => (params[k] = v));
    if (init?.body instanceof FormData) init.body.forEach((v, k) => (params[k] = typeof v === "string" ? v : `<blob ${(v as Blob).size}>`));
    calls.push({ url, params, headers: (init?.headers ?? {}) as Record<string, string>, bytes: Buffer.isBuffer(init?.body) ? (init!.body as Buffer).length : undefined });
    const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
    if (url.includes("rupload")) return json({ success: true });
    if (url.endsWith("/video_reels") && params.upload_phase === "start") return json({ video_id: "R1", upload_url: "https://rupload.facebook.com/video-upload/v24.0/R1" });
    if (url.endsWith("/video_reels")) return json({ success: true });
    if (url.endsWith("/videos") && params.upload_phase === "start") return json({ upload_session_id: "S1", video_id: "V1", start_offset: "0", end_offset: "4" });
    if (url.endsWith("/videos") && params.upload_phase === "transfer") return json(+params.start_offset === 0 ? { start_offset: "4", end_offset: "6" } : { start_offset: "6", end_offset: "6" });
    if (url.endsWith("/videos")) return json({ success: true });
    if (url.includes("/123?fields=id,name")) return json({ id: "123", name: "BambooZara" });
    return new Response(JSON.stringify({ error: { message: "Invalid OAuth access token.", code: 190 } }), { status: 400 });
  }) as typeof fetch;
  return { calls, f };
}

test("Facebook: Reel upload (start, upload bytes, finish) and schedule", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fb-"));
  const file = path.join(dir, "v.mp4"); fs.writeFileSync(file, "123456");
  const { calls, f } = fbFake();
  const fb = new FacebookClient({ pageId: "123", token: "TOK", graphVersion: "v24.0", fetchImpl: f });
  assert.deepEqual(await fb.check(), { id: "123", name: "BambooZara" });
  const when = new Date(Date.now() + 3600_000);
  const r = await fb.publish({ file, caption: "Hi", asReel: true, scheduledAt: when });
  assert.deepEqual(r, { id: "R1", kind: "reel", scheduled: true });
  assert.equal(calls[1].url, "https://graph.facebook.com/v24.0/123/video_reels");
  assert.equal(calls[2].url, "https://rupload.facebook.com/video-upload/v24.0/R1");
  assert.equal(calls[2].headers.authorization, "OAuth TOK");
  assert.equal(calls[2].headers.file_size, "6");
  assert.equal(calls[2].bytes, 6);
  assert.equal(calls[3].params.video_state, "SCHEDULED");
  assert.equal(calls[3].params.scheduled_publish_time, String(Math.floor(when.getTime() / 1000)));
  assert.equal(calls[3].params.description, "Hi");
});

test("Facebook: long video chunked upload, errors explained", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fb-"));
  const file = path.join(dir, "v.mp4"); fs.writeFileSync(file, "123456");
  const { calls, f } = fbFake();
  const fb = new FacebookClient({ pageId: "123", token: "TOK", graphVersion: "v24.0", fetchImpl: f });
  const r = await fb.publish({ file, caption: "Full song", title: "Never Alone", asReel: false });
  assert.deepEqual(r, { id: "V1", kind: "video", scheduled: false });
  const transfers = calls.filter(c => c.params.upload_phase === "transfer");
  assert.deepEqual(transfers.map(t => [t.params.start_offset, t.params.video_file_chunk]), [["0", "<blob 4>"], ["4", "<blob 2>"]]);
  const fin = calls.find(c => c.params.upload_phase === "finish")!;
  assert.equal(fin.params.title, "Never Alone");
  assert.equal(fin.params.published, undefined);
  const bad = new FacebookClient({ pageId: "999", token: "x", graphVersion: "v24.0", fetchImpl: f });
  await assert.rejects(bad.check(), /expired or is wrong/);
  assert.throws(() => checkSchedule(new Date(Date.now() + 60_000)), /10 minutes/);
  assert.throws(() => checkSchedule(new Date(Date.now() + 40 * 86400_000)), /30 days/);
  assert.equal(buildCaption("Song", ["#a", "#b"], true), "Song\n\n🎵 Music and video made with AI.\n\n#a #b");
});

test("US Eastern time helper handles summer and winter time", () => {
  assert.equal(etToUtc(new Date("2026-07-10T12:00:00Z"), 0, 19, 0).toISOString(), "2026-07-10T23:00:00.000Z");  // EDT = UTC-4
  assert.equal(etToUtc(new Date("2026-12-22T12:00:00Z"), 1, 12, 0).toISOString(), "2026-12-23T17:00:00.000Z");  // EST = UTC-5
});

test("Kling lip-sync: sends the video id and the song slice, polls, downloads", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kling-lip-"));
  const audio = path.join(dir, "a.mp3"); fs.writeFileSync(audio, Buffer.from("AUDIO"));
  const calls: { url: string; method?: string; body?: any }[] = [];
  let polls = 0;
  const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
  const fake = (async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.endsWith("/v1/videos/lip-sync") && init?.method === "POST") return json({ code: 0, data: { task_id: "L1" } });
    if (url.endsWith("/v1/videos/lip-sync/L1")) return json({ code: 0, data: ++polls < 3 ? { task_status: "processing" } : { task_status: "succeed", task_result: { videos: [{ url: "https://cdn.example/lip.mp4" }] } } });
    if (url === "https://cdn.example/lip.mp4") return new Response(Buffer.from("LIPSYNCED"));
    throw new Error("unexpected " + url);
  }) as typeof fetch;
  const k = new KlingProvider({ accessKey: "AK", secretKey: "SK", baseUrl: "https://api-singapore.klingai.com/", model: "kling-v2-1", mode: "std", fetchImpl: fake, pollMs: 1 });
  const out = await k.lipSync({ videoId: "VID9", audio, out: path.join(dir, "lip.mp4") });
  assert.equal(fs.readFileSync(out, "utf8"), "LIPSYNCED");
  assert.equal(calls[0].url, "https://api-singapore.klingai.com/v1/videos/lip-sync");
  assert.deepEqual(calls[0].body, { input: { video_id: "VID9", mode: "audio2video", audio_type: "file", audio_file: Buffer.from("AUDIO").toString("base64") } });
  assert.equal(polls, 3);
  const failing = (async (url: string, init?: RequestInit) => init?.method === "POST" ? json({ code: 0, data: { task_id: "L2" } }) : json({ code: 0, data: { task_status: "failed", task_status_msg: "no face detected" } })) as typeof fetch;
  const k2 = new KlingProvider({ accessKey: "AK", secretKey: "SK", baseUrl: "https://x", model: "m", mode: "std", fetchImpl: failing, pollMs: 1 });
  await assert.rejects(k2.lipSync({ videoId: "V", audio, out: path.join(dir, "x.mp4") }), /no face detected/);
});

test("singing scenes are split into clip-sized pieces that share one picture and play time-aligned", () => {
  const a = analysis(60, 120);
  const lyr = spreadLyrics(parseLyrics(LYRICS), a);
  const cuts = planCuts(a, lyr, DEFAULT_RENDER);
  const { scenes, shots } = buildStoryboard(cuts, lyr, 6, 5);
  const long = scenes.find(s => s.end - s.start > 11)!;
  assert.ok(long, "need a scene longer than two clips");
  const marked = scenes.map(s => ({ ...s, sing: s.id === long.id }));
  const r = splitSingScenes(marked, shots, 5);
  // ids are 0..n-1 and every shot points at an existing scene
  r.scenes.forEach((s, i) => assert.equal(s.id, i));
  assert.ok(r.shots.every(sh => r.scenes[sh.scene]));
  const pieces = r.scenes.filter(s => s.sing);
  assert.ok(pieces.length >= 3);
  assert.ok(pieces.every(s => s.end - s.start <= 5 + 1e-6), JSON.stringify(pieces.map(s => [s.start, s.end])));
  assert.equal(pieces[0].imageOf, undefined);
  assert.ok(pieces.slice(1).every(s => s.imageOf === pieces[0].id));
  // pieces cover the original scene without gaps
  assert.equal(pieces[0].start, long.start);
  assert.ok(Math.abs(pieces[pieces.length - 1].end - long.end) < 1e-6);
  for (let i = 1; i < pieces.length; i++) assert.ok(Math.abs(pieces[i].start - pieces[i - 1].end) < 1e-6);
  // shots inside singing pieces are aligned: offset = time since the piece started
  for (const sh of r.shots.filter(x => r.scenes[x.scene].sing)) assert.ok(Math.abs(sh.offset - (sh.start - r.scenes[sh.scene].start)) < 1e-6);
  // timeline still covers the whole song with the same total length
  const total = (xs: { start: number; end: number }[]) => xs.reduce((t, x) => t + x.end - x.start, 0);
  assert.ok(Math.abs(total(r.shots) - total(shots)) < 1e-6);
});
