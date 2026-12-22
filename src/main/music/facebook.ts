// Facebook Page publishing through the official Graph API. Called ONLY when the user clicks "Approve & post"
// on a video in the Review list; nothing is ever posted automatically.
// Short vertical videos (<= 90 s, 9:16) go up as Reels; longer ones (the full song) as Page videos.
import fs from "node:fs";

export interface FbConfig { pageId: string; token: string; graphVersion: string; fetchImpl?: typeof fetch }
export interface FbPostInput { file: string; caption: string; title?: string; scheduledAt?: Date; asReel: boolean }
export interface FbResult { id: string; kind: "reel" | "video"; scheduled: boolean }

const GRAPH = "https://graph.facebook.com";
const RUPLOAD = "https://rupload.facebook.com/video-upload";
const CHUNK = 8 * 1024 * 1024;

async function fbJson(r: Response): Promise<Record<string, unknown>> {
  const j = await r.json().catch(() => ({})) as Record<string, unknown> & { error?: { message?: string; code?: number; error_subcode?: number } };
  if (!r.ok || j.error) {
    const e = j.error;
    const hint = e?.code === 190 ? " Your Page token expired or is wrong: make a new one in Settings." :
      e?.code === 200 || e?.code === 10 ? " The token is missing a permission (pages_manage_posts, pages_read_engagement, publish_video)." : "";
    throw new Error(`Facebook: ${e?.message ?? `HTTP ${r.status}`}${hint}`);
  }
  return j;
}

/** Facebook only accepts scheduled times 10 minutes to 30 days ahead. */
export function checkSchedule(d?: Date, now = Date.now()): number | undefined {
  if (!d) return undefined;
  const t = Math.floor(d.getTime() / 1000), n = Math.floor(now / 1000);
  if (t < n + 10 * 60) throw new Error("Schedule time must be at least 10 minutes from now.");
  if (t > n + 30 * 24 * 3600) throw new Error("Schedule time must be within 30 days.");
  return t;
}

export class FacebookClient {
  constructor(private c: FbConfig) {}
  private get f() { return this.c.fetchImpl ?? fetch; }
  private url(p: string) { return `${GRAPH}/${this.c.graphVersion}/${p}`; }

  private async post(p: string, params: Record<string, string>) {
    const body = new URLSearchParams({ ...params, access_token: this.c.token });
    return fbJson(await this.f(this.url(p), { method: "POST", body }));
  }

  /** Checks the token and returns the Page name. */
  async check(): Promise<{ id: string; name: string }> {
    const r = await this.f(this.url(`${this.c.pageId}?fields=id,name&access_token=${encodeURIComponent(this.c.token)}`));
    const j = await fbJson(r);
    return { id: String(j.id), name: String(j.name ?? "") };
  }

  async publish(inp: FbPostInput): Promise<FbResult> {
    if (!this.c.pageId || !this.c.token) throw new Error("Connect your Facebook Page in Settings first.");
    if (!fs.existsSync(inp.file)) throw new Error(`Video file not found: ${inp.file}`);
    const when = checkSchedule(inp.scheduledAt);
    return inp.asReel ? this.reel(inp, when) : this.video(inp, when);
  }

  private async reel(inp: FbPostInput, when?: number): Promise<FbResult> {
    const start = await this.post(`${this.c.pageId}/video_reels`, { upload_phase: "start" });
    const videoId = String(start.video_id ?? "");
    if (!videoId) throw new Error("Facebook did not return a video id.");
    const data = fs.readFileSync(inp.file);
    const up = await this.f(`${RUPLOAD}/${this.c.graphVersion}/${videoId}`, {
      method: "POST",
      headers: { authorization: `OAuth ${this.c.token}`, offset: "0", file_size: String(data.length), "content-type": "application/octet-stream" },
      body: data,
    });
    await fbJson(up);
    const finish: Record<string, string> = { upload_phase: "finish", video_id: videoId, description: inp.caption };
    if (when) { finish.video_state = "SCHEDULED"; finish.scheduled_publish_time = String(when); }
    else finish.video_state = "PUBLISHED";
    await this.post(`${this.c.pageId}/video_reels`, finish);
    return { id: videoId, kind: "reel", scheduled: !!when };
  }

  /** Long video: resumable chunked upload to /{page-id}/videos. */
  private async video(inp: FbPostInput, when?: number): Promise<FbResult> {
    const size = fs.statSync(inp.file).size;
    const start = await this.post(`${this.c.pageId}/videos`, { upload_phase: "start", file_size: String(size) });
    const session = String(start.upload_session_id ?? "");
    const videoId = String(start.video_id ?? "");
    let s = Number(start.start_offset ?? 0), e = Number(start.end_offset ?? Math.min(size, CHUNK));
    const fd = fs.openSync(inp.file, "r");
    try {
      while (s < e) {
        const buf = Buffer.alloc(e - s);
        fs.readSync(fd, buf, 0, buf.length, s);
        const form = new FormData();
        form.append("access_token", this.c.token);
        form.append("upload_phase", "transfer");
        form.append("upload_session_id", session);
        form.append("start_offset", String(s));
        form.append("video_file_chunk", new Blob([buf]), "chunk");
        const j = await fbJson(await this.f(this.url(`${this.c.pageId}/videos`), { method: "POST", body: form }));
        s = Number(j.start_offset); e = Number(j.end_offset);
      }
    } finally { fs.closeSync(fd); }
    const finish: Record<string, string> = { upload_phase: "finish", upload_session_id: session, description: inp.caption };
    if (inp.title) finish.title = inp.title;
    if (when) { finish.published = "false"; finish.scheduled_publish_time = String(when); }
    await this.post(`${this.c.pageId}/videos`, finish);
    return { id: videoId, kind: "video", scheduled: !!when };
  }
}

/** Caption with hashtags and an AI disclosure line (Meta asks creators to label realistic AI content). */
export function buildCaption(caption: string, hashtags: string[], disclose: boolean): string {
  const tags = hashtags.join(" ");
  return [caption.trim(), disclose ? "🎵 Music and video made with AI." : "", tags].filter(Boolean).join("\n\n");
}

/** Good US posting times (Eastern Time) for music Reels, as local Date objects for the next few days. */
export function suggestTimesET(now = new Date(), days = 3): { label: string; iso: string }[] {
  const slots = [[12, 0], [19, 0], [21, 0]];          // lunch, evening, late evening ET
  const out: { label: string; iso: string }[] = [];
  for (let d = 0; d <= days && out.length < 6; d++) {
    for (const [h, m] of slots) {
      const t = etToUtc(now, d, h, m);
      if (t.getTime() > now.getTime() + 15 * 60_000) out.push({ label: `${t.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })} (your time) = ${h > 12 ? h - 12 : h}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"} ET`, iso: t.toISOString() });
    }
  }
  return out.slice(0, 6);
}

/** UTC Date for hh:mm in America/New_York, `dayOffset` days after `now`'s New York date (DST-aware via Intl). */
export function etToUtc(now: Date, dayOffset: number, h: number, m: number): Date {
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
  const [mo, da, yr] = fmt.format(new Date(now.getTime() + dayOffset * 86400_000)).split("/").map(Number);
  // guess with EST (-5), then correct with the real offset at that instant
  let t = Date.UTC(yr, mo - 1, da, h + 5, m);
  const off = (x: number) => {
    const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23", minute: "numeric" }).formatToParts(new Date(x));
    const hh = Number(p.find(q => q.type === "hour")?.value), mm = Number(p.find(q => q.type === "minute")?.value);
    return (hh * 60 + mm) - (h * 60 + m);
  };
  t -= off(t) * 60_000;
  return new Date(t);
}
