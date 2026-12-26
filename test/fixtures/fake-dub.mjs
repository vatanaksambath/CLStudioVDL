// Local stand-ins for the tests of the Dubbing Studio: Microsoft's voices, the downloads of the speech models, and a video in which people "speak".
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** npm test bundles the tests into another folder: then the files are found from the project folder. */
const fixture = n => [path.join(HERE, n), path.resolve("test/fixtures", n)].find(f => fs.existsSync(f));
export const ENGINE = fixture("fake-speech.cjs");
const listen = server => new Promise(r => server.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${server.address().port}`)));
const stop = server => new Promise(r => { server.closeAllConnections?.(); server.close(() => r()); });
const letters = t => [...t].filter(c => !/\p{M}|\s/u.test(c)).length;

/** A tone that goes up and down like speech (16 bit, one track). */
export function tone(seconds, hz, rate = 24000, loud = 0.35) {
  const n = Math.round(seconds * rate), b = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) { const t = i / rate, edge = Math.min(1, t / 0.02, (seconds - t) / 0.02); b.writeInt16LE(Math.round(32767 * loud * Math.max(0, edge) * (0.55 + 0.45 * Math.sin(2 * Math.PI * 3.6 * t)) * (Math.sin(2 * Math.PI * hz * t) + 0.3 * Math.sin(4 * Math.PI * hz * t)) / 1.3), i * 2); }
  return b;
}
const wav = (pcm, rate) => { const h = Buffer.alloc(44); h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40); return Buffer.concat([h, pcm]); };

const V = (ShortName, DisplayName, LocalName, Gender, StyleList) => ({ Name: `Microsoft Server Speech Text to Speech Voice (${ShortName})`, ShortName, DisplayName, LocalName, Gender, Locale: ShortName.split("-").slice(0, 2).join("-"), SampleRateHertz: "24000", VoiceType: "Neural", Status: "GA", ...(StyleList ? { StyleList } : {}) });
export const AZURE_LIST = [
  V("en-US-JennyNeural", "Jenny", "Jenny", "Female", ["cheerful", "sad", "excited", "calm"]), V("en-US-GuyNeural", "Guy", "Guy", "Male", ["angry", "sad", "newscast"]), V("en-GB-RyanNeural", "Ryan", "Ryan", "Male"), V("fr-FR-DeniseNeural", "Denise", "Denise", "Female"), V("fr-FR-HenriNeural", "Henri", "Henri", "Male"),
  V("km-KH-PisethNeural", "Piseth", "ពិសិដ្ឋ", "Male"), V("km-KH-SreymomNeural", "Sreymom", "ស្រីមុំ", "Female"), V("zh-CN-XiaoxiaoNeural", "Xiaoxiao", "晓晓", "Female", ["sad", "calm"]), { ...V("km-KH-OldNeural", "Old", "Old", "Male"), Status: "Deprecated" },
];
/** Microsoft's voice service. state.answer: a list of answers to give first, e.g. [{ status: 429, retry: 0 }]. */
export async function fakeAzure(key = "azure-good") {
  const state = { calls: [], answer: [], slow: 0, list: 0 };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", d => chunks.push(d)).on("end", () => {
      const end = (status, body = "", h = {}) => { res.writeHead(status, h); res.end(body); };
      if (req.headers["ocp-apim-subscription-key"] !== key) return end(401, "Access denied due to invalid subscription key or wrong API endpoint.");
      if (req.url === "/cognitiveservices/voices/list") { state.list++; return end(200, JSON.stringify(AZURE_LIST), { "Content-Type": "application/json" }); }
      if (req.url !== "/cognitiveservices/v1" || req.method !== "POST") return end(404);
      const ssml = Buffer.concat(chunks).toString(), voice = /<voice name="([^"]+)"/.exec(ssml)?.[1], style = /style="([^"]+)"/.exec(ssml)?.[1], text = ssml.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
      state.calls.push({ voice, style, text, ssml, format: req.headers["x-microsoft-outputformat"], type: req.headers["content-type"] });
      const a = state.answer.shift();
      if (a && a.status !== 200) return end(a.status, a.text ?? "", a.retry !== undefined ? { "Retry-After": String(a.retry) } : {});
      if (!AZURE_LIST.some(v => v.ShortName === voice) || !/xmlns="http:\/\/www\.w3\.org\/2001\/10\/synthesis"/.test(ssml)) return end(400, "Unsupported voice");
      if (/no voice for this/i.test(text)) return end(400, "The text cannot be spoken");
      const per = /^km/.test(voice) ? 8.5 : /^zh/.test(voice) ? 4.6 : 13.5, male = /Guy|Ryan|Henri|Piseth/.test(voice);
      const pcm = Buffer.concat([Buffer.alloc(24000 * 0.1 * 2), tone(0.15 + letters(text) / per, male ? 118 : 205), Buffer.alloc(24000 * 0.7 * 2)]);          // like the real ones: silence at the ends
      setTimeout(() => end(200, wav(pcm, 24000), { "Content-Type": "audio/wav" }), state.slow);
    });
  });
  const base = await listen(server);
  return { base, key, state, close: () => stop(server) };
}

/** The place where the speech models are downloaded: every archive is the same small one. state.cut: break off the next downloads after this many bytes; state.slow: ms per part. */
export async function fakeModels() {
  const archive = fs.readFileSync(fixture("speech-models.tar.bz2")), single = Buffer.from("stand-in for the speaker finder\n".repeat(40)), sum = b => crypto.createHash("sha256").update(b).digest("hex"), state = { asked: [], cut: 0, slow: 0, damaged: false };
  const server = http.createServer((req, res) => {
    const all = /\.tar\.bz2$/.test(req.url) ? archive : /\.onnx$/.test(req.url) ? single : null, from = Number(/^bytes=(\d+)-/.exec(req.headers.range ?? "")?.[1] ?? 0);
    if (!all) { res.writeHead(404); return res.end(); }          // the app also asks here for a new version, 15 seconds after its start: that is no download
    state.asked.push({ url: req.url, from });
    let body = all.subarray(from);
    if (state.damaged) { body = Buffer.from(body); body[body.length >> 1] ^= 255; }
    res.writeHead(from ? 206 : 200, { "Content-Type": "application/octet-stream", "Content-Length": body.length, "Accept-Ranges": "bytes", ...(from ? { "Content-Range": `bytes ${from}-${all.length - 1}/${all.length}` } : {}) });
    if (state.cut) { const n = state.cut; state.cut = 0; res.write(body.subarray(0, n)); return setTimeout(() => res.destroy(), 30); }
    const step = state.slow ? 100 : body.length; let at = 0;
    const next = () => { if (at >= body.length) return res.end(); res.write(body.subarray(at, (at += step))); setTimeout(next, state.slow); };
    next();
  });
  const base = await listen(server), ids = ["tiny", "base", "turbo", "omni", "music", "voices"];
  return { base, state, sums: { ...Object.fromEntries(ids.map(i => [i, sum(archive)])), speakers: sum(single) }, close: () => stop(server) };
}

/** `lines`: [{ start, end, hz, text, who }]. Writes the sound of these lines (stereo) with quiet "music", and the file that tells the stand-in engine what the tones mean. */
export function talk(dir, name, seconds, lines, { language = "en", music = 0.05, slow = 0 } = {}) {
  const rate = 48000, n = Math.round(seconds * rate), x = new Int16Array(n * 2), sound = path.join(dir, `${name}.wav`), say = path.join(dir, `${name}.json`);
  for (let i = 0; i < n; i++) { const m = Math.round(32767 * music * (Math.sin((2 * Math.PI * 523 * i) / rate) + Math.sin((2 * Math.PI * 659 * i) / rate)) / 2); x[i * 2] = m; x[i * 2 + 1] = -m; }
  for (const l of lines) { const t = tone(l.end - l.start, l.hz, rate, 0.4), at = Math.round(l.start * rate); for (let i = 0; i < t.length / 2 && at + i < n; i++) { const v = t.readInt16LE(i * 2); x[(at + i) * 2] += v; x[(at + i) * 2 + 1] += v; } }
  const b = wav(Buffer.from(x.buffer), rate); b.writeUInt16LE(2, 22); b.writeUInt32LE(rate * 4, 28); b.writeUInt16LE(4, 32);
  fs.writeFileSync(sound, b);
  fs.writeFileSync(say, JSON.stringify({ language, slow, lines: lines.map(({ hz, text, who }) => ({ hz, text, who })) }));
  return { sound, say, set: o => fs.writeFileSync(say, JSON.stringify({ ...JSON.parse(fs.readFileSync(say, "utf8")), ...o })) };
}
export const ffmpegRun = (ff, ...a) => new Promise((ok, no) => { const p = spawn(ff, ["-v", "error", "-y", ...a], { stdio: ["ignore", "ignore", "pipe"] }); let e = ""; p.stderr.on("data", d => (e += d)); p.on("close", c => (c ? no(new Error(e.slice(-800))) : ok())); });
