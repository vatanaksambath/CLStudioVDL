// Click-through test of the Repurpose tab in the real app, part 2: the clip window (cut, picture, texts, captions, own voice), the export,
// Review & Post, the Video Editor, Auto-fetch, the local API, stop and retry, a broken file, and closing the app in the middle of a job.
// Part 1 is test/ui-studio.mjs. The parts do not need each other and can run at the same time.
// Run: npm run build && node test/ui-studio-clips.mjs [screenshotDir]
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { must, studioTest } from "./studio-kit.mjs";
import { SLOW } from "./ui-kit.mjs";

const { win, step, tab, cutOff, stubDialog, clipboard, end, restart, sub, studio, top, still, until, jobDone, newestJob, media, plat, ai, at, run, tmp } = await studioTest(process.argv[2] ?? "test-results/ui-studio-clips");
let talk = "", raft = "", job = "", first = "";
const clips = async () => (await studio("job", job)).items.flatMap(i => i.clips), clip = async (n = 0) => (await clips())[n];
/** Waits until the saved clip is as expected; changes are saved in the background. */
const saved = async (what, ok, n = 0) => { let c; for (const late = Date.now() + 8000 * SLOW; Date.now() < late; await win.waitForTimeout(100)) { c = await clip(n); if (ok(c)) return c; } throw new Error(`${what}: ${JSON.stringify({ ...c, checks: undefined })}`); };
const type = async (sel, v) => { await win.fill(sel, v); await win.press(sel, "Tab"); };
const bar = () => win.locator("#cwBar").innerText();
/** An error that this test causes on purpose: it must be shown, and is then forgotten. */
const expected = async re => { await until(r => (window.__uiErrors ?? []).some(x => new RegExp(r, "i").test(x)), re.source); await win.evaluate(() => { window.__uiErrors.length = 0; document.querySelectorAll(".toast").forEach(t => t.remove()); }); };
const freePort = () => new Promise(ok => { const s = http.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });

await step("30 Three clips of my own video", async () => {
  await media();
  const up = await studio("upload", [at("Zara interview, day 40.mp4"), at("River raft.mp4")]);
  must(up.added.length === 2 && !up.errors.length, JSON.stringify(up.errors));
  [talk, raft] = up.added.map(v => v.id);
  const r = await studio("rights", [talk, raft], { status: "owned", confirm: true });
  must(r.done.length === 2, "rights: " + JSON.stringify(r.errors));
  await win.evaluate(async base => { const s = await window.api.getSettings(); await window.api.setKey("tikhub", "tk-good"); await window.api.setSettings({ studio: { ...s.studio, tikhubBase: `${base}/tikhub` } }); window.dispatchEvent(new Event("settings-saved")); }, plat.base);
  job = (await studio("repurpose", [talk], { count: 3, length: "smart", min_sec: 7, max_sec: 9, template: "light", language: "en", presets: ["tiktok_9_16", "instagram_reels_9_16"] })).job_id;
  const j = await jobDone(job);
  must(j.status === "completed" && j.items[0].clips.length === 3 && j.items[0].clips.every(c => c.outputs.length === 2 && c.checks.length > 8), "job: " + JSON.stringify([j.status, j.items[0].error, j.items[0].notes]));
  first = j.items[0].clips[0].clip_id;
});

await step("31 Clip window: checklist, what the apps cover, post text, next clip", async () => {
  await tab("repurpose"); await sub("jobs");
  await until(() => document.querySelectorAll(".ccard .cth img").length === 3);
  await win.locator('.ccard [data-act="clip"]').first().click();
  await win.waitForSelector("#cwTitle");
  must(/Clip 1 of 3/.test(await win.textContent("#cwNo")), "number of the clip");
  await until(() => document.querySelector("#cwVideo")?.readyState >= 2);
  const a = await win.getAttribute("#cwVideo", "src");
  await win.click('#cwPhone [data-file="1"]'); await until(x => document.querySelector("#cwVideo").getAttribute("src") !== x, a);
  must(await win.locator(".modal .safes i").first().isHidden(), "the cover areas are shown before anybody asks");
  await win.check("#cwSafe"); must(await win.locator(".modal .safes i").first().isVisible(), "the cover areas are missing");
  await until(() => document.querySelector("#cwVideo")?.readyState >= 2);
  await still("20g-clip-checklist");
  await win.check("#cwSeen"); await saved("watched", c => c.reviewed && c.checks.find(k => k.id === "watched").level === "ok");
  await win.click('#cwBody [data-c="copypost"]');
  const c = await clip(); await until(() => { const b = document.querySelector('#cwBody [data-c="copypost"]'); return !/Copy/.test(b.textContent) && b.querySelector("svg"); });
  must((await clipboard()).includes(c.caption_draft) && (await clipboard()).includes(c.hashtags[0]), "post text: " + await clipboard());
  await win.click('[data-c="next"]'); await until(() => /Clip 2 of 3/.test(document.querySelector("#cwNo").textContent));
  await win.click('[data-c="prev"]'); await win.click('[data-c="prev"]'); await until(() => /Clip 3 of 3/.test(document.querySelector("#cwNo").textContent));
  await win.click('[data-c="next"]'); await until(() => /Clip 1 of 3/.test(document.querySelector("#cwNo").textContent));
  must(!(await bar()), "nothing was changed, so nothing has to be made again: " + await bar());
});

await step("32 Cut and picture: times, sliders, this moment, layout, moving the picture by hand", async () => {
  await win.click('#cwTabs [data-page="cut"]');
  await until(() => document.querySelector("#cwSrc")?.readyState >= 2);
  const was = await clip();
  await type("#cwAt", "0:01.5"); let c = await saved("start by typing", x => Math.abs(x.start_sec - 1.5) < 0.01);
  must(c.needs_render && !c.reviewed, "a new cut needs a new video and a new look"); must(/Make again/.test(await bar()), "no hint to make it again");
  await win.focus("#cwB"); for (let i = 0; i < 5; i++) await win.keyboard.press("ArrowRight");
  c = await saved("end by slider", x => Math.abs(x.end_sec - (Math.round(was.end_sec * 10) / 10 + 0.5)) < 0.11);
  await type("#cwAt", "nonsense"); must((await win.inputValue("#cwAt")) === "0:01.5", "a wrong time must go back to the old one");
  await win.locator(".tbar").click({ position: { x: 60, y: 8 } }); await win.waitForTimeout(300);
  const now = await win.evaluate(() => document.querySelector("#cwSrc").currentTime);
  await win.click('[data-c="seta"]'); await saved("start here", x => Math.abs(x.start_sec - now) < 0.11);
  await type("#cwAt", "0:02.0"); await type("#cwBt", "0:10.0"); await saved("both ends", x => Math.abs(x.start_sec - 2) < 0.01 && Math.abs(x.end_sec - 10) < 0.01);
  await win.click('[data-c="part"]'); await until(() => document.querySelector("#cwSrc").currentTime > 2.3); await win.click('[data-c="srcplay"]');
  await win.selectOption("#cwLay", "fill"); await saved("layout", x => x.layout === "fill" && x.layout_reason === "Chosen by you.");
  await win.selectOption("#cwLay", "center"); await saved("layout", x => x.layout === "center");
  await win.waitForSelector("#cwMove:not([hidden])"); await win.click('[data-f="hand"]'); await saved("by hand", x => x.focus !== null);
  const b = await win.locator("#cwWin").boundingBox(); await win.mouse.move(b.x + b.width / 2, b.y + 60); await win.mouse.down(); await win.mouse.move(b.x + b.width / 2 - 90, b.y + 70, { steps: 6 }); await win.mouse.up();
  c = await saved("moved by hand", x => x.focus < 0.45);
  const d = await win.locator("#cwWin").boundingBox(); must(b.x - d.x > 60, `the frame did not follow the mouse: ${b.x} -> ${d.x}`);
  await win.click('[data-c="seta"]', { trial: true });
  await still("20h-clip-cut");
});

await step("33 Texts and captions: every field, times, a new caption, one removed", async () => {
  await win.click('#cwTabs [data-page="texts"]');
  await type('[data-k="hook_title"]', "One knife, 40 days, one house"); await saved("hook", c => c.hook_title === "One knife, 40 days, one house");
  await until(() => /One knife, 40 days/.test(document.querySelector("#cwTitle").textContent));
  await type('[data-k="hashtags"]', "bamboo #diy, jungle"); await saved("hashtags", c => c.hashtags.join(" ") === "#bamboo #diy #jungle");
  await until(() => document.querySelector('[data-k="hashtags"]').value === "#bamboo #diy #jungle");
  await type('[data-k="caption_draft"]', "Day 40 in the jungle.\nWould you live here?"); await saved("post text", c => c.caption_draft === "Day 40 in the jungle.\nWould you live here?");
  const before = await clip(), n = before.captions.length; must(n >= 3, `only ${n} captions`);
  await type('[data-k="c0t"]', "I wanted to hear the rain"); await saved("caption", c => c.captions[0].text === "I wanted to hear the rain" && c.captions.length === n);
  await type('[data-k="c1e"]', "x"); must((await win.inputValue('[data-k="c1e"]')) !== "x", "a wrong time stays in the field");
  await win.locator('[data-c="capdel"]').last().click(); await saved("caption removed", c => c.captions.length === n - 1);
  await win.evaluate(() => { document.querySelector("#cwVideo").currentTime = 0; });
  await win.locator('[data-c="capdel"]').first().click(); await saved("caption removed", c => c.captions.length === n - 2);
  await win.click('[data-c="capadd"]'); await until(() => document.activeElement?.value === "New caption");
  await win.keyboard.type("Listen to the rain"); await win.keyboard.press("Tab"); await saved("caption added", c => c.captions.length === n - 1 && c.captions[0].text === "Listen to the rain");
  await still("20i-clip-texts");
});

await step("34 My own voice from the microphone, then the new video", async () => {
  await win.click('#cwTabs [data-page="voice"]');
  await win.click('[data-c="rec"]'); await until(() => /0:0[1-9]\.\d \//.test(document.querySelector("#cwCount")?.textContent ?? ""));
  await until(() => parseFloat(document.querySelector(".recbox .lvl i").style.width) > 5);
  await win.waitForTimeout(1200); await still("20k-clip-voice");
  await win.click('[data-c="recstop"]'); await win.waitForSelector("#cwRec audio");
  let c = await saved("recording", x => !!x.narration_file); must(fs.statSync(c.narration_file).size > 3000, "the recording is empty");
  const old = c.outputs.map(o => o.file);
  await win.click('#cwBar [data-c="again"]'); await win.waitForSelector("#cwProg", { state: "attached" });
  await until(() => /Making the clip/.test(document.querySelector("#cwBar").textContent)); must(await win.locator("#cwBody[inert]").count() === 1, "fields must wait while the clip is made");
  await until(() => document.querySelector("#cwVideo") && !document.querySelector("#cwBar").textContent, null, 90_000);
  c = await clip();
  must(!c.needs_render && c.status === "ready" && c.outputs.length === 2 && c.outputs.every(o => fs.statSync(o.file).size > 50_000) && Math.abs(c.duration_sec - 8) < 0.4, "new video: " + JSON.stringify([c.duration_sec, c.outputs, c.error]));
  must(!c.disclosure.ai_voice && c.checks.find(k => k.id === "value").level === "ok", "own voice: " + JSON.stringify([c.disclosure, c.checks.find(k => k.id === "value")]));
  must(old.every(f => !c.outputs.some(o => o.file === f)), "the new version must have a new file name, or the player shows the old one");
  await until(() => document.querySelector("#cwVideo")?.readyState >= 2);
  await win.click('#cwTabs [data-page="check"]'); await win.evaluate(() => { document.querySelector("#cwVideo").currentTime = 1.4; }); await win.waitForTimeout(400); await still("20l-clip-new-version");
});

await step("35 A clip that cannot be made says why, and works after the problem is solved", async () => {
  await win.click('[data-c="next"]'); await win.click('#cwTabs [data-page="texts"]');
  await type('[data-k="hook_title"]', "This knot holds 200 kilos!"); await saved("hook", c => c.needs_render, 1);
  const file = (await studio("videos", [talk]))[0].file; fs.renameSync(file, file + ".away");
  await win.click('#cwBar [data-c="again"]');
  await until(() => /Make again/.test(document.querySelector("#cwBar").textContent) && document.querySelector("#cwBar .bad"), null, 30_000);
  const why = await bar(); must(/not on the disk any more/.test(why) && !/ENOENT|ffmpeg/i.test(why), "why: " + why);
  await expected(/clip/);
  fs.renameSync(file + ".away", file);
  await win.click('#cwBar [data-c="again"]'); await until(() => document.querySelector("#cwVideo") && !document.querySelector("#cwBar").textContent, null, 90_000);
  await win.click('[data-c="close"]'); await win.waitForSelector("#cwTitle", { state: "detached" });
});

await step("36 Export: checklist of all clips, ZIP; Review & Post; Video Editor", async () => {
  await win.click('[data-act="jzip"]'); await win.waitForSelector(".modal.export .ex");
  await still("20m-export");
  await win.check("#exSeen"); await until(() => document.querySelector("#exSeen")?.checked && !document.querySelector("#exSeen").disabled);
  must((await clips()).every(c => c.reviewed), "all clips should be marked as watched");
  await win.click('[data-x="zip"]'); await win.waitForSelector("#exDone .good", { timeout: 60_000 });
  const zip = path.join((await studio("state")).root, "exports", `${job}.zip`); must(fs.statSync(zip).size > 300_000, "the ZIP is too small");
  const names = fs.readFileSync(zip).toString("latin1"); for (const n of ["manifest.json", "manifest.csv", ".mp4", ".srt", ".txt"]) must(names.includes(n), `${n} is not in the ZIP`);
  await win.locator('.modal.export [data-x="close"]').first().click();
  await win.locator('.ccard [data-act="review"]').first().click(); await until(() => [...document.querySelectorAll(".toast")].some(t => /waits in Review/.test(t.textContent)));
  const posts = await win.evaluate(() => window.api.posts.list()); must(posts.length === 1 && posts[0].status !== "posted" && /Day 40 in the jungle/.test(posts[0].caption), "Review & Post: " + JSON.stringify(posts));
  await tab("review"); await until(() => /Day 40 in the jungle/.test(document.querySelector("#tab-review").innerText + [...document.querySelectorAll("#tab-review textarea, #tab-review input")].map(x => x.value).join(" ")));
  await tab("repurpose"); await win.locator('.ccard [data-act="editor"]').nth(1).click();
  await win.waitForSelector("#tab-edit.active", { timeout: 30_000 }); await until(() => document.querySelectorAll("#eTrackV [data-clip]").length === 1);
  await tab("repurpose");
});

await step("36b These two clips are made again: the files that wait in Review and in the Video Editor stay, and Review says that there is a newer one", async () => {
  const [post] = await win.evaluate(() => window.api.posts.list()), used = await win.evaluate(async () => (await window.api.editor.get((await window.api.editor.list())[0].id)).media[0].path), before = await clips();
  for (const c of before.slice(0, 2)) { await studio("patchClip", c.clip_id, { layout: "blur" }); await studio("renderClip", c.clip_id); }
  const now = await clips(), files = c => c.outputs.map(o => o.file);
  must(files(before[0]).includes(post.video) && files(before[1]).includes(used), "these are not the clips that were sent");
  must(![...files(now[0]), ...files(now[1])].some(f => f === post.video || f === used) && [...files(now[0]), ...files(now[1]), post.video, used].every(f => fs.existsSync(f)), "a video that is still needed is gone: " + JSON.stringify([post.video, used, now.slice(0, 2).map(files)]));
  must([...files(before[0]), ...files(before[1])].filter(f => f !== post.video && f !== used).every(f => !fs.existsSync(f)), "old files that nobody needs are still there");
  await tab("review"); await win.locator('.post [data-act="check"]').first().click(); await until(() => /Older version/.test(document.querySelector("#rvList").textContent));
  await tab("repurpose");
});

await step("36c A phone video (HEVC) as the source, on a PC that cannot show it: a small copy for the players, clips from the original", async () => {
  const phone = at("IMG_1234.MOV"), shown = sel => until(sel => { const v = document.querySelector(sel); return v?.videoWidth > 0 && v.readyState >= 2 && !v.nextElementSibling?.matches(".pvnote"); }, sel, 60_000);
  await run("-t", "9", "-i", at("Zara interview, day 40.mp4"), "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=error", "-tag:v", "hvc1", "-pix_fmt", "yuv420p", "-c:a", "aac", phone);
  const [v] = (await studio("upload", [phone])).added; must((await studio("rights", [v.id], { status: "owned", confirm: true })).done.length === 1, "rights");
  await sub("rights"); await win.click('#rChips [data-filter="ready"]'); await win.locator(`[data-act="watch"][data-id="${v.id}"]`).first().click(); await win.waitForSelector(".modal.player video");
  await until(() => /cannot show HEVC videos here/.test(document.querySelector(".modal.player .pvnote")?.textContent ?? "")); await shown(".modal.player video"); await win.keyboard.press("Escape"); await win.waitForSelector(".modal.player", { state: "detached" });
  const id = (await studio("repurpose", [v.id], { count: 1, length: "smart", min_sec: 5, max_sec: 6, template: "light", presets: ["all_9_16"] })).job_id, j = await jobDone(id);
  must(j.status === "completed" && j.items[0].clips.length === 1, "job: " + JSON.stringify([j.status, j.items[0].error]));
  await sub("jobs"); await win.locator(`.ccard[data-clip="${j.items[0].clips[0].clip_id}"] [data-act="clip"]`).first().click(); await win.waitForSelector("#cwTitle");
  await win.click('#cwTabs [data-page="cut"]'); await shown("#cwSrc");
  await win.click('[data-f="hand"]'); await win.waitForSelector("#cwWin:not([hidden])"); const box = await win.locator("#cwWin").boundingBox(); must(box && box.width > 20 && box.height > 100, "the frame on the source video is missing: " + JSON.stringify(box));
  await win.locator(".tbar").click({ position: { x: 60, y: 8 } }); await until(() => document.querySelector("#cwSrc").currentTime > 0.3);
  await win.click('[data-c="close"]'); await win.waitForSelector("#cwTitle", { state: "detached" });
});

await step("37 Auto-fetch: new, wrong input, run now, change, off, delete", async () => {
  await sub("auto"); await win.waitForSelector("#rsub-auto .empty");
  await win.locator('#rsub-auto [data-act="wnew"]').first().click(); await win.waitForSelector("#wSave");
  await win.click("#wSave"); await until(() => document.querySelector("#wErr").textContent.length > 8);
  await win.fill("#wName", "Bamboo from China"); await win.fill("#wKw", "竹子");
  await win.click('[data-pl="douyin"]'); await win.click('[data-pl="youtube"]'); must(/TikHub is paid: this search asks TikHub about 4 times a day/.test(await win.textContent("#wCost")), "cost: " + await win.textContent("#wCost"));
  await win.click(".modal.watch .rmore > summary"); await win.fill('#wF [data-f="min_likes"]', "1000");
  must(!(await win.textContent("#wErr")), "the old error is still shown after the change");
  await still("20e2-autofetch-dialog");
  await win.click("#wSave"); await win.waitForSelector("#rsub-auto .wcard");
  must(/Every 6 hours/.test(await win.textContent(".wcard")) && /next:/.test(await win.textContent(".wcard")), "card: " + await win.textContent(".wcard"));
  const todo = (await studio("state")).counts.unverified;
  await win.click('[data-act="wrun"]'); await until(() => /last:/.test(document.querySelector(".wcard").textContent));
  must((await studio("state")).counts.unverified > todo, "the search should add videos to check");
  await win.click('[data-act="wedit"]'); must((await win.inputValue('#wF [data-f="min_likes"]')) === "1000" && (await win.inputValue("#wKw")) === "竹子", "the old values are missing in the window");
  await win.selectOption("#wEvery", "day"); await win.fill("#wTime", "07:20"); await win.click("#wSave"); await until(() => /Every day at 07:20/.test(document.querySelector(".wcard").textContent));
  await top(); await still("20e-autofetch");
  await win.uncheck("[data-won]"); await until(() => !/next:/.test(document.querySelector(".wcard").textContent)); must(!(await studio("state")).watches[0].enabled, "still on");
  await win.click('[data-act="wdel"]'); await win.waitForSelector("#rsub-auto .empty");
});

await step("38 Local API: only with the key, only with confirmed rights; download, clips, ZIP; off", async () => {
  await sub("sources"); await win.waitForSelector("#rApi");
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  await win.fill("#rPort", String(port)); await win.check("#rApi"); await until(() => /Running/.test(document.querySelector("#rsub-sources").textContent));
  await win.locator('[data-act="apikey"]').scrollIntoViewIfNeeded(); await still("20n-local-api");
  await win.click('[data-act="apikey"]'); await until(() => true); let key = ""; for (let i = 0; i < 30 && !/^cls_/.test(key); i++) { await win.waitForTimeout(100); key = await clipboard(); }
  must(/^cls_[\w-]{30,}$/.test(key), "the key was not copied");
  const call = async (method, p, body, k = key) => { const r = await fetch(base + p, { method, headers: { ...(k ? { Authorization: `Bearer ${k}` } : {}), "Content-Type": "application/json" }, body: body && JSON.stringify(body) }); return { status: r.status, type: r.headers.get("content-type"), body: /json/.test(r.headers.get("content-type") ?? "") ? await r.json() : Buffer.from(await r.arrayBuffer()) }; };
  must((await call("GET", "/api/jobs", undefined, "")).status === 401 && (await call("GET", "/api/jobs", undefined, "cls_wrong")).status === 401, "works without the right key");
  must((await call("GET", "/api")).body.app === "CLStudioVDL", "no answer");
  const found = await call("POST", "/api/discovery/fetch", { url: "https://www.douyin.com/video/7419990000000000001" }); must(found.status === 200 && found.body.items[0].id === "douyin_7419990000000000001", "fetch: " + JSON.stringify(found.body).slice(0, 300));
  const id = found.body.items[0].id, no = await call("POST", "/api/downloads", { source_id: id, auto_repurpose: true, preset: "tiktok_9_16" });
  must(no.status === 403 && no.body.error.code === "rights_not_confirmed", "a download without rights: " + JSON.stringify(no));
  must((await studio("rights", [id], { status: "approved", proof: "DM, 20 Dec 2026", confirm: true })).done.length === 1, "rights");
  const yes = await call("POST", "/api/downloads", { source_id: id, auto_repurpose: true, preset: "tiktok_9_16", options: { count: 1, length: "smart", min_sec: 5, max_sec: 7 } });
  must(yes.status === 202 && /^job_/.test(yes.body.job_id) && yes.body.type === "download_and_repurpose", "start: " + JSON.stringify(yes.body).slice(0, 300));
  let j; for (let i = 0; i < 400; i++) { j = (await call("GET", `/api/jobs/${yes.body.job_id}`)).body; if (!["queued", "processing"].includes(j.status)) break; await win.waitForTimeout(250); }
  const it = j.items[0], c = it.clips[0];
  must(j.status === "completed" && j.summary.completed === 1 && it.stage === "ready_to_export" && it.progress_pct === 100 && it.error === null && /^storage\/douyin\/\d{4}-\d\d-\d\d\/7419990000000000001\.mp4$/.test(it.source_file) && /\.json$/.test(it.metadata_file), "job: " + JSON.stringify(j).slice(0, 900));
  must(c.aspect_ratio === "9:16" && c.resolution === "1080x1920" && c.hook_title && c.caption_draft && c.hashtags.every(h => h[0] === "#") && Math.abs(c.end_sec - c.start_sec - c.duration_sec) < 0.6, "clip: " + JSON.stringify(c).slice(0, 700));
  const file = await call("GET", c.output_url); must(file.status === 200 && file.type === "video/mp4" && file.body.length > 50_000, `file: ${file.status} ${file.type}`);
  const zip = await call("GET", `/api/exports/${j.job_id}/zip`); must(zip.status === 200 && zip.body.subarray(0, 2).toString() === "PK", `zip: ${zip.status} ${JSON.stringify(zip.body).slice(0, 300)}`);
  await win.uncheck("#rApi"); await until(() => !/Running/.test(document.querySelector("#rsub-sources").textContent));
  must(await fetch(`${base}/api`).then(() => false, () => true), "the API still answers after it was switched off");
});

await step("39 Stop and retry a download; a broken file gets the right button", async () => {
  await win.evaluate(() => window.api.studio.links("https://www.douyin.com/video/7420000000000000002\nhttps://www.douyin.com/video/7420000000000000004"));
  const ids = ["douyin_7420000000000000002", "douyin_7420000000000000004"];
  await studio("rights", ids, { status: "approved", proof: "DM, 21 Dec 2026", confirm: true });
  plat.state.slow = 400; await sub("jobs");
  await studio("download", [ids[0]]); await until(() => /Downloading · [1-9]/.test(document.querySelector(".jobc[open] .prog span, .jobc .prog span")?.textContent ?? ""));
  await win.locator('[data-act="jstop"]').first().click(); await win.waitForSelector('[data-act="jretry"]'); plat.state.slow = 0;
  const j = await newestJob(); must(j.status === "cancelled" && j.items[0].status === "cancelled", "stop: " + JSON.stringify(j.items[0]));
  await win.locator('[data-act="jretry"]').first().click(); const d = await jobDone(j.job_id); must(d.status === "completed" && d.items[0].source_file, "retry: " + JSON.stringify(d.items[0].error));
  const bad = at("bad.mp4"); fs.writeFileSync(bad, Buffer.alloc(9000, 7)); const good = plat.state.files.get("*"); plat.state.files.set("*", bad);
  const b = await jobDone((await studio("download", [ids[1]])).job_id); plat.state.files.set("*", good);
  must(b.status === "failed" && b.items[0].error.code === "corrupt_file", "broken file: " + JSON.stringify(b.items[0].error));
  await win.waitForSelector('[data-act="attachjob"]'); await still("20o-broken-file");
  await stubDialog([at("fetched-b.mp4")]); await win.click('[data-act="attachjob"]');
  const e = await jobDone(b.job_id).then(() => win.waitForTimeout(600)).then(() => jobDone(b.job_id)); must(e.status === "completed", "after Attach file: " + JSON.stringify(e.items[0].error));
});

await step("40 Light colours and a small window: nothing is cut off", async () => {
  await win.setViewportSize({ width: 980, height: 640 });
  await win.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  const small = path.resolve("test-results/small"); fs.mkdirSync(small, { recursive: true });          // to look at; not for the guide
  for (const s of ["find", "rights", "make", "jobs", "auto", "sources"]) {
    await sub(s); await win.waitForTimeout(300);
    const wide = await win.evaluate(() => { const m = document.querySelector("main"), w = m.getBoundingClientRect().right; return { m: m.scrollWidth - m.clientWidth, out: [...document.querySelectorAll("#tab-repurpose .sub.active *")].filter(x => x.offsetParent && x.getBoundingClientRect().right > w + 1 && !x.closest("table, .chips")).slice(0, 4).map(x => x.outerHTML.slice(0, 120)) }; });
    must(wide.m <= 1 && !wide.out.length, `${s} is too wide: ${JSON.stringify(wide)}`);
    const cut = await cutOff(); must(!cut.length, `${s}: ${cut.join("; ")}`);
    await top(); await win.waitForTimeout(150); await win.screenshot({ path: path.join(small, `${s}.png`) });
  }
  await win.setViewportSize({ width: 1600, height: 1000 }); await win.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
});

let cut = "";
await step("41 The app is closed while clips are being made", async () => {
  cut = (await studio("repurpose", [raft], { count: 3, length: "smart", min_sec: 5, max_sec: 6, presets: ["all_9_16"] })).job_id;
  for (let i = 0; ; i++) { const c = (await studio("job", cut)).items[0].clips; if (c.some(x => x.status === "ready") && c.some(x => x.status === "rendering")) break; if (i > 600) throw new Error("no clip was made"); await win.waitForTimeout(100); }
});
await restart();
await step("42 After the start everything is still there; Retry makes only the missing clips", async () => {
  await tab("repurpose"); await sub("jobs");
  const j = await studio("job", cut), done = j.items[0].clips.filter(c => c.status === "ready").map(c => [c.clip_id, fs.statSync(c.outputs[0].file).mtimeMs]);
  must(!["queued", "processing"].includes(j.status) && done.length >= 1 && done.length < 3, "after the start: " + JSON.stringify([j.status, j.items[0].status, j.items[0].stage, done.length]));
  await win.locator(`[data-act="jretry"][data-id="${cut}"]`).click();
  const e = await jobDone(cut); must(e.status === "completed" && e.items[0].clips.length === 3 && e.items[0].clips.every(c => c.status === "ready"), "retry: " + JSON.stringify([e.status, e.items[0].error]));
  must(done.every(([id, t]) => fs.statSync(e.items[0].clips.find(c => c.clip_id === id).outputs[0].file).mtimeMs === t), "a finished clip was made a second time");
  must((await studio("job", job)).items[0].clips[0].hook_title === "One knife, 40 days, one house", "older clips lost their changes");
  must(!fs.readdirSync(tmp).some(f => /\.part$/.test(f)), "left-over files");
});
await end("Repurpose test, part 2");
