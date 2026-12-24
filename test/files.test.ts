// Files that are not "normal": phone videos that lie on their side, wide pixels, HDR, late sound, a second sound track, interlaced video, GIF,
// see-through pictures, recordings and songs without a length, strange names. Every tool must read them, keep picture and sound together, and keep the colours.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import * as T from "../src/main/editor/timeline.ts";
import { detectSilence, facts, probe, thumbnail } from "../src/main/editor/media.ts";
import { mixdownAudio, renderEdit } from "../src/main/editor/render.ts";
import { EditorService } from "../src/main/editor/service.ts";
import { brandFinish } from "../src/main/grow/brand.ts";
import { burnDual } from "../src/main/grow/subtitles.ts";
import { renderCompilation } from "../src/main/grow/compile.ts";
import { cutShort } from "../src/main/grow/shorts.ts";
import { bestFrames } from "../src/main/grow/thumbs.ts";
import { makeVideo, mixSound } from "../src/main/dub/mix.ts";
import { decodeAudio, ffmpegPath, mediaDuration } from "../src/main/music/ffmpeg.ts";
import { renderMusicVideo } from "../src/main/music/render.ts";
import { inspect } from "../src/main/studio/analyze.ts";
import { hear } from "../src/main/studio/localize.ts";
import { places } from "../src/main/studio/captions.ts";
import { viewGraph } from "../src/main/studio/render.ts";
import { DEFAULT_LOOK, DEFAULT_SOUND, DEFAULT_SUBS, type DubProject } from "../src/shared/dub.ts";
import type { Clip, EditProject } from "../src/shared/editor.ts";
import { DEFAULT_RENDER, type Scene } from "../src/shared/music.ts";
import type { Settings } from "../src/shared/types.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "fas-files Zara's វីដេអូ-")), fonts = path.resolve("assets/fonts");
after(() => fs.rmSync(root, { recursive: true, force: true }));
const f = (n: string) => path.join(root, n), F = ffmpegPath();
const ff = (...a: string[]) => { execFileSync(F, ["-v", "error", "-y", ...a], { stdio: ["ignore", "pipe", "pipe"] }); };
const has = (encoder: string) => spawnSync(F, ["-hide_banner", "-encoders"], { encoding: "utf8" }).stdout.includes(` ${encoder} `);
const x264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"], aac = ["-c:a", "aac"];

// test picture: left red, right blue, a green strip on top
const pattern = (w: number, h: number, sec = 2) => ["-f", "lavfi", "-i", `color=c=red:s=${w}x${h}:r=30:d=${sec},format=rgb24,drawbox=x=iw/2:w=iw/2:c=blue:t=fill,drawbox=h=ih/8:c=lime:t=fill`];
const beep = (sec: number) => ["-f", "lavfi", "-i", `sine=f=600:r=48000:d=${sec}`];
/** Colour at a place of the picture (0-100, 0-100), `t` seconds after the start. */
function rgb(file: string, t: number, x: number, y: number): number[] {
  const raw = execFileSync(F, ["-v", "error", ...(/\.(jpe?g|png)$/i.test(file) ? [] : ["-ss", String(t)]), "-i", file, "-frames:v", "1", "-vf", "scale=100:100:flags=area,format=rgb24", "-f", "rawvideo", "-"]);
  return [...raw.subarray((y * 100 + x) * 3, (y * 100 + x) * 3 + 3)];
}
const NAMED: Record<string, number[]> = { red: [255, 0, 0], blue: [0, 0, 255], green: [0, 255, 0], black: [0, 0, 0], white: [255, 255, 255] };
const colour = (file: string, t: number, x: number, y: number) => { const c = rgb(file, t, x, y); return Object.entries(NAMED).find(([, n]) => n.every((v, i) => Math.abs(v - c[i]) < 75))?.[0] ?? c.join(","); };

const project = (aspect: EditProject["canvas"]["aspect"] = "16:9", background = "#000000"): EditProject => ({ id: "p", name: "Test", dir: f("proj"), createdAt: 0, updatedAt: 0,
  canvas: { aspect, height: 360, fps: 30, background }, media: [], clips: [], texts: [], audio: [], master: { volume: 1, normalize: false, clipAudio: 1 } });
let made = 0;
async function exportOne(file: string, clip: Partial<Clip> = {}, o: { aspect?: EditProject["canvas"]["aspect"]; background?: string; height?: number } = {}): Promise<string> {
  const p = project(o.aspect, o.background), m = await probe(file), out = f(`out${++made}.mp4`);
  p.media.push(m); T.addClip(p, m.id, undefined, { fit: "fit-black", zoom: "none", ...(m.kind === "image" ? { out: 1 } : {}), ...clip });
  await renderEdit({ project: p, out, fontsDir: fonts, opts: { quality: "draft", height: o.height ?? 360 } });
  return out;
}
/** Export of a dubbing project without lines: only the old sound. `again` = the picture is made new, not copied. */
async function dubOne(file: string, again = false): Promise<{ out: string; copied: boolean }> {
  const m = await probe(file), work = f(`dub${++made}`), out = f(`dub${made}.mp4`); fs.mkdirSync(work);
  const p: DubProject = { id: "d", name: "Dub", dir: work, createdAt: 0, updatedAt: 0, video: file, media: { duration: m.duration, width: m.width, height: m.height, fps: m.fps, hasAudio: m.hasAudio }, rights: { kind: "own", note: "", at: 1 }, source: "en", target: "km",
    lines: [], characters: [], sound: { ...DEFAULT_SOUND, mode: "quiet" }, subs: { ...DEFAULT_SUBS }, logo: null, look: { ...DEFAULT_LOOK, ...(again ? { fadeOut: 0.02 } : {}) } };
  const job = { project: p, voices: [], music: null, work, out, fontsDir: fonts, options: { size: "original" as const, subsFiles: false } };
  await mixSound(job); return { out, copied: (await makeVideo(job)).copied };
}
const quiet = async (file: string) => (await detectSilence(file, 0.3, -40)).map(q => [q.start, q.end]);
const near = (got: number[][], from: number, to: number, what: string) => assert.ok(got.some(q => Math.abs(q[0] - from) <= 0.1 && Math.abs(q[1] - to) <= 0.1), `${what}: ${JSON.stringify(got)}`);
const music = async (p: EditProject, out: string) => { await mixdownAudio(p, out); return quiet(out); };
/** The sound that goes to the AI for captions in Repurpose. */
async function heardIn(file: string) { let heard: number[][] = []; const lines = await hear(file, await inspect(file), [], async mp3 => { heard = await quiet(mp3); return [{ start: 1.5, end: 3, text: "Hello" }]; }, f("hear")); return { heard, lines }; }

const photo = f("photo.png"); ff(...pattern(640, 360), "-frames:v", "1", photo);
const normal = f("normal.mp4"); ff(...pattern(640, 360), ...beep(2), ...x264, ...aac, normal);
const late = f("late sound.mp4"); ff(...pattern(640, 360, 4), "-itsoffset", "1.5", ...beep(2.5), ...x264, ...aac, late);
const gif = f("sticker.gif"); ff(...pattern(320, 180, 0.5), "-r", "10", gif);

test("phone videos, wide pixels, HDR, recordings without a length: right shape, right way up", { timeout: 180_000 }, async () => {
  ff("-display_rotation", "90", "-i", normal, "-c", "copy", f("phone.mp4"));
  const phone = await probe(f("phone.mp4"));
  assert.deepEqual([phone.width, phone.height], [360, 640], "a phone video that lies on its side is a portrait video");
  const up = await exportOne(f("phone.mp4"), {}, { aspect: "9:16" });
  assert.deepEqual([colour(up, 1, 50, 20), colour(up, 1, 50, 80), colour(up, 1, 4, 50)], ["blue", "red", "green"]);
  for (const again of [false, true]) {
    const d = await dubOne(f("phone.mp4"), again), m = await probe(d.out); assert.equal(d.copied, !again); assert.deepEqual([m.width, m.height], [360, 640], "Dubbing");
    assert.deepEqual([colour(d.out, 1, 50, 20), colour(d.out, 1, 50, 80), colour(d.out, 1, 4, 50)], ["blue", "red", "green"], "Dubbing");
  }

  ff(...pattern(640, 720, 3), ...beep(3), "-vf", "setsar=2", ...x264, ...aac, f("wide.mp4"));
  const wide = await probe(f("wide.mp4"));
  assert.deepEqual([wide.width, wide.height], [1280, 720], "the size that people see");
  const w = await exportOne(f("wide.mp4"));
  assert.deepEqual([colour(w, 1, 3, 60), colour(w, 1, 97, 60)], ["red", "blue"], "fills the screen, not squeezed");
  const wd = await dubOne(f("wide.mp4")), wf = await facts(wd.out);
  assert.deepEqual([wd.copied, wf.width, wf.height, wf.pixel, colour(wd.out, 1, 3, 60), colour(wd.out, 1, 97, 60)], [false, 1280, 720, 1, "red", "blue"], "Dubbing makes normal pixels");
  const raw = await inspect(f("wide.mp4"));
  assert.deepEqual([raw.width, raw.height, raw.sar, raw.orientation], [640, 720, 2, "landscape"], "Repurpose cuts in the pixels of the file");

  ff(...pattern(854, 480), "-vf", "format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc", "-c:v", "libx265", "-preset", "ultrafast",
    "-x265-params", "log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc", f("hdr.mp4"));
  assert.ok((await facts(f("hdr.mp4"))).hdr);
  for (const [fit, aspect] of [["fill", "16:9"], ["fit-blur", "9:16"]] as const) assert.equal((await facts(await exportOne(f("hdr.mp4"), { fit }, { aspect }))).hdr, false);
  for (const width of [320, 341]) assert.ok(fs.statSync(await thumbnail(await probe(f("hdr.mp4")), 0.5, f("hdr.jpg"), width)).size > 500, "small preview picture");
  const hd = await dubOne(f("hdr.mp4")), hf = await facts(hd.out);
  assert.deepEqual([hd.copied, hf.codec, hf.hdr, hf.usual, hf.width, hf.height, hf.sound], [false, "h264", false, true, 854, 480, true], "Dubbing makes a video that every phone plays");
  ff(...pattern(640, 360), "-pix_fmt", "yuv422p10le", "-c:v", "libx264", "-preset", "ultrafast", f("camera 10 bit.mp4"));
  const deep = await dubOne(f("camera 10 bit.mp4")); assert.deepEqual([deep.copied, (await facts(deep.out)).usual], [false, true], "10 bit video of a camera");

  // a browser that records does not write how long the video is
  fs.writeFileSync(f("live.webm"), execFileSync(F, ["-v", "error", ...pattern(640, 360), ...beep(2), "-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "8", "-c:a", "libopus", "-f", "webm", "-live", "1", "-"], { maxBuffer: 1e8 }));
  assert.ok(!/Duration: \d/.test(spawnSync(F, ["-hide_banner", "-i", f("live.webm")], { encoding: "utf8" }).stderr), "the test file has no length");
  const live = await probe(f("live.webm"));
  assert.ok(live.kind === "video" && Math.abs(live.duration - 2) < 0.1, `${live.duration}`);
  assert.ok((await bestFrames(f("live.webm"), 2, f("frames"))).length >= 1);
  assert.ok(Math.abs((await facts((await dubOne(f("live.webm"))).out)).seconds - 2) < 0.1, "Dubbing");
});

test("pictures: GIF, WebP, AVIF, BMP, JFIF, phone photos, strange names", { timeout: 180_000 }, async () => {
  const list: [string, () => void][] = [
    ["photo 100% {1} %03d.png", () => fs.copyFileSync(photo, f("photo 100% {1} %03d.png"))],
    ["រូបភាព 🎋 #1 & [new].jpg", () => { ff("-i", photo, "-q:v", "2", f("j.jpg")); fs.renameSync(f("j.jpg"), f("រូបភាព 🎋 #1 & [new].jpg")); }],
    ["photo.jfif", () => { ff("-i", photo, "-q:v", "2", f("j.jpg")); fs.renameSync(f("j.jpg"), f("photo.jfif")); }],
    ["photo.webp", () => ff("-i", photo, "-c:v", "libwebp", f("photo.webp"))],
    ["photo.bmp", () => ff("-i", photo, f("photo.bmp"))],
    ["one picture.gif", () => ff("-i", photo, f("one picture.gif"))],
    ["really a png.gif", () => fs.copyFileSync(photo, f("really a png.gif"))],
    ["sticker.gif", () => undefined],
    ...(has("libaom-av1") ? [["photo.avif", () => ff("-i", photo, "-frames:v", "1", "-c:v", "libaom-av1", "-cpu-used", "8", "-pix_fmt", "yuv420p", f("photo.avif"))] as [string, () => void]] : []),
  ];
  for (const [name, make] of list) {
    make();
    const m = await probe(f(name)), out = await exportOne(f(name));
    assert.equal(m.kind, "image", name);
    assert.ok(Math.abs((await facts(out)).seconds - 1) < 0.05, `${name}: 1 second`);
    assert.deepEqual([colour(out, 0.7, 25, 60), colour(out, 0.7, 75, 60), colour(out, 0.7, 50, 4)], ["red", "blue", "green"], name);
    assert.ok(fs.statSync(await thumbnail(m, 0, f("th.jpg"))).size > 500, name);
  }
  // a photo that the phone saved lying on its side, with a note "turn me" (EXIF 6)
  ff("-i", photo, "-q:v", "2", f("j.jpg"));
  const jpg = fs.readFileSync(f("j.jpg")), exif = Buffer.from("ffe100224578696600004d4d002a00000008000101120003000000010006000000000000", "hex");
  fs.writeFileSync(f("turned.jpg"), Buffer.concat([jpg.subarray(0, 2), exif, jpg.subarray(2)]));
  const turned = await exportOne(f("turned.jpg"), {}, { aspect: "9:16" });
  assert.deepEqual([colour(turned, 0.5, 50, 20), colour(turned, 0.5, 50, 80), colour(turned, 0.5, 96, 50)], ["red", "blue", "green"], "the photo stands upright");
});

test("a GIF moves and starts again; see-through parts show the background colour", { timeout: 120_000 }, async () => {
  ff("-f", "lavfi", "-i", "color=c=red:s=160x90:r=10:d=0.5", "-f", "lavfi", "-i", "color=c=blue:s=160x90:r=10:d=0.5", "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0", f("two.gif"));
  const two = await exportOne(f("two.gif"), { out: 3 });
  assert.deepEqual([0.2, 0.7, 1.2, 1.7, 2.7].map(t => colour(two, t, 50, 50)), ["red", "blue", "red", "blue", "blue"]);
  ff("-f", "lavfi", "-i", "color=c=red@0.0:s=300x300,format=rgba,drawbox=x=100:y=100:w=100:h=100:c=blue@1:t=fill:replace=1", "-frames:v", "1", f("logo.png"));
  for (const fit of ["fit-black", "fill", "fit-blur"] as const) {
    const out = await exportOne(f("logo.png"), { fit }, { background: "#FFFFFF" });
    assert.deepEqual([colour(out, 0.5, 50, 50), colour(out, 0.5, 40, 12)], ["blue", "white"], fit);
  }
});

test("colours: a picture looks the same in every tool", { timeout: 120_000 }, async () => {
  const real = ["c04020", "2040c0", "e0b090", "60b040", "208020"], want = real.map(h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)));
  ff("-f", "lavfi", "-i", `color=c=0x${real[4]}:s=1280x720:r=30,format=rgb24,${real.slice(0, 4).map((c, i) => `drawbox=x=${i}*iw/5:w=iw/5:c=0x${c}:t=fill`).join(",")}`, "-frames:v", "1", f("bars.png"));
  const same = (file: string, what: string, y = 50) => want.forEach((c, i) => { const got = rgb(file, 0.5, 10 + 20 * i, y); assert.ok(got.every((v, k) => Math.abs(v - c[k]) <= 9), `${what}: ${real[i]} became ${got.map(v => v.toString(16).padStart(2, "0")).join("")}`); });
  const clip = await exportOne(f("bars.png"), { zoom: "in" });
  same(clip, "picture in the editor");
  same(await exportOne(f("bars.png"), { adjust: { brightness: 0, contrast: 1, saturation: 1, temperature: 0.0001, vignette: false, sharpen: false } }), "picture with a look");
  same(await exportOne(clip), "that video, exported again");
  ff("-loop", "1", "-t", "1", "-i", f("bars.png"), "-vf", "scale=640:360:out_color_matrix=bt601:out_range=tv,setparams=colorspace=smpte170m:color_primaries=smpte170m:color_trc=smpte170m", ...x264, "-crf", "8", f("old.mp4"));
  same(await exportOne(f("old.mp4")), "old small video");
  for (const x of [clip, f("old.mp4")]) same((await dubOne(x, true)).out, "dubbed video");
  same(await thumbnail(await probe(clip), 0.5, f("bars.jpg")), "small picture of a video");
  // music video: a picture (slow zoom, so only the bars in the middle), then a clip
  ff(...beep(4), f("song.wav"));
  const scene = (id: number, x: Partial<Scene>): Scene => ({ id, section: "verse", start: id * 2, end: id * 2 + 2, lyric: "", camera: "", imagePrompt: "", motionPrompt: "", imageStatus: "done", clipStatus: "todo", ...x });
  const song = await renderMusicVideo({ dir: f("music 100% {1}"), audio: f("song.wav"), analysis: { duration: 4, bpm: 120, beats: [], downbeats: [], energy: [] }, lyrics: [], title: "Bars", fontsDir: fonts,
    scenes: [scene(0, { image: f("bars.png") }), scene(1, { clip })], shots: [0, 1].map(k => ({ start: k * 2, end: k * 2 + 2, scene: k, offset: 0, punch: false })),
    settings: { ...DEFAULT_RENDER, aspect: "16:9", height: 720, showTitle: false, grade: "none", fadeOutSec: 0, hookClip: false } });
  for (const t of [1, 2.2]) want.slice(1, 4).forEach((c, i) => { const got = rgb(song.full, t, 30 + 20 * i, 50); assert.ok(got.every((v, k) => Math.abs(v - c[k]) <= 9), `music video at ${t} s: ${real[i + 1]} became ${got}`); });
  assert.match(spawnSync(F, ["-hide_banner", "-i", song.full], { encoding: "utf8" }).stderr, /Video: h264[^\n]*bt709/, "the file says which colours it has");
  same(await burnDual(f("old.mp4"), [{ start: 0, end: 0.1, text: "Hello" }], ["Bonjour"], "fr", f("two languages.mp4"), fonts), "video with two languages");
  const mix = await renderCompilation({ items: [{ file: f("bars.png"), title: "" }, { file: gif, title: "" }], out: f("mix.mp4"), fontsDir: fonts, aspect: "16:9", height: 360, fadeSec: 0, nowPlaying: false, repeat: 1 });
  same(mix.file, "picture in a long mix");
});

test("sound that starts late or has a hole stays in its place", { timeout: 180_000 }, async () => {
  near(await quiet(await exportOne(late)), 0, 1.5, "editor");
  near(await quiet(await exportOne(late, { speed: 2 })), 0, 0.75, "editor, twice as fast");
  for (const again of [false, true]) near(await quiet((await dubOne(late, again)).out), 0, 1.5, "Dubbing");
  near(await quiet(await exportOne(late, { reverse: true })), 2.5, 4, "editor, backwards");
  const p = project(), m = await probe(late); p.media.push(m); T.addClip(p, m.id);
  near(await music(p, f("for-captions.mp3")), 0, 1.5, "sound for captions");
  const { heard, lines } = await heardIn(late);
  near(heard, 0, 1.5, "sound for captions in Repurpose"); assert.equal(lines[0].start, 1.5);
  const pcm = await decodeAudio(late, 8000), loud = pcm.findIndex(v => Math.abs(v) > 0.02) / 8000;
  assert.ok(Math.abs(loud - 1.5) < 0.1, `beat finder: ${loud}`);
  near(await quiet(await cutShort({ video: late, start: 0, end: 30, out: f("short.mp4"), fontsDir: fonts })), 0, 1.5, "Short");
  assert.ok(Math.abs((await facts(f("short.mp4"))).seconds - 4) < 0.1, "a Short stops where the video stops");
  near(await quiet((await renderCompilation({ items: [{ file: late, title: "" }, { file: photo, title: "" }], out: f("late-mix.mp4"), fontsDir: fonts, aspect: "16:9", height: 360, fadeSec: 0, nowPlaying: false, repeat: 1 })).file), 4, 9, "long mix: the sound of the first video ends with its picture, then a photo for 5 seconds");
  near(await quiet(await brandFinish(late, f("brand.mp4"), { id: "b", name: "B", logo: photo, logoPos: "tr", logoSize: 10 } as Parameters<typeof brandFinish>[2])), 0, 1.5, "logo on a video");
  ff(...beep(4), "-af", "aselect='not(between(t,1,2.5))'", "-c:a", "pcm_s16le", f("hole.mkv")); ff(...pattern(320, 180, 4), "-i", f("hole.mkv"), ...x264, "-c:a", "copy", f("with hole.mkv"));
  near(await quiet(await exportOne(f("with hole.mkv"))), 1, 2.5, "hole in the sound");
});

test("a second sound track (iPhone 16, screen recorders): every tool listens to the first one", { timeout: 180_000 }, async () => {
  ff(...pattern(360, 640, 4), "-itsoffset", "1.5", ...beep(2.5), "-f", "lavfi", "-i", "sine=f=900:r=48000:d=4,aformat=channel_layouts=4.0", "-map", "0:v", "-map", "1:a", "-map", "2:a",
    ...x264, "-c:a:0", "aac", "-c:a:1", "pcm_s16le", "-disposition:a:1", "default", f("two tracks.mov"));
  const raw = fs.readFileSync(f("two tracks.mov"));                                       // "spatial" sound of an iPhone: ffmpeg has no reader for it
  raw.write("apac", raw.lastIndexOf("sowt"), "latin1"); fs.writeFileSync(f("IMG_1600.MOV"), raw);
  assert.match(spawnSync(F, ["-hide_banner", "-i", f("IMG_1600.MOV")], { encoding: "utf8" }).stderr, /Audio: aac[^]*Audio: none \(apac/);
  for (const name of ["two tracks.mov", "IMG_1600.MOV"]) {
    const file = f(name), m = await probe(file), p = project("9:16"); p.media.push(m); T.addClip(p, m.id);
    assert.deepEqual([m.kind, m.hasAudio, m.width, m.height], ["video", true, 360, 640], name);
    near(await quiet(file), 0, 1.5, `${name}: quiet parts`);
    near(await quiet(await exportOne(file, {}, { aspect: "9:16" })), 0, 1.5, `${name}: export`);
    near(await quiet((await dubOne(file)).out), 0, 1.5, `${name}: Dubbing`);
    near(await music(p, f("two.mp3")), 0, 1.5, `${name}: sound for captions`);
    near((await heardIn(file)).heard, 0, 1.5, `${name}: captions in Repurpose`);
    assert.ok(Math.abs((await decodeAudio(file, 8000)).findIndex(v => Math.abs(v) > 0.02) / 8000 - 1.5) < 0.1, `${name}: beat finder`);
    near(await quiet(await cutShort({ video: file, start: 0, end: 30, out: f("two-short.mp4"), fontsDir: fonts })), 0, 1.5, `${name}: Short`);
    near(await quiet(await burnDual(file, [{ start: 0, end: 1, text: "Hello" }], ["Bonjour"], "fr", f("two-dual.mp4"), fonts)), 0, 1.5, `${name}: two languages`);
  }
});

test("songs that do not say how long they are: the real length, not a guess", { timeout: 120_000 }, async () => {
  // silence, then loud noise: ffmpeg's guess from the size of the file is far too long
  const song = ["-f", "lavfi", "-i", "anoisesrc=r=44100:d=30:a=0.5,volume='if(lt(t,10),0,1)':eval=frame", "-ac", "2"];
  ff(...song, "-q:a", "2", "-write_xing", "0", "-id3v2_version", "0", f("song.mp3")); ff(...song, "-c:a", "aac", "-b:a", "192k", f("song.aac"));
  for (const name of ["song.mp3", "song.aac"]) {
    const m = /Duration: 00:(\d+):(\d+)/.exec(spawnSync(F, ["-hide_banner", "-i", f(name)], { encoding: "utf8" }).stderr)!;
    assert.ok(+m[1] * 60 + +m[2] > 40, `${name}: the guess is wrong, so this test means something`);
    assert.ok(Math.abs((await probe(f(name))).duration - 30) < 0.15, `${name} in the editor`); assert.ok(Math.abs((await mediaDuration(f(name))) - 30) < 0.15, name);
  }
});

test("old camera and TV recordings (interlaced): no stripes on things that move", { timeout: 120_000 }, async () => {
  const W = 768, H = 576;
  ff("-f", "lavfi", "-i", `color=c=black:s=${W}x${H}:r=50:d=4`, "-f", "lavfi", "-i", `color=c=white:s=60x${H}:r=50:d=4`, "-filter_complex", "[0][1]overlay=x='mod(t*600,700)':shortest=1,tinterlace=mode=interleave_top,setfield=tff",
    ...x264, "-x264opts", "tff=1", "-crf", "10", f("camera.mp4"));
  /** Points that are very different from the line above and the line below. */
  const stripes = (file: string, t: number) => {
    const p = execFileSync(F, ["-v", "error", ...(/jpg$/.test(file) ? [] : ["-ss", String(t)]), "-i", file, "-frames:v", "1", "-vf", "format=gray", "-f", "rawvideo", "-"], { maxBuffer: 1e8 }), w = p.length / H;
    let n = 0; for (let i = w; i < p.length - w; i++) if (Math.abs(p[i] - p[i - w]) > 90 && Math.abs(p[i] - p[i + w]) > 90 && p[i] > p[i - w] === p[i] > p[i + w]) n++;
    return n;
  };
  assert.equal((await facts(f("camera.mp4"))).fields, true); assert.equal((await facts(normal)).fields, false);
  assert.ok(stripes(f("camera.mp4"), 1) > 3000, `the test file has stripes: ${stripes(f("camera.mp4"), 1)}`);
  assert.ok(stripes(await thumbnail(await probe(f("camera.mp4")), 1, f("camera.jpg"), W), 0) < 50, "small picture");
  const out = await exportOne(f("camera.mp4"), {}, { height: H });
  for (const t of [0.5, 1, 1.7]) assert.ok(stripes(out, t) < 50, `export at ${t} s: ${stripes(out, t)}`);
  const dubbed = (await dubOne(f("camera.mp4"))).out; for (const t of [0.5, 1, 1.7]) assert.ok(stripes(dubbed, t) < 50, `Dubbing at ${t} s: ${stripes(dubbed, t)}`);
  const info = await inspect(f("camera.mp4")), look = { layout: "center" as const, keys: [{ t: 0, v: 0.5 }], zoom: null, look: null, focus: null };
  const graph = viewGraph(info, look, places("center", { top: 0, bottom: 0, left: 0, right: 0 }, 4 / 3), 25, 0);
  assert.match(graph, /^\[0:v\]bwdif=/, "Repurpose too");
  ff("-i", f("camera.mp4"), "-filter_complex", graph, "-map", "[v]", "-frames:v", "3", ...x264, f("camera-clip.mp4"));
  assert.doesNotMatch(viewGraph(await inspect(late), look, places("center", { top: 0, bottom: 0, left: 0, right: 0 }, 16 / 9), 30, 0), /bwdif/);
});

test("backwards: pictures and sound of a long clip, in the right order", { timeout: 180_000 }, async () => {
  const cols = ["red", "lime", "blue", "white", "black"], sec = 2;                       // 10 seconds: longer than one part of 4 seconds
  ff(...cols.flatMap(c => ["-f", "lavfi", "-i", `color=c=${c}:s=320x180:r=30:d=${sec}`]), "-f", "lavfi", "-i", "sine=f=600:r=48000:d=10,volume=0:enable='between(t,1,4)'",
    "-filter_complex", `${cols.map((_, i) => `[${i}:v]`).join("")}concat=n=5:v=1:a=0[v]`, "-map", "[v]", "-map", "5:a", ...x264, ...aac, f("story.mp4"));
  const out = await exportOne(f("story.mp4"), { reverse: true }), all = await facts(out);
  assert.ok(Math.abs(all.seconds - 10) < 0.05, `${all.seconds}`);
  assert.deepEqual([0.1, 1.9, 2.1, 3.9, 4.1, 5.9, 6.1, 7.9, 8.1, 9.9].map(t => colour(out, t, 50, 50)), ["black", "black", "white", "white", "blue", "blue", "green", "green", "red", "red"]);
  const q = await detectSilence(out, 0.5, -40);
  assert.ok(q.length === 1 && Math.abs(q[0].start - 6) < 0.1 && Math.abs(q[0].end - 9) < 0.1, JSON.stringify(q));
  const part = await exportOne(f("story.mp4"), { reverse: true, in: 1, out: 9, speed: 2 });
  assert.ok(Math.abs((await facts(part)).seconds - 4) < 0.05);
  assert.deepEqual([0.2, 1, 2, 3, 3.8].map(t => colour(part, t, 50, 50)), ["black", "white", "blue", "green", "red"]);
});

test("import: the person sees which file was not added, and why", async () => {
  const said: string[] = [], editor = new EditorService({ settings: () => ({ outputDir: f("out") }) as Settings, keys: () => ({}), fontsDir: fonts, log: m => said.push(m), emit: () => undefined });
  const p = editor.create("Files", "16:9");
  fs.writeFileSync(f("broken.mp4"), "this is not a video"); fs.writeFileSync(f("broken.png"), "this is not a picture");
  const some = await editor.importMedia(p.id, [normal, f("broken.mp4"), gif]);
  assert.deepEqual(some.media.map(m => m.name), ["normal.mp4", "sticker.gif"]);
  assert.equal(some.problems.length, 1); assert.match(some.problems[0], /broken\.mp4/);
  assert.equal(editor.get(p.id).media.length, 2); assert.ok(!("problems" in editor.get(p.id)), "not saved in the project");
  const before = JSON.stringify(editor.get(p.id));
  await assert.rejects(editor.importMedia(p.id, [f("broken.png")]), /Cannot read the picture broken\.png\. Open it on your computer and save it as JPG or PNG\./);
  await assert.rejects(editor.importMedia(p.id, [f("gone.mp4")]), /gone\.mp4/);
  assert.equal(JSON.stringify(editor.get(p.id)), before, "nothing changed");

  const moved = project(), m = await probe(normal); moved.media.push({ ...m, path: f("moved away.mp4"), name: "moved away.mp4" }); T.addClip(moved, m.id);
  await assert.rejects(renderEdit({ project: moved, out: f("x.mp4"), fontsDir: fonts, opts: { quality: "draft" } }), /Clip 1 \(moved away\.mp4\): the file is not in its folder any more\. Put it back, or remove the clip\./);
});
