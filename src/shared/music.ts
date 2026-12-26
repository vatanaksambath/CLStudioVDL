// Types for the AI Music Video feature (shared by main process and UI).
import type { SongLicense } from "./grow";

export type Aspect = "9:16" | "16:9" | "1:1";
export type VideoProviderId = "kling" | "veo" | "flow" | "kenburns";
/** Who moves the mouth to the song: Kling (only clips Kling made), fal.ai Sync lipsync (any clip: Flow, Veo, your own). */
export type LipSyncProviderId = "auto" | "kling" | "fal";
export type LyricStyle = "karaoke" | "bold-center" | "minimal" | "lyric-card";
export type LyricPosition = "lower" | "center" | "upper";
export type SongSection = "intro" | "verse" | "pre-chorus" | "chorus" | "bridge" | "outro" | "instrumental";

export interface SongPlan {
  title: string;
  concept: string;
  genre: string;
  sunoStyle: string;          // paste into Suno "Style of Music"
  sunoExclude: string;        // paste into Suno "Exclude styles"
  lyrics: string;             // full lyrics with [Section] tags, paste into Suno "Lyrics"
  targetMinutes: number;
  character: { name: string; dna: string };
  visualConcept: string;      // look of the whole video (setting, palette, era)
  caption: string;            // Facebook / Reels caption (US English)
  hashtags: string[];
  youtubeTitle: string;
  youtubeDescription: string;
}

export interface Beat { t: number; strength: number }
export interface AudioAnalysis {
  duration: number;
  bpm: number;
  beats: number[];            // seconds
  downbeats: number[];        // first beat of each bar (4/4)
  energy: number[];           // per beat, 0..1
}

export interface LyricLine { start: number; end: number; text: string; section: SongSection }

export type AssetStatus = "todo" | "working" | "done" | "failed";

/** Picture, clip and lip-sync of one scene for one video shape. */
export interface SceneMedia {
  image?: string; imageStatus: AssetStatus; imageError?: string;
  clip?: string; clipStatus: AssetStatus; clipError?: string;
  klingVideoId?: string;
  lipsync?: string; lipsyncStatus?: AssetStatus; lipsyncError?: string;
}

export interface Scene {
  id: number;
  section: SongSection;
  start: number; end: number;  // part of the song this scene covers
  lyric: string;               // lyrics sung in that part (context for the prompt)
  camera: string;
  imagePrompt: string;
  motionPrompt: string;
  image?: string; imageStatus: AssetStatus; imageError?: string;
  clip?: string; clipStatus: AssetStatus; clipError?: string;
  sing?: boolean;              // close-up where the character sings this part to camera (lip-synced)
  imageOf?: number;            // re-uses the picture of this scene (long singing parts split into clip-sized pieces)
  klingVideoId?: string;       // id of the clip at Kling (needed for lip-sync)
  lipsync?: string; lipsyncStatus?: AssetStatus; lipsyncError?: string;
  alt?: SceneMedia;            // the same scene re-made for the second video shape (e.g. 16:9 for YouTube)
}

export interface Shot { start: number; end: number; scene: number; offset: number; punch: boolean }

export interface MusicRenderSettings {
  aspect: Aspect;
  height: number;              // 1920 for 9:16 1080p, 1080 for 16:9
  fps: number;
  lyricStyle: LyricStyle;
  lyricPosition: LyricPosition;
  lyricFont: string;
  lyricSize: number;           // % of video height x10 (e.g. 55 = 5.5%)
  lyricColor: string;          // #RRGGBB
  highlightColor: string;
  uppercase: boolean;
  showTitle: boolean;          // song title for the first seconds
  handle: string;              // e.g. "@BambooZara" watermark, empty = none
  beatsPerCutVerse: number;    // cut every N beats in calm parts
  beatsPerCutChorus: number;   // faster cuts in the chorus
  punchOnDownbeat: boolean;    // little flash/zoom on chorus downbeats
  grade: "none" | "warm" | "cinematic" | "vivid";
  fadeOutSec: number;
  hookClip: boolean;           // also export a 30-60 s chorus clip for Reels
}

export interface MusicGenSettings {
  imageModel: string;          // "auto" = newest Gemini image model
  videoProvider: VideoProviderId;
  klingModel: string;
  klingMode: "std" | "pro";
  klingBaseUrl: string;
  veoModel: string;            // Google's paid video model on the Gemini API (Omni; it was Veo before)
  clipSeconds: number;         // 5 or 10 for Kling, 3-15 for Gemini Omni
  maxScenes: number;           // unique pictures/clips (cost control)
  concurrency: number;
  lipSync: boolean;            // singing close-ups: AI marks them, then they are lip-synced to the song
  lipSyncProvider: LipSyncProviderId;
  falModel: string;            // fal.ai lip-sync model (any clip)
  formats: Aspect[];           // shapes made for new projects: first = main video; a second = extra video, same song
}

export const NANO_BANANA_PRO = "gemini-3-pro-image", OMNI = "gemini-omni-1.2-flash";
export const IMAGE_MODELS: [string, string][] = [
  [NANO_BANANA_PRO, "Nano Banana Pro"],
  ["gemini-nano-banana-3", "Nano Banana 3, the newest"],
  ["gemini-nano-banana-2.1", "Nano Banana 2.1, fast"],
  ["gemini-3.1-flash-lite-image", "Nano Banana 2 Lite, lowest cost"],
  ["auto", "Newest fast one (auto)"],
];
/** Google switched these off in 2026: settings from older versions of the app get the model that took their place. */
export function currentModels<T extends Pick<MusicGenSettings, "imageModel" | "veoModel">>(m: T): T {
  return { ...m, imageModel: (m.imageModel ?? "").trim().replace(/^(gemini-[\d.]+-(?:pro|flash)-image)-preview$/, "$1") || NANO_BANANA_PRO, veoModel: /^\s*(veo-|$)/.test(m.veoModel ?? "") ? OMNI : m.veoModel.trim() };
}

export interface PostItem {
  byHand?: boolean;       // the user posted it on the website
  id: string;
  project: string;
  kind: "full" | "hook" | "edit";
  from?: "editor" | "short" | "repurpose" | "dub";   // for kind "edit": made in the Video Editor, cut by Grow → Auto Shorts, a Repurpose clip, or a dubbed video
  video: string;
  source?: string;             // for a Short cut from a video file (not from a music project) and for a dubbed video: that file
  aspect?: string;             // shape of this video (edits and second-shape music videos carry their own)
  duration?: number;
  title: string;
  caption: string;
  status: "pending" | "posting" | "posted" | "rejected" | "failed";
  scheduledAt?: string;        // ISO time; empty = post now
  postId?: string;
  error?: string;
  createdAt: number;
}

export interface MusicProject {
  id: string;                  // folder name
  dir: string;
  createdAt: number;
  idea: string;
  song?: SongPlan;
  audio?: string;              // copied into the project folder
  vocals?: string;             // optional vocals-only stem (from Suno "Get Stems"): better lip-sync
  analysis?: AudioAnalysis;
  lyrics?: LyricLine[];
  scenes: Scene[];
  shots: Shot[];
  characterRefs: string[];     // reference pictures for the same character
  outputs: { full?: string; hook?: string; alt?: string };
  render: MusicRenderSettings;
  formats?: Aspect[];          // [main] or [main, second]; missing = [render.aspect]
  license?: SongLicense;       // where the song came from and which plan (monetization proof)
  brandId?: string;            // brand kit used for this project
}

/** The shapes of a project: index 0 = main video (render.aspect), index 1 = optional second video. */
export function projectFormats(p: Pick<MusicProject, "formats" | "render">): Aspect[] {
  const f = (p.formats?.length ? p.formats : [p.render.aspect]).filter((a, i, all) => all.indexOf(a) === i).slice(0, 2);
  return f[0] === p.render.aspect ? f : [p.render.aspect, ...f.filter(a => a !== p.render.aspect)].slice(0, 2);
}

export const FORMAT_LABEL: Record<Aspect, string> = { "9:16": "Portrait 9:16 (TikTok, Reels, Shorts)", "16:9": "Landscape 16:9 (YouTube)", "1:1": "Square 1:1" };

export const DEFAULT_RENDER: MusicRenderSettings = {
  aspect: "9:16", height: 1920, fps: 30,
  lyricStyle: "karaoke", lyricPosition: "lower", lyricFont: "Montserrat ExtraBold", lyricSize: 55,
  lyricColor: "#FFFFFF", highlightColor: "#FFC83C", uppercase: false,
  showTitle: true, handle: "", beatsPerCutVerse: 8, beatsPerCutChorus: 4, punchOnDownbeat: true,
  grade: "cinematic", fadeOutSec: 3, hookClip: true,
};

export const DEFAULT_GEN: MusicGenSettings = {
  imageModel: NANO_BANANA_PRO, videoProvider: "flow", klingModel: "kling-v2-1", klingMode: "std",
  klingBaseUrl: "https://api-singapore.klingai.com", veoModel: OMNI,
  clipSeconds: 8, maxScenes: 24, concurrency: 2, lipSync: true,
  lipSyncProvider: "auto", falModel: "fal-ai/sync-lipsync/v2", formats: ["9:16", "16:9"],
};
