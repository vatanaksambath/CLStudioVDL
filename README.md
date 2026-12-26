# CLStudioVDL

> **Download:** get the newest app for Windows (no install) or Mac (Apple M chips and Intel) on the [Releases page](https://github.com/vatanaksambath/CLStudioVDL/releases).
> **How to use it:** read the [User guide](docs/USER_GUIDE.md). **What changed:** see the [changelog](CHANGELOG.md).

Desktop app (Electron) that turns one idea into a batch of videos in **Google Flow**, using the user's **own** Google AI Pro/Ultra account:

1. **Story Studio**: an idea in Khmer or English → Gemini or Claude writes episodes, shots, Flow prompts, voiceover, captions and hashtags
2. **Character Lock**: the same look in every prompt
3. **Batch queue**: Flow runs in the user's own browser (Chrome, Edge, Brave), where they sign in themselves; the app types each prompt, waits, downloads `EP01_S1.mp4`…, and stops when something needs the user
4. **Flow map from a server**: when Google changes Flow, the selectors are updated remotely (`config/flow-selectors.json`, `selectorsUrl` setting)
5. **Inspect Flow**: saves a JSON map + screenshot of the Flow page for remote debugging
6. **🎵 Music Video**: song kit for Suno → beats → lyric timing → scenes → pictures (**Nano Banana Pro**) → animation (**Google Flow / Veo**) → **lip-sync singing scenes** → render **two videos from one song: portrait 9:16 (TikTok, Reels, Shorts) + landscape 16:9 (YouTube)** → Review & Post
7. **✂ Video Editor**: a timeline editor for everyday editing, plus **Claude inside the editor**, who can do the whole edit from one message
8. **📱 Repurpose**: public videos with an open license (no login), or your own, licensed and approved videos → rights check → 1 to 10 clips in 9:16 per video (follow the person, captions, translation, voice, music) → checklist → ZIP, with saved searches and a [local API](docs/API.md) (see below)
9. **🗣 Dubbing**: a video gets new voices in another language (Khmer too): the app listens, finds out who speaks, translates, speaks and mixes; music stays, subtitles, colors and logo if you like (see below)
10. **🚀 Grow**: trends → ideas → post kit (SEO, thumbnails, Shorts, subtitles) → compilations → calendar → analytics, with brand kits and a monetization check before every post (see below)
11. **⚙ Settings → Connections**: connect your own accounts and keys (Google Flow, Gemini, Claude, Azure Speech, fal.ai, Kling, Facebook Page, YouTube Data API, Google Trends) and press **Test** on each.

**No key is needed to start.** `src/main/ai/free.ts` + `src/renderer/free.ts`: when a text is needed and there is no key, the app writes the request, the user takes it to a free AI chat (Gemini, ChatGPT or Claude website) and pastes the answer back; the app checks it against the same schema as an API answer. Captions and AI voices use the speech engine of Dubbing (`hearFile`, `freeVoice`), Flow makes clips from the words when there are no pictures (`fromWords`), and Review & Post has **Post it yourself**. Test: `npm run test:ui -- nokeys`.

Screenshots of every screen: [`docs/screenshots/`](docs/screenshots) (made by `npm run test:ui`).

## Develop
```bash
npm install
npm start            # build + run the app
npm run typecheck
npm test             # all unit + render tests (npm test -- editor  runs only matching files)
npm run test:e2e     # the Flow driver and the real app in a real browser on a practice copy of Flow, test/flow-kit.mjs (needs Chrome; xvfb on Linux)
npm run test:ui      # drives every screen of the real app with Playwright, saves docs/screenshots (npm run test:ui -- studio  runs only the Repurpose parts, -- dub  only Dubbing)
npm run dist:win     # portable .exe + .zip for Windows in release/ (also works on Linux: it gets the Windows ffmpeg and speech engine by itself)
npm run dist:mac     # one .dmg for Apple M chips and Intel in release/ (only on a Mac)
node test/packaged.mjs   # the built app: starts, makes videos, and dubs one with the real speech models (gets 415 MB; SPEECH=0 leaves this out; on Linux with xvfb-run -a)
npm run guide:pdf    # release/CLStudioVDL-User-Guide.pdf from docs/USER_GUIDE.md
```

## Release (every update)
1. Bump `version` in `package.json` and add a `## vX.Y.Z (date)` section to [`CHANGELOG.md`](CHANGELOG.md) (what's new, in simple words).
2. Push `main`. The **release** workflow sees a version without a release, tests the app, builds the portable `.exe`, the `.zip` and the user guide PDF on Windows and the `.dmg` on a Mac, tries the finished apps on Windows and on both kinds of Mac, and publishes the GitHub Release with the changelog section as the notes. (A pushed tag `vX.Y.Z` or "Run workflow" in the Actions tab does the same.)

The app checks the newest release on start and tells users when an update is ready. Pull requests (and "Run workflow" on **build**) make test copies for Windows and macOS in the run's Artifacts.

## Layout
| Path | What |
|---|---|
| `src/main/flow/browser.ts`, `cdp.ts` | Opens Flow in the user's own browser with its own profile, and the line to it (Chrome DevTools Protocol) |
| `src/main/flow/driver.ts` | Works on the Flow page: real clicks/typing, settings, pictures, whose clip is whose, downloads, inspect |
| `src/main/flow/pageScript.ts` | Code injected into the Flow page (element finder, video list, page dump) |
| `config/flow-selectors.json` | The Flow map (bundled fallback; remote copy wins) |
| `src/main/queue.ts` | Job queue: concurrency, retries, delays, cancel |
| `src/main/story/` | Story Studio prompts, templates, Gemini + Claude calls with JSON schemas |
| `src/main/settings.ts` | Settings. API keys are encrypted (`vault.ts`): by the system on Windows and Linux, with an own key file on a Mac, because macOS asks for the keychain password after every update of an app that Apple did not sign |
| `src/main/license.ts` | Machine ID + license check (server comes in week 4) |
| `src/main/music/` | Music video: beats, lyrics, storyboard, pictures, Kling/Veo/Flow animation, lip-sync, render, Facebook |
| `src/main/editor/` | Video Editor: timeline model + operations, ffmpeg render (long videos), captions, Claude assistant |
| `src/main/studio/` | Repurpose: source adapters, rights list, downloads, clip engine, checklist, ZIP, saved searches, local API |
| `src/shared/studio.ts` | Repurpose: data types, presets (safe zones, bitrates), layouts, default settings |
| `src/main/dub/` | Dubbing: projects (`service.ts`), listening (`listen.ts`), translation, voices (Azure, Gemini, free ones), sound, finished video (`mix.ts`) |
| `src/main/speech/` | The offline speech engine in a process of its own: models and their download, lines with exact times, who speaks, taking voices out of music, speaking |
| `src/shared/dub.ts` | Dubbing: data types, languages, voices, "does the voice fit?", colors, subtitle files. The page and the export use the same rules |
| `src/main/grow/` | Grow: trends, ideas, SEO post kit, thumbnails, Shorts, compilations, subtitles, calendar, analytics, safety check, brand kits, release export |
| `src/renderer/` | UI (`editor.ts` = Video Editor tab, `music.ts` = Music Video + Review tabs, `grow.ts` = Grow tab, `studio.ts` + `studioClip.ts` = Repurpose tab and its clip window, `dub.ts` + `dubPlayer.ts` = Dubbing tab and its player, `i18n.ts` + `km.ts` = the texts in Khmer) |

## Environment variables (dev/testing)
`FAS_FLOW_URL` (Flow address), `FAS_SELECTORS_URL` (remote Flow map), `FAS_LICENSE_URL` (license server), `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `FAL_KEY`, `YOUTUBE_API_KEY`.
Test-only: `FAS_YT_BASE`, `FAS_TRENDS_URL`, `FAS_GRAPH_BASE` point YouTube / Google Trends / Facebook Graph at local fake servers; `FAS_STUDIO_BASE` points all Repurpose platforms at one fake server (`test/fixtures/fake-platforms.mjs`). For Dubbing: `FAS_AZURE_BASE` (fake Microsoft voices), `FAS_SPEECH_BASE` + `FAS_SPEECH_SUMS` (small stand-ins for the speech models and their check sums), `FAS_SPEECH_ENGINE` + `FAS_SPEECH_SAY` (a stand-in for the speech engine and what it "hears").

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
7. **Animation**: Kling (official API, JWT from your Access/Secret key), Gemini Omni (Gemini API), Flow (your own Google account in your own browser) or a free slow zoom. You can also use your own clip for any scene. A cost estimate is shown before animating.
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
| Media | Import videos, pictures (GIFs move too) and music, many at once; drag to the timeline or click ＋. Phone videos, iPhone HDR and screen recordings keep their shape, colors and sound timing. Videos that the PC cannot show (HEVC, ProRes, Dolby sound) get a small preview copy by themselves; exports use the original |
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

## 📱 Repurpose: many 9:16 clips from one video

For **owned, licensed or approved** videos only (wide or portrait). Public videos with an open license are found without a login: Wikimedia Commons, NASA, the checked collections of Internet Archive, and on request PeerTube (`adapters/open.ts`; only CC BY, CC BY-SA, CC0 and public domain). Four steps in the app: find → check rights → make clips → jobs & export. How to use it: [user guide](docs/USER_GUIDE.md#6-repurpose-many-short-clips-from-one-video). For scripts: [local API](docs/API.md).

```
sources (adapters) ─> one list, one format ─> a person confirms the rights ─> download ─> analyze ─> 1-10 clips ─> checklist ─> ZIP
 links, search,        no doubles, filters     nothing works without it        several      cuts, faces,   1080x1920      blocks the     or Review & Post,
 saved searches                                                                at once      silence, words  per platform   export         or Video Editor
```

**Rules built into the code**
- Nothing is downloaded, edited or exported without confirmed rights (`library.ts` → `requireRights`). A person confirms them in the app, with a proof; the local API cannot.
- TikTok and Douyin videos of other people: only the platform's own download file (with its mark), and only when the creator allows downloads. The clean original is used for the user's own accounts. No feature hides where a video comes from: the credit goes into the post text, and the source is written into the file info and the manifest.
- Nothing is posted: clips go to Review & Post and wait for the user's OK.

### Sources (`src/main/studio/adapters/`)
Each adapter says which platforms it can serve (trending, words, hashtag, creator, links, files). Free and official ones are asked first; when one cannot answer, the next one is tried. A new platform or service = one new file with the `SourceAdapter` interface (`types.ts`) + one line in `index.ts`.

| Adapter | Platforms | Setup | Cost |
|---|---|---|---|
| `youtube` | YouTube: trending, search, hashtags, creators | YouTube Data API key (Settings → Connections) | free, 10,000 units a day |
| `meta` | the user's own Facebook Page + Instagram (with files), Instagram hashtags | Facebook token, Instagram account ID | free |
| `public` (`bilibili`, `oembed`, `direct`, `feed`) | Bilibili popular list and links; TikTok/YouTube link titles; links to files; JSON lists of licensed libraries | none (feeds: `name \| https://…`) | free |
| `tikhub` | Douyin, Kuaishou, Xiaohongshu, Bilibili, TikTok, Instagram | TikHub key | **paid**, on the user's own account |
| `dtk` | Douyin and TikTok links and creators | address of the user's own [Douyin_TikTok_Download_API](https://github.com/Evil0ctal/Douyin_TikTok_Download_API) server (version 4 or 5; 5 needs its key) | free, self-hosted |

Settings are in **Repurpose → Sources** (`settings.studio`: `disabled`, `prefer`, `tikhubBase`, `dtkBase`, `instagramUserId`, `feeds`, `downloadsAtOnce`, `accounts`, `apiEnabled`, `apiPort`, `ttsModel`). Keys are encrypted (`src/main/vault.ts`).

A JSON feed is a list (or `{ "videos": [ … ] }`) with `media_url` (or `file`, `download_url`, `video_url`) and, if known, `id`, `title`, `source_url`, `author`, `hashtags`, `duration`, `width`, `height`, `views`, `likes`, `published_at`, `thumbnail_url`, `license`.

### How it works
- **Requests** (`http.ts`): one waiting line per host, timeouts, up to 2 more tries with growing pauses, `Retry-After` is respected.
- **List** (`library.ts`): one record per platform + video id; the same file or a very similar post is marked as a double.
- **Saved searches** (`schedule.ts`): `every 6h`, `every 30m` or a 5-field cron line, at least 15 minutes apart, only while the app is open. A search that was missed runs once. After 5 errors in a row it stops until the user looks at it.
- **Jobs** (`jobs.ts`): 1 to 6 downloads at once, one render at a time, up to 100 videos per batch; stop, retry of only what is missing, saved on disk so a restart loses nothing.
- **Clips** (`analyze.ts`, `track.ts`, `render.ts`): shot changes, silences and loudness choose the cuts, words and AI improve them; a face finder on the CPU steers the crop; layouts follow / middle / blurred background / split / full screen / clear of buttons; -14 LUFS in two passes; one encode per platform preset.
- **Words** (`localize.ts`, `captions.ts`, `tts.ts`): Gemini listens and translates; captions with own line breaks for Khmer, Chinese and Thai; AI voice or recorded voice; the video's sound gets quieter while the voice speaks.
- **Checklist** (`checklist.ts`) and **ZIP** (`bundle.ts`): MP4s, `.srt`, post texts, `manifest.json`, `manifest.csv`.

### What it needs
| Dependency | Why | License |
|---|---|---|
| FFmpeg (`ffmpeg-static`, already used by the app; in the Mac app the [build of the Jellyfin project](https://github.com/jellyfin/jellyfin-ffmpeg/releases/tag/v7.1.4-3)) | cutting, reframing, sound, captions | GPL (separate program) |
| `yazl` (new, bundled) | writes the ZIP | MIT |
| pico face finder (new, `assets/vision/facefinder`, 235 KB) | finds faces offline, no Python or GPU | MIT |
| Kantumruy Pro (new, `assets/fonts`) | Khmer captions | OFL |

There is no extra server, database or worker queue: jobs and schedules run inside the app and are saved as JSON in the user's data folder.

### Edge cases that are handled
| Case | What happens |
|---|---|
| Key missing or wrong, cookie too old, quota used up, blocked country | clear message with the way out; the other sources still answer |
| Link to the file has expired | the link is asked for right before every download, also on **Retry**; if it does not work, the next source is asked |
| Connection breaks | the download continues where it stopped; half files are never used |
| Broken file, picture post, private or deleted post | the item fails with the reason and an **Attach file** button; the others go on |
| Video shorter than 3 seconds, or too short for the wanted number of clips | refused, or fewer clips with a note |
| No sound track | a silent track is added, because the apps expect one |
| Black bars, HDR, 50/60 fps, rotated phone videos | cropped, converted, halved, turned |
| Permission with an end date | after that day the video cannot be used or exported any more |
| No AI key, or the AI does not answer | texts from the title; captions and an AI voice work on this computer after a download that the user agrees to; the clips are always made |
| Disk full, app closed while working | clear message; **Retry** makes only the missing parts |

Not tested with real accounts yet: TikHub, the self-hosted server, Meta and YouTube are coded from their public docs and tested against `test/fixtures/fake-platforms.mjs`. The safe zones of the apps are measured values from the community, not official numbers. Test picture: NASA portrait of Eileen Collins (public domain).

## 🗣 Dubbing: a video in another language

For the user's **own videos** and videos whose **owner said yes** (the app asks first: without an answer `create` in `service.ts` makes no project). How to use it: [user guide](docs/USER_GUIDE.md#7-dubbing-your-video-in-another-language).

```
video ─> listen ─────────────> translate ────────> speak ───────────────> mix ─────────────────> MP4 + SRT/VTT
         words, times,          fits the time of    Azure, Gemini, free    old voices out, music    ─> Review & Post,
         language, who speaks   every line          voices or your own     stays, subtitles, logo      or Video Editor
```

### How it works
- **Listening** (`listen.ts`, `src/main/speech/`): works on the PC, without internet after the first download. A voice detector finds the speech, Whisper (or the model for 1,600 languages: Khmer, Lao, Burmese) writes it down, voice prints sort the lines by speaker and tell man or woman (the pitch decides only when somebody says very little). Gemini can listen instead, with the user's key.
- **The engine runs in a process of its own** (`client.ts`, `worker.ts`): the window stays smooth, **Stop** works at once, a crash or too little memory gives a clear message and the next try starts fresh. It ends by itself when it is not needed.
- **Models** (`models.ts`) are downloaded once from the engine's GitHub releases, continue after a broken connection, are checked with SHA-256 and unpacked by the app itself (`unpack.ts`, no other program needed).
- **Translation** (`translate.ts`): 40 lines at a time, with the lines around them, who speaks, and how many letters fit into the time.
- **Voices** (`voices.ts`): one file per text and voice, made once; pitch, speed, loudness and effects are added by ffmpeg, so changing them costs nothing. A voice that is too long first uses the pause after its line, then speaks up to 1.55 times faster, then the line is marked and one click makes its text shorter.
- **Finished video** (`mix.ts`): the picture is copied without loss when nothing changes in it; -14 LUFS in two passes. The player on the page uses the same rules (`src/shared/dub.ts`): the click test compares both pictures.
- **Long videos**: a 20-minute talk (3 people, 318 lines) needed 4½ minutes to listen, 4½ for the free voices and 3½ to export, on 4 cores without a graphics card. The speech engine used at most 800 MB of memory, and the page still reacts to a key in 0.02 s.
- **Languages**: 24 to dub into, 17 of them with free voices on the PC. The menu and this page are also in Khmer (`km.ts`; `test/i18n.test.ts` finds missing texts).

### What it needs
| Dependency | Why | License |
|---|---|---|
| `sherpa-onnx-node` 2.0.4 (new, in the app, + 6 MB download) | the offline speech engine | Apache-2.0 |
| silero VAD (new, `assets/speech`, 0.6 MB) | finds where somebody speaks | MIT |
| Whisper tiny / base / turbo (download 116 / 208 / 564 MB) | hears 99 languages | MIT |
| Omnilingual ASR 300M (download 292 MB) | hears Khmer, Lao, Burmese and 1,600 more | Apache-2.0 |
| 3D-Speaker CAM++ (download 28 MB) | who speaks; woman or man (these numbers were learned from public recordings: AudioMNIST, VCTK, LibriSpeech) | Apache-2.0 |
| Spleeter, 2 stems (download 49 MB) | takes the voices out, keeps the music | MIT |
| Supertonic 3 (download 129 MB) | 10 free voices | code MIT, model OpenRAIL-M (`assets/speech/LICENSE-free-voices.txt`) |
| Azure Speech key (optional) | the Khmer voices Sreymom and Piseth, and 23 other languages | the user's own account; free plan F0: 0.5 million letters a month |
| Gemini or Claude key (optional) | translation; Gemini also speaks and listens. Without a key a free AI chat translates (copy and paste) | the user's own account |

The free voices may be used in videos that earn money. Their license has rules: people must be told that the voices are made with AI, and nobody may be harmed, cheated or copied with them. So the app shows these rules before it downloads the voices. Every dubbed video with AI voices gets the line "🤖 Voices made with AI" in its own language in Review & Post (`aiNote` in `src/shared/dub.ts`) and a note in the file.

There is no official free voice service without a key for Khmer. The app does not use the hidden voices of Microsoft Edge: Microsoft gives no permission to use them in other programs or to earn money with them.

### Edge cases that are handled
| Case | What happens |
|---|---|
| No keys at all | listening, 17 languages of free voices, translation with a free AI chat, SRT import and own recordings still work |
| Key wrong, free amount used up, no internet | clear message with the way out; finished voices stay, the next click makes only the missing ones |
| Wrong model for the language (Khmer with Whisper) | the app says so and offers the right one |
| Too little memory, the engine breaks down | clear message, the app stays open, the next try works |
| Phone video that is turned, iPhone HDR, wide pixels, interlaced recordings, sound that starts late, two sound tracks, no sound | shape, colors and timing stay right (`test/files.test.ts`) |
| Video file moved | **Find the video**; lines and voices stay |
| Edits while a slow job runs | nothing is lost: every change reads the project again before it saves; 100 steps of undo |
| Subtitle file of another video | lines after the end of the video are left out, with a note |

Tested with the real speech models on Linux and Windows (`test/packaged.mjs`: English in, French out). Not tested with real accounts yet: Azure and Gemini are coded from their public docs and tested against `test/fixtures/fake-dub.mjs` and `fake-gemini.mjs`. The Khmer texts of the window should be read by a native speaker.

## 🚀 Grow: make the page earn

Everything a faceless music / story page needs after the video is made. **Nothing posts from here**: videos go to Review & Post and wait for your OK.

| Part | What it does | Needs |
|---|---|---|
| 💡 **Ideas & trends** | YouTube trending music (US), the top videos of your niche in the last 30 days, Google Trends searches, and TikTok trends you paste (TikTok has no public trends API). Shows the hot words, then writes original video ideas (title, song theme, genre, 3-second hook, why it fits). **Make this song** opens a new Music Video project with the idea. | YouTube Data API key (free); Gemini or Claude key for AI ideas (templates without) |
| 📦 **Post kit** | For any music video (either shape) or any video file: **3 titles to A/B test**, YouTube description with **chapters** from the song parts, tags (fit to YouTube's 500-character limit), hashtags (#Shorts added for Shorts), pinned comment, Facebook and TikTok captions, the AI line. Saved as `kit/post-kit.txt`. | Gemini or Claude key for AI (templates without) |
| 🖼 **Thumbnails** | 2-3 variants in different layouts: YouTube 1280×720 (under 2 MB) and Reels/Shorts cover 1080×1920, from the scene pictures, the best video frames, or a new Nano Banana Pro picture (asks first: paid). Big text, brand logo and handle. | – |
| ✂ **Auto Shorts** | Finds the best 15-60 s moments (the choruses with their build-up, or the loudest parts of any video), cuts them **1080×1920** with lyric captions, a hook title and fades, and sends them to Review. | – |
| 🌍 **Subtitles** | `.srt` in English + Spanish, Portuguese, French, German, Khmer, Thai… for YouTube, and a copy of the video with **two-language lyrics** burned in (Latin-script languages). | – (free AI chat), or a Gemini or Claude key |
| 🎞 **Compilation** | 30-60 min playlist videos from your songs and clips: any shapes mixed (blurred fill), loudness matched, fades, "♪ title" at each song, repeat the list, brand logo/intro/outro, **chapters** in the file and as text for the description. | – |
| 🗓 **Calendar** | Plans days × videos per day at US Eastern prime times (Settings) per platform, then in batches: ① music projects (+ song text for Suno) ② the videos (asks first: uses paid credits / your Flow account) ③ Facebook videos to Review with their planned time. YouTube/TikTok/Instagram: post yourself with the Post kit. | – |
| 📊 **Analytics** | Followers and views from YouTube (Data API) and your Facebook Page (video insights: views, average watch time), progress to 1,000 subscribers / 10,000 followers, top videos by views per day, gains since the last refresh, and **what works** (Shorts vs long, post time, weekday, titles with questions…). Earnings are not in these APIs: YouTube Studio → Earn, Meta Business Suite → Monetization. | YouTube key + channel ID, Facebook Page token |
| 🎨 **Brand kits** | Character (name, look, up to 3 reference pictures), the look of every video, lyric colors, watermark handle, logo (corner, size), intro and outro clips, hashtags. Apply to a project (new pictures and renders use it), add logo/intro/outro to finished videos, use in compilations and thumbnails. | – |
| 🛡 **Monetization check** | Runs before every post in Review: AI label, **song license** (Suno free plan = blocked, no commercial rights), **already posted?** (frame fingerprints: a re-upload of your own video is caught), clips that were not made in the app, engagement bait, too many hashtags, quality. ⛔ blocks posting, ⚠ needs your second OK. | – |
| 📀 **Release** | Files for a music distributor (DistroKid, TuneCore…): WAV 16-bit/44.1 kHz, 3000×3000 cover, lyrics + timed `.lrc`, metadata JSON/CSV, the license record and a how-to. Refused for Suno free-plan songs. | – |

Song rights are recorded per song (made with, plan, date, song link) in Post kit; new songs get the Suno plan from Settings → Grow.
