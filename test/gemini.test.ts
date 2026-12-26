// Gemini: the app must ask the address and the models that Google really serves. A small local server plays Google (same addresses, same answer shapes).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { BAD_KEY, BUSY, gemini, googleError, otherTextModels } from "../src/main/gemini";
import { makeAiJson } from "../src/main/grow/ai";
import { generateImage, pickImageModel } from "../src/main/music/images";
import { OmniProvider, estimateCost, omniSeconds } from "../src/main/music/videoProviders";
import { geminiSpeaker, pickVoiceModel, wav } from "../src/main/studio/tts";
import { sentence } from "../src/shared/errors";
import { DEFAULT_GEN, IMAGE_MODELS, NANO_BANANA_PRO, OMNI, currentModels } from "../src/shared/music";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gemini Zara's វីដេអូ-"));
const MODELS = ["gemini-flash-latest", "gemini-3.8-flash", "gemini-2.5-flash-image", "gemini-3.1-flash-image", "gemini-3.1-flash-lite-image", "gemini-3-pro-image", "gemini-nano-banana-2.1", "gemini-nano-banana-3", "gemini-3.8-flash-tts", "gemini-omni-1.2-flash"];
const seen: { method: string; path: string; body: any }[] = [];
let answer: (path: string, body: any) => { status?: number; json?: unknown; bytes?: Buffer };
const server = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", d => chunks.push(d)).on("end", () => {
    const p = new URL(req.url!, "http://x").pathname, text = Buffer.concat(chunks).toString(), body = text ? JSON.parse(text) : undefined;
    seen.push({ method: req.method!, path: p, body });
    const a = !p.startsWith("/v1beta/") ? { status: 404, json: { error: { code: 404, message: `models are not found for API version ${p.split("/")[1]}`, status: "NOT_FOUND" } } }
      : p === "/v1beta/models" ? { json: { models: MODELS.map(n => ({ name: `models/${n}` })) } } : answer(p, body);
    res.writeHead(a.status ?? 200, { "Content-Type": a.bytes ? "video/mp4" : "application/json" });
    res.end(a.bytes ?? JSON.stringify(a.json));
  });
});
before(async () => { await new Promise<void>(r => server.listen(0, "127.0.0.1", r)); process.env.GOOGLE_GEMINI_BASE_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`; });
after(() => { delete process.env.GOOGLE_GEMINI_BASE_URL; server.closeAllConnections(); server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const png = path.join(tmp, "scene 1.png");
fs.writeFileSync(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));

test("only one place makes the Gemini client", () => {
  const files = (fs.readdirSync("src", { recursive: true }) as string[]).filter(f => f.endsWith(".ts") && /new GoogleGenAI\(/.test(fs.readFileSync(path.join("src", f), "utf8")));
  assert.deepEqual(files.map(f => f.replace(/\\/g, "/")), ["main/gemini.ts"]);
});

test("texts: the standard model is asked on v1beta, the only place that has it", async () => {
  seen.length = 0;
  answer = () => ({ json: { candidates: [{ content: { role: "model", parts: [{ text: '{"words":["bamboo"]}' }] }, finishReason: "STOP" }] } });
  const ai = makeAiJson({ provider: "gemini", geminiModel: "gemini-flash-latest", claudeModel: "x" }, { geminiKey: "k" });
  const r = await ai(z.object({ words: z.array(z.string()) }), "You choose words", "bamboo house");
  assert.deepEqual(r.words, ["bamboo"]);
  assert.deepEqual(seen.map(x => x.path), ["/v1beta/models/gemini-flash-latest:generateContent"]);
});

test("errors of Google: one clear sentence instead of JSON text, the number stays", async () => {
  const says = async (status: number, message: string, reason = "") => {
    answer = () => ({ status, json: { error: { code: status, message, status: "X", details: reason ? [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason }] : [] } } });
    return gemini("AQ.cut-off").models.generateContent({ model: "gemini-flash-latest", contents: "hi" }).then(() => { throw new Error("It should have failed."); }, e => e as Error & { status: number });
  };
  // the real answers for an unknown key of the new kind (AQ.) and of the old kind (AIza), December 2026
  for (const [status, reason] of [[401, "ACCESS_TOKEN_TYPE_UNSUPPORTED"], [400, "API_KEY_INVALID"]] as const) {
    const e = await says(status, "API key not valid. Please pass a valid API key.", reason);
    assert.equal(e.message, BAD_KEY); assert.equal(e.status, status);
  }
  assert.equal((await says(403, "Your API key was reported as leaked. Please use another API key.")).message, "Google refuses this Gemini API key: Your API key was reported as leaked. Please use another API key.");
  assert.match((await says(429, "You exceeded your current quota.\n* Quota exceeded for metric: x")).message, /limit of your Gemini key is used up/);
  assert.equal((await says(400, "The picture is too big.")).message, "Google could not do this: The picture is too big.");
  // voices and videos: Google's library leaves the words out of its message, and Google sends a list for a wrong key of the old kind
  const voice = (status: number, json: unknown) => { answer = () => ({ status, json }); return gemini("AIza-wrong").interactions.create({ model: "x", input: "hi" }); };
  await assert.rejects(voice(400, [{ error: { code: 400, message: "API key not valid. Please pass a valid API key.", details: [{ reason: "API_KEY_INVALID" }] } }]), { message: BAD_KEY, status: 400 });
  await assert.rejects(voice(400, { error: { code: 400, message: "The text is too long." } }), { message: "Google could not do this: The text is too long.", status: 400 });
  await assert.rejects(voice(404, "<html>\nnothing here</html>"), { message: "Google could not do this: error 404", status: 404 });
  // other services (this is how Claude's library says it), and texts that are no JSON
  assert.equal(sentence('401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}'), "401 invalid x-api-key");
  for (const t of ["Add your key {here}", 'cut off {"error":{"mess']) assert.equal(sentence(t), t);
  const offline = new TypeError("fetch failed"); assert.equal(googleError(offline), offline);          // not an answer of Google
});

test("pictures: Nano Banana Pro under its current name; auto takes the newest fast model", async () => {
  seen.length = 0;
  answer = () => ({ json: { candidates: [{ content: { role: "model", parts: [{ inlineData: { mimeType: "image/png", data: fs.readFileSync(png).toString("base64") } }] }, finishReason: "STOP" }] } });
  const out = path.join(tmp, "out.png");
  await generateImage({ apiKey: "k", model: DEFAULT_GEN.imageModel, prompt: "a bamboo house", refs: [png], aspect: "9:16", out });
  assert.ok(fs.statSync(out).size > 50);
  assert.deepEqual(seen.map(x => x.path), ["/v1beta/models/gemini-3-pro-image:generateContent"]);
  assert.equal(seen[0].body.generationConfig.imageConfig.aspectRatio, "9:16");
  assert.equal(pickImageModel(MODELS), "gemini-nano-banana-2.1");
  assert.equal(pickImageModel(MODELS.filter(n => !/banana-2/.test(n))), "gemini-3.1-flash-image");
  assert.equal(pickImageModel(["gemini-3-pro-image", "gemini-nano-banana-3"]), "gemini-nano-banana-3");
  assert.equal(pickImageModel(["gemini-flash-latest"]), null);
  for (const [name] of IMAGE_MODELS) assert.ok(name === "auto" || MODELS.includes(name), name);
});

test("videos: Gemini Omni gets the picture as the first frame; the finished video is saved", async () => {
  seen.length = 0;
  const film = Buffer.from("a small film"); let asked = 0, tries = 0;
  answer = (p) => p === "/v1beta/interactions" ? { json: { id: "it1", status: "in_progress", steps: [] } }
    : p === "/v1beta/interactions/it1" ? { json: ++asked < 2 ? { id: "it1", status: "in_progress", steps: [] } : { id: "it1", status: "completed", steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", uri: "https://generativelanguage.googleapis.com/v1beta/files/abc123:download?alt=media" }] }] } }
    : ++tries < 2 ? { status: 503, json: { error: { code: 503, message: "try again" } } } : { bytes: film };
  const out = path.join(tmp, "clips", "scene 1.mp4");
  await new OmniProvider({ apiKey: "k", model: OMNI, waitMs: 5 }).animate({ image: png, prompt: "She lifts the bamboo pole", seconds: 8, aspect: "9:16", out });
  assert.deepEqual(fs.readFileSync(out), film);
  const b = seen[0].body;
  assert.equal(b.model, "gemini-omni-1.2-flash");
  assert.deepEqual(b.input.map((x: { type: string }) => x.type), ["image", "text"]);
  assert.equal(b.input[0].mime_type, "image/png");
  assert.match(b.input[1].text, /She lifts the bamboo pole/);
  assert.deepEqual(b.response_format, { type: "video", aspect_ratio: "9:16", duration: "8s", delivery: "uri" });
  assert.deepEqual(b.generation_config, { video_config: { task: "image_to_video" } });
  assert.equal(seen.filter(x => x.method === "POST").length, 1);
});

test("videos: a paid request is never sent twice, and problems are said in plain words", async () => {
  const run = (o: { model?: string; signal?: AbortSignal } = {}) => new OmniProvider({ apiKey: "k", model: o.model ?? OMNI, waitMs: 5 }).animate({ image: png, prompt: "x", seconds: 8, aspect: "16:9", out: path.join(tmp, "no.mp4"), signal: o.signal });
  const fail = (status: number, message: string) => { seen.length = 0; answer = () => ({ status, json: { error: { code: status, message } } }); };
  fail(500, "internal"); await assert.rejects(run(), /Gemini Omni: .*internal/); assert.equal(seen.length, 1);
  fail(429, "quota"); await assert.rejects(run(), /limit of your Gemini key/); assert.equal(seen.length, 1);
  fail(403, "billing"); await assert.rejects(run(), /key with billing/);
  fail(404, "no model"); await assert.rejects(run({ model: "gemini-omni-9" }), /does not know the video model "gemini-omni-9"/);
  answer = () => ({ json: { id: "it2", status: "failed", errors: [{ message: "The picture shows a child." }], steps: [] } });
  await assert.rejects(run(), /made no video: The picture shows a child/);
  answer = () => ({ json: { id: "it3", status: "in_progress", steps: [] } });
  const stop = new AbortController(); setTimeout(() => stop.abort(), 60);
  await assert.rejects(run({ signal: stop.signal }), /cancelled/);
  await assert.rejects(new OmniProvider({ apiKey: "", model: OMNI }).animate({ image: png, prompt: "x", seconds: 8, aspect: "9:16", out: "x" }), /Add your Gemini API key/);
  assert.ok(!fs.existsSync(path.join(tmp, "no.mp4")));
});

test("Gemini is busy (503): the app tries again, and another model writes the text", async () => {
  const waits = BUSY.waits, said: string[] = []; BUSY.waits = [5, 5, 5, 5, 5]; BUSY.say = t => { said.push(t); };
  const text = (config = {}) => gemini("key-1").models.generateContent({ model: "gemini-flash-latest", contents: "hi", config }), models = () => seen.filter(x => x.path.includes(":generate")).map(x => /models\/(.*):/.exec(x.path)![1]);
  const good = { json: { candidates: [{ content: { role: "model", parts: [{ text: "done" }] }, finishReason: "STOP" }] } }, no = (code: number, message = "This model is currently experiencing high demand.") => ({ status: code, json: { error: { code, message, status: "UNAVAILABLE" } } });
  const list = ["models/gemini-flash-latest", "models/gemini-3.8-flash", "models/gemini-3.10-flash", "models/gemini-3.8-flash-lite", "models/gemini-3.8-flash-tts", "models/gemini-3.1-flash-image", "models/gemini-2.5-flash"];
  assert.deepEqual(otherTextModels(list, "gemini-flash-latest"), ["gemini-3.8-flash", "gemini-3.8-flash-lite", "gemini-2.5-flash"], "the newest one is the busy one"); assert.equal(otherTextModels(list, "gemini-3.8-flash")[0], "gemini-3.10-flash");
  try {
    let n = 0; seen.length = 0; answer = p => (p.includes(":generate") && ++n < 2 ? no(503) : good); assert.equal((await text()).text, "done"); assert.deepEqual(models(), ["gemini-flash-latest", "gemini-flash-latest"]);          // a question of the stopped video test can still arrive here
    MODELS.push("gemini-3.9-flash"); seen.length = 0; answer = p => (/flash-latest|3\.9/.test(p) ? no(503) : good); assert.equal((await text()).text, "done"); assert.equal(models().at(-1), "gemini-3.8-flash"); assert.match(said.at(-1)!, /with gemini-3\.8-flash/);
    seen.length = 0; answer = p => (/flash-latest/.test(p) ? no(429, "limit") : good); assert.equal((await text()).text, "done"); assert.deepEqual(models(), ["gemini-flash-latest", "gemini-3.8-flash"], "every model has its own limit");
    seen.length = 0; answer = () => no(503); await assert.rejects(text(), (e: Error & { status?: number }) => e.status === 503 && /tried 5 times, also with gemini-3\.8-flash\. This is a problem of Google/.test(e.message)); assert.equal(models().length, 5);
    seen.length = 0; answer = () => no(400, "bad picture"); await assert.rejects(text(), /could not do this: bad picture/); assert.equal(models().length, 1, "another problem is said at once");
    // a picture keeps its model: the model decides the look and the price
    seen.length = 0; answer = () => no(503); await assert.rejects(gemini("key-1").models.generateContent({ model: "gemini-3-pro-image", contents: "a hut" }), /too much to do/); assert.deepEqual([...new Set(models())], ["gemini-3-pro-image"]);
    // Stop works while it waits
    BUSY.waits = [60_000]; const stop = new AbortController(), t = Date.now(), run = text({ abortSignal: stop.signal }); setTimeout(() => stop.abort(), 60); await assert.rejects(run, /abort/i); assert.ok(Date.now() - t < 5000);
  } finally { BUSY.waits = waits; BUSY.say = () => {}; const i = MODELS.indexOf("gemini-3.9-flash"); if (i >= 0) MODELS.splice(i, 1); }
});

test("voices: new models get the words and the way to say them apart, older ones together", async () => {
  const pcm = Buffer.alloc(4800, 7), out = path.join(tmp, "voice", "v1.wav"), sound = (mime_type: string, data: Buffer, more = {}) => ({ json: { id: "v", status: "completed", steps: [{ type: "model_output", content: [{ type: "audio", mime_type, data: data.toString("base64"), ...more }] }] } });
  assert.equal(pickVoiceModel([...MODELS, "gemini-3.8-flash-lite-tts", "gemini-2.5-pro-preview-tts"]), "gemini-3.8-flash-tts");
  seen.length = 0; answer = () => sound("audio/wav", wav(pcm, 24000));
  const mine = () => seen.filter(x => !x.path.startsWith("/v1beta/interactions/"));          // a question of the stopped video test can still arrive here
  const auto = geminiSpeaker("key-1", "auto", "a warm voice");
  await auto("Bamboo is strong.", "Kore", out);
  assert.deepEqual(mine().map(x => x.path), ["/v1beta/models", "/v1beta/interactions"]);
  assert.deepEqual(mine()[1].body, { model: "gemini-3.8-flash-tts", input: [{ type: "text", text: "Bamboo is strong.", annotations: [{ type: "speech_metadata", style: "a warm voice" }] }], response_format: { type: "audio" }, generation_config: { speech_config: [{ voice: "Kore" }] } });
  assert.deepEqual(fs.readFileSync(out), wav(pcm, 24000), "a finished sound file is kept as it is");
  await auto("Again.", "Puck", out); assert.equal(seen.filter(x => x.path === "/v1beta/models").length, 1, "the list is read once per key");
  answer = () => sound("audio/l16", pcm, { sample_rate: 16000 });
  await geminiSpeaker("key-1", "gemini-2.5-flash-preview-tts", "a warm voice")("Hello.", "Kore", out);
  assert.equal(mine().at(-1)!.body.input, "Say in a warm voice: Hello.");
  assert.deepEqual(fs.readFileSync(out), wav(pcm, 16000), "raw sound becomes a sound file with the right speed");
  answer = () => ({ status: 429, json: { error: { code: 429, message: "quota" } } });
  await assert.rejects(geminiSpeaker("key-1", "gemini-3.8-flash-tts", "x")("Hi.", "Kore", out, AbortSignal.timeout(4000)), /voice limit|Stopped/);
  answer = () => sound("audio/wav", Buffer.alloc(0));
  await assert.rejects(geminiSpeaker("key-1", "gemini-3.8-flash-tts", "x")("Hi.", "Kore", out), /no sound/);
});

test("settings from older versions get the models that took the place of the closed ones", () => {
  const m = (imageModel: string, veoModel: string) => currentModels({ imageModel, veoModel });
  assert.deepEqual(m("gemini-3-pro-image-preview", "veo-3.1-fast-generate-preview"), { imageModel: NANO_BANANA_PRO, veoModel: OMNI });
  assert.deepEqual(m("gemini-3.1-flash-image-preview", ""), { imageModel: "gemini-3.1-flash-image", veoModel: OMNI });
  assert.deepEqual(m("auto", " gemini-omni-1.1-flash "), { imageModel: "auto", veoModel: "gemini-omni-1.1-flash" });
  assert.deepEqual(m("gemini-nano-banana-3", OMNI), { imageModel: "gemini-nano-banana-3", veoModel: OMNI });
  assert.deepEqual([omniSeconds(1), omniSeconds(8), omniSeconds(40)], [3, 8, 15]);
  assert.match(estimateCost("veo", 4, 8, "std"), /4 Gemini Omni clips × 8 s = 32 s/);
});
