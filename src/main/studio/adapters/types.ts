// What a source adapter is. To add a new platform or service: write one object of this shape and add it to ADAPTERS in index.ts.
import type { DiscoveryMode, FeedSource, HotTopic, SourceFilters, SourcePlatform, SourceVideo, StudioSettings } from "../../../shared/studio";
import type { SecretName } from "../../../shared/types";
import type { Http } from "../http";
import type { LinkRef } from "../urls";

export interface AdapterContext {
  http: Http;                                   // rate limit + retries (../http.ts)
  studio(): StudioSettings;
  secret(n: SecretName): string | undefined;
  facebook(): { pageId: string; graphVersion: string };
  fetchImpl: typeof fetch;
  /** Service addresses; tests point them to a local fake server. */
  base(name: "youtube" | "graph" | "bilibili" | "bilibiliSearch" | "tiktokWeb" | "youtubeWeb" | "archive" | "commons" | "nasa" | "peertube"): string;
  wait(ms: number, signal?: AbortSignal): Promise<void>;
  now(): number;
}
export interface DiscoverInput { platform: SourcePlatform; mode: Exclude<DiscoveryMode, "niche">; keyword: string; limit: number; filters: SourceFilters; signal?: AbortSignal }
/** A fresh link to the video file. Links expire, so it is asked for right before the download. */
/** `ext`: the kind of file when it is not an .mp4 (".webm"). */
export interface MediaLink { url: string; more?: string[]; headers?: Record<string, string>; ext?: string }

export interface SourceAdapter {
  id: string;
  name: string;
  kind: "official" | "own-server" | "paid-service" | "public" | "feed";
  platforms: SourcePlatform[];
  /** null = can be used now; text = what is missing, in plain words. */
  missing(c: AdapterContext, p?: SourcePlatform): string | null;
  modes(p: SourcePlatform): DiscoverInput["mode"][];
  /** "Test" button: one small request that costs nothing. Answers with a short sentence. */
  check?(c: AdapterContext): Promise<string>;
  discover?(q: DiscoverInput, c: AdapterContext): Promise<SourceVideo[]>;
  byLink?(ref: LinkRef, c: AdapterContext, signal?: AbortSignal): Promise<SourceVideo>;
  topics?(p: SourcePlatform, region: string, c: AdapterContext, signal?: AbortSignal): Promise<HotTopic[]>;
  topicPlatforms?: SourcePlatform[];
  /**
   * `own` = the user's own video: the clean original may be used. For everybody else's video, only the file the platform
   * itself offers for download (with its mark) is returned; null when there is none, so the user asks the owner for the file.
   */
  /** The platforms whose video files `media` can give. Not set = all of its platforms. */
  files?: SourcePlatform[];
  media?(v: SourceVideo, own: boolean, c: AdapterContext, signal?: AbortSignal): Promise<MediaLink | null>;
}
export type { FeedSource };
