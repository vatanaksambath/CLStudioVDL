// Repurpose Studio: source videos and their rights, download / clip jobs, clip plans, export presets.
// SourceVideo, StudioJob and StudioClip use snake_case names because they are also the JSON of the local REST API (docs/API.md).
import { LANGUAGES, type CheckItem } from "./grow";

// ------------------------------------------------------------ platforms
export type SourcePlatform = "archive" | "commons" | "nasa" | "peertube" | "douyin" | "kuaishou" | "xiaohongshu" | "bilibili" | "tiktok" | "instagram" | "facebook" | "youtube" | "upload" | "other";
/** "free": public videos with an open license. No login, and the app gets the file. The others show what is popular; their videos belong to their creators. */
export const SOURCE_PLATFORMS: { id: SourcePlatform; name: string; group: "free" | "china" | "global" | "local" }[] = [
  { id: "commons", name: "Wikimedia Commons", group: "free" }, { id: "nasa", name: "NASA", group: "free" },
  { id: "archive", name: "Internet Archive", group: "free" }, { id: "peertube", name: "PeerTube", group: "free" },
  { id: "douyin", name: "Douyin", group: "china" }, { id: "kuaishou", name: "Kuaishou", group: "china" },
  { id: "xiaohongshu", name: "Xiaohongshu", group: "china" }, { id: "bilibili", name: "Bilibili", group: "china" },
  { id: "tiktok", name: "TikTok", group: "global" }, { id: "instagram", name: "Instagram Reels", group: "global" },
  { id: "facebook", name: "Facebook Reels", group: "global" }, { id: "youtube", name: "YouTube Shorts", group: "global" },
  { id: "upload", name: "My files", group: "local" }, { id: "other", name: "Other site", group: "local" },
];
export const platformName = (id: string) => SOURCE_PLATFORMS.find(p => p.id === id)?.name ?? id;
export const isFree = (id: string) => SOURCE_PLATFORMS.find(p => p.id === id)?.group === "free";
/** Searched together as "Public videos": the sites (or collections) where somebody checks the rights. */
export const CHECKED_SITES: SourcePlatform[] = ["commons", "nasa", "archive"];
export const isChinese = (id: SourcePlatform) => SOURCE_PLATFORMS.find(p => p.id === id)?.group === "china";

// ------------------------------------------------------------ rights
/** unverified = nobody checked yet (nothing can be downloaded or edited); rejected = skipped or not allowed. */
export type RightsStatus = "unverified" | "owned" | "licensed" | "approved" | "public_domain" | "rejected";
export type ConfirmedRights = Exclude<RightsStatus, "unverified" | "rejected">;
export const RIGHTS_LABEL: Record<RightsStatus, string> = {
  unverified: "Check rights", owned: "My own video", licensed: "Licensed", approved: "Creator said yes", public_domain: "Public domain", rejected: "Skipped",
};
/** What a person confirmed about a source video, kept as the record of permission. */
export interface RightsRecord {
  status: ConfirmedRights;
  proof: string;                 // license number, link to the message with the permission, "filmed by me"…
  attribution: string;           // credit line, e.g. "Video: @name (Douyin)"
  expires_on: string | null;     // YYYY-MM-DD, when a license or permission ends
  confirmed_at: string;
}
export interface RightsInput { status: ConfirmedRights | "rejected" | "unverified"; proof?: string; attribution?: string; expires_on?: string | null; confirm?: boolean; from_license?: boolean; page_checked?: boolean }        // from_license: take the open license the site shows (`SourceVideo.license`)
export const RIGHTS_OK: RightsStatus[] = ["owned", "licensed", "approved", "public_domain"];

/** true when a person confirmed the rights and the permission has not ended. */
export function rightsOk(v: { rights_status: RightsStatus; rights: RightsRecord | null }, now = Date.now()): boolean {
  if (!RIGHTS_OK.includes(v.rights_status) || !v.rights) return false;
  return !v.rights.expires_on || now <= Date.parse(`${v.rights.expires_on}T23:59:59Z`);
}

/** An open license that allows changes and earning money, and the credit line that has to stand in the post. */
/** `by`: "site" = a library checked it; "uploader" = only the person who uploaded it says so, and people also upload copies of other people's videos. */
export interface OpenLicense { name: string; url: string; status: "licensed" | "public_domain"; credit: string; by: "site" | "uploader" }

// ------------------------------------------------------------ source videos (one shape for every platform)
export type Orientation = "portrait" | "landscape" | "square";
export const orientationOf = (w: number, h: number): Orientation => (w > h * 1.05 ? "landscape" : h > w * 1.05 ? "portrait" : "square");

/** null = the platform does not tell this number. */
export interface Engagement { views: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null }
export const NO_ENGAGEMENT: Engagement = { views: null, likes: null, comments: null, shares: null, saves: null };

export interface SourceVideo {
  id: string;                    // "<platform>_<video_id>", called source_id in the API
  platform: SourcePlatform;
  video_id: string;
  source_url: string;            // the page where people watch it
  media_url: string | null;      // the platform's own file link, when an adapter gives one (these links expire)
  author: { name: string; id: string | null; url: string | null };
  title: string;
  hashtags: string[];
  duration: number | null;       // seconds
  dimensions: { width: number; height: number } | null;
  orientation: Orientation | null;
  engagement: Engagement;
  region: string | null;         // country of the search or of the post, when known
  published_at: string | null;
  fetched_at: string;
  rights_status: RightsStatus;
  rights: RightsRecord | null;
  license: OpenLicense | null;   // the site says it is free to use (CC BY, CC BY-SA, CC0, public domain). A person still confirms it.
  license_hint: string | null;   // e.g. "YouTube lists it as Creative Commons (CC BY)". A person still has to check.
  thumbnail_url: string | null;
  thumbnail_file: string | null; // local copy (the app's pages load nothing from the internet)
  adapter: string;               // which source found it
  found_by: string;              // "trending", "keyword: bamboo", "link", "file"…
  file: string | null;           // the downloaded or attached video on this computer
  content_hash: string | null;   // sha256 of that file
  duplicate_of: string | null;   // id of a source with the same picture content
}

const norm = (s: string) => s.toLowerCase().replace(/^@/, "").replace(/\s+/g, " ").trim();
/** Is the author one of the user's own accounts (name, @handle, id or profile link)? */
export function isMyAccount(v: SourceVideo, accounts: string[]): boolean {
  const mine = new Set(accounts.map(a => norm(a.replace(/\/+$/, "").split("/").pop() ?? a)));
  return [v.author.name, v.author.id ?? "", v.author.url?.replace(/\/+$/, "").split("/").pop() ?? ""].some(x => x && mine.has(norm(x)));
}
/** Credit line the app suggests. */
/** The credit line for the picture: without the links, which nobody can press there. The whole line is in the text of the post. */
export const shortCredit = (s: string) => s.replace(/\s*https?:\/\/\S+/g, "").replace(/\s*\((?:www\.)?creativecommons\.org[^)]*\)/gi, "").replace(/,\s*changed\b\.?/i, "").replace(/[\s.,·|]+$/, "").trim() || s.trim();
export const defaultCredit = (v: SourceVideo) => (v.license ? v.license.credit : v.platform === "upload" ? "" : `Video: ${v.author.id && /^[\w.]+$/.test(v.author.id) && !/^\d+$/.test(v.author.id) ? `@${v.author.id}` : v.author.name} (${platformName(v.platform)})`);

export type DiscoveryMode = "trending" | "keyword" | "hashtag" | "creator" | "niche";
export interface SourceFilters {
  min_views?: number; min_likes?: number;
  min_duration?: number; max_duration?: number;      // seconds
  region?: string;                                   // ISO country, e.g. "US"
  since_days?: number;                               // recency
  orientation?: Orientation;
  cc_only?: boolean;                                 // only videos the platform lists as Creative Commons
}
export interface TrendQuery extends SourceFilters { platform: SourcePlatform | "all" | "free"; mode: DiscoveryMode; keyword?: string; limit?: number }
export interface HotTopic { platform: SourcePlatform; topic: string; rank: number; heat: number | null; url: string | null }
export interface DiscoveryResult {
  items: SourceVideo[];
  added: number; updated: number; filtered: number;
  notes: { platform: SourcePlatform; adapter: string; code: string; message: string }[];   // sources that could not answer, in plain words
}
export interface QueueQuery extends SourceFilters { platform?: string; rights_status?: RightsStatus | "ready" | ""; q?: string; has_file?: boolean; page?: number; per_page?: number; sort?: "new" | "views" | "likes" | "published" }
export interface QueuePage { items: SourceVideo[]; page: number; per_page: number; total: number; pages: number; counts: Record<RightsStatus, number> }

/** Saved search that runs by itself while the app is open. */
export interface Watch {
  id: string;
  name: string;
  platforms: SourcePlatform[];
  mode: DiscoveryMode;
  keyword: string;               // keyword, #hashtag, creator link or niche (empty for trending)
  filters: SourceFilters;
  limit: number;                 // videos per platform and run
  schedule: string;              // "every 6h" or a 5-field cron line, e.g. "0 9 * * 1-5"
  enabled: boolean;
  created_at: string;
  last_run: string | null;
  next_run: string | null;
  last_result: string | null;    // "12 new, 3 known"
  last_error: string | null;
  failures: number;              // in a row; the watch pauses itself after 5
}

// ------------------------------------------------------------ clips
export type ClipPreset = "all_9_16" | "tiktok_9_16" | "instagram_reels_9_16" | "facebook_reels_9_16";
export interface PresetSpec { id: ClipPreset; name: string; short: string; fps: number; crf: number; maxKbps: number; audioKbps: number; minSec: number; maxSec: number; safe: SafeZone }
/** Pixels of a 1080x1920 frame that the app's buttons and text cover. Approximate: platforms change them without notice. */
export interface SafeZone { top: number; right: number; bottom: number; left: number }
const META_SAFE: SafeZone = { top: 270, right: 65, bottom: 672, left: 65 };       // Meta's ad guide for Reels: 14% top, 35% bottom, 6% sides
export const PRESETS: PresetSpec[] = [
  { id: "all_9_16", name: "One file for TikTok, Instagram and Facebook", short: "all", fps: 30, crf: 19, maxKbps: 10000, audioKbps: 160, minSec: 3, maxSec: 90, safe: { top: 270, right: 140, bottom: 672, left: 65 } },
  { id: "tiktok_9_16", name: "TikTok", short: "tiktok", fps: 30, crf: 18, maxKbps: 12000, audioKbps: 192, minSec: 3, maxSec: 600, safe: { top: 160, right: 140, bottom: 370, left: 60 } },
  { id: "instagram_reels_9_16", name: "Instagram Reels", short: "instagram", fps: 30, crf: 19, maxKbps: 10000, audioKbps: 128, minSec: 3, maxSec: 180, safe: META_SAFE },
  { id: "facebook_reels_9_16", name: "Facebook Reels", short: "facebook", fps: 30, crf: 19, maxKbps: 10000, audioKbps: 160, minSec: 3, maxSec: 90, safe: META_SAFE },
];
export const presetSpec = (id: string): PresetSpec => PRESETS.find(p => p.id === id) ?? PRESETS[0];
/** Loudness target of every export (LUFS, true peak dB): what the short-video apps play at. */
export const LOUDNESS = { lufs: -14, peak: -1.5 };

/** track = follow the person; split = two views, one above the other; safe-pad = whole picture kept clear of the app's buttons. */
export type ClipLayout = "track" | "center" | "blur" | "split" | "safe-pad" | "fill";
export const LAYOUTS: { id: ClipLayout | "auto"; name: string; hint: string }[] = [
  { id: "auto", name: "Automatic", hint: "The app looks at the picture and picks the best one." },
  { id: "track", name: "Follow the person", hint: "Crops to portrait and follows the face or the movement." },
  { id: "center", name: "Middle crop", hint: "Crops the middle of the picture." },
  { id: "blur", name: "Blurred background", hint: "Shows the whole picture over a blurred copy." },
  { id: "split", name: "Split screen", hint: "Two views, one above the other: two speakers, or wide view + close-up." },
  { id: "safe-pad", name: "Keep clear of buttons", hint: "For portrait videos: the whole picture stays above the app's buttons and text." },
  { id: "fill", name: "Full screen", hint: "Fills the screen as it is (portrait videos)." },
];

export type StudioTemplate = "light" | "commentary" | "remix";
export const TEMPLATES_INFO: { id: StudioTemplate; name: string; hint: string }[] = [
  { id: "light", name: "Light cut", hint: "Best moments, portrait, captions. For your own videos." },
  { id: "commentary", name: "Commentary", hint: "Your voice (or an AI voice) explains the video. Adds real value to licensed clips." },
  { id: "remix", name: "Full remix", hint: "Fast cuts, hook card, voice, new music and extra shots." },
];

export type CaptionLook = "bold-pop" | "clean" | "boxed" | "karaoke-yellow";
export interface PipOptions { file: string; corner: "tl" | "tr" | "bl" | "br"; size: number; sound: boolean }   // size: % of the width
export interface RepurposeOptions {
  count: number;                 // clips per video, 1-10
  length: 15 | 30 | 60 | "smart";
  min_sec: number; max_sec: number;                 // range for "smart"
  presets: ClipPreset[];
  template: StudioTemplate;
  layout: ClipLayout | "auto";
  language: string;              // language of captions, hook and voice, e.g. "km"; "" = as in the video
  captions: boolean;
  caption_look: CaptionLook;
  hook: "none" | "text" | "card";
  outro: string;                 // text of the end card; empty = none
  zoom: boolean;
  tighten: boolean;              // cut long silences
  narration: "none" | "ai" | "own";
  narration_file: string | null; // own recording used for the first clip (each clip can have its own)
  voice: string;                 // AI voice name
  source_volume: number;         // 0-1, the video's own sound
  music: string | null; music_volume: number;
  broll: string[];
  pip: PipOptions | null;
  credit: boolean;               // write the credit line on the video
}
export const DEFAULT_REPURPOSE: RepurposeOptions = {
  count: 3, length: "smart", min_sec: 15, max_sec: 45, presets: ["all_9_16"], template: "light", layout: "auto", language: "", captions: true, caption_look: "bold-pop",
  hook: "text", outro: "", zoom: true, tighten: false, narration: "none", narration_file: null, voice: "Kore", source_volume: 1, music: null, music_volume: 0.25, broll: [], pip: null, credit: true,
};
/** What each template switches on. The user can change every setting after choosing one. */
export const TEMPLATE_SETTINGS: Record<StudioTemplate, Partial<RepurposeOptions>> = {
  light: { hook: "text", tighten: false, zoom: true, narration: "none", source_volume: 1 },
  commentary: { hook: "text", tighten: false, zoom: true, narration: "ai", source_volume: 0.2 },
  remix: { hook: "card", tighten: true, zoom: true, narration: "ai", source_volume: 0.1, outro: "Follow for more" },
};
const clampN = (x: unknown, lo: number, hi: number, d: number) => { const n = Number(x); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
/** Fills gaps with the template's settings and keeps every value in range (used for the UI and for API requests). */
export function cleanOptions(o: Partial<RepurposeOptions> & { preset?: string } = {}): RepurposeOptions {
  const template: StudioTemplate = TEMPLATES_INFO.some(t => t.id === o.template) ? o.template! : "light";
  const r = { ...DEFAULT_REPURPOSE, ...TEMPLATE_SETTINGS[template], ...o, template };
  const known = (Array.isArray(r.presets) ? r.presets : []).filter((p, i, a) => PRESETS.some(x => x.id === p) && a.indexOf(p) === i);
  const one = PRESETS.find(p => p.id === o.preset)?.id;
  const min = clampN(r.min_sec, 5, 90, 15);
  return {
    count: Math.round(clampN(r.count, 1, 10, 3)),
    length: ([15, 30, 60] as unknown[]).includes(Number(r.length)) ? (Number(r.length) as 15 | 30 | 60) : "smart",
    min_sec: min, max_sec: Math.max(min, clampN(r.max_sec, 5, 180, 45)),
    presets: one && !o.presets ? [one] : known.length ? known : ["all_9_16"],
    template, layout: LAYOUTS.some(l => l.id === r.layout) ? r.layout : "auto",
    language: String(r.language ?? "").slice(0, 8), captions: !!r.captions,
    caption_look: (["bold-pop", "clean", "boxed", "karaoke-yellow"] as CaptionLook[]).includes(r.caption_look) ? r.caption_look : "bold-pop",
    hook: (["none", "text", "card"] as const).includes(r.hook) ? r.hook : "text", outro: String(r.outro ?? "").slice(0, 80), zoom: !!r.zoom, tighten: !!r.tighten,
    narration: (["none", "ai", "own"] as const).includes(r.narration) ? r.narration : "none", narration_file: r.narration_file || null, voice: String(r.voice || "Kore").slice(0, 40),
    source_volume: clampN(r.source_volume, 0, 1, 1), music: r.music || null, music_volume: clampN(r.music_volume, 0, 1, 0.25),
    broll: (Array.isArray(r.broll) ? r.broll : []).map(String).slice(0, 20),
    pip: r.pip?.file ? { file: String(r.pip.file), corner: (["tl", "tr", "bl", "br"] as const).includes(r.pip.corner) ? r.pip.corner : "tr", size: clampN(r.pip.size, 15, 45, 30), sound: !!r.pip.sound } : null,
    credit: r.credit !== false,
  };
}

/** Languages for captions, hooks and voice. "" = as in the video. */
export const CLIP_LANGUAGES: { code: string; name: string }[] = [
  { code: "", name: "Same as the video" }, { code: "en", name: "English" }, { code: "km", name: "Khmer" }, { code: "zh", name: "Chinese (Simplified)" },
  ...LANGUAGES.filter(l => l.code !== "km").map(l => ({ code: l.code, name: l.name })),
];
/** Voices of Gemini's text-to-speech (names and descriptions as Google lists them). */
export const VOICES: { id: string; name: string }[] = [
  { id: "Kore", name: "Kore (firm)" }, { id: "Aoede", name: "Aoede (breezy)" }, { id: "Leda", name: "Leda (youthful)" }, { id: "Zephyr", name: "Zephyr (bright)" }, { id: "Sulafat", name: "Sulafat (warm)" },
  { id: "Puck", name: "Puck (upbeat)" }, { id: "Charon", name: "Charon (informative)" }, { id: "Fenrir", name: "Fenrir (excitable)" }, { id: "Orus", name: "Orus (firm)" }, { id: "Achird", name: "Achird (friendly)" },
];

export interface TimedText { start: number; end: number; text: string }      // seconds from the start of the clip
export interface ClipDisclosure { ai_voice: boolean; ai_edited: boolean; paid_partnership: boolean }
export interface ClipOutput { preset: ClipPreset; file: string; url: string; size_mb: number }
export interface StudioClip {
  clip_id: string;
  status: "planned" | "rendering" | "ready" | "failed";
  progress_pct: number;
  output_url: string | null;     // first output, e.g. "/api/files/clip_001_a.mp4"
  outputs: ClipOutput[];
  duration_sec: number;
  aspect_ratio: "9:16";
  resolution: "1080x1920";
  start_sec: number; end_sec: number;
  hook_title: string;
  caption_draft: string;
  hashtags: string[];
  layout: ClipLayout;
  layout_reason: string;
  focus: number | null;          // crop position 0-1 set by the user; null = automatic
  captions: TimedText[];
  narration_text: string;
  narration_file: string | null;
  attribution: string;
  disclosure: ClipDisclosure;
  reviewed: boolean;             // a person watched it and ticked the checklist
  needs_render: boolean;         // changed after the last render: the files still show the old version
  checks: CheckItem[];
  loudness_lufs: number | null;
  thumbnail_file: string | null;
  error: string | null;
}
/** The whole text to paste into the post: caption, credit, honest notes about AI and ads, hashtags. */
export function postText(c: Pick<StudioClip, "caption_draft" | "attribution" | "hashtags" | "disclosure">): string {
  const d = c.disclosure, credit = c.attribution.trim();
  const notes = [credit && !c.caption_draft.includes(credit) ? `🎥 ${credit}` : "", d.ai_voice && d.ai_edited ? "🤖 Made with AI: voice and pictures" : d.ai_voice ? "🤖 Voice made with AI" : d.ai_edited ? "🤖 Contains pictures made with AI" : "", d.paid_partnership ? "💼 Paid partnership" : ""].filter(Boolean);
  return [c.caption_draft.trim(), notes.join("\n"), c.hashtags.join(" ")].filter(Boolean).join("\n\n");
}
/** What the user may change on a finished clip before the export. Post text and ticks are saved at once; the rest needs a new render. */
export type ClipPatch = Partial<Pick<StudioClip, "start_sec" | "end_sec" | "hook_title" | "caption_draft" | "hashtags" | "focus" | "captions" | "narration_text" | "narration_file" | "attribution" | "disclosure" | "reviewed">> & { layout?: ClipLayout | "auto" };

/** What the window needs to trim and reframe a clip. */
export interface ClipSource {
  file: string;
  duration: number; width: number; height: number; fps: number; sound: boolean;
  picture: { x: number; y: number; w: number; h: number };     // the part without black bars
  crop: number;                  // width of a 9:16 window as a part of the picture's width; 1 = nothing to move
  max_sec: number;               // longest clip the chosen platforms take
  voice_sec: number;             // time a voice-over has in this clip
}

// ------------------------------------------------------------ jobs
export type StudioJobType = "download" | "batch_download" | "download_and_repurpose" | "batch_download_and_repurpose" | "repurpose";
export type StudioJobStatus = "queued" | "processing" | "completed" | "partial" | "failed" | "cancelled";
/** skipped = not started, because the rights are not confirmed. */
export type StudioItemStatus = "queued" | "downloading" | "repurposing" | "completed" | "failed" | "cancelled" | "skipped";
export interface StudioErrorInfo { code: string; message: string; hint?: string; retryable: boolean; retry_after?: number }
export interface StudioJobItem {
  item_id: string;
  source_id: string;
  platform: SourcePlatform;
  title: string;
  status: StudioItemStatus;
  stage: string;                 // "waiting", "fetching_stream", "rendering_clips", "ready_to_export"…
  progress_pct: number;
  attempts: number;
  source_file: string | null;    // inside the Studio folder: "storage/douyin/2026-12-23/7412….mp4"
  metadata_file: string | null;
  clips: StudioClip[];
  notes: string[];               // e.g. "The video is short: 2 clips fit, not 5."
  error: StudioErrorInfo | null;
}
export interface StudioJobSummary { total: number; queued: number; downloading: number; repurposing: number; completed: number; failed: number; cancelled: number; skipped: number }
export interface StudioJob {
  job_id: string;
  type: StudioJobType;
  status: StudioJobStatus;
  created_at: string;
  updated_at: string;
  summary: StudioJobSummary;
  items: StudioJobItem[];
  concurrency: number;
  options: RepurposeOptions | null;   // null = download only
}
export function summarize(items: StudioJobItem[]): StudioJobSummary {
  const s: StudioJobSummary = { total: items.length, queued: 0, downloading: 0, repurposing: 0, completed: 0, failed: 0, cancelled: 0, skipped: 0 };
  for (const i of items) s[i.status]++;
  return s;
}
export function jobStatus(items: StudioJobItem[]): StudioJobStatus {
  const s = summarize(items);
  if (s.downloading || s.repurposing) return "processing";
  if (s.queued) return s.queued + s.skipped === s.total ? "queued" : "processing";
  if (s.completed + s.skipped === s.total && s.completed) return "completed";
  if (s.completed) return "partial";
  return s.failed || !s.cancelled ? "failed" : "cancelled";
}

// ------------------------------------------------------------ settings
export interface FeedSource { name: string; url: string }
export interface StudioSettings {
  disabled: SourcePlatform[];    // platforms switched off
  prefer: string[];              // adapter ids to try first, e.g. ["tikhub"]; empty = free and official sources first
  tikhubBase: string;
  dtkBase: string;               // your own Douyin_TikTok_Download_API server; empty = not used
  instagramUserId: string;       // Instagram professional account id (hashtag search with the Facebook token)
  feeds: FeedSource[];           // JSON feeds of licensed libraries
  downloadsAtOnce: number;       // 1-6
  apiEnabled: boolean; apiPort: number;
  ttsModel: string;              // "auto" = newest Gemini voice model of the key
  handle: string;                // your page name, written into the files as artist
  accounts: string[];            // names of your own accounts: only their videos can be marked "My own video"
  last: Partial<RepurposeOptions>;
}
export const DEFAULT_STUDIO: StudioSettings = {
  disabled: [], prefer: [], tikhubBase: "https://api.tikhub.io", dtkBase: "", instagramUserId: "", feeds: [], downloadsAtOnce: 3,
  apiEnabled: false, apiPort: 8765, ttsModel: "auto", handle: "", accounts: [], last: {},
};
