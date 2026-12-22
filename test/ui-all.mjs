// Full UI test: launches the real app (Playwright + Electron), visits EVERY screen, does real work on each
// (music video pipeline, video editor edits + export, Claude assistant through a local scripted test server,
// review queue) and saves a screenshot of each screen.
// Run: npm run build && node test/ui-all.mjs [screenshotDir]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
const { _electron } = createRequire(import.meta.url)("playwright");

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
    const b = JSON.parse(body || "{}");
    const last = b.messages?.at(-1);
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
    return reply({ stop_reason: "end_turn", content: [{ type: "text", text: "Done! I cut 2 pauses (5.5 s), added a title hook in the first 3 seconds, a warm look, and soft fades between the cuts. Press ▶ to watch. If you don't like it, press ↶ to undo everything I did." }] });
  });
});
await new Promise(r => fake.listen(0, "127.0.0.1", r));
const fakeUrl = `http://127.0.0.1:${fake.address().port}`;

// ---------- launch ----------
let xvfb = null;
const env = { ...process.env, HOME: tmp, XDG_CONFIG_HOME: path.join(tmp, ".config"), ANTHROPIC_BASE_URL: fakeUrl, ANTHROPIC_API_KEY: "test-key",
  NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost" };
if (process.platform === "linux" && !process.env.DISPLAY) {
  xvfb = spawn("Xvfb", [":96", "-screen", "0", "1700x1100x24"], { stdio: "ignore" });
  env.DISPLAY = ":96";
  await new Promise(r => setTimeout(r, 800));
}
const electronPath = (await import("electron")).default;
const app = await _electron.launch({ executablePath: electronPath, args: [".", "--no-sandbox"], env });
const errors = [];
const win = await app.firstWindow();
win.on("pageerror", e => errors.push(String(e)));
win.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
win.on("dialog", d => { if (d.type() === "alert") errors.push("ALERT: " + d.message()); d.accept(); });
await win.setViewportSize({ width: 1600, height: 1000 });
const finish = async code => { await app.close().catch(() => {}); xvfb?.kill(); fake.close(); process.exit(code); };
const step = async (name, fn) => {
  process.stdout.write(`• ${name} … `);
  try { await fn(); console.log("ok"); }
  catch (e) { console.log("FAILED"); console.error(e); await win.screenshot({ path: path.join(shots, "failure.png") }).catch(() => {}); console.error(errors.join("\n")); await finish(1); }
};
const shot = (name, sel) => (sel ? win.locator(sel) : win).screenshot({ path: path.join(shots, `${name}.png`) });
const tab = t => win.click(`button[data-tab="${t}"]`);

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
  await win.keyboard.press("Control+z"); await win.keyboard.press("Control+z"); await win.keyboard.press("Control+z");
  await win.keyboard.press("Control+y"); await win.keyboard.press("Control+y"); await win.keyboard.press("Control+y");
  await win.waitForFunction(n => document.querySelectorAll("#eTrackV .eclip").length === n, before);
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
  const defaults = await win.evaluate(() => ({ prov: document.querySelector("#mvProv").value, img: document.querySelector("#mvImgModel").value, f: document.querySelector("#mvFormats").value }));
  if (defaults.prov !== "kenburns" || defaults.img !== "gemini-3-pro-image-preview" || defaults.f !== "9:16,16:9") throw new Error("defaults: " + JSON.stringify(defaults));
  await win.waitForTimeout(300);
  await shot("10-settings");
});
await step("11 Log", async () => { await tab("log"); await win.waitForTimeout(300); await shot("11-log"); });

const real = errors.filter(e => !/Autofill|devtools|Electron Security Warning/i.test(e));
if (real.length) { console.error("Page errors:\n" + real.join("\n")); await finish(1); }
console.log(`UI test passed. Screenshots in ${shots}`);
await finish(0);
