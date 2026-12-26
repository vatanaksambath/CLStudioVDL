// The list of source videos: no doubles (platform + video id, and same file content), filters, the rights review queue, and rights records.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { RIGHTS_LABEL, RIGHTS_OK, defaultCredit, isMyAccount, rightsOk, type QueuePage, type QueueQuery, type RightsInput, type RightsStatus, type SourceFilters, type SourceVideo } from "../../shared/studio";
import { StudioError } from "./http";

const MAX_ITEMS = 5000;

/** A JSON file that is written completely or not at all (a crash never leaves half a file). */
export function writeJson(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
  fs.renameSync(tmp, file);
}
export function readJson<T>(file: string, fallback: T): T {
  let text: string;
  try { text = fs.readFileSync(file, "utf8"); } catch { return fallback; }
  try { return JSON.parse(text) as T; }
  catch { fs.copyFileSync(file, `${file}.broken`); return fallback; }          // keep the damaged file: rights records must not vanish silently
}
export function sha256(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    fs.createReadStream(file).on("data", d => h.update(d)).on("error", reject).on("end", () => resolve(h.digest("hex")));
  });
}

/**
 * true when the video passes the filters. A number the platform does not tell (e.g. views on Xiaohongshu) does not remove the video:
 * the list shows "?" and the user decides.
 */
export function passes(v: SourceVideo, f: SourceFilters, now = Date.now()): boolean {
  const e = v.engagement, low = (n: number | null, min?: number) => min !== undefined && min > 0 && n !== null && n < min;
  if (low(e.views, f.min_views) || low(e.likes, f.min_likes)) return false;
  if (v.duration !== null && ((f.max_duration && v.duration > f.max_duration + 0.5) || (f.min_duration && v.duration < f.min_duration - 0.5))) return false;
  if (f.orientation && v.orientation && v.orientation !== f.orientation) return false;
  if (f.region && v.region && /^[A-Z]{2}$/i.test(v.region) && v.region.toUpperCase() !== f.region.toUpperCase()) return false;
  if (f.since_days && v.published_at && now - Date.parse(v.published_at) > f.since_days * 86_400_000) return false;
  if (f.cc_only && !/creative commons|\bcc[ -]?(by|0)\b/i.test(v.license_hint ?? "")) return false;
  return true;
}

export class Library {
  private items: Map<string, SourceVideo>;
  constructor(private file: string, private accounts: () => string[], private changed: () => void = () => undefined) {
    this.items = new Map(readJson<SourceVideo[]>(file, []).map(v => [v.id, v]));
  }
  private save() { writeJson(this.file, [...this.items.values()]); this.changed(); }

  all(): SourceVideo[] { return [...this.items.values()]; }
  get(id: string): SourceVideo {
    const v = this.items.get(id);
    if (!v) throw new StudioError("not_found", `There is no video "${id}" in your list.`, { retryable: false });
    return v;
  }
  has(id: string) { return this.items.has(id); }

  /** Adds new videos and refreshes the numbers of known ones. Rights, file and credit of known videos stay as they are. */
  upsert(list: SourceVideo[]): { added: SourceVideo[]; updated: SourceVideo[] } {
    const added: SourceVideo[] = [], updated: SourceVideo[] = [];
    for (const v of list) {
      const have = this.items.get(v.id);
      if (!have) { this.items.set(v.id, v); added.push(v); continue; }
      if (updated.includes(have) || added.includes(have)) continue;
      const fresh = <K extends keyof SourceVideo>(k: K) => { if (v[k] !== null && v[k] !== "") have[k] = v[k]; };
      (["media_url", "duration", "dimensions", "orientation", "region", "published_at", "fetched_at", "thumbnail_url", "license", "license_hint"] as const).forEach(fresh);
      for (const [k, n] of Object.entries(v.engagement) as [keyof SourceVideo["engagement"], number | null][]) if (n !== null) have.engagement[k] = n;
      if (v.hashtags.length) have.hashtags = [...new Set([...have.hashtags, ...v.hashtags])].slice(0, 30);
      if (/ video$/.test(have.title) && v.title.length > have.title.length) have.title = v.title;
      if (have.author.name === "unknown") have.author = v.author;
      updated.push(have);
    }
    this.prune();
    this.save();
    return { added, updated };
  }

  /** Very long lists: the oldest videos nobody looked at go first. Videos with rights or a file always stay. */
  private prune() {
    if (this.items.size <= MAX_ITEMS) return;
    const old = this.all().filter(v => !v.file && !v.rights).sort((a, b) => a.fetched_at.localeCompare(b.fetched_at));
    for (const v of old.slice(0, this.items.size - MAX_ITEMS)) this.items.delete(v.id);
  }

  patch(id: string, p: Partial<SourceVideo>): SourceVideo {
    const v = Object.assign(this.get(id), p, { id });
    this.save();
    return v;
  }
  setThumbnails(files: Map<string, string>): number {
    let n = 0;
    for (const [id, f] of files) { const v = this.items.get(id); if (v) { v.thumbnail_file = f; n++; } }
    if (n) this.save();
    return n;
  }
  remove(ids: string[]): void { for (const id of ids) this.items.delete(id); this.save(); }

  /** Another video with exactly the same file. */
  sameFile(hash: string, exceptId: string): SourceVideo | undefined { return this.all().find(v => v.content_hash === hash && v.id !== exceptId); }

  /**
   * A person's answer to "may we use this video?". Without `confirm: true` nothing is saved. "My own video" needs the author to be one of
   * the user's accounts, so somebody else's video is not marked as own by mistake.
   */
  setRights(id: string, input: RightsInput, now = new Date()): SourceVideo {
    const v = this.get(id);
    if (input.status === "rejected" || input.status === "unverified") return this.patch(id, { rights_status: input.status, rights: null });
    let r = { ...input, status: input.status };
    if (r.from_license) {
      if (!v.license) throw new StudioError("bad_request", `The site shows no open license for "${v.title.slice(0, 60)}".`, { hint: "Choose how you may use it: own, licensed, creator said yes." });
      if (v.license.by !== "site" && !r.page_checked) throw new StudioError("bad_request", `Only the uploader says that "${v.title.slice(0, 60)}" is free.`, { hint: "Open the page, check that this person made the video, and tick the box." });
      r = { ...r, status: v.license.status, proof: `${v.license.name} ${v.license.url} (shown on ${v.source_url}, ${now.toISOString().slice(0, 10)})`, attribution: r.attribution?.trim() || v.license.credit };
    }
    if (!RIGHTS_OK.includes(r.status)) throw new StudioError("bad_request", "Choose how you got the right to use this video.");
    if (!r.confirm) throw new StudioError("bad_request", "Tick the box to confirm that you have the right to edit and post this video.");
    const proof = (r.proof ?? "").trim(), credit = (r.attribution ?? defaultCredit(v)).trim(), expires = r.expires_on?.trim() || null;
    if (r.status === "owned" && v.platform !== "upload" && !isMyAccount(v, this.accounts())) throw new StudioError("bad_request", `This video is by "${v.author.name}", which is not in your account list.`, { hint: "If it is your account, add it to \"My accounts\". If not, choose \"I have a license\" or \"The creator said yes\"." });
    if (r.status !== "owned" && proof.length < 3) throw new StudioError("bad_request", `Write the proof for "${RIGHTS_LABEL[r.status]}": the license number, or where the creator said yes (a link or a short note).`);
    if (expires && (!/^\d{4}-\d{2}-\d{2}$/.test(expires) || Number.isNaN(Date.parse(expires)))) throw new StudioError("bad_request", "The end date must look like 2026-12-31.");
    if (expires && Date.parse(`${expires}T23:59:59Z`) < now.getTime()) throw new StudioError("bad_request", "This permission has already ended.");
    if ((r.status === "licensed" || r.status === "approved") && !credit) throw new StudioError("bad_request", "Write who made the video (credit line).");
    return this.patch(id, { rights_status: r.status, rights: { status: r.status, proof: proof.slice(0, 1000), attribution: credit.slice(0, 400), expires_on: expires, confirmed_at: now.toISOString() } });
  }

  /** Throws when the video may not be used now. The only gate in front of downloads and clips. */
  requireRights(id: string): SourceVideo {
    const v = this.get(id);
    if (rightsOk(v)) return v;
    const ended = v.rights?.expires_on && RIGHTS_OK.includes(v.rights_status);
    throw new StudioError("rights_not_confirmed", ended ? `The permission for "${v.title.slice(0, 60)}" ended on ${v.rights!.expires_on}.` : `Nobody has confirmed the rights for "${v.title.slice(0, 60)}" yet.`,
      { retryable: false, hint: "Open Repurpose → Check rights in the app and say how you may use it (own, licensed, creator said yes, public domain)." });
  }

  query(q: QueueQuery): QueuePage {
    const per = Math.min(100, Math.max(1, Math.round(q.per_page ?? 24))), text = (q.q ?? "").toLowerCase().trim();
    const base = this.all().filter(v => (!q.platform || q.platform === "all" || v.platform === q.platform) && passes(v, q) && (q.has_file === undefined || !!v.file === q.has_file) &&
      (!text || `${v.title} ${v.author.name} ${v.hashtags.join(" ")} ${v.found_by}`.toLowerCase().includes(text)));
    const counts = Object.fromEntries((Object.keys(RIGHTS_LABEL) as RightsStatus[]).map(s => [s, 0])) as Record<RightsStatus, number>;
    for (const v of base) counts[v.rights_status]++;
    const list = base.filter(v => (q.rights_status === "ready" ? rightsOk(v) : q.rights_status ? v.rights_status === q.rights_status : v.rights_status !== "rejected"));
    const n = (x: number | null) => x ?? -1;
    list.sort(q.sort === "views" ? (a, b) => n(b.engagement.views) - n(a.engagement.views) : q.sort === "likes" ? (a, b) => n(b.engagement.likes) - n(a.engagement.likes)
      : q.sort === "published" ? (a, b) => (b.published_at ?? "").localeCompare(a.published_at ?? "") : (a, b) => b.fetched_at.localeCompare(a.fetched_at));
    const pages = Math.max(1, Math.ceil(list.length / per)), page = Math.min(pages, Math.max(1, Math.round(q.page ?? 1)));
    return { items: list.slice((page - 1) * per, page * per), page, per_page: per, total: list.length, pages, counts };
  }
}
