# CLStudioVDL: notes for Claude

Electron + TypeScript desktop app (AI music videos, story videos, video editor, growth tools). Users are Khmer/SEA creators; write UI text, release notes and guides in short, simple English.

## Owner's standing rule: release every update
After every finished update, publish a GitHub Release that people can download, with what changed:
1. Bump `version` in `package.json` (patch = fixes, minor = new features).
2. Add `## vX.Y.Z (YYYY-MM-DD)` at the top of `CHANGELOG.md`: "New in this version" in plain words. `node scripts/release-notes.mjs` must print it.
3. Update `docs/USER_GUIDE.md` when screens or steps change. New screenshots: `npm run test:ui` (writes `docs/screenshots/`).
4. Test: `npx tsc`, `npm test`, `npm run test:e2e`, `npm run test:ui` (Linux needs Xvfb; the UI tests start their own fake AI and platform servers and run two at a time; `npm run test:ui -- studio` runs only the Repurpose parts). After `npm run dist:win`, test the packaged app: `xvfb-run -a node test/packaged.mjs`.
5. Commit and push `main`. `.github/workflows/release.yml` sees the new version (no release yet), builds `CLStudioVDL-X.Y.Z-portable.exe`, `CLStudioVDL-X.Y.Z-win-x64.zip` and `CLStudioVDL-User-Guide.pdf` on Windows and publishes the release with the changelog section. Before publishing it runs the unit tests, the packaged app and the portable exe on Windows; if one fails, nothing is published and the reason is in the run's annotations (`/check-runs/<job id>/annotations`). (Tag pushes are refused from Claude's cloud sessions; they are not needed.) Check it at https://github.com/vatanaksambath/CLStudioVDL/actions and /releases (public API, no token needed).
6. Without Actions, build locally (works on Linux, no Wine): get the Windows ffmpeg once with
   `cd node_modules/ffmpeg-static && npm_config_platform=win32 npm_config_arch=x64 node install.js`, then
   `npm run dist:win` and `xvfb-run -a npm run guide:pdf`, then
   `gh release create vX.Y.Z --title "CLStudioVDL X.Y.Z" --notes "$(node scripts/release-notes.mjs)" release/*.exe release/*.zip release/CLStudioVDL-User-Guide.pdf`.
7. Tell the owner the release link and what changed. If a video was made, give its caption and hashtags too.

## Build facts
- esbuild bundles everything into `dist/` (`scripts/build.mjs`). Only `ffmpeg-static` is a runtime dependency; all other packages are devDependencies on purpose (smaller app).
- ffmpeg and `assets/fonts` are unpacked from `app.asar` (`asarUnpack`) because ffmpeg cannot read inside it.
- Put file paths into ffmpeg filters only with `filterPath()` (`src/main/music/ffmpeg.ts`): it handles `C:\`, spaces and apostrophes. The media tests run in a folder named `Zara's វីដេអូ` on purpose.
- Players of users' files get their link from `playUrl()` (`src/renderer/player.ts`): a PC without HEVC then plays a small copy (`src/main/preview.ts`). Exports always read the original file.
- Slow jobs in the Video Editor read the project again before they save (`importMedia`, `autoCaptions`), and `hold()` keeps an edit closed while Claude works on it.
- Renderer CSP forbids inline scripts and handlers: use delegated listeners. Icons come from `lucide` via `icon()` in `src/renderer/ui.ts`. Use `toast` / `ask` / `showError` there, never `alert` or `confirm` (the UI test fails on native dialogs).
- Repurpose (`src/main/studio/`, page `src/renderer/studio*.ts`, `docs/API.md`): every platform is an adapter in `adapters/`; no file is loaded and no clip is made before a person has confirmed the rights in the app (`library.requireRights`). The local API can never confirm rights.
- Pictures in the guide show only drawn people and painted scenes (`test/studio-kit.mjs`), never a real person with a made-up text.
- Keep the Claude model setting the project already uses.

## Safety rules (do not change without the owner)
- Nothing is posted without the user's approval in Review & Post. No auto-posting.
- No unofficial Suno wrappers or logins (ban risk). No re-upload or detection-evasion features.
- Users' keys are encrypted locally and sent only to their own service. Never ask for keys in chat.
- Paid generations (Nano Banana Pro, Veo API, Kling, fal.ai) only after the user agrees.
