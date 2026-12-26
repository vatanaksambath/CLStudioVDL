// Types shared by the main process, the preload bridge and the renderer.
import type { MusicGenSettings, MusicRenderSettings } from "./music";
import type { GrowSettings } from "./grow";
import type { StudioSettings } from "./studio";
import type { DubSettings } from "./dub";

export type JobKind = "text2video" | "frames2video";
export type JobStatus = "queued" | "running" | "done" | "failed" | "cancelled";

export interface Job {
  id: string;
  project: string;        // output sub-folder, e.g. "BambooZara_S1"
  name: string;           // file name without extension, e.g. "EP01_S1"
  kind: JobKind;
  prompt: string;
  imagePath?: string;     // first frame for frames2video
  aspect?: string;        // "9:16" or "16:9"; empty = as it is set in Flow
  status: JobStatus;
  attempts: number;
  error?: string;
  outputPath?: string;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
}

export type NewJob = Pick<Job, "project" | "name" | "kind" | "prompt"> & { imagePath?: string; aspect?: string };

export interface QueueOptions {
  concurrency: number;    // prompts running in Flow at the same time
  maxAttempts: number;    // 1 = no retry
  delayMinMs: number;     // human-like pause between submissions
  delayMaxMs: number;
}

export type AiProvider = "gemini" | "claude";

export interface Settings {
  outputDir: string;
  flowUrl: string;
  selectorsUrl: string;   // remote selector map (fix Flow changes without an app update)
  queue: QueueOptions;
  clipSeconds: number;
  ai: {
    provider: AiProvider;
    geminiModel: string;
    claudeModel: string;
    hasGeminiKey: boolean;  // keys themselves never leave the main process
    hasClaudeKey: boolean;
  };
  licenseKey: string;
  music: MusicGenSettings & { hasKlingKeys: boolean; hasFalKey: boolean };
  musicRender: MusicRenderSettings;      // defaults for new music projects
  facebook: { pageId: string; graphVersion: string; discloseAi: boolean; hasToken: boolean };
  grow: GrowSettings & { hasYoutubeKey: boolean };
  studio: StudioSettings & { hasTikhubKey: boolean; hasDtkKey: boolean };
  dub: DubSettings & { hasAzureKey: boolean };
}

export type SecretName = "gemini" | "claude" | "klingAccess" | "klingSecret" | "facebook" | "fal" | "youtube" | "tikhub" | "dtk" | "studioApi" | "azure";

export interface FlowStatus {
  open: boolean;
  url: string;
  loggedIn: boolean | null;   // null = unknown (page still loading)
  promptReady: boolean;
  selectorsVersion: string;
  /** The browser that Flow opens in ("Google Chrome"); null = none that the app can use. */
  browser: string | null;
  /** What happens now. "sign_in_plain": the user signs in in a window without any line to the app and then clicks "I'm signed in". */
  step: "no_browser" | "closed" | "sign_in" | "sign_in_plain" | "loading" | "ready";
}

export interface StoryRequest {
  idea: string;               // any language (Khmer or English)
  template: string;           // id from TEMPLATES
  episodes: number;           // per request (1-10)
  startEpisode: number;
  scenesPerEpisode: number;   // usually 3
  voiceLanguage: string;      // language Zara speaks in the voiceover
  captionLanguage: string;
  characterDna?: string;      // locked character description (Character Lock)
  previousSummary?: string;   // continuity when generating the next batch
}

export interface LogLine { t: number; level: "info" | "warn" | "error"; msg: string }

/** What is wrong with a player in the window: it stopped with an error, shows no picture, or plays no sound. */
export type PlayerProblem = "error" | "no-picture" | "no-sound";
/** The app makes a small copy of a file that the window cannot play. `copy` = it is ready. */
export interface PreviewProgress { file: string; kind: "picture" | "sound"; name: string; pct: number; copy?: string; failed?: boolean }

/** AI texts without a key: a request that the user copies into a free AI chat. */
/** `busy` = there is a key, but its service is busy or the limit of the key is used up. */
export interface FreeAsk { id: number; title: string; part?: [number, number]; busy?: boolean; text: string }
/** What is wrong with a pasted answer. `again` = a message for the chat, when the chat has to write it again. */
export interface FreeSays { text: string; again?: string }
