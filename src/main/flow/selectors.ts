// The Flow "map": how to find things on the Flow page.
// Loaded from a remote URL first (so we can fix Flow UI changes for every user in minutes),
// then a cached copy, then the copy bundled with the app.
import fs from "node:fs";
import path from "node:path";
import bundled from "../../../config/flow-selectors.json";

export interface ElementSpec {
  css?: string[];         // CSS selectors, tried in order
  text?: string[];        // visible text contains (case-insensitive)
  ariaLabel?: string[];   // aria-label / title contains (case-insensitive)
  urlIncludes?: string[];
  nearPrompt?: boolean;   // prefer the match closest to the prompt box
}

export interface FlowSelectors {
  version: string;
  flowUrl: string;
  promptInput: ElementSpec;
  submitButton: ElementSpec;
  newProjectButton: ElementSpec;
  frameUploadInput: ElementSpec;
  modeMenu: ElementSpec;
  loggedOutMarker: ElementSpec;
  errorMarker: ElementSpec;
  video: ElementSpec;
  aspectButton?: ElementSpec;     // opens Flow's shape choice (optional: best effort)
  aspectLandscape?: ElementSpec;
  aspectPortrait?: ElementSpec;
  timeouts: { readyMs: number; generationMs: number; pollMs: number };
}

export const BUNDLED: FlowSelectors = bundled as FlowSelectors;

function valid(x: unknown): x is FlowSelectors {
  const s = x as FlowSelectors;
  return !!s && typeof s.version === "string" && !!s.promptInput && !!s.submitButton && !!s.timeouts;
}

export async function loadSelectors(remoteUrl: string, cacheDir: string, log: (m: string) => void): Promise<FlowSelectors> {
  const cache = path.join(cacheDir, "flow-selectors.cache.json");
  if (remoteUrl) {
    try {
      const r = await fetch(remoteUrl, { signal: AbortSignal.timeout(8000) });
      const j = await r.json();
      if (r.ok && valid(j)) {
        fs.writeFileSync(cache, JSON.stringify(j, null, 2));
        log(`Flow map updated from server (version ${j.version})`);
        return { ...BUNDLED, ...j };
      }
    } catch (e) { log(`Flow map server not reachable, using saved copy (${(e as Error).message})`); }
  }
  try {
    const j = JSON.parse(fs.readFileSync(cache, "utf8"));
    if (valid(j)) return { ...BUNDLED, ...j };
  } catch { /* no cache yet */ }
  return BUNDLED;
}
