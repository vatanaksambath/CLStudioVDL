// The speech process: unpacking and downloading models, jobs and "Stop", and the rules that turn heard words into lines with times and speakers.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { SpeechProcess } from "../src/main/speech/client";
import { MODELS, SpeechModels, sha256 } from "../src/main/speech/models";
import { untarBz2 } from "../src/main/speech/unpack";
import { chunksOf, genderOf, groupVoices, isNoise, joinTexts, languageOf, linesFromLetters, linesFromSentences, linesPerSpeaker, looksBroken, pitchOf, placeTexts, sentences, tidy, womanScore } from "../src/main/speech/lines";
import { ENGINE, fakeModels, talk } from "./fixtures/fake-dub.mjs";
import { ffmpeg } from "../src/main/music/ffmpeg";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "speech Zara's វីដេអូ-")), at = (...n: string[]) => path.join(tmp, ...n), WORKER = at("speech.js"), VAD = path.resolve("assets/speech/silero_vad.onnx");
let models: Awaited<ReturnType<typeof fakeModels>>;
before(async () => {
  await build({ entryPoints: ["src/main/speech/worker.ts"], outfile: WORKER, bundle: true, platform: "node", format: "cjs", external: ["sherpa-onnx-node"], logLevel: "warning" });
  models = await fakeModels();
  process.env.FAS_SPEECH_ENGINE = ENGINE;
});
after(async () => { await models.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const TALK = [
  { start: 0.6, end: 2.4, hz: 200, text: "Good morning.", who: 0 }, { start: 2.8, end: 4.6, hz: 212, text: "The roof is ready today.", who: 0 },
  { start: 5.6, end: 7.4, hz: 112, text: "That is great news.", who: 1 }, { start: 7.9, end: 10.1, hz: 120, text: "I bring the long bamboo.", who: 1 },
  { start: 12, end: 14, hz: 200, text: "Good morning.", who: 0 },
];
const raw16 = async (sound: string, out: string) => { await ffmpeg(["-i", sound, "-f", "s16le", "-ar", "16000", "-ac", "1", out]); return out; };

test("model archives: only the wanted files are unpacked, and a damaged archive is noticed", () => {
  const archive = path.resolve("test/fixtures/speech-models.tar.bz2"), dir = at("unpacked"); fs.mkdirSync(dir);
  const want = ["base-encoder.int8.onnx", "base-tokens.txt"], shares: number[] = [];
  const got = untarBz2(archive, dir, n => (want.includes(path.basename(n)) ? path.basename(n) : null), { count: 2, onProgress: x => shares.push(x) });
  assert.deepEqual([...got].sort(), want);
  assert.deepEqual(fs.readdirSync(dir).sort(), want);
  assert.equal(fs.readFileSync(path.join(dir, "base-tokens.txt"), "utf8"), "stand-in for base-tokens.txt\n");
  const bad = Buffer.from(fs.readFileSync(archive)); bad[bad.length >> 1] ^= 0x55; fs.writeFileSync(at("bad.tar.bz2"), bad);
  assert.throws(() => untarBz2(at("bad.tar.bz2"), dir, n => path.basename(n)), /damaged/);
  fs.writeFileSync(at("short.tar.bz2"), fs.readFileSync(archive).subarray(0, 300));
  assert.throws(() => untarBz2(at("short.tar.bz2"), dir, n => path.basename(n)), /damaged/);
  // a file name must never lead out of the folder
  assert.equal(untarBz2(archive, dir, () => null).length, 0);
});

test("models: download, go on after a broken connection, damaged files, removing", async () => {
  const p = new SpeechProcess(WORKER, 500), m = new SpeechModels(at("models"), p, { home: models.base, sums: models.sums }), steps: string[] = [];
  assert.equal(m.list().length, MODELS.length); assert.ok(m.list().every(x => !x.ready && x.mb > 0));
  models.state.cut = 200;
  const dir = await m.get("base", { onProgress: (_x, what) => { if (steps.at(-1) !== what) steps.push(what); } });
  assert.deepEqual(fs.readdirSync(dir).sort(), ["base-decoder.int8.onnx", "base-encoder.int8.onnx", "base-tokens.txt", "ready.json"]);
  assert.deepEqual(steps, ["download", "unpack"]);
  assert.deepEqual(models.state.asked.map(x => x.from), [0, 200], "the second try goes on where the first one stopped");
  assert.ok(m.ready("base")); assert.ok(!m.ready("tiny"));
  assert.equal(await m.get("base"), dir); assert.equal(models.state.asked.length, 2, "nothing is downloaded twice");
  // two parts of the app that need it at the same time share one download
  const [a, b] = await Promise.all([m.get("speakers"), m.get("speakers")]);
  assert.equal(a, b); assert.equal(models.state.asked.length, 3);
  models.state.damaged = true;
  await assert.rejects(m.get("music"), /damaged/);
  models.state.damaged = false;
  await m.get("music"); assert.ok(m.ready("music"));
  // a file that is gone makes the model "not there"
  fs.rmSync(path.join(dir, "base-tokens.txt")); assert.ok(!m.ready("base"));
  m.remove("music"); assert.ok(!m.ready("music")); assert.ok(!fs.existsSync(m.folder("music")));
  // stop in the middle
  models.state.slow = 60;
  const ctl = new AbortController(), job = m.get("voices", { signal: ctl.signal, onProgress: () => ctl.abort() });
  await assert.rejects(job, /cancelled/); models.state.slow = 0; assert.ok(!m.ready("voices"));
  await m.get("voices"); assert.ok(m.ready("voices"));
  await assert.rejects(new SpeechModels(at("m2"), p, { home: `${models.base}/wrong`, sums: { ...models.sums, speakers: "0" } }).get("speakers"), /damaged/);
  p.stop();
});

test("the sums of all models are written down, and the check sum of a file is right", async () => {
  for (const m of MODELS) { assert.match(m.sha256, /^[0-9a-f]{64}$/, m.id); assert.ok(m.files.length && m.mb && m.disk, m.id); assert.ok(m.files.every(f => /^[\w.-]+$/.test(f))); }
  assert.equal(new Set(MODELS.map(m => m.url)).size, MODELS.length);
  assert.equal(await sha256(path.resolve("test/fixtures/speech-models.tar.bz2")), "20cc6e7d4e81d1c081139cfcbedfe5c9e88142a2d4d3cd85a73a2f36f875dbac");
});

test("speech process: hears lines with exact times, sorts the speakers, takes the voices out, speaks", async () => {
  const p = new SpeechProcess(WORKER, 500), m = new SpeechModels(at("models3"), p, { home: models.base, sums: models.sums }), t = talk(tmp, "talk", 15, TALK), sound = await raw16(t.sound, at("talk.raw"));
  process.env.FAS_SPEECH_SAY = t.say;
  assert.equal((await p.run("about", {})).version, "test");
  const r = await p.run("listen", { sound, vad: VAD, kind: "whisper", dir: await m.get("base"), name: "base", language: "", threads: 2 });
  assert.equal(r.language, "en"); assert.equal(r.unclear, 0);
  const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 0.2, `${what}: ${a} is not ${b}`);
  assert.deepEqual(r.lines.map(l => l.text), TALK.map(l => l.text));
  r.lines.forEach((l, i) => { near(l.start, TALK[i].start, "start"); near(l.end, TALK[i].end, "end"); });
  const who = await p.run("who", { sound, vad: VAD, model: path.join(await m.get("speakers"), MODELS.find(x => x.id === "speakers")!.files[0]), lines: r.lines, count: 0, threads: 2 });
  assert.deepEqual(who.people.map(x => x.gender), ["female", "male"]);
  assert.deepEqual(linesPerSpeaker(r.lines, who.parts).map(l => l.speaker), [0, 0, 1, 1, 0]);
  // a language that this model cannot write: it stops at once and says which one it is
  t.set({ language: "km" });
  const km = await p.run("listen", { sound, vad: VAD, kind: "whisper", dir: await m.get("base"), name: "base", language: "", threads: 2, skip: ["km"] });
  assert.equal(km.language, "km"); assert.equal(km.lines.length, 0);
  const om = await p.run("listen", { sound, vad: VAD, kind: "letters", dir: await m.get("omni"), name: "", language: "", threads: 2 });
  assert.deepEqual(om.lines.map(l => l.text), TALK.map(l => l.text.replace(/\./g, "")));
  om.lines.forEach((l, i) => { near(l.start, TALK[i].start, "start"); near(l.end, TALK[i].end, "end"); });
  // voices out of the music: 15 seconds of stereo sound
  await ffmpeg(["-i", t.sound, "-f", "s16le", "-ar", "44100", "-ac", "2", at("all.raw")]);
  const dir = await m.get("music"), sep = await p.run("separate", { sound: at("all.raw"), out: at("music.raw"), voices: at("voices.raw"), vocals: path.join(dir, "vocals.int8.onnx"), music: path.join(dir, "accompaniment.int8.onnx"), threads: 2 });
  near(sep.seconds, 15, "length");
  const level = (f: string, channels: number, from: number, to: number) => { const b = fs.readFileSync(f), x = new Int16Array(b.buffer, b.byteOffset, b.length >> 1).subarray(from * 44100 * channels, to * 44100 * channels); return Math.sqrt(x.reduce((s, v) => s + (v / 32768) ** 2, 0) / x.length); };
  assert.ok(level(at("voices.raw"), 1, 1, 2) > 0.1 && level(at("voices.raw"), 1, 10.5, 11.5) < 0.002, "the voices alone");
  assert.ok(Math.abs(level(at("music.raw"), 2, 1, 2) - level(at("music.raw"), 2, 10.5, 11.5)) < 0.003, "the music is the same with and without somebody speaking");
  assert.equal(fs.statSync(at("music.raw")).size, fs.statSync(at("all.raw")).size); assert.equal(fs.statSync(at("voices.raw")).size, fs.statSync(at("all.raw")).size / 2);
  const s = await p.run("speak", { text: "Bonjour à tous", voice: 5, language: "fr", speed: 1, dir: await m.get("voices"), out: at("say", "one.wav"), threads: 2 });
  assert.ok(s.seconds > 0.5 && fs.statSync(at("say", "one.wav")).size > 40_000);
  p.stop();
});

test("speech process: jobs wait for each other, Stop works at once, a crash is explained and the next job runs", async () => {
  const p = new SpeechProcess(WORKER, 300), m = new SpeechModels(at("models3"), p, { home: models.base, sums: models.sums }), t = talk(tmp, "talk2", 15, TALK, { slow: 1500 }), sound = await raw16(t.sound, at("talk2.raw"));
  process.env.FAS_SPEECH_SAY = t.say;
  const job = { sound, vad: VAD, kind: "whisper" as const, dir: await m.get("base"), name: "base", language: "en", threads: 2 }, ctl = new AbortController(), t0 = Date.now();
  const slow = p.run("listen", job, { signal: ctl.signal }), waiting = p.run("listen", job, { signal: ctl.signal }), last = p.run("about", {});
  setTimeout(() => ctl.abort(), 400);
  await assert.rejects(slow, /cancelled/); await assert.rejects(waiting, /cancelled/);
  assert.equal((await last).version, "test", "the job behind them still runs"); assert.ok(Date.now() - t0 < 1400, "it does not wait for the end of the work");
  await assert.rejects(p.run("about", {}, { signal: AbortSignal.abort() }), /cancelled/);
  t.set({ slow: 0, crash: true });
  await assert.rejects(p.run("listen", job), /speech engine stopped.*memory/s);
  t.set({ crash: false });
  assert.equal((await p.run("listen", job)).lines.length, 5);
  await assert.rejects(p.run("listen", { ...job, dir: await m.get("tiny"), name: "nothing" }), /nothing-encoder/);
  await assert.rejects(new SpeechProcess(at("no.js")).run("about", {}), /missing/);
  p.stop();
});

test("texts are put into the real pauses, and nobody has to speak impossibly fast", () => {
  const speech = [{ start: 1, end: 3 }, { start: 3.6, end: 5 }, { start: 7, end: 9.5 }];
  assert.deepEqual(placeTexts(["Good morning my friends.", "How are you?", "Today we build a new roof."], speech, [3.4, 5.2, null]), [{ start: 1, end: 3 }, { start: 3.6, end: 5 }, { start: 7, end: 9.5 }]);
  // rough times (1 second wrong) still find the right pause
  assert.deepEqual(placeTexts(["Good morning my friends.", "How are you?", "Today we build a new roof."], speech, [2.6, 6.1, null]).map(s => s.start), [1, 3.6, 7]);
  // more sentences than pauses: shared out by length, in order, without gaps of zero
  const many = placeTexts(["One two three.", "Four.", "Five six seven eight."], [{ start: 0, end: 6 }], [null, null, null]);
  assert.ok(many.every((s, i) => s.end > s.start + 0.3 && (!i || s.start >= many[i - 1].end - 1e-6)), JSON.stringify(many));
  assert.deepEqual(linesFromSentences({ text: "", segment_texts: ["Hello there.", "Come in."], segment_timestamps: [0, 2.2], segment_durations: [2, 1.2] }, [{ start: 10.2, end: 12 }, { start: 12.7, end: 13.6 }], 10), [{ start: 10.2, end: 12, text: "Hello there." }, { start: 12.7, end: 13.6, text: "Come in." }]);
});

test("letters with times become lines at every pause; Khmer stays together, words get spaces", () => {
  const word = (w: string, t: number) => [...w].map((c, i) => [c, t + i * 0.08] as const), all = [...word("ជំរាបសួរ", 0.2), ...word("ខ្ញុំ", 1.9)];
  const km = linesFromLetters({ text: "", tokens: all.map(x => x[0]), timestamps: all.map(x => x[1]) }, [{ start: 5.1, end: 6.1 }, { start: 6.8, end: 7.4 }], 5);
  assert.deepEqual(km.map(l => l.text), ["ជំរាបសួរ", "ខ្ញុំ"]); assert.ok(km[0].end < km[1].start);
  const en = "we go now".split("").map((c, i) => [c, i * 0.1] as const), l = linesFromLetters({ text: "", tokens: en.map(x => x[0]), timestamps: en.map(x => x[1]) }, [{ start: 0, end: 1 }], 0);
  assert.deepEqual(l.map(x => x.text), ["we go now"]);
});

test("nonsense of the recognizer is found: endless repeats, invented endings, noises", () => {
  assert.ok(looksBroken("1.9.2.1.9.2.1.9.2.1.9.2.1.9.2.1.9.2.")); assert.ok(!looksBroken("Today we are going to finish the roof of our house.")); assert.ok(!looksBroken("ស្ពានកំពុងចម្លងអ្នកលឿងនៅព្រៃវែង"));
  assert.ok(isNoise({ start: 1, end: 2, text: "Thanks for watching!" })); assert.ok(isNoise({ start: 1, end: 5, text: "[Music]" })); assert.ok(isNoise({ start: 0, end: 1, text: "♪♪" })); assert.ok(!isNoise({ start: 0, end: 3, text: "Thank you, my friend." }));
  assert.deepEqual(tidy([{ start: 3, end: 5, text: "b" }, { start: 1, end: 3.4, text: " a " }]), [{ start: 1, end: 3, text: "a" }, { start: 3, end: 5, text: "b" }]);
  assert.deepEqual(sentences("Hello. How are you? 你好。我们走！ សួស្តី។ ខ្ញុំទៅ។"), ["Hello.", "How are you?", "你好。", "我们走！", "សួស្តី។", "ខ្ញុំទៅ។"]);
  assert.equal(joinTexts("你好。", "走吧"), "你好。走吧"); assert.equal(joinTexts("Hello.", "Go."), "Hello. Go.");
  assert.deepEqual(chunksOf([{ start: 0, end: 10 }, { start: 11, end: 20 }, { start: 26, end: 40 }, { start: 41, end: 110 }]).map(c => [c[0].start, c.at(-1)!.end]), [[0, 20], [26, 40], [41, 64], [64, 87], [87, 110]]);
});

test("languages are known by their letters", () => {
  for (const [t, c] of [["ជំរាបសួរអ្នកទាំងអស់គ្នា", "km"], ["ສະບາຍດີ", "lo"], ["မင်္ဂလာပါ", "my"], ["สวัสดีครับ", "th"], ["我们今天去", "zh"], ["これは竹の家です", "ja"], ["안녕하세요", "ko"], ["Hello my friend", ""], ["", ""]]) assert.equal(languageOf(t), c, t);
});

test("voices are sorted by person, also when the number of people is given", () => {
  const v = (a: number, b: number, c: number) => [a, b, c], P = [v(1, 0.1, 0), v(0.05, 1, 0.1), null, v(0.95, 0.12, 0.05), v(0.1, 0.97, 0), v(0, 0.1, 1)], sec = [3, 3, 0.3, 2, 2, 4];
  assert.deepEqual(groupVoices(P, sec), [0, 1, 1, 0, 1, 2]);
  assert.equal(new Set(groupVoices(P, sec, 2)).size, 2); assert.equal(new Set(groupVoices(P, sec, 1)).size, 1);
  assert.deepEqual(groupVoices([null, null], [0.2, 0.2]), [0, 0]); assert.deepEqual(groupVoices([], []), []);
  const wave = (hz: number) => Float32Array.from({ length: 16000 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * hz * i) / 16000) + 0.15 * Math.sin((4 * Math.PI * hz * i) / 16000));
  for (const [hz, g] of [[110, "male"], [205, "female"]] as const) { const p = pitchOf(wave(hz)); assert.ok(Math.abs(p - hz) < 4, `${p}`); assert.equal(genderOf(p), g); }
  assert.equal(pitchOf(new Float32Array(16000)), 0); assert.equal(genderOf(0), "unknown");
  // music that plays on between the words (330 Hz, most of the time) is not the voice
  const words = Float32Array.from({ length: 48000 }, (_, i) => (i % 12000 < 3600 ? 0.3 * Math.sin((2 * Math.PI * 120 * i) / 16000) + 0.15 * Math.sin((2 * Math.PI * 240 * i) / 16000) : 0) + 0.06 * Math.sin((2 * Math.PI * 330 * i) / 16000));
  assert.ok(Math.abs(pitchOf(words) - 120) < 5, `${pitchOf(words)}`);
  // the voice prints of two free voices (AI, no real person): they decide, not the height, because a man who shouts is as high as a woman
  const [her, him] = ["+vwp9cUWEigY2+srzcXhTSMCzsIyIyX45eTy1g7h4govELngFDgERsb++QfNNdYcFeJEDPcjI88lyukDDtbz+jb9CtLX6/8PFBL7A/0f9epAJQwXBez19hS9NiIDHPUkOQP8KyX+HxT0/j78f/3hAOAKEAQQ8gsc4AdKIgb+m07xyAwsC0Q09M4ntv0Q+dDgDGrmxPj5I/wWAsIcD90A+inkDhnEFOzQxLY0SB76DQILuNMT/SAgHQUXRtkQGeHt", "9+QPvKMYAV/fyfDxqQub8zEbBt/tzzHa5f8j9W8OLhvY2YHOYgMcA2X5GOBB/QhQ0PrF1bvb6f/zwzTzHfcoUCU+B8mjJtUb7eQ139EP5+9BV/UkOuK/F7DuLfkG86L38w/k6g3h/tsfBQsjDMUX6dgi/EYXJz/+4aC+ty5H1KgC97njFyejJTD5xfpH4ebpDkgxWtW4X6z47+nULSjw0i4r+LTZ1RzsvNwr+BK9FPL6PCY0y+MU3OAg1ezL/u7m"].map(x => Int8Array.from(Buffer.from(x, "base64")));
  assert.ok(womanScore([her], [2])! > 0.3); assert.ok(womanScore([him], [2])! < -0.3); assert.equal(womanScore([null, [1, 2, 3]], [1, 1]), null);
  assert.equal(genderOf(240, womanScore([him, null], [2, 0.3])), "male"); assert.equal(genderOf(140, womanScore([her], [1])), "female"); assert.equal(womanScore([her, him], [9, 1])! > 0, true);
  // a line in which two people speak is cut between their sentences
  const two = linesPerSpeaker([{ start: 0, end: 5, text: "Are you ready? Yes, I am." }], [[{ start: 0, end: 2, speaker: 0 }, { start: 2.6, end: 5, speaker: 1 }]]);
  assert.deepEqual(two.map(l => [l.text, l.speaker, l.start, l.end]), [["Are you ready?", 0, 0, 2], ["Yes, I am.", 1, 2.6, 5]]);
  assert.deepEqual(linesPerSpeaker([{ start: 0, end: 5, text: "One sentence only" }], [[{ start: 0, end: 2, speaker: 0 }, { start: 2.6, end: 5, speaker: 1 }]]).map(l => l.speaker), [1]);
});
