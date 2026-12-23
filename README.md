# CLStudioVDL

> **Download:** get the newest portable Windows app (no install) on the [Releases page](https://github.com/vatanaksambath/CLStudioVDL/releases).
> **How to use it:** read the [User guide](docs/USER_GUIDE.md). **What changed:** see the [changelog](CHANGELOG.md).

Desktop app (Electron) that turns one idea into a batch of videos in **Google Flow**, using the user's **own** Google AI Pro/Ultra account:

1. **Story Studio**: an idea in Khmer or English → Gemini or Claude writes episodes, shots, Flow prompts, voiceover, captions and hashtags
2. **Character Lock**: the same look in every prompt
3. **Batch queue**: types each prompt into Flow, clicks Create, waits, downloads `EP01_S1.mp4`… (parallel, retries, human-like pauses)
4. **Flow map from a server**: when Google changes Flow, the selectors are updated remotely (`config/flow-selectors.json`, `selectorsUrl` setting)
5. **Inspect Flow**: saves a JSON map + screenshot of the Flow page for remote debugging
6. **🎵 Music Video**: song kit for Suno → beats → lyric timing → scenes → pictures (**Nano Banana Pro**) → animation (**Google Flow / Veo**) → **lip-sync singing scenes** → render **two videos from one song: portrait 9:16 (TikTok, Reels, Shorts) + landscape 16:9 (YouTube)** → Review & Post
7. **✂ Video Editor**: a timeline editor for everyday editing, plus **Claude inside the editor**, who can do the whole edit from one message

8. **🚀 Grow**: trends → ideas → post kit (SEO, thumbnails, Shorts, subtitles) → compilations → calendar → analytics, with brand kits and a monetization check before every post (see below)
9. **⚙ Settings → Connections**: connect your own accounts and keys (Google Flow, Gemini, Claude, fal.ai, Kling, Facebook Page, YouTube Data API, Google Trends) and press **Test** on each.

Screenshots of every screen: [`docs/screenshots/`](docs/screenshots) (made by `npm run test:ui`).

## Develop
```bash
npm install
npm start            # build + run the app
npm run typecheck
npm test             # all unit + render tests (npm test -- editor  runs only matching files)
npm run test:e2e     # real app vs. test/fixtures/fake-flow.html (needs ffmpeg; xvfb on Linux)
npm run test:ui      # drives every screen of the real app with Playwright, saves docs/screenshots
npm run dist:win     # portable .exe + .zip for Windows in release/ (also works on Linux, see CLAUDE.md)
npm run guide:pdf    # release/CLStudioVDL-User-Guide.pdf from docs/USER_GUIDE.md
```

## Release (every update)
1. Bump `version` in `package.json` and add a `## vX.Y.Z (date)` section to [`CHANGELOG.md`](CHANGELOG.md) (what's new, in simple words).
2. Push `main`, then the tag: `git tag vX.Y.Z && git push origin vX.Y.Z`.
3. The **release** workflow tests the app, builds the portable `.exe`, the `.zip` and the user guide PDF on Windows, and publishes the GitHub Release with the changelog section as the notes. (Or run it from the Actions tab: it releases the version in `package.json`.)

The app checks the newest release on start and tells users when an update is ready. Pushes to `main` also build test copies (Windows and macOS) in the **build** workflow's Artifacts.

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
| `src/main/music/` | Music video: beats, lyrics, storyboard, pictures, Kling/Veo/Flow animation, lip-sync, render, Facebook |
| `src/main/editor/` | Video Editor: timeline model + operations, ffmpeg render (long videos), captions, Claude assistant |
| `src/main/grow/` | Grow: trends, ideas, SEO post kit, thumbnails, Shorts, compilations, subtitles, calendar, analytics, safety check, brand kits, release export |
| `src/renderer/` | UI (`editor.ts` = Video Editor tab, `music.ts` = Music Video + Review tabs, `grow.ts` = Grow tab) |

## Environment variables (dev/testing)
`FAS_FLOW_URL` (Flow address), `FAS_SELECTORS_URL` (remote Flow map), `FAS_LICENSE_URL` (license server), `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `FAL_KEY`, `YOUTUBE_API_KEY`.
Test-only: `FAS_YT_BASE`, `FAS_TRENDS_URL`, `FAS_GRAPH_BASE` point YouTube / Google Trends / Facebook Graph at local fake servers.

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

### 📱🖥 Two videos from one song
New projects make **Portrait 9:16 + Landscape 16:9** by default (Settings → *Videos for new projects*, or "Videos to make" in step ④ per project).
- Same full song, same beat cuts and lyrics.
- Each shape gets its **own pictures and clips, composed for that screen**: Nano Banana Pro makes the 16:9 picture using the 9:16 picture as a reference, so it is the same place, light and outfit, re-framed for a wide screen. In Flow, the app picks Landscape/Portrait for you (best effort; if it can't, the log tells you to set it in Flow).
- "Show scenes for: 9:16 | 16:9" switches the scene cards; every button (redo picture, animate, use my clip, lip-sync) works on the shape you are looking at.
- Scenes not made yet for the second shape use the main picture/clip, cropped, so you can render at any time.
- Step ⑤ renders both videos (+ a chorus Reel), each can go to Review, and each can be opened in the Video Editor.
- Cost: two shapes = twice the pictures and clips (Flow uses your own Flow credits).

### 🎤 Lip-sync: the character sings with the song
Settings → *Music video* → **Lip-sync singing scenes** + *Lip-sync with* (Auto / fal.ai / Kling).
- **Flow / Veo clips** (the default): lip-sync runs on **fal.ai** (Sync lipsync model, your own fal key). Veo cannot match a mouth to *your* song by itself, so this extra step is needed. Each singing clip is sent with the exact part of the song (a small 720p copy, no upload hosting needed).
- **Kling clips**: Kling's own lip-sync (needs the Kling video id, so only clips Kling made).
- When scenes are planned, about 1 in 3 lyric scenes become **singing close-ups** (face and mouth clearly visible). A singing scene longer than one Kling clip is split into pieces that share one picture.
- After animation, each singing clip is sent to Kling's lip-sync with **that exact slice of the song**, so the mouth matches the words at that moment. The final render plays the lip-synced clip at real speed (no slow-down), so it stays in sync.
- For a better result, add the **vocals stem** (Suno → *Get Stems* → vocals) with "+ Vocals stem". Lip-sync then hears only the voice, not the guitar and drums.
- You can switch singing on or off per scene (🎤 sings), redo one scene's lip-sync, or run "Lip-sync singing scenes" for all. Lip-sync is a paid Kling call; the app asks before running it for all scenes.
- Note: the fal.ai and Kling lip-sync calls are coded from their public docs and tested against mock servers, not yet against real accounts. Try one scene first.

**✂ Open in Video Editor** (step ⑤) turns the music project into an editor project: every scene on the beat, the song as music, and the lyrics as captions, so you can fine-tune it by hand or with Claude.

Tests: `npm test` (beat tracking, lyrics, cuts, ASS, Kling and Facebook clients with mocked servers, and the whole pipeline rendering a real MP4), and `npm run test:ui` (drives the real app with Playwright and saves screenshots).

## ✂ Video Editor

The everyday editing tools, not all of CapCut. Tab **✂ Video Editor**.

| Area | What you can do |
|---|---|
| Media | Import videos, pictures and music (many at once); drag to the timeline or click ＋ |
| Timeline | Video, text and sound tracks; zoom; click/drag the ruler to move the playhead; drag clips to reorder; drag clip edges to trim; drag text and sound to move them |
| Cut | Split at playhead (**S**), delete (**Del**), duplicate (**Ctrl+D**), undo/redo (**Ctrl+Z / Ctrl+Y**, 100 steps), frame step (**← →**, Shift = 1 s), play (**Space**) |
| Clip | Speed 0.25–4×, volume, mute, reverse, fill / fit + blur / fit + bars, zoom in/out and pan (Ken Burns), rotate, mirror, 8 filters, brightness/contrast/saturation/warmth, vignette, sharpen, fade in/out, 12 transitions |
| Text | Titles and captions with Montserrat/Anton, colour, outline, box, size, position (drag on the preview), animations: fade, pop, slide up, typewriter |
| Auto | **Remove silences** (cuts quiet parts, keeps texts in sync), **Auto captions** (Gemini listens; 4 styles), **Fit music to video**, **Fade between all clips** |
| Sound | Music, voice-over and sound effects; volume, fades, **ducking** (music goes down when the clips talk); master volume, clip-sound level, loudness normalise (-14 LUFS) |
| Export | 9:16, 16:9, 1:1, 4:5; 720p–4K; 24–60 fps; draft / standard / high. Then **Send to Review & Post** |

**Long videos**: every clip is rendered to its own segment (frame-exact), transitions are made only from the touching ends, and the pieces are joined without re-encoding. A 10-minute, 40-clip edit with transitions and music renders in about 30 s on the test machine (`test/editor.test.ts`).

### 🤖 Claude in the editor
Open the **Claude** tab beside the preview and say what you want in plain words ("cut the boring parts, add captions and calm music", "make a 30-second Reel with the best moment first"). Claude can:
- read the timeline and **look at frames** of the video,
- use every editing tool above (cut, trim, split, speed, filters, transitions, texts, captions, music, ducking, canvas, export),
- find silences and scene changes.

The preview updates live while Claude works, and **one click on ↶ undoes everything Claude did in that reply**. Claude never posts anything; posting is always your approval in Review & Post.

Claude needs a Claude API key (Settings → Connections). For local development you can also sign in with the `ant` CLI: `ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart`. The model is set in Settings (`claudeModel`).

## 🚀 Grow: make the page earn

Everything a faceless music / story page needs after the video is made. **Nothing posts from here**: videos go to Review & Post and wait for your OK.

| Part | What it does | Needs |
|---|---|---|
| 💡 **Ideas & trends** | YouTube trending music (US), the top videos of your niche in the last 30 days, Google Trends searches, and TikTok trends you paste (TikTok has no public trends API). Shows the hot words, then writes original video ideas (title, song theme, genre, 3-second hook, why it fits). **Make this song** opens a new Music Video project with the idea. | YouTube Data API key (free); Gemini or Claude key for AI ideas (templates without) |
| 📦 **Post kit** | For any music video (either shape) or any video file: **3 titles to A/B test**, YouTube description with **chapters** from the song parts, tags (fit to YouTube's 500-character limit), hashtags (#Shorts added for Shorts), pinned comment, Facebook and TikTok captions, the AI line. Saved as `kit/post-kit.txt`. | Gemini or Claude key for AI (templates without) |
| 🖼 **Thumbnails** | 2-3 variants in different layouts: YouTube 1280×720 (under 2 MB) and Reels/Shorts cover 1080×1920, from the scene pictures, the best video frames, or a new Nano Banana Pro picture (asks first: paid). Big text, brand logo and handle. | – |
| ✂ **Auto Shorts** | Finds the best 15-60 s moments (the choruses with their build-up, or the loudest parts of any video), cuts them **1080×1920** with lyric captions, a hook title and fades, and sends them to Review. | – |
| 🌍 **Subtitles** | `.srt` in English + Spanish, Portuguese, French, German, Khmer, Thai… for YouTube, and a copy of the video with **two-language lyrics** burned in (Latin-script languages). | Gemini or Claude key |
| 🎞 **Compilation** | 30-60 min playlist videos from your songs and clips: any shapes mixed (blurred fill), loudness matched, fades, "♪ title" at each song, repeat the list, brand logo/intro/outro, **chapters** in the file and as text for the description. | – |
| 🗓 **Calendar** | Plans days × videos per day at US Eastern prime times (Settings) per platform, then in batches: ① music projects (+ song text for Suno) ② the videos (asks first: uses paid credits / your Flow account) ③ Facebook videos to Review with their planned time. YouTube/TikTok/Instagram: post yourself with the Post kit. | – |
| 📊 **Analytics** | Followers and views from YouTube (Data API) and your Facebook Page (video insights: views, average watch time), progress to 1,000 subscribers / 10,000 followers, top videos by views per day, gains since the last refresh, and **what works** (Shorts vs long, post time, weekday, titles with questions…). Earnings are not in these APIs: YouTube Studio → Earn, Meta Business Suite → Monetization. | YouTube key + channel ID, Facebook Page token |
| 🎨 **Brand kits** | Character (name, look, up to 3 reference pictures), the look of every video, lyric colors, watermark handle, logo (corner, size), intro and outro clips, hashtags. Apply to a project (new pictures and renders use it), add logo/intro/outro to finished videos, use in compilations and thumbnails. | – |
| 🛡 **Monetization check** | Runs before every post in Review: AI label, **song license** (Suno free plan = blocked, no commercial rights), **already posted?** (frame fingerprints: a re-upload of your own video is caught), clips that were not made in the app, engagement bait, too many hashtags, quality. ⛔ blocks posting, ⚠ needs your second OK. | – |
| 📀 **Release** | Files for a music distributor (DistroKid, TuneCore…): WAV 16-bit/44.1 kHz, 3000×3000 cover, lyrics + timed `.lrc`, metadata JSON/CSV, the license record and a how-to. Refused for Suno free-plan songs. | – |

Song rights are recorded per song (made with, plan, date, song link) in Post kit; new songs get the Suno plan from Settings → Grow.
