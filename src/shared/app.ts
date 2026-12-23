// Where the app is published. Releases (portable Windows app + notes) and the user guide live on GitHub.
export const REPO = "vatanaksambath/CLStudioVDL";
export const RELEASES_URL = `https://github.com/${REPO}/releases`;
export const LATEST_API = `https://api.github.com/repos/${REPO}/releases/latest`;
export const GUIDE_URL = `https://github.com/${REPO}/blob/main/docs/USER_GUIDE.md`;
export const releaseUrl = (version: string) => `${RELEASES_URL}/tag/v${version}`;

/** true when version a is newer than b ("1.2.0" > "1.1.9"); pre-release text after "-" is ignored. */
export function newer(a: string, b: string): boolean {
  const n = (v: string) => v.replace(/^v/, "").split("-")[0].split(".").map(x => Number(x) || 0);
  const x = n(a), y = n(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0); }
  return false;
}
