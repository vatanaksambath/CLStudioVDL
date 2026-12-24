// A local stand-in for Gemini, for the click-through test of the Repurpose Studio: it "hears" videos, writes texts as JSON, translates and speaks.
// The answers have the shape of the real service. The app reaches it through GOOGLE_GEMINI_BASE_URL (a setting of Google's own SDK).
import http from "node:http";

const EN = ["I wanted a house where I can hear the rain.", "So I went into the forest with a knife and a rope.", "Bamboo grows faster than any tree, and that is the secret.", "Every pole must dry for three weeks before I use it.",
  "If it is still green, the whole roof moves later.", "This knot holds more than two hundred kilos.", "On the first day my neighbours laughed.", "On day forty they asked me for the plan."];
const ZH = ["我想要一个能听见雨声的房子", "所以我带着一把刀和一根绳子进了森林", "竹子比任何树都长得快", "每根竹子都要晒三个星期", "如果还是绿的，屋顶以后会变形", "这个结能承受两百多公斤", "第一天邻居们都笑我", "第四十天他们来问我要图纸"];
const SAY = ["Dry bamboo is lighter than wood, and stronger than you think. That is why the roof can be so big. Watch how the rope goes around twice.", "Two hundred kilos on one knot. No nails, no glue. The secret is in the last turn of the rope.",
  "Three weeks in the sun. If you skip this, the roof moves after the first rain. Most people learn it the hard way."];
const HOOKS = ["She built it with bamboo and one knife", "This knot holds 200 kilos", "Why bamboo must dry for 3 weeks", "Day 40: the neighbours want the plan", "A roof that sings in the rain"];

/** A few seconds of a voice-like tone with pauses between the sentences (16 bit, 24 kHz). */
function speech(text) {
  const rate = 24000, parts = text.split(/(?<=[.!?。！？])\s*/).filter(Boolean), all = [];
  for (const p of parts) {
    const n = Math.round(rate * Math.max(0.8, p.length / 15)), b = Buffer.alloc((n + rate * 0.3) * 2);
    for (let i = 0; i < n; i++) { const t = i / rate; b.writeInt16LE(Math.round(7000 * Math.max(0, Math.sin(2 * Math.PI * 3.5 * t)) * (Math.sin(2 * Math.PI * 170 * t) + 0.5 * Math.sin(2 * Math.PI * 340 * t))), i * 2); }
    all.push(b);
  }
  return Buffer.concat(all);
}

const wavFile = pcm => { const h = Buffer.alloc(44); h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(24000, 24); h.writeUInt32LE(48000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40); return Buffer.concat([h, pcm]); };

export async function fakeGemini() {
  const state = { chinese: false, calls: [], down: false, heard: null, dub: {}, short: {}, slow: 0 };          // dub, short: translations and shorter texts for the Dubbing Studio, by the text they are made from
  let base = "";
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x"), chunks = [];
    const json = (o, status = 200, headers = {}) => { res.writeHead(status, { "Content-Type": "application/json", ...headers }); res.end(JSON.stringify(o)); };
    req.on("data", d => chunks.push(d));
    req.on("end", () => {
      if (state.down) return json({ error: { code: 429, message: "Quota exceeded", status: "RESOURCE_EXHAUSTED" } }, 429);
      const file = { name: "files/a1", uri: `${base}/v1beta/files/a1`, mimeType: "audio/mpeg", state: "ACTIVE" };
      if (u.pathname === "/upload/v1beta/files") return json({}, 200, { "x-goog-upload-url": `${base}/put`, "x-goog-upload-status": "active" });
      if (u.pathname === "/put") return json({ file }, 200, { "x-goog-upload-status": "final" });
      if (u.pathname === "/v1beta/files/a1") return json(file);
      if (u.pathname === "/v1beta/models") return json({ models: ["gemini-flash-latest", "gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts", "gemini-3.1-flash-tts-preview", "gemini-2.5-pro-preview-tts"].map(n => ({ name: `models/${n}`, displayName: n })) });
      if (u.pathname === "/v1beta/interactions" && req.method === "POST") {          // voices: the new models speak every word of the text, the note beside it says how
        const b = JSON.parse(Buffer.concat(chunks).toString()), line = typeof b.input === "string" ? b.input : b.input.map(x => x.text).join(" "), style = Array.isArray(b.input) ? b.input[0].annotations?.[0]?.style : undefined;
        if (!/tts/.test(b.model) || b.response_format?.type !== "audio" || !b.generation_config?.speech_config?.[0]?.voice) return json({ error: { code: 400, message: "not a voice request" } }, 400);
        state.calls.push({ model: b.model, sys: "voice", user: line, style, voice: b.generation_config.speech_config[0].voice });
        return json({ id: `v${state.calls.length}`, status: "completed", model: b.model, steps: [{ type: "model_output", content: [{ type: "audio", mime_type: "audio/wav", data: wavFile(speech(line)).toString("base64") }] }] });
      }
      if (!/:generateContent$/.test(u.pathname)) return json({ error: { code: 404, message: `not faked: ${u.pathname}` } }, 404);
      const b = JSON.parse(Buffer.concat(chunks).toString()), sys = JSON.stringify(b.systemInstruction ?? ""), parts = b.contents.flatMap(c => c.parts), user = parts.map(p => p.text ?? "").join("\n");
      state.calls.push({ model: u.pathname, sys, user });
      const say = p => json({ candidates: [{ content: { role: "model", parts: [p] }, finishReason: "STOP" }] }), text = o => say({ text: JSON.stringify(o) });
      if (parts.some(p => p.inlineData?.mimeType === "audio/mpeg")) return state.heard ? text(state.heard) : json({ error: { code: 400, message: "nothing to hear" } }, 400);          // the Dubbing Studio listens to parts of 5 minutes
      if (parts.some(p => p.fileData)) {
        const sec = Number(/this (\d+)-second/.exec(user)[1]), lines = state.chinese ? ZH : EN;
        return text({ segments: Array.from({ length: Math.max(1, Math.floor(sec / 3.4)) }, (_, i) => ({ start: i * 3.4 + 0.2, end: Math.min(i * 3.4 + 3, sec), text: lines[i % lines.length] })) });
      }
      if (/choose the best parts/.test(sys)) {
        const [, n] = /up to (\d+) parts/.exec(user), m = /(\d+) to (\d+) seconds long/.exec(user), len = m ? (Number(m[1]) + Number(m[2])) / 2 : Number(/about (\d+) seconds/.exec(user)[1]);
        const all = [...user.matchAll(/^\[([\d.]+)-([\d.]+)\]/gm)].map(x => [Number(x[1]), Number(x[2])]), moments = [];
        for (const [s] of all) { const last = all.filter(x => x[1] <= s + len).at(-1); if (moments.length < n && (!moments.length || s >= moments.at(-1).end + 1) && last && last[1] - s > len * 0.6) moments.push({ start: s, end: last[1], why: "a complete idea" }); }
        return text({ moments });
      }
      if (/You translate what people say/.test(sys)) return text({ lines: [...user.matchAll(/^\d+\. (.*)$/gm)].map(x => { const i = ZH.indexOf(x[1]); return i >= 0 ? EN[i] : x[1]; }) });
      if (/write the words for short portrait videos/.test(sys)) {
        const n = Number(/exactly (\d+) clips/.exec(user)[1]), voice = /VOICE-OVER WANTED: yes/.test(user);
        return text({ clips: Array.from({ length: n }, (_, i) => ({ hook: HOOKS[i % HOOKS.length], caption: `${EN[(i * 2) % 8]} ${EN[(i * 2 + 1) % 8]} Would you live in a house like this?`, hashtags: ["#bamboohouse", "#offgrid", "#handmade", "#jungle"],
          narration: voice ? SAY[i % SAY.length] : "" })) });
      }
      const rows = () => [...user.matchAll(/^(\d+)\. \[[^\]]*\] (.*)$/gm)].map(x => ({ n: Number(x[1]), text: x[2] }));
      if (/You translate the dialogue of a video for dubbing/.test(sys)) return setTimeout(() => text({ lines: rows().flatMap(r => (state.dub[r.text] === null ? [] : [{ n: r.n, text: state.dub[r.text] ?? `${r.text} (translated)` }])) }), state.slow);
      if (/You shorten lines of a dubbed video/.test(sys)) return text({ lines: rows().map(r => ({ n: r.n, text: state.short[r.text] ?? r.text.split(" ").slice(0, -1).join(" ") })) });
      if (/You write the post text for a video/.test(sys)) return text(state.post ?? { caption: "Can a house of bamboo stand in the rain? Would you live in it?", hashtags: ["#bamboohouse", "#handmade", "#jungle", "#offgrid"] });
      if (/You choose search words/.test(sys)) return text({ words: ["竹屋 建造", "竹子 手工", "竹编 教程"] });
      json({ error: { code: 400, message: "not faked: " + sys.slice(0, 120) } }, 400);
    });
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  return { base, state, close: () => new Promise(r => { server.closeAllConnections?.(); server.close(r); }) };
}
