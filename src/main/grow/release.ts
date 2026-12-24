// Music release export: everything a distributor (DistroKid, TuneCore, CD Baby, Amuse…) asks for when you upload a single:
// 16-bit/44.1 kHz WAV, 3000x3000 cover, lyrics (plain + timed .lrc), metadata (JSON + CSV), the song's license record and a checklist.
import fs from "node:fs";
import path from "node:path";
import type { ReleaseMeta, SongLicense } from "../../shared/grow";
import type { MusicProject } from "../../shared/music";
import { ffmpeg, mediaDuration } from "../music/ffmpeg";
import { toLrc } from "../music/lyrics";
import { licenseCheck } from "./safety";
import { bestFrames } from "./thumbs";

export interface ReleaseResult { dir: string; files: string[]; warnings: string[] }

const csvCell = (v: unknown) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, "0")}`;

/** Lyrics as plain text for stores: no [Section] tags, a blank line between sections. */
export function plainLyrics(lyrics: string): string {
  return lyrics.replace(/\r/g, "").split("\n").map(l => (/^\s*\[.*\]\s*$/.test(l) ? "" : l.trim())).join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

export function releaseWarnings(meta: ReleaseMeta, cover?: string): string[] {
  const w: string[] = [];
  if (!meta.artist.trim()) w.push("Set the artist name (Settings → Grow).");
  if (/@|\bhttps?:|www\.|\.com\b/i.test(`${meta.artist} ${meta.album ?? ""}`)) w.push("Artist/album must not contain @handles or links: stores reject them.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.releaseDate)) w.push("Release date must look like 2026-12-31.");
  else if (Date.parse(meta.releaseDate) < Date.now() + 7 * 86400_000) w.push("Pick a release date at least 1-2 weeks ahead: stores need time to review, and it lets you pitch the song to playlists.");
  if (!cover) w.push("No cover picture chosen: a scene picture from the video was used (choose your own for the best look).");
  return w;
}

export async function exportRelease(p: MusicProject, meta: ReleaseMeta, license: SongLicense | undefined, o: { cover?: string; signal?: AbortSignal } = {}): Promise<ReleaseResult> {
  if (!p.audio || !fs.existsSync(p.audio)) throw new Error("Load the song first (Music Video step ②).");
  const lic = licenseCheck(license);
  if (lic.level === "fail") throw new Error(`Not exported: ${lic.detail}`);
  const title = p.song?.title ?? p.idea.slice(0, 60);
  const safe = title.replace(/[^\p{L}\p{N} _-]+/gu, "").trim().slice(0, 60) || "song";
  const dir = path.join(p.dir, "release", safe);
  fs.mkdirSync(dir, { recursive: true });
  const files: string[] = [];
  // audio: 16-bit / 44.1 kHz stereo WAV is accepted everywhere
  const wav = path.join(dir, `${safe}.wav`);
  await ffmpeg(["-i", p.audio, "-map", "0:a:0", "-ac", "2", "-ar", "44100", "-sample_fmt", "s16", wav], { signal: o.signal });
  files.push(wav);
  // cover: 3000x3000 RGB JPEG, no text/handles (stores reject social handles and URLs on covers)
  let src = o.cover && fs.existsSync(o.cover) ? o.cover : p.scenes.find(s => s.sing && s.image && fs.existsSync(s.image))?.image ?? p.scenes.find(s => s.image && fs.existsSync(s.image))?.image;
  if (!src && p.outputs.full && fs.existsSync(p.outputs.full)) src = (await bestFrames(p.outputs.full, 1, path.join(dir, "work"), o.signal))[0];
  if (!src) throw new Error("No picture for the cover: make the scene pictures or render the video first, or choose a cover picture.");
  const cover = path.join(dir, "cover_3000.jpg");
  await ffmpeg(["-i", src, "-vf", "scale=3000:3000:force_original_aspect_ratio=increase:flags=lanczos,crop=3000:3000,format=yuvj444p", "-frames:v", "1", "-q:v", "2", cover], { signal: o.signal });
  files.push(cover);
  fs.rmSync(path.join(dir, "work"), { recursive: true, force: true });
  // lyrics
  if (p.song?.lyrics) { const f = path.join(dir, "lyrics.txt"); fs.writeFileSync(f, plainLyrics(p.song.lyrics)); files.push(f); }
  if (p.lyrics?.length) { const f = path.join(dir, "lyrics_synced.lrc"); fs.writeFileSync(f, toLrc(p.lyrics)); files.push(f); }
  // metadata
  const dur = await mediaDuration(wav);
  const year = meta.releaseDate.slice(0, 4) || String(new Date().getFullYear());
  const data = {
    title, artist: meta.artist.trim(), album: meta.album?.trim() || `${title} - Single`, genre: meta.genre, language: meta.language,
    explicit: meta.explicit, releaseDate: meta.releaseDate, label: meta.label?.trim() || meta.artist.trim(),
    songwriter: meta.composer?.trim() || meta.artist.trim(), duration: mmss(dur), bpm: p.analysis ? Math.round(p.analysis.bpm) : undefined,
    isrc: "", upc: "", copyright: `© ${year} ${meta.artist.trim()}`, phonographic: `℗ ${year} ${meta.artist.trim()}`,
    aiGenerated: license?.source !== "own",
    aiTool: license?.source === "suno" ? `Suno (${license.plan} plan)` : license?.source === "udio" ? "Udio" : license?.source === "own" ? "" : "AI music tool",
    license: license ?? null,
  };
  const json = path.join(dir, "metadata.json"); fs.writeFileSync(json, JSON.stringify(data, null, 2)); files.push(json);
  const cols = ["title", "artist", "album", "genre", "language", "explicit", "releaseDate", "label", "songwriter", "duration", "bpm", "isrc", "upc", "copyright", "phonographic", "aiGenerated", "aiTool"] as const;
  const csv = path.join(dir, "metadata.csv");
  fs.writeFileSync(csv, cols.join(",") + "\n" + cols.map(c => csvCell(data[c])).join(",") + "\n"); files.push(csv);
  const warnings = releaseWarnings(meta, o.cover);
  const readme = path.join(dir, "README - how to release.txt");
  fs.writeFileSync(readme, [
    `${title} — ${meta.artist}`, "",
    "Upload with a music distributor (for example DistroKid, TuneCore, CD Baby or Amuse):",
    `1. Audio: ${path.basename(wav)} (16-bit, 44.1 kHz WAV).`,
    "2. Cover: cover_3000.jpg (3000×3000). No text, logos, handles or links on it.",
    "3. Copy the fields from metadata.csv. Leave ISRC/UPC empty: the distributor gives them for free.",
    "4. Paste lyrics.txt where the distributor asks for lyrics. lyrics_synced.lrc is for services that take timed lyrics.",
    "5. When the distributor asks if AI was used, answer honestly (this song: AI-made). Rules about AI music differ by distributor and store; read theirs first.",
    "6. YouTube Content ID / Facebook Rights Manager: only opt in if the distributor allows it for AI music, otherwise it can claim your own videos or other people's uses wrongly.",
    "7. Keep the license record (metadata.json → license) and your Suno plan receipt as proof.", "",
    ...(warnings.length ? ["CHECK:", ...warnings.map(x => `- ${x}`)] : []),
  ].join("\n") + "\n");
  files.push(readme);
  return { dir, files, warnings };
}
