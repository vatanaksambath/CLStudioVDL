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
import { DEFAULT_GROW } from "../src/shared/grow.ts";
import { DEFAULT_STUDIO } from "../src/shared/studio.ts";
import { DEFAULT_DUB } from "../src/shared/dub";
import { probe } from "../src/main/editor/media.ts";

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
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fas-music Zara's វីដេអូ-"));
  const settings: Settings = {
    outputDir: root, flowUrl: "", selectorsUrl: "", clipSeconds: 8, licenseKey: "",
    queue: { concurrency: 1, maxAttempts: 1, delayMinMs: 0, delayMaxMs: 0 },
    ai: { provider: "gemini", geminiModel: "x", claudeModel: "y", hasGeminiKey: false, hasClaudeKey: false },
    music: { ...DEFAULT_GEN, videoProvider: "kenburns", maxScenes: 6, clipSeconds: 5, concurrency: 2, hasKlingKeys: false, hasFalKey: true },
    musicRender: { ...DEFAULT_RENDER, height: 640, handle: "@BambooZara" },
    facebook: { pageId: "123", graphVersion: "v24.0", discloseAi: true, hasToken: true },
    grow: { ...DEFAULT_GROW, hasYoutubeKey: false },
    studio: { ...DEFAULT_STUDIO, hasTikhubKey: false, hasDtkKey: false },
    dub: { ...DEFAULT_DUB, hasAzureKey: false },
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
  // fake fal.ai queue: accepts the job, reports IN_PROGRESS once, then COMPLETED with a video URL
  const falCalls: { url: string; auth?: string; body?: Record<string, string> }[] = [];
  let falPolls = 0;
  const falVideo = path.join(root, "fal_out.mp4");
  const falFetch = (async (url: string, init?: RequestInit) => {
    const auth = (init?.headers as Record<string, string> | undefined)?.authorization;
    falCalls.push({ url, auth, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url === "https://fal.test/fal-ai/sync-lipsync/v2" && init?.method === "POST")
      return Response.json({ request_id: "REQ1", status_url: "https://fal.test/fal-ai/sync-lipsync/requests/REQ1/status", response_url: "https://fal.test/fal-ai/sync-lipsync/requests/REQ1" });
    if (url.endsWith("/status")) return Response.json({ status: falPolls++ ? "COMPLETED" : "IN_PROGRESS" });
    if (url.endsWith("/REQ1")) return Response.json({ video: { url: "https://cdn.fal.test/out.mp4" } });
    if (url === "https://cdn.fal.test/out.mp4") return new Response(fs.readFileSync(falVideo));
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  const svc = new MusicService({
    settings: () => settings, keys: () => ({}), secret: n => (n === "facebook" ? "TOKEN" : n === "fal" ? "FALKEY" : undefined),
    fontsDir: path.resolve("assets/fonts"), dataDir: path.join(root, "_data"),
    log: () => {}, emit: ch => events.push(ch), fbFetch, falFetch, falBaseUrl: "https://fal.test",
  });

  // 1. project + song text (as if written by the AI)
  let p = svc.create("A bamboo builder sings about her jungle home");
  assert.deepEqual(p.formats, ["9:16", "16:9"], "new projects make a portrait and a landscape video");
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

  // 4c. the 16:9 video: one scene gets its own landscape picture + clip; it sings, and fal.ai lip-syncs that clip
  {
    const sc = p.scenes.find(s => s.end - s.start <= 5.05 && !s.sing) ?? p.scenes[1];
    const wide = path.join(root, "wide.png");
    await ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=1280x720:d=1", "-frames:v", "1", wide]);
    p = svc.setSceneMedia(p.id, sc.id, "image", wide, 1);
    { const q = svc.get(p.id); q.scenes = q.scenes.map(s => (s.id === sc.id ? { ...s, sing: true } : s)); p = svc.save(q); }
    p = await svc.animate(p.id, [sc.id], true, 1);
    const alt = p.scenes[sc.id].alt!;
    assert.equal(alt.clipStatus, "done", JSON.stringify(p.scenes[sc.id]));
    const ap = await probe(alt.clip!);
    assert.ok(ap.width > ap.height, `16:9 clip is landscape (${ap.width}x${ap.height})`);
    await ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=5", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", falVideo]);
    p = await svc.lipSync(p.id, [sc.id], 1);
    const lip = p.scenes[sc.id].alt!;
    assert.equal(lip.lipsyncStatus, "done", lip.lipsyncError);
    assert.ok(lip.lipsync && fs.existsSync(lip.lipsync));
    const post = falCalls.find(c => c.body)!;
    assert.equal(post.auth, "Key FALKEY");
    assert.match(post.body!.video_url, /^data:video\/mp4;base64,/);
    assert.match(post.body!.audio_url, /^data:audio\/mpeg;base64,/);
    assert.equal(post.body!.sync_mode, "cut_off");
    assert.ok(Buffer.from(post.body!.video_url.split(",")[1], "base64").length < 3_000_000, "upload copy is small");
  }

  // 5. render (both shapes)
  p = await svc.render(p.id, "draft");
  const full = p.outputs.full!, hook = p.outputs.hook!;
  assert.ok(fs.existsSync(full) && fs.existsSync(hook));
  const d = await mediaDuration(full);
  assert.ok(Math.abs(d - 48) < 0.25, `video is ${d}s, song is 48s`);
  const alt = p.outputs.alt!;
  assert.ok(alt && fs.existsSync(alt), "second (16:9) video rendered");
  const ai = await probe(alt), mi = await probe(full);
  assert.equal(`${mi.width}x${mi.height}`, "360x640");
  assert.equal(`${ai.width}x${ai.height}`, "640x360", "16:9 keeps the short side of the main video");
  assert.ok(Math.abs(ai.duration - 48) < 0.25, `16:9 video is ${ai.duration}s`);
  assert.ok(ai.hasAudio, "16:9 video has the song");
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

  // 6. review + approval (the 16:9 video goes to Review with its own shape)
  assert.equal(svc.queuePost(p.id, "alt").aspect, "16:9");
  const item = svc.queuePost(p.id, "hook");
  assert.equal(item.status, "pending");
  assert.equal(fbCalls.length, 0, "nothing posted before approval");
  const after = await svc.approvePost(item.id);
  assert.equal(after.find(x => x.id === item.id)!.status, "posted");
  assert.deepEqual(fbCalls, ["/v24.0/123/video_reels start", "/video-upload/v24.0/R9", "/v24.0/123/video_reels finish"]);
  await assert.rejects(svc.approvePost(item.id), /posted/);
  assert.ok(events.includes("music:progress") && events.includes("music:posts"));
});
