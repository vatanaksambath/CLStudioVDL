// The export package: a ZIP with the videos, subtitles, ready post texts and a list (JSON and CSV) of everything in it.
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { ZipFile } from "yazl";
import { platformName, presetSpec, type SourceVideo, type StudioClip, type StudioJob } from "../../shared/studio";
import { toSrt } from "../music/render";
import { postText } from "./localize";
import { StudioError } from "./http";

export interface BundleClip { clip: StudioClip; source: SourceVideo | null; item_id: string }
const textOfPost = (c: StudioClip) => postText({ caption: c.caption_draft, attribution: c.attribution, hashtags: c.hashtags, ...c.disclosure });
const srt = (c: StudioClip) => toSrt(c.captions.map(l => ({ ...l, section: "verse" as const })));

export interface ManifestRow {
  clip_id: string; item_id: string; files: { preset: string; path: string; size_mb: number }[]; subtitles: string | null; post: string;
  hook_title: string; caption_draft: string; hashtags: string[]; post_text: string;
  duration_sec: number; aspect_ratio: string; resolution: string; start_sec: number; end_sec: number; layout: string;
  source: { source_id: string; platform: string; title: string; author: string; source_url: string; rights_status: string; proof: string; attribution: string; expires_on: string | null; confirmed_at: string | null } | null;
  attribution: string; ai_voice: boolean; ai_edited: boolean; paid_partnership: boolean; reviewed: boolean;
  checks: { id: string; level: string; detail: string }[];
}
export interface Manifest { app: string; version: string; job_id: string; created_at: string; clips: ManifestRow[] }

export function manifestOf(job: StudioJob, clips: BundleClip[], version: string, now = new Date()): Manifest {
  return {
    app: "CLStudioVDL", version, job_id: job.job_id, created_at: now.toISOString(),
    clips: clips.map(({ clip: c, source: v, item_id }) => ({
      clip_id: c.clip_id, item_id, files: c.outputs.map(o => ({ preset: o.preset, path: `clips/${path.basename(o.file)}`, size_mb: o.size_mb })), subtitles: c.captions.length ? `captions/${c.clip_id}.srt` : null, post: `posts/${c.clip_id}.txt`,
      hook_title: c.hook_title, caption_draft: c.caption_draft, hashtags: c.hashtags, post_text: textOfPost(c),
      duration_sec: Math.round(c.duration_sec * 100) / 100, aspect_ratio: c.aspect_ratio, resolution: c.resolution, start_sec: c.start_sec, end_sec: c.end_sec, layout: c.layout,
      source: v ? { source_id: v.id, platform: v.platform, title: v.title, author: v.author.name, source_url: v.source_url, rights_status: v.rights_status, proof: v.rights?.proof ?? "", attribution: v.rights?.attribution ?? "", expires_on: v.rights?.expires_on ?? null, confirmed_at: v.rights?.confirmed_at ?? null } : null,
      attribution: c.attribution, ai_voice: c.disclosure.ai_voice, ai_edited: c.disclosure.ai_edited, paid_partnership: c.disclosure.paid_partnership, reviewed: c.reviewed,
      checks: c.checks.map(k => ({ id: k.id, level: k.level, detail: k.detail })),
    })),
  };
}

/** One CSV cell. Texts that a spreadsheet would run as a formula get a leading apostrophe. */
export const csvCell = (v: unknown): string => { let s = v === null || v === undefined ? "" : String(v); if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`; return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
/** One row per video file. Starts with a byte order mark, so Excel shows Khmer and Chinese letters. */
export function manifestCsv(m: Manifest): string {
  const head = ["clip_id", "file", "platform_preset", "hook_title", "post_text", "hashtags", "duration_sec", "resolution", "source_platform", "source_url", "source_author", "rights_status", "attribution", "start_sec", "end_sec", "ai_voice", "ai_edited", "paid_partnership", "reviewed"];
  const rows = m.clips.flatMap(c => c.files.map(f => [c.clip_id, f.path, presetSpec(f.preset).name, c.hook_title, c.post_text, c.hashtags.join(" "), c.duration_sec, c.resolution, c.source ? platformName(c.source.platform) : "", c.source?.source_url ?? "", c.source?.author ?? "", c.source?.rights_status ?? "", c.attribution, c.start_sec, c.end_sec, c.ai_voice ? "yes" : "no", c.ai_edited ? "yes" : "no", c.paid_partnership ? "yes" : "no", c.reviewed ? "yes" : "no"]));
  return `\uFEFF${[head, ...rows].map(r => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

const README = `This package was made with CLStudioVDL → Repurpose.

clips/          the videos (1080x1920, one file per app)
captions/       subtitles (.srt), if you want to upload them separately
posts/          the text for each post: copy and paste it
manifest.csv    list of everything, opens in Excel or Google Sheets
manifest.json   the same list for other programs

Before you post: watch every clip, keep the credit line, and switch on the AI label in the app when the text says that AI was used.
`;

/** Writes the ZIP. Videos are stored as they are (they are already compressed), so this is fast. */
export async function writeBundle(job: StudioJob, clips: BundleClip[], out: string, version: string): Promise<{ file: string; manifest: Manifest; size_mb: number }> {
  if (!clips.length) throw new StudioError("conflict", "This job has no finished clips yet.", { retryable: true, hint: "Wait until the job is done, or press Retry." });
  const gone = clips.flatMap(c => c.clip.outputs).find(o => !fs.existsSync(o.file));
  if (gone) throw new StudioError("not_found", `The file ${path.basename(gone.file)} is not on the disk any more.`, { retryable: false, hint: "Open the clip, press \"Make again\", then export." });
  const m = manifestOf(job, clips, version), z = new ZipFile(), at = { mtime: new Date() };
  for (const { clip: c } of clips) {
    for (const o of c.outputs) z.addFile(o.file, `clips/${path.basename(o.file)}`, { compress: false });
    if (c.captions.length) z.addBuffer(Buffer.from(srt(c), "utf8"), `captions/${c.clip_id}.srt`, at);
    z.addBuffer(Buffer.from(textOfPost(c), "utf8"), `posts/${c.clip_id}.txt`, at);
  }
  z.addBuffer(Buffer.from(JSON.stringify(m, null, 2), "utf8"), "manifest.json", at);
  z.addBuffer(Buffer.from(manifestCsv(m), "utf8"), "manifest.csv", at);
  z.addBuffer(Buffer.from(README, "utf8"), "README.txt", at);
  z.end();
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const part = `${out}.part`;
  try { await pipeline(z.outputStream, fs.createWriteStream(part)); } catch (e) { fs.rmSync(part, { force: true }); throw e; }
  fs.renameSync(part, out);
  return { file: out, manifest: m, size_mb: Math.round(fs.statSync(out).size / 1e5) / 10 };
}
