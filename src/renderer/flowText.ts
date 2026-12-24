import type { FlowStatus } from "../shared/types";
import { words } from "./i18n";

/** What the user can do now, for the page Flow account and the setup guide. */
export function flowSays(s: FlowStatus): string {
  const b = s.browser ?? "Chrome";
  switch (s.step) {
    case "no_browser": return words("Flow opens in Google Chrome, but there is no Chrome on this PC. Install it from google.com/chrome (free), then click Open Google Flow.");
    case "closed": return `Click Open Google Flow. It opens in a window of your own browser (${b}).`;
    case "sign_in": return `Go to the ${b} window that opened. Click “Create with Google Flow”, then sign in with your Google account. This page tells you when it worked.`;
    case "sign_in_plain": return `Google did not accept the first window, so a new ${b} window opened. Sign in there. When you see Google Flow, come back and click “I'm signed in”.`;
    case "loading": return "Flow is loading…";
    default: return s.promptReady ? "You are signed in. The new clips go into the project that is open in Flow." : "You are signed in. When you start a clip, the app opens a new project in Flow by itself.";
  }
}
