// Repurpose Studio, part 3: choosing clips, following the person, captions (also Khmer), every 9:16 layout, sound, voice, translation, checklist, ZIP, and changing a finished clip.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { ffmpeg } from "../src/main/music/ffmpeg.ts";
import { probe } from "../src/main/editor/media.ts";
import { inspect, listen, planClips, tighten, type Span } from "../src/main/studio/analyze.ts";
import { clipAss, H, hookClearOfFaces, lettersOf, places, rows, shortCaptions, tidyTimes, timingProblems, W, words } from "../src/main/studio/captions.ts";
import { blocking, checkClip } from "../src/main/studio/checklist.ts";
import { csvCell } from "../src/main/studio/bundle.ts";
import { cleanTags, hear, hearingParts, pickMoments, translate, writeWords, type Listener } from "../src/main/studio/localize.ts";
import { recut } from "../src/main/studio/make.ts";
import { loadFaceFinder } from "../src/main/studio/pico.ts";
import { brollTimes, facesOnScreen, mapLines, measureLoudness, renderClip, timeline, toClip, toSource, type ClipJob } from "../src/main/studio/render.ts";
import { StudioService } from "../src/main/studio/service.ts";
import { ASIDE, cameraPath, chooseLayout, faceBands, grayFrames, lookAt, type Key, type Look } from "../src/main/studio/track.ts";
import { pickVoiceModel, shorten, voiceCaptions, voiceThatFits, wav, type Speaker } from "../src/main/studio/tts.ts";
import { makeSource } from "../src/main/studio/adapters/normalize.ts";
import { DEFAULT_REPURPOSE, DEFAULT_STUDIO, LOUDNESS, PRESETS, cleanOptions, postText, presetSpec, type CaptionLook, type ClipLayout, type StudioClip } from "../src/shared/studio.ts";
import type { Settings } from "../src/shared/types.ts";
import type { AiJson } from "../src/main/grow/ai.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "fas-clips Zara's វីដេអូ-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const fonts = path.resolve("assets/fonts"), face = path.resolve("test/fixtures/portrait.jpg"), finder = loadFaceFinder(path.resolve("assets/vision/facefinder"))!;
const x264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"];
const file = (n: string) => path.join(root, n);

/** 640x360 with one or two portraits; `x` = position over time. */
async function people(name: string, sec: number, x: string[], size = 300, sound = true) {
  const f = file(name);
  if (fs.existsSync(f)) return f;
  let v = "[0:v]"; const g = x.map((p, i) => { const s = `[${i + 1}:v]scale=${size}:${size}[f${i}];${v}[f${i}]overlay=x='${p}':y=40:shortest=1[v${i}]`; v = `[v${i}]`; return s; });
  await ffmpeg(["-f", "lavfi", "-i", `color=c=0x506070:s=640x360:r=25:d=${sec}`, ...x.flatMap(() => ["-loop", "1", "-framerate", "25", "-i", face]), ...(sound ? ["-f", "lavfi", "-i", `sine=f=220:d=${sec},volume=0.25`] : []),
    "-filter_complex", g.join(";"), "-map", v, ...(sound ? ["-map", `${x.length + 1}:a`, "-c:a", "aac"] : []), "-t", String(sec), ...x264, f]);
  return f;
}
const look = async (f: string, span?: Span) => { const info = await inspect(f), s = span ?? { start: 0, end: info.duration }; return { info, look: await lookAt(await grayFrames(f, s, info), finder) }; };

// ------------------------------------------------------------ choosing the parts
test("clips: exact length, best parts, never on top of each other, short videos", () => {
  const quiet = { cuts: [], silences: [], energy: [] };
  const a = planClips({ duration: 100, count: 5, length: 15, min: 15, max: 45, signals: quiet });
  assert.equal(a.spans.length, 5); assert.equal(a.note, null);
  assert.ok(a.spans.every(s => Math.abs(s.end - s.start - 15) < 0.01));
  const loud = { cuts: [30], silences: [{ start: 29, end: 30 }], energy: Array.from({ length: 200 }, (_, i) => (i >= 60 && i < 100 ? 1 : 0.1)) };
  assert.ok(Math.abs(planClips({ duration: 100, count: 1, length: 15, min: 15, max: 45, signals: loud }).spans[0].start - 30) < 0.2, "starts where it gets loud, on the new shot");
  const short = planClips({ duration: 40, count: 5, length: 15, min: 15, max: 45, signals: quiet });
  assert.equal(short.spans.length, 2); assert.match(short.note!, /40 s long, so 2 clips fit, not 5/);
  assert.deepEqual(planClips({ duration: 8, count: 3, length: 30, min: 15, max: 45, signals: quiet }).spans.map(s => [s.start, s.end]), [[0, 8]]);
  const ai = planClips({ duration: 120, count: 3, length: "smart", min: 10, max: 30, signals: quiet, picks: [{ start: 50, end: 70 }, { start: 60, end: 75 }, { start: 100, end: 103 }, { start: 500, end: 510 }] });
  assert.ok(ai.spans.some(s => s.start === 50 && s.end === 70), "the AI's best moment"); assert.ok(ai.spans.some(s => s.start === 100 && s.end === 110), "a moment that is too short is made longer");
  // many random videos: always in order, inside the video, no overlap, as many as fit
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let n = 0; n < 60; n++) {
    const D = 20 + rnd() * 400, count = 1 + Math.floor(rnd() * 10), min = 5 + rnd() * 15, max = min + rnd() * 30, some = (k: number) => Array.from({ length: k }, () => rnd() * D).sort((x, y) => x - y);
    const r = planClips({ duration: D, count, length: n % 3 ? "smart" : 15, min, max, signals: { cuts: some(12), silences: some(8).map(t => ({ start: t, end: t + 0.7 })), energy: some(D * 2) }, picks: some(3).map(t => ({ start: t, end: t + 5 + rnd() * 40 })) }).spans;
    assert.ok(r.length >= 1 && r.length <= count);
    r.forEach((s, i) => { assert.ok(s.start >= 0 && s.end <= D + 0.05 && s.end > s.start, JSON.stringify(s)); if (i) assert.ok(s.start >= r[i - 1].end - 0.002, `overlap: ${JSON.stringify(r)}`); });
  }
});

test("long pauses are cut, captions move with them, a trim keeps changed captions", () => {
  const span = { start: 10, end: 30 }, pauses = [{ start: 14, end: 16 }, { start: 20, end: 20.4 }, { start: 24, end: 27 }];
  assert.deepEqual(tighten(span, pauses), [{ start: 10, end: 14.15 }, { start: 15.85, end: 24.15 }, { start: 26.85, end: 30 }]);
  assert.deepEqual(tighten(span, [{ start: 10, end: 25 }]), [span], "a mostly quiet video is not a talking video: nothing is cut");
  const t = timeline(span, pauses, { tighten: true, hook: "card", outro: "Follow" }, 25);
  assert.deepEqual([t.intro, t.outro, t.parts.length], [38 / 25, 2, 3]);
  assert.ok(Math.abs(t.total - (38 / 25 + 4.15 + 8.3 + 3.15 + 2)) < 0.07);
  for (const s of [10.5, 13, 17, 23.9, 28]) assert.ok(Math.abs(toSource(t, toClip(t, s)!)! - s) < 1e-6);
  assert.equal(toClip(t, 15), null);
  const lines = mapLines([{ start: 13, end: 17, text: "over the cut" }, { start: 14.5, end: 15.5, text: "only in the pause" }], t);
  assert.deepEqual(lines.map(l => l.text), ["over the cut"]); assert.ok(Math.abs(lines[0].end - lines[0].start - 2.3) < 0.05);

  const o = { tighten: false, hook: "text" as const, outro: "" }, a = timeline({ start: 10, end: 20 }, [], o, 25), b = timeline({ start: 12, end: 24 }, [], o, 25);
  const said = [{ start: 10.5, end: 13, text: "first line" }, { start: 13, end: 16, text: "second line" }, { start: 20.5, end: 23, text: "third line" }];
  const mine = mapLines(said.slice(0, 2), a).map(c => (c.text === "second line" ? { ...c, text: "MY OWN WORDS" } : c));
  assert.deepEqual(recut(mine, a, b, said).map(c => [c.text, Math.round(c.start), Math.round(c.end)]), [["first line", 0, 1], ["MY OWN WORDS", 1, 4], ["third line", 9, 11]]);
});

// ------------------------------------------------------------ texts
const KM = "សូមស្វាគមន៍មកកាន់ព្រៃឫស្សី ថ្ងៃនេះយើងនឹងសាងសង់ផ្ទះថ្មីមួយនៅក្នុងព្រៃ", ZH = "欢迎来到竹林，今天我们要在森林里建一座新房子";
test("captions: short, readable, words are never broken, also in Khmer and Chinese", () => {
  for (const t of [KM, ZH, "Welcome to the bamboo forest. Today we build a new house!", "ยินดีต้อนรับสู่ป่าไผ่ วันนี้เราจะสร้างบ้านใหม่"]) {
    assert.equal(words(t).join(""), t);
    const c = shortCaptions([{ start: 2, end: 9, text: t }]);
    assert.ok(c.length >= (lettersOf(t) > 34 ? 2 : 1) && c.every(x => lettersOf(x.text) <= 34), JSON.stringify(c.map(x => [x.text, lettersOf(x.text)])));
    assert.equal(c.map(x => x.text).join("").replace(/\s/g, ""), t.replace(/\s/g, ""));
    assert.deepEqual(timingProblems(c, 10), []); assert.deepEqual([c[0].start, c[c.length - 1].end], [2, 9]);
  }
  assert.ok(rows(KM, 76, 900).length > 1); assert.equal(rows(KM, 76, 900).flat().join(""), KM); assert.equal(rows("plain English text that is long enough for two rows", 76, 900).length, 1);
  assert.deepEqual(timingProblems([{ start: 0, end: 0.2, text: "a" }, { start: 0.1, end: 2, text: "b" }, { start: 3, end: 3.6, text: "this is far too much text for such a short time" }, { start: 9, end: 12, text: "c" }], 10).map(p => [p.index, p.problem.split(" ").slice(0, 2).join(" ")]), [[0, "shows only"], [1, "is on"], [2, "too fast"], [3, "ends after"]]);
  assert.deepEqual(tidyTimes([{ start: 2, end: 4, text: "b" }, { start: 0, end: 2.5, text: "a" }, { start: 4, end: 4.2, text: " " }], 3.5), [{ start: 0, end: 2, text: "a" }, { start: 2, end: 3.5, text: "b" }]);
});

test("all texts stay where the apps' buttons do not cover them", async () => {
  const dir = file("ass"); fs.mkdirSync(path.join(dir, "fonts"), { recursive: true });
  for (const f of fs.readdirSync(fonts)) if (/\.(ttf|otf)$/i.test(f)) fs.copyFileSync(path.join(fonts, f), path.join(dir, "fonts", f));
  const box = async (ass: string) => {
    fs.writeFileSync(path.join(dir, "t.ass"), ass);
    await ffmpeg(["-f", "lavfi", "-i", `color=c=black:s=${W}x${H}:r=10:d=2`, "-vf", "ass=t.ass:fontsdir=fonts,format=gray", "-ss", "1", "-frames:v", "1", "-f", "rawvideo", "t.raw"], { cwd: dir });
    const px = fs.readFileSync(path.join(dir, "t.raw")), b = { l: W, t: H, r: 0, b: 0 };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (px[y * W + x] > 60) { b.l = Math.min(b.l, x); b.r = Math.max(b.r, x); b.t = Math.min(b.t, y); b.b = Math.max(b.b, y); }
    return b;
  };
  const cases: [ClipLayout, CaptionLook, string, string, number][] = [["track", "bold-pop", "welcome to the bamboo forest", "I built a whole house from bamboo in 7 days", 16 / 9], ["split", "clean", KM.slice(0, 34), KM, 16 / 9], ["blur", "karaoke-yellow", KM.slice(0, 40), "Bamboo house", 16 / 9], ["safe-pad", "boxed", "Today we build a house", KM, 9 / 16], ["fill", "bold-pop", "Xin chào các bạn, hôm nay", "Chưa ai làm nhà tre như thế này", 9 / 16]];
  for (const spec of PRESETS) for (const [layout, style, cap, hook, ar] of spec.id === "all_9_16" ? cases : cases.slice(0, 2)) {
    const b = await box(clipAss({ safe: spec.safe, layout, look: style, captions: [{ start: 0, end: 2, text: cap }], hook: { text: hook, start: 0, end: 2, card: false }, outro: null, credit: { text: "Video: @maker (Douyin)", start: 0, end: 2 }, handle: "@BambooZara" }, places(layout, spec.safe, ar)));
    assert.ok(b.l >= spec.safe.left - 2 && b.r <= W - spec.safe.right + 2 && b.t >= spec.safe.top - 2 && b.b <= H - spec.safe.bottom + 2 && b.r - b.l > 300, `${spec.id} ${layout} ${style}: ${JSON.stringify(b)} not inside ${JSON.stringify(spec.safe)}`);
  }
});

test("the hook text does not hide a face: it moves below it, and stays on top when that is better", async () => {
  const safe = presetSpec("tiktok_9_16").safe, top = places("track", safe, 16 / 9), hook = "She built it with one knife", at = (a: number, b: number) => ({ a: a * H, b: b * H });
  const move = (faces: { a: number; b: number }[], p = top, h = hook) => hookClearOfFaces(p, h, safe, faces);
  const low = move([at(0.1, 0.4)]); assert.ok(low.hookBottom !== null && low.hookBottom < top.captionBottom - 200, "below the face, above the captions");
  assert.equal(move([]), top); assert.equal(move([at(0.35, 0.6)]), top, "the face is lower: the top is free"); assert.equal(move([at(0.1, 0.95)]), top, "a face over the whole picture: no better place"); assert.equal(move([at(0.1, 0.4)], top, ""), top);
  assert.equal(move([at(0.1, 0.4), at(0.4, 0.6), at(0.4, 0.6), at(0.4, 0.6), at(0.4, 0.6)]), top, "only for a moment");
  const split = places("split", safe, 16 / 9); assert.equal(move([at(0.1, 0.4)], split), split, "split has its own place in the middle");
  // faces outside the part that is shown, and faces after the hook, do not count
  const l: Look = { frames: 20, aspect: 16 / 9, speaker: [], shots: [{ a: 0, b: 20, motion: null, tracks: [{ from: 0, to: 19, pts: Array.from({ length: 20 }, (_, i) => ({ i, x: i < 10 ? 0.5 : 0.9, y: 0.3, s: 0.2 })) }] }] };
  assert.equal(faceBands(l, 0, 4, [{ t: 0, v: 0.5 }], 0.316).length, 10); assert.equal(faceBands(l, 0, 1, [{ t: 0, v: 0.5 }], 0.316).length, 6); assert.equal(faceBands(null, 0, 1, [{ t: 0, v: 0.5 }], 1).length, 0);
  assert.deepEqual(faceBands(l, 0, 0.1, [{ t: 0, v: 0.5 }], 0.316).map(f => [+f.a.toFixed(3), +f.b.toFixed(3)]), [[0.19, 0.4]]);
  const wide = { picture: { x: 0, y: 0, w: 1280, h: 720 }, sar: 1, width: 1280, height: 720 } as Parameters<typeof facesOnScreen>[0], see = (zoom: Key[] | null) => facesOnScreen(wide, { layout: "track", keys: [{ t: 0, v: 0.5 }], zoom, look: l, focus: null }, top, 0, 0.1).map(f => [Math.round(f.a), Math.round(f.b)]);
  assert.deepEqual(see(null), [[365, 768]]); assert.deepEqual(see([{ t: 0, v: 1.1 }]), [[324, 768]], "a zoom moves the face up");
  const blur = places("blur", safe, 16 / 9), b = facesOnScreen(wide, { layout: "blur", keys: [], zoom: null, look: l, focus: null }, blur, 0, 0.1)[0]; assert.ok(b.a > blur.picture!.y && b.b < blur.picture!.y + blur.picture!.h, "inside the picture window");
});

// ------------------------------------------------------------ picture
test("finds the person, follows them, and picks the layout", async () => {
  const pick = async (f: string) => { const { info, look: l } = await look(f); return { info, l, c: chooseLayout(info, l, presetSpec("all_9_16").safe) }; };
  const walk = await pick(await people("walk.mp4", 6, ["30+t*45"]));
  assert.equal(walk.c.layout, "track"); assert.equal(walk.l.shots.length, 1); assert.equal(walk.l.shots[0].tracks.length, 1);
  const pts = walk.l.shots[0].tracks[0].pts; assert.ok(pts[pts.length - 1].x - pts[0].x > 0.3, "sees the walk from left to right");
  assert.equal((await pick(await people("two.mp4", 4, ["0", "340"]))).c.layout, "split");
  const make = async (n: string, src: string, vf = "null") => { await ffmpeg(["-f", "lavfi", "-i", src, "-vf", vf, "-t", "4", ...x264, file(n)]); return file(n); };
  assert.equal((await pick(await make("tall.mp4", "testsrc2=s=360x640:r=25"))).c.layout, "fill");
  assert.equal((await pick(await make("square.mp4", "testsrc2=s=360x360:r=25"))).c.layout, "safe-pad");
  const bars = await pick(await make("bars.mp4", "testsrc2=s=640x360:r=25", "scale=360:-2,pad=360:640:0:(oh-ih)/2:black"));
  assert.equal(bars.info.orientation, "landscape", "a wide video inside a portrait one is a wide video"); assert.ok(Math.abs(bars.info.picture.h - 202) <= 4);
});

const job = (f: string, info: ClipJob["info"], l: ClipJob["look"], o: Partial<ClipJob> & { layout: ClipLayout }): ClipJob => ({
  file: f, info, signals: { silences: [] }, span: { start: 0, end: Math.min(4, info.duration) }, look: l, focus: null, options: { ...DEFAULT_REPURPOSE }, hook: "Look at this", captions: [{ start: 1, end: 3, text: "Hello forest" }], credit: "Video: @maker (TikTok)", handle: "@me", narration: null,
  tags: { title: "Title ខ្មែរ", artist: "@me", comment: "Source: https://example.com/1 | Made with AI: voice", copyright: "Video: @maker (TikTok)" }, index: 0, work: file("work it's"), out: p => file(`out/${o.layout}-${p}.mp4`), cover: file(`out/${o.layout}.jpg`), fontsDir: fonts, ...o,
});
/** Middle of the faces in a finished clip. */
const facesIn = async (f: string) => { const r = await look(f); return r.look.shots.flatMap(s => s.tracks).map(t => { const m = [...t.pts].sort((a, b) => a.y - b.y)[t.pts.length >> 1], xs = t.pts.map(p => p.x); return { x: m.x, y: m.y, min: Math.min(...xs), max: Math.max(...xs) }; }); };

test("follow the person: the face stays in the middle; file, loudness and file info are ready for the apps", async () => {
  const f = await people("walk.mp4", 6, ["30+t*45"]), { info, look: l } = await look(f);
  const j = job(f, info, l, { layout: "track", span: { start: 0, end: 6 }, options: { ...DEFAULT_REPURPOSE, presets: ["tiktok_9_16", "facebook_reels_9_16"], zoom: false, captions: false, hook: "none" }, hook: "", captions: [], credit: "" });
  const r = await renderClip(j);
  assert.deepEqual(r.files.map(x => path.basename(x.file)), ["track-tiktok_9_16.mp4", "track-facebook_reels_9_16.mp4"]);
  const m = await probe(r.files[0].file);
  assert.deepEqual([m.width, m.height, Math.round(m.fps), m.hasAudio], [1080, 1920, 25, true]); assert.ok(Math.abs(m.duration - 6) < 0.1, `${m.duration}`);
  const got = await facesIn(r.files[0].file);
  assert.equal(got.length, 1); assert.ok(got[0].min > 0.3 && got[0].max < 0.72, `the face stays near the middle: ${JSON.stringify(got)}`);
  const loud = (await measureLoudness(r.files[0].file))!;
  assert.ok(Math.abs(loud.i - LOUDNESS.lufs) < 1 && loud.tp <= -0.9, JSON.stringify(loud)); assert.ok(Math.abs(r.lufs! - LOUDNESS.lufs) < 1);
  await ffmpeg(["-i", r.files[1].file, "-f", "ffmetadata", file("meta.txt")]);
  const meta = fs.readFileSync(file("meta.txt"), "utf8").replace(/\\/g, "");
  assert.match(meta, /title=Title ខ្មែរ/); assert.match(meta, /artist=@me/); assert.match(meta, /comment=Source: https:\/\/example\.com\/1 \| Made with AI: voice/); assert.match(meta, /copyright=Video: @maker \(TikTok\)/);
  const head = fs.readFileSync(r.files[0].file); assert.ok(head.indexOf("moov") < head.indexOf("mdat"), "starts to play before it is loaded completely");
  assert.ok(fs.existsSync(j.cover)); assert.ok(!fs.existsSync(j.work), "no working files stay behind");
});

test("a reaction window: the person moves to the other side, and a face is never cut for it", async () => {
  // where the faces stand on the screen (0-1); `s` = size of a face, part of the picture's height
  const crop = 0.316, on = (xs: number[], aside: number, s = 0.2) => {
    const look: Look = { frames: 20, aspect: 16 / 9, speaker: Array(20).fill(0), shots: [{ a: 0, b: 20, motion: null, tracks: xs.map(x => ({ from: 0, to: 19, pts: Array.from({ length: 20 }, (_, i) => ({ i, x, y: 0.3, s })) })) }] };
    const [k] = cameraPath(look, crop, aside), half = s / (16 / 9) / crop / 2; return xs.map(x => { const m = (x - k.v) / crop + 0.5; return { m: Math.round(m * 1000) / 1000, l: m - half, r: m + half }; });
  };
  assert.deepEqual([on([0.5], 0)[0].m, on([0.5], ASIDE)[0].m, on([0.5], -ASIDE)[0].m], [0.5, 0.34, 0.66]);
  const big = on([0.5], ASIDE, 0.5)[0]; assert.ok(big.m < 0.5 && big.l > -0.001, JSON.stringify(big));
  const two = on([0.45, 0.6], ASIDE); assert.ok(two[0].l > -0.001 && two[1].r < 1.001 && two[1].m < 0.76, JSON.stringify(two));
  assert.ok(on([0.97], ASIDE)[0].m > 0.85, "at the edge of the picture the window cannot go further");
  // in a finished clip: the window does not touch the face
  const quiet = await people("quiet.mp4", 6, ["170"], 300, false), q = await look(quiet);
  await ffmpeg(["-f", "lavfi", "-i", "color=c=0xff0000:s=200x250", "-frames:v", "1", file("me.png")]);
  for (const corner of ["tr", "tl"] as const) {
    const r = await renderClip(job(quiet, q.info, q.look, { layout: "track", span: { start: 0, end: 3 }, captions: [], credit: "", hook: "", options: { ...DEFAULT_REPURPOSE, zoom: false, hook: "none", pip: { file: file("me.png"), corner, size: 30, sound: false } } })), f = r.files[0].file;
    const p = (await look(f)).look.shots[0].tracks[0].pts[0], x = p.x * W, half = (p.s * H) / 2;
    await ffmpeg(["-ss", "1", "-i", f, "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-y", file("pip.raw")]);
    const px = fs.readFileSync(file("pip.raw")), red: number[] = []; for (let y = 400; y < 900; y += 10) for (let c = 0; c < W; c++) { const i = (y * W + c) * 3; if (px[i] > 200 && px[i + 1] < 60 && px[i + 2] < 60) red.push(c); }
    assert.ok(red.length > 1000, "the window is there"); const [a, b] = [Math.min(...red.slice(0, 5000)), Math.max(...red.slice(0, 5000))];
    assert.ok(corner === "tr" ? x + half * 0.9 < a : x - half * 0.9 > b, `${corner}: face ${Math.round(x - half)}-${Math.round(x + half)}, window ${a}-${b}`);
  }
});

test("split screen, blurred background, keep clear, hook card, end card, reaction window, extra shots, music, no sound, HDR", async () => {
  const two = await look(await people("two.mp4", 4, ["0", "340"])), split = await renderClip(job(file("two.mp4"), two.info, two.look, { layout: "split", options: { ...DEFAULT_REPURPOSE, captions: false, hook: "none" }, hook: "", captions: [], credit: "" }));
  const ys = (await facesIn(split.files[0].file)).map(p => p.y).sort((a, b) => a - b);
  assert.ok(ys.length === 2 && ys[0] < 0.45 && ys[1] > 0.52, `one face in each half: ${ys}`);

  const quiet = await people("quiet.mp4", 6, ["170"], 300, false), q = await look(quiet);
  // the white box of the hook: at the top when the face is low or the picture is blurred around it, below the face when the face is high
  const boxAt = async (f: string, sec = 1) => {
    await ffmpeg(["-ss", String(sec), "-i", f, "-frames:v", "1", "-vf", "format=gray", "-f", "rawvideo", "-y", file("box.raw")]);
    const px = fs.readFileSync(file("box.raw")), white: number[] = [];
    for (let y = 0; y < H; y++) { let run = 0, best = 0; for (let x = 0; x < W; x++) { run = px[y * W + x] > 246 ? run + 1 : 0; best = Math.max(best, run); } if (best > 240) white.push(y); }
    return white.length ? white.reduce((a, b) => a + b, 0) / white.length / H : null;
  };
  const crop = await renderClip(job(quiet, q.info, q.look, { layout: "track", span: { start: 0, end: 3 }, captions: [], credit: "", options: { ...DEFAULT_REPURPOSE, zoom: false, hook: "text" } }));
  const [who] = await facesIn(crop.files[0].file), where = await boxAt(crop.files[0].file), cover = await boxAt(crop.files[0].file, 0);
  assert.ok(who && where !== null && Math.abs(where - who.y) > 0.12, `hook at ${where}, face at ${who?.y}`);
  assert.ok(cover !== null && Math.abs(cover - where) < 0.01, `the first frame (often the cover) has the hook too: ${cover}`);
  await ffmpeg(["-f", "lavfi", "-i", "sine=f=500:d=2", file("song.wav")]);
  const steps: number[] = [];
  const full = await renderClip(job(quiet, q.info, q.look, { layout: "blur", span: { start: 0, end: 6 }, onProgress: n => steps.push(n), options: { ...DEFAULT_REPURPOSE, template: "remix", hook: "card", outro: "Follow for more", music: file("song.wav"), broll: [face], pip: { file: await people("walk.mp4", 6, ["30+t*45"]), corner: "br", size: 30, sound: true } } }));
  assert.ok(Math.abs(full.seconds - (1.52 + 6 + 2)) < 0.05, `${full.seconds}`); assert.ok(Math.abs((await probe(full.files[0].file)).duration - full.seconds) < 0.1);
  assert.ok(Math.abs(full.lufs! - LOUDNESS.lufs) < 1.5, `${full.lufs}`);
  assert.ok(steps.every((n, i) => n >= 0 && n <= 100 && (!i || n >= steps[i - 1] - 0.01)) && steps[steps.length - 1] === 100, "progress only goes up");

  const silent = await renderClip(job(quiet, q.info, q.look, { layout: "safe-pad", span: { start: 0, end: 3 } }));
  assert.equal(silent.lufs, null); assert.equal((await probe(silent.files[0].file)).hasAudio, true, "a silent sound track, because the apps expect one");

  await ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=3", "-vf", "format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc", "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc", "-tag:v", "hvc1", file("hdr.mp4")]);
  const hdr = await look(file("hdr.mp4")); assert.equal(hdr.info.hdr, true, "iPhone recordings");
  const h = await renderClip(job(file("hdr.mp4"), hdr.info, hdr.look, { layout: "center", span: { start: 0, end: 3 } })), out = await inspect(h.files[0].file);
  assert.deepEqual([out.hdr, out.width, out.height], [false, 1080, 1920]);
  await assert.rejects(inspect(face), /no picture track|only|not/i); fs.writeFileSync(file("junk.mp4"), Buffer.alloc(4000, 3)); await assert.rejects(inspect(file("junk.mp4")), /cannot be read/);
  await ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=25:d=1.5", ...x264, file("tiny.mp4")]); await assert.rejects(inspect(file("tiny.mp4")), /At least 3 seconds/);
});

test("extra shots and the reaction window can be a GIF, an iPhone HDR video or a video with wide pixels", { timeout: 180_000 }, async () => {
  const main = file("blue.mp4"), gif = file("red.gif"), hdr = file("green hdr.mp4"), wide = file("wide pixels.mp4");
  await ffmpeg(["-f", "lavfi", "-i", "color=c=blue:s=640x360:r=24:d=22", ...x264, main]);
  await ffmpeg(["-f", "lavfi", "-i", "color=c=red:s=200x250:r=10:d=0.5", gif]);
  await ffmpeg(["-f", "lavfi", "-i", "color=c=0x00c000:s=854x480:r=30:d=3", "-vf", "format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc", "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc", hdr]);
  // 640x720 with double-wide pixels = 1280x720 on the screen; the white part in the middle fills a tall screen only when that is respected
  await ffmpeg(["-f", "lavfi", "-i", "color=c=blue:s=640x720:r=30:d=3,drawbox=x=iw*0.3:w=iw*0.4:c=white:t=fill,setsar=2", ...x264, wide]);
  const info = await inspect(main), at = brollTimes(22, 0, 0, 3).map(t => t.at + 1.2);
  assert.equal(at.length, 3);
  const r = await renderClip(job(main, info, null, { layout: "center", span: { start: 0, end: 22 }, captions: [], credit: "", hook: "", options: { ...DEFAULT_REPURPOSE, zoom: false, tighten: false, hook: "none", broll: [gif, hdr, wide], pip: { file: gif, corner: "tr", size: 30, sound: false } } }));
  const colours = async (t: number) => {
    await ffmpeg(["-ss", t.toFixed(2), "-i", r.files[0].file, "-frames:v", "1", "-vf", "scale=100:100:flags=area,format=rgb24", "-f", "rawvideo", "-y", file("c.raw")]);
    const px = fs.readFileSync(file("c.raw")), one = (x: number, y: number) => { const [a, b, c] = px.subarray((y * 100 + x) * 3); return a > 180 && b > 180 && c > 180 ? "white" : a > 180 && b < 90 && c < 90 ? "red" : c > 180 && a < 90 && b < 90 ? "blue" : b > 90 && a < b * 0.7 && c < b * 0.7 ? "green" : `${a},${b},${c}`; };
    return [one(3, 80), one(50, 80), one(96, 80), one(75, 25)];
  };
  assert.deepEqual(await colours(1), ["blue", "blue", "blue", "red"], "the window over the video");
  for (const [i, c] of ["red", "green", "white"].entries()) assert.deepEqual(await colours(at[i]), [c, c, c, "red"], `extra shot ${i + 1}`);
  assert.deepEqual(await colours(21.5), ["blue", "blue", "blue", "red"], "the GIF goes on until the end");
});

// ------------------------------------------------------------ words and voice
const talker = (perLetter: number): Speaker => async (text, _v, out) => {
  // a tone for every sentence, 0.3 s pause between them
  const parts = text.split(/(?<=[.!?។])\s*/).filter(Boolean).map(s => Math.max(0.3, s.length * perLetter)), rate = 24000, pcm: Buffer[] = [Buffer.alloc(rate * 0.4 * 2)];
  for (const d of parts) { const n = Math.round(d * rate), b = Buffer.alloc(n * 2); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(9000 * Math.sin(i / 12)), i * 2); pcm.push(b, Buffer.alloc(Math.round(rate * 0.3) * 2)); }
  fs.writeFileSync(out, wav(Buffer.concat(pcm), rate));
};
test("voice: fits into the clip, captions follow the voice", async () => {
  assert.equal(pickVoiceModel(["models/gemini-2.5-pro-preview-tts", "models/gemini-3.1-flash-tts-preview", "models/gemini-3.1-flash", "models/gemini-3.1-flash-lite-tts"]), "gemini-3.1-flash-tts-preview"); assert.equal(pickVoiceModel(["gemini-3-pro"]), null);
  const text = "Bamboo grows one meter a day. That is why it is the perfect wood. You can build a house in a week.", out = file("v.wav");
  const ok = await voiceThatFits(text, "Kore", 12, out, talker(0.06)); assert.equal(ok.text, text); assert.equal(ok.note, null); assert.ok(ok.seconds < 7.5);
  const fast = await voiceThatFits(text, "Kore", 5.8, out, talker(0.06)); assert.equal(fast.text, text, "a little too long: spoken faster"); assert.ok(fast.seconds <= 5.85);
  const cut = await voiceThatFits(text, "Kore", 3.6, out, talker(0.06)); assert.ok(cut.text.length < text.length && text.startsWith(cut.text)); assert.match(cut.note!, /left out/); assert.ok(cut.seconds <= 3.65);
  assert.equal(shorten(text, 0.3), "Bamboo grows one meter a day.");
  await talker(0.06)(text, "", file("raw.wav"));
  const c = await voiceCaptions(text, file("raw.wav"), 1);
  assert.equal(c.map(x => x.text).join(" "), text); assert.ok(c[0].start >= 1.3 && c[0].start < 1.6, "starts with the voice, not before");
  const second = c.find(x => x.text.startsWith("That"))!; assert.ok(Math.abs(second.start - (1 + 0.4 + 29 * 0.06 + 0.3)) < 0.25, `the second sentence starts after the pause: ${second.start}`);
});

test("hearing, translation and texts from the AI are checked before they are used", async () => {
  assert.deepEqual(hearingParts(700, [{ start: 288, end: 290 }]), [{ start: 0, end: 289 }, { start: 289, end: 700 }].flatMap(p => (p.end - p.start > 390 ? [{ start: 289, end: 589 }, { start: 589, end: 700 }] : [p])));
  const f = await people("walk.mp4", 6, ["30+t*45"]), info = await inspect(f), heard: number[] = [];
  const lines = await hear(f, info, [], async (mp3, sec) => { heard.push(sec); assert.ok(fs.statSync(mp3).size > 1000); return [{ start: 0, end: 2, text: " 欢迎 " }, { start: 5, end: 9, text: "竹林" }, { start: 3, end: 3, text: "x" }, { start: 1, end: 2, text: " " }]; }, file("hear"));
  assert.deepEqual(lines, [{ start: 0, end: 2, text: "欢迎" }, { start: 5, end: info.duration, text: "竹林" }]); assert.equal(heard.length, 1);
  const asked: string[] = [], ai: AiJson = async (_s, system, user, images) => {
    asked.push(`${system}\n${user}\n[${images?.length ?? 0} pictures]`);
    if (/translate/.test(system)) return { lines: ["ស្វាគមន៍", "ព្រៃឫស្សី"] } as never;
    if (/choose the best parts/.test(system)) return { moments: [{ start: 20, end: 40, why: "a" }, { start: 9, end: 3, why: "b" }] } as never;
    return { clips: [{ hook: '"This bamboo house has no nails 🎋"', caption: "She builds it alone. #diy What would you add?", hashtags: ["#Bamboo", "bamboo house", "BAMBOO", "ឫស្សី"], narration: "Listen. [laughs] It is strong." }] } as never;
  };
  assert.deepEqual((await translate(lines, "km", ai)).map(l => l.text), ["ស្វាគមន៍", "ព្រៃឫស្សី"]); assert.match(asked[0], /Khmer/);
  assert.deepEqual(await pickMoments(lines, { duration: 60, count: 3, min: 10, max: 30, title: "t" }, ai), [{ start: 19.85, end: 40.25 }]);
  const v = makeSource({ platform: "douyin", video_id: "1", title: "竹屋 #竹子", author: { name: "阿明" } }), w = await writeWords({ source: v, spans: [{ start: 0, end: 20 }, { start: 30, end: 50 }], said: ["hello", ""], options: { language: "km", template: "commentary", narration: "ai" }, pictures: [[], [face]] }, ai);
  assert.deepEqual(w[0], { hook: "This bamboo house has no nails", caption: "She builds it alone. What would you add?", hashtags: ["#Bamboo", "#house", "#ឫស្សី"], narration: "Listen. It is strong." });
  assert.match(w[1].hook, /竹屋/, "the AI forgot one clip: simple texts"); assert.match(asked[2], /used with permission/); assert.match(asked[2], /Picture|Pictures 1-1/); assert.match(asked[2], /\[1 pictures\]/); assert.match(asked[2], /at most \d+ characters/);
  assert.deepEqual(cleanTags(["#a b", "A", "c-d", ""]), ["#a", "#b", "#cd"]);
  assert.equal(postText({ caption_draft: "Hi.", attribution: "Video: @m (Douyin)", hashtags: ["#a", "#b"], disclosure: { ai_voice: true, ai_edited: false, paid_partnership: true } }), "Hi.\n\n🎥 Video: @m (Douyin)\n🤖 Voice made with AI\n💼 Paid partnership\n\n#a #b");
});

// ------------------------------------------------------------ the whole way, with a stand-in for the AI
function unzip(f: string): Map<string, Buffer> {
  const b = fs.readFileSync(f), out = new Map<string, Buffer>(); let e = b.length - 22; while (b.readUInt32LE(e) !== 0x06054b50) e--;
  for (let p = b.readUInt32LE(e + 16), n = b.readUInt16LE(e + 10); n > 0; n--) {
    const how = b.readUInt16LE(p + 10), size = b.readUInt32LE(p + 20), nl = b.readUInt16LE(p + 28), at = b.readUInt32LE(p + 42), name = b.subarray(p + 46, p + 46 + nl).toString("utf8"), d = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28), raw = b.subarray(d, d + size);
    out.set(name, how ? inflateRawSync(raw) : raw); p += 46 + nl + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return out;
}
test("own video, Khmer voice and captions: two clips, change one, checklist, ZIP", async () => {
  const f = await people("talk.mp4", 24, ["100+t*8"]), dir = file("svc"), logs: string[] = [], said: string[] = []; let heard = 0, spoke = 0, broken = false, waits = "";
  const listener: Listener = async (_a, s) => { heard++; return Array.from({ length: Math.floor(s / 3) }, (_, i) => ({ start: i * 3 + 0.2, end: i * 3 + 2.8, text: `This is sentence number ${i + 1}.` })); };
  const ai: AiJson = async (_s, system, user) => {
    if (broken) throw new Error("overloaded");
    said.push(system.slice(0, 40));
    if (/translate/.test(system)) return { lines: user.split("\n").slice(1).map((_, i) => `ប្រយោគទី ${i + 1}`) } as never;
    if (/choose the best parts/.test(system)) return { moments: [{ start: 12, end: 18, why: "" }, { start: 0, end: 6, why: "" }] } as never;
    return { clips: [1, 2].map(i => ({ hook: `ផ្ទះឫស្សី ${i}`, caption: `អត្ថបទ ${i}`, hashtags: ["ឫស្សី", "bamboo"], narration: "ឫស្សីដុះលឿនណាស់។ វារឹងមាំ។" })) } as never;
  };
  const speaker: Speaker = (t, v, out, s) => { spoke++; return talker(0.08)(t, v, out, s); };
  const settings = { outputDir: path.join(dir, "out"), ai: {}, facebook: { discloseAi: true }, grow: { niche: "bamboo" }, studio: { ...DEFAULT_STUDIO, handle: "@BambooZara" } } as unknown as Settings;
  const s = new StudioService({ settings: () => settings, updateSettings: () => settings, keys: () => ({}), secret: () => undefined, setSecret: () => undefined, dataDir: path.join(dir, "data"), fontsDir: fonts, faceFile: path.resolve("assets/vision/facefinder"), version: "1.1.0",
    queueFile: () => { throw new Error("not here"); }, fileInUse: x => x === waits, log: m => logs.push(m), emit: () => undefined, aiJson: ai, listener, speaker });
  const { added: [v] } = await s.upload([f]);
  assert.deepEqual([v.platform, v.title, v.rights_status, v.orientation], ["upload", "talk", "unverified", "landscape"]); assert.equal((await s.upload([f])).known[0].id, v.id, "the same file is not added twice");
  assert.throws(() => s.repurpose([v.id]), /confirmed the rights/);
  s.setRights([v.id], { status: "owned", confirm: true });

  const j = s.repurpose([v.id], { template: "commentary", language: "km", count: 2, length: "smart", min_sec: 5, max_sec: 7, zoom: false });
  await s.jobs.wait(j.job_id);
  assert.equal(j.status, "completed", JSON.stringify(j.items[0].error)); const [a, b] = s.job(j.job_id).items[0].clips;
  assert.ok(Math.abs(a.start_sec) < 0.3 && Math.abs(b.start_sec - 11.85) < 0.3, "the moments the AI chose, in time order"); assert.ok(b.start_sec >= a.end_sec);
  assert.deepEqual([a.hook_title, a.caption_draft, a.hashtags.join(" "), a.layout, a.disclosure.ai_voice, a.disclosure.ai_edited, heard, spoke], ["ផ្ទះឫស្សី 1", "អត្ថបទ 1", "#ឫស្សី #bamboo", "track", true, true, 1, 2], a.layout_reason);
  assert.equal(a.captions.map(c => c.text).join("").replace(/\s/g, ""), "ឫស្សីដុះលឿនណាស់។វារឹងមាំ។", "captions show what the voice says");
  const level = (c: StudioClip, id: string) => c.checks.find(x => x.id === id)!.level;
  assert.deepEqual(["rights", "credit", "ai", "captions", "value", "length", "sound", "watched"].map(k => level(a, k)), ["ok", "ok", "ok", "ok", "ok", "ok", "ok", "warn"], JSON.stringify(a.checks));

  // post text: no new render. Trim: a new render is asked for, the export waits for it.
  // what Review & Post asks about a clip made here
  assert.equal(s.postChecks("some-music-project"), null);
  assert.deepEqual(s.postChecks(`studio:${a.clip_id}`)!.map(c => [c.id, c.level]), [["rights", "ok"], ["credit", "ok"], ["ai", "ok"], ["value", "ok"]]);
  assert.match(s.postChecks("studio:clip_gone_001_a")![0].detail, /was removed/);
  // and about a video that was made from them on another page
  const use = s.usedIn([a.outputs[0].file, s.library.get(v.id).file!, path.join(path.dirname(a.outputs[0].file), "clip_gone_001_a.mp4"), "/somewhere/else.mp4", a.outputs[0].file]);
  assert.deepEqual(use.map(u => [u.title, u.own, u.credit, u.rights.level]), [["ផ្ទះឫស្សី 1", true, "", "ok"], ["talk", true, "", "ok"], ["clip_gone_001_a.mp4", null, "", "warn"]]);
  s.library.patch(v.id, { rights_status: "approved", rights: { ...s.library.get(v.id).rights!, status: "approved", attribution: "Video: @maker", expires_on: "2020-01-01" } });
  assert.deepEqual(s.usedIn(use.slice(0, 2).map(u => u.file)).map(u => [u.own, u.credit, u.rights.level]), [[false, "Video: @maker", "fail"], [false, "Video: @maker", "fail"]]);
  s.setRights([v.id], { status: "owned", confirm: true });
  const files = a.outputs.map(o => o.file);
  let c = await s.patchClip(a.clip_id, { caption_draft: "New text", hashtags: ["x", "#y"], reviewed: true }); assert.deepEqual([c.needs_render, c.hashtags, level(c, "watched")], [false, ["#x", "#y"], "ok"]);
  assert.deepEqual([(await s.patchClip(b.clip_id, { reviewed: true })).reviewed, blocking(b.checks)], [true, []]);
  c = await s.patchClip(a.clip_id, { end_sec: 8, narration_text: "", layout: "blur" }); assert.deepEqual([c.needs_render, c.reviewed, c.layout_reason], [true, false, "Chosen by you."]);
  assert.match(c.captions.map(x => x.text).join(" "), /ប្រយោគទី/, "without the voice, the captions are the translated words of the video");
  await assert.rejects(s.zip(j.job_id), /Make again/); await assert.rejects(s.patchClip(a.clip_id, { end_sec: a.start_sec + 1 }), /at least 3 seconds/);
  c = await s.renderClip(a.clip_id);
  assert.deepEqual([c.status, c.needs_render, c.disclosure.ai_voice, c.outputs.length, Math.round(c.duration_sec)], ["ready", false, false, 1, 8]); assert.match(c.output_url!, /_v2\.mp4$/); assert.ok(files.every(x => !fs.existsSync(x)), "the old version is deleted");
  assert.deepEqual([heard, spoke, said.filter(x => /translate/.test(x)).length], [1, 2, 1], "nothing is heard, spoken or translated twice");
  c = await s.patchClip(a.clip_id, { layout: "auto", captions: [{ start: 1, end: 3, text: "Mine" }] }); c = await s.renderClip(a.clip_id); assert.equal(c.layout, "track"); assert.deepEqual(c.captions, [{ start: 1, end: 3, text: "Mine" }]);

  // a recording in which nothing is heard: the captions stay, and the note says why
  await ffmpeg(["-f", "lavfi", "-i", "sine=f=300:d=2.5", file("mine.wav")]); await s.patchClip(b.clip_id, { narration_file: file("mine.wav"), narration_text: "" }); const before = b.captions.map(x => x.text); assert.ok(before.length);
  const first = waits = b.outputs[0].file;          // this version waits in Review: it must stay, and Review says that there is a newer one
  await s.renderClip(b.clip_id); assert.ok(b.captions.length && !b.disclosure.ai_voice, "captions of the clip after an own voice without words");
  const second = b.outputs[0].file, note = (x: string) => s.postChecks(`studio:${b.clip_id}`, x)!.find(i => i.id === "version")?.level;
  assert.deepEqual([second === first, fs.existsSync(first), fs.existsSync(second), note(first), note(second)], [false, true, true, "warn", undefined]); waits = "";
  await s.patchClip(b.clip_id, { narration_file: null }); await s.renderClip(b.clip_id); assert.deepEqual([fs.existsSync(first), fs.existsSync(second), fs.existsSync(b.outputs[0].file)], [false, false, true], "versions that nobody needs any more are deleted"); await s.patchClip(b.clip_id, { reviewed: true });

  const z = await s.zip(j.job_id), in_ = unzip(z.file), m = JSON.parse(in_.get("manifest.json")!.toString("utf8")), csv = in_.get("manifest.csv")!.toString("utf8");
  assert.equal(z.clips, 2); assert.deepEqual([...in_.keys()].map(k => k.split("/")[0]).sort(), ["README.txt", "captions", "captions", "clips", "clips", "manifest.csv", "manifest.json", "posts", "posts"]);
  assert.ok(in_.get(m.clips[0].files[0].path)!.equals(fs.readFileSync(c.outputs[0].file)), "the video in the ZIP is the finished one");
  assert.match(in_.get(m.clips[0].post)!.toString("utf8"), /^New text\n\n🤖 Contains pictures made with AI\n\n#x #y$/); assert.match(in_.get(m.clips[0].subtitles)!.toString("utf8"), /00:00:01,000 --> 00:00:03,000\r?\nMine/);
  assert.equal(csv.charCodeAt(0), 0xfeff); assert.equal(csv.trim().split("\r\n").length >= 3, true); assert.equal(m.clips[1].source.rights_status, "owned"); assert.ok(!JSON.stringify(m).includes(root), "no private folders in the list");
  assert.deepEqual([csvCell("=1+1"), csvCell('a "b", c'), csvCell(-5), csvCell(null)], ["'=1+1", '"a ""b"", c"', "-5", ""]);

  // the AI does not answer: simple texts, a note, and the job is still done; a new job hears nothing again
  broken = true;
  const k = s.repurpose([v.id], { count: 1, length: 15, hook: "text", template: "light", language: "en" }); await s.jobs.wait(k.job_id);
  assert.equal(k.status, "completed", JSON.stringify(k.items[0].error)); assert.match(k.items[0].notes.join(" "), /The AI could not write the texts \(overloaded\)/); assert.equal(k.items[0].clips[0].hook_title, "talk"); assert.equal(heard, 2, "the video once, the own recording once");
  assert.ok(Math.abs(k.items[0].clips[0].duration_sec - 15) < 0.05);
  fs.rmSync(s.library.get(v.id).file!);
  await assert.rejects(s.renderClip(b.clip_id), /not on the disk/); assert.equal(b.status, "failed"); s.jobs.remove(k.job_id); assert.equal(s.jobs.list().length, 1);
  await s.stop();
});

test("checklist: what blocks the export and what is only a hint", () => {
  const v = { ...makeSource({ platform: "douyin", video_id: "1", title: "t", author: { name: "A" } }), rights_status: "approved" as const, rights: { status: "approved" as const, proof: "chat", attribution: "Video: A", expires_on: null, confirmed_at: "2026-12-01T00:00:00Z" } };
  const clip = { duration_sec: 20, captions: [{ start: 0, end: 2, text: "hi" }], attribution: "", disclosure: { ai_voice: false, ai_edited: false, paid_partnership: false }, layout: "track", loudness_lufs: -14, reviewed: true, outputs: [] } as unknown as StudioClip;
  const facts = { aiVoice: true, ownVoice: false, covered: 0.6, sourceLines: 480, music: "/x/song.mp3", broll: 0, pip: false, notes: [] }, o = cleanOptions(), lv = (c: ReturnType<typeof checkClip>) => Object.fromEntries(c.map(x => [x.id, x.level]));
  assert.deepEqual(lv(checkClip(clip, v, o, facts)), { rights: "ok", credit: "fail", ai: "warn", captions: "ok", safe: "warn", value: "ok", length: "ok", sound: "ok", music: "info", quality: "warn", watched: "ok" });
  assert.equal(lv(checkClip({ ...clip, attribution: "Video: A" }, v, o, { ...facts, aiVoice: false })).value, "warn", "somebody else's video without own value");
  assert.deepEqual(blocking(checkClip({ ...clip, attribution: "x" }, { ...v, rights: { ...v.rights, expires_on: "2020-01-01" } }, o, facts)).map(c => c.detail), ["The permission ended on 2020-01-01."]);
  assert.deepEqual(blocking(checkClip({ ...clip, attribution: "x" }, null, o, facts)).map(c => c.id), ["rights"]);
  assert.equal(lv(checkClip({ ...clip, duration_sec: 120 }, v, o, facts)).length, "warn");
});
