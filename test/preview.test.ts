// Small copies for files that a player in the window cannot show (HEVC of a phone on a PC without HEVC, Dolby sound, Apple Lossless).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { detectSilence, facts } from "../src/main/editor/media.ts";
import { ffmpegPath } from "../src/main/music/ffmpeg.ts";
import { PreviewCopies } from "../src/main/preview.ts";
import type { PreviewProgress } from "../src/shared/types.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "fas-preview Zara's វីដេអូ-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const f = (n: string) => path.join(root, n), F = ffmpegPath();
const ff = (...a: string[]) => { execFileSync(F, ["-v", "error", "-y", ...a], { stdio: ["ignore", "pipe", "pipe"] }); };
const hevc = (more = "") => ["-c:v", "libx265", "-preset", "ultrafast", "-x265-params", `log-level=error${more}`, "-tag:v", "hvc1"], aac = ["-c:a", "aac"];
const x264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"];
const beep = (sec: number) => ["-f", "lavfi", "-i", `sine=f=600:r=48000:d=${sec}`];
/** One second red, one second blue, one second white. */
const story = (size: string) => [...["red", "blue", "white"].flatMap(c => ["-f", "lavfi", "-i", `color=c=${c}:s=${size}:r=30:d=1`]), "-filter_complex", "[0][1][2]concat=n=3:v=1:a=0,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709[v]", "-map", "[v]"];
const rgb = (file: string, t: number, x = 50, y = 50) => { const raw = execFileSync(F, ["-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", "scale=100:100:flags=area,format=rgb24", "-f", "rawvideo", "-"]); return [...raw.subarray((y * 100 + x) * 3, (y * 100 + x) * 3 + 3)]; };
const near = (a: number[], b: number[], by = 12) => a.every((v, i) => Math.abs(v - b[i]) <= by);
let made = 0;
function maker() {
  const seen: PreviewProgress[] = [], said: string[] = [], dir = f(`copies ${++made}`);
  return { seen, said, dir, copies: new PreviewCopies(dir, p => seen.push(p), m => said.push(m)), files: () => (fs.existsSync(dir) ? fs.readdirSync(dir) : []) };
}

const phone = f("IMG_1234.MOV"); ff(...story("540x960"), ...hevc(), "-pix_fmt", "yuv420p", phone);

test("a phone video: small copy that every window plays, with the same length, times, shape and colours", { timeout: 120_000 }, async () => {
  const m = maker();
  ff(...story("1920x1080").slice(0, -4), "-itsoffset", "1.5", ...beep(1.5), ...story("").slice(-4), "-map", "3:a", ...hevc(), "-pix_fmt", "yuv420p", ...aac, f("big.mov"));
  const copy = (await m.copies.get(f("big.mov"), "no-picture"))!, c = await facts(copy);
  assert.deepEqual([c.codec, c.soundCodec, c.width, c.height, c.fps], ["h264", "aac", 960, 540, 30]);
  assert.ok(Math.abs(c.seconds - 3) < 0.1, `${c.seconds}`);
  for (const t of [0.1, 0.9, 1.1, 1.9, 2.1, 2.8]) assert.ok(near(rgb(copy, t), rgb(f("big.mov"), t)), `picture at ${t} s`);
  const quiet = await detectSilence(copy, 0.3, -40);
  assert.ok(quiet.some(q => q.start < 0.1 && Math.abs(q.end - 1.5) < 0.1), `the sound still starts after 1.5 s: ${JSON.stringify(quiet)}`);
  assert.deepEqual([m.seen[0].file, m.seen[0].kind, m.seen[0].name, m.seen[0].pct], [f("big.mov"), "picture", "HEVC", 0]);
  assert.equal(m.seen.at(-1)!.copy, copy); assert.ok(m.seen.every((p, i) => !i || p.pct >= m.seen[i - 1].pct), "goes up only");

  const n = m.seen.length, t0 = Date.now();
  assert.equal(await m.copies.get(f("big.mov"), "no-picture"), copy, "made only once");
  assert.ok(m.seen.length === n && Date.now() - t0 < 200);
  assert.equal(await new PreviewCopies(m.dir).get(f("big.mov"), "error"), copy, "still there after the app was closed");
  ff(...story("640x360"), ...hevc(), "-pix_fmt", "yuv420p", f("big.mov"));
  assert.notEqual(await m.copies.get(f("big.mov"), "error"), copy, "the file has changed: a new copy");
});

test("lying on its side, wide pixels, uneven sizes, HDR: the copy looks like the export", { timeout: 120_000 }, async () => {
  const m = maker(), size = async (file: string) => { const c = await facts((await m.copies.get(file, "no-picture"))!); return [c.width, c.height, c.pixel, c.hdr]; };
  ff("-display_rotation", "90", "-i", phone, "-c", "copy", f("turned.mov"));
  assert.deepEqual(await size(f("turned.mov")), [960, 540, 1, false]);
  assert.deepEqual(await size(phone), [540, 960, 1, false]);
  ff("-f", "lavfi", "-i", "testsrc2=s=640x720:r=25:d=1", "-vf", "setsar=2", "-c:v", "mpeg4", f("wide.mp4"));
  assert.deepEqual(await size(f("wide.mp4")), [960, 540, 1, false]);
  ff("-f", "lavfi", "-i", "testsrc=s=351x271:r=25:d=1", "-c:v", "mjpeg", "-pix_fmt", "yuvj444p", f("odd.mov"));
  assert.deepEqual(await size(f("odd.mov")), [352, 272, 1, false]);
  ff("-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=1", "-vf", "format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc", ...hevc(":colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc"), f("hdr.mov"));
  assert.ok((await facts(f("hdr.mov"))).hdr);
  assert.deepEqual(await size(f("hdr.mov")), [960, 540, 1, false]);
});

test("sound that a window cannot play; files that are fine are left alone", { timeout: 120_000 }, async () => {
  const m = maker(), picture = ["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=2"];
  ff(...picture, ...beep(2), ...x264, "-c:a", "ac3", f("film.mp4")); ff(...beep(2), "-c:a", "alac", f("song.m4a"));
  const film = await facts((await m.copies.get(f("film.mp4"), "no-sound"))!), song = await facts((await m.copies.get(f("song.m4a"), "error"))!);
  assert.deepEqual([film.codec, film.soundCodec], ["h264", "aac"]); assert.deepEqual([song.codec, song.soundCodec, song.width], ["", "aac", 0]);
  assert.deepEqual(m.seen.filter(p => p.pct === 0).map(p => [p.kind, p.name]), [["sound", "Dolby"], ["sound", "Apple Lossless"]]);

  ff(...picture, ...x264, f("silent.mp4")); ff(...picture, ...beep(2), ...x264, ...aac, f("fine.mp4")); ff(...beep(2), f("fine.mp3"));
  ff("-i", f("fine.mp3"), "-f", "lavfi", "-i", "color=c=red:s=100x100", "-map", "0:a", "-map", "1:v", "-frames:v", "1", "-c:a", "copy", "-disposition:v", "attached_pic", f("with picture.mp3"));
  ff(...picture, "-frames:v", "1", f("photo.png"));
  for (const [file, problem] of [["silent.mp4", "no-sound"], ["fine.mp4", "no-sound"], ["fine.mp3", "no-picture"], ["with picture.mp3", "no-picture"], ["photo.png", "error"]] as const) assert.equal(await m.copies.get(f(file), problem), null, file);
  assert.equal(m.files().length, 2);
  assert.ok(await m.copies.get(f("fine.mp4"), "error"), "the player stopped with an error: try with a copy");
});

test("what somebody looks at comes first; the others wait; each file is made only once", { timeout: 120_000 }, async () => {
  const m = maker(), names = ["a", "b", "c", "d"].map(n => f(`${n}.mov`)), ready = () => m.seen.filter(p => p.copy).map(p => path.basename(p.file));
  ff("-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=30:d=5", ...hevc(), "-pix_fmt", "yuv420p", names[1]);
  fs.copyFileSync(phone, names[0]); fs.copyFileSync(names[1], names[2]); fs.copyFileSync(phone, names[3]);
  ff("-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=1", ...x264, f("normal.mp4"));
  await m.copies.more([...names, f("normal.mp4"), f("gone.mov")]);
  assert.equal(m.seen.length, 0, "nobody has seen a problem on this PC yet: nothing to prepare");

  await m.copies.get(names[0], "no-picture");                                         // now it is known that HEVC does not work here
  await m.copies.more([...names, f("normal.mp4"), f("gone.mov")]);
  await m.copies.get(names[3], "no-picture");
  assert.ok(ready().includes("d.mov") && !ready().includes("c.mov"), `d did not wait for b and c: ${ready()}`);
  assert.equal(new Set(await Promise.all([...names, ...names].map(n => m.copies.get(n, "no-picture")))).size, 4);
  assert.deepEqual(m.files().length, 4, "one copy for each file");
  assert.equal(m.seen.filter(p => p.pct === 0).length, 4); assert.equal(m.seen.filter(p => p.copy).length, 4);
});

test("a broken file: a clear message and nothing half-made; old copies go away", { timeout: 60_000 }, async () => {
  const m = maker(), bytes = fs.readFileSync(phone);
  bytes.fill(0, 200, bytes.indexOf("moov") - 8); fs.writeFileSync(f("broken.mov"), bytes);             // the list is there, the pictures are not
  await assert.rejects(m.copies.get(f("broken.mov"), "error"), /The preview cannot show this file\. It may be damaged or not complete\./);
  assert.deepEqual(m.files(), []); assert.equal(m.said.length, 1); assert.equal(m.seen.at(-1)!.failed, true);
  await assert.rejects(m.copies.get(f("gone.mov"), "error"), /File not found/);

  const day = 86_400_000, now = Date.now(), put = (n: string, days: number, size = 10) => { const x = path.join(m.dir, n); fs.writeFileSync(x, ""); fs.truncateSync(x, size); fs.utimesSync(x, new Date(now - days * day), new Date(now - days * day)); };
  const id = (c: string) => c.repeat(20);
  put(`${id("a")}.mp4`, 1); put(`${id("b")}.mp4`, 15); put(`${id("c")}.part.mp4`, 0); put(`${id("d")}.m4a`, 13); put("not ours.mp4", 90);
  m.copies.clean(now);
  assert.deepEqual(m.files().sort(), [`${id("a")}.mp4`, `${id("d")}.m4a`, "not ours.mp4"]);
  put(`${id("e")}.mp4`, 2, 2.9e9); put(`${id("f")}.mp4`, 3, 2e8);
  m.copies.clean(now);
  assert.deepEqual(m.files().sort(), [`${id("a")}.mp4`, `${id("e")}.mp4`, "not ours.mp4"], "3 GB at most: the ones not used for the longest time go first");
});

test("closing the app stops the work", { timeout: 60_000 }, async () => {
  const m = maker();
  ff("-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=30:d=12", ...hevc(), "-pix_fmt", "yuv420p", f("long.mov"));
  const wait = m.copies.get(f("long.mov"), "error"); wait.catch(() => undefined);
  while (!m.files().length) await new Promise(r => setTimeout(r, 20));
  m.copies.stop();
  await assert.rejects(wait);
  assert.deepEqual(m.files(), []); assert.deepEqual(m.said, [], "that is no problem to write down");
});
