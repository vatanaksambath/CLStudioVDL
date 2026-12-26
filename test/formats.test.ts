// Two video shapes from one song: switching the main shape keeps the right pictures; fal errors are plain.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MusicService, heightFor } from "../src/main/music/service.ts";
import { FalLipSync } from "../src/main/music/lipsync.ts";
import { DEFAULT_GEN, DEFAULT_RENDER, projectFormats } from "../src/shared/music.ts";
import type { Settings } from "../src/shared/types.ts";
import { DEFAULT_GROW } from "../src/shared/grow.ts";
import { DEFAULT_STUDIO } from "../src/shared/studio.ts";
import { DEFAULT_DUB } from "../src/shared/dub";

function service(more: Partial<ConstructorParameters<typeof MusicService>[0]> = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fas-fmt Zara's វីដេអូ-"));
  const settings: Settings = {
    outputDir: root, flowUrl: "", selectorsUrl: "", clipSeconds: 8, licenseKey: "",
    queue: { concurrency: 1, maxAttempts: 1, delayMinMs: 0, delayMaxMs: 0 },
    ai: { provider: "gemini", geminiModel: "x", claudeModel: "y", hasGeminiKey: false, hasClaudeKey: false },
    music: { ...DEFAULT_GEN, hasKlingKeys: false, hasFalKey: false },
    musicRender: { ...DEFAULT_RENDER },
    facebook: { pageId: "", graphVersion: "v24.0", discloseAi: true, hasToken: false },
    grow: { ...DEFAULT_GROW, hasYoutubeKey: false },
    studio: { ...DEFAULT_STUDIO, hasTikhubKey: false, hasDtkKey: false },
    dub: { ...DEFAULT_DUB, hasAzureKey: false },
  };
  return { root, settings, svc: new MusicService({ settings: () => settings, keys: () => ({}), secret: () => undefined, fontsDir: "", dataDir: root, log: () => {}, emit: () => {}, ...more }) };
}

test("defaults: Flow video, Nano Banana Pro pictures, portrait + landscape, 8 s clips", () => {
  assert.equal(DEFAULT_GEN.videoProvider, "flow");
  assert.equal(DEFAULT_GEN.imageModel, "gemini-3-pro-image");
  assert.deepEqual(DEFAULT_GEN.formats, ["9:16", "16:9"]);
  assert.equal(DEFAULT_GEN.clipSeconds, 8);
  assert.equal(heightFor("16:9", { aspect: "9:16", height: 1920 }), 1080);
  assert.equal(heightFor("9:16", { aspect: "16:9", height: 1080 }), 1920);
});

test("without a key Flow makes the clips from the words; a picture of your own is still used", async () => {
  const asked: { prompt: string; image?: string; aspect?: string }[] = [];
  const flow = { generate: async (prompt: string, o: { imagePath?: string; aspect?: string }) => { asked.push({ prompt, image: o.imagePath, aspect: o.aspect }); return "clip"; }, download: async (_: string, to: string) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, "clip"); return to; } };
  const { root, svc } = service({ flow: () => flow }), own = path.join(root, "own.png"); fs.writeFileSync(own, "picture");
  const p = svc.patch(svc.create("song").id, { formats: ["9:16"] }), scene = { section: "verse", lyric: "", camera: "", imageStatus: "todo", clipStatus: "todo" } as const;
  svc.save({ ...svc.get(p.id), scenes: [{ ...scene, id: 0, start: 0, end: 4, imagePrompt: "A bamboo house", motionPrompt: "She lifts a pole" }, { ...scene, id: 1, start: 4, end: 8, imagePrompt: "The river", motionPrompt: "Slow push-in", image: own, imageStatus: "done" }] });
  const done = await svc.animate(p.id);
  assert.deepEqual(asked, [{ prompt: "A bamboo house\nShe lifts a pole", image: undefined, aspect: "9:16" }, { prompt: "Slow push-in", image: own, aspect: "9:16" }]);
  assert.ok(done.scenes.every(s => s.clipStatus === "done" && s.clip), "every scene has its clip");
  const kling = service({ keys: () => ({ geminiKey: "k" }), flow: () => flow }).svc, k = kling.create("with a key"); kling.save({ ...kling.get(k.id), scenes: [{ ...scene, id: 0, start: 0, end: 4, imagePrompt: "a", motionPrompt: "b" }] });
  await assert.rejects(kling.animate(k.id), /Make the pictures first/);          // with a key the app makes the pictures, so a missing one is a mistake
});

test("switching shapes swaps the media; dropping the second shape clears it", () => {
  const { svc } = service();
  let p = svc.create("song");
  assert.deepEqual(projectFormats(p), ["9:16", "16:9"]);
  assert.equal(p.render.aspect, "9:16");
  const q = svc.get(p.id);
  q.scenes = [{ id: 0, section: "verse", start: 0, end: 4, lyric: "", camera: "", imagePrompt: "a", motionPrompt: "b",
    image: "/p/portrait.png", imageStatus: "done", clipStatus: "todo", alt: { image: "/p/wide.png", imageStatus: "done", clipStatus: "todo" } }];
  p = svc.save(q);
  p = svc.patch(p.id, { formats: ["16:9", "9:16"] });
  assert.equal(p.render.aspect, "16:9");
  assert.equal(p.render.height, 1080);
  assert.equal(p.scenes[0].image, "/p/wide.png", "landscape pictures become the main ones");
  assert.equal(p.scenes[0].alt?.image, "/p/portrait.png");
  p = svc.patch(p.id, { formats: ["16:9"] });
  assert.deepEqual(projectFormats(p), ["16:9"]);
  assert.equal(p.scenes[0].alt, undefined);
  assert.throws(() => svc.patch(p.id, { formats: [] }), /at least one/);
  assert.throws(() => svc.setSceneMedia(p.id, 0, "image", "/nonexistent.png", 1), /only one video shape/);
});

test("fal lip-sync: bad key and missing key give plain messages", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fas-fal Zara's វីដេអូ-"));
  const v = path.join(dir, "v.mp4"), a = path.join(dir, "a.mp3");
  fs.writeFileSync(v, "x"); fs.writeFileSync(a, "y");
  const bad = new FalLipSync({ apiKey: "K", model: "fal-ai/sync-lipsync/v2", baseUrl: "https://fal.test",
    fetchImpl: (async () => Response.json({ detail: "Unauthorized" }, { status: 401 })) as typeof fetch });
  await assert.rejects(bad.lipSync({ video: v, audio: a, out: path.join(dir, "o.mp4") }), /Unauthorized.*check your fal API key/);
  await assert.rejects(new FalLipSync({ apiKey: "", model: "m" }).lipSync({ video: v, audio: a, out: "o" }), /add your fal API key/);
  const failed = new FalLipSync({ apiKey: "K", model: "m", baseUrl: "https://fal.test", pollMs: 1,
    fetchImpl: (async (u: string) => (u.endsWith("/status") ? Response.json({ status: "ERROR" }) : Response.json({ request_id: "R", status_url: "https://fal.test/s/status", response_url: "https://fal.test/r" }))) as typeof fetch });
  await assert.rejects(failed.lipSync({ video: v, audio: a, out: path.join(dir, "o.mp4") }), /fal lip-sync: ERROR/);
});
