// Dubbing Studio: does a voice fit its line, subtitles files, voices of Microsoft / Google / this PC, translation, sound and picture of the finished video,
// and the whole way of a project with stand-ins for all services (test/fixtures/fake-dub.mjs, fake-speech.cjs, fake-gemini.mjs).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { AZURE_LIST, ENGINE, fakeAzure, fakeModels, talk, tone } from "./fixtures/fake-dub.mjs";
import { azureFor, azureText, azureVoices, chooseVoice, cleanVoice, finishVoice, styleOf, voiceFilter, voiceKey, voicesFor } from "../src/main/dub/voices";
import { duckTrack, louder, readWav, speechLevel, voiceTrack, VOICE_LEVEL, writeWav } from "../src/main/dub/sound";
import { dubAss, lookFilters, makeVideo, mixSound, outSize, subViews } from "../src/main/dub/mix";
import { maxLetters, shortenLines, translateDub } from "../src/main/dub/translate";
import { BUSY } from "../src/main/gemini";
import { hearWithGemini } from "../src/main/dub/listen";
import { EditorService } from "../src/main/editor/service";
import { DubService } from "../src/main/dub/service";
import { StudioError } from "../src/main/studio/http";
import { VOICES } from "../src/shared/studio";
import { aiNote, DEFAULT_DUB, DEFAULT_LOOK, DEFAULT_SOUND, DEFAULT_SUBS, DUB_LANGUAGES, EFFECTS, GEMINI_VOICES, LOCAL_VOICES, LOOKS, guessSeconds, letters, lookMatrix, oldGain, plan, readSubs, samePicture, spoken, subTimes, toSrt, toVtt, voiceService, voiceSpeed, type DubCharacter, type DubLine, type DubProject, type DubSettings } from "../src/shared/dub";
import type { Settings } from "../src/shared/types";
import { ffmpeg, ffmpegSays, hasFilter, mediaDuration } from "../src/main/music/ffmpeg";
import { pitchOf } from "../src/main/speech/lines";
import { hdEnd, probe } from "../src/main/editor/media";
import { measureLoudness } from "../src/main/studio/render";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub Zara's វីដេអូ-")), at = (...n: string[]) => path.join(tmp, ...n), FONTS = path.resolve("assets/fonts"), VAD = path.resolve("assets/speech/silero_vad.onnx");
let azure: Awaited<ReturnType<typeof fakeAzure>>, models: Awaited<ReturnType<typeof fakeModels>>;
const near = (a: number, b: number, d: number, what: string) => assert.ok(Math.abs(a - b) <= d, `${what}: ${a} is not near ${b}`);

const TALK = [
  { start: 0.6, end: 2.6, hz: 200, text: "Good morning.", who: 0 }, { start: 3, end: 5.4, hz: 212, text: "Today we finish the roof.", who: 0 },
  { start: 6.2, end: 8.4, hz: 112, text: "That is great news.", who: 1 }, { start: 8.9, end: 11.4, hz: 120, text: "I bring the long bamboo.", who: 1 },
];
const KM: Record<string, string> = { "Good morning.": "អរុណសួស្តី។", "Today we finish the roof.": "ថ្ងៃនេះយើងបញ្ចប់ដំបូល។", "That is great news.": "ដំណឹងល្អណាស់។", "I bring the long bamboo.": "ខ្ញុំយកឫស្សីវែងមក។" };
let video = "", say: ReturnType<typeof talk>;
before(async () => {
  [azure, models] = await Promise.all([fakeAzure(), fakeModels()]);
  await build({ entryPoints: ["src/main/speech/worker.ts"], outfile: at("speech.js"), bundle: true, platform: "node", format: "cjs", external: ["sherpa-onnx-node"], logLevel: "warning" });
  process.env.FAS_SPEECH_ENGINE = ENGINE;
  say = talk(tmp, "talk", 12, TALK); process.env.FAS_SPEECH_SAY = say.say;
  video = at("Zara's roof ដំបូល.mp4");
  await ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=640x360:r=25:d=12", "-i", say.sound, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-shortest", video]);
});
after(async () => { await Promise.all([azure.close(), models.close()]); fs.rmSync(tmp, { recursive: true, force: true }); });

// ------------------------------------------------------------ rules
const person = (id: string, o: Partial<DubCharacter> = {}): DubCharacter => ({ id, name: id, gender: "female", color: "#5B8CFF", voice: null, preset: "natural", pitch: 0, speed: 1, volume: 1, effect: "none", ...o });
const line = (id: string, start: number, end: number, translation: string, o: Partial<DubLine> = {}): DubLine => ({ id, start, end, speaker: "a", text: `original ${id}`, translation, ...o });
const voice = (seconds: number) => ({ file: "x.wav", seconds, from: "ai" as const, key: "k" });
const project = (lines: DubLine[], o: Partial<DubProject> = {}): DubProject => ({ id: "p", name: "Roof", dir: tmp, createdAt: 0, updatedAt: 0, video, media: { duration: 12, width: 640, height: 360, fps: 25, hasAudio: true }, rights: { kind: "own", note: "", at: 1 }, source: "en", target: "km", lines, characters: [person("a"), person("b", { gender: "male" })], sound: { ...DEFAULT_SOUND }, subs: { ...DEFAULT_SUBS }, logo: null, look: { ...DEFAULT_LOOK }, ...o });

test("a voice that is too long uses the pause, then speaks faster, then the line is called too long; voices never cover each other", () => {
  const p = project([line("1", 0, 2, "a", { voice: voice(1.8) }), line("2", 2, 4, "a", { voice: voice(2.6) }), line("3", 5, 6, "a", { voice: voice(1.2) }), line("4", 6, 7, "a", { voice: voice(2) }), line("5", 7, 8, "a")]);
  const r = plan(p), get = (id: string) => r.find(x => x.id === id)!;
  assert.deepEqual(r.map(x => x.fit), ["ok", "pause", "faster", "long", "ok"]);
  assert.equal(get("2").tempo, 1); near(get("3").tempo, 1.2, 0.02, "tempo"); assert.equal(get("4").tempo, 1.55);
  for (const [i, x] of r.entries()) if (r[i + 1] && x.fit !== "long") assert.ok(x.at + x.seconds <= r[i + 1].at + 1e-6, `line ${x.id} goes into the next one`);
  // the speed of the character counts too
  const fast = plan({ ...p, characters: [person("a", { speed: 1.25 })] }); near(fast[0].seconds, 1.44, 0.01, "seconds"); assert.equal(fast[2].fit, "ok");
  // the last voice ends with the video
  const end = plan(project([line("1", 10, 11.5, "a", { voice: voice(2.4) })]))[0]; assert.equal(end.fit, "faster"); assert.ok(end.at + end.seconds <= 12);
  assert.deepEqual(plan(project([])), []);
  assert.equal(plan(project([line("1", 1, 2, "")]))[0].fit, "none");
});

test("before a voice is made its length is guessed from the letters; Khmer signs above and below do not count", () => {
  assert.equal(letters("ស្ពាន"), 3); assert.equal(letters("Good morning."), 12);
  near(guessSeconds("ស្ពានកំពុងចម្លងអ្នកលឿងនៅព្រៃវែងជាស្ពានវែងជាងគេក្នុងព្រះរាជាណាចក្រកម្ពុជា", 8), 5.6, 1, "a real Khmer sentence that takes 6.2 seconds");
  assert.equal(voiceSpeed(project([])), 8);
  // with some finished voices it is measured
  const real = project(["1", "2", "3", "4"].map((id, i) => line(id, i * 3, i * 3 + 2, "កខគឃងចឆជឈញដឋឌឍណតថទធន", { voice: voice(2.15) })));
  near(voiceSpeed(real), 10, 0.2, "letters per second");
  assert.equal(spoken({ source: "km", target: "km" }, { text: " សួស្តី ", translation: "" }), "សួស្តី"); assert.equal(spoken({ source: "en", target: "km" }, { text: "Hello", translation: "" }), "");
});

test("SRT and VTT: writing and reading, also files with small mistakes and names of speakers", () => {
  const l = [{ start: 0.5, end: 2.25, text: "សួស្តី" }, { start: 3661.001, end: 3662, text: "Two < three & more" }];
  assert.match(toSrt(l), /^1\r\n00:00:00,500 --> 00:00:02,250\r\nសួស្តី\r\n\r\n2\r\n01:01:01,001 --> 01:01:02,000\r\n/);
  assert.match(toVtt(l), /^WEBVTT\n\n1\n00:00:00\.500 --> 00:00:02\.250\n/);
  for (const f of [toSrt(l), toVtt(l)]) assert.deepEqual(readSubs(f), l);
  assert.deepEqual(readSubs("\uFEFF00:01.5 --> 00:03.0\nno number\n2\n00:00:04,000 --> 00:00:05,000 align:start\n<i>second</i>\nrow {\\an8}two\n\nWEBVTT note\n\n00:00:09.000 --> 00:00:08.000\nwrong time\n\n3\n00:00:10,000-->00:00:11,000\n<v Hero>Go!</v>"),
    [{ start: 1.5, end: 3, text: "no number" }, { start: 4, end: 5, text: "second row two" }, { start: 10, end: 11, text: "Go!", speaker: "Hero" }]);
  assert.deepEqual(readSubs("just a text"), []);
});

test("every language has its voices: free ones on this PC, Google's, Microsoft's", () => {
  assert.equal(new Set(DUB_LANGUAGES.map(l => l.code)).size, DUB_LANGUAGES.length); assert.equal(GEMINI_VOICES.length, 30); assert.equal(LOCAL_VOICES.length, 10);
  const km = voicesFor("km", null);
  assert.deepEqual(km.azure.map(v => [v.id, v.name, v.gender]), [["km-KH-PisethNeural", "Piseth", "male"], ["km-KH-SreymomNeural", "Sreymom", "female"]]);
  assert.equal(km.local.length, 0, "the free voices do not speak Khmer"); assert.equal(voicesFor("fr", null).local.length, 10);
  for (const l of DUB_LANGUAGES) { assert.equal(azureFor(l.code, null).length, 2, l.code); assert.ok(l.hello.length > 5 && l.per > 3 && l.own, l.code); assert.match(aiNote(l.code), /^🤖 .{6,}/); }
  assert.equal(new Set(DUB_LANGUAGES.filter(l => l.code !== "ms").map(l => aiNote(l.code))).size, DUB_LANGUAGES.length - 1, "every language has its own words for \"made with AI\" (Malay and Indonesian share them)"); assert.equal(aiNote("??"), aiNote("en"));
  // who speaks when the user has chosen nothing: the user's service, else the first one that is ready; the free voices only for their languages
  assert.deepEqual([["auto", 1, 1, "km"], ["auto", 0, 1, "km"], ["auto", 0, 0, "fr"], ["auto", 0, 0, "km"], ["local", 1, 1, "fr"], ["local", 1, 1, "km"], ["gemini", 1, 0, "fr"], ["gemini", 1, 1, "fr"]].map(([w, a, g, l]) => voiceService(w as "auto", { azure: !!a, gemini: !!g }, l as string)), ["azure", "gemini", "local", "azure", "local", "azure", "azure", "gemini"]);
  const list = [{ engine: "azure" as const, id: "a", name: "a", gender: "male" as const }, { engine: "azure" as const, id: "b", name: "b", gender: "female" as const }, { engine: "azure" as const, id: "c", name: "c", gender: "female" as const }];
  assert.equal(chooseVoice({ gender: "female" }, list, [])!.id, "b"); assert.equal(chooseVoice({ gender: "female" }, list, [{ engine: "azure", id: "b" }])!.id, "c"); assert.equal(chooseVoice({ gender: "male" }, list, [{ engine: "azure", id: "a" }])!.id, "a");
  assert.equal(chooseVoice({ gender: "male" }, [], []), null);
});

test("Microsoft's voices: the list, how a text is sent, styles", async () => {
  const a = { key: azure.key, region: "southeastasia", base: azure.base }, list = await azureVoices(a);
  assert.equal(list.length, AZURE_LIST.length - 1, "old voices are left out");
  assert.deepEqual(azureFor("km", list).map(v => v.id), ["km-KH-PisethNeural", "km-KH-SreymomNeural"]);
  assert.deepEqual(azureFor("en", list).map(v => [v.id, v.hint]), [["en-US-GuyNeural", undefined], ["en-US-JennyNeural", undefined], ["en-GB-RyanNeural", "en-GB"]]);
  assert.equal(styleOf({ engine: "azure", id: "en-US-JennyNeural" }, "excited", list), "excited"); assert.equal(styleOf({ engine: "azure", id: "km-KH-PisethNeural" }, "excited", list), "", "this voice has no styles");
  assert.match(styleOf({ engine: "gemini", id: "Kore" }, "villain", null), /villain/); assert.equal(styleOf({ engine: "local", id: "1" }, "sad", null), "");
  const s = azureText(`Tom & "Jerry" <b>`, "en-US-JennyNeural", "sad");
  assert.match(s, /xml:lang="en-US"/); assert.match(s, /<mstts:express-as style="sad">Tom &amp; &quot;Jerry&quot; &lt;b&gt;<\/mstts:express-as>/); assert.match(azureText("សួស្តី", "km-KH-PisethNeural"), /xml:lang="km-KH"><voice name="km-KH-PisethNeural">សួស្តី<\/voice>/);
  await assert.rejects(azureVoices({ ...a, key: "wrong" }), (e: StudioError) => e.code === "auth" && /key/.test(e.message) && /region/.test(e.o.hint ?? ""));
  const v = { engine: "azure" as const, id: "km-KH-PisethNeural" };
  assert.equal(voiceKey(" ក ", v, "", "km"), voiceKey("ក", v, "", "km")); assert.notEqual(voiceKey("ក", v, "", "km"), voiceKey("ខ", v, "", "km")); assert.notEqual(voiceKey("ក", v, "sad", "km"), voiceKey("ក", v, "", "km"));
});

// ------------------------------------------------------------ sound
const sample = (name: string, seconds: number, hz: number, loud: number) => { const pcm = tone(seconds, hz, 48000, loud), f = at(name); writeWav(f, new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length >> 1), 48000); return f; };
test("voices: silence at the ends is cut, every voice gets the same loudness, all effects and heights work", async () => {
  const pcm = Buffer.concat([Buffer.alloc(48000), tone(1.5, 180, 24000, 0.2), Buffer.alloc(48000 * 2)]), f = at("raw24.wav"); writeWav(f, new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length >> 1), 24000);
  near(await cleanVoice(f, at("clean.wav")), 1.6, 0.06, "seconds without silence");
  writeWav(f, new Int16Array(48000), 24000); await assert.rejects(cleanVoice(f, at("clean2.wav")), /no voice/); assert.ok(!fs.existsSync(at("clean2.wav")));
  const quiet = sample("quiet.wav", 2, 150, 0.03), strong = sample("strong.wav", 2, 150, 0.6), dir = at("finished"), level = (x: string) => speechLevel(readWav(x).samples, 48000)!;
  for (const x of [quiet, strong]) near(level(await finishVoice(x, person("a"), 1, dir)), VOICE_LEVEL, 0.6, "loudness");
  near(level(await finishVoice(strong, person("a", { volume: 0.5 }), 1, dir)), VOICE_LEVEL - 6, 0.6, "half as loud");
  assert.equal(speechLevel(readWav(await finishVoice(strong, person("a", { volume: 0 }), 1, dir)).samples, 48000), null, "volume 0 is silent");
  const before = fs.readdirSync(dir).length; await finishVoice(strong, person("a"), 1, dir); assert.equal(fs.readdirSync(dir).length, before, "a finished voice is not made twice");
  await Promise.all(EFFECTS.map(async (e, i) => {
    const c = person("a", { effect: e.id, pitch: i % 2 ? 4 : -5 }), tempo = i % 2 ? 1.4 : 0.8, x = readWav(await finishVoice(strong, c, tempo, dir)), want = 2 / tempo;
    assert.ok(x.samples.length / 48000 > want - 0.1 && x.samples.length / 48000 < want + voiceFilter(c, tempo).tail + 0.75, `${e.id}: ${x.samples.length / 48000} s, expected about ${want}`);
    near(speechLevel(x.samples, 48000)!, VOICE_LEVEL, 1, `loudness with ${e.id}`); assert.ok(x.samples.every(v => Math.abs(v) < 32000), `${e.id} is too loud`);
  }));
  assert.ok(!fs.readdirSync(dir).some(x => x.includes("tmp")));
  const hot = louder(Int16Array.from([0, 20000, -20000]), 20); assert.ok(hot[1] < 30000 && hot[1] === -hot[2]);
});

test("a voice gets higher or lower also without rubberband (the ffmpeg of the Mac app has none), and stays as long", async () => {
  const f = sample("say.wav", 3, 150, 0.4), has = await hasFilter("rubberband");
  assert.equal(await hasFilter("volume"), true); assert.equal(await hasFilter("vol"), false, "only the whole name counts");
  for (const pitch of [-9, -4, 3, 7, 12]) for (const rubberband of has ? [true, false] : [false]) {
    const { f: chain } = voiceFilter(person("a", { pitch }), 1, rubberband), out = at(`pitch${pitch}${rubberband}.wav`);
    assert.equal(chain.includes("rubberband"), rubberband);
    await ffmpeg(["-i", f, "-af", chain, "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", out]);
    const x = readWav(out).samples, slow = Float32Array.from({ length: Math.floor(x.length / 3) }, (_, i) => (x[i * 3] + x[i * 3 + 1] + x[i * 3 + 2]) / 3 / 32768), want = 150 * 2 ** (pitch / 12);
    near(x.length / 48000, 3, 0.09, `seconds, ${pitch} half tones, rubberband: ${rubberband}`); near(pitchOf(slow) / want, 1, 0.03, `height, ${pitch} half tones, rubberband: ${rubberband}`);
  }
  assert.match(voiceFilter(person("a", { effect: "monster" }), 1, false).f, /asetrate=33600.*chorus/); assert.doesNotMatch(voiceFilter(person("a", { effect: "monster", pitch: 2 }), 1.2, false).f, /rubberband/);
});

test("all voices are put on one track, and the volume curve of the old sound is right", async () => {
  const a = sample("a.wav", 1, 200, 0.3), b = sample("b.wav", 1, 200, 0.3);
  await voiceTrack([{ file: a, at: 1 }, { file: b, at: 4.5 }, { file: a, at: 5.6 }, { file: a, at: 9 }], 6, at("track.wav"));
  const x = readWav(at("track.wav")), e = (from: number, to: number) => speechLevel(x.samples.subarray(from * 48000, to * 48000), 48000);
  assert.equal(x.samples.length, 6 * 48000); assert.equal(e(0, 0.95), null); assert.ok(e(1.1, 1.9)! > -20); assert.equal(e(2.1, 4.4), null); assert.ok(e(4.6, 5.4)! > -20 && e(5.65, 5.95)! > -25);
  duckTrack([{ start: 2, end: 3 }, { start: 3.5, end: 4 }], 0.2, 6, at("duck.wav"));
  const d = readWav(at("duck.wav")), v = (t: number) => d.samples[Math.round(t * 1000)] / 32767;
  assert.equal(d.rate, 1000); for (const [t, want] of [[0, 1], [1.5, 1], [1.95, 0.2], [2.5, 0.2], [3.25, 0.2], [4.1, 0.2], [4.6, 1]]) near(v(t), want, 0.01, `at ${t} s`);
  assert.ok(v(1.78) < 0.9 && v(1.78) > 0.3, "a soft change");
  assert.equal(oldGain("music", undefined), 0); assert.equal(oldGain("music", { all: -20, voices: -24, music: -22 }), 0); assert.equal(oldGain("music", { all: -20, voices: -28, music: -40 }), 10); assert.equal(oldGain("quiet", { all: -23, voices: null, music: null }), 5); assert.equal(oldGain("music", { all: null, voices: null, music: null }), 0); assert.equal(oldGain("music", { all: -60, voices: -70, music: -80 }), 20);
});

// ------------------------------------------------------------ picture
test("subtitles: when, which text, long lines in parts, both languages, Khmer letters", () => {
  const p = project([line("1", 1, 3, "សួស្តីអ្នកទាំងអស់គ្នា"), line("2", 4, 9, "ថ្ងៃនេះយើងនឹងបញ្ចប់ដំបូលផ្ទះឫស្សី ហើយល្ងាចនេះយើងនឹងដុតត្រីនៅក្បែរទន្លេជាមួយគ្នា ព្រោះភ្លៀងបានឈប់ហើយ"), line("3", 10, 11, "")], { media: { duration: 12, width: 360, height: 640, fps: 25, hasAudio: true } });
  const v = subViews(p); assert.ok(v.length >= 3, "the long line comes in parts"); assert.ok(v.every((x, i) => x.end > x.start && (!i || x.start >= v[i - 1].end - 1e-6)), JSON.stringify(v));
  assert.equal(v[0].text, "សួស្តីអ្នកទាំងអស់គ្នា"); near(v[0].start, 1, 0.01, "start"); near(v.at(-1)!.end, 9, 0.01, "end");
  assert.deepEqual(subViews({ ...p, subs: { ...p.subs, text: "original" } }).map(x => x.text), ["original 1", "original 2", "original 3"]);
  const both = subViews({ ...p, subs: { ...p.subs, text: "both" } }); assert.equal(both[0].small, "original 1"); assert.equal(both[2].text, "original 3"); assert.equal(both[2].small, undefined);
  const ass = dubAss({ subs: { ...p.subs, color: "#FFCC00", y: 80 } }, v, 1080, 1920);
  assert.match(ass, /PlayResX: 1080\nPlayResY: 1920/); assert.match(ass, /&H0000CCFF/); assert.match(ass, /\\pos\(540,1536\)/); assert.match(ass, /Dialogue: 1,0:00:01\.00,0:00:03\.00/);
  // the dark box: one box behind all rows (BorderStyle 4), a little bigger than the text; without it the letters have an edge
  const boxed = dubAss({ subs: { ...p.subs, box: true, size: 10 } }, both, 1080, 1920); assert.match(boxed, /^Style: Sub,.*,4,0,1,2,\d+,\d+,0,1$/m); assert.match(boxed, /\\xshad32\.4\\yshad13\.0\}/); assert.match(ass, /^Style: Sub,.*,1,\d+,\d+,2,\d+,\d+,0,1$/m); assert.ok(!ass.includes("shad"));
  // a voice that speaks into the pause keeps its subtitle; the next line ends it
  const long = project([line("1", 1, 2, "ក", { voice: voice(1.8) }), line("2", 4, 5, "ខ")]); assert.deepEqual(subTimes(long, plan(long)).map(x => [x.start, x.end]), [[1, 2.8], [4, 5]]);
});

test("the picture is copied when nothing changes, and every look works", async () => {
  assert.deepEqual(outSize({ width: 1080, height: 1920 }, 720), { W: 720, H: 1280 }); assert.deepEqual(outSize({ width: 640, height: 360 }, 1080), { W: 640, H: 360 }); assert.deepEqual(outSize({ width: 7680, height: 4320 }, "original"), { W: 3840, H: 2160 });
  assert.ok(samePicture(project([]))); assert.ok(!samePicture(project([line("1", 0, 1, "a")]))); assert.ok(samePicture(project([line("1", 0, 1, "a")], { subs: { ...DEFAULT_SUBS, on: false } }))); assert.ok(!samePicture(project([], { look: { ...DEFAULT_LOOK, fadeIn: 1 } })));
  assert.equal(lookFilters({ ...DEFAULT_LOOK }), "");
  const png = at("one.png"); await ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180", "-frames:v", "1", png]);
  const hash = async (f: string) => { await ffmpeg(["-i", png, ...(f ? ["-vf", `format=yuv420p,${f}`] : ["-vf", "format=yuv420p"]), "-frames:v", "1", "-f", "rawvideo", at("h.raw")]); return fs.readFileSync(at("h.raw")).reduce((h, b, i) => (i % 97 ? h : (h * 31 + b) >>> 0), 7); };
  const seen = new Set<number>();
  for (const l of LOOKS) { const h = await hash(lookFilters({ ...DEFAULT_LOOK, id: l.id })); assert.ok(!seen.has(h), `${l.id} changes nothing`); seen.add(h); }
  await hash(lookFilters({ id: "warm", brightness: -1, contrast: 1.6, saturation: 2, warm: 1, vignette: 1, fadeIn: 0, fadeOut: 0 }));
});

test("the window shows the same colours as the finished video", async () => {
  // a sheet with 125 colours goes through ffmpeg, and through the colour matrix that the window uses
  const N = 5, B = 8, W = N * N * B, H = N * B, sheet = Buffer.alloc(W * H * 3), at3 = (k: number) => { const r = Math.floor(k / (N * N)), g = Math.floor(k / N) % N, b = k % N; return ((b * B + B / 2) * W + (r * N + g) * B + B / 2) * 3; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) [Math.floor(x / B / N), Math.floor(x / B) % N, Math.floor(y / B)].forEach((c, i) => { sheet[(y * W + x) * 3 + i] = Math.round((c / (N - 1)) * 255); });
  fs.writeFileSync(at("sheet.raw"), sheet);
  const look = async (f: string, n: string) => { const all = f ? `${f},${hdEnd(f)}` : ""; await ffmpeg(["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${W}x${H}`, "-i", at("sheet.raw"), "-vf", `scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709${all ? `,${all}` : ""},scale=in_color_matrix=bt709:in_range=tv,format=rgb24`, "-frames:v", "1", "-f", "rawvideo", at(n)]); return fs.readFileSync(at(n)); };
  const plainPicture = await look("", "sheet-0.raw"), k255 = (x: number) => Math.min(1, Math.max(0, x)) * 255;
  await Promise.all([...LOOKS.map(l => ({ ...DEFAULT_LOOK, id: l.id })), { ...DEFAULT_LOOK, warm: 1 }, { ...DEFAULT_LOOK, warm: -1 }, { ...DEFAULT_LOOK, brightness: 0.5 }, { ...DEFAULT_LOOK, brightness: -0.6, contrast: 1.3 }, { ...DEFAULT_LOOK, saturation: 1.6 }, { ...DEFAULT_LOOK, id: "vintage" as const, warm: 0.5, contrast: 1.2 }].map(async (l, i) => {
    const got = await look(lookFilters(l).replace(/,?vignette=[^,]*/, ""), `sheet-${i + 1}.raw`), m = lookMatrix(l); let sum = 0, change = 0;
    for (let c = 0; c < N ** 3; c++) { const p = at3(c), rgb = [0, 1, 2].map(j => plainPicture[p + j] / 255); for (let j = 0; j < 3; j++) { sum += Math.abs(got[p + j] - k255(rgb[0] * m[j * 5] + rgb[1] * m[j * 5 + 1] + rgb[2] * m[j * 5 + 2] + m[j * 5 + 4])); change += Math.abs(got[p + j] - plainPicture[p + j]); } }
    const off = sum / N ** 3 / 3, moved = change / N ** 3 / 3;     // both in steps of 255, on average
    assert.ok(off < 3.5 && off <= moved * 0.3, `${JSON.stringify(l)}: the window is ${off.toFixed(1)} away from the video, the look itself changes ${moved.toFixed(1)}`);
  }));
});

// ------------------------------------------------------------ translation
test("translation: 40 lines per request, only what is asked, missing lines are asked for again, clean texts", async () => {
  const p = project(Array.from({ length: 90 }, (_, i) => line(String(i + 1), i * 3, i * 3 + 2, "", { text: `Line number ${i + 1}.`, speaker: i % 2 ? "b" : "a" })), { media: { duration: 280, width: 1, height: 1, fps: 25, hasAudio: true } }), asked: string[] = [], parts: number[] = [];
  let miss = true;
  const ai = (async (_s: unknown, sys: string, user: string) => { asked.push(user); assert.match(sys, /dubbing/); const n = [...user.split(/^LINES \(\d+\):$/m)[1].matchAll(/^(\d+)\. \[/gm)].map(m => Number(m[1])); const list = n.filter(x => !(miss && x === 5)).map(x => ({ n: x, text: ` ${x}. "បកប្រែ ${x}" ` })); miss = false; return { lines: [...list, { n: 999, text: "not asked" }] }; }) as never;
  const got = new Map<string, string>(), left = await translateDub(p, p.lines.map(l => l.id), ai, { onDone: (t, n) => { for (const [k, v] of t) got.set(k, v); parts.push(n); } });
  assert.equal(left, 0); assert.equal(asked.length, 4, "three parts, and line 5 once more"); assert.deepEqual(parts, [40, 80, 90]); assert.equal(got.size, 90);
  assert.equal(got.get("5"), "បកប្រែ 5"); assert.match(asked[0], /FROM: English\. INTO: Khmer \(ខ្មែរ\)/); assert.match(asked[0], /1\. \[a \(woman\), 2\.0 s, max \d+\] Line number 1\./); assert.match(asked[2], /BEFORE THESE LINES[\s\S]*Line number 40\. => បកប្រែ 40/); assert.match(asked[0], /AFTER THESE LINES[\s\S]*Line number 41/);
  asked.length = 0; await translateDub(p, ["7", "8"], ai); assert.equal(asked.length, 1); assert.match(asked[0], /LINES \(2\)/);
  const m = maxLetters(p); assert.ok(m.get("1")! > 14 && m.get("1")! < 30, `${m.get("1")}`);
  const long = project([line("1", 0, 1, "អត្ថបទនេះវែងពេកសម្រាប់ពេលវេលាមួយវិនាទី", { voice: voice(4) }), line("2", 1, 3, "ខ្លី")]), said: Record<string, string> = {};
  const none = await shortenLines(long, ["1"], (async (_s: unknown, _y: string, user: string) => { assert.match(user, /1\. \[max \d+, now \d+\]/); return { lines: [{ n: 1, text: "ខ្លីជាង" }] }; }) as never, { onDone: t => { for (const [k, v] of t) said[k] = v; } });
  assert.equal(none, 0); assert.deepEqual(said, { 1: "ខ្លីជាង" });
  assert.equal(await shortenLines(long, ["1"], (async () => ({ lines: [{ n: 1, text: `${long.lines[0].translation} ថែមទៀត` }] })) as never), 1, "a text that is not shorter is not taken");
});

// ------------------------------------------------------------ the whole way
const settings: Settings = { outputDir: at("out"), ai: { provider: "gemini", geminiModel: "gemini-flash-latest", claudeModel: "c" }, dub: { ...DEFAULT_DUB, hasAzureKey: true } } as Settings;
const events: { ch: string; data: any }[] = [], queued: unknown[][] = [], logs: string[] = [];
const all: DubService[] = [];
let busy = "";                 // the page that still needs the finished video
after(() => { for (const s of all) s.stop(); });
const service = (o: { key?: string | null; ai?: unknown; gemini?: string; dub?: Partial<DubSettings>; data?: string } = {}) => { const s = new DubService({
  settings: () => ({ ...settings, dub: { ...settings.dub, ...o.dub } }), keys: () => ({ geminiKey: o.gemini }), azureKey: () => (o.key === null ? undefined : o.key ?? azure.key), dataDir: at(o.data ?? "data"), speechFile: at("speech.js"), vadFile: VAD, fontsDir: FONTS,
  editor: { create: (name: string, aspect: string) => ({ id: `edit-${name}-${aspect}` }), importMedia: async (_id: string, f: string[]) => { queued.push(["editor", ...f]); } } as never, queueFile: (...a) => { queued.push(a); }, inUse: () => busy, log: m => logs.push(m), emit: (ch, data) => events.push({ ch, data }),
  ai: o.ai === null ? undefined : (o.ai ?? (async (_s: unknown, sys: string, user: string) => (/post text/.test(sys) ? { caption: "ផ្ទះឫស្សី", hashtags: ["ឫស្សី", "#bamboo"] } : { lines: [...user.split(/^LINES \(\d+\):$/m)[1].matchAll(/^(\d+)\. \[[^\]]*\] (.*)$/gm)].map(m => ({ n: Number(m[1]), text: KM[m[2]] ?? "ខ្លី" })) }))) as never,
  test: { azureBase: azure.base, modelHome: models.base, modelSums: models.sums },
}); all.push(s); return s; };

test("from a video to the dubbed video: listen, translate, voices, export, Review & Post, Video Editor", async () => {
  const s = service();
  await assert.rejects(s.create(video, undefined as never), /own video or you have the permission/); await assert.rejects(s.create(say.sound, { kind: "own", note: "" }), /not a video/);
  let p = await s.create(video, { kind: "permission", note: "  from Dara  " }); assert.equal(p.name, "Zara's roof ដំបូល"); assert.deepEqual([p.rights.kind, p.rights.note, p.target, p.media.hasAudio, p.sound.mode], ["permission", "from Dara", "km", true, "music"]);
  await assert.rejects(s.translate(p.id), /no text to translate/); await assert.rejects(s.export(p.id, { size: "original", subsFiles: false }), /no voices/);
  const r = await s.listen(p.id, { with: "base", language: "", speakers: 0 }); assert.deepEqual([r.lines, r.language, r.needs], [4, "en", undefined]);
  p = s.view(p.id); assert.deepEqual(p.lines.map(l => l.text), TALK.map(l => l.text)); p.lines.forEach((l, i) => { near(l.start, TALK[i].start, 0.2, "start"); near(l.end, TALK[i].end, 0.2, "end"); });
  assert.deepEqual(p.characters.map(c => [c.name, c.gender, p.used[c.id]?.id]), [["Woman 1", "female", "km-KH-SreymomNeural"], ["Man 1", "male", "km-KH-PisethNeural"]]);
  const [woman, man] = p.characters.map(c => c.id); assert.deepEqual(p.lines.map(l => l.speaker), [woman, woman, man, man]); assert.ok(p.split && p.music && fs.existsSync(p.music), "the music without voices is ready");
  assert.ok(events.some(e => e.ch === "dub:progress" && /only once/.test(e.data.stage)), "the first download is shown");
  assert.deepEqual(await s.translate(p.id), { done: 4, missing: 0 }); assert.deepEqual(await s.translate(p.id), { done: 0, missing: 0 }, "nothing is translated twice");
  p = s.view(p.id); assert.deepEqual(p.lines.map(l => l.translation), TALK.map(l => KM[l.text])); assert.ok(p.lines.every(l => l.state === "none"));
  azure.state.calls.length = 0; assert.deepEqual(await s.makeVoices(p.id), { made: 4, failed: 0 }); assert.equal(azure.state.calls.length, 4); assert.equal(azure.state.calls[0].format, "riff-24khz-16bit-mono-pcm"); assert.equal(azure.state.calls[0].type, "application/ssml+xml");
  assert.deepEqual(await s.makeVoices(p.id), { made: 0, failed: 0 }); assert.equal(azure.state.calls.length, 4, "voices that are there are not made again");
  p = s.view(p.id); assert.ok(p.lines.every(l => l.state === "ok" && l.voice!.seconds > 0.4)); assert.ok(plan(p).every(x => !x.guess));
  // changing the text makes the voice old; the text from before finds its voice again without a new request
  const id = p.lines[0].id, text = p.lines[0].translation; p = s.setLine(p.id, id, { translation: "ថ្មី" }); assert.equal(p.lines[0].state, "old"); p = s.setLine(p.id, id, { translation: text }); assert.equal(p.lines[0].state, "ok");
  p = s.setCharacter(p.id, woman, { pitch: 3, speed: 1.1, effect: "phone" }); assert.ok(p.lines.every(l => l.state === "ok"), "height, speed and effects need no new voice");
  p = s.setCharacter(p.id, man, { voice: { engine: "gemini", id: "Charon" } }); assert.deepEqual(p.lines.map(l => l.state), ["ok", "ok", "old", "old"]); assert.equal(p.used[man]?.name, "Charon"); p = s.setCharacter(p.id, man, { voice: null });
  const snd = await s.sounds(p.id, p.lines.map(l => l.id)); assert.equal(snd.length, 4); for (const x of snd) { assert.ok(fs.existsSync(x.file)); near(readWav(x.file).samples.length / 48000, x.seconds, 0.12, "the sound has the planned length"); }
  assert.ok(fs.existsSync(await s.tryVoice(p.id, man)));
  // export with subtitles, a logo, colours and fades
  const logo = at("logo ឡូហ្គោ.png"); await ffmpeg(["-f", "lavfi", "-i", "color=0xFF7A59:s=300x100", "-frames:v", "1", logo]);
  await s.setLogo(p.id, logo); s.patch(p.id, { look: { id: "cinematic", fadeIn: 0.5, fadeOut: 1 }, logo: { corner: "bl", size: 20 } });
  const e = await s.export(p.id, { size: "original", subsFiles: true }), m = await probe(e.file); assert.deepEqual([m.width, m.height, m.hasAudio], [640, 360, true]); near(m.duration, 12, 0.1, "length");
  const l = await measureLoudness(e.file); near(l!.i, -14, 1, "loudness"); assert.ok(l!.tp < -0.8, `peak ${l!.tp}`);
  assert.deepEqual(e.subs.map(f => path.extname(f) + path.extname(path.basename(f, path.extname(f)))), [".srt.km", ".vtt.km", ".srt.en", ".vtt.en"]); assert.deepEqual(readSubs(fs.readFileSync(e.subs[0], "utf8")).map(x => x.text), TALK.map(t => KM[t.text]));
  assert.ok(!fs.existsSync(path.join(p.dir, "work")), "nothing is left behind"); assert.equal(s.view(p.id).lastExport!.file, e.file);
  assert.deepEqual(await s.toReview(p.id), { caption: true }); assert.deepEqual(queued.at(-1), [e.file, p.name, "ផ្ទះឫស្សី\n\n#ឫស្សី #bamboo\n\n🤖 សំឡេងបង្កើតដោយ AI។", "16:9", e.seconds, p.id, "dub", video], "the post says in its own language that the voices are AI");
  assert.match(await ffmpegSays(["-i", e.file]), /comment\s*: Voices made with AI/, "the file says it too");
  // the check before posting asks whose video it is: for the finished video, also when it is used in an edit, and for the video itself
  for (const f of [e.file, video]) { const o = s.origin(f)!; assert.deepEqual([o.video, o.use.file, o.use.own, o.use.rights.level], [video, f, false, "ok"]); assert.match(o.use.rights.detail, /^You said on \d+ \w+ \d{4} that you have the permission of the owner: from Dara$/); }
  assert.equal(s.origin(logo), null);
  assert.equal(await s.toEditor(p.id), `edit-${p.name}-16:9`); assert.deepEqual(queued.at(-1), ["editor", e.file]);
  assert.deepEqual(s.list().map(x => [x.id, x.lines, x.voices, x.exported]), [[p.id, 4, 4, true]]); assert.ok(s.uses(video)); assert.ok(!s.uses(logo));
  // another language: old translations and voices go, "Undo" brings them back
  p = s.patch(p.id, { target: "en" }); assert.ok(p.lines.every(x => !x.translation && x.state === "none")); assert.equal(p.used[woman]?.id, "en-US-JennyNeural"); assert.equal(spoken(p, p.lines[0]), "Good morning.", "same language: the words of the video are spoken");
  p = s.undoStep(p.id); assert.equal(p.target, "km"); assert.ok(p.lines.every(x => x.translation && x.state === "ok"));
  busy = "Review & Post"; assert.throws(() => s.remove(p.id), /still in Review & Post\. Remove it there first/); assert.ok(fs.existsSync(e.file)); busy = "";
  s.remove(p.id); assert.ok(!fs.existsSync(p.dir)); assert.ok(fs.existsSync(video), "the video of the user is never touched"); s.stop();
});

test("the four kinds of old sound: the old voices are really gone, or quiet, and the picture is copied without loss", async () => {
  const dir = at("mix"); fs.mkdirSync(dir, { recursive: true });
  const v = sample("new voice.wav", 2, 300, 0.3), p = project([line("1", 0.6, 2.6, "ក", { voice: voice(2) })], { subs: { ...DEFAULT_SUBS, on: false } });
  // the music of the test video is the difference of its two channels, the old voices are the same in both
  const music = at("mix", "music.flac"); await ffmpeg(["-i", say.sound, "-af", "pan=stereo|c0=0.5*c0-0.5*c1|c1=0.5*c1-0.5*c0", "-c:a", "flac", music]);
  const loud = { all: (await measureLoudness(say.sound))!.i, voices: -12, music: (await measureLoudness(music))!.i };
  /** How strong a tone is in a part of the sound (dB). */
  const strength = async (f: string, hz: number, from: number, sec: number, how: string) => { const out = at("mix", `m${Math.random()}.wav`); await ffmpeg(["-ss", String(from), "-t", String(sec), "-i", f, "-af", `pan=mono|${how},bandpass=f=${hz}:width_type=h:w=20,bandpass=f=${hz}:width_type=h:w=20`, "-ar", "48000", "-c:a", "pcm_s16le", out]); const x = readWav(out).samples; return 10 * Math.log10(x.reduce((s, y) => s + (y / 32768) ** 2, 0) / x.length + 1e-9); };
  const same = "c0=0.5*c0+0.5*c1", diff = "c0=0.5*c0-0.5*c1", got: Record<string, { old: number; music: number; fresh: number }> = {};
  await Promise.all((["music", "duck", "quiet", "off"] as const).map(async mode => {
    const work = at("mix", mode), out = at("mix", `${mode}.mp4`); fs.mkdirSync(work, { recursive: true });
    const j = { project: { ...p, sound: { ...DEFAULT_SOUND, mode } }, voices: [{ file: v, at: 0.6 }], music, loud, work, out, fontsDir: FONTS, options: { size: "original" as const, subsFiles: false } };
    near((await mixSound(j))!, -14, 0.8, "loudness"); const r = await makeVideo(j); assert.ok(r.copied, "the picture is copied");
    got[mode] = { old: await strength(out, 112, 6.6, 1.5, same), music: await strength(out, 523, 6.6, 1.5, diff), fresh: await strength(out, 300, 0.9, 1.5, same) };
  }));
  // everything is compared with the new voice, because the whole sound is brought to the same loudness at the end
  const than = (k: string, w: "old" | "music") => got[k][w] - got[k].fresh, all = JSON.stringify(got);
  for (const [k, x] of Object.entries(got)) assert.ok(x.fresh > -30, `the new voice is heard (${k}: ${x.fresh})`);
  assert.ok(than("music", "old") < than("quiet", "old") - 12 && got.off.old < -60 && got.off.music < -60, all); assert.ok(than("music", "music") > than("quiet", "music") + 6, `the music stays ${all}`); assert.ok(than("duck", "old") > than("quiet", "old") + 10, `between the lines the old sound is normal ${all}`);
  const picture = async (f: string) => { await ffmpeg(["-i", f, "-map", "0:v", "-c", "copy", "-f", "h264", at("mix", "v.h264")]); return fs.readFileSync(at("mix", "v.h264")); };
  assert.ok((await picture(at("mix", "off.mp4"))).equals(await picture(video)), "not one picture is changed");
});

test("videos of other kinds: portrait, without sound, turned by the phone, too small; subtitles in the picture", async () => {
  const dir = at("kinds"); fs.mkdirSync(dir, { recursive: true });
  const v = sample("kinds voice.wav", 1.5, 220, 0.3);
  await ffmpeg(["-f", "lavfi", "-i", "color=0x203040:s=360x640:r=30:d=3", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", at("kinds", "tall.mp4")]);
  await ffmpeg(["-f", "lavfi", "-i", "color=0x203040:s=640x360:r=30:d=3", "-f", "lavfi", "-i", "sine=f=440:d=3", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", at("kinds", "flat.mp4")]);
  await ffmpeg(["-display_rotation", "90", "-i", at("kinds", "flat.mp4"), "-c", "copy", at("kinds", "turned.mp4")]);
  for (const [name, W, H, sound] of [["tall.mp4", 360, 640, false], ["turned.mp4", 360, 640, true]] as const) {
    const file = at("kinds", name), m = await probe(file); assert.deepEqual([m.width, m.height, m.hasAudio], [W, H, sound], name);
    const work = at("kinds", `w-${name}`), out = at("kinds", `out-${name}`); fs.mkdirSync(work, { recursive: true });
    const p = project([line("1", 0.5, 2.5, "សួស្តី នេះជាផ្ទះឫស្សី", { voice: voice(1.5) })], { video: file, media: { duration: m.duration, width: W, height: H, fps: 30, hasAudio: sound }, sound: { ...DEFAULT_SOUND, mode: "quiet" }, subs: { ...DEFAULT_SUBS, size: 7, y: 80 } });
    const j = { project: p, voices: [{ file: v, at: 0.5 }], music: null, work, out, fontsDir: FONTS, options: { size: "original" as const, subsFiles: false } };
    await mixSound(j); assert.equal((await makeVideo(j)).copied, false); const o = await probe(out); assert.deepEqual([o.width, o.height, o.hasAudio], [W, H, true]); near(o.duration, 3, 0.1, "length");
    // white letters where the subtitle belongs, only while somebody speaks
    const white = async (t: number, y: number) => { await ffmpeg(["-ss", String(t), "-i", out, "-frames:v", "1", "-vf", `crop=iw:ih/5:0:ih*${y},format=gray`, "-f", "rawvideo", at("kinds", "g.raw")]); return fs.readFileSync(at("kinds", "g.raw")).filter(x => x > 200).length; };
    assert.ok(await white(1.5, 0.62) > 150, `${name}: the subtitle is in the picture`); assert.equal(await white(1.5, 0.1), 0); assert.equal(await white(2.8, 0.62), 0);
  }
  near(await mediaDuration(at("kinds", "out-tall.mp4")), 3, 0.1, "length");
});

test("problems with the voice services: limit, wrong key, one bad line, Stop; finished voices always stay", async () => {
  const s = service(), p = await s.create(video, { kind: "own", note: "" }), mk = (t: string[]) => { s.removeLines(p.id, s.view(p.id).lines.map(l => l.id)); const f = at("lines.srt"); fs.writeFileSync(f, toSrt(t.map((text, i) => ({ start: i * 0.9, end: i * 0.9 + 0.8, text })))); return s.importSubs(p.id, f, "translation"); };
  mk(["មួយ", "ពីរ", "បី", "បួន", "ប្រាំ"]); assert.deepEqual(s.view(p.id).characters.map(c => c.name), ["Narrator"]);
  azure.state.calls.length = 0; azure.state.answer = [{ status: 429, retry: 0 }, { status: 503 }]; const t0 = Date.now(); assert.deepEqual(await s.makeVoices(p.id), { made: 5, failed: 0 }); assert.equal(azure.state.calls.length, 7, "it tries again"); assert.ok(Date.now() - t0 < 9000);
  // one text that the service refuses does not stop the others
  mk(["មួយ", "no voice for this", "ថ្មី"]); assert.deepEqual(await s.makeVoices(p.id), { made: 2, failed: 1 }); let v = s.view(p.id); assert.match(v.lines[1].error ?? "", /did not accept the text/); assert.deepEqual(v.lines.map(l => l.state), ["ok", "none", "ok"]);
  v = s.setLine(p.id, v.lines[1].id, { translation: "ល្អ" }); assert.equal(v.lines[1].error, undefined);
  await assert.rejects(service({ key: "wrong", data: "d2" }).makeVoices(p.id), /did not accept the key/); await assert.rejects(service({ key: null, data: "d2" }).makeVoices(p.id), (e: StudioError) => e.code === "auth" && /free plan/.test(e.o.hint ?? ""));
  // stop: what is finished stays
  mk(Array.from({ length: 12 }, (_, i) => `លេខ ${i}`)); azure.state.slow = 150; const job = s.makeVoices(p.id); await assert.rejects(s.makeVoices(p.id), /already working/); await assert.rejects(async () => s.remove(p.id), /still working/); const t1 = Date.now(), seen = events.length; while (Date.now() - t1 < 8000 && !events.slice(seen).some(e => /^[3-6] of 12/.test(e.data.note ?? ""))) await new Promise(r => setTimeout(r, 10)); s.cancel(p.id);
  await assert.rejects(job, (e: StudioError) => e.code === "cancelled"); azure.state.slow = 0; const done = s.view(p.id).lines.filter(l => l.state === "ok").length; assert.ok(done >= 2 && done < 12, `${done} voices`);
  // a request that was on its way at the Stop may reach the server late: only the missing ones are asked for again
  const missing = s.view(p.id).lines.filter(l => l.state !== "ok").map(l => l.translation).sort(); azure.state.calls.length = 0; assert.equal((await s.makeVoices(p.id)).made, 12 - done); assert.deepEqual([...new Set(azure.state.calls.map(c => c.text))].sort(), missing); assert.ok(azure.state.calls.length <= 12 - done + 3, `${azure.state.calls.length} requests`); assert.equal(events.at(-1)?.ch, "dub:progress"); assert.equal(events.at(-1)?.data.stage, "");
  s.stop();
});

test("free voices on this PC, and characters that share a voice get different heights", async () => {
  const s = service({ key: null, dub: { target: "fr" }, data: "d3" }), p = await s.create(video, { kind: "own", note: "" }), f = at("fr.vtt");
  fs.writeFileSync(f, "WEBVTT\n\n00:01.000 --> 00:03.000\n<v Hero>Bonjour</v>\n\n00:04.000 --> 00:06.000\n<v Heroine>Merci beaucoup</v>\n\n00:07.000 --> 00:08.000\nbreak the voice\n");
  let v = s.importSubs(p.id, f, "translation"); assert.deepEqual(v.characters.map(c => [c.name, c.gender, v.used[c.id]?.engine]), [["Hero", "male", "local"], ["Heroine", "female", "local"]].concat([["Hero", "male", "local"]]).slice(0, v.characters.length));
  const r = await s.makeVoices(p.id); assert.deepEqual(r, { made: 2, failed: 1 }); v = s.view(p.id); assert.match(v.lines[2].error ?? "", /no voice in this sound/);
  await assert.rejects(service({ key: null, data: "d3" }).makeVoices((await (async () => { s.patch(p.id, { target: "km" }); s.setLine(p.id, v.lines[0].id, { translation: "សួស្តី" }); return p; })()).id), /need your Azure Speech key/);
  const k = service({ data: "d4" }), q = await k.create(video, { kind: "own", note: "" }); for (const n of ["Hero", "Villain", "Hero"]) k.addCharacter(q.id, { name: n });
  assert.deepEqual(k.view(q.id).characters.map(c => [c.name, c.pitch]), [["Hero", 0], ["Villain", -5.5], ["Hero 2", 2]], "Microsoft has only one man for Khmer");
  s.stop(); k.stop();
});

test("Khmer in the video: the app asks for the model that can write it", async () => {
  say.set({ language: "km", lines: TALK.map(l => ({ hz: l.hz, who: l.who, text: KM[l.text] })) });
  try {
    const s = service({ data: "d5" }), p = await s.create(video, { kind: "own", note: "" });
    const r = await s.listen(p.id, { with: "base", language: "", speakers: 0 }); assert.deepEqual([r.needs, r.language, r.lines], ["omni", "km", 0]); assert.equal(s.view(p.id).lines.length, 0);
    const g = await s.listen(p.id, { with: "omni", language: "", speakers: 1 }); assert.deepEqual([g.needs, g.language, g.lines], [undefined, "km", 4]); assert.equal(s.view(p.id).characters.length, 1);
    assert.ok(s.state().models.find(m => m.id === "omni")!.ready); assert.equal((await s.listen(p.id, { with: "base", language: "", speakers: 0 })).lines, 4, "it is used by itself now");
    // Khmer to Khmer: new voices for the same words
    const v = s.view(p.id); assert.equal(v.source, "km"); assert.deepEqual(await s.makeVoices(p.id), { made: 4, failed: 0 });
    assert.equal(await s.findSpeakers(p.id, 2), 2); assert.equal(new Set(s.view(p.id).lines.map(l => l.speaker)).size, 2);
    s.stop();
  } finally { say.set({ language: "en", lines: TALK.map(({ hz, text, who }) => ({ hz, text, who })) }); }
});

test("captions of the other pages without a key: the app asks for the model first, then it hears on this computer", async () => {
  const s = service({ data: "d6" }), ear = s.ear(); assert.equal(ear.id, "base"); assert.ok(ear.mb > 0);
  await assert.rejects(s.hearFile(video, 12), (e: any) => e.ear.id === "base" && /free speech model/.test(e.message)); await s.getModel("base"); assert.equal(s.ear().mb, 0);
  assert.deepEqual((await s.hearFile(video, 12)).map(l => l.text), TALK.map(l => l.text)); assert.ok(!fs.readdirSync(at("d6")).some(f => /^hear-/.test(f)), "the sound for listening is gone");
  say.set({ language: "km", lines: TALK.map(l => ({ hz: l.hz, who: l.who, text: KM[l.text] })) });
  try {
    await assert.rejects(s.hearFile(video, 12), (e: any) => e.ear.id === "omni"); assert.equal(s.ear("km").id, "omni"); await s.getModel("omni");
    assert.equal((await s.hearFile(video, 12)).length, 4); assert.equal((await s.hearFile(video, 12, "Khmer")).length, 4);
    const ed = new EditorService({ settings: () => settings, keys: () => ({}), fontsDir: FONTS, log: () => undefined, emit: () => undefined, hear: (...a) => s.hearFile(...a) }), id = ed.create("Zara", "16:9").id; await ed.importMedia(id, [video], true);
    const r = await ed.autoCaptions(id); assert.ok(r.count >= 4 && !r.needs, JSON.stringify(r).slice(0, 200)); assert.ok(r.project.texts.some(x => x.kind === "caption" && /[ក-៓]/.test(x.text)));
    const fresh = service({ data: "d7" }), e2 = new EditorService({ settings: () => settings, keys: () => ({}), fontsDir: FONTS, log: () => undefined, emit: () => undefined, hear: (...a) => fresh.hearFile(...a) });
    assert.equal((await e2.autoCaptions(id)).needs?.id, "base", "the window can ask");
    // with a key, while Gemini is busy: the same ears; a wrong key is said
    let status = 503; const google = http.createServer((_q, a) => { a.writeHead(status, { "Content-Type": "application/json" }); a.end(JSON.stringify({ error: { code: status, message: status === 503 ? "high demand" : "API key not valid", status: "X" } })); }); await new Promise<void>(y => google.listen(0, "127.0.0.1", y));
    const base = process.env.GOOGLE_GEMINI_BASE_URL; process.env.GOOGLE_GEMINI_BASE_URL = `http://127.0.0.1:${(google.address() as { port: number }).port}`; BUSY.waits.fill(1);
    try {
      const said: string[] = [], e3 = new EditorService({ settings: () => settings, keys: () => ({ geminiKey: "k" }), fontsDir: FONTS, log: m => said.push(m), emit: () => undefined, hear: (...a) => s.hearFile(...a) });
      const b = await e3.autoCaptions(id); assert.ok(b.count >= 4, "captions while Gemini is busy"); assert.ok(said.some(m => /listens on this computer/.test(m)), said.join(" | ")); status = 400; await assert.rejects(e3.autoCaptions(id), /key/i);
    } finally { if (base) process.env.GOOGLE_GEMINI_BASE_URL = base; else delete process.env.GOOGLE_GEMINI_BASE_URL; google.closeAllConnections(); google.close(); }
  } finally { say.set({ language: "en", lines: TALK.map(({ hz, text, who }) => ({ hz, text, who })) }); }
});

test("an AI voice for the other pages without a key: every name of Google gets its own free voice, a language that is not there is said", async () => {
  const s = service({ data: "d8" }), names = VOICES.map(v => v.id); assert.equal(s.freeVoice(names), null, "nothing is downloaded without a question"); await s.getModel("voices");
  const speak = s.freeVoice(names)!, out = at("d8-voice.wav"); await speak("Bamboo is strong.", "Puck", out); assert.ok(readWav(out).samples.length > 20_000);
  assert.deepEqual(VOICES.map((v, i) => GEMINI_VOICES.find(g => g.id === v.id)!.gender === LOCAL_VOICES[i].gender), VOICES.map(() => true), "a woman stays a woman");
  await assert.rejects(speak("ឫស្សីរឹងមាំណាស់។", "Kore", out), /do not speak Khmer/); await speak("El bambú es fuerte.", "Kore", out, undefined, "es");
});

test("languages without spaces: a line is cut between two words, never inside one", async () => {
  const s = service(), p = await s.create(video, { kind: "own", note: "" }), l = s.addLine(p.id, 2).line, parts = () => s.view(p.id).lines.map(x => x.translation);
  for (const [lang, text] of [["km", "ឫស្សីហាលថ្ងៃបីសប្តាហ៍ហើយ"], ["zh", "竹子晒了三个星期"], ["th", "ไม้ไผ่ตากแดดสามสัปดาห์แล้ว"], ["ja", "竹を三週間乾かしました"]]) {
    s.setLine(p.id, l, { start: 2, end: 5, translation: text });
    const between = [...new Intl.Segmenter(lang, { granularity: "word" }).segment(text)].map(x => x.index);
    for (const at of [2.4, 3.1, 3.8, 4.6]) { s.splitLine(p.id, l, at); const [a, b] = parts(); assert.ok(a && b && a + b === text && between.includes(a.length), `${lang} at ${at}: ${a} | ${b}`); s.undoStep(p.id); }
  }
  s.setLine(p.id, l, { translation: "竹子很好。" }); const two = s.addLine(p.id, 6).line; s.setLine(p.id, two, { translation: "很结实。" }); s.joinLines(p.id, [l, two]); assert.deepEqual(parts(), ["竹子很好。很结实。"], "no space between Chinese sentences");
  s.setLine(p.id, l, { translation: "Bamboo" }); s.splitLine(p.id, l, 2.5); assert.deepEqual(parts(), ["", "Bamboo"], "one word stays whole");
  s.stop();
});

test("editing lines: add, split, join, move, delete, own recording, SRT for lines that are there; undo and redo", async () => {
  const s = service(), p = await s.create(video, { kind: "own", note: "" }), a = s.addLine(p.id, 2), l = a.line; assert.equal(a.project.lines.length, 1); assert.deepEqual([a.project.lines[0].start, a.project.lines[0].end], [2, 4.5]);
  let v = s.setLine(p.id, l, { text: "Hello my friend. How are you today?", translation: "សួស្តីមិត្តភក្តិ។ សុខសប្បាយទេថ្ងៃនេះ?", start: 1, end: 5 }); assert.deepEqual([v.lines[0].start, v.lines[0].end], [1, 5]);
  v = s.setLine(p.id, l, { end: 0.5 }); assert.equal(v.lines[0].end, 1.2, "a line never ends before it starts"); v = s.undoStep(p.id); assert.equal(v.lines[0].end, 5);
  v = s.splitLine(p.id, l, 2.9); assert.deepEqual(v.lines.map(x => [x.start, x.end, x.text, x.translation]), [[1, 2.9, "Hello my friend.", "សួស្តីមិត្តភក្តិ។"], [2.9, 5, "How are you today?", "សុខសប្បាយទេថ្ងៃនេះ?"]]);
  v = s.joinLines(p.id, v.lines.map(x => x.id)); assert.equal(v.lines.length, 1); assert.equal(v.lines[0].text, "Hello my friend. How are you today?"); v = s.undoStep(p.id); assert.equal(v.lines.length, 2); assert.ok(v.canUndo && v.canRedo); v = s.redoStep(p.id); assert.equal(v.lines.length, 1); v = s.undoStep(p.id);
  const srt = at("k.srt"); fs.writeFileSync(srt, toSrt([{ start: 1.1, end: 2.8, text: "មួយ" }, { start: 3, end: 5, text: "ពីរ" }, { start: 8, end: 9, text: "បី" }])); assert.deepEqual(s.peekSubs(p.id, srt), { lines: 3, late: 0, language: "km", first: "មួយ", as: "translation" });
  v = s.importSubs(p.id, srt, "translation"); assert.deepEqual(v.lines.map(x => [x.text, x.translation]), [["Hello my friend.", "មួយ"], ["How are you today?", "ពីរ"], ["", "បី"]]);
  const other = at("other.srt"); fs.writeFileSync(other, toSrt([{ start: 11, end: 13, text: "one" }, { start: 14, end: 15, text: "two" }])); assert.equal(s.peekSubs(p.id, other).late, 1); fs.writeFileSync(other, toSrt([{ start: 14, end: 15, text: "two" }])); assert.throws(() => s.importSubs(p.id, other, "original"), /after the end of the video/);
  const f = s.exportSubs(p.id, "translation", "vtt"); assert.match(path.basename(f), /\.km\.vtt$/); assert.equal(readSubs(fs.readFileSync(f, "utf8")).length, 3);
  const pcm = Buffer.concat([Buffer.alloc(24000), tone(1.2, 190, 24000), Buffer.alloc(24000)]), own = at("mine.wav"); writeWav(own, new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length >> 1), 24000);
  v = await s.ownVoice(p.id, v.lines[0].id, { file: own }); assert.equal(v.lines[0].voice!.from, "file"); near(v.lines[0].voice!.seconds, 1.3, 0.08, "seconds"); v = s.setLine(p.id, v.lines[0].id, { translation: "ផ្សេង" }); assert.equal(v.lines[0].state, "ok", "a recording is never old");
  v = await s.ownVoice(p.id, v.lines[1].id, { data: fs.readFileSync(own), ext: "wav" }); assert.equal(v.lines[1].voice!.from, "recording"); v = s.dropVoices(p.id, [v.lines[1].id]); assert.equal(v.lines[1].state, "none");
  v = s.setSpeaker(p.id, v.lines.map(x => x.id), s.addCharacter(p.id, { name: "Villain" }).characters.at(-1)!.id); assert.equal(new Set(v.lines.map(x => x.speaker)).size, 1);
  v = s.removeCharacter(p.id, v.lines[0].speaker); assert.ok(v.lines.every(x => v.characters.some(c => c.id === x.speaker))); assert.throws(() => s.removeCharacter(p.id, v.characters[0].id), /only character/);
  v = s.removeLines(p.id, [v.lines[0].id]); assert.equal(v.lines.length, 2); assert.throws(() => service().get("../../etc"), /cannot be opened/);
  // values that make no sense are put right
  v = s.patch(p.id, { subs: { size: 99, y: -5, color: "red" }, look: { fadeIn: 60 }, sound: { voice: 9, mode: "loud" as never } }); assert.deepEqual([v.subs.size, v.subs.y, v.subs.color, v.look.fadeIn, v.sound.voice, v.sound.mode], [14, 8, "#FFFFFF", 5, 2, "music"]);
  s.stop();
});

test("while a slow job runs, the user's changes stay", async () => {
  let go: () => void = () => undefined; const wait = new Promise<void>(r => { go = r; });
  const s = service({ ai: async (_x: unknown, _y: string, user: string) => { await wait; return { lines: [...user.split(/^LINES \(\d+\):$/m)[1].matchAll(/^(\d+)\. \[/gm)].map(m => ({ n: Number(m[1]), text: `AI ${m[1]}` })) }; } }), p = await s.create(video, { kind: "own", note: "" });
  const f = at("w.srt"); fs.writeFileSync(f, toSrt(["one", "two", "three"].map((text, i) => ({ start: i * 2, end: i * 2 + 1.5, text })))); const v = s.importSubs(p.id, f, "original"), job = s.translate(p.id);
  s.setLine(p.id, v.lines[1].id, { translation: "my own words" }); s.patch(p.id, { name: "New name" }); go();
  assert.deepEqual(await job, { done: 2, missing: 0 }); const r = s.view(p.id); assert.deepEqual(r.lines.map(l => l.translation), ["AI 1", "my own words", "AI 3"]); assert.equal(r.name, "New name"); s.stop();
});

test("listening with Gemini: its rough times are moved to where somebody really speaks", async () => {
  const { fakeGemini } = await import("./fixtures/fake-gemini.mjs" as string) as { fakeGemini(): Promise<{ base: string; state: { heard?: unknown }; close(): Promise<void> }> }, g = await fakeGemini();
  process.env.GOOGLE_GEMINI_BASE_URL = g.base;
  try {
    g.state.heard = { language: "en", lines: [{ start: 0, end: 2.2, text: "Good morning." }, { start: 2.2, end: 5, text: "Today we finish the roof." }, { start: 5.5, end: 8, text: "That is great news." }, { start: 8, end: 11, text: " I bring  the long bamboo. " }] };
    const s = service({ key: null, gemini: "k", ai: null, data: "d6" }), p = await s.create(video, { kind: "own", note: "" }), r = await s.listen(p.id, { with: "gemini", language: "", speakers: 0 });
    assert.deepEqual([r.lines, r.language], [4, "en"]); s.view(p.id).lines.forEach((l, i) => { assert.equal(l.text, TALK[i].text); near(l.start, TALK[i].start, 0.2, "start"); near(l.end, TALK[i].end, 0.2, "end"); });
    // Google's voices speak Khmer too, one request per line, and the way to speak is told beside the text
    s.setLine(p.id, s.view(p.id).lines[0].id, { translation: "សួស្តី។" }); assert.deepEqual(await s.makeVoices(p.id), { made: 1, failed: 0 }); assert.equal(s.view(p.id).lines[0].state, "ok");
    s.stop();
    await assert.rejects(hearWithGemini("x", 10, [], "", { models: null as never, engine: null as never, vad: "", geminiModel: "" }, {}), /needs your Gemini key/);
  } finally { delete process.env.GOOGLE_GEMINI_BASE_URL; await g.close(); }
});
