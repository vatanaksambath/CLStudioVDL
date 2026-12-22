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

## 🎵 AI Music Video

A full music-video workflow inside the app (tab **🎵 Music Video**, then **📮 Review & Post**).

1. **Song**: one idea becomes a full-length song kit: lyrics with Suno section tags (2 verses, pre-chorus, 3 choruses, bridge, outro), Suno *Style of Music* and *Exclude styles*, title, Facebook caption + hashtags, YouTube title, and the main character's look. Every field has a Copy button, and a length check warns when the lyrics are too short for a full song.
2. **Make the song on suno.com yourself.** Suno has no public API, and the app uses no unofficial Suno tools, so there is no risk of an account ban. The app shows the steps for a full song (Custom mode, Extend + *Get Whole Song* if it stops early). Then drop the MP3/WAV into step ②.
3. **Beat analysis**: tempo, beats, bar starts and loudness, computed offline (÷2 / ×2 fixes a wrong tempo).
4. **Lyric timing**: Gemini listens to the song and times every line. Other options: spread evenly, tap-to-sync with the Space key, or .lrc import/export.
5. **Scenes**: cuts land on the beat (faster in the chorus) and are grouped into scenes (max scenes setting = cost control). The AI writes a picture prompt and a motion prompt per scene, with the character description in every one, and you can add reference pictures so the face stays the same.
6. **Pictures**: Gemini image model ("auto" = newest). You can also use your own picture for any scene.
7. **Animation**: Kling (official API, JWT from your Access/Secret key), Veo (Gemini API), Flow (your own Google account through the Flow window) or a free slow zoom. You can also use your own clip for any scene. A cost estimate is shown before animating.
8. **Edit & export**: beat-cut edit, color look, flash on chorus downbeats, on-screen lyrics (karaoke word-by-word, big bold center, minimal, lyric card) in bundled Montserrat/Anton fonts, title, watermark, fade out, audio normalised to -14 LUFS. Shapes: 9:16, 16:9 or 1:1. Also exports a 30–60 s chorus clip for Reels, .srt, .lrc and post.txt.
9. **Review & Post**: rendered videos wait in a Review list, and **nothing is posted until you click "Approve & post"** on that video. You can post now or schedule (good US Eastern times are suggested). Short 9:16 videos go up as Reels, the full song as a Page video (Graph API, version set in Settings). Captions include "Music and video made with AI" (can be switched off).

Settings → *Music video* (Kling keys, provider, models) and *Facebook Page* (Page ID, Page token with `pages_manage_posts`, `pages_read_engagement`, `publish_video`). All keys are encrypted on this computer.

Licensing: if the page is monetized, make songs on a paid Suno plan (free-plan songs are not licensed for commercial use), and check Kling's and Meta's current terms.

Tests: `npm test` (beat tracking, lyrics, cuts, ASS, Kling and Facebook clients with mocked servers, and the whole pipeline rendering a real MP4), and `npm run test:ui` (drives the real app with Playwright and saves screenshots).
