// Whole music-video pipeline with real ffmpeg, no network:
// WAV song -> beats -> lyric timing -> storyboard -> own pictures -> Ken Burns clips -> render (lyrics burned in)
// -> hook clip -> Review list -> approve -> (fake) Facebook upload.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MusicService } from "../src/main/music/service.ts";
import { ffmpeg, mediaDuration, decodeAudio, ffmpegPath } from "../src/main/music/ffmpeg.ts";
import { execFileSync } from "node:child_process";
import { DEFAULT_GEN, DEFAULT_RENDER } from "../src/shared/music.ts";
import type { Settings } from "../src/shared/types.ts";

const RATE = 22050;

/** One video frame at time t as 90x160 grayscale bytes. */
function grayFrame(file: string, t: number): Buffer {
  return execFileSync(ffmpegPath(), ["-v", "error", "-ss", t.toFixed(2), "-i", file, "-frames:v", "1", "-vf", "scale=90:160", "-f", "rawvideo", "-pix_fmt", "gray", "-"]);
}

function writeWav(file: string, bpm: number, seconds: number) {
  const n = Math.floor(seconds * RATE), pcm = new Int16Array(n);
  const period = 60 / bpm;
  const buf = new Float32Array(n);
  for (let i = 0; i < n; i++) buf[i] = 0.08 * Math.sin((2 * Math.PI * 220 * i) / RATE);
  for (let k = 0, t = 0.5; t < seconds - 0.2; k++, t += period) {
    const a = Math.floor(t * RATE), amp = (k % 4 === 0 ? 0.9 : 0.6) * (t > 20 && t < 40 ? 1 : 0.6);
    for (let j = 0; j < 0.12 * RATE && a + j < n; j++) buf[a + j] += amp * Math.exp(-j / (0.03 * RATE)) * Math.sin((2 * Math.PI * (60 + 90 * Math.exp(-j / 400)) * j) / RATE);
  }
  for (let i = 0; i < n; i++) pcm[i] = Math.max(-1, Math.min(1, buf[i])) * 32767;
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + n * 2, 4); h.write("WAVE", 8); h.write("fmt ", 12); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36); h.writeUInt32LE(n * 2, 40);
  fs.writeFileSync(file, Buffer.concat([h, Buffer.from(pcm.buffer)]));
}

test("full pipeline renders a music video with lyrics and posts only after approval", { timeout: 300_000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fas-music-"));
  const settings: Settings = {
    outputDir: root, flowUrl: "", selectorsUrl: "", clipSeconds: 8, licenseKey: "",
    queue: { concurrency: 1, maxAttempts: 1, delayMinMs: 0, delayMaxMs: 0 },
    ai: { provider: "gemini", geminiModel: "x", claudeModel: "y", hasGeminiKey: false, hasClaudeKey: false },
    music: { ...DEFAULT_GEN, videoProvider: "kenburns", maxScenes: 6, clipSeconds: 5, concurrency: 2, hasKlingKeys: false },
    musicRender: { ...DEFAULT_RENDER, height: 640, handle: "@BambooZara" },
    facebook: { pageId: "123", graphVersion: "v24.0", discloseAi: true, hasToken: true },
  };
  const events: string[] = [];
  const fbCalls: string[] = [];
  const fbFetch = (async (url: string, init?: RequestInit) => {
    const params = init?.body instanceof URLSearchParams ? Object.fromEntries(init.body) : {};
    fbCalls.push(`${url.replace(/^https:\/\/[^/]+/, "")} ${params.upload_phase ?? ""}`.trim());
    if (url.includes("rupload")) return new Response('{"success":true}');
    if (params.upload_phase === "start") return new Response('{"video_id":"R9"}');
    return new Response('{"success":true}');
  }) as typeof fetch;
  const svc = new MusicService({
    settings: () => settings, keys: () => ({}), secret: n => (n === "facebook" ? "TOKEN" : undefined),
    fontsDir: path.resolve("assets/fonts"), dataDir: path.join(root, "_data"),
    log: () => {}, emit: ch => events.push(ch), fbFetch,
  });

  // 1. project + song text (as if written by the AI)
  let p = svc.create("A bamboo builder sings about her jungle home");
  p = svc.patch(p.id, { song: {
    title: "Never Alone", concept: "c", genre: "folk pop", sunoStyle: "folk pop, 120 bpm", sunoExclude: "rap", targetMinutes: 3,
    lyrics: "[Verse 1]\nBamboo in my hands at the break of day\nRiver singing softly on my way\n[Chorus]\nI build my home where the wild things grow\nUnder jungle stars I'm never alone\n[Verse 2]\nRain on the roof that I made myself\n[Chorus]\nI build my home where the wild things grow\nUnder jungle stars I'm never alone\n[Outro]\nNever alone\n[End]",
    character: { name: "Zara", dna: "young woman, white ribbed crop tank top, frayed denim shorts, brown leather tool belt" },
    visualConcept: "jungle, golden hour", caption: "Would you live here?", hashtags: ["#bamboo", "#aimusic"], youtubeTitle: "Never Alone (AI music video)", youtubeDescription: "d",
  } });

  // 2. audio
  const wav = path.join(root, "song.wav");
  writeWav(wav, 120, 48);
  p = await svc.importAudio(p.id, wav);
  assert.ok(Math.abs(p.analysis!.bpm - 120) < 2, `bpm ${p.analysis!.bpm}`);
  assert.ok(Math.abs(p.analysis!.duration - 48) < 0.1);
  assert.equal(p.lyrics!.length, 8, "lyrics auto-spread after import");

  // 3. storyboard without AI (template prompts)
  p = await svc.planStoryboard(p.id, false);
  assert.ok(p.scenes.length >= 3 && p.scenes.length <= 6, `scenes ${p.scenes.length}`);
  assert.ok(p.scenes.every(s => s.imagePrompt.includes("white ribbed crop tank top")), "character DNA in every picture prompt");

  // 4. own pictures for each scene (ffmpeg test patterns), then Ken Burns clips
  for (const s of p.scenes) {
    const img = path.join(root, `img${s.id}.png`);
    await ffmpeg(["-f", "lavfi", "-i", `testsrc2=s=720x1280:d=1`, "-vf", `hue=h=${s.id * 50}`, "-frames:v", "1", img]);
    p = svc.setSceneMedia(p.id, s.id, "image", img);
  }
  p = await svc.animate(p.id);
  assert.ok(p.scenes.every(s => s.clipStatus === "done" && s.clip && fs.existsSync(s.clip)), "every scene animated");

  // 4b. a lip-synced singing scene (stand-in clip with a moving counter) plays time-aligned in the render
  {
    const sc = p.scenes.find(s => s.end - s.start <= 5.05) ?? p.scenes[0];
    const lip = path.join(root, "lip.mp4");
    await ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=720x1280:r=30:d=5", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", lip]);
    const q = svc.get(p.id);
    q.scenes = q.scenes.map(s => (s.id === sc.id ? { ...s, sing: true, lipsync: lip, lipsyncStatus: "done" as const } : s));
    p = svc.save(q);
  }

  // 5. render
  p = await svc.render(p.id, "draft");
  const full = p.outputs.full!, hook = p.outputs.hook!;
  assert.ok(fs.existsSync(full) && fs.existsSync(hook));
  const d = await mediaDuration(full);
  assert.ok(Math.abs(d - 48) < 0.25, `video is ${d}s, song is 48s`);
  const hd = await mediaDuration(hook);
  assert.ok(hd >= 29 && hd <= 61, `hook ${hd}s`);
  const audio = await decodeAudio(full, 8000);
  assert.ok(audio.length > 8000 * 45, "video has the song audio");
  assert.ok(fs.readFileSync(path.join(p.dir, "render", "post.txt"), "utf8").includes("Music and video made with AI."));
  assert.ok(fs.readdirSync(path.join(p.dir, "render")).some(f => f.endsWith(".srt")));

  // lyrics are really burned in: same frame before (joined shots, kept in draft mode) and after the lyrics pass
  const line = p.lyrics![2];
  const at = (line.start + line.end) / 2;
  const before = grayFrame(path.join(p.dir, "render", "work", "joined.mp4"), at);
  const withLyr = grayFrame(full, at);
  const diff = (x: Buffer, y: Buffer, from: number, to: number) => { let s = 0; for (let i = from; i < to; i++) s += Math.abs(x[i] - y[i]); return s / (to - from); };
  const lower = [Math.floor(before.length * 0.6), Math.floor(before.length * 0.85)] as const;   // lyric band (above Reels buttons)
  assert.ok(diff(before, withLyr, ...lower) > 4, `lyric band changed by ${diff(before, withLyr, ...lower).toFixed(1)}`);

  // 6. review + approval
  const item = svc.queuePost(p.id, "hook");
  assert.equal(item.status, "pending");
  assert.equal(fbCalls.length, 0, "nothing posted before approval");
  const after = await svc.approvePost(item.id);
  assert.equal(after.find(x => x.id === item.id)!.status, "posted");
  assert.deepEqual(fbCalls, ["/v24.0/123/video_reels start", "/video-upload/v24.0/R9", "/v24.0/123/video_reels finish"]);
  await assert.rejects(svc.approvePost(item.id), /posted/);
  assert.ok(events.includes("music:progress") && events.includes("music:posts"));
});
