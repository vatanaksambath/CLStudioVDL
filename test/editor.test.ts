import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as T from "../src/main/editor/timeline.ts";
import { probe, detectSilence, detectScenes, thumbnail } from "../src/main/editor/media.ts";
import { renderEdit, framePlan, textsToAss } from "../src/main/editor/render.ts";
import { ffmpegPath, mediaDuration } from "../src/main/music/ffmpeg.ts";
import type { EditProject } from "../src/shared/editor.ts";

const ff = (...a: string[]) => execFileSync(ffmpegPath(), ["-v", "error", "-y", ...a]);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fas-edit Zara's វីដេអូ-"));
const fonts = path.resolve("assets/fonts");

function project(): EditProject {
  return { id: "p", name: "Test", dir: path.join(tmp, "proj"), createdAt: 0, updatedAt: 0,
    canvas: { aspect: "16:9", height: 360, fps: 25, background: "#000000" }, media: [], clips: [], texts: [], audio: [],
    master: { volume: 1, normalize: false, clipAudio: 1 } };
}

// source files: 20 s video with sound (tone, 3 s of silence in the middle, a cut at 10 s), a picture, a music file
const vid = path.join(tmp, "talk.mp4"), pic = path.join(tmp, "pic.png"), music = path.join(tmp, "music.wav");
ff("-f", "lavfi", "-i", "testsrc2=s=640x360:r=25:d=10", "-f", "lavfi", "-i", "color=c=red:s=640x360:r=25:d=10",
  "-f", "lavfi", "-i", "sine=f=300:d=20", "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v];[2:a]volume=enable='between(t,6,9)':volume=0[a]",
  "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", vid);
ff("-f", "lavfi", "-i", "gradients=s=400x600:d=1", "-frames:v", "1", pic);
ff("-f", "lavfi", "-i", "sine=f=500:d=30", "-ar", "44100", music);

test("probe reads video, picture and sound files", async () => {
  const v = await probe(vid), i = await probe(pic), m = await probe(music);
  assert.equal(v.kind, "video"); assert.ok(Math.abs(v.duration - 20) < 0.1); assert.equal(v.width, 640); assert.ok(v.hasAudio);
  assert.equal(i.kind, "image"); assert.equal(i.width, 400);
  assert.equal(m.kind, "audio"); assert.ok(Math.abs(m.duration - 30) < 0.1);
  const th = await thumbnail(v, 3, path.join(tmp, "th.jpg"));
  assert.ok(fs.statSync(th).size > 500);
});

test("silence and scene-change detection", async () => {
  const s = await detectSilence(vid, 0.5, -40);
  assert.equal(s.length, 1);
  assert.ok(Math.abs(s[0].start - 6) < 0.15 && Math.abs(s[0].end - 9) < 0.15, JSON.stringify(s));
  const cuts = await detectScenes(vid, 0.3);
  assert.ok(cuts.some(t => Math.abs(t - 10) < 0.1), JSON.stringify(cuts));
});

test("timeline: split, trim, move, transitions, speed and layout", async () => {
  const p = project();
  const v = await probe(vid); p.media.push(v);
  const c = T.addClip(p, v.id);
  assert.equal(T.duration(p), 20);
  const r = T.splitAt(p, 8);
  assert.equal(p.clips.length, 2);
  assert.equal(c.out, 8); assert.equal(r.in, 8);
  T.updateClip(p, r.id, { speed: 2 });                  // 12 s of source at 2x = 6 s
  assert.equal(T.duration(p), 14);
  T.setTransition(p, c.id, "fade", 1);
  assert.equal(T.duration(p), 13);                      // transition overlaps 1 s
  T.moveClip(p, r.id, 0);
  assert.equal(p.clips[0].id, r.id);
  const d = T.duplicateClip(p, r.id);
  assert.equal(p.clips[1].id, d.id);
  T.deleteClips(p, [d.id]);
  assert.throws(() => T.updateClip(p, c.id, { transition: { type: "spin" as never, duration: 1 } }), /Unknown transition/);
  assert.throws(() => T.splitAt(p, 99), /Nothing on the timeline/);
  T.updateClip(p, c.id, { speed: 99, volume: -3, in: -5 });
  assert.equal(c.speed, 4); assert.equal(c.volume, 0); assert.equal(c.in, 0);
});

test("timeline: cut out ranges (e.g. silences) keeps text in place", async () => {
  const p = project();
  const v = await probe(vid); p.media.push(v);
  T.addClip(p, v.id);
  const t1 = T.addText(p, { text: "before", start: 1, end: 3 });
  const t2 = T.addText(p, { text: "after", start: 12, end: 14 });
  const removed = T.removeRanges(p, [{ start: 6, end: 9 }, { start: 15, end: 16 }]);
  assert.equal(removed, 4);
  assert.equal(T.duration(p), 16);
  assert.equal(p.clips.length, 3);
  assert.deepEqual([p.texts.find(t => t.id === t1.id)!.start, p.texts.find(t => t.id === t2.id)!.start], [1, 9]);
});

test("frame plan never drifts on long timelines", async () => {
  const p = project();
  const v = await probe(vid); p.media.push(v);
  for (let i = 0; i < 300; i++) T.addClip(p, v.id, undefined, { in: 0, out: 1.337 });
  const plan = framePlan(p, 25);
  const total = plan.reduce((s, f) => s + f.N - f.T, 0);
  assert.equal(total, Math.round(T.duration(p) * 25));
});

test("text to ASS: position, box, animations, escaping", () => {
  const p = project();
  T.addText(p, { text: "Hello {x}\nworld", start: 1, end: 3, x: 0.5, y: 0.2, anim: "typewriter" });
  T.addText(p, { text: "Boxed", start: 2, end: 4, box: true, anim: "slide-up" });
  const ass = textsToAss(p.texts, 640, 360);
  assert.match(ass, /\\pos\(320,72\)/);
  assert.match(ass, /,B,,0,0,0,,\{.*\\move\(/);
  assert.match(ass, /\{\\k\d+\}H/);
  assert.ok(!ass.includes("{x}"));
});

test("export: one short clip without any sound, in every shape", { timeout: 120_000 }, async () => {
  const quiet = path.join(tmp, "silent.mp4"); execFileSync(ffmpegPath(), ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=360x640:r=24:d=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", quiet]);
  for (const aspect of ["9:16", "16:9", "1:1", "4:5"] as const) {
    const p = project(), m = await probe(quiet); p.canvas.aspect = aspect; p.master.normalize = true; p.media.push(m); T.addClip(p, m.id);
    const out = path.join(tmp, `silent-${aspect.replace(":", "x")}.mp4`); await renderEdit({ project: p, out, fontsDir: fonts, opts: { quality: "draft", height: 360 } });
    const d = await probe(out); assert.ok(Math.abs(d.duration - 2) < 0.1 && d.hasAudio, `${aspect}: ${d.duration} s`);
  }
});

test("export: clips + picture + transitions + speed + text + ducked music", { timeout: 180_000 }, async () => {
  const p = project();
  const v = await probe(vid), i = await probe(pic), m = await probe(music);
  p.media.push(v, i, m);
  const a = T.addClip(p, v.id, undefined, { in: 0, out: 5, filter: "warm" });
  T.setTransition(p, a.id, "wipeleft", 0.8);
  const b = T.addClip(p, i.id, undefined, { out: 3, zoom: "in", fit: "fit-blur" });
  T.setTransition(p, b.id, "fade", 0.5);
  T.addClip(p, v.id, undefined, { in: 10, out: 16, speed: 1.5, reverse: true, fadeOut: 1 });
  T.addText(p, { text: "Day 1", start: 0.5, end: 3, anim: "pop" });
  T.addAudio(p, m.id, 0, { volume: 0.8, duck: true });
  T.fitMusicToVideo(p);
  const expect = T.duration(p);
  assert.ok(Math.abs(expect - (5 + 3 + 4 - 0.8 - 0.5)) < 0.01, `expected ${expect}`);
  const out = path.join(tmp, "out.mp4");
  const r = await renderEdit({ project: p, out, fontsDir: fonts, opts: { quality: "draft" } });
  const d = await mediaDuration(out);
  assert.ok(Math.abs(d - expect) < 0.1, `video ${d} vs timeline ${expect}`);
  assert.equal(r.frames, Math.round(expect * 25));
  // the picture appears at ~6 s (after the wipe), the text is burned in at 1 s
  const frame = execFileSync(ffmpegPath(), ["-v", "error", "-ss", "1", "-i", out, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-s", "64x36", "-"]);
  assert.equal(frame.length, 64 * 36);
});

test("long video: 10-minute source, 40 clips, transitions, music", { timeout: 300_000 }, async () => {
  const long = path.join(tmp, "long.mp4");
  ff("-f", "lavfi", "-i", "testsrc2=s=320x180:r=25:d=600", "-f", "lavfi", "-i", "sine=f=220:d=600",
    "-c:v", "libx264", "-preset", "ultrafast", "-g", "250", "-pix_fmt", "yuv420p", "-c:a", "aac", long);
  const p = project();
  const v = await probe(long), m = await probe(music);
  assert.ok(Math.abs(v.duration - 600) < 0.5);
  p.media.push(v, m);
  T.addClip(p, v.id);
  for (let t = 585; t > 0; t -= 15) T.splitAt(p, t);          // 40 pieces
  assert.equal(p.clips.length, 40);
  p.clips.forEach((c, k) => { if (k % 5 === 0 && k < 39) T.setTransition(p, c.id, "fade", 0.5); });
  T.addText(p, { text: "Long video test", start: 1, end: 5 });
  T.addAudio(p, m.id, 0, { volume: 0.3 });
  const expect = T.duration(p);
  const t0 = Date.now();
  const out = path.join(tmp, "long_out.mp4");
  await renderEdit({ project: p, out, fontsDir: fonts, opts: { quality: "draft", height: 180 } });
  const d = await mediaDuration(out);
  assert.ok(Math.abs(d - expect) < 0.1, `video ${d} vs ${expect}`);
  console.log(`  10-min timeline (${p.clips.length} clips) rendered in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
});
