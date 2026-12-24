// Monetization safety check, run on every video in Review before it can be posted:
// AI disclosure, song license record (Suno plan), reused / duplicate content, engagement bait, format.
// It uses a small "fingerprint" of each video (64-bit picture hashes of 16 frames) to spot re-posts.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import type { CheckItem, RepurposeUse, SafetyReport, SongLicense } from "../../shared/grow";
import type { PostItem } from "../../shared/music";
import { ffmpegPath, mediaDuration } from "../music/ffmpeg";

// ---------------------------------------------------------------- fingerprints
/** dHash (9x8 grey, 64 bits) of `n` frames spread over the video, as hex strings. */
export async function frameHashes(file: string, n = 16): Promise<string[]> {
  const dur = await mediaDuration(file).catch(() => 0);
  if (!dur) return [];
  const rate = n / Math.max(0.5, dur);
  const buf = await new Promise<Buffer>((resolve, reject) => {
    const p = spawn(ffmpegPath(), ["-hide_banner", "-v", "error", "-i", file, "-an", "-vf", `fps=${rate.toFixed(6)},scale=9:8:flags=area,format=gray`, "-frames:v", String(n), "-f", "rawvideo", "-"], { stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = []; let err = "";
    p.stdout.on("data", (d: Buffer) => chunks.push(d));
    p.stderr.on("data", (d: Buffer) => (err += d));
    p.on("error", reject);
    p.on("close", code => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`Could not read the video: ${err.slice(-200)}`))));
  });
  const out: string[] = [];
  for (let f = 0; f + 72 <= buf.length; f += 72) {
    let bits = 0n;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits = (bits << 1n) | (buf[f + y * 9 + x] > buf[f + y * 9 + x + 1] ? 1n : 0n);
    out.push(bits.toString(16).padStart(16, "0"));
  }
  return out;
}

const ham = (a: string, b: string) => { let x = BigInt("0x" + a) ^ BigInt("0x" + b), c = 0; while (x) { c += Number(x & 1n); x >>= 1n; } return c; };

/** Share (0..1) of A's frames that look like some frame of B. Robust to re-encoding, resizing and small crops. */
export function similarity(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const flat = (h: string) => /^0+$|^f+$/i.test(h);          // black / white frames say nothing
  const fa = a.filter(h => !flat(h));
  if (!fa.length) return 0;
  return fa.filter(h => b.some(g => ham(h, g) <= 10)).length / fa.length;
}

export interface Fingerprint { file: string; hashes: string[]; kind: "made" | "posted"; title: string; at: number; postId?: string }

export class FingerprintStore {
  constructor(private dataDir: string) {}
  private file() { return path.join(this.dataDir, "fingerprints.json"); }
  all(): Fingerprint[] { try { return JSON.parse(fs.readFileSync(this.file(), "utf8")) as Fingerprint[]; } catch { return []; } }
  private save(a: Fingerprint[]) { fs.mkdirSync(this.dataDir, { recursive: true }); fs.writeFileSync(this.file(), JSON.stringify(a.slice(-2000))); }
  async add(file: string, kind: Fingerprint["kind"], title: string, postId?: string): Promise<void> {
    const hashes = await frameHashes(file).catch(() => []);
    if (!hashes.length) return;
    this.save([...this.all().filter(x => !(x.file === file && x.kind === kind)), { file, hashes, kind, title, at: Date.now(), postId }]);
  }
  isMade(file: string): boolean { return this.all().some(x => x.kind === "made" && path.resolve(x.file) === path.resolve(file)); }
}

// ---------------------------------------------------------------- checks
export const BAIT = /\b(tag (a|your) friend|type (yes|amen|1)|comment (yes|amen|below if)|share if|like if|smash (that|the) like|like and share|share this to)\b/i;

/** Commercial use of the song. Suno: songs made on the free plan are not licensed for commercial use. */
export function licenseCheck(l?: SongLicense): CheckItem {
  const id = "license", label = "Song license";
  if (!l) return { id, label, level: "warn", detail: "No song record yet. In Grow → Post kit → Song rights, say where the song came from and which plan you had (proof if a platform asks)." };
  if (l.source === "own") return { id, label, level: "ok", detail: "Your own song." };
  if (l.source === "suno" && l.plan === "free") return { id, label, level: "fail", detail: "Made on Suno's FREE plan: not licensed for commercial use, so it must not go on a monetized page. Re-make it on a paid plan (Pro/Premier), then update the record." };
  if (l.source === "suno" && (l.plan === "pro" || l.plan === "premier")) return { id, label, level: "ok", detail: `Suno ${l.plan === "pro" ? "Pro" : "Premier"} plan${l.madeOn ? ` (${l.madeOn})` : ""}: commercial use allowed by Suno's terms when made on a paid plan.${l.songUrl ? "" : " Add the song link as proof."}` };
  return { id, label, level: "warn", detail: "Check that this song's license allows monetized use, and note the proof in the song record." };
}

export interface CheckContext {
  discloseAi: boolean;
  license?: SongLicense;
  isMusic: boolean;
  hashes: string[];                          // of the video in Review
  posted: Fingerprint[];                     // videos already posted
  sameProject?: string[];                    // the posts among them that were made from the same project
  outsideShare: number;                      // 0..1 of the edit's length that uses clips not made in the app
  outsideFiles: string[];
  repurposed?: RepurposeUse[];               // videos from Repurpose in this edit or Short
  othersShare?: number;                      // 0..1 of the length that comes from those that are not the user's own
  width: number; height: number; duration: number;
}

export function checkPost(item: PostItem, c: CheckContext): SafetyReport {
  const items: CheckItem[] = [];
  const caption = `${item.title}\n${item.caption}`;
  const used = c.repurposed ?? [], others = used.filter(u => !u.own), from = [...new Set(others.map(u => `"${u.title}"`))].slice(0, 2).join(", ");
  if (used.length) {
    const bad = used.find(u => u.rights.level === "fail") ?? used.find(u => u.rights.level !== "ok");
    items.push(bad ? { ...bad.rights, detail: `"${bad.title}": ${bad.rights.detail}` } : { ...used[0].rights, detail: used.length === 1 ? used[0].rights.detail : `${used.length} videos from Repurpose, all with confirmed rights.` });
    const text = caption.toLowerCase(), missing = [...new Set(used.filter(u => u.credit && !u.names.some(n => text.includes(n.toLowerCase()))).map(u => u.credit))];
    if (missing.length) items.push({ id: "credit", label: "Credit", level: "warn", detail: `The caption does not name the creator. Add: ${missing.join(", ")}` });
    else if (used.some(u => u.credit)) items.push({ id: "credit", label: "Credit", level: "ok", detail: "The caption names the creator." });
  }
  const said = /\b(made|created|generated) with ai\b|\bai[- ](generated|music|video|tools?)\b|#ai\w*|🤖/iu.test(caption);          // 🤖 = the app's own AI note, in the language of the video
  items.push(said || c.discloseAi
    ? { id: "disclose", label: "AI label", level: "ok", detail: `${said ? "The caption says it is made with AI." : "AI line is added to captions (Settings)."} The app also marks posts as AI on Facebook.` }
    : { id: "disclose", label: "AI label", level: "warn", detail: "Say the video is made with AI (turn on the AI line in Settings → Facebook, or write it in the caption). Realistic AI content must be labeled on Facebook, YouTube and TikTok." });
  items.push(c.isMusic ? licenseCheck(c.license) : { id: "license", label: "Song license", level: "info", detail: "Not a music project: make sure any music in it is yours or licensed." });
  let best = 0, match: Fingerprint | undefined;
  for (const p of c.posted) { if (p.postId === item.id) continue; const s = similarity(c.hashes, p.hashes); if (s > best) { best = s; match = p; } }
  if (!c.hashes.length) items.push({ id: "reuse", label: "Already posted?", level: "info", detail: "Could not read the video to compare." });
  else if (best >= 0.6 && match && item.from === "dub" && !c.sameProject?.includes(match.postId ?? "")) items.push({ id: "reuse", label: "Already posted?", level: "warn",
    detail: `The pictures are like "${match.title}", posted ${new Date(match.at).toLocaleDateString()}. In another language this is fine on another Page. On the same Page it counts as repeated content and can stop monetization.` });
  else if (best >= 0.6 && match) items.push({ id: "reuse", label: "Already posted?", level: best >= 0.9 ? "fail" : "warn",
    detail: `${Math.round(best * 100)}% the same as "${match.title}" posted ${new Date(match.at).toLocaleDateString()}. Posting the same video again counts as unoriginal/repetitive content and can stop monetization.${best >= 0.9 ? " Make a new cut (different scenes, Short or compilation) instead." : ""}` });
  else items.push({ id: "reuse", label: "Already posted?", level: "ok", detail: "Not like any video you posted before." });
  if (c.outsideShare > 0.5) items.push({ id: "original", label: "Original content", level: "warn", detail: `${Math.round(c.outsideShare * 100)}% of this edit uses clips that were not made in this app (${c.outsideFiles.slice(0, 2).map(f => path.basename(f)).join(", ")}). Use only clips you own: reposted clips from others lose monetization.` });
  else if ((c.othersShare ?? 0) > 0.5) items.push({ id: "original", label: "Original content", level: "warn", detail: `${Math.round(c.othersShare! * 100)}% of this video is from ${from}, which is not marked as your own. Add your voice, your reaction or your story: the apps show copied videos to fewer people and may not pay for them.` });
  else if (c.outsideShare > 0) items.push({ id: "original", label: "Original content", level: "info", detail: `Some clips were not made in this app (${c.outsideFiles.slice(0, 2).map(f => path.basename(f)).join(", ")}): make sure you own them.` });
  else if (others.length) items.push({ id: "original", label: "Original content", level: "info", detail: `A part is from ${from}, which is not marked as your own. Your own voice, reaction or story should be the main thing.` });
  else items.push({ id: "original", label: "Original content", level: "ok", detail: "Made in this app from your own song, pictures and clips." });
  const tags = (item.caption.match(/#[\p{L}\p{N}_]+/gu) ?? []).length;
  if (BAIT.test(caption)) items.push({ id: "bait", label: "Caption", level: "warn", detail: "Engagement bait (\"tag a friend\", \"type yes\", \"share if\"): Facebook shows these posts to fewer people. Ask a real question instead." });
  else if (tags > 10) items.push({ id: "bait", label: "Caption", level: "warn", detail: `${tags} hashtags: use 3-5 on Facebook.` });
  else items.push({ id: "bait", label: "Caption", level: "ok", detail: "No engagement bait." });
  const short = Math.min(c.width, c.height);
  if (short && short < 720) items.push({ id: "format", label: "Quality", level: "warn", detail: `Only ${c.width}×${c.height}: render the final 1080p video before posting.` });
  else if (item.aspect === "9:16" && c.duration > 90) items.push({ id: "format", label: "Quality", level: "info", detail: "Portrait and longer than 90 s: Facebook posts it as a normal video, not a Reel." });
  else items.push({ id: "format", label: "Quality", level: "ok", detail: c.width ? `${c.width}×${c.height}, ${Math.round(c.duration)} s.` : "OK." });
  items.push({ id: "elsewhere", label: "YouTube / TikTok", level: "info", detail: "If you also upload it yourself: on YouTube tick \"Altered or synthetic content\", on TikTok turn on \"AI-generated content\"." });
  return { ok: !items.some(i => i.level === "fail"), items, checkedAt: Date.now() };
}
