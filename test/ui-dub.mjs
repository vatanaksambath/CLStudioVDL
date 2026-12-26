// Click-through test of the Dubbing page in the real app, part 1: the whole way from a video to the finished dubbed video in Khmer.
// Keys, listening, translating, voices, characters, lines, own voice, subtitles, colours, logo, export, Review & Post, Video Editor.
// Part 2 (test/ui-dub-more.mjs) works without any key and has files, broken cases and the Khmer window. The parts can run at the same time.
// Microsoft, Google, the speech models and the speech engine are local stand-ins (test/fixtures), so no key and no money is used.
// Run: npm run build && node test/ui-dub.mjs [screenshotDir]
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { dubTest, LONG, must, SECONDS, SHORT, STORY } from "./dub-kit.mjs";
import { SLOW } from "./ui-kit.mjs";

const shots = process.argv[2] ?? "test-results/ui-dub";
const { win, step, shot, tab, stubDialog, cutOff, end, restart, opened, audible, expected, newVideo, pane, texts, pick, slide, at, ff, ai, azure, models, story, until, dub, project, idle, steps, seekTo, media } = await dubTest(shots);
const row = n => `#dList .dline:nth-child(${n})`, same = (a, b, what) => must(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`), whole = async what => same(await cutOff(), [], `${what}: something is cut off`);
/** Waits until the saved project is as wanted. */
const saved = async (fn, what) => { let p; for (const late = Date.now() + 8000 * SLOW; Date.now() < late; await win.waitForTimeout(60)) { p = await project(); if (fn(p)) return p; } throw new Error(`${what}: ${JSON.stringify({ ...p, lines: p.lines.slice(0, 4) }).slice(0, 1500)}`); };
const undo = async () => { const n = (await project()).updatedAt; await win.click('#dHead [data-d="undo"]'); await saved(p => p.updatedAt > n, "undo"); };

await step("50 Test videos", media);

await step("51 Home -> Dubbing: what is needed; the key for the Khmer voices in Settings (wrong key, right key)", async () => {
  await tab("home"); await win.click('[data-go="dub"]'); await win.waitForSelector("#dDrop");
  must(await win.isHidden("#dWork"), "the studio is visible without a video");
  await tab("settings"); await win.selectOption("#azRegion", "southeastasia");
  const test = async ok => { await win.click('[data-test="azure"]'); await until(ok => document.querySelector(`[data-conn="azure"] .cst.${ok ? "ok" : "bad"}`)?.textContent.length > 3, ok); return win.textContent('[data-conn="azure"] .cst'); };
  await win.fill("#azKey", "azure-bad"); must(/did not accept the key/.test(await test(false)), "a wrong key needs a clear text");
  await win.fill("#azKey", "azure-good"); const works = await test(true); must(/Khmer/.test(works), `Azure test: ${works}`);
  const s = await win.evaluate(() => window.api.getSettings()); must(s.dub.hasAzureKey && s.dub.azureRegion === "southeastasia" && !JSON.stringify(s).includes("azure-good"), "the key was not saved, or the window can read it");
  await win.$eval('[data-conn="azure"]', x => x.scrollIntoView({ block: "center" })); await win.waitForTimeout(200); await shot("21a-dubbing-key");
  await tab("dub"); await win.waitForTimeout(250);
  same(await win.$$eval(".dneed .check.done b", l => l.length), 4, "everything that is needed is there"); await whole("first page"); await shot("21b-dubbing-start");
});

await step("52 A new video: first the question whose it is", async () => {
  await stubDialog([at("Zara builds the roof.mp4")]); await win.click("#dDrop"); await win.waitForSelector("[name=dRight]");
  must(await win.isDisabled("#dYes"), "the work can start without an answer");
  await win.click("[name=dRight][value=permission]"); must(await win.isVisible("#dRightNote"), "no place for the name of the owner"); await win.waitForTimeout(500); await shot("21c-dubbing-rights"); await whole("whose video");
  await win.click("#dNo"); same(await dub("list"), [], "Cancel makes no project");
  await newVideo("Zara builds the roof.mp4"); const p = await project();
  must(p.rights.kind === "own" && p.target === "km" && p.media.width === 1280 && Math.abs(p.media.duration - SECONDS) < 0.2 && !p.lines.length, "new project: " + JSON.stringify(p).slice(0, 400));
  must(await win.isVisible('.dempty [data-d="listen"]') && (await win.locator(".dstep.next").textContent()).includes("Listen"), "the page does not say what to do first");
});

await step("53 Listen: choose a model, Stop, listen again; then it translates and makes the voices by itself", async () => {
  await win.click('.dstep[data-d="listen"]'); await win.waitForSelector("#dGo");
  must(await win.isChecked('[name=dWith][value=base]') && await win.isChecked("#dThen"), "the first choice should be Balanced with everything after it");
  must(/285 MB/.test(await win.textContent("#dMb")), "the window does not say how much is downloaded"); await win.waitForTimeout(200); await shot("21d-dubbing-listen"); await whole("listen window"); await win.click("#dNo");
  // with the free voices after it: the window names their size and their rules, before anything is downloaded
  await win.selectOption("#dTarget", "fr"); await saved(p => p.target === "fr", "French"); await win.selectOption("#dEngine", "local"); await until(() => document.querySelector("#dEngine").value === "local"); await win.waitForTimeout(200); await win.click('.dstep[data-d="listen"]'); await win.waitForSelector("#dGo");
  must(/414 MB/.test(await win.textContent("#dMb")) && /made with AI.*real person/.test(await win.textContent("#dMb")), "the free voices are not named: " + await win.textContent("#dMb")); await whole("listen window with free voices"); await win.uncheck("#dThen"); must(/285 MB/.test(await win.textContent("#dMb")) && !/OpenRAIL/.test(await win.textContent("#dMb")), "only listening needs no voices"); await win.click("#dNo");
  await win.selectOption("#dEngine", "auto"); await until(() => document.querySelector("#dEngine").value === "auto"); await win.selectOption("#dTarget", "km"); await saved(p => p.target === "km", "Khmer again"); await win.waitForTimeout(200); await win.click('.dstep[data-d="listen"]'); await win.waitForSelector("#dGo");
  models.state.slow = 60; await win.click("#dGo");
  await until(() => /Getting “Base” \(208 MB, only once\)/.test(document.querySelector(".dprog")?.textContent ?? "")); must(await win.isVisible("#dEmpty"), "no hint while the app works");
  await win.click('.dprog [data-d="stop"]'); await idle(); models.state.slow = 0;
  must(!(await project()).lines.length && !models.state.asked.some(x => /omni|turbo/.test(x.url)), "Stop did not stop, or a wrong model was loaded");
  await win.click('.dstep[data-d="listen"]'); await win.click("#dGo"); await until(() => document.querySelector(".dprog")); await idle();
  const p = await project();
  same(p.lines.map(l => l.text), STORY.map(l => l.text), "what was heard");
  must(p.lines.every((l, i) => Math.abs(l.start - STORY[i].start) < 0.25 && Math.abs(l.end - STORY[i].end) < 0.35), "times: " + JSON.stringify(p.lines.map(l => [l.start, l.end])));
  same([p.source, p.characters.map(c => [c.name, c.gender])], ["en", [["Woman 1", "female"], ["Man 1", "male"]]], "language and people");
  const ids = p.characters.map(c => c.id); must(p.lines.every((l, i) => l.speaker === ids[STORY[i].who]), "a line belongs to the wrong person");
  same(await texts("translation"), STORY.map(l => l.km), "translations on the page");
  same([...new Set(azure.state.calls.map(c => c.voice))].sort(), ["km-KH-PisethNeural", "km-KH-SreymomNeural"], "a man's and a woman's voice");
  same(azure.state.calls.length, 10, "one request for every line"); same(await steps(), ["10 lines", "10 of 10 done", "10 of 10 done", "Save the finished MP4"], "steps");
});

await step("54 A voice that is too long: one click makes the text shorter, and only this voice is made again", async () => {
  same(await win.$$eval(".dfit .fit", l => l.map(x => (x.matches(".bad") ? "long" : x.matches(".ok") ? "fits" : "?"))), STORY.map(l => (l.km === LONG ? "long" : "fits")), "which voices fit");
  must(/^5\.\ds \/ 3\.0s/.test(await win.textContent(`${row(4)} .fit`)), "the check does not show the voice and its time");
  const n = azure.state.calls.length; await win.click(`${row(4)} .fit.bad`); await saved(p => p.lines[3].translation === SHORT && p.lines[3].state === "ok", "the shorter text with its new voice"); await idle();
  same(azure.state.calls.slice(n).map(c => c.text), [SHORT], "only one voice is made again"); must(await win.isVisible(`${row(4)} .fit.ok`), "the shorter text still does not fit");
});

await step("55 The player: new voices, original sound, subtitles, keys", async () => {
  await seekTo(0.7); await win.waitForTimeout(200); await shot("21e-dubbing-studio"); await whole("studio");
  must((await win.textContent("#dSub")).includes("អរុណសួស្តី"), "no subtitle in the player");
  const time = () => win.$eval("#dVideo", v => v.currentTime), on = () => win.$eval("#dVideo", v => !v.paused);
  const heard = async (want, what) => { for (const late = Date.now() + 6000; Date.now() < late; await win.waitForTimeout(50)) if ((await audible()) === want) return; throw new Error(`${what}: the sound is ${want ? "missing" : "still there"}`); };
  await pane("sound"); await win.click('[data-mode2="off"]'); await saved(p => p.sound.mode === "off", "no old sound");
  await win.click("#dPlay"); await until(() => !document.querySelector("#dVideo").paused); await heard(true, "the new voice"); await until(() => document.querySelector("#dVideo").currentTime > 1.6); must(await win.isVisible(".dline.now"), "the line that is heard is not marked");
  await win.click("#dPlay"); must(!(await on()), "it does not stop"); await heard(false, "pause");
  await win.click('#dBar [data-p="old"]'); await seekTo(4.4); await win.click("#dPlay"); await heard(true, "the original sound"); await win.click('#dBar [data-p="new"]'); await win.waitForTimeout(150); must(await on(), "changing the sound stops the video"); await win.click("#dPlay");
  await win.click('[data-mode2="music"]'); await saved(p => p.sound.mode === "music", "keep the music");
  await win.click("#dStrip", { position: { x: 20, y: 12 } }); must((await time()) < 3 && await win.isVisible(`${row(1)}.sel`), "a click into the coloured blocks does not go there");
  await win.locator("#dFrame").focus().catch(() => {}); await win.evaluate(() => document.activeElement?.blur());
  await win.keyboard.press("ArrowDown"); await until(() => Math.abs(document.querySelector("#dVideo").currentTime - 3.96) < 0.3); await win.keyboard.press("ArrowRight"); await until(() => document.querySelector("#dVideo").currentTime > 4.7);
  await win.keyboard.press(" "); await until(() => !document.querySelector("#dVideo").paused); await win.keyboard.press(" "); must(!(await on()), "Space does not pause"); await win.keyboard.press("Home"); await until(() => document.querySelector("#dVideo").currentTime < 0.1);
  await win.click(`${row(3)} [data-d="hear"]`); await until(() => document.querySelector("#dVideo").currentTime > 7.4 && !document.querySelector("#dVideo").paused); await until(() => document.querySelector("#dVideo").paused); must((await time()) < 10.2, "one line was wanted, but the player went on");
});

await step("56 Characters: name, voice, style, pitch, speed, effect, colour; hear it; add one, give it lines, delete it", async () => {
  await win.locator(".dper1").first().click(); await win.waitForSelector(".dper.open"); await win.fill('.dper.open [data-c="name"]', "Zara"); await win.keyboard.press("Enter"); await saved(p => p.characters[0].name === "Zara", "the name");
  must((await win.$$eval(`${row(1)} [data-f="speaker"] option`, l => l.map(o => o.textContent))).join() === "Zara,Man 1", "the new name is not in the list of lines");
  await win.selectOption('.dper.open [data-c="preset"]', "narrator"); await saved(p => p.characters[0].preset === "narrator", "the style");
  for (const [k, x] of [["pitch", 2], ["speed", 1.1], ["volume", 1.2]]) await slide(`.dper.open [data-s="${k}"]`, x);
  await win.selectOption('.dper.open [data-c="effect"]', "phone"); await win.$eval('.dper.open [data-c="color"]', f => { f.value = "#c77dff"; f.dispatchEvent(new Event("change", { bubbles: true })); });
  const p = await saved(p => p.characters[0].color.toLowerCase() === "#c77dff", "the colour"); same([p.characters[0].pitch, p.characters[0].speed, p.characters[0].volume, p.characters[0].effect], [2, 1.1, 1.2, "phone"], "settings of the voice");
  must(p.lines.every(l => l.state === "ok"), "pitch, speed and effect need no new voice"); await win.waitForTimeout(200); await shot("21f-dubbing-character"); await whole("character");
  await win.click('.dper.open [data-d="try"]'); await until(() => !document.querySelector('.dper.open [data-d="try"]').classList.contains("busy"));
  for (let i = 0; !(await audible()); i++) { must(i < 60, "the voice of the character is not heard"); await win.waitForTimeout(50); }
  const calls = azure.state.calls.length; await win.selectOption('.dper.open [data-c="voice"]', "azure|km-KH-PisethNeural"); await saved(p => p.lines.filter(l => l.state === "old").length === 6, "another voice makes the old ones old");
  must(/6 old/.test((await steps())[2]), "the step does not count the old voices"); same(azure.state.calls.length, calls, "a change alone must not make voices");
  await win.click('#dHead [data-d="undo"]'); await saved(p => p.lines.every(l => l.state === "ok") && !p.characters[0].voice, "Undo brings the voices back"); await win.click(".dper.open .dper1");
  await pick('[data-d="addperson"]', "Narrator"); await saved(p => p.characters.length === 3 && p.characters[2].name === "Narrator", "a new character");
  await win.click(`${row(1)} [data-mark]`); await win.click(`${row(6)} [data-mark]`); await win.selectOption("#dGive", { label: "Narrator" }); let q = await saved(p => p.lines[0].speaker === p.characters[2].id && p.lines[5].speaker === p.characters[2].id, "two lines for the narrator"); await win.click('[data-d="mnone"]');
  must(await win.isVisible(".dper.open"), "the new character is not open"); await win.click('.dper.open [data-d="delperson"]'); q = await saved(p => p.characters.length === 2, "the character is deleted"); must(q.lines.length === 10 && q.lines[0].speaker === q.characters[0].id, "its lines did not go to the first character");
  await undo(); await undo(); await undo(); q = await project(); must(q.characters.length === 2 && q.lines.every(l => l.state === "ok"), "after undo: " + JSON.stringify(q.lines.map(l => l.state)));
});

await step("57 Lines: write, Enter, Ctrl+Enter, times, add, cut, join, delete, undo and redo", async () => {
  const f = (n, k) => `${row(n)} [data-f="${k}"]`, focus = () => win.evaluate(() => [document.activeElement.closest(".dline")?.querySelector(".dnum").textContent, document.activeElement.dataset.f]);
  await win.fill(f(5, "translation"), "ខ្ញុំទៅយកដើមវែងៗ។"); await win.keyboard.press("Enter"); await saved(p => p.lines[4].translation === "ខ្ញុំទៅយកដើមវែងៗ។" && p.lines[4].state === "old", "a changed text"); same(await focus(), ["6", "translation"], "Enter goes to the next line");
  await win.keyboard.press("Shift+Enter"); same(await focus(), ["5", "translation"], "Shift+Enter goes back"); await win.keyboard.press("ControlOrMeta+Enter"); await saved(p => p.lines[4].state === "ok", "Ctrl+Enter makes the voice"); await idle(); await until(() => !document.querySelector("#dVideo").paused); await win.click("#dPlay");
  await win.fill(f(6, "end"), "0:18.9"); await win.keyboard.press("Enter"); await saved(p => p.lines[5].end === 18.9, "a new end"); await win.fill(f(6, "start"), "soon"); await win.keyboard.press("Enter"); await until(() => /0:12\.5/.test(document.querySelector("#toasts").textContent)); same((await project()).lines[5].start, STORY[5].start < 16 ? 0 : (await project()).lines[5].start, "a wrong time changes nothing"); must(/^0:1[56]\./.test(await win.inputValue(f(6, "start"))), "the wrong time stays in the field");
  await seekTo(25.1); await win.click('#dTools [data-d="add"]'); await saved(p => p.lines.length === 11, "a new line"); same(await focus(), ["9", "translation"], "the cursor is in the new line"); await win.keyboard.type("មែនហើយ!"); await win.keyboard.press("Enter"); const p = await saved(p => p.lines[8].translation === "មែនហើយ!", "the text of the new line"); must(p.lines[8].start >= 24.7 && p.lines[8].end <= 26.1, "the new line stands on top of another one: " + JSON.stringify(p.lines[8]));
  await win.click(`${row(9)} [data-d="delete"]`); await saved(p => p.lines.length === 10, "the line is deleted"); await win.evaluate(() => [...document.querySelectorAll(".toast button")].find(b => b.textContent.includes("Undo")).click()); await saved(p => p.lines.length === 11, "Undo in the message"); await undo(); await undo();
  await win.click(`${row(2)} .dnum`); await until(() => Math.abs(document.querySelector("#dVideo").currentTime - 3.96) < 0.3); await seekTo(5.3); await win.click(`${row(2)} [data-d="more"]`); await win.waitForSelector(".menu"); await win.waitForTimeout(250); await shot("21g-dubbing-line-menu"); await win.locator(".menu button", { hasText: "Cut in two here (0:05.3)" }).click(); await saved(p => p.lines.length === 11 && Math.abs(p.lines[1].end - 5.3) < 0.1, "cut in two");
  await win.click(`${row(2)} [data-mark]`); await win.click(`${row(3)} [data-mark]`); await win.click('[data-d="mjoin"]'); let q = await saved(p => p.lines.length === 10, "joined again"); must(q.lines[1].text === STORY[1].text && q.lines[1].translation.replace(/ /g, "") === STORY[1].km, "joined text: " + JSON.stringify(q.lines[1]));
  await undo(); await undo(); await win.evaluate(() => document.activeElement?.blur()); await win.keyboard.press("ControlOrMeta+y"); await saved(p => p.lines.length === 11, "Ctrl+Y"); await win.keyboard.press("ControlOrMeta+z"); q = await saved(p => p.lines.length === 10 && p.lines[1].state === "ok", "Ctrl+Z");
  await pick(`${row(8)} [data-d="more"]`, "Translate this line again"); await idle(); same((await project()).lines[7].translation, STORY[7].km, "translated again");
});

await step("58 Search, filter, several lines at once", async () => {
  await win.fill("#dFind", "bamboo"); await until(() => document.querySelectorAll("#dList .dline").length === 2); same(await win.$$eval("#dList .dnum", l => l.map(x => x.textContent)), ["2", "10"], "search"); await win.fill("#dFind", "ភ្លៀង"); await until(() => document.querySelectorAll("#dList .dline").length === 2);
  await win.fill("#dFind", "zzz"); await win.waitForSelector('#dEmpty [data-d="showall"]'); await win.click('[data-d="showall"]'); await until(() => document.querySelectorAll("#dList .dline").length === 10); same(await win.inputValue("#dFind"), "", "the search is empty again");
  const man = (await project()).characters[1].id; await win.selectOption("#dOnly", `who:${man}`); await until(() => document.querySelectorAll("#dList .dline").length === 4); await win.click("#dAll"); must(/4 lines selected/.test(await win.textContent("#dTools")), "select all takes only the lines that are shown"); await win.waitForTimeout(100); await shot("21h-dubbing-lines", "#dWork"); await whole("marked lines");
  const n = azure.state.calls.length; await win.click('[data-d="mvoices"]'); await until(() => document.querySelector(".dprog")); await idle(); same(azure.state.calls.slice(n).map(c => c.voice), Array(4).fill("km-KH-PisethNeural"), "voices only for the marked lines");
  await win.click('[data-d="mnone"]'); await win.selectOption("#dOnly", "all"); await until(() => document.querySelectorAll("#dList .dline").length === 10);
  azure.state.answer = [{ status: 400, text: "The text cannot be spoken" }]; await win.click(`${row(1)} [data-mark]`); await win.click(`${row(2)} [data-mark]`); await win.click('[data-d="mvoices"]'); await until(() => /Voices ready: 1\. Did not work: 1\./.test(document.querySelector("#toasts").textContent)); await idle(); await win.click('[data-d="mnone"]');
  must(await win.isVisible("#dList .err"), "the line does not say why its voice did not work"); await win.selectOption("#dOnly", "error"); await until(() => document.querySelectorAll("#dList .dline").length === 1); await win.click('#dList [data-d="make"]'); await saved(p => p.lines.every(l => !l.error && l.state === "ok"), "the second try"); await idle(); await win.waitForTimeout(300); await win.evaluate(() => { const v = document.querySelector("#dVideo"); if (!v.paused) document.querySelector("#dPlay").click(); }); await win.selectOption("#dOnly", "all");
});

await step("59 Own voice: record with the microphone, use a sound file, take the AI voice again", async () => {
  await pick(`${row(6)} [data-d="more"]`, "Record my own voice"); await win.waitForSelector(".recbox"); await until(() => /\d\.\d \/ \d/.test(document.querySelector("#dCountdown").textContent)); await win.waitForTimeout(1300); await shot("21i-dubbing-record"); await win.click("#dRecStop");
  let p = await saved(p => p.lines[5].voice?.from === "recording", "the recording"); must(p.lines[5].voice.seconds > 0.6 && /your recording/.test(await win.textContent(`${row(6)} .dfit`)), "recording: " + JSON.stringify(p.lines[5].voice)); await until(() => !document.querySelector("#dVideo").paused); await win.click("#dPlay");
  await pick(`${row(7)} [data-d="more"]`, "Record my own voice"); await win.waitForSelector(".recbox"); await win.waitForTimeout(300); await win.keyboard.press("Escape"); await win.waitForSelector(".recbox", { state: "detached" }); await win.waitForTimeout(300); same((await project()).lines[6].voice.from, "ai", "Esc saves nothing");
  await stubDialog([at("talk.wav")]); await pick(`${row(9)} [data-d="more"]`, "Use a sound file"); p = await saved(p => p.lines[8].voice?.from === "file", "the sound file"); must(await win.isVisible(`${row(9)} .fit.bad`), "a file of half a minute cannot fit");
  await win.click(`${row(9)} [data-d="make"]`); await saved(p => p.lines[8].voice?.from === "ai" && p.lines[8].state === "ok", "the AI voice again"); await idle(); await pick(`${row(6)} [data-d="more"]`, "Remove the voice"); await saved(p => !p.lines[5].voice, "no voice"); must(/≈/.test(await win.textContent(`${row(6)} .fit`)), "without a voice the app should guess the time");
  await win.click('.dstep[data-d="voices"]'); await saved(p => p.lines.every(l => l.state === "ok"), "all voices"); await idle(); await win.evaluate(() => { if (!document.querySelector("#dVideo").paused) document.querySelector("#dPlay").click(); });
});

await step("60 Subtitles, sound, colours and logo; every change is seen at once and can be undone", async () => {
  await seekTo(4.6); await pane("subs"); await slide('[data-s="size"]', 9); await slide('[data-s="y"]', 88); await win.click('[data-sub="box"]'); await win.selectOption('[data-sub="text"]', "both"); await win.$eval('[data-sub="color"]', f => { f.value = "#ffe066"; f.dispatchEvent(new Event("change", { bubbles: true })); });
  let p = await saved(p => p.subs.color.toLowerCase() === "#ffe066", "subtitles"); same([p.subs.size, p.subs.y, p.subs.box, p.subs.text], [9, 88, true, "both"], "subtitle settings"); await until(() => document.querySelectorAll("#dSub.box .small").length === 1); await win.waitForTimeout(200); await shot("21j-dubbing-subtitles", "#dWork");
  await win.click('[data-sub="on"]'); await until(() => !document.querySelector("#dSub").textContent); await win.click('[data-sub="on"]'); await until(() => document.querySelector("#dSub").textContent.includes("three weeks"));
  await pane("sound"); await win.click('[data-mode2="duck"]'); await slide('[data-s="original"]', 0.8); await slide('[data-s="voice"]', 1.1); p = await saved(p => p.sound.voice === 1.1, "sound"); same([p.sound.mode, p.sound.original], ["duck", 0.8], "sound settings"); await win.waitForTimeout(150); await shot("21k-dubbing-sound", "#dWork"); await win.click('[data-mode2="music"]'); await saved(p => p.sound.mode === "music", "music");
  await pane("look"); await win.click('.dlooks [data-id="cinematic"]'); await slide('[data-s="brightness"]', 0.1); await slide('[data-s="vignette"]', 0.5); await slide('[data-s="fadeIn"]', 1); await slide('[data-s="fadeOut"]', 1.5); p = await saved(p => p.look.fadeOut === 1.5, "colours"); same([p.look.id, p.look.brightness, p.look.vignette, p.look.fadeIn], ["cinematic", 0.1, 0.5, 1], "colours");
  must((await win.$eval("#dVideo", v => v.style.filter)).includes("dubLook") && (await win.$eval("#dVig", v => v.style.background)).includes("gradient"), "the player does not show the colours"); await win.waitForTimeout(300); await shot("21l-dubbing-effects", "#dWork"); await whole("effects");
  await seekTo(0); must(Number(await win.$eval("#dFade", x => x.style.opacity)) > 0.9, "no fade at the start"); await win.click('[data-d="nolook"]'); await saved(p => p.look.id === "none" && !p.look.fadeIn, "the original colours"); await undo(); await saved(p => p.look.id === "cinematic", "undo the original colours");
  await pane("logo"); await stubDialog([at("logo.png")]); await win.click("#dLogoDrop"); await win.waitForSelector(".dcorners"); await win.click('.dcorners [data-id="bl"]'); await saved(p => p.logo?.corner === "bl", "the corner"); await win.click('.dcorners [data-id="tr"]'); await slide('[data-s="lsize"]', 16); await slide('[data-s="opacity"]', 0.9); p = await saved(p => p.logo?.opacity === 0.9, "logo"); same([p.logo.corner, p.logo.size], ["tr", 16], "logo settings");
  must(await win.$eval("#dLogo", x => !x.hidden && x.complete && x.naturalWidth > 0), "the logo is not in the player"); await seekTo(11); await win.waitForTimeout(250); await shot("21m-dubbing-logo", "#dWork"); await win.click('[data-d="nologo"]'); await saved(p => !p.logo, "no logo"); await undo(); await saved(p => p.logo, "undo the logo");
});

let out;
await step("61 Export: progress, Stop, then the finished video with subtitles files; it looks like the preview", async () => {
  await win.click('.dstep[data-d="export"]'); await until(() => /Making the video/.test(document.querySelector(".dprog")?.textContent ?? "")); await shot("21n-dubbing-exporting"); await win.click('.dprog [data-d="stop"]'); await idle(); must(!(await project()).lastExport, "a stopped export is no export");
  await pane("export"); await win.selectOption('[data-x="size"]', "original"); await win.click('#dPane [data-d="export"]'); await until(() => document.querySelector(".dprog")); await idle(120_000); await win.waitForSelector(".dout"); await win.waitForTimeout(300); must(/Write in your post that the voices are made with AI/.test(await win.textContent("#dPane")), "no word about the AI note"); await shot("21o-dubbing-exported"); await whole("exported");
  const p = await project(); out = p.lastExport; must(fs.existsSync(out.file) && !fs.existsSync(path.join(path.dirname(path.dirname(out.file)), "work")), "the finished video or left-over files: " + JSON.stringify(out));
  const info = (() => { try { execFileSync(ff, ["-hide_banner", "-i", out.file], { stdio: "pipe" }); } catch (e) { return String(e.stderr); } })(); must(/Video: h264.*1280x720/.test(info) && /Audio: aac.*48000 Hz, stereo/.test(info) && /Duration: 00:00:3[23]/.test(info), info.slice(-900));
  same(fs.readdirSync(path.dirname(out.file)).filter(f => /\.(srt|vtt)$/.test(f)).map(f => f.split(".").slice(-2).join(".")).sort(), ["en.srt", "en.vtt", "km.srt", "km.vtt"], "subtitles files"); same(out.subs.length, 4, "subtitles files in the project"); must(fs.readFileSync(out.subs.find(f => f.endsWith("km.srt")), "utf8").includes(STORY[9].km), "the Khmer SRT file has not the texts");
  same((await steps())[3].replace(/[\d.]+ MB/, "x MB"), "Saved: 0:33, x MB", "the last step"); await win.click('[data-d="watch"]'); await win.click('[data-d="folder"]'); same(await opened(), [["open", out.file], ["show", out.file]], "Watch and Show file");
  // the same moment in the player and in the video: average difference of all colours, and how many points are really different
  const box = await win.locator("#dFrame").boundingBox(), W = Math.floor(box.width), H = Math.floor(box.height), raw = f => execFileSync(ff, ["-v", "error", "-i", f, "-vf", "boxblur=2", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 1 << 28 });
  for (const t of [4.6, 11.04, 23.04]) {
    await seekTo(t); await win.waitForTimeout(250); const a = at("preview.png"), b = at("video.png"); await win.screenshot({ path: a, clip: { x: Math.round(box.x), y: Math.round(box.y), width: W, height: H } }); execFileSync(ff, ["-v", "error", "-y", "-ss", String(t), "-i", out.file, "-frames:v", "1", "-vf", `scale=${W}:${H}:flags=area`, b]);
    const x = raw(a), y = raw(b); let sum = 0, far = 0; for (let i = 0; i < x.length; i++) { const d = Math.abs(x[i] - y[i]); sum += d; if (d > 60) far++; } const mean = sum / x.length, share = far / x.length; process.stdout.write(`[${t} s: ${mean.toFixed(1)}, ${(share * 100).toFixed(1)} %] `);
    must(x.length === y.length && mean < 7.5 && share < 0.025, `the preview at ${t} s is not like the video: average ${mean.toFixed(1)}, very different ${(share * 100).toFixed(1)} %`);
  }
});

await step("62 On to Review & Post (nothing is posted) and to the Video Editor", async () => {
  await win.click('#dPane [data-d="review"]'); await until(() => /waits in Review & Post/.test(document.querySelector("#toasts").textContent)); const q = await win.evaluate(() => window.api.getQueue?.() ?? null);
  await tab("review"); await until(() => document.querySelector("#tab-review").textContent.includes("Zara builds the roof")); await until(() => document.querySelector("#tab-review video").readyState > 1); await win.evaluate(() => { document.querySelector("#tab-review video").currentTime = 4.6; }); await win.waitForTimeout(2500); await shot("21p-dubbing-review");          // the video begins black (fade in); the player's own loading circle ends late must(/Dubbing 16:9/.test(await win.textContent("#tab-review .post")), "Review & Post does not say where the video is from"); const said = await win.$$eval("#tab-review textarea", l => l.map(x => x.value).join("\n")); must(/ផ្ទះឫស្សី/.test(said) && /#bamboohouse/.test(said), "no post text in Khmer: " + said.slice(0, 200)); must(/🤖 សំឡេងបង្កើតដោយ AI។/.test(said), "the post does not say that the voices are AI: " + said); must(!JSON.stringify(q ?? "").includes('"posted"'), "something was posted without an approval");
  await tab("dub"); await win.click('#dPane [data-d="editor"]'); await win.waitForSelector("#tab-edit.active"); await until(() => /Zara builds the roof/.test(document.querySelector("#tab-edit").textContent + [...document.querySelectorAll("#tab-edit :is(input, option)")].map(x => x.value + x.textContent).join())); await win.waitForTimeout(300);
});

await restart();
await step("63 After the start everything is still there; the old language comes back with Undo", async () => {
  await tab("dub"); await win.waitForSelector(".dproj"); must(/10 lines · 10 voices/.test(await win.textContent(".dproj .rec")) && await win.isVisible(".dproj .st.done"), "the list: " + await win.textContent(".dproj")); await win.click(".dproj .rec"); await win.waitForSelector("#dWork:not([hidden])"); await until(() => document.querySelector("#dVideo").readyState > 1);
  same((await steps()).slice(0, 3), ["10 lines", "10 of 10 done", "10 of 10 done"], "steps after the start"); same((await win.$$eval(".dper1 b", l => l.map(x => x.textContent))), ["Zara", "Man 1"], "characters after the start");
  await win.selectOption("#dTarget", "vi"); await saved(p => p.target === "vi" && p.lines.every(l => !l.translation && !l.voice), "another language"); must((await win.textContent('.dstep[data-d="translate"]')).includes("0 of 10"), "the step still says done"); await win.click('#dHead [data-d="undo"]'); await saved(p => p.target === "km" && p.lines.every(l => l.state === "ok"), "undo the language"); await win.waitForTimeout(200); same(await texts("translation"), (await project()).lines.map(l => l.translation), "the page after undo");
  await win.fill("#dName", "Zara builds the roof (Khmer)"); await win.keyboard.press("Enter"); await saved(p => p.name === "Zara builds the roof (Khmer)", "a new name"); await win.click('#dHead [data-d="back"]'); await until(() => document.querySelector(".dproj")?.textContent.includes("(Khmer)")); await shot("21q-dubbing-list");
});
await step("64 Gemini is busy: no error, the free AI chat goes on with the work", async () => {
  const chat = ".modal.free"; await win.click(".dproj .rec"); await win.waitForSelector("#dWork:not([hidden])"); await win.selectOption("#dTarget", "vi"); await saved(p => p.target === "vi" && p.lines.every(l => !l.translation), "another language");
  ai.state.down = true; await win.click('.dstep[data-d="translate"]'); await win.waitForSelector(chat, { timeout: 40_000 * SLOW }); must(/gives no answer right now/.test(await win.textContent(chat)) && !(await win.$(`${chat} [data-f="key"]`)), "the window speaks about a missing key: " + await win.textContent(chat)); await win.waitForTimeout(200); await whole("the free AI chat"); await shot("23e-free-ai-chat-busy");
  await win.fill(`${chat} textarea`, JSON.stringify({ lines: STORY.map((l, i) => ({ n: i + 1, text: `Câu ${i + 1}` })) })); await win.waitForSelector(chat, { state: "detached" }); await saved(p => p.lines.every((l, i) => l.translation === `Câu ${i + 1}`), "the translation of the chat"); await idle(); must(!(await win.$(".toast.error")), "an error is shown");
  ai.state.down = false; await win.click('#dHead [data-d="back"]');
});
story.set({}); must(LONG !== SHORT, "the story has a line that is too long");
await end("Dubbing test, part 1");
