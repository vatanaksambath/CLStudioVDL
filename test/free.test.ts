// AI texts without a key: the request for a free AI chat, and every kind of answer that people paste back.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { z } from "zod";
import { freeChat, freeJson, freeText, readAnswer } from "../src/main/ai/free";
import { BUSY } from "../src/main/gemini";
import { aiFor, aiOrFree, aiWithKey, freeAi } from "../src/main/grow/ai";
import { writeSong } from "../src/main/music/songwriter";
import { writeScenePrompts } from "../src/main/music/storyboard";
import { generateStory } from "../src/main/story/story";
import type { FreeAsk } from "../src/shared/types";

const S = z.object({ title: z.string(), lines: z.array(z.object({ n: z.number(), text: z.string() })) }), good = { title: "Zara's roof", lines: [{ n: 1, text: "She said \"hello\"." }, { n: 2, text: "Two\nlines" }] };
const ok = (a: string) => { const r = readAnswer(S, a); assert.ok(typeof r !== "string", String(r)); return r.value; }, bad = (a: string) => { const r = readAnswer(S, a); assert.equal(typeof r, "string", JSON.stringify(r)); return r as string; };
const AI = { provider: "gemini" as const, geminiModel: "g", claudeModel: "c" };

test("the answer of a chat is found, however it was copied", () => {
  const j = JSON.stringify(good, null, 2);
  for (const a of [j, "```json\n" + j + "\n```", `Here is your JSON:\n\n${j}\n\nTell me if you want more!`, `\uFEFFjson\nCopy code\n${j}`, JSON.stringify({ result: good }), JSON.stringify([good])]) assert.deepEqual(ok(a), good);
  assert.equal(ok('{“title”: “Zara”, “lines”: []}').title, "Zara", "curly quotes");
  assert.equal(ok('{"title": "She said "hello" to me", "lines": [],}').title, 'She said "hello" to me', "quotes inside a text and a comma too many");
  assert.equal(ok('{"title": "two\nlines", "lines": []}').title, "two\nlines", "a line break inside a text");
});

test("a wrong answer is explained in plain words", () => {
  assert.match(bad(" "), /Paste the answer/); assert.match(bad("I cannot do that."), /not the answer the app needs/);
  assert.match(bad(freeText(S, "You write.", "Write.")), /This is the request/);
  assert.match(bad(JSON.stringify(good).slice(0, 60)), /stops in the middle/); assert.match(bad('{"title": "a" "lines": []}'), /mistake in its form/);
  assert.match(bad('{"title": "a", "lines": [{"n": 1}]}'), /missing or wrong: lines → 0 → text/);
});

test("the work waits for the answer: a wrong one can be corrected, Stop ends it, two requests do not mix", async () => {
  const shown: (FreeAsk | number)[] = []; freeChat.start(a => shown.push(a));
  const a = freeJson(S, "You write.", "Write A.", { title: "Song" }), b = freeJson(S, "You write.", "Write B.", { title: "Story", check: v => (v.lines.length > 2 ? null : "Lines are missing.") });
  const [x, y] = shown as FreeAsk[]; assert.equal(freeChat.open().length, 2); assert.match(x.text, /Write A\.[\s\S]*ANSWER FORMAT[\s\S]*"lines"/);
  assert.equal(freeChat.answer(x.id, "")!.again, undefined); const wrong = freeChat.answer(y.id, JSON.stringify(good))!; assert.equal(wrong.text, "Lines are missing."); assert.match(wrong.again!, /^Lines are missing\. Write the whole answer again/);
  assert.equal(freeChat.answer(x.id, JSON.stringify(good)), null); assert.deepEqual(await a, good);
  freeChat.stop(y.id); await assert.rejects(b, /Stopped/); assert.equal(shown.at(-1), y.id); assert.equal(freeChat.open().length, 0);
  const stop = new AbortController(), c = freeAi("Translation", stop.signal)!(S, "You translate.", "One."); stop.abort(); await assert.rejects(c, /Stopped/);
});

test("a key is used when there is one, also when it belongs to the other service", () => {
  assert.equal(aiFor(AI, {}), null); assert.equal(aiWithKey(AI, {}), undefined);
  assert.equal(aiFor(AI, { geminiKey: "g" })!.provider, "gemini"); assert.equal(aiFor(AI, { claudeKey: "c" })!.provider, "claude"); assert.equal(aiFor({ ...AI, provider: "claude" }, { geminiKey: "g" })!.provider, "gemini");
});

test("a long story comes in parts that a free chat can write, and the parts fit together", async () => {
  const asked: FreeAsk[] = [], plan = (from: number, n: number) => ({ seriesTitle: "Zara", logline: "l", character: { name: "Zara", dna: "a woman in a white crop top" }, continuitySummary: `until ${from + n - 1}`,
    episodes: Array.from({ length: n }, (_, i) => ({ number: 1 + i, title: `E${from + i}`, hook: "h", caption: "c", hashtags: ["#a"], youtubeTitle: "y", scenes: Array.from({ length: 4 }, () => ({ shot: 9, camera: "wide", imagePrompt: "p", motionPrompt: "m", voiceover: "" })) })) });
  freeChat.start(a => { if (typeof a === "number") return; asked.push(a); const n = asked.length; setImmediate(() => { const say = freeChat.answer(a.id, JSON.stringify(plan(n * 3 - 2, n === 2 ? 2 : 3))); if (say) assert.fail(say.text); }); });
  const p = await generateStory({ template: "custom", idea: "a roof", episodes: 5, scenesPerEpisode: 4, startEpisode: 1, voiceLanguage: "English", captionLanguage: "English" }, 8, AI, {});
  assert.deepEqual(asked.map(a => a.part), [[1, 2], [2, 2]]); assert.deepEqual(p.episodes.map(e => e.number), [1, 2, 3, 4, 5]); assert.deepEqual(p.episodes[4].scenes.map(s => s.shot), [1, 2, 3, 4]);
  assert.match(asked[1].text, /a woman in a white crop top/); assert.match(asked[1].text, /until 3/); assert.equal(p.continuitySummary, "until 5");
});

test("Gemini is busy, or the limit of the key is used up: a free chat goes on with the work; a wrong key is said at once", async () => {
  let status = 503, calls = 0; const say: Record<number, string> = { 503: "This model is currently experiencing high demand.", 429: "Quota exceeded", 400: "API key not valid. Please pass a valid API key." };
  const google = http.createServer((_q, r) => { calls++; r.writeHead(status, { "Content-Type": "application/json" }); r.end(JSON.stringify({ error: { code: status, message: say[status], status: "X" } })); });
  await new Promise<void>(y => google.listen(0, "127.0.0.1", y)); process.env.GOOGLE_GEMINI_BASE_URL = `http://127.0.0.1:${(google.address() as { port: number }).port}`; BUSY.waits.fill(1);
  const song = { title: "Never Alone", concept: "c", genre: "g", sunoStyle: "folk", sunoExclude: "", lyrics: "[Verse 1]\nRain", targetMinutes: 3, character: { name: "Zara", dna: "d" }, visualConcept: "v", caption: "c", hashtags: ["#a"], youtubeTitle: "y", youtubeDescription: "d" };
  const scene = { id: 0, section: "verse", start: 0, end: 4, lyric: "Rain", camera: "", imagePrompt: "", motionPrompt: "", imageStatus: "todo", clipStatus: "todo" } as const;
  const story = { seriesTitle: "Zara", logline: "l", character: { name: "Zara", dna: "d" }, continuitySummary: "s", episodes: [{ number: 1, title: "E", hook: "h", caption: "c", hashtags: ["#a"], youtubeTitle: "y", scenes: [{ shot: 1, camera: "wide", imagePrompt: "p", motionPrompt: "m", voiceover: "" }] }] };
  const answers: Record<string, unknown> = { Story: story, Song: song, Scenes: { scenes: [{ id: 0, camera: "wide", imagePrompt: "a bamboo roof", motionPrompt: "rain falls", sing: false }] }, Translation: good }, asked: FreeAsk[] = [], keys = { geminiKey: "k" };
  freeChat.start(a => { if (typeof a === "number") return; asked.push(a); setImmediate(() => { const wrong = freeChat.answer(a.id, JSON.stringify(answers[a.title])); if (wrong) assert.fail(wrong.text); }); });
  const write = () => generateStory({ template: "custom", idea: "a roof", episodes: 1, scenesPerEpisode: 1, startEpisode: 1, voiceLanguage: "English", captionLanguage: "English" }, 8, AI, keys);
  try {
    for (status of [503, 429]) {
      asked.length = calls = 0;
      assert.equal((await write()).seriesTitle, "Zara"); assert.match((await writeSong({ idea: "rain" } as Parameters<typeof writeSong>[0], AI, keys)).lyrics, /Rain[\s\S]*\[End\]/);
      assert.equal((await writeScenePrompts(song, [scene], "9:16", 8, "d", AI, keys))[0].imagePrompt, "a bamboo roof"); assert.deepEqual(await aiOrFree(aiWithKey(AI, keys), "Translation")!(S, "You translate.", "One."), good);
      assert.deepEqual(asked.map(a => [a.title, a.busy]), [["Story", true], ["Song", true], ["Scenes", true], ["Translation", true]]); assert.ok(calls >= 4, "the key is always tried first");
    }
    asked.length = 0; status = 400; await assert.rejects(write(), /key/i); assert.equal(asked.length, 0, "a wrong key must be corrected, not hidden");
    freeChat.start(null); status = 503; await assert.rejects(write(), /too much to do right now/);          // no window (tests, the local API): the plain message
  } finally { delete process.env.GOOGLE_GEMINI_BASE_URL; google.closeAllConnections(); google.close(); }
});
