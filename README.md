# Flow Auto Studio

Desktop app (Electron) that turns one idea into a batch of videos in **Google Flow**, using the user's **own** Google AI Pro/Ultra account:

1. **Story Studio**: an idea in Khmer or English → Gemini or Claude writes episodes, shots, Flow prompts, voiceover, captions and hashtags
2. **Character Lock**: the same look in every prompt
3. **Batch queue**: types each prompt into Flow, clicks Create, waits, downloads `EP01_S1.mp4`… (parallel, retries, human-like pauses)
4. **Flow map from a server**: when Google changes Flow, the selectors are updated remotely (`config/flow-selectors.json`, `selectorsUrl` setting)
5. **Inspect Flow**: saves a JSON map + screenshot of the Flow page for remote debugging

## Develop
```bash
npm install
npm start            # build + run the app
npm run typecheck
npm test             # unit tests (queue, story)
npm run test:e2e     # real app vs. test/fixtures/fake-flow.html (needs ffmpeg; xvfb on Linux)
npm run dist         # installer in release/
```
Pushing to `main` (or a `v*` tag) builds the Windows `.exe` and macOS `.dmg` in GitHub Actions (download them from the run's Artifacts).

## Layout
| Path | What |
|---|---|
| `src/main/flow/driver.ts` | Controls the Flow window: trusted clicks/typing via the Chrome DevTools Protocol, result detection, downloads, inspect |
| `src/main/flow/pageScript.ts` | Code injected into the Flow page (element finder, video list, page dump) |
| `config/flow-selectors.json` | The Flow map (bundled fallback; remote copy wins) |
| `src/main/queue.ts` | Job queue: concurrency, retries, delays, cancel |
| `src/main/story/` | Story Studio prompts, templates, Gemini + Claude calls with JSON schemas |
| `src/main/settings.ts` | Settings; API keys encrypted with the OS keychain (safeStorage) |
| `src/main/license.ts` | Machine ID + license check (server comes in week 4) |
| `src/renderer/` | UI |

## Environment variables (dev/testing)
`FAS_FLOW_URL` (Flow address), `FAS_SELECTORS_URL` (remote Flow map), `FAS_LICENSE_URL` (license server), `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`.

## Roadmap
- Week 2: test on the real Flow (frames→video, model/aspect settings), story → queue polish
- Week 3: Auto Editor (hook, karaoke subtitles incl. Khmer, FB loop + YouTube versions), captions export
- Week 4: license server + KHQR payments, auto-update, beta
