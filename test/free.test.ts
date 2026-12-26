// AI texts without a key: the request for a free AI chat, and every kind of answer that people paste back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { freeChat, freeJson, freeText, readAnswer } from "../src/main/ai/free";
import { aiFor, aiWithKey, freeAi } from "../src/main/grow/ai";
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
