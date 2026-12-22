// Types for the AI Music Video feature (shared by main process and UI).

export type Aspect = "9:16" | "16:9" | "1:1";
export type VideoProviderId = "kling" | "veo" | "flow" | "kenburns";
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
  veoModel: string;
  clipSeconds: number;         // 5 or 10 for Kling, 4-8 for Veo
  maxScenes: number;           // unique pictures/clips (cost control)
  concurrency: number;
  lipSync: boolean;            // singing close-ups: AI marks them, Kling lip-syncs them to the song
}

export interface PostItem {
  id: string;
  project: string;
  kind: "full" | "hook" | "edit";
  video: string;
  aspect?: string;             // edits from the Video Editor carry their own shape/length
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
  outputs: { full?: string; hook?: string };
  render: MusicRenderSettings;
}

export const DEFAULT_RENDER: MusicRenderSettings = {
  aspect: "9:16", height: 1920, fps: 30,
  lyricStyle: "karaoke", lyricPosition: "lower", lyricFont: "Montserrat ExtraBold", lyricSize: 55,
  lyricColor: "#FFFFFF", highlightColor: "#FFC83C", uppercase: false,
  showTitle: true, handle: "", beatsPerCutVerse: 8, beatsPerCutChorus: 4, punchOnDownbeat: true,
  grade: "cinematic", fadeOutSec: 3, hookClip: true,
};

export const DEFAULT_GEN: MusicGenSettings = {
  imageModel: "auto", videoProvider: "kling", klingModel: "kling-v2-1", klingMode: "std",
  klingBaseUrl: "https://api-singapore.klingai.com", veoModel: "veo-3.1-fast-generate-preview",
  clipSeconds: 5, maxScenes: 24, concurrency: 2, lipSync: true,
};
