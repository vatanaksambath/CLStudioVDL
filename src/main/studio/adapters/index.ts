// The list of source adapters, and the rule "try the next one when a source cannot answer".
import type { DiscoveryResult, SourcePlatform } from "../../../shared/studio";
import { platformName } from "../../../shared/studio";
import { StudioError, errorInfo } from "../http";
import { bilibili, direct, feed, oembed } from "./public";
import { dtk } from "./dtk";
import { meta } from "./meta";
import { archive, commons, nasa, peertube } from "./open";
import { tikhub } from "./tikhub";
import { youtube } from "./youtube";
import type { AdapterContext, DiscoverInput, SourceAdapter } from "./types";

/** Official and free sources first, then the paid service (only with the user's key). Link previews are last: they know only title and author. */
export const ADAPTERS: SourceAdapter[] = [archive, commons, nasa, peertube, youtube, meta, dtk, bilibili, tikhub, oembed, feed, direct];

export type Need = "discover" | "byLink" | "topics" | "media";
export type Note = DiscoveryResult["notes"][number];

function supports(a: SourceAdapter, p: SourcePlatform, need: Need, mode?: DiscoverInput["mode"]): boolean {
  if (!a[need]) return false;
  if (need === "topics") return !!a.topicPlatforms?.includes(p);
  if (need === "media" && a.files) return a.files.includes(p);
  return a.platforms.includes(p) && (need !== "discover" || !mode || a.modes(p).includes(mode));
}
/** Adapters that can do the job, best first: the user's order, then the order above. */
export function candidates(c: AdapterContext, p: SourcePlatform, need: Need, mode?: DiscoverInput["mode"], list = ADAPTERS): SourceAdapter[] {
  const prefer = c.studio().prefer, rank = (a: SourceAdapter) => { const i = prefer.indexOf(a.id); return i < 0 ? 100 + list.indexOf(a) : i; };
  return list.filter(a => supports(a, p, need, mode)).sort((a, b) => rank(a) - rank(b));
}

/** Can the app get video files of this platform right now? */
export const givesFiles = (c: AdapterContext, p: SourcePlatform, list = ADAPTERS): SourceAdapter | null => candidates(c, p, "media", undefined, list).find(a => !a.missing(c, p)) ?? null;
export const noFile = (p: SourcePlatform) => new StudioError("no_media_link", `${platformName(p)} gives no file for this video.`, { retryable: false, hint: "Get the original file (your own video: from your phone or the platform's creator page; licensed: from the owner), then use \"Attach file\"." });

/** Runs `fn` with each ready adapter until one answers. Says what went wrong, and what the user can connect when nothing is ready. */
export async function firstThatWorks<T>(c: AdapterContext, p: SourcePlatform, need: Need, mode: DiscoverInput["mode"] | undefined, fn: (a: SourceAdapter) => Promise<T | null>, notes: Note[] = [], list = ADAPTERS): Promise<{ value: T; adapter: SourceAdapter }> {
  if (c.studio().disabled.includes(p)) throw new StudioError("not_ready", `${platformName(p)} is switched off in Repurpose → Sources.`);
  const all = candidates(c, p, need, mode, list), missing: string[] = [];
  let last: StudioError | null = null;
  for (const a of all) {
    const m = a.missing(c, p);
    if (m) { missing.push(m); continue; }
    try {
      const value = await fn(a);
      if (value !== null) return { value, adapter: a };
    } catch (e) {
      const err = e instanceof StudioError ? e : new StudioError("bad_response", errorInfo(e).message);
      if (["cancelled", "download_not_allowed", "private"].includes(err.code)) throw err;      // the next source would say the same
      last = err;
      notes.push({ platform: p, adapter: a.id, code: err.code, message: err.o.hint ? `${err.message} ${err.o.hint}` : err.message });
    }
  }
  if (last) throw last;
  if (need === "media") throw noFile(p);
  const what = need === "discover" ? (mode === "trending" ? "show what is trending on" : `search by ${mode} on`) : need === "topics" ? "show hot topics of" : "read links of";
  throw new StudioError("not_ready", missing.length ? `To ${what} ${platformName(p)}, connect a source first.` : `The app cannot ${what} ${platformName(p)}.`, { retryable: false, hint: missing.length ? missing.join(" Or: ") : "Paste a video link, or add the file from your computer." });
}
export type { AdapterContext, SourceAdapter } from "./types";
