// Click-through test of the Repurpose tab in the real app: sources, finding videos, rights, clips, the clip window, export, Auto-fetch and the local API.
// All platforms and the AI are local stand-ins (test/fixtures), so no key, no account and no money is used.
// Run: npm run build && node test/ui-studio.mjs [screenshotDir]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { launch } from "./ui-kit.mjs";
import { fakePlatforms } from "./fixtures/fake-platforms.mjs";
import { fakeGemini } from "./fixtures/fake-gemini.mjs";

const shots = path.resolve(process.argv[2] ?? "test-results/ui-studio");
fs.mkdirSync(shots, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "clstudio-re Zara's វីដេអូ-"));      // a difficult folder name on purpose
const ff = (await import("ffmpeg-static")).default, at = n => path.join(tmp, n);
const run = (...a) => new Promise((ok, no) => { const p = spawn(ff, ["-v", "error", "-y", ...a], { stdio: ["ignore", "ignore", "pipe"] }); let e = ""; p.stderr.on("data", d => (e += d)); p.on("close", c => (c ? no(new Error(e.slice(-800))) : ok())); });
const must = (ok, what) => { if (!ok) throw new Error(what); };
const plat = await fakePlatforms(), ai = await fakeGemini();

const { win, step, shot, tab, stubDialog, end } = await launch({
  tmp, shots, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"], cleanup: async () => { await plat.close(); await ai.close(); fs.rmSync(tmp, { recursive: true, force: true }); },
  env: { FAS_STUDIO_BASE: plat.base, GEMINI_API_KEY: "test-gemini", GOOGLE_GEMINI_BASE_URL: ai.base, YOUTUBE_API_KEY: "yt-good", ANTHROPIC_API_KEY: "", FB_PAGE_TOKEN: "", FAS_UPDATE_URL: `${plat.base}/none` },
});
win.setDefaultTimeout(12_000);
const sub = n => win.click(`#rSubs button[data-sub="${n}"]`), studio = (fn, ...a) => win.evaluate(([f, a]) => window.api.studio[f](...a), [fn, a]);
const top = () => win.evaluate(() => document.querySelector("main").scrollTo(0, 0)), pics = () => win.evaluate(() => Promise.all([...document.querySelectorAll("#tab-repurpose img, .modal img")].map(i => i.decode().catch(() => undefined))));
const still = async (name, sel) => { await pics(); await win.waitForTimeout(250); await shot(name, sel); };
const until = (fn, arg, ms = 12_000) => win.waitForFunction(fn, arg, { timeout: ms });
const jobDone = async id => { for (const late = Date.now() + 240_000; Date.now() < late; await win.waitForTimeout(250)) { const j = await studio("job", id); if (!["queued", "processing"].includes(j.status)) return j; } throw new Error("the job does not end"); };
const newestJob = async () => (await studio("state")).jobs.sort((a, b) => b.created_at.localeCompare(a.created_at))[0];

/** Paints a jungle scene, so the test videos and preview pictures look like real ones. */
const paint = ([w, h, n]) => {
  const c = Object.assign(document.createElement("canvas"), { width: w, height: h }), x = c.getContext("2d"), P = [["#f7c873", "#f2855a", "#54707a"], ["#bfe3ea", "#7fbac6", "#3f6f68"], ["#f3b6a3", "#b06c8b", "#4a4a73"], ["#dfeccb", "#9ccba0", "#3f7a55"], ["#ffd9a0", "#e79a5f", "#7a5a44"], ["#9fb6d8", "#5c77a8", "#28365c"]][n % 6];
  let s = n * 97 + 13; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647), g = x.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, P[0]); g.addColorStop(0.55, P[1]); g.addColorStop(1, P[2]); x.fillStyle = g; x.fillRect(0, 0, w, h);
  x.fillStyle = "#fff6dc"; x.beginPath(); x.arc(w * (0.25 + 0.5 * r()), h * 0.24, Math.min(w, h) * 0.07, 0, 7); x.fill();
  [["#6f9187", 0.46, 0.16], ["#48705f", 0.56, 0.12], ["#2c5143", 0.66, 0.08]].forEach(([col, y, a]) => { x.fillStyle = col; x.beginPath(); x.moveTo(0, h); for (let i = 0; i <= 14; i++) x.lineTo((w * i) / 14, h * (y - a * r())); x.lineTo(w, h); x.fill(); });
  x.fillStyle = "#1f3d31"; x.fillRect(0, h * 0.78, w, h); x.fillStyle = "#8fd0d6"; x.beginPath(); x.ellipse(w * 0.5, h * 0.93, w * 0.6, h * 0.06, 0, 0, 7); x.fill();
  const u = Math.min(w, h), hx = w * (0.35 + 0.25 * r()), hy = h * 0.8, hw = u * 0.36;
  x.fillStyle = "#c89a4e"; for (let i = 0; i < 9; i++) x.fillRect(hx - hw / 2 + (hw * i) / 9, hy - hw * 0.55, hw / 11, hw * 0.55);
  x.fillStyle = "#3a2a18"; x.fillRect(hx - hw * 0.1, hy - hw * 0.36, hw * 0.2, hw * 0.36); x.fillStyle = "#7d5a2a"; x.beginPath(); x.moveTo(hx - hw * 0.68, hy - hw * 0.5); x.lineTo(hx, hy - hw); x.lineTo(hx + hw * 0.68, hy - hw * 0.5); x.fill();
  for (let i = 0; i < 9; i++) { const px = i % 2 ? w * (0.02 + 0.2 * r()) : w * (0.78 + 0.2 * r()), pw = u * (0.014 + 0.012 * r()); x.fillStyle = ["#5f9a45", "#7fb24f", "#46813c"][i % 3]; x.fillRect(px, 0, pw, h); x.fillStyle = "#2f5a2a"; for (let y = h * r() * 0.1; y < h; y += u * 0.13) x.fillRect(px - 1, y, pw + 2, 3); for (let k = 0; k < 5; k++) { x.save(); x.translate(px + pw / 2, h * (0.05 + 0.5 * r())); x.rotate(r() * 6); x.fillStyle = "#6fae4a"; x.beginPath(); x.ellipse(u * 0.05, 0, u * 0.055, u * 0.009, 0, 0, 7); x.fill(); x.restore(); } }
  return c.toDataURL("image/jpeg", 0.9).split(",")[1];
};
const picture = async (name, w, h, n) => { fs.writeFileSync(at(name), Buffer.from(await win.evaluate(paint, [w, h, n]), "base64")); return at(name); };
const x264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"], face = path.resolve("test/fixtures/portrait.jpg");
/** A tone that sounds a little like speech, with a pause every few seconds. */
const voice = (sec, hz = 180) => ["-f", "lavfi", "-i", `aevalsrc='0.4*sin(2*PI*${hz}*t)*max(0,sin(2*PI*3.5*t))*lt(mod(t,3.4),3)':d=${sec}`];

await step("20 Test videos and preview pictures", async () => {
  await win.click("#oSkip"); await win.waitForSelector("#onb", { state: "detached" });
  const [tall, tall2, tall3] = [await picture("tall.jpg", 720, 1280, 1), await picture("tall2.jpg", 720, 1280, 3), await picture("tall3.jpg", 720, 1280, 4)];
  const covers = []; for (let i = 0; i < 6; i++) covers.push(Buffer.from(await win.evaluate(paint, [540, 960, i]), "base64"));
  let c = 0; plat.state.cover = () => covers[c++ % covers.length];
  const zoom = (img, sec, out, hz) => run("-loop", "1", "-framerate", "25", "-i", img, ...voice(sec, hz), "-vf", "scale=864:1536,crop=720:1280:x='t*5':y='t*8'", "-t", String(sec), ...x264, "-c:a", "aac", out);
  await run("-i", face, "-vf", "scale=1280:1280,crop=1280:720:0:200,gblur=26", at("room.png"));
  await run("-i", face, "-vf", "scale=720:720,format=yuva444p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='255*min(1,min(X,W-X)/90)'", at("person.png"));
  await Promise.all([
    // an "interview": the person moves slowly from the left to the right, so following the person can be seen
    run("-loop", "1", "-framerate", "25", "-i", at("room.png"), "-loop", "1", "-framerate", "25", "-i", at("person.png"), ...voice(42), "-filter_complex", "[0][1]overlay=x='280-250*cos(t/7)':y=0", "-t", "42", ...x264, "-c:a", "aac", at("Zara interview, day 40.mp4")),
    zoom(tall, 24, at("River raft.mp4"), 220), zoom(tall2, 26, at("fetched-a.mp4"), 200), zoom(tall3, 20, at("fetched-b.mp4"), 240),
    run("-loop", "1", "-framerate", "25", "-i", face, ...voice(12, 260), "-vf", "crop=288:360:36:0,scale=480:600", "-t", "12", ...x264, "-c:a", "aac", at("my reaction.mp4")),
    run("-f", "lavfi", "-i", "sine=f=262:d=30", "-f", "lavfi", "-i", "sine=f=330:d=30", "-f", "lavfi", "-i", "sine=f=392:d=30", "-filter_complex", "amix=inputs=3,volume=0.6", at("calm guitar.mp3")),
  ]);
  plat.state.files.set("*", at("fetched-a.mp4")); for (const id of ["marked-7413", "ks", "ig"]) plat.state.files.set(`${id}.mp4`, at("fetched-b.mp4"));
  must((await studio("state")).ai && (await studio("state")).hears && (await studio("state")).speaks, "the fake Gemini is not connected");
});

await step("21 Home -> Repurpose; Sources: wrong key, right key, my accounts, my licensed library", async () => {
  await tab("home"); await win.click('[data-go="repurpose"]');
  await win.waitForSelector("#rsub-find.active");
  await win.evaluate(async base => { const s = await window.api.getSettings(); await window.api.setSettings({ studio: { ...s.studio, tikhubBase: `${base}/tikhub` } }); window.dispatchEvent(new Event("settings-saved")); }, plat.base);
  await sub("sources");
  await win.waitForSelector("#rTk");
  await until(() => document.querySelectorAll("#rsub-sources .conn").length >= 8);
  const test = async (id, ok) => { await win.click(`[data-src="${id}"] [data-act="test"]`); await until(([id, ok]) => document.querySelector(`[data-src="${id}"] .cst.${ok ? "ok" : "bad"}`)?.textContent.match(/^[✅⚠]/), [id, ok]); return win.textContent(`[data-src="${id}"] .cst`); };
  await win.fill("#rTk", "tk-bad");
  must(/key/i.test(await test("tikhub", false)), "a wrong TikHub key needs a clear text");
  await win.fill("#rTk", "tk-good");
  must(/4\.2/.test(await test("tikhub", true)), "TikHub test does not show the balance");
  await test("youtube", true); await test("bilibili", true);
  await win.fill("#rFeeds", `Forest stock library | ${plat.base}/feed.json`);
  await win.fill("#rAcc", "BambooZara"); await win.fill("#rPageName", "@BambooZara");
  await win.click('#rsub-sources .conns [data-act="ssave"]');
  await until(() => document.querySelector("#rAcc")?.value === "BambooZara" && document.querySelector('[data-src="feed"] .cst.ok'));
  const s = (await win.evaluate(() => window.api.getSettings())).studio;
  must(s.feeds.length === 1 && s.accounts[0] === "BambooZara" && s.handle === "@BambooZara" && s.hasTikhubKey && !JSON.stringify(s).includes("tk-good"), "sources were not saved, or the key is visible: " + JSON.stringify(s));
  await top(); await still("20f-repurpose-sources");
});

await step("22 Find: trending, filters, hot topics, words, links", async () => {
  await sub("find");
  await win.click("#rFind");
  await until(() => document.querySelectorAll("#rFound .vcard").length >= 7);
  await until(() => document.querySelectorAll("#rFound .vth img").length >= 6);
  await top(); await still("20a-repurpose-find");
  const all = await win.locator("#rFound .vcard").count();
  await win.click("#rsub-find .rmore > summary"); await win.fill('#rFilters [data-f="min_likes"]', "100000");
  await win.click("#rFind");
  await until(n => { const m = document.querySelectorAll("#rFound .vcard").length; return m && m < n; }, all);
  must(/did not pass your filters/.test(await win.textContent("#rNotes")), "the page does not say how many were filtered");
  await win.fill('#rFilters [data-f="min_likes"]', "");
  await win.click("#rHot"); await win.waitForSelector("#rTopics .chip");
  const n = await win.locator("#rTopics .chip").count(); must(n >= 5, `only ${n} hot topics`);
  await win.locator('#rTopics .chip[data-p="douyin"]').first().click();
  await until(() => document.querySelector("#rKw").value === "竹子做的房子" && /竹子做的房子/.test(document.querySelector("#rFound")?.textContent ?? ""));
  await win.fill("#rLinks", "8.94 复制打开抖音，看看【竹匠的作品】 https://www.douyin.com/video/7419990000000000001 :5pm\nhttps://www.tiktok.com/@maker/video/7399988877760001234\nhttps://example.org/no-video-here");
  await win.click("#rAddLinks");
  await until(() => /2 videos/.test(document.querySelector("#rNotes").textContent));
  must((await win.inputValue("#rLinks")) === "", "the links should be gone after they were added");
});

await step("23 Own video: one question, then Make clips with a live preview", async () => {
  await stubDialog([at("Zara interview, day 40.mp4")]);
  await win.click("#rDrop");
  await win.waitForSelector("#rsub-make.active .pk1.on");
  const v = (await studio("queue", { platform: "upload" })).items[0];
  must(v.rights_status === "owned" && v.title === "Zara interview, day 40" && v.orientation === "landscape", "upload: " + JSON.stringify(v));
  await win.selectOption('[data-o="language"]', "km"); await win.waitForSelector(".phone .pcap"); must(/អត្ថបទ/.test(await win.textContent(".phone .pcap")), "Khmer sample is missing");
  await win.click('[data-tpl="commentary"]'); await until(() => document.querySelector('[data-o="narration"]').value === "ai");
  must(/Khmer AI voice/.test(await win.textContent("#rsub-make")), "no advice for the Khmer voice");
  await win.selectOption('[data-o="language"]', "en");
  await stubDialog([at("my reaction.mp4")]); await win.click("#rsub-make .rmore > summary"); await win.click('[data-act="pip"]'); await win.waitForSelector(".phone .ppip.tr");
  await stubDialog([at("calm guitar.mp3")]); await win.click('[data-act="music"]'); await win.waitForSelector('[data-o="music_volume"]');
  await win.fill('[data-o="min_sec"]', "7"); await win.fill('[data-o="max_sec"]', "10"); await win.locator('[data-o="max_sec"]').blur();
  await until(() => /7 to 10 s each/.test(document.querySelector(".rside").textContent));
  await top(); await still("20c-repurpose-make");
  await win.click('[data-act="go"]');
  await win.waitForSelector("#rsub-jobs.active .jobc[open] .prog");
  must(await win.textContent("#rRun") === "1" && await win.textContent("#rNav") === "1", "the menu does not show the running job");
});

let job1 = null;
await step("24 Jobs: progress, three clips that do not overlap, checklist chips", async () => {
  await until(() => document.querySelector(".ccard .prog.mini"), null, 120_000);
  job1 = await jobDone((await newestJob()).job_id);
  must(job1.status === "completed", "job: " + JSON.stringify(job1.items[0].error));
  const c = job1.items[0].clips.toSorted((a, b) => a.start_sec - b.start_sec);
  must(c.length === 3 && c.every((x, i) => !i || x.start_sec >= c[i - 1].end_sec) && c.every(x => x.duration_sec > 6.5 && x.duration_sec < 10.6), "clips: " + JSON.stringify(c.map(x => [x.start_sec, x.end_sec, x.duration_sec])));
  must(c.every(x => x.layout === "track" && x.hook_title && x.narration_text && x.captions.length && x.disclosure.ai_voice), "layout, texts or voice: " + JSON.stringify(c.map(x => [x.layout, x.layout_reason, x.hook_title, x.narration_text, x.captions.length, x.disclosure])));
  await until(() => document.querySelectorAll(".ccard .cth img").length === 3 && !document.querySelector(".ccard .prog"));
  await top(); await still("20d-repurpose-jobs");
});

await step("25 Check rights: nothing without a proof; creator said yes; my own account; skip; several at once", async () => {
  await sub("rights");
  await until(() => document.querySelectorAll("#rList .vcard").length >= 8);
  await top(); await still("20b-repurpose-rights");
  const refused = await win.evaluate(() => window.api.studio.download(["douyin_7411"]).then(() => "", e => e.message)); must(/rights/i.test(refused), "download without rights: " + refused);
  await win.fill("#rQ", "桥"); await until(() => document.querySelectorAll("#rList .vcard").length === 1);
  await win.click('#rList [data-act="rights"]'); await win.waitForSelector(".modal.rights");
  await win.click("#rkSave"); await until(() => /Choose one of the four/.test(document.querySelector("#rkErr").textContent));
  await win.click('.kind:has([value="owned"])'); must(/Is that your own account/.test(await win.textContent("#rkMore")), "no question about the account");
  await win.click('.kind:has([value="approved"])'); await win.click("#rkSave"); await until(() => /Tick the box/.test(document.querySelector("#rkErr").textContent));
  await win.check("#rkOk"); await win.click("#rkSave"); await until(() => /Write the proof/.test(document.querySelector("#rkErr").textContent));
  await win.fill("#rkProof", "DM on Douyin, 20 Dec 2026: \"yes, you can edit it\""); await win.fill("#rkEnd", "2027-12-31");
  await still("20b2-repurpose-rights-dialog");
  await win.click("#rkSave"); await win.waitForSelector(".modal.rights", { state: "detached" });
  await win.fill("#rQ", ""); await until(() => document.querySelectorAll("#rList .vcard").length >= 7);
  // several at once
  for (const id of ["douyin_7411", "kuaishou_3xabc99"]) await win.check(`[data-mark="${id}"]`);
  must(/2 selected/.test(await win.textContent("#rBulk")), "bulk line");
  await win.click('[data-act="mrights"]'); await win.click('.kind:has([value="licensed"])'); await win.fill("#rkProof", "Contract 2026-114"); await win.check("#rkOk"); await win.click("#rkSave");
  await win.waitForSelector(".modal.rights", { state: "detached" });
  await win.locator('#rList [data-act="skip"]').first().click();
  await win.click('#rChips [data-filter="ready"]'); await until(() => document.querySelectorAll("#rList .vcard").length === 4);
});

let job2 = null;
await step("26 Several downloads at once, then clips from each of them", async () => {
  plat.state.slow = 120;
  for (const id of ["douyin_7411", "douyin_7413", "kuaishou_3xabc99"]) await win.check(`[data-mark="${id}"]`);
  await win.click('[data-act="mdown"]');
  await win.waitForSelector("#rsub-jobs.active .jobc[open] .prog");
  await until(() => [...document.querySelectorAll(".jobc[open] .prog span")].some(x => /Downloading · [1-9]/.test(x.textContent)));
  await still("20d2-repurpose-downloads");
  plat.state.slow = 0;
  const d = await jobDone((await newestJob()).job_id);
  must(d.type === "batch_download" && d.status === "completed" && d.items.every(i => i.source_file && i.metadata_file), "downloads: " + JSON.stringify(d.items.map(i => [i.status, i.error, i.source_file])));
  await until(() => document.querySelectorAll('.jobc[open] [data-act="make"]').length === 3);
  await win.locator('.jobc[open] [data-act="make"]').first().click();
  await win.waitForSelector("#rsub-make.active .pk1.on");
  await win.locator('.pk1:not(.on)').first().click(); must(await win.locator(".pk1.on").count() === 2, "two videos should be chosen");
  await win.click('[data-tpl="remix"]'); await win.selectOption('[data-o="narration"]', "none"); await win.fill('[data-o="count"]', "2"); await win.locator('[data-o="count"]').blur();
  await until(() => /2 videos × up to 2 clips/.test(document.querySelector(".rside").textContent));
  ai.state.chinese = true;
  await win.click('[data-act="go"]');
  await win.waitForSelector("#rsub-jobs.active");
  job2 = await jobDone((await newestJob()).job_id);
  must(job2.status === "completed" && job2.items.every(i => i.clips.length >= 1), "job 2: " + JSON.stringify(job2.items.map(i => [i.status, i.error, i.notes])));
  const c = job2.items.find(i => i.platform !== "upload").clips[0];
  must(/^[A-Z]/.test(c.captions[0]?.text ?? "") && c.attribution, "Chinese speech should get English captions and a credit line: " + JSON.stringify([c.captions.slice(0, 2), c.attribution]));
});
await end("Repurpose test");
