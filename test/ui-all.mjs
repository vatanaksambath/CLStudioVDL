// Full UI test: launches the real app (Playwright + Electron), visits EVERY screen, does real work on each
// (music video pipeline, video editor edits + export, Claude assistant through a local scripted test server,
// review queue) and saves a screenshot of each screen.
// Run: npm run build && node test/ui-all.mjs [screenshotDir]
import fs from "node:fs";
const pkgVersion = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { execFileSync } from "node:child_process";
import { launch } from "./ui-kit.mjs";

const shots = path.resolve(process.argv[2] ?? "test-results/ui-all");
fs.mkdirSync(shots, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "clstudio-ui-"));
const ff = (await import("ffmpeg-static")).default;
const run = (...a) => execFileSync(ff, ["-v", "error", "-y", ...a]);

// ---------- test media ----------
const wav = path.join(tmp, "my_suno_song.wav");
run("-f", "lavfi", "-i", "sine=f=196:d=50", "-f", "lavfi", "-i", "aevalsrc='0.9*sin(2*PI*70*t)*exp(-25*mod(t,0.6))':d=50",
  "-filter_complex", "[0][1]amix=inputs=2:weights=0.3 1", "-ar", "44100", wav);
const pics = [];
for (let i = 0; i < 6; i++) { const f = path.join(tmp, `pic${i}.png`); run("-f", "lavfi", "-i", `gradients=s=720x1280:d=1:seed=${i + 3}`, "-frames:v", "1", f); pics.push(f); }
// a 40 s vertical "vlog": moving picture + speech-like tone with two pauses
const vlog = path.join(tmp, "jungle_vlog.mp4");
run("-f", "lavfi", "-i", "testsrc2=s=720x1280:r=30:d=40", "-f", "lavfi", "-i", "sine=f=240:d=40",
  "-filter_complex", "[0:v]hue=h=90:s=1.2[v];[1:a]volume=enable='between(t,9,12)+between(t,25,27.5)':volume=0[a]",
  "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", vlog);
const broll = path.join(tmp, "river_broll.mp4");
run("-f", "lavfi", "-i", "mandelbrot=s=720x1280:r=30", "-t", "12", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", broll);
const music = path.join(tmp, "calm_music.mp3");
run("-f", "lavfi", "-i", "sine=f=330:d=60", "-f", "lavfi", "-i", "sine=f=495:d=60", "-filter_complex", "[0][1]amix=inputs=2,volume=0.5", "-c:a", "libmp3lame", music);

// ---------- fake YouTube Data API + Google Trends feed (the app reaches them through FAS_YT_BASE / FAS_TRENDS_URL) ----------
const RSS = `<?xml version="1.0"?><rss><channel>
<item><title>winter solstice</title><ht:approx_traffic>200,000+</ht:approx_traffic><ht:news_item_title>Longest night traditions</ht:news_item_title></item>
<item><title>cozy cabin</title><ht:approx_traffic>100,000+</ht:approx_traffic></item>
<item><title>rain sounds for sleep</title><ht:approx_traffic>50,000+</ht:approx_traffic></item></channel></rss>`;
const ytVideo = (id, title, views, extra = {}) => ({ id, snippet: { title, channelTitle: "Some Channel", publishedAt: extra.at ?? "2026-12-01T19:00:00Z", tags: extra.tags },
  statistics: { viewCount: String(views), likeCount: String(Math.round(views / 30)), commentCount: String(Math.round(views / 400)) }, contentDetails: { duration: extra.dur ?? "PT3M20S" } });
function youtube(url, res) {
  const u = new URL(url, "http://x"), j = o => res.end(JSON.stringify(o));
  res.setHeader("content-type", "application/json");
  if (u.pathname.endsWith("/channels")) return j({ items: [{ snippet: { title: "Bamboo Zara" }, statistics: { subscriberCount: "612", viewCount: "184000", videoCount: "6" }, contentDetails: { relatedPlaylists: { uploads: "UUzara" } } }] });
  if (u.pathname.endsWith("/playlistItems")) return j({ items: ["z1", "z2", "z3", "z4", "z5", "z6"].map(v => ({ contentDetails: { videoId: v } })) });
  if (u.pathname.endsWith("/search")) return j({ items: [{ id: { videoId: "n1" } }, { id: { videoId: "n2" } }] });
  if (u.searchParams.get("chart") === "mostPopular") return j({ items: [
    ytVideo("p1", "Snowfall Love Song (Official Lyric Video)", 8_400_000, { tags: ["winter love song", "acoustic"] }),
    ytVideo("p2", "Cozy Winter Acoustic Mix", 2_100_000), ytVideo("p3", "Campfire Night Song", 950_000)] });
  const id = u.searchParams.get("id") ?? "";
  if (id.startsWith("n")) return j({ items: [ytVideo("n1", "Building a Bamboo House Alone in the Jungle", 3_200_000), ytVideo("n2", "Bamboo Raft River Journey", 760_000)] });
  return j({ items: [
    ytVideo("z1", "Never Alone (Jungle Song)", 52000, { at: "2026-12-02T00:30:00Z", dur: "PT45S" }), ytVideo("z2", "Rain on the Bamboo Roof?", 38000, { at: "2026-12-05T23:10:00Z", dur: "PT38S" }),
    ytVideo("z3", "River Raft Song", 31000, { at: "2026-12-08T00:05:00Z", dur: "PT52S" }), ytVideo("z4", "Jungle Treehouse Full Song", 4100, { at: "2026-12-10T15:00:00Z", dur: "PT3M40S" }),
    ytVideo("z5", "Building Song (Full Video)", 2600, { at: "2026-12-12T14:00:00Z", dur: "PT3M05S" }), ytVideo("z6", "Calm Jungle Night", 1900, { at: "2026-12-14T13:30:00Z", dur: "PT4M10S" })] });
}
// structured answers (ideas, post kit, translations) for the Claude path of the Grow tab
function structured(b) {
  const sys = typeof b.system === "string" ? b.system : JSON.stringify(b.system), user = b.messages[0].content;
  if (/growth strategist/.test(sys)) {
    const n = Number(/exactly (\d+) ideas/.exec(user)?.[1] ?? 5);
    const base = [
      ["Snow Falls on the Bamboo House", "a tender winter love song: the first snow on a jungle mountain and the house she built", "acoustic folk pop, soft female vocal", "snowflakes landing on a bamboo roof, she looks up and smiles", "Rides 'winter love song' (8.4M views this week) and 'cozy cabin' searches", "music"],
      ["Longest Night in the Jungle", "a calm solstice lullaby about lighting a fire on the longest night", "ambient folk, warm and slow", "a single lantern glows in the dark jungle", "Google Trends: winter solstice 200K+ searches today", "music"],
      ["I Built a Raft to Leave", "a brave song about building a bamboo raft and following the river", "country pop, uplifting", "she pushes a finished raft into fast water", "Niche top video 'Bamboo Raft River Journey' 760K views", "story"],
      ["Rain on My Roof (Sleep Song)", "a soft song with rain on a bamboo roof, made to calm you to sleep", "lo-fi acoustic, rain sounds", "heavy rain drips off the bamboo roof edge", "'rain sounds for sleep' is trending; long watch time", "music"],
      ["1 Hour of Bamboo Songs", "a playlist of the page's calmest songs for study and sleep", "acoustic folk mix", "slow drone over the misty river", "Long videos earn more ad breaks; cozy mixes trend in winter", "compilation"],
    ];
    return { ideas: Array.from({ length: n }, (_, i) => { const [title, songTheme, genre, hook, why, format] = base[i % base.length]; return { title, songTheme, genre, hook, why, format }; }) };
  }
  if (/YouTube SEO/.test(sys)) return {
    titles: ["She Built a Home Where the Wild Things Grow", "Never Alone 🌿 A Jungle Song About Building Your Own Home", "Never Alone – Acoustic Folk Pop Song (Jungle Music Video)"],
    description: "A woman builds a bamboo home alone in the jungle, and finds she was never alone.\nOriginal acoustic folk pop song with lyrics.\n\nEvery knot, every beam, every sunrise by the river. Subscribe for a new jungle song every week.",
    tags: ["never alone song", "jungle song", "acoustic folk pop", "bamboo house", "song about home", "uplifting folk song", "female vocal folk", "nature music video", "lyric video", "calm acoustic music", "jungle music video", "off grid song"],
    hashtags: ["#junglesong", "#acousticfolk", "#bamboo", "#newmusic", "#lyrics"],
    pinnedComment: "Which line hit you the most: \"under jungle stars\" or \"rain on the roof that I made myself\"? 🌿",
    facebookCaption: "She built every beam with her own hands. 🌿\nWould you live here?",
    tiktokCaption: "she built it all by hand 🌿 #junglesong #bamboo #folkmusic #newmusic",
  };
  if (/translate YouTube titles/.test(sys)) {
    const langs = [...user.matchAll(/(\w+) \((\w+)\)/g)].map(m => [m[1], m[2]]);
    return { items: langs.map(([lang, name]) => ({ lang, title: `[${name}] She Built a Home Where the Wild Things Grow`, description: `[${name}] A woman builds a bamboo home alone in the jungle.\n\nChapters:\n0:00 Intro` })) };
  }
  if (/translate song lyrics/.test(sys)) {
    const lang = /Translate into ([^.]+)\./.exec(user)[1], lines = [...user.matchAll(/^\d+\. (.*)$/gm)].map(m => m[1]);
    const dict = { Spanish: ["Bambú en mis manos al romper el día", "El río canta suave en mi camino", "Cada nudo que ato, cada viga que alzo", "Construyo mi hogar donde crece lo salvaje", "Bajo estrellas de la selva nunca estoy sola", "Lluvia en el techo que hice yo misma", "Sin muros de piedra, solo la riqueza del bosque", "Y si llega la tormenta, que llegue", "Nunca sola"] };
    const d = dict[lang] ?? [];
    return { lines: lines.map(l => { const i = ["Bamboo in my hands", "River singing", "Every knot", "I build my home", "Under jungle stars", "Rain on the roof", "No walls", "And if the storm", "Never alone"].findIndex(k => l.startsWith(k)); return i >= 0 && d[i] ? d[i] : `[${lang}] ${l}`; }) };
  }
  return null;
}

// ---------- scripted test Claude (stands in for the Claude API; real UI -> main process -> tool runner -> timeline) ----------
let turn = 0;
const fake = http.createServer((req, res) => {
  let body = "";
  req.on("data", d => (body += d));
  req.on("end", () => {
    if (req.method === "GET" && req.url.startsWith("/v1/models/")) {
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify({ type: "model", id: decodeURIComponent(req.url.slice(11)), display_name: "Claude (scripted test server)", created_at: "2026-01-01T00:00:00Z" }));
    }
    if (req.url.startsWith("/v1beta/")) {          // Google: it knows two keys, and one of them can only read the list of models
      const key = req.headers["x-goog-api-key"], list = req.method === "GET";
      res.setHeader("content-type", "application/json");
      if (key === "AQ.works" || (key === "AQ.list-only" && list)) return res.end(JSON.stringify(list ? { models: [{ name: "models/gemini-flash-latest" }, { name: "models/gemini-3-pro-image" }] }
        : { candidates: [{ content: { role: "model", parts: [{ text: "OK" }] }, finishReason: "STOP" }] }));
      res.statusCode = 401;          // its real answer for an unknown key of the new kind
      return res.end(JSON.stringify({ error: { code: 401, message: "API key not valid. Please pass a valid API key.", status: "UNAUTHENTICATED", details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "ACCESS_TOKEN_TYPE_UNSUPPORTED" }] } }));
    }
    if (req.url.startsWith("/youtube/v3/")) return youtube(req.url, res);
    if (req.url.startsWith("/trends/")) { res.setHeader("content-type", "application/rss+xml"); return res.end(RSS); }
    if (req.url === "/gh/releases/latest") {   // "newest release" for the in-app update check: same version as the app
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify({ tag_name: `v${pkgVersion}`, html_url: "https://github.com/vatanaksambath/CLStudioVDL/releases/latest", body: "notes" }));
    }
    const b = JSON.parse(body || "{}");
    const last = b.messages?.at(-1);
    if (b.output_config?.format) {
      const out = structured(b);
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify({ id: `msg_${++turn}`, type: "message", role: "assistant", model: b.model, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 },
        stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(out) }] }));
    }
    const reply = content => res.end(JSON.stringify({ id: `msg_${++turn}`, type: "message", role: "assistant", model: b.model, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 }, ...content }));
    res.setHeader("content-type", "application/json");
    const results = Array.isArray(last?.content) ? last.content.filter(x => x.type === "tool_result") : [];
    if (!results.length) {
      return reply({ stop_reason: "tool_use", content: [
        { type: "tool_use", id: "a1", name: "get_timeline", input: {} },
        { type: "tool_use", id: "a2", name: "find_silences", input: {} },
        { type: "tool_use", id: "a3", name: "look_at_frames", input: { times: [1, 15] } },
      ] });
    }
    const r1 = results.find(r => r.tool_use_id === "a2");
    if (r1) {
      const text = typeof r1.content === "string" ? r1.content : r1.content[0].text;
      const ranges = JSON.parse(text);
      return reply({ stop_reason: "tool_use", content: [
        { type: "tool_use", id: "b1", name: "remove_time_ranges", input: { ranges } },
        { type: "tool_use", id: "b2", name: "add_text", input: { text: "I BUILT THIS ALONE 🌿", start: 0, end: 2.8, y: 0.18, size: 7.5, anim: "pop", kind: "title" } },
        { type: "tool_use", id: "b3", name: "update_clips", input: { clipIds: "all", changes: { filter: "warm" } } },
        { type: "tool_use", id: "b4", name: "set_transition", input: { clipId: "all", type: "fade", duration: 0.3 } },
      ] });
    }
    return reply({ stop_reason: "end_turn", content: [{ type: "text", text: "Done! I cut 2 pauses (5.5 s), added a title hook in the first 3 seconds, a warm look, and soft fades between the cuts. Press ▶ to watch. If you don't like it, press Undo, and everything I did is gone." }] });
  });
});
await new Promise(r => fake.listen(0, "127.0.0.1", r));
const fakeUrl = `http://127.0.0.1:${fake.address().port}`;

// ---------- launch ----------
const { win, step, shot, tab, stubDialog, end, cutOff } = await launch({ tmp, shots, cleanup: () => fake.close(), env: { GOOGLE_GEMINI_BASE_URL: fakeUrl, ANTHROPIC_BASE_URL: fakeUrl, ANTHROPIC_API_KEY: "test-key",
  YOUTUBE_API_KEY: "test-yt-key", FAS_YT_BASE: `${fakeUrl}/youtube/v3`, FAS_TRENDS_URL: `${fakeUrl}/trends/rss`, FAS_UPDATE_URL: `${fakeUrl}/gh/releases/latest` } });
let postTimes = [];
const ampm = t => { const [h, m] = t.split(":").map(Number); return `${(h % 12) || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };

await step("00 First-run setup guide (countries, AI keys, accounts), Home, light/dark, Simple/Pro", async () => {
  await win.waitForSelector("#onb .onb");
  await win.waitForTimeout(400);
  await shot("00a-setup-welcome");
  await win.click("#oNext");
  await win.waitForSelector("#oMk .mchip");
  await win.click('#oPre button[data-preset="english"]');
  await win.click('#oMk [data-mk="DE"]'); await win.click('#oMk [data-mk="NO"]');
  await win.fill("#oNiche", "jungle bamboo building, calm nature songs");
  await win.waitForFunction(() => document.querySelectorAll("#oBest div").length >= 2 && /Norwegian/.test(document.querySelector("#oMkInfo").textContent));
  await shot("00b-setup-countries");
  await win.click("#oNext");
  await win.waitForSelector("#oGem");
  await win.click('button[data-otest="claude"]');
  await win.waitForFunction(() => /✅|⚠|❌/.test(document.querySelector('button[data-otest="claude"]').parentElement.querySelector(".cst:last-child").textContent));
  await shot("00c-setup-ai-keys");
  await win.fill("#oGem", "AQ.cut-off");                                                                             // a wrong key: the guide goes on and says it
  await win.click("#oNext"); await win.waitForSelector("#oFlow");
  await win.locator(".toast.error", { hasText: "Google does not accept this Gemini API key" }).waitFor();
  await win.evaluate(() => { window.__uiErrors.splice(0); document.querySelectorAll(".toast .tx").forEach(b => b.click()); return window.api.setKey("gemini", ""); });
  await win.waitForFunction(() => !document.querySelector(".toast"));
  await shot("00d-setup-accounts");
  await win.click("#oNext"); await win.waitForSelector("#onb .eico");
  await win.click("#oSkip");
  await win.waitForSelector("#onb", { state: "detached" });
  const g = await win.evaluate(async () => (await window.api.getSettings()).grow);
  if (g.markets.join() !== "US,CA,GB,AU,NZ,IE,DE,NO") throw new Error("markets: " + g.markets);
  if (g.languages.join() !== "fr,de,nb") throw new Error("languages: " + g.languages);
  if (g.niche !== "jungle bamboo building, calm nature songs") throw new Error("niche: " + g.niche);
  postTimes = g.postTimes;
  if (postTimes.length !== 2 || postTimes.join() === "12:00,19:00") throw new Error("best times were not set: " + postTimes);
  await win.waitForFunction(() => document.querySelectorAll("#hSetup .check").length === 7 && document.querySelectorAll("#hMarkets .chip").length === 8 && document.querySelector("#hRecent .empty"));
  await win.waitForTimeout(300);
  await shot("00e-home");
  await win.click("#themeBtn"); await win.waitForTimeout(400);
  if (await win.evaluate(() => document.documentElement.dataset.theme) !== "light") throw new Error("light theme");
  await shot("00f-home-light");
  await win.click("#themeBtn");
  if (!(await win.locator('button[data-tab="log"]').isHidden())) throw new Error("Simple mode should hide the Log page");
  await win.click('[data-mode="pro"]');
  await win.waitForSelector('button[data-tab="log"]', { state: "visible" });
});

await step("01 Flow account screen", async () => { await tab("flow"); await win.waitForTimeout(300); await shot("01-flow-account"); });

await step("02 Story Studio screen", async () => {
  await tab("story");
  await win.fill("#sIdea", "Zara builds a bamboo treehouse alone in the jungle");
  await win.fill("#sDna", "young Southeast Asian woman, long loose dark hair, white ribbed crop tank top, frayed denim shorts, brown leather tool belt, work gloves, boots");
  await shot("02-story-studio");
});

await step("03 Batch queue with jobs", async () => {
  await win.evaluate(() => window.api.queueAdd([1, 2, 3].map(i => ({ project: "BambooZara_S1", name: `EP0${i}_S1`, kind: "text2video",
    prompt: `Episode ${i}: Zara ties bamboo poles with rattan in golden light, 15 seconds, vertical` }))));
  await tab("queue"); await win.waitForTimeout(400);
  await shot("03-batch-queue");
});

let musicId = "";
await step("04 Music Video: song, audio, lyrics, scenes with lip-sync, export", async () => {
  await tab("music");
  await win.click("#mNew");
  await win.waitForSelector("#mBody:not([hidden])");
  musicId = await win.$eval("#mProject", s => s.value);
  await win.evaluate(async id => {
    await window.api.music.patch(id, { song: {
      title: "Never Alone", concept: "A builder finds home in the wild.", genre: "acoustic folk pop", targetMinutes: 3.5,
      sunoStyle: "acoustic folk pop, 100 bpm, fingerpicked guitar, warm female vocal, hand percussion, uplifting, airy production",
      sunoExclude: "rap, heavy distortion, male vocals",
      lyrics: "[Intro]\n[Verse 1]\nBamboo in my hands at the break of day\nRiver singing softly on my way\n[Pre-Chorus]\nEvery knot I tie, every beam I raise\n[Chorus]\nI build my home where the wild things grow\nUnder jungle stars I'm never alone\n[Verse 2]\nRain on the roof that I made myself\nNo walls of stone, just the forest's wealth\n[Chorus]\nI build my home where the wild things grow\nUnder jungle stars I'm never alone\n[Bridge]\nAnd if the storm comes, let it come\n[Final Chorus]\nI build my home where the wild things grow\nUnder jungle stars I'm never alone\n[Outro]\nNever alone\n[End]",
      character: { name: "Zara", dna: "young Southeast Asian woman, long loose dark hair, white ribbed crop tank top, frayed denim shorts, brown leather tool belt" },
      visualConcept: "misty jungle river, golden hour, bamboo, warm greens and amber", caption: "She built it all by hand. Would you live here?",
      hashtags: ["#bamboo", "#aimusic", "#jungle", "#musicvideo"], youtubeTitle: "Never Alone (AI Music Video)", youtubeDescription: "Original song.",
    } });
  }, musicId);
  await win.selectOption("#mProject", musicId);
  await win.waitForFunction(() => document.querySelector("#mTitle")?.value === "Never Alone");
  await shot("04a-music-song-kit", "#st1");
  await win.evaluate(async ([id, f]) => window.api.music.importAudio(id, f), [musicId, wav]);
  await win.click("#st2 > summary");
  await win.waitForFunction(() => /BPM/.test(document.querySelector("#mAudioInfo")?.textContent ?? ""));
  await shot("04b-music-beats", "#st2");
  await win.click("#st3 > summary");
  await win.click("#mAlignSpread");
  await win.waitForFunction(() => document.querySelectorAll("#mLyrBody tr input.tx").length === 13);
  await shot("04c-music-lyrics-sync", "#st3");
  await win.click("#st3 > summary"); await win.click("#st2 > summary"); await win.click("#st1 > summary");
  await win.click("#st4 > summary");
  await win.click("#mPlanQuick");
  await win.waitForFunction(() => document.querySelectorAll("#mScenes .scene").length > 0);
  const n = await win.locator("#mScenes .scene").count();
  for (let i = 0; i < n; i++) await win.evaluate(async ([id, i, f]) => window.api.music.sceneMedia(id, i, "image", f), [musicId, i, pics[i % pics.length]]);
  await win.evaluate(async () => { const s = await window.api.getSettings(); await window.api.setSettings({ music: { ...s.music, videoProvider: "kenburns" } }); });
  await win.evaluate(async id => window.api.music.animate(id), musicId);
  // mark the shortest scenes as singing close-ups (lip-sync UI)
  await win.evaluate(async id => {
    const p = await window.api.music.get(id);
    const short = p.scenes.filter(s => s.end - s.start <= 5.05).slice(0, 2);
    await window.api.music.patch(id, { scenes: short.map(s => ({ ...s, sing: true })) });
  }, musicId);
  await win.waitForFunction(() => document.querySelectorAll("#mScenes video").length > 0);
  await win.waitForTimeout(500);
  await win.locator("#mScenes .scene").nth(1).scrollIntoViewIfNeeded();
  await win.evaluate(() => document.querySelector("#st4").scrollIntoView({ block: "start" }));
  await win.waitForTimeout(300);
  await shot("04d-music-scenes-lipsync");
  // the 16:9 (YouTube) version of the same scenes: own landscape pictures, then animate
  const wide = [];
  for (let i = 0; i < 3; i++) { const f = path.join(tmp, `wide${i}.png`); run("-f", "lavfi", "-i", `gradients=s=1280x720:d=1:seed=${i + 11}`, "-frames:v", "1", f); wide.push(f); }
  await win.evaluate(async ([id, files]) => { const p = await window.api.music.get(id); for (const s of p.scenes) await window.api.music.sceneMedia(id, s.id, "image", files[s.id % files.length], 1); }, [musicId, wide]);
  await win.evaluate(async id => window.api.music.animate(id, undefined, false, 1), musicId);
  await win.click("#mView1");
  await win.waitForFunction(() => document.querySelectorAll("#mScenes .scene.wide video").length > 0);
  await win.evaluate(() => document.querySelector("#st4").scrollIntoView({ block: "start" }));
  await win.waitForTimeout(400);
  await shot("04d2-music-scenes-16x9");
  await win.click("#mView0");
  await win.click("#st4 > summary");
  await win.click("#st5 > summary");
  await win.fill("#rHandle", "@BambooZara");
  await win.click("#rDraft");
  await win.waitForFunction(() => document.querySelectorAll("#mOut video").length === 3, null, { timeout: 300_000 });
  await win.waitForTimeout(800);
  await win.evaluate(async () => { for (const v of document.querySelectorAll("#mOut video")) { v.currentTime = 12; await new Promise(r => v.addEventListener("seeked", r, { once: true })); } });
  await win.evaluate(() => document.querySelectorAll("#mOut > div")[1].scrollIntoView({ block: "center" }));
  await win.waitForTimeout(500);
  await shot("04e-music-export");
  await win.click('#mOut button[data-review="hook"]');
  await win.click('#mOut button[data-review="alt"]');
});

await step("05 Music project opened in the Video Editor (clips on the beat + song + lyric captions)", async () => {
  await win.click("#mToEditor");
  await win.waitForSelector("#tab-edit.active");
  await win.waitForFunction(() => document.querySelectorAll("#eTrackV .eclip").length > 3 && document.querySelectorAll("#eTrackT .eclip").length > 5);
  await win.evaluate(() => { const v = document.querySelector("#eZoom"); v.value = "14"; v.dispatchEvent(new Event("input")); });
  await win.click("#eTlScroll", { position: { x: 30 + 14 * 12, y: 10 } });   // playhead to 0:12 on the ruler
  await win.waitForTimeout(800);
  await shot("05-editor-from-music");
});

await step("06 Video Editor: new edit, import, split, trim, text, inspector", async () => {
  await win.selectOption("#eNewAspect", "9:16");
  await win.click("#eNew");
  await win.waitForFunction(() => /New edit/.test(document.querySelector("#eProject")?.selectedOptions[0]?.textContent ?? ""));
  const eid = await win.$eval("#eProject", s => s.value);
  await win.evaluate(async ([id, files]) => window.api.editor.importMedia(id, files), [eid, [vlog, broll, music]]);
  await win.selectOption("#eProject", eid);
  await win.waitForFunction(() => document.querySelectorAll("#eTrackV .eclip").length === 2 && document.querySelectorAll("#eTrackA .eclip").length === 1);
  // split at 20 s with the S key, select the b-roll and make it 1.5x
  await win.evaluate(() => { const v = document.querySelector("#eZoom"); v.value = "14"; v.dispatchEvent(new Event("input")); });
  await win.click("#eRuler", { position: { x: 20 * 14 + 2, y: 10 } });
  await win.keyboard.press("s");
  await win.waitForFunction(() => document.querySelectorAll("#eTrackV .eclip").length === 3);
  await win.locator("#eTrackV .eclip").nth(2).click({ position: { x: 20, y: 30 } });
  await win.waitForSelector("#iSpeed");
  await win.evaluate(() => { const s = document.querySelector("#iSpeed"); s.value = "1.5"; s.dispatchEvent(new Event("change")); });
  await win.waitForFunction(() => /1.5×/.test(document.querySelectorAll("#eTrackV .eclip")[2]?.textContent ?? ""));
  // a title
  await win.click("#eRuler", { position: { x: 2 * 14, y: 10 } });
  await win.click("#eAddText");
  await win.waitForSelector("#iTxt");
  await win.fill("#iTxt", "DAY 1: THE TREEHOUSE");
  await win.locator("#iTxt").dispatchEvent("change");
  await win.waitForFunction(() => /DAY 1/.test(document.querySelector("#eTexts")?.textContent ?? ""));
  // music: duck under speech
  await win.locator("#eTrackA .eclip").first().click({ position: { x: 20, y: 15 } });
  await win.waitForSelector("#iDuck");
  await win.check("#iDuck");
  await win.waitForFunction(() => /duck/.test(document.querySelector("#eTrackA .eclip")?.textContent ?? ""));
  await win.locator("#eTrackV .eclip").first().click({ position: { x: 40, y: 30 } });
  await win.waitForTimeout(600);
  await shot("06a-editor-timeline-inspector");
  await win.click('.etab[data-p="proj"]');
  await shot("06b-editor-project-settings", ".eside");
  await win.click('.etab[data-p="insp"]');
  // undo / redo
  const before = await win.locator("#eTrackV .eclip").count();
  await win.keyboard.press("ControlOrMeta+z"); await win.keyboard.press("ControlOrMeta+z"); await win.keyboard.press("ControlOrMeta+z");
  await win.keyboard.press("ControlOrMeta+y"); await win.keyboard.press("ControlOrMeta+y"); await win.keyboard.press("ControlOrMeta+y");
  await win.waitForFunction(n => document.querySelectorAll("#eTrackV .eclip").length === n, before);
});

/** Deletes the open edit and goes back to the main one (three clips). */
async function deleteEdit(id, main) {
  await win.click("#eDel");
  await win.waitForFunction(id => ![...document.querySelector("#eProject").options].some(o => o.value === id), id);
  await win.selectOption("#eProject", main);
  await win.waitForFunction(() => document.querySelectorAll("#eTrackV .eclip").length === 3);
}
await step("06c Import button: a GIF with a strange name, and a clear message for a broken file", async () => {
  const main = await win.$eval("#eProject", s => s.value), gif = path.join(tmp, "Zara's 100% bamboo #1.gif"), broken = path.join(tmp, "broken clip.mp4");
  run("-f", "lavfi", "-i", "testsrc2=s=320x180:r=10:d=1", gif); fs.writeFileSync(broken, "not a video");
  await win.click("#eNew");
  await win.waitForFunction(m => document.querySelector("#eProject").value !== m && !document.querySelector("#eTrackV .eclip"), main);
  await stubDialog([broken, gif]);
  await win.click("#eImport");
  await win.waitForFunction(() => [...document.querySelectorAll(".toast.warn")].some(t => /One file was not added/.test(t.textContent) && /broken clip\.mp4/.test(t.textContent)));
  await win.waitForFunction(() => document.querySelectorAll("#eTrackV .eclip").length === 1);
  await win.waitForFunction(() => [...document.querySelectorAll(".estage img")].some(i => i.style.display === "block" && i.naturalWidth === 320), null, { timeout: 10_000 });   // the preview shows it
  // only a broken file: an error with the reason, and the edit stays as it was
  await stubDialog([broken]);
  await win.click("#eImport");
  await win.waitForFunction(() => [...document.querySelectorAll(".toast.error")].some(t => /Import/.test(t.textContent) && /broken clip\.mp4/.test(t.textContent)));
  await win.evaluate(() => { window.__uiErrors.splice(0); document.querySelectorAll(".toast .tx").forEach(b => b.click()); });
  if ((await win.locator("#eTrackV .eclip").count()) !== 1) throw new Error("The edit changed.");
  // another edit is opened before the question is answered: nothing is deleted
  const mine = await win.$eval("#eProject", s => s.value);
  await win.evaluate(async main => {
    const wait = ms => new Promise(r => setTimeout(r, ms)), s = document.querySelector("#eProject");
    const before = s.title; document.querySelector("#eDel").click(); document.querySelector("#askOk").dataset.auto = "1";          // no automatic OK here: the answer comes when the other edit is really open
    s.value = main; s.dispatchEvent(new Event("change", { bubbles: true })); for (let i = 0; s.title === before; i++) { if (i > 600) throw new Error("the other edit did not open"); await wait(50); }
    document.querySelector("#askOk").click(); await wait(400);
  }, main);
  const left = await win.evaluate(async () => (await window.api.editor.list()).map(p => p.id));
  if (!left.includes(main) || !left.includes(mine)) throw new Error(`The question was about ${mine}, then ${main} was opened, and one of them is deleted: ${left}`);
  await win.selectOption("#eProject", mine);
  await win.waitForFunction(() => document.querySelectorAll("#eTrackV .eclip").length === 1);
  await deleteEdit(mine, main);
});

await step("06d Phone videos (HEVC) on a PC that cannot show them: a note, then the picture; the edit keeps the original files", async () => {
  const main = await win.$eval("#eProject", s => s.value), phone = path.join(tmp, "IMG_1234 #1.MOV"), silent = path.join(tmp, "silent 100%.mp4"), dolby = path.join(tmp, "dolby.mp4");
  const hevc = ["-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=error", "-tag:v", "hvc1", "-pix_fmt", "yuv420p"];
  run("-f", "lavfi", "-i", "testsrc2=s=1080x1920:r=30:d=6", "-f", "lavfi", "-i", "sine=f=400:d=6", ...hevc, "-c:a", "aac", phone);          // the player gives no error for this one: only the picture is missing
  run("-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=6", ...hevc, silent);
  run("-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=6", "-f", "lavfi", "-i", "sine=f=400:d=6", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "ac3", dolby);
  await win.click("#eNew");
  await win.waitForFunction(m => document.querySelector("#eProject").value !== m && !document.querySelector("#eTrackV .eclip"), main);
  await stubDialog([phone, silent, dolby]);
  await win.click("#eImport");
  await win.waitForFunction(() => /cannot show HEVC videos here.*small copy.*original file/.test(document.querySelector("#eVideo + .pvnote")?.textContent ?? ""));
  const shown = (w, h) => win.waitForFunction(([w, h]) => { const v = document.querySelector("#eVideo"); return v.videoWidth === w && v.videoHeight === h && v.readyState >= 2 && !v.nextElementSibling?.matches(".pvnote"); }, [w, h], { timeout: 60_000 });
  await shown(540, 960);
  const go = sec => win.evaluate(sec => { const r = document.querySelector("#eRuler"), a = document.querySelector("#eTrackV").getBoundingClientRect().left, last = [...document.querySelectorAll("#eTrackV .eclip")].pop().getBoundingClientRect(), y = r.getBoundingClientRect().top + 6;
    r.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: a + ((last.right - a) * sec) / 18, clientY: y })); document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); }, sec);
  await go(9); await shown(960, 540);                                                       // the second one was made in the background
  await go(13); await shown(640, 360);
  await win.click("#ePlay"); await win.waitForFunction(() => document.querySelector("#eVideo").webkitAudioDecodedByteCount > 0, null, { timeout: 30_000 }); await win.click("#ePlay");      // Dolby sound
  const media = await win.evaluate(async () => (await window.api.editor.get(document.querySelector("#eProject").value)).media.map(m => m.path));
  if (media.length !== 3 || media[0] !== phone || media[1] !== silent || media[2] !== dolby) throw new Error(`The edit must keep the original files: ${media}`);
  await deleteEdit(await win.$eval("#eProject", s => s.value), main);
});

await step("07 Claude in the editor: one request, it cuts pauses, adds a title, look and fades", async () => {
  await win.click('.etab[data-p="ai"]');
  await win.fill("#eAsk", "Cut the pauses, add a short title hook, make it warm with soft cuts.");
  await win.click("#eSend");
  await win.waitForFunction(() => /Done! I cut 2 pauses/.test(document.querySelector("#eChat")?.textContent ?? ""), null, { timeout: 120_000 });
  await win.waitForFunction(() => /I BUILT THIS ALONE/.test(document.querySelector("#eTrackT")?.textContent ?? ""));
  await win.click("#eRuler", { position: { x: 1 * 14, y: 10 } });
  await win.waitForTimeout(600);
  await shot("07-editor-claude-assistant");
});

await step("08 Export the edit and send it to Review", async () => {
  await win.selectOption("#eQuality", "draft");
  await win.click("#eExport");
  await win.waitForFunction(() => /Exported/.test(document.querySelector("#eStatus")?.textContent ?? ""), null, { timeout: 240_000 });
  await win.click('.etab[data-p="proj"]');
  await win.waitForSelector("#eToReview");
  await shot("08-editor-exported");
  const eid = await win.$eval("#eProject", s => s.value);
  await win.evaluate(async id => window.api.editor.queuePost(id, "Day 1: the treehouse", "I built this alone in the jungle 🌿 Would you live here? #bamboo #offgrid #jungle"), eid);
});

await step("09 Review & Post (nothing posts without approval)", async () => {
  await tab("review");
  await win.waitForFunction(() => document.querySelectorAll(".post .st.pending").length >= 3);
  await win.waitForTimeout(400);
  await shot("09-review-and-post");
});


// ---------------------------------------------------------------- 🚀 Grow
await step("12 Grow: trends from YouTube + Google + TikTok paste, AI ideas, idea → new song", async () => {
  await win.evaluate(async () => { const s = await window.api.getSettings();
    await window.api.setSettings({ ai: { ...s.ai, provider: "claude" }, grow: { ...s.grow, niche: "bamboo house jungle", youtubeChannelId: "UCbambooZara12345", artist: "Bamboo Zara" } }); });
  await tab("grow");
  await win.fill("#gManual", "cozy winter cabin\n#bambooart\nsnow day vlog");
  await win.click("#gFind");
  await win.waitForFunction(() => document.querySelectorAll("#gTrends .trow").length >= 10);
  for (const s of ["youtube", "google", "tiktok"]) if (!(await win.locator(`#gTrends .src.${s}`).count())) throw new Error("no trends from " + s);
  await win.click("#gIdeas");
  await win.waitForFunction(() => document.querySelectorAll("#gIdeaList .idea").length === 5 && /Written by AI/.test(document.querySelector("#gIdeaMsg").textContent));
  await win.evaluate(() => document.querySelector("main").scrollTo(0, 0));
  await shot("12a-grow-trends-ideas");
  await win.locator('#gIdeaList button[data-make="0"]').click();
  await win.waitForSelector("#tab-music.active");
  await win.waitForFunction(() => /Snow Falls on the Bamboo House/.test(document.querySelector("#mIdea")?.value ?? ""));
});

await step("13 Grow: post kit (titles A/B, description, tags, chapters), thumbnails, auto Shorts", async () => {
  await win.selectOption("#mProject", musicId);
  await win.waitForFunction(() => document.querySelector("#mTitle")?.value === "Never Alone");
  await win.click("#mToKit");
  await win.waitForSelector("#sub-kit.active");
  await win.waitForFunction(id => document.querySelector("#kSrc").value === `m:${id}:0` && document.querySelector("#kShort").checked, musicId);  // 48 s portrait = a Short
  await win.selectOption("#kSrc", `m:${musicId}:1`);   // the 16:9 YouTube video gets chapters
  if (await win.isChecked("#kShort")) throw new Error("16:9 video should not be a Short");
  await win.click("#kPack");
  await win.waitForSelector("#kT2");
  const desc = await win.inputValue("#kDesc");
  if (!/Chapters:\n0:00 \S/.test(desc) || !/made with AI/.test(desc)) throw new Error("description: " + desc);
  const loc = await win.locator("#kPackOut .loc h4").allTextContents();
  if (loc.length !== 3 || !/French/.test(loc[0]) || !/German/.test(loc[1]) || !/Norwegian/.test(loc[2])) throw new Error("translated titles: " + loc.join(" | "));
  await win.evaluate(() => document.querySelector("#kPackOut").scrollIntoView({ block: "start" }));
  await win.evaluate(() => document.querySelector("main").scrollBy(0, -140));
  await shot("13a-grow-post-kit");
  // a copy button says that it copied, and then it looks as before, also after two quick clicks
  const looks = () => win.$$eval("#kPackOut button.copy", bs => bs.map(b => b.innerHTML).join("\n")), first = await looks();
  await win.evaluate(() => { for (const b of document.querySelectorAll("#kPackOut button.copy")) { b.click(); b.click(); } });
  if ((await looks()) === first) throw new Error("The copy buttons do not show that they copied.");
  await win.waitForFunction(was => [...document.querySelectorAll("#kPackOut button.copy")].map(b => b.innerHTML).join("\n") === was, first, { timeout: 6000 });
  await win.uncheck("#kThAi");
  await win.selectOption("#kThN", "2");
  await win.click("#kThumbs");
  await win.waitForFunction(() => document.querySelectorAll("#kThumbOut img").length === 4, null, { timeout: 120_000 });
  await win.evaluate(() => Promise.all([...document.querySelectorAll("#kThumbOut img")].map(i => i.decode())));
  await win.selectOption("#kShN", "2"); await win.selectOption("#kShLen", "15,30");
  await win.click("#kMoments");
  await win.waitForFunction(() => document.querySelectorAll("#kMomentList .moment").length >= 1);
  await win.click("#kCut");
  await win.waitForFunction(() => document.querySelectorAll("#kShortOut video").length >= 1, null, { timeout: 240_000 });
  await win.evaluate(async () => { for (const v of document.querySelectorAll("#kShortOut video")) { v.currentTime = 2; await new Promise(r => v.addEventListener("seeked", r, { once: true })); } });
  await win.locator("#kShortOut button[data-q]").first().click();
  await win.waitForFunction(() => /In Review/.test(document.querySelector("#kShortOut button[data-q]").textContent));
  await win.evaluate(() => document.querySelector("#kThumbOut").closest("fieldset").scrollIntoView({ block: "start" }));
  await win.waitForTimeout(300);
  await shot("13b-grow-thumbnails-shorts");
});

await step("14 Grow: subtitles (fr/de/nb from the countries + two-language video), song rights, release files, brand kit", async () => {
  await win.selectOption("#kBurn", "de");
  await win.click("#kSubs");
  await win.waitForFunction(() => /Two-language video/.test(document.querySelector("#kSubOut").textContent), null, { timeout: 180_000 });
  const srt = await win.locator("#kSubOut a").count();
  if (srt !== 5) throw new Error(`expected en + 3 translated .srt + 1 video, got ${srt}`);
  await win.selectOption("#kLicPlan", "pro");
  await win.fill("#kLicUrl", "https://suno.com/song/never-alone-demo");
  await win.fill("#kLicDate", "2026-12-20");
  await win.click("#kLicSave");
  await win.waitForFunction(() => /Saved/.test(document.querySelector("#kLicSt").textContent));
  await win.click("#kRelease");
  await win.waitForFunction(() => /7 files/.test(document.querySelector("#kRelOut").textContent), null, { timeout: 120_000 });
  await win.evaluate(() => document.querySelector("#kLangs").closest("fieldset").scrollIntoView({ block: "start" }));
  await win.waitForTimeout(300);
  await shot("14a-grow-subtitles-rights-release");
  // brand kit with a logo and an intro clip (file dialogs answered by the test)
  const logo = path.join(tmp, "zara_logo.png");
  run("-f", "lavfi", "-i", "color=c=0xffc83c:s=240x240:d=1,format=rgba,geq=r='255':g='200':b='60':a='if(lt(hypot(X-120,Y-120),110),255,0)'", "-frames:v", "1", logo);
  const intro = path.join(tmp, "zara_intro.mp4");
  run("-f", "lavfi", "-i", "gradients=s=720x1280:r=30:d=2:speed=0.05", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", intro);
  await win.click('#gSubs button[data-sub="brand"]');
  await win.click("#bNew");
  await win.fill("#bName", "BambooZara"); await win.fill("#bHandle", "@BambooZara"); await win.fill("#bChar", "Zara");
  await win.fill("#bDna", "young Southeast Asian woman, long loose dark hair, white ribbed crop tank top, frayed denim shorts, brown leather tool belt, gloves, boots");
  await win.fill("#bStyle", "misty jungle river, golden hour, bamboo, warm greens and amber");
  await win.fill("#bTags", "#BambooZara #junglesong");
  await stubDialog([logo]); await win.click("#bLogo");
  await stubDialog([intro]); await win.click("#bIntro");
  await stubDialog(pics.slice(0, 2)); await win.click("#bRefs");
  await win.waitForFunction(() => /zara_intro/.test(document.querySelector("#bIntroN").textContent) && /pic1/.test(document.querySelector("#bRefsN").textContent));
  await shot("14b-grow-brand-form", "#sub-brand");
  await win.click("#bSave");
  await win.waitForFunction(() => document.querySelectorAll("#bList .bcard").length === 1);
  await win.waitForFunction(() => document.querySelector("#bDefault").selectedOptions[0]?.textContent === "BambooZara");
});

await step("15 Grow: 30-60 min compilation tool with chapters (short test files here)", async () => {
  await win.click('#gSubs button[data-sub="comp"]');
  await win.waitForFunction(() => document.querySelectorAll("#cList .citem").length >= 2);
  await win.fill("#cTitle", "Calm Jungle Songs Playlist 🌿 Bamboo Zara");
  await stubDialog([broll, vlog]); await win.click("#cAdd");
  await win.waitForFunction(() => document.querySelectorAll("#cList .citem").length >= 4);
  // landscape compilation: the song's 16:9 video + the two files
  await win.evaluate(() => { for (const r of document.querySelectorAll("#cList .citem")) { const c = r.querySelector(".cOn"); const want = /16:9|file/.test(r.textContent); if (c.checked !== want) { c.checked = want; c.dispatchEvent(new Event("change", { bubbles: true })); } } });
  await win.locator("#cList .cT").nth(-2).fill("River at Dawn"); await win.locator("#cList .cT").nth(-2).dispatchEvent("change");
  await win.locator("#cList .cT").nth(-1).fill("Treehouse Day 1"); await win.locator("#cList .cT").nth(-1).dispatchEvent("change");
  await win.selectOption("#cBrand", { label: "BambooZara" });
  await win.click("#cMake");
  await win.waitForFunction(() => document.querySelector("#cChap")?.value.split("\n").length === 3, null, { timeout: 400_000 });
  const chap = await win.inputValue("#cChap");
  if (!/^0:00 Never Alone\n\d:\d\d River at Dawn\n\d:\d\d Treehouse Day 1$/.test(chap)) throw new Error("chapters: " + chap);
  await win.evaluate(async () => { const v = document.querySelector("#cOut video"); v.currentTime = 3; await new Promise(r => v.addEventListener("seeked", r, { once: true })); });
  await win.evaluate(() => document.querySelector("main").scrollTo(0, 0));
  await win.waitForTimeout(300);
  await shot("15-grow-compilation");
});

await step("16 Grow: content calendar (a week at US prime times) and analytics", async () => {
  await win.click('#gSubs button[data-sub="ideas"]');
  await win.click("#gToCal");
  await win.waitForSelector("#sub-cal.active");
  await win.fill("#calStart", "2026-12-28"); await win.fill("#calDays", "3");
  await win.click("#calPlan");
  await win.waitForFunction(() => document.querySelectorAll("#calList .calrow").length === 12);
  const t = await win.locator("#calList .calrow .tm").allTextContents();
  for (const p of postTimes) if (!t.some(x => x.startsWith(`${ampm(p)} New York`))) throw new Error(`times ${postTimes}: ` + t.join(" | "));
  if (!t.some(x => /London/.test(x))) throw new Error("no London time: " + t.join(" | "));
  await win.locator("#calList .calrow").nth(0).locator("button[data-skip]").click();
  await win.waitForFunction(() => document.querySelector("#calList .calrow .st").textContent === "skipped");
  await win.evaluate(() => document.querySelectorAll(".calPick").forEach((c, i) => (c.checked = i === 1)));
  await win.uncheck("#calWrite");
  await win.click("#calSongs");   // one row → one music project with the idea
  await win.waitForFunction(() => document.querySelectorAll("#calList button[data-open]").length === 1, null, { timeout: 60_000 });
  await win.evaluate(() => document.querySelector("main").scrollTo(0, 0));
  await shot("16a-grow-calendar");
  await win.click('#gSubs button[data-sub="stats"]');
  await win.click("#stRefresh");
  await win.waitForFunction(() => document.querySelectorAll("#stTable tr").length === 7);
  if (!/Shorts\/Reels/.test(await win.textContent("#stIns"))) throw new Error("insights: " + await win.textContent("#stIns"));
  await win.waitForTimeout(300);
  await shot("16b-grow-analytics");
});

await step("17 Review: monetization check on each video before it can post", async () => {
  await tab("review");
  await win.waitForFunction(() => document.querySelectorAll(".post .st.pending").length >= 4);
  const cards = win.locator(".post");
  for (let i = 0; i < 2; i++) await cards.nth(i).locator('button[data-act="check"]').click();
  await win.waitForFunction(() => document.querySelectorAll(".post .safety .ci").length >= 10, null, { timeout: 120_000 });
  const txt = await win.textContent("#rvList");
  if (!/Song license/.test(txt) || !/AI label/.test(txt)) throw new Error("safety text: " + txt.slice(0, 400));
  await win.evaluate(() => document.querySelector("main").scrollTo(0, 0));
  await win.waitForTimeout(400);
  await shot("17-review-safety-check");
});

await step("17b Review: typed text and the cursor stay when the list changes, and the first click counts", async () => {
  const [mine, other] = await win.$$eval(".post", l => l.slice(1, 3).map(x => x.dataset.id)), card = win.locator(`.post[data-id="${mine}"]`), text = card.locator('[data-f="caption"]');
  const focused = () => win.evaluate(() => { const e = document.activeElement; return [e?.closest(".post")?.dataset.id, e?.dataset?.f, e?.value]; }), post = async id => (await win.evaluate(() => window.api.posts.list())).find(p => p.id === id);
  const must = (ok, what) => { if (!ok) throw new Error(what); };
  await text.click(); await win.keyboard.press("Control+End"); await win.keyboard.type(" Typed");
  await win.evaluate(id => window.api.posts.update(id, { title: "Changed meanwhile" }), other);                      // another video changes while the person types
  await win.waitForFunction(id => document.querySelector(`.post[data-id="${id}"] [data-f="title"]`).value === "Changed meanwhile", other);
  await win.keyboard.type(" words."); let [id, field, value] = await focused();
  must(id === mine && field === "caption" && value.endsWith(" Typed words."), `the typed text is lost: ${JSON.stringify([id, field, value?.slice(-40)])}`);
  await win.keyboard.press("Tab"); await win.waitForTimeout(400); await win.keyboard.type("New title");               // the caption is saved, the cursor is in the next field
  [id, field, value] = await focused(); must(id === mine && field === "title" && value === "New title", `the cursor is lost: ${JSON.stringify([id, field, value])}`);
  await card.locator('button[data-act="check"]').click({ delay: 250 });                                              // saving the title must not swallow this click
  await win.waitForFunction(id => document.querySelectorAll(`.post[data-id="${id}"] .safety .ci`).length >= 5, mine, { timeout: 60_000 });
  const p = await post(mine); must(p.title === "New title" && p.caption.endsWith(" Typed words."), "not saved: " + JSON.stringify([p.title, p.caption.slice(-40)]));
});

await step("10 Settings: Connections with Test buttons", async () => {
  await tab("settings");
  await win.click('.conn[data-conn="flow"] button[data-test]');
  await win.waitForFunction(() => /Flow window is closed|ready|signed/i.test(document.querySelector('.conn[data-conn="flow"] .cst')?.textContent ?? ""));
  await win.click('.conn[data-conn="gemini"] button[data-test]');
  await win.waitForFunction(() => /No Gemini API key/.test(document.querySelector('.conn[data-conn="gemini"] .cst')?.textContent ?? ""));
  await win.click('.conn[data-conn="fal"] button[data-test]');
  await win.waitForFunction(() => /No fal.ai key/.test(document.querySelector('.conn[data-conn="fal"] .cst')?.textContent ?? ""));
  await win.click('.conn[data-conn="claude"] button[data-test]');
  await win.waitForFunction(() => (document.querySelector('.conn[data-conn="claude"] .cst')?.textContent ?? "").length > 3);
  await win.click('.conn[data-conn="youtube"] button[data-test]');
  await win.waitForFunction(() => /Bamboo Zara.*612 subscribers/.test(document.querySelector('.conn[data-conn="youtube"] .cst')?.textContent ?? ""));
  await win.click('.conn[data-conn="trends"] button[data-test]');
  await win.waitForFunction(() => /3 trending searches in US/.test(document.querySelector('.conn[data-conn="trends"] .cst')?.textContent ?? ""));
  const defaults = await win.evaluate(() => ({ prov: document.querySelector("#mvProv").value, img: document.querySelector("#mvImgModel").value, f: document.querySelector("#mvFormats").value }));
  if (defaults.prov !== "kenburns" || defaults.img !== "gemini-3-pro-image" || defaults.f !== "9:16,16:9") throw new Error("defaults: " + JSON.stringify(defaults));
  await win.waitForTimeout(300);
  await shot("10-settings");
});
await step("10b Settings: a Gemini key is checked when it is saved, and a wrong one is explained in words", async () => {
  await tab("settings");
  const gem = '.conn[data-conn="gemini"]', says = re => win.waitForFunction(([q, r]) => new RegExp(r).test(document.querySelector(`${q} .cst`)?.textContent ?? ""), [gem, re]);
  for (const [key, answer] of [["AQ.cut-off", "^⚠ Google does not accept this Gemini API key\\. Maybe"], ["AQ.works", "^✅ Key works\\. Text: gemini-flash-latest ✅"], ["AQ.list-only", "^⚠ Google does not accept"]]) {
    await win.fill("#gKey", key); await win.click("#saveSet"); await says(answer);
  }
  await win.evaluate(() => window.api.setKey("gemini", "")); await win.click(`${gem} button[data-test]`); await says("No Gemini API key");
});
await step("11 Log", async () => { await tab("log"); await win.waitForTimeout(300); await shot("11-log"); });

await step("18 Home with projects, plan and setup progress; keyboard shortcuts", async () => {
  await tab("home");
  await win.waitForFunction(() => document.querySelectorAll("#hRecent .rec").length >= 2 && document.querySelectorAll("#hUpcoming .up").length >= 1);
  await win.waitForTimeout(300);
  await shot("18a-home-with-projects");
  await win.keyboard.press("?");
  await win.waitForSelector("#kbd .kbdgrid");
  await shot("18b-keyboard-shortcuts");
  await win.keyboard.press("Escape");
  await win.waitForSelector("#kbd", { state: "detached" });
  await tab("music");
  await win.waitForSelector("#mStepper li.done");
  await win.click('#mStepper li[data-st="5"]');
  await win.waitForTimeout(500);
  await shot("18c-music-steps");
  // update check: the fake GitHub says the newest release is this version
  await win.click("#updBtn");
  await win.waitForFunction(() => [...document.querySelectorAll(".toast")].some(t => /newest version/.test(t.textContent ?? "")));
});

await step("19 Every page in the normal and in the smallest window: no button is cut off", async () => {
  const bad = [];
  for (const [w, h] of [[1220, 820], [980, 640]]) {
    await win.setViewportSize({ width: w, height: h });
    for (const mode of ["simple", "pro"]) {
      await win.click(`.modes [data-mode="${mode}"]`);
      for (const t of await win.evaluate(() => [...document.querySelectorAll(".tab[data-tab]")].filter(b => b.offsetParent).map(b => b.dataset.tab))) {
        await tab(t);
        for (const s of await win.evaluate(t => { const l = [...document.querySelectorAll(`#tab-${t} .subtabs [data-sub]`)].filter(b => b.offsetParent).map(b => b.dataset.sub); return l.length ? l : [""]; }, t)) {
          if (s) await win.click(`#tab-${t} .subtabs [data-sub="${s}"]`);
          await win.waitForTimeout(150);
          bad.push(...(await cutOff()).map(x => `${w}x${h} ${mode} ${t} ${s}: ${x}`));
        }
      }
    }
  }
  if (bad.length) throw new Error("cut off:\n" + bad.slice(0, 20).join("\n"));
});

await end("UI test");
