// Click-through test of the Dubbing page in the real app, part 2: without any key (free voices, SRT files), special videos, broken cases,
// the window in Khmer, small windows and the light theme. Part 1 (test/ui-dub.mjs) is the whole way with Khmer voices.
// The speech models and the speech engine are local stand-ins (test/fixtures). The parts can run at the same time.
// Run: npm run build && node test/ui-dub-more.mjs [screenshotDir]
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { dubTest, must, SECONDS, STORY } from "./dub-kit.mjs";
import { SLOW } from "./ui-kit.mjs";

const shots = process.argv[2] ?? "test-results/ui-dub-more";
const chat = ".modal.free", { win, step, shot, tab, stubDialog, clipboard, cutOff, end, audible, expected, newVideo, pane, texts, pick, at, ff, models, story, until, dub, project, idle, steps, seekTo, media } = await dubTest(shots, { geminiKey: "" });
const same = (a, b, what) => must(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`), whole = async what => same(await cutOff(), [], `${what}: something is cut off`);
const saved = async (fn, what) => { let p; for (const late = Date.now() + 10_000 * SLOW; Date.now() < late; await win.waitForTimeout(60)) { p = await project(); if (fn(p)) return p; } throw new Error(`${what}: ${JSON.stringify({ ...p, lines: p.lines.slice(0, 4) }).slice(0, 1500)}`); };
const back = async () => { await win.click('#dHead [data-d="back"]'); await win.waitForSelector("#dDrop"); }, works = () => until(() => document.querySelector(".dprog")), lines = n => until(n => document.querySelectorAll("#dList .dline").length === n, n);
const stamp = t => { const ms = Math.round(t * 1000), n = (x, l = 2) => String(x).padStart(l, "0"); return `${n(Math.floor(ms / 3600000))}:${n(Math.floor(ms / 60000) % 60)}:${n(Math.floor(ms / 1000) % 60)},${n(ms % 1000, 3)}`; };
const srt = (name, list) => fs.writeFileSync(at(name), list.map((l, i) => `${i + 1}\r\n${stamp(l.start)} --> ${stamp(l.end)}\r\n${l.text}\r\n`).join("\r\n"));
const info = f => { try { execFileSync(ff, ["-hide_banner", "-i", f], { stdio: "pipe" }); } catch (e) { return String(e.stderr); } };
const VI = ["Chào buổi sáng! Hôm nay chúng ta làm mái nhà.", "Tre đã phơi ba tuần.", "Có đủ chắc khi mưa không?", "Có. Một cây chịu được hai trăm ký.", "Vậy tôi mang cây dài.", "Quấn dây hai vòng quanh nút.", "Hàng xóm cười ý tưởng này.", "Mai họ sẽ hỏi bản vẽ.", "Nghe kìa, mưa trên mái mới!", "Tôi đã nói, tre biết hát."];

await step("70 Test videos and subtitles files", async () => {
  await media(); fs.copyFileSync(at("Zara builds the roof.mp4"), at("moved.mp4"));
  srt("vi.srt", STORY.map((l, i) => ({ ...l, text: VI[i] }))); srt("en.srt", STORY); srt("late.srt", [STORY[0], { start: 40, end: 42, text: "Too late" }, { start: 50, end: 52, text: "Later" }]); fs.writeFileSync(at("notes.srt"), "Buy rope and nails.\n");
});

await step("71 Without any key: the page says what is free and what needs a key", async () => {
  await tab("dub"); await win.waitForSelector("#dDrop"); await win.waitForTimeout(200); same(await win.$$eval(".dneed .check", l => l.map(x => x.matches(".done"))), [true, true, false, true], "what is ready"); await whole("first page");
  await win.locator('.dneed [data-d="keys"]').first().click(); await until(() => document.querySelector("#tab-settings.active")); must(await win.isVisible("#azKey"), "the button does not lead to the keys"); await tab("dub");
  await newVideo("Zara builds the roof.mp4", false); const p = await project(); same([p.rights.kind, p.rights.note, p.target], ["permission", "Dara, contract of 3 March", "km"], "the permission is written down");
  must(/There is no voice for Khmer yet/.test(await win.textContent("#dPeople .hint")), "no hint about the Khmer voices"); await shot("21r-dubbing-no-key"); await whole("no voice yet");
});

await step("72 Listening is free, and a free AI chat translates; Stop keeps everything", async () => {
  await win.click('.dstep[data-d="listen"]'); must(await win.isDisabled("[name=dWith][value=gemini]") && await win.isChecked("#dThen"), "Gemini can be chosen without a key, or translating cannot"); await win.selectOption("#dCount", "2"); await win.click("#dGo"); await works();
  await win.waitForSelector(chat); await whole("the free AI chat"); await win.click(`${chat} [data-f="stop"]`); await idle(); must(!(await win.$(".toast.error")), "Stop shows an error");
  same(await texts("text"), STORY.map(l => l.text), "what was heard"); same((await project()).characters.length, 2, "people"); must(/needs a key/.test(await win.locator(".dper1 small").first().textContent()) && await win.isVisible("#dPeople .hint"), "a voice that cannot speak yet looks ready");
  await win.click('.dstep[data-d="translate"]'); await win.waitForSelector(chat); await win.click(`${chat} [data-f="copy"]`); let ask = ""; for (let i = 0; i < 60 && !/LINES \(10\)/.test(ask); i++) { await win.waitForTimeout(50); ask = await clipboard(); }
  must(STORY.every(l => ask.includes(l.text)) && /ANSWER FORMAT/.test(ask) && /Khmer/.test(ask), "the request: " + ask.slice(0, 400)); await win.evaluate(t => navigator.clipboard.writeText(t), "```json\n" + JSON.stringify({ lines: STORY.map((l, i) => ({ n: i + 1, text: l.km })) }, null, 1) + "\n```"); await win.click(`${chat} [data-f="paste"]`);
  await win.waitForSelector(chat, { state: "detached" }); await saved(p => p.lines.every((l, i) => l.translation === STORY[i].km), "the translation of the chat"); await idle(); await win.click('#dHead [data-d="undo"]'); await saved(p => p.lines.every(l => !l.translation), "undo");
  await win.click('.dstep[data-d="voices"]'); await expected(/translat|voice/); await idle();
});

await step("73 Save the lines as SRT, translate them somewhere else, import them again", async () => {
  await win.click('#dTools [data-d="srt"]'); await win.waitForSelector(".menu"); same(await win.$$eval(".menu button", l => l.map(x => x.textContent.trim())), ["Translation (Khmer), .srt", "Translation (Khmer), .vtt", "Original text (English), .srt", "Original text (English), .vtt"], "files to save");
  await win.locator(".menu button").first().click(); await expected(/There is no translation yet/); await pick('#dTools [data-d="srt"]', "Original text (English), .srt"); await until(() => /Saved/.test(document.querySelector("#toasts").textContent));
  const { dir } = await project(), text = fs.readFileSync(path.join(dir, "export", fs.readdirSync(path.join(dir, "export")).find(f => f.endsWith(".en.srt"))), "utf8"); must(STORY.every(l => text.includes(l.text)) && /00:00:0[34],\d{3} --> 00:00:06,\d{3}/.test(text), "the SRT file: " + text.slice(0, 300));
  await win.selectOption("#dTarget", "vi"); await saved(p => p.target === "vi", "another language"); await until(() => !document.querySelector("#dPeople .hint")); must(await win.locator(".dper1 small").first().textContent().then(x => !/needs a key|no voice/.test(x)), "there is a free voice for Vietnamese");
  await stubDialog([at("notes.srt")]); await win.click('#dTools [data-d="import"]'); await expected(/no subtitles in this file/);
  await stubDialog([at("late.srt")]); await win.click('#dTools [data-d="import"]'); await win.waitForSelector("[name=dAs]"); must(/2 lines come after the end of the video/.test(await win.textContent(".modal")), "no warning about late lines"); await win.click("#dNo");
  await stubDialog([at("vi.srt")]); await win.click('#dTools [data-d="import"]'); await win.waitForSelector("[name=dAs]"); must(await win.isChecked("[name=dAs][value=translation]"), "it should guess that this is the translation"); await win.waitForTimeout(250); await shot("21s-dubbing-import"); await whole("import window"); await win.click("#dGo");
  const p = await saved(p => p.lines.every(l => l.translation), "the translation"); same([p.lines.map(l => l.translation), p.lines.map(l => l.text)], [VI, STORY.map(l => l.text)], "texts"); must(/10 of 10 done/.test((await steps())[1]), "the step");
});

await step("74 Free voices of the app: first the question with the rules, Cancel, Stop, then they speak", async () => {
  same(await win.$$eval("#dEngine option", l => l.map(o => o.disabled)), [false, true, true, false], "services for the voices");
  const n = models.state.asked.length, questions = () => win.evaluate(() => window.__askedText.filter(x => /Get the free voices/.test(x)));
  await win.evaluate(() => { window.__no = true; }); await win.click('.dstep[data-d="voices"]'); await until(() => window.__askedText.some(x => /Get the free voices/.test(x)) && !document.querySelector(".modal")); await win.evaluate(() => { window.__no = false; }); await win.waitForTimeout(200); must(!(await win.isVisible(".dprog")), "Cancel did not stop it"); same(models.state.asked.slice(n).map(x => x.url), [], "a download without a yes");
  models.state.slow = 60; await win.locator('.dper1 [data-d="try"]').first().click(); await until(() => /Getting the free voices \(129 MB, only once\)/.test(document.querySelector(".dprog")?.textContent ?? "")); await win.click('.dprog [data-d="stop"]'); await until(() => !document.querySelector(".dprog")); models.state.slow = 0;
  await win.click('.dstep[data-d="voices"]'); await works(); await idle(); const p = await saved(p => p.lines.every(l => l.state === "ok"), "all voices"); must(new Set(Object.values(p.used).map(v => v.id)).size === 2 && Object.values(p.used).every(v => v.engine === "local"), "two people need two voices: " + JSON.stringify(p.used)); same(await win.$$eval(".dfit .fit.ok", l => l.length), 10, "all voices fit");
  await win.locator('.dper1 [data-d="try"]').first().click(); for (let i = 0; !(await audible()); i++) { must(i < 160, "the free voice is not heard"); await win.waitForTimeout(50); }
  const q = await questions(); same(q.length, 3, "it asks before every download, and never when the voices are there"); must(q.every(x => /129 MB/.test(x) && /earn money/.test(x) && /made with AI/.test(x) && /copy a real person/.test(x)), "the question does not say the rules: " + q[0]);
});

await step("75 Export with nothing in the picture: the picture is taken over as it is", async () => {
  await pane("subs"); await win.click('[data-sub="on"]'); await saved(p => !p.subs.on, "no subtitles"); await pane("sound"); await win.click('[data-mode2="quiet"]'); await saved(p => p.sound.mode === "quiet", "quiet");
  await pane("export"); await win.click('[data-x="subsFiles"]'); await win.click('#dPane [data-d="export"]'); await works(); await idle(); const { lastExport: e } = await project(); must(fs.existsSync(e.file) && !e.subs.length, JSON.stringify(e)); const i = info(e.file); must(/Video: h264.*1280x720/.test(i) && /Audio: aac/.test(i) && /Duration: 00:00:3[23]/.test(i), i.slice(-700));
  await win.click('[data-x="subsFiles"]');
});

await step("76 A video with a finished SRT file; the music without the old voices; who speaks", async () => {
  await back(); await newVideo("Zara builds the roof.mp4"); same((await project()).target, "vi", "the last language is remembered");
  await stubDialog([at("en.srt")]); await win.click('#dEmpty [data-d="import"]'); await win.waitForSelector("[name=dAs]"); must(await win.isChecked("[name=dAs][value=original]"), "an empty project gets the words of the video"); await win.click("#dGo"); await lines(10); same((await project()).lines.map(l => l.text), STORY.map(l => l.text), "texts of the file");
  must(await win.isVisible("#dPrep"), "no hint that the old voices are still in the sound"); await win.click('#dPrep [data-d="prepare"]'); await works(); await idle(); must((await project()).music && await win.isHidden("#dPrep"), "the music without voices");
  await win.click('[data-d="who"]'); await win.waitForSelector(".modal #dCount"); await whole("who speaks"); await win.click("#dGo"); const p = await saved(p => p.characters.length === 2, "two people"); must(p.lines.every((l, i) => p.characters.findIndex(c => c.id === l.speaker) === STORY[i].who), "a line belongs to the wrong person"); await idle();
});

await step("77 The work goes on while the user does something else", async () => {
  story.set({ slow: 500 }); await win.click('.dstep[data-d="listen"]'); must(/The 10 lines that are there now are replaced/.test(await win.textContent(".modal")), "no warning that the lines are replaced"); await win.click("#dGo"); await works();
  await back(); await until(() => /%/.test(document.querySelector(".dproj .st.running")?.textContent ?? "")); await win.locator(".dproj .rec").nth(1).click(); await win.waitForSelector("#dWork:not([hidden])"); must(!(await win.isVisible(".dprog")), "the other project is not busy"); await tab("home");
  story.set({ slow: 0 }); await until(() => /Free AI chat: Translation/.test(document.querySelector("#toasts").textContent), null, 30_000); must(!(await win.$(chat)), "the window disturbs the work on another page");
  const note = async () => { const s = [...document.querySelectorAll(".toast .tact")].find(b => /Free AI chat/.test(b.closest(".toast").textContent)); s.click(); }; await win.evaluate(note); await win.waitForSelector(chat); await win.click(`${chat} [data-f="later"]`); await win.waitForSelector(chat, { state: "detached" }); await until(() => document.querySelectorAll(".toast:not(.out) .tact").length); await win.waitForTimeout(250); await win.evaluate(note); await win.waitForSelector(chat); await win.click(`${chat} [data-f="stop"]`); await until(() => !document.querySelector(".modal-back") && !/Free AI chat/.test(document.querySelector("#toasts").textContent)); await tab("dub"); await back(); await until(() => !document.querySelector(".st.running")); must(/10 lines/.test(await win.locator(".dproj .rec").first().textContent()), "the lines after the work");
});

await step("78 A portrait video without sound: lines by hand", async () => {
  await newVideo("silent portrait.mp4"); await win.click('.dstep[data-d="listen"]'); if (await win.isVisible("#dGo")) await win.click("#dGo"); await expected(/This video has no sound/); await idle();
  await seekTo(0.6); await win.click('#dEmpty [data-d="add"]'); await lines(1); await win.keyboard.type("Đây là ngôi nhà tre của tôi."); await win.keyboard.press("Enter"); await seekTo(4.2); await win.click('#dTools [data-d="add"]'); await lines(2); await win.keyboard.type("Bạn có muốn sống ở đây không?"); await win.keyboard.press("Enter"); await saved(p => p.lines[1]?.translation.length > 5, "texts");
  await win.click('.dstep[data-d="voices"]'); await saved(p => p.lines.every(l => l.state === "ok"), "voices"); await idle(); await pane("sound"); must(/no sound of its own/.test(await win.textContent("#dPane")), "settings for a sound that is not there"); await seekTo(1.5); await win.waitForTimeout(200); await shot("21t-dubbing-portrait"); await whole("portrait video");
  await pane("export"); await win.click('#dPane [data-d="export"]'); await works(); await idle(); const { lastExport: e } = await project(), i = info(e.file); must(/Video: h264.*720x1280/.test(i) && /Audio: aac/.test(i) && /Duration: 00:00:0[78]/.test(i), i.slice(-700)); must(e.subs.length === 2, "one language, two files: " + e.subs); await back();
});

await step("79 A Khmer video: the app asks for the model that knows Khmer", async () => {
  story.set({ language: "km", lines: STORY.map(({ hz, km, who }) => ({ hz, text: km, who })) }); await newVideo("moved.mp4"); await win.click('.dstep[data-d="listen"]'); await win.uncheck("#dThen"); await win.click("#dGo"); await lines(10); await idle();
  must((await win.evaluate(() => window.__asked)).some(x => /This video is in ខ្មែរ|This video is in Khmer/.test(x)), "it did not ask before the download"); must(models.state.asked.some(x => /omni/i.test(x.url)), "the Khmer model was not loaded"); const p = await project(), bare = t => t.replace(/[.,!?។\s]/g, "");
  same([p.source, p.lines.map(l => bare(l.text))], ["km", STORY.map(l => bare(l.km))], "Khmer texts"); story.set({ language: "en", lines: STORY.map(({ hz, text, who }) => ({ hz, text, who })) });
  await win.click('.dstep[data-d="listen"]'); must(await win.isChecked("[name=dWith][value=omni]") && (await win.inputValue("#dLang")) === "km", "next time the right model should be chosen"); await win.click("#dNo"); await back();
});

await step("80 The video was moved: find it again", async () => {
  fs.renameSync(at("moved.mp4"), at("now here.mp4")); await win.locator(".dproj .rec").first().click(); await until(() => !document.querySelector("#dNote").hidden); must((await win.textContent("#dNote")).includes("moved.mp4"), "the name of the missing file"); await shot("21u-dubbing-moved"); await whole("missing video");
  await win.click('.dstep[data-d="listen"]'); if (await win.isVisible("#dGo")) await win.click("#dGo"); await expected(/not there|moved|find/); await idle();
  await stubDialog([at("silent portrait.mp4")]); await win.click('[data-d="relink"]'); await expected(/This is another video/); await stubDialog([at("now here.mp4")]); await win.click('[data-d="relink"]'); await until(() => document.querySelector("#dNote").hidden && document.querySelector("#dVideo").readyState > 1);
});

await step("81 The speech engine breaks down: a clear message, and the next try works. Models can be deleted", async () => {
  story.set({ crash: true }); await win.click('.dstep[data-d="listen"]'); await win.uncheck("#dThen"); await win.click("#dGo"); await works(); const said = await expected(/speech engine stopped/); must(/close other programs|try again/i.test(said), said); await idle(); story.set({ crash: false }); must((await project()).lines.length === 10, "the lines from before are gone");
  await win.click('.dstep[data-d="listen"]'); await win.selectOption("#dLang", "en"); await win.click("[name=dWith][value=base]"); await win.uncheck("#dThen"); await win.click("#dGo"); await works(); await idle(); await saved(p => p.source === "en" && p.lines[1].text === STORY[1].text, "the next try");
  await win.click('.dstep[data-d="listen"]'); await win.click(".modal details summary"); await win.waitForTimeout(150); await whole("models"); await win.click('[data-del="base"]'); await until(() => /208 MB/.test(document.querySelector('[name=dWith][value=base]')?.closest("label").textContent ?? "")); must(!(await dub("state")).models.find(m => m.id === "base").ready, "the model is still there"); await win.click("#dNo");
});

/** English words that are still there while the window is in Khmer. Names, kinds of files, keys, and what the user has written are fine. */
const FINE = /\b(CLStudioVDL|MP4|MOV|MKV|WebM|SRT|srt|VTT|vtt|PNG|MB|GB|AI|PC|Ctrl|Esc|Enter|Space|Google|Gemini|Claude|Azure|Speech|Microsoft|Windows|Settings|Connections|Review|Post|Video Editor|Whisper|Browser|Flow|English|Key|Facebook|YouTube|TikTok|OpenRAIL-M|ChatGPT)\b/g;
const stillEnglish = [], english = async where => { const left = await win.evaluate(() => {
  const out = [], skip = "textarea, #dSource, #dTarget, #dLang, #dName, [data-c=name], .rt b, .dout b, #dNote span, .dsub, .dpeek, .seg [data-lang], script, style, .toast, .foot, .brand", see = e => e.offsetParent !== null || getComputedStyle(e).position === "fixed";
  for (const box of document.querySelectorAll("#tab-dub.active, .menu, .modal, aside, nav")) {
    for (const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT); w.nextNode();) { const e = w.currentNode.parentElement; if (!e.closest(skip) && !/^“/.test(w.currentNode.nodeValue.trim()) && see(e.closest("option")?.parentElement ?? e)) out.push(w.currentNode.nodeValue); }
    for (const e of box.querySelectorAll("[title], [placeholder]")) if (!e.closest(".dout b, .rt b, .foot") && see(e)) out.push(e.title, e.getAttribute("placeholder") ?? "");
  }
  return out;
}); const bad = [...new Set(left.map(x => x.replace(FINE, " ")).filter(x => /[A-Za-z]{3,}/.test(x)).map(x => x.trim()))]; stillEnglish.push(...bad.map(x => `${where}: ${x}`)); };
await step("82 The window in Khmer: no English words are left", async () => {
  await back(); await win.click('[data-lang="km"]'); await win.waitForTimeout(300); await english("first page"); await shot("21v-dubbing-khmer-start"); await whole("first page in Khmer");
  await win.locator(".dproj .rec").last().click(); await win.waitForSelector("#dWork:not([hidden])"); await until(() => document.querySelector("#dVideo").readyState > 1); await win.locator(".dper1").first().click(); await win.waitForSelector(".dper.open"); await seekTo(4.6);
  for (const id of ["subs", "sound", "look", "logo", "export"]) { await pane(id); await win.waitForTimeout(150); await english(id); await whole(`${id} in Khmer`); if (id === "sound") await shot("21w-dubbing-khmer"); }
  await win.click('#dList .dline:nth-child(2) [data-d="more"]'); await win.waitForSelector(".menu"); await english("line menu"); await win.keyboard.press("Escape"); await win.click('[data-d="addperson"]'); await win.waitForSelector(".menu"); await english("roles"); await win.keyboard.press("Escape"); await win.click('#dTools [data-d="srt"]'); await win.waitForSelector(".menu"); await english("save"); await win.keyboard.press("Escape");
  await win.click(`#dList .dline:nth-child(1) [data-mark]`); await win.click(`#dList .dline:nth-child(2) [data-mark]`); await english("marked lines"); await whole("marked lines in Khmer"); await win.click('[data-d="mnone"]');
  await win.click('.dstep[data-d="listen"]'); await win.waitForSelector("#dGo"); await win.evaluate(() => { document.querySelector(".modal details").open = true; }); await english("listen window"); await whole("listen window in Khmer"); await win.click("#dNo");
  await win.click('[data-d="who"]'); await win.waitForSelector("#dGo"); await english("who speaks"); await win.click("#dNo"); await stubDialog([at("late.srt")]); await win.click('#dTools [data-d="import"]'); await win.waitForSelector("[name=dAs]"); await english("import"); await whole("import in Khmer"); await win.click("#dNo");
  await win.click('.dstep[data-d="translate"]'); await win.waitForSelector(chat); await win.fill(`${chat} textarea`, "Sorry, I cannot do that."); await win.waitForSelector(".fsay .hint"); await win.waitForTimeout(150); await english("the free AI chat"); await whole("the free AI chat in Khmer"); await shot("23d-free-ai-chat-khmer"); await win.click(`${chat} [data-f="stop"]`); await win.waitForSelector(chat, { state: "detached" }); await idle();
  await stubDialog([at("notes.srt")]); await win.click('#dTools [data-d="import"]'); await win.waitForSelector(".toast"); const said = await expected(/[\u1780-\u17FF]/); must(!/[A-Za-z]{3,}/.test(said.replace(FINE, " ")), "the error message is in English: " + said); same(stillEnglish, [], "still in English");
});

await step("83 Small windows and the light theme, in both languages", async () => {
  for (const lang of ["km", "en"]) {
    await win.click(`[data-lang="${lang}"]`);
    for (const [width, height] of [[1220, 820], [980, 640]]) { await win.setViewportSize({ width, height }); await win.waitForTimeout(250); for (const id of ["look", "subs"]) { await pane(id); await whole(`${lang}, ${width} px, ${id}`); } same(await win.$$eval(".dlooks span", l => l.filter(x => x.scrollWidth > x.clientWidth + 1).map(x => x.textContent)), [], `${lang}, ${width} px: names of the colours`); }
    await win.setViewportSize({ width: 1600, height: 1000 });
  }
  await win.click("#themeBtn"); await win.waitForTimeout(250); await pane("sound"); await shot("21x-dubbing-light"); await whole("light theme");
});

await step("84 Delete projects: the videos of the user stay", async () => {
  await back(); for (let n = await win.locator(".dproj .rec").count(); n > 0; n--) { await win.locator('.dproj .rec [data-d="remove"]').first().click(); await until(n => document.querySelectorAll(".dproj .rec").length === n, n - 1); }
  must(await win.isVisible("#dStart .empty"), "no hint when the list is empty"); same(await dub("list"), [], "the list"); must(["Zara builds the roof.mp4", "silent portrait.mp4", "now here.mp4"].every(f => fs.existsSync(at(f))), "a video of the user is gone"); must((await win.evaluate(() => window.__asked)).filter(x => /^Delete/.test(x)).length === 4, "it must ask before it deletes");
});
must(SECONDS === 33, "the times in the texts above are for 33 seconds"); await end("Dubbing test, part 2");
