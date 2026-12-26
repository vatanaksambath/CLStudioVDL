// Click-through test of the Repurpose tab in the real app, part 1: sources, finding videos, clips, jobs, rights, several downloads at once.
// Part 2 (test/ui-studio-clips.mjs) has the clip window, the export, Auto-fetch and the local API. The parts can run at the same time.
// All platforms and the AI are local stand-ins (test/fixtures), so no key, no account and no money is used.
// Run: npm run build && node test/ui-studio.mjs [screenshotDir]
import { must, studioTest } from "./studio-kit.mjs";

const { win, step, tab, stubDialog, end, sub, studio, top, still, until, jobDone, newestJob, media, plat, ai, at } = await studioTest(process.argv[2] ?? "test-results/ui-studio");

await step("20 Test videos and preview pictures", media);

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
  await win.selectOption("#rMode", "trending"); await win.selectOption("#rPlat", "all");
  await win.click("#rFind");
  await until(() => document.querySelectorAll("#rFound .vcard").length >= 7);
  await until(() => document.querySelectorAll("#rFound .vth img").length >= 6);
  await top(); await still("20a3-repurpose-find-all");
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

await step("27 Public videos without a login: found, one click, the real file, clips; what gives no file is an idea", async () => {
  await tab("repurpose"); await sub("find");
  // this is what a new user sees: public videos, words, no key
  await win.selectOption("#rPlat", "free"); await win.selectOption("#rMode", "keyword"); await win.fill("#rKw", "bamboo");
  must(/No login/.test(await win.textContent("#rConn")) && /^Public videos: free to use, no login/.test(await win.textContent("#rPlat option")), "public videos are not offered first");
  await win.click("#rFind");
  await until(() => document.querySelectorAll("#rFound .vcard").length === 5 && document.querySelectorAll("#rFound .vth img").length === 5);
  must(await win.locator('#rFound [data-act="use"]').count() === 5 && /Free to use: CC BY-SA 4\.0/.test(await win.textContent('[data-v="commons_101"]')), "the cards do not say that the videos are free to use");
  await top(); await still("20a-repurpose-find");
  await win.click('#rFound [data-v="commons_101"] [data-act="use"]'); await win.waitForSelector(".modal.use");
  must(/also on pages that earn money/.test(await win.textContent(".modal.use")) && /Dara & Kim, CC BY-SA 4\.0/.test(await win.inputValue("#ruCredit")), "license or credit line is missing");
  await still("20a2-repurpose-use");
  await win.click("#ruOk"); await win.waitForSelector('#rsub-make.active [data-pick="commons_101"].on');
  const v = (await studio("videos", ["commons_101"]))[0]; must(v.rights_status === "licensed" && /shown on https:\/\/commons/.test(v.rights.proof), "rights: " + JSON.stringify(v.rights));
  // only this video, one short clip: the app loads the file by itself
  for (const b of await win.locator('.pk1.on:not([data-pick="commons_101"])').all()) await b.click();
  await win.click('[data-tpl="light"]'); await win.fill('[data-o="count"]', "1"); await win.locator('[data-o="count"]').blur();
  await win.click('[data-act="go"]'); await win.waitForSelector("#rsub-jobs.active");
  const j = await jobDone((await newestJob()).job_id), c = j.items[0].clips[0];
  must(j.status === "completed" && c && /Dara & Kim/.test(c.attribution), "clip from a public video: " + JSON.stringify([j.status, j.items[0].error, c?.attribution]));
  must(plat.calls.some(x => x.path === "/files/wm-101-1080p.vp9.webm"), "the file with 1080 lines was not loaded");
  // PeerTube: everybody can upload there. The card says so, and without a look at the page nothing is used
  await sub("find"); await win.selectOption("#rPlat", "peertube"); must(/check the page of each video/.test(await win.textContent("#rConn")), "no word about PeerTube"); await win.click("#rFind");
  await until(() => document.querySelectorAll('#rFound [data-v^="peertube_"]').length === 1); must(/Uploader says: CC BY 4\.0/.test(await win.textContent("#rFound")), "the card hides who says that it is free");
  await win.click('#rFound [data-act="use"]'); await win.waitForSelector("#ruSeen"); await win.click("#ruOk"); await until(() => /Open the page/.test(document.querySelector("#ruErr").textContent));
  await win.check("#ruSeen"); await win.click("#ruOk"); await win.waitForSelector('#rsub-make.active [data-pick^="peertube_"].on');
  // several at once
  await sub("find"); await win.selectOption("#rPlat", "free"); await win.click("#rFind"); await until(() => document.querySelectorAll("#rFound .vcard").length === 5);
  for (const id of ["commons_102", "nasa_jsc2024m000101"]) await win.check(`#rFound [data-mark="${id}"]`);
  await win.click('#rBulkF [data-act="muse"]'); await win.click("#ruOk"); await until(() => document.querySelectorAll("#rsub-make.active .pk1.on").length >= 2);
  // Bilibili without a key gives no file: the page says so, and hands over the idea
  await sub("find"); await win.selectOption("#rMode", "trending"); await win.selectOption("#rPlat", "bilibili"); must(/gives the app no file/.test(await win.textContent("#rConn")), "no word about the missing files");
  await win.fill("#rLinks", "https://www.bilibili.com/video/BV1xx411c7mD"); await win.click("#rAddLinks");
  await until(() => document.querySelector('#rFound [data-act="idea"]')); must(/Idea only, no file/.test(await win.textContent("#rFound")), "the card does not say that there is no file");
  await win.click('#rFound [data-act="idea"]'); await win.waitForSelector("#tab-story.active"); must((await win.inputValue("#sIdea")).length > 3, "the idea did not arrive in Story Studio");
});
await end("Repurpose test");
