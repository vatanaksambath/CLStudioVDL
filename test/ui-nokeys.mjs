// Click-through test without any key: a free AI chat writes the texts (copy and paste), the app itself listens to the video for captions,
// Flow makes the clips from the words, and the user posts the video on the website.
// The chat is played by the test: it copies the request like a person and pastes an answer. No website is opened.
// Run: npm run build && node test/ui-nokeys.mjs [screenshotDir]
import { dubTest, must, STORY } from "./dub-kit.mjs";
import { SLOW } from "./ui-kit.mjs";

const { win, step, shot, tab, stubDialog, end, cutOff, opened, until, at, clipboard, media } = await dubTest(process.argv[2] ?? "test-results/ui-nokeys", { geminiKey: "" });
const whole = async what => { const l = await cutOff(); must(!l.length, `${what}: something is cut off: ${JSON.stringify(l)}`); };
const chat = ".modal.free", waits = what => until(w => document.querySelector(".modal.free h3")?.textContent.includes(w), what), gone = () => win.waitForSelector(chat, { state: "detached" });
/** What was copied, as soon as it fits. */
const copied = async re => { let c = ""; for (let i = 0; i < 60; i++) { c = await clipboard(); if (re.test(c)) return c; await win.waitForTimeout(50); } throw new Error(`the clipboard has: ${c.slice(0, 200)}`); };
/** Like a person: copy the request, give it to the "chat", copy its answer, press "Paste the answer". */
const answer = async make => { await win.click(`${chat} [data-f="copy"]`); const ask = await copied(/ANSWER FORMAT/), a = make(ask); await win.evaluate(t => navigator.clipboard.writeText(t), a); await win.click(`${chat} [data-f="paste"]`); return ask; };
const episode = n => ({ number: n, title: `The roof ${n}`, hook: "She builds it alone.", caption: "Would you live here?", hashtags: ["#bamboo"], youtubeTitle: `Bamboo roof ${n}`, scenes: [1, 2].map(shot => ({ shot, camera: "wide", imagePrompt: `Zara lifts pole ${shot}`, motionPrompt: "She ties the knot", voiceover: "Every pole holds the next one." })) });
const series = (from, n) => ({ seriesTitle: "Zara and the bamboo roof", logline: "One woman, one jungle, one roof.", character: { name: "Zara", dna: "a woman with long dark hair, white crop top, denim shorts, tool belt" }, continuitySummary: "The roof is half done.", episodes: Array.from({ length: n }, (_, i) => episode(from + i)) });

await step("70 The first guide and Home say that keys are optional", async () => {
  await win.waitForSelector("#onb .onb"); await win.click("#oNext"); await win.waitForTimeout(150);
  for (let i = 0; i < 3 && !/Connect the AI/.test(await win.textContent("#onb")); i++) { await win.click("#oNext"); await win.waitForTimeout(150); }
  const guide = await win.textContent("#onb"); must(/Connect the AI \(optional\)/.test(guide) && /copy and paste/.test(guide) && !/needed/.test(guide), "the guide still asks for a key: " + guide.slice(0, 300)); await whole("the guide");
  await media(); await tab("home"); await win.waitForTimeout(300);
  const key = await win.$$eval(".check", l => l.map(x => x.textContent).find(x => /Gemini key/.test(x)) ?? ""); must(/optional/i.test(key), `Home: ${key}`); await whole("Home");
});

await step("71 Story Studio without a key: a free AI chat writes it, a wrong answer is explained, Stop is quiet", async () => {
  await tab("story"); await win.fill("#sIdea", "Zara builds a bamboo roof before the rain"); await win.fill("#sEps", "2"); await win.fill("#sShots", "2"); await win.click("#sGen"); await waits("Story");
  await win.waitForTimeout(300); await whole("the free AI chat"); await shot("23a-free-ai-chat");
  await win.click(`${chat} [data-url*="gemini"]`); await copied(/bamboo roof before the rain[\s\S]*ANSWER FORMAT/);
  await win.waitForTimeout(100); const went = await opened(); must(JSON.stringify(went) === JSON.stringify([["url", "https://gemini.google.com/app"]]), "the website: " + JSON.stringify(went));
  // the person copies something wrong, then half of the answer, then the right one with words around it
  await win.fill(`${chat} textarea`, "Sure! Here is a story about bamboo."); await until(() => /not the answer/.test(document.querySelector(".fsay")?.textContent ?? "")); await whole("a wrong answer");
  await answer(() => JSON.stringify(series(1, 2)).slice(0, 400)); await until(() => /stops in the middle/.test(document.querySelector(".fsay")?.textContent ?? "")); await win.waitForTimeout(150); await shot("23b-free-ai-chat-wrong");
  await win.click(`${chat} [data-f="again"]`); await copied(/whole answer again/);
  await answer(() => "Here is your story:\n\n```json\n" + JSON.stringify(series(1, 2), null, 2) + "\n```\nWant more?"); await gone();
  await until(() => document.querySelectorAll("#sOut .ep").length === 2); must(/One woman, one jungle/.test(await win.textContent("#sOut")), "the story is not on the page");
  await win.click("#sGen"); await waits("Story"); await win.click(`${chat} [data-f="stop"]`); await gone(); await until(() => !document.querySelector("#sGen").disabled); must(!(await win.textContent("#sMsg")).trim(), "Stop shows a message"); must(!(await win.$(".toast.error")), "Stop shows an error");
});

await step("72 Video Editor without a key: the app listens on this computer, after a question about the download", async () => {
  await tab("edit"); await win.selectOption("#eNewAspect", "16:9"); await win.click("#eNew"); await until(() => /New edit/.test(document.querySelector("#eProject")?.selectedOptions[0]?.textContent ?? ""));
  const id = await win.$eval("#eProject", s => s.value); await win.evaluate(([id, f]) => window.api.editor.importMedia(id, [f]), [id, at("Zara builds the roof.mp4")]); await win.selectOption("#eProject", id); await until(() => document.querySelectorAll("#eTrackV .eclip").length === 1);
  await win.evaluate(() => window.__asked.splice(0)); await win.click("#eCaps");
  const captions = () => win.evaluate(async id => (await window.api.editor.get(id)).texts.filter(x => x.kind === "caption").map(x => x.text).join(" "), id); let said = "";
  for (const late = Date.now() + 40_000 * SLOW; !said && Date.now() < late; await win.waitForTimeout(100)) said = (await captions()).toLowerCase();
  const asked = (await win.evaluate(() => window.__asked)).join(" | ");
  must(/listen on this computer/.test(asked), `it did not ask first: ${asked}`); must(STORY.every(l => said.includes(l.text.toLowerCase())), `the captions: ${said.slice(0, 300)}`);
  await win.waitForTimeout(500); await whole("the captions");
  await win.evaluate(() => window.__asked.splice(0)); await win.click("#eCaps"); await win.waitForTimeout(400); must(!/listen on this computer/.test((await win.evaluate(() => window.__asked)).join()), "it asks for the download again"); await until(() => !document.querySelector("#eCaps").disabled);
});

await step("73 Repurpose: captions work without a key now; Music Video: Flow makes the clips from the words", async () => {
  must((await win.evaluate(() => window.api.studio.state())).hears, "Repurpose does not listen"); await win.evaluate(async () => { const s = await window.api.getSettings(); await window.api.setSettings({ music: { ...s.music, videoProvider: "flow" } }); });
  const p = await win.evaluate(async () => { const p = await window.api.music.create("a bamboo song"); await window.api.music.patch(p.id, { scenes: [0, 1].map(id => ({ id, start: id * 5, end: id * 5 + 5, imagePrompt: "Zara by the river", motionPrompt: "slow walk", section: "verse", sing: false })) }); return p.id; });
  must(/no pictures: Flow makes the clips from the words/.test(await win.evaluate(id => window.api.music.estimate(id), p)), "the price line speaks about pictures");
  await win.evaluate(id => window.api.music.remove(id), p);
});

await step("75 Repurpose without a key: own video, captions and an AI voice, all on this computer", async () => {
  const studio = (fn, ...a) => win.evaluate(([f, a]) => window.api.studio[f](...a), [fn, a]), job = async () => (await studio("state")).jobs[0];
  const done = async () => { let j; for (const late = Date.now() + 100_000 * SLOW; Date.now() < late; await win.waitForTimeout(150)) { j = await job(); if (j && !["queued", "processing", "downloading", "repurposing"].includes(j.status)) return j; } throw new Error("the job does not end: " + JSON.stringify(j).slice(0, 400)); };
  await tab("repurpose"); await stubDialog([at("Zara builds the roof.mp4")]); await win.click("#rDrop"); await win.waitForSelector("#rsub-make.active .pk1.on");
  must(!(await win.$('[data-act="ears"]')), "the app listens already, but the page still asks for it"); await win.selectOption('[data-o="narration"]', "ai"); await win.waitForSelector('[data-act="voices"]'); await win.waitForTimeout(200); await whole("Make clips");
  await win.click('[data-act="voices"]'); await win.waitForSelector('[data-act="voices"]', { state: "detached" }); must(/Bright woman/.test(await win.textContent('[data-o="voice"]')), "the free voices are not in the list"); must((await studio("state")).speaks, "no voice");
  await win.selectOption('[data-o="language"]', "km"); await until(() => /do not speak this language/.test(document.querySelector("#rsub-make").textContent)); await win.selectOption('[data-o="language"]', "en");
  await win.fill('[data-o="count"]', "1"); await win.fill('[data-o="min_sec"]', "8"); await win.fill('[data-o="max_sec"]', "12"); await win.locator('[data-o="max_sec"]').blur(); await win.click('[data-act="go"]'); await win.waitForSelector("#rsub-jobs.active");
  let j = await done(), c = j.items[0].clips[0]; must(j.status === "completed" && c.outputs.length, "job: " + JSON.stringify(j.items[0]).slice(0, 600)); must(c.captions.length >= 2 && STORY.some(l => c.captions.some(x => l.text.toLowerCase().includes(x.text.toLowerCase().split(" ").slice(0, 2).join(" ")))), "captions: " + JSON.stringify(c.captions));
  must(j.items[0].notes.some(n => /Write what the AI voice should say/.test(n)), "notes: " + JSON.stringify(j.items[0].notes));
  await win.click(`[data-act="clip"][data-id="${c.clip_id}"], .ccard`); await win.waitForSelector("#cwTabs"); await win.click('#cwTabs [data-page="voice"]'); await win.fill('[data-k="narration_text"]', "Bamboo is strong. This roof will hold the rain."); await win.locator('[data-k="narration_text"]').blur(); await win.waitForTimeout(300); await whole("the voice of a clip");
  await win.click('#cwBar [data-c="again"]'); for (const late = Date.now() + 60_000 * SLOW; Date.now() < late; await win.waitForTimeout(150)) { c = (await job()).items[0].clips[0]; if (c.disclosure.ai_voice && !c.needs_render && c.status !== "processing") break; }
  must(c.disclosure.ai_voice && /Bamboo is strong/.test(c.captions.map(x => x.text).join(" ")), "the voice: " + JSON.stringify({ ...c, checks: [] }).slice(0, 700)); await win.keyboard.press("Escape");
});

await step("74 Review & Post without a connection: the user posts it on the website", async () => {
  const id = await win.$eval("#eProject", s => s.value); await tab("edit"); await win.selectOption("#eQuality", "draft"); await win.click("#eExport"); await until(() => /Exported/.test(document.querySelector("#eStatus")?.textContent ?? ""), null, 120_000);
  await win.evaluate(id => window.api.editor.queuePost(id, "The roof", "Would you live here? #bamboo"), id); await tab("review"); await win.waitForSelector('.post [data-act="hand"]'); await opened();
  await win.click('.post [data-act="hand"]'); await win.waitForSelector(chat); await win.waitForTimeout(300); await whole("Post it yourself"); await shot("23c-post-it-yourself");
  await win.click(`${chat} [data-h="caption"]`); await copied(/^Would you live here\? #bamboo/); await win.click(`${chat} [data-h="file"]`); await win.click(`${chat} [data-url*="facebook"]`);
  const went = await opened(); must(went.length === 2 && /\.mp4$/.test(went[0][1]) && /facebook\.com/.test(went[1][1]), "file and website: " + JSON.stringify(went));
  must(!(await win.evaluate(() => window.api.posts.list())).some(x => x.status === "posted"), "it was marked too early"); await win.click(`${chat} [data-h="done"]`); await gone();
  await until(() => /You posted it yourself/.test(document.querySelector(".post")?.textContent ?? "")); must((await win.evaluate(() => window.api.posts.list()))[0].status === "posted", "the list"); await whole("Review");
});

await end("UI test without keys");
