// The Flow "map": how to find things on the Flow page. It is data only, no code.
// The app loads the newest one from its own GitHub page first (so a change of Flow can be fixed for every user without a new version of the app),
// then the copy of the last time, then the one that is built in.
import fs from "node:fs";
import path from "node:path";
import bundled from "../../../config/flow-selectors.json";

/** One way to find an element: everything that is given must be true. The names of Flow's icons are used where possible, because its words change with the language. */
export interface Rule {
  css?: string;
  icon?: string[];        // the element has one of these icons
  text?: string;          // regular expression for the words in it (without the icons); {seconds}, {name} are filled in by the app
  not?: string;           // it is not inside one of these
  enabled?: boolean;      // it can be clicked
}
export type Rules = Rule[];          // tried in order

export interface FlowMap {
  format: 2;
  version: string;
  flowUrl: string;
  pages: Record<"flow" | "signedOut" | "signIn" | "refused" | "project", string[]>;          // parts of the address
  find: Record<string, Rules>;
  grid: { box: string; any: string; video: string; image: string; working: string; failed: string; full: number };
  /** `sliderStart`: the seconds at the left end of the slider for the length, which counts from 0. */
  clip: { address: string; original: string; sliderStart: number };
  words: { slow: string; refused: string; credits: string };
  /** Milliseconds. `reload`: load the page again when nothing new was seen; `shown`: the same for a finished clip without an address; `between`: from one clip to the next. */
  times: { ready: number; upload: number; clip: number; poll: number; reload: number; shown: number; between: number };
}

export const BUNDLED = bundled as FlowMap;
export const MAP_URL = "https://raw.githubusercontent.com/vatanaksambath/CLStudioVDL/main/config/flow-selectors.json";

/** A map from the internet may only point to Google's own pages, and must have everything that the app asks for. */
export function validMap(x: unknown): x is FlowMap {
  const m = x as FlowMap;
  try {
    if (m.format !== 2 || typeof m.version !== "string" || !/^https:\/\/(flow\.google\.com|labs\.google)\//.test(m.flowUrl)) return false;
    if (!m.pages.flow.every(u => /^https:\/\/(flow\.google\.com|labs\.google)\//.test(u))) return false;
    for (const s of [m.words.slow, m.words.refused, m.words.credits, m.clip.address]) new RegExp(s);
    return Object.keys(BUNDLED.find).every(k => Array.isArray(m.find[k])) && Object.keys(BUNDLED.times).every(k => m.times[k as keyof FlowMap["times"]] > 0) && Object.keys(BUNDLED.grid).every(k => !!m.grid[k as keyof FlowMap["grid"]]);
  } catch { return false; }
}

export async function loadSelectors(remoteUrl: string, cacheDir: string, log: (m: string) => void): Promise<FlowMap> {
  const cache = path.join(cacheDir, "flow-map.json"), newer = (m: FlowMap) => m.version >= BUNDLED.version;          // versions are dates: a copy older than the app itself is of no use
  if (remoteUrl) {
    try {
      const r = await fetch(remoteUrl, { signal: AbortSignal.timeout(8000) });
      const j: unknown = r.ok ? await r.json() : null;
      if (validMap(j) && newer(j)) { fs.writeFileSync(cache, JSON.stringify(j)); return j; }
    } catch (e) { log(`No new Flow map now (${(e as Error).message}); the app uses the one it has.`); }
  }
  try {
    const j: unknown = JSON.parse(fs.readFileSync(cache, "utf8"));
    if (validMap(j) && newer(j)) return j;
  } catch { /* no copy yet */ }
  return BUNDLED;
}
