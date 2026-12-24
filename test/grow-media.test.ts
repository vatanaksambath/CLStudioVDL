// Grow features that make real video files with ffmpeg, and the safety gate in front of posting.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { ffmpeg, ffmpegPath } from "../src/main/music/ffmpeg.ts";
import { probe } from "../src/main/editor/media.ts";
import { makeThumbnails, thumbLines } from "../src/main/grow/thumbs.ts";
import { cutShort, energyCurve, findMoments } from "../src/main/grow/shorts.ts";
import { renderCompilation } from "../src/main/grow/compile.ts";
import { brandFinish, BrandStore } from "../src/main/grow/brand.ts";
import { burnDual, parseSrt, translateLines, writeSrt } from "../src/main/grow/subtitles.ts";
import { frameHashes, similarity } from "../src/main/grow/safety.ts";
import { exportRelease, plainLyrics } from "../src/main/grow/release.ts";
import { GrowService } from "../src/main/grow/service.ts";
import { MusicService } from "../src/main/music/service.ts";
import { EditorService } from "../src/main/editor/service.ts";
import type { AiJson } from "../src/main/grow/ai.ts";
import { DEFAULT_GEN, DEFAULT_RENDER, type LyricLine, type MusicProject } from "../src/shared/music.ts";
import { DEFAULT_GROW, type RepurposeUse } from "../src/shared/grow.ts";
import { DEFAULT_STUDIO } from "../src/shared/studio.ts";
import { DEFAULT_DUB } from "../src/shared/dub";
import type { Settings } from "../src/shared/types.ts";

const fonts = path.resolve("assets/fonts");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "fas-growm Zara's វីដេអូ-"));
const f = (n: string) => path.join(root, n);
const chapterCount = (file: string) => (spawnSync(ffmpegPath(), ["-hide_banner", "-i", file], { encoding: "utf8" }).stderr.match(/Chapter #/g) ?? []).length;

async function clip(name: string, size: string, sec: number, src = "testsrc2", audio = true): Promise<string> {
  const out = f(name);
  await ffmpeg(["-f", "lavfi", "-i", `${src}=s=${size}:r=30:d=${sec}`, ...(audio ? ["-f", "lavfi", "-i", `sine=frequency=330:sample_rate=48000:duration=${sec}`] : []),
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", ...(audio ? ["-c:a", "aac", "-shortest"] : []), out]);
  return out;
}
const L = (start: number, end: number, section: LyricLine["section"], text: string) => ({ start, end, section, text });
const lyrics: LyricLine[] = [L(1, 4, "verse", "Bamboo in my hands"), L(4, 7.5, "pre-chorus", "Here it comes"), L(8, 11, "chorus", "I built this home alone"), L(11, 14, "chorus", "Under jungle stars"),
  L(15, 18, "verse", "River at my door"), L(20, 23, "chorus", "I built this home alone"), L(23, 26, "chorus", "Under jungle stars")];

test("thumbnails: 2 variants for YouTube and Reels covers, from pictures or video frames", async () => {
  assert.deepEqual(thumbLines("i built this alone"), ["I BUILT", "THIS ALONE"]);
  assert.deepEqual(thumbLines("wow"), ["", "WOW"]);
  const pic = f("pic.png");
  await ffmpeg(["-f", "lavfi", "-i", "gradients=s=1280x720:d=1:seed=3", "-frames:v", "1", pic]);
  const logo = f("logo.png");
  await ffmpeg(["-f", "lavfi", "-i", "color=c=red@0.8:s=200x200:d=1,format=rgba", "-frames:v", "1", logo]);
  const out = await makeThumbnails({ sources: [pic], text: "I built this alone", outDir: f("thumbs"), sizes: ["youtube", "cover"], variants: 2, fontsDir: fonts, logo, handle: "@BambooZara" });
  assert.equal(out.length, 4);
  for (const t of out) {
    const m = await probe(t.file);
    assert.equal(`${m.width}x${m.height}`, t.size === "youtube" ? "1280x720" : "1080x1920");
    assert.ok(fs.statSync(t.file).size < 2_000_000);
  }
  const vid = await clip("frames.mp4", "640x360", 6);
  const fromVideo = await makeThumbnails({ sources: [], video: vid, text: "Watch this", outDir: f("thumbs2"), sizes: ["youtube"], variants: 3, fontsDir: fonts });
  assert.equal(fromVideo.length, 3);
  await assert.rejects(makeThumbnails({ sources: [], text: "x", outDir: f("t3"), sizes: ["youtube"], variants: 1, fontsDir: fonts }), /No picture/);
});

test("shorts: chorus moments first; portrait 1080x1920 clips with captions from a landscape video", async () => {
  const m = findMoments({ duration: 30, lyrics, count: 2, minSec: 10, maxSec: 20 });
  assert.equal(m.length, 2);
  assert.ok(m.every(x => /Chorus/.test(x.label)), JSON.stringify(m));
  assert.ok(m.every(x => x.end - x.start >= 10 && x.end - x.start <= 20));
  assert.ok(m[0].start <= 4.01, "first chorus clip starts with the pre-chorus build-up");
  const src = await clip("wide.mp4", "1280x720", 30, "testsrc2");
  const e = await energyCurve(src);
  assert.ok(e.length >= 58 && Math.max(...e) === 1);
  const generic = findMoments({ duration: 30, energy: e, count: 3, minSec: 10, maxSec: 12 });
  assert.ok(generic.length >= 2);
  for (let i = 1; i < generic.length; i++) assert.ok(generic[i].start >= generic[i - 1].end - 3, "moments don't overlap much");
  const out = await cutShort({ video: src, start: m[0].start, end: m[0].end, out: f("shorts/s1.mp4"), fontsDir: fonts, lyrics, hookText: "Built alone?", handle: "@BambooZara" });
  const p = await probe(out);
  assert.equal(`${p.width}x${p.height}`, "1080x1920");
  assert.ok(Math.abs(p.duration - (m[0].end - m[0].start)) < 0.2, `${p.duration}`);
  assert.ok(p.hasAudio);
  const crop = await cutShort({ video: src, start: 0, end: 10, out: f("shorts/s2.mp4"), fontsDir: fonts, mode: "crop" });
  assert.equal((await probe(crop)).height, 1920);
});

test("compilation: different sizes, silent part, chapters in the file and as text, loudness-matched", async () => {
  const a = await clip("c1.mp4", "1280x720", 4), b = await clip("c2.mp4", "720x1280", 3, "smptebars"), c = await clip("c3.mp4", "640x480", 3, "testsrc", false);
  let steps = 0;
  const r = await renderCompilation({ items: [{ file: a, title: "Rain Song" }, { file: b, title: "River" }, { file: c, title: "Night: Stars" }], out: f("comp/playlist.mp4"),
    aspect: "16:9", height: 720, fadeSec: 0.5, nowPlaying: true, repeat: 2, fontsDir: fonts, onProgress: () => steps++ });
  const p = await probe(r.file);
  assert.equal(`${p.width}x${p.height}`, "1280x720");
  assert.ok(Math.abs(p.duration - 20) < 0.5, `${p.duration}`);
  assert.ok(p.hasAudio);
  assert.equal(r.chapters.length, 6);
  assert.equal(chapterCount(r.file), 6);
  assert.match(r.chaptersText, /^0:00 Rain Song\n0:04 River\n0:07 Night: Stars\n0:10 Rain Song \(2\)/);
  assert.ok(fs.existsSync(f("comp/playlist_chapters.txt")));
  assert.ok(!fs.existsSync(f("comp/playlist_work")), "work files removed");
  assert.equal(steps, 4);
  const s = await clip("c4.mp4", "640x360", 2, "testsrc", false), quiet = await renderCompilation({ items: [{ file: s, title: "A" }, { file: s, title: "B" }], out: f("comp/quiet.mp4"), aspect: "16:9", height: 360, fadeSec: 0, nowPlaying: false, repeat: 1, fontsDir: fonts });
  assert.ok(Math.abs((await probe(quiet.file)).duration - 4) < 0.3, "short parts without any sound");
  await assert.rejects(renderCompilation({ items: [{ file: a, title: "x" }], out: f("comp/x.mp4"), aspect: "16:9", height: 720, fadeSec: 0, nowPlaying: false, repeat: 1, fontsDir: fonts }), /at least 2/);
});

test("brand kit finish: intro + logo + outro, any clip shape fitted to the video", async () => {
  const main = await clip("main.mp4", "640x360", 4), intro = await clip("intro.mp4", "360x640", 2, "smptebars", false), outro = await clip("outro.mp4", "640x360", 1.5, "rgbtestsrc");
  const logo = f("blogo.png");
  await ffmpeg(["-f", "lavfi", "-i", "color=c=white@0.9:s=120x60:d=1,format=rgba", "-frames:v", "1", logo]);
  const store = new BrandStore(f("bdata"));
  const b = store.save({ name: "Zara", logo, intro, outro, logoPos: "br" });
  const out = await brandFinish(main, f("branded.mp4"), b);
  const p = await probe(out);
  assert.equal(`${p.width}x${p.height}`, "640x360");
  assert.ok(Math.abs(p.duration - 7.5) < 0.3, `${p.duration}`);
  assert.ok(p.hasAudio);
  const logoOnly = await brandFinish(main, f("logoonly.mp4"), b, { intro: false, outro: false });
  assert.ok(Math.abs((await probe(logoOnly)).duration - 4) < 0.2);
});

test("subtitles: translate with the same line count, .srt per language, two-language burn-in, Khmer = srt only", async () => {
  const lines = lyrics.map(l => ({ start: l.start, end: l.end, text: l.text }));
  let calls = 0;
  const ai: AiJson = (async (_s: unknown, _sys: string, user: string) => {
    calls++;
    const n = Number(/(\d+) lines:/.exec(user)![1]);
    return { lines: Array.from({ length: n }, (_, i) => `${i + 1}. ES línea ${i + 1}`) };
  }) as AiJson;
  const tr = await translateLines(lines.map(l => l.text), "es", ai);
  assert.equal(tr.length, 7); assert.equal(tr[0], "ES línea 1"); assert.equal(calls, 1);
  const bad: AiJson = (async () => ({ lines: ["one"] })) as AiJson;
  await assert.rejects(translateLines(["a", "b"], "es", bad), /1 lines instead of 2/);
  const srt = writeSrt(lines.map((l, i) => ({ ...l, text: tr[i] })), f("subs/song.es.srt"));
  const back = parseSrt(fs.readFileSync(srt, "utf8"));
  assert.equal(back.length, 7);
  assert.deepEqual([back[2].start, back[2].end, back[2].text], [8, 11, "ES línea 3"]);
  const v = await clip("sub.mp4", "640x360", 6);
  const burned = await burnDual(v, lines, tr, "es", f("subs/song_es.mp4"), fonts);
  assert.ok(Math.abs((await probe(burned)).duration - 6) < 0.2);
  await assert.rejects(burnDual(v, lines, tr, "km", f("subs/km.mp4"), fonts), /Khmer needs fonts/);
});

test("fingerprints: same video re-encoded smaller matches, a different video does not", async () => {
  const a = await clip("fpa.mp4", "640x360", 8, "testsrc2");
  const small = f("fpa_small.mp4");
  await ffmpeg(["-i", a, "-vf", "scale=320:180", "-c:v", "libx264", "-crf", "30", "-preset", "ultrafast", small]);
  const other = await clip("fpb.mp4", "640x360", 8, "smptehdbars");
  const [ha, hs, ho] = await Promise.all([frameHashes(a), frameHashes(small), frameHashes(other)]);
  assert.equal(ha.length, 16);
  assert.ok(similarity(hs, ha) >= 0.9, `same: ${similarity(hs, ha)}`);
  assert.ok(similarity(ho, ha) < 0.3, `different: ${similarity(ho, ha)}`);
});

test("release export: WAV 44.1k, 3000x3000 cover, lyrics, metadata; Suno free plan refused", async () => {
  assert.equal(plainLyrics("[Verse 1]\nLine a\nLine b\n\n[Chorus]\nHook\n[End]"), "Line a\nLine b\n\nHook\n");
  const dir = f("rel_proj");
  fs.mkdirSync(dir, { recursive: true });
  const audio = path.join(dir, "song.mp3");
  await ffmpeg(["-f", "lavfi", "-i", "sine=frequency=220:duration=5:sample_rate=48000", "-ac", "1", audio]);
  const img = path.join(dir, "scene.png");
  await ffmpeg(["-f", "lavfi", "-i", "gradients=s=720x1280:d=1", "-frames:v", "1", img]);
  const p = { id: "rel", dir, createdAt: 0, idea: "x", audio, lyrics, scenes: [{ id: 0, image: img, imageStatus: "done", sing: true }], shots: [], characterRefs: [], outputs: {}, render: DEFAULT_RENDER,
    analysis: { duration: 5, bpm: 96, beats: [], downbeats: [], energy: [] },
    song: { title: "Bamboo Home", lyrics: "[Verse]\nBamboo in my hands\n[End]", hashtags: [] } } as unknown as MusicProject;
  const r = await exportRelease(p, { artist: "Bamboo Zara", genre: "Pop", language: "English", releaseDate: "2026-12-24", explicit: false }, { source: "suno", plan: "pro", madeOn: "2026-12-20" });
  const names = r.files.map(x => path.basename(x));
  assert.deepEqual(names, ["Bamboo Home.wav", "cover_3000.jpg", "lyrics.txt", "lyrics_synced.lrc", "metadata.json", "metadata.csv", "README - how to release.txt"]);
  const cover = await probe(r.files[1]);
  assert.equal(`${cover.width}x${cover.height}`, "3000x3000");
  const info = spawnSync(ffmpegPath(), ["-hide_banner", "-i", r.files[0]], { encoding: "utf8" }).stderr;
  assert.match(info, /pcm_s16le.*44100 Hz, (stereo|2 channels), s16/);   // ffmpeg 6.1 (the Windows build) writes "2 channels"
  const meta = JSON.parse(fs.readFileSync(r.files[4], "utf8"));
  assert.equal(meta.album, "Bamboo Home - Single"); assert.equal(meta.bpm, 96); assert.equal(meta.aiTool, "Suno (pro plan)"); assert.equal(meta.duration, "0:05");
  assert.match(fs.readFileSync(r.files[5], "utf8"), /^title,artist,album/);
  assert.ok(r.warnings.some(w => /weeks ahead/.test(w)));
  await assert.rejects(exportRelease(p, { artist: "A", genre: "Pop", language: "English", releaseDate: "2027-02-01", explicit: false }, { source: "suno", plan: "free" }), /Not exported: Made on Suno's FREE plan/);
});

test("Review gate: failed check blocks posting, warnings need OK, a re-post is caught after posting", async () => {
  const out = f("svc");
  const settings: Settings = {
    outputDir: out, flowUrl: "", selectorsUrl: "", clipSeconds: 8, licenseKey: "",
    queue: { concurrency: 1, maxAttempts: 1, delayMinMs: 0, delayMaxMs: 0 },
    ai: { provider: "gemini", geminiModel: "x", claudeModel: "y", hasGeminiKey: false, hasClaudeKey: false },
    music: { ...DEFAULT_GEN, hasKlingKeys: false, hasFalKey: false }, musicRender: { ...DEFAULT_RENDER },
    facebook: { pageId: "PAGE", graphVersion: "v24.0", discloseAi: true, hasToken: true },
    grow: { ...DEFAULT_GROW, sunoPlan: "free", hasYoutubeKey: false },
    studio: { ...DEFAULT_STUDIO, hasTikhubKey: false, hasDtkKey: false },
    dub: { ...DEFAULT_DUB, hasAzureKey: false },
  };
  const fbCalls: string[] = [];
  const fbFetch = (async (url: string) => {
    fbCalls.push(url);
    if (url.includes("/video_reels")) return Response.json({ video_id: "V1", success: true });
    return Response.json({ success: true });
  }) as typeof fetch;
  const music = new MusicService({ settings: () => settings, keys: () => ({}), secret: n => (n === "facebook" ? "TOKEN" : undefined), fontsDir: fonts, dataDir: f("svcdata"), log: () => {}, emit: () => {}, fbFetch });
  const grow = new GrowService({ settings: () => settings, keys: () => ({}), secret: n => (n === "facebook" ? "TOKEN" : undefined), music, dataDir: f("svcdata"), fontsDir: fonts, log: () => {}, emit: () => {} });
  let p = music.create("bamboo song");
  assert.deepEqual(p.license, { source: "suno", plan: "free", madeOn: p.id.slice(0, 10) }, "new songs get a license record from Settings");
  const vid = await clip("post.mp4", "1080x1920", 6);
  p.outputs.full = vid; p = music.save(p);
  const item = music.queuePost(p.id, "full");
  await assert.rejects(grow.approve(item.id, true), /Not posted\. Fix first: Song license/);
  assert.equal(fbCalls.length, 0, "nothing sent to Facebook");
  music.patch(p.id, { license: { source: "suno", plan: "pro" } });
  music.updatePost(item.id, { caption: "New song! Tag a friend who builds 🎵 Made with AI." });
  const r1 = await grow.approve(item.id, false);
  assert.equal(r1.posted, false, "a warning (engagement bait) needs the user's OK");
  assert.ok(r1.report.items.some(i => i.level === "warn"));
  assert.equal(fbCalls.length, 0);
  music.updatePost(item.id, { caption: "Which line is yours? 🎵 Music and video made with AI." });
  const r2 = await grow.approve(item.id, false);
  assert.equal(r2.posted, true, JSON.stringify(r2.report.items));
  assert.ok(fbCalls.length >= 3);
  // the same video again = re-post
  const again = music.queuePost(p.id, "full");
  await assert.rejects(grow.approve(again.id, true), /Already posted\?: 100% the same/);
  assert.equal(grow.safetyReports()[again.id].ok, false);
  // a clip from Repurpose: its own answers about rights, credit and AI count, not the general guesses
  let rights: "ok" | "fail" = "fail";
  const grow2 = new GrowService({ settings: () => settings, keys: () => ({}), secret: () => "TOKEN", music, dataDir: f("svcdata2"), fontsDir: fonts, log: () => {}, emit: () => {},
    clipChecks: p => (p === "studio:clip_1" ? [{ id: "rights", label: "Rights", level: rights, detail: "The permission ended." }, { id: "ai", label: "AI label", level: "ok", detail: "Named." }] : null) });
  const clip9 = await clip("repurposed.mp4", "1080x1920", 5), post = music.queueFile(clip9, "Bamboo", "Which one would you build?", "9:16", 5, "studio:clip_1", "repurpose"), sent = fbCalls.length;
  await assert.rejects(grow2.approve(post.id, true), /Not posted\. Fix first: Rights: The permission ended/);
  assert.equal(fbCalls.length, sent, "nothing sent to Facebook");
  rights = "ok";
  const rep = await grow2.safety(post.id);
  assert.deepEqual([rep.ok, rep.items.filter(i => ["disclose", "license", "original"].includes(i.id)).length, rep.items.slice(0, 2).map(i => i.id).join()], [true, 0, "rights,ai"], JSON.stringify(rep.items));

  // Repurpose videos stay known when another page makes a new video from them: the Video Editor or Shorts
  const inStudio = async (n: string) => { const to = path.join(out, "Studio", "clips", n); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(await clip(n, "1080x1920", 6), to); return to; };
  const theirs = await inStudio("clip_a_001_a.mp4"), mine = await inStudio("clip_b_001_a.mp4"), desktop = await clip("from-desktop.mp4", "1080x1920", 6);
  let ok = true;
  const uses: Record<string, Omit<RepurposeUse, "file" | "rights">> = { [theirs]: { title: "Bamboo raft", own: false, credit: "Video: @lao_zhang (Douyin)", names: ["Video: @lao_zhang (Douyin)", "lao_zhang"] }, [mine]: { title: "My hut", own: true, credit: "", names: ["BambooZara"] } };
  const editor = new EditorService({ settings: () => settings, keys: () => ({}), fontsDir: fonts, log: () => {}, emit: () => {} });
  const grow3 = new GrowService({ settings: () => settings, keys: () => ({}), secret: () => "TOKEN", music, editor, dataDir: f("svcdata3"), fontsDir: fonts, log: () => {}, emit: () => {},
    repurposed: files => files.filter(x => uses[x]).map(file => ({ file, ...uses[file], rights: { id: "rights", label: "Rights", level: ok || uses[file].own ? "ok" : "fail", detail: ok || uses[file].own ? "The creator said yes, confirmed 2026-12-24." : "The permission ended on 2026-12-01." } as const })) });
  const edit = async (...files: string[]) => { const e = editor.create("Mix", "9:16"); await editor.importMedia(e.id, files, true); return music.queueFile(files[0], "Raft day", "How long would you need?", "9:16", 6 * files.length, e.id); };
  const look = async (id: string) => { const r = await grow3.safety(id); return Object.fromEntries(r.items.map(i => [i.id, i])); };
  const mix = await edit(theirs, mine); let c = await look(mix.id);
  assert.deepEqual([c.rights.level, c.rights.detail, c.credit.level, c.original.level], ["ok", "2 videos from Repurpose, all with confirmed rights.", "warn", "info"]); assert.match(c.credit.detail, /@lao_zhang/); assert.match(c.original.detail, /"Bamboo raft"/);
  music.updatePost(mix.id, { caption: "How long would you need? Thanks to Lao_Zhang!" }); c = await look(mix.id); assert.equal(c.credit.level, "ok", "the name is enough");
  ok = false; const before = fbCalls.length; await assert.rejects(grow3.approve(mix.id, true), /Not posted\. Fix first: Rights: "Bamboo raft": The permission ended/); assert.equal(fbCalls.length, before); ok = true;
  c = await look((await edit(theirs)).id); assert.deepEqual([c.original.level, c.rights.detail], ["warn", "The creator said yes, confirmed 2026-12-24."]); assert.match(c.original.detail, /^100% of this video is from "Bamboo raft", which is not marked as your own/);
  c = await look((await edit(mine)).id); assert.deepEqual([c.rights.level, c.credit, c.original.level], ["ok", undefined, "ok"], "an own video needs no credit");
  c = await look((await edit(desktop, mine)).id); assert.match(c.original.detail, /^50% |^Some clips were not made in this app \(from-desktop\.mp4\)/);
  // a dubbed video: the rights that were confirmed in Dubbing count; the same pictures in another language are a question, the same video again is a problem
  const before2 = uses[theirs]; uses[theirs] = { ...before2, credit: "", names: [] };
  const dubbed = async (n: string, project: string) => { const file = f(n); fs.copyFileSync(theirs, file); return music.queueFile(file, "Raft, in Khmer", "How long would you need?", "9:16", 6, project, "dub", theirs); };
  const queue = (caption: string, from: "dub" | "editor") => music.queueFile(f("raft_note.mp4"), "Note", caption, "9:16", 6, "note", from).caption; fs.copyFileSync(theirs, f("raft_note.mp4"));
  assert.deepEqual([queue("Hi\n\n🤖 Voices made with AI.", "dub"), queue("", "dub"), queue("Made with AI.", "editor"), queue("Hi", "editor")], ["Hi\n\n🤖 Voices made with AI.\n\n🎬 Made with AI video tools.", "🎬 Made with AI video tools.", "Made with AI.", "Hi\n\n🎬 Made with AI video tools."], "the AI line of the settings; a dubbed video speaks only about its voices");
  const km = await dubbed("raft_km.mp4", "dub-raft"); c = await look(km.id); assert.deepEqual([c.rights.level, c.original.level, c.reuse.level], ["ok", "warn", "ok"], JSON.stringify(c));
  assert.equal((await grow3.approve(km.id, true)).posted, true); const en = await dubbed("raft_en.mp4", "dub-raft-en"); c = await look(en.id); assert.equal(c.reuse.level, "warn"); assert.match(c.reuse.detail, /another language this is fine on another Page/);
  c = await look((await dubbed("raft_km2.mp4", "dub-raft")).id); assert.equal(c.reuse.level, "fail", "the same dubbing twice");
  ok = false; await assert.rejects(grow3.approve(en.id, true), /The permission ended/); ok = true; uses[theirs] = before2;
  // a Short cut from a file remembers that file
  c = await look((await grow3.queueClip(theirs, "Raft", { kind: "file", file: theirs })).id); assert.deepEqual([c.rights.level, c.credit.level, c.original.level], ["ok", "warn", "warn"]);
  c = await look((await grow3.queueClip(desktop, "Desk", { kind: "file", file: desktop })).id); assert.deepEqual([c.rights, c.original.level], [undefined, "warn"]); assert.match(c.original.detail, /from-desktop\.mp4/);
});
