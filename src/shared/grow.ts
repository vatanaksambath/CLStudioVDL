// Types for the "Grow" features: trends & ideas, post kit (SEO, thumbnails, subtitles, shorts),
// compilations, brand kits, content calendar, analytics, monetization safety and music release export.

export interface TrendItem {
  source: "youtube" | "google" | "tiktok" | "manual";
  title: string;
  markets?: string[];       // countries where it trends (YouTube / Google), e.g. ["US","DE"]
  detail?: string;          // channel, traffic, views…
  url?: string;
  score: number;            // 0..100, higher = hotter
  tags?: string[];
}

export interface VideoIdea {
  title: string;            // working title of the video
  songTheme: string;        // what the song is about (paste into Music Video idea)
  genre: string;
  hook: string;             // first 3 seconds on screen
  why: string;              // which trend / keyword it rides
  format: "music" | "story" | "compilation";
}

export interface Chapter { t: number; title: string }

export interface PostPack {
  titles: string[];         // A/B/C title options (<= 100 characters, YouTube)
  description: string;      // YouTube description (chapters + AI line added)
  tags: string[];           // YouTube tags (<= 500 characters together)
  hashtags: string[];
  chapters: Chapter[];
  pinnedComment: string;
  facebookCaption: string;
  tiktokCaption: string;
  warnings: string[];       // limits that were fixed or need a look
  madeWith: "ai" | "template";
  localized?: LocalizedText[]; // title + description in the target markets' languages (YouTube Studio → Translations)
}
export interface LocalizedText { lang: string; name: string; title: string; description: string }

export interface BrandCharacter { name: string; dna: string; refs: string[] }
export interface BrandKit {
  id: string;
  name: string;             // e.g. "BambooZara"
  handle: string;           // watermark text, e.g. "@BambooZara"
  logo?: string;            // PNG with transparency works best
  logoPos: "tl" | "tr" | "bl" | "br";
  logoSize: number;         // % of video width (5-30)
  intro?: string;           // short clip added before every long video
  outro?: string;           // end screen clip
  characters: BrandCharacter[];
  style: string;            // look of every video (place, light, palette)
  lyricColor: string;
  highlightColor: string;
  hashtags: string[];       // always added
  createdAt: number;
}

export type Platform = "facebook" | "youtube" | "tiktok" | "instagram";
export type CalendarStatus = "idea" | "making" | "ready" | "in-review" | "scheduled" | "posted" | "skipped";
export interface CalendarItem {
  id: string;
  when: string;             // ISO time (the post time)
  platform: Platform;
  title: string;
  idea: string;             // song theme / video idea
  genre?: string;
  musicId?: string;         // music project made for it
  postId?: string;          // Review item (Facebook)
  status: CalendarStatus;
  note?: string;
}

export interface CompilationItem { file: string; title: string; duration?: number }
export interface CompilationResult { file: string; chapters: Chapter[]; seconds: number; chaptersText: string }

export interface ShortMoment { start: number; end: number; score: number; label: string }

export type SongSource = "suno" | "udio" | "own" | "other";
export type SongPlanTier = "free" | "pro" | "premier" | "other";
export interface SongLicense {
  source: SongSource;
  plan: SongPlanTier;       // Suno plan when the song was made
  madeOn?: string;          // YYYY-MM-DD
  songUrl?: string;         // link to the song page (proof)
  notes?: string;
}

export type CheckLevel = "ok" | "warn" | "fail" | "info";
export interface CheckItem { id: string; label: string; level: CheckLevel; detail: string }
export interface SafetyReport { ok: boolean; items: CheckItem[]; checkedAt: number }
/** A Repurpose video inside another video (a Video Editor project, a Short). own: null = not in the list any more, so nobody knows. */
export interface RepurposeUse { file: string; title: string; own: boolean | null; credit: string; names: string[]; rights: CheckItem }

export interface StatRow {
  platform: "youtube" | "facebook";
  id: string;
  title: string;
  url?: string;
  published: string;        // ISO
  seconds: number;          // video length
  views: number;
  likes?: number;
  comments?: number;
  avgViewSec?: number;      // average watch time (Facebook)
  watchMinutes?: number;    // total watch time (Facebook)
}
export interface ChannelStat { platform: "youtube" | "facebook"; name: string; followers: number; views?: number; videos?: number }
export interface StatsSnapshot { at: number; rows: StatRow[]; channels: ChannelStat[]; errors: string[] }
export interface Insight { label: string; detail: string }

export interface ReleaseMeta {
  artist: string;
  album?: string;           // empty = single (album = title)
  genre: string;
  language: string;
  releaseDate: string;      // YYYY-MM-DD
  explicit: boolean;
  label?: string;
  composer?: string;
}

export interface GrowSettings {
  niche: string;            // e.g. "jungle bamboo building, nature songs"
  region: string;           // main market (= markets[0]), kept for older settings files
  markets: string[];        // target countries, main market first (high-CPM markets: US, GB, DE…)
  youtubeChannelId: string;
  sunoPlan: SongPlanTier;   // default plan for new songs' license record
  artist: string;           // release export
  languages: string[];      // subtitle languages
  defaultBrand: string;     // brand kit id
  postTimes: string[];      // "HH:MM" in the main market's time zone
}

export const DEFAULT_GROW: GrowSettings = {
  niche: "", region: "US", markets: ["US", "GB", "CA", "AU", "DE"], youtubeChannelId: "", sunoPlan: "pro", artist: "", languages: ["de", "fr", "es"], defaultBrand: "",
  postTimes: ["12:00", "19:00"],
};

/** Subtitle languages. `latin` = the bundled fonts can draw it, so it can be burned into the video. */
export const LANGUAGES: { code: string; name: string; latin: boolean }[] = [
  { code: "es", name: "Spanish", latin: true }, { code: "pt", name: "Portuguese (Brazil)", latin: true },
  { code: "fr", name: "French", latin: true }, { code: "de", name: "German", latin: true },
  { code: "it", name: "Italian", latin: true }, { code: "id", name: "Indonesian", latin: true },
  { code: "nl", name: "Dutch", latin: true }, { code: "nb", name: "Norwegian", latin: true },
  { code: "sv", name: "Swedish", latin: true }, { code: "da", name: "Danish", latin: true }, { code: "fi", name: "Finnish", latin: true },
  { code: "fil", name: "Filipino (Tagalog)", latin: true }, { code: "vi", name: "Vietnamese", latin: true },
  { code: "km", name: "Khmer", latin: false }, { code: "th", name: "Thai", latin: false },
  { code: "hi", name: "Hindi", latin: false }, { code: "ar", name: "Arabic", latin: false },
  { code: "ja", name: "Japanese", latin: false }, { code: "ko", name: "Korean", latin: false },
];
