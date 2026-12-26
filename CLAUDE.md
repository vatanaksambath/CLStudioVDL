# CLStudioVDL: notes for Claude

Electron + TypeScript desktop app (AI music videos, story videos, video editor, clips from long videos, dubbing, growth tools). Users are Khmer/SEA creators; write UI text, release notes and guides in short, simple English.

## Owner's standing rule: release every update
After every finished update, publish a GitHub Release that people can download, with what changed:
1. Bump `version` in `package.json` (patch = fixes, minor = new features).
2. Add `## vX.Y.Z (YYYY-MM-DD)` at the top of `CHANGELOG.md`: "New in this version" in plain words. `node scripts/release-notes.mjs` must print it.
3. Update `docs/USER_GUIDE.md` when screens or steps change. New screenshots: `npm run test:ui` (writes `docs/screenshots/`).
4. Test: `npx tsc`, `npm test`, `npm run test:e2e`, `npm run test:ui` (Linux needs Xvfb; the UI tests start their own fake AI and platform servers and run three at a time; `npm run test:ui -- studio` runs only the Repurpose parts, `-- dub` only Dubbing; `UI_STEPS='^(00|10b) ' npm run test:ui -- ui-all` runs only the steps with these names). After `npm run dist:win`, test the packaged app: `xvfb-run -a node test/packaged.mjs` (it downloads the real speech models, about 415 MB, and dubs a video; `SPEECH=0` leaves this out).
5. Commit and push `main`. `.github/workflows/release.yml` sees the new version (no release yet), builds `CLStudioVDL-X.Y.Z-portable.exe`, `CLStudioVDL-X.Y.Z-win-x64.zip` and `CLStudioVDL-User-Guide.pdf` on Windows and `CLStudioVDL-X.Y.Z-mac.dmg` on a Mac, and publishes the release with the changelog section. Before publishing it runs the unit tests and the packaged app on Windows, on a Mac with Intel and on a Mac with an M chip; if one fails, nothing is published and the reason is in the run's annotations (`/check-runs/<job id>/annotations`). GitHub sometimes has no free Mac with an M chip ("The job was not acquired by Runner"): `gh run rerun <run id> --failed` asks again and keeps everything that passed. (Tag pushes are refused from Claude's cloud sessions; they are not needed.) Check it at https://github.com/vatanaksambath/CLStudioVDL/actions and /releases (public API, no token needed).
6. Without Actions, build locally (works on Linux, no Wine; `scripts/win-parts.mjs` gets the Windows ffmpeg and speech engine by itself):
   `npm run dist:win` and `xvfb-run -a npm run guide:pdf`, then
   `gh release create vX.Y.Z --title "CLStudioVDL X.Y.Z" --notes "$(node scripts/release-notes.mjs)" release/*.exe release/*.zip release/CLStudioVDL-User-Guide.pdf`.
7. Tell the owner the release link and what changed. If a video was made, give its caption and hashtags too.

## Build facts
- esbuild bundles everything into `dist/` (`scripts/build.mjs`). Only `ffmpeg-static` and `sherpa-onnx-node` (speech engine) are runtime dependencies; all other packages are devDependencies on purpose (smaller app).
- Mac: one `.dmg` for Apple M chips and Intel (`npm run dist:mac`, only on a Mac; `scripts/mac-parts.mjs` joins two ffmpeg builds of the Jellyfin project, because the M chip ffmpeg of `ffmpeg-static` is "nonfree" and may not be given to others). It is signed "ad hoc", not by Apple, so the first opening needs **Open Anyway**. This ffmpeg has no `rubberband`: ask `hasFilter()` before you use a filter that is not in every build.
- Keys and texts for the Mac are in `src/renderer/i18n.ts`: `cmd(e)` for ⌘ or Ctrl, `words()` for "this PC" and "Ctrl + D" in texts that do not go through `t()`.
- ffmpeg, `assets/fonts` and the speech engine are unpacked from `app.asar` (`asarUnpack`) because they cannot be read inside it.
- Put file paths into ffmpeg filters only with `filterPath()` (`src/main/music/ffmpeg.ts`): it handles `C:\`, spaces and apostrophes. The media tests run in a folder named `Zara's វីដេអូ` on purpose.
- Players of users' files get their link from `playUrl()` (`src/renderer/player.ts`): a PC without HEVC then plays a small copy (`src/main/preview.ts`). Exports always read the original file.
- Slow jobs in the Video Editor read the project again before they save (`importMedia`, `autoCaptions`), and `hold()` keeps an edit closed while Claude works on it.
- Every Gemini call goes through `gemini()` (`src/main/gemini.ts`): it turns Google's JSON errors into one plain sentence and keeps `status`, which other code reads. Errors of other services go through `sentence()` (`src/shared/errors.ts`).
- Renderer CSP forbids inline scripts and handlers: use delegated listeners. Icons come from `lucide` via `icon()` in `src/renderer/ui.ts`. Use `toast` / `ask` / `showError` there, never `alert` or `confirm` (the UI test fails on native dialogs).
- Users' keys: `src/main/vault.ts`. On a Mac they are in an own encrypted file, never in the keychain (macOS would ask for the password after every update, because Apple did not sign the app). `FAS_MAC_KEYS=1` uses the Mac's way on any computer.
- A busy Gemini (503) is asked again, texts also with another model: `BUSY` and `patient()` in `src/main/gemini.ts`. Never show a "busy" error after one try.
- Pages must fit a normal window: `node test/ui-look.mjs <folder>` opens every page in several window sizes and lists what is cut off, crooked or on top of something else (`LOOK_SIZES="1220x792 980x612"`); the release run does it on real Macs and on Windows, too. `LOOK_TIGHT=1.06` finds texts that just fit here. The click tests do the same with `UI_SIZE=1220x792 UI_LAYOUT=<file>`; `UI_SHOTS=<folder>` keeps their pictures out of `docs/`. An emoji at the start of a button or heading is replaced by the app's own icon (`EMOJI` in `ui.ts`), because Macs draw emoji differently.
- Repurpose (`src/main/studio/`, page `src/renderer/studio*.ts`, `docs/API.md`): every platform is an adapter in `adapters/`; no file is loaded and no clip is made before a person has confirmed the rights in the app (`library.requireRights`). The local API can never confirm rights. The first choice for users is `adapters/open.ts`: public videos without a login, only licenses that allow changes and earning money (`openLicense()`), with the credit line. The common search asks only sites where somebody checks the rights (`CHECKED_SITES`); where only the uploader says "free" (`license.by`), the user must look at the page first. Wikimedia answers few questions a minute: keep what a search answer already contains. A platform that gives no file is shown as "Idea only".
- Dubbing (`src/main/dub/`, `src/main/speech/`, page `src/renderer/dub*.ts`): no project without the answer whose video it is. The speech engine runs in its own process (`worker.ts`); the models come from the engine's GitHub releases with SHA-256. Every text of this page goes through `t()` / `h()` and needs a Khmer version in `km.ts` (`test/i18n.test.ts` finds missing ones). A list that can change while somebody types is drawn with `redraw()`, never with `innerHTML`.
- AI voices are named: `aiNote()` goes into the post of every dubbed video, and the rules of the free voices are shown before their download (`assets/speech/LICENSE-free-voices.txt`). No Edge TTS without a key, no Meta MMS voices (their terms do not allow videos that earn money), no mirror button (it only hides copied videos).
- Pictures in the guide show only drawn people and painted scenes (`test/studio-kit.mjs`), never a real person with a made-up text.
- Keep the Claude model setting the project already uses.

## Safety rules (do not change without the owner)
- Nothing is posted without the user's approval in Review & Post. No auto-posting.
- No unofficial Suno wrappers or logins (ban risk). No re-upload or detection-evasion features.
- Users' keys are encrypted locally and sent only to their own service. Never ask for keys in chat.
- Paid generations (Nano Banana Pro, Veo API, Kling, fal.ai) only after the user agrees.
