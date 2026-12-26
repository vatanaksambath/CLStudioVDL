# What's new in CLStudioVDL

Every version is published on the [Releases page](https://github.com/vatanaksambath/CLStudioVDL/releases): a portable Windows app (no install needed) and, since 1.3.0, a Mac app.
Read the [User guide](docs/USER_GUIDE.md) to get started.

## v1.5.0 (2026-12-26)

### New: the app works without any key
- **Texts from a free AI chat.** Story Studio, songs, scene prompts, subtitles and the translation in Dubbing needed a Gemini or Claude key. Now a window opens when you have no key: press **Gemini**, **ChatGPT** or **Claude**, paste the request into the free chat, and bring the answer back with one click. The app checks the answer and tells you when something is missing. Press **Later** when you have no time now: the work waits.
- **Gemini is busy? Go on anyway.** When your key gets no answer, or its free limit for today is used up, the same window opens. The free chat writes the text, and automatic captions are made on your computer. You do not have to wait.
- **Automatic captions on your computer.** The Video Editor and Repurpose listen without a key and without internet. The app asks first and downloads a free speech model once.
- **Free AI voices in Repurpose.** 10 voices for 17 languages (not Khmer), on your computer.
- **Music videos without pictures.** Without a Gemini key, **Animate all** lets Google Flow make the clips from the words.
- **Post it yourself.** Review & Post opens the upload page of Facebook, YouTube, TikTok or Instagram, shows the video file and copies the caption. No connection is needed.

With a key everything still runs by itself, as before. Only pictures from Nano Banana Pro, lip-sync, Claude in the Video Editor and your YouTube numbers need one.

### Download
- **Windows**: `CLStudioVDL-1.5.0-portable.exe`: one file, no install. Double-click to start. Or `CLStudioVDL-1.5.0-win-x64.zip`: unzip anywhere, then open `CLStudioVDL.exe` (starts faster than the one-file version). Windows 10 or 11, 64-bit. If Windows shows "Windows protected your PC", click **More info → Run anyway** (the app is not code-signed yet).
- **Mac**: `CLStudioVDL-1.5.0-mac.dmg`: open it and drag CLStudioVDL into Applications. macOS 13 or newer, Apple M chip or Intel.
- Updating from an older version: use the new file instead of the old one. Your settings, keys and projects stay.

## v1.4.0 (2026-12-26)

### New
- **Repurpose finds public videos without a login and without a key.** Write a word, for example *bamboo*, and press **Find videos**. The app searches Wikimedia Commons, NASA and Internet Archive and shows only videos you may change and use on pages that earn money. Press **Use this video**: the app loads the real file, and the line with the creator's name goes into your post by itself. More videos are on **PeerTube**: choose it in **Where**. Everybody can upload there, so the app asks you to look at the page of the video first.
- **Videos that cannot be loaded are marked.** Bilibili, YouTube and some other platforms give their videos to no other app. Their cards now say **Idea only, no file**, and **Use the idea** hands the idea to Story Studio, so you make your own video from it.

### Fixed
- **Mac: no more question for the keychain when the app opens.** Your keys are now in the app's own encrypted file. If you have keys from an older version, the app asks once whether it should move them; then macOS asks one last time.
- **"This model is currently experiencing high demand":** when Google's Gemini is busy, the app waits a little and tries again by itself, for texts also with other Gemini models. Before, it stopped after the first try.
- **All pages fit the window again**, also on a small Mac: the menu on the left is always complete, buttons and fields stand in one line, texts are not cut off, and all buttons have clear icons that look the same on every computer. Every choice in a list can be read, the voices in Dubbing are sorted into women and men, and the post kit shows all tags.

### Download
- **Windows**: `CLStudioVDL-1.4.0-portable.exe`: one file, no install. Double-click to start. Or `CLStudioVDL-1.4.0-win-x64.zip`: unzip anywhere, then open `CLStudioVDL.exe` (starts faster than the one-file version). Windows 10 or 11, 64-bit. If Windows shows "Windows protected your PC", click **More info → Run anyway** (the app is not code-signed yet).
- **Mac**: `CLStudioVDL-1.4.0-mac.dmg`: open it and drag CLStudioVDL into Applications. macOS 13 or newer, Apple M chip or Intel.
- Updating from an older version: use the new file instead of the old one. Your settings, keys and projects stay.

## v1.3.2 (2026-12-25)

### Fixed
- **Gemini key: a clear message instead of code.** Google gives out a new kind of key now (it starts with "AQ."). For a key that was not copied completely, was deleted or is too new, the app showed only the technical answer of Google. Now it says in one sentence what is wrong and what to do. The other errors of Google, Claude and similar services are readable too.
- **A new key is checked as soon as you save it.** And **Test** really asks Gemini for one word now; before, it only read the list of models.

### Download
- **Windows**: `CLStudioVDL-1.3.2-portable.exe`: one file, no install. Double-click to start. Or `CLStudioVDL-1.3.2-win-x64.zip`: unzip anywhere, then open `CLStudioVDL.exe` (starts faster than the one-file version). Windows 10 or 11, 64-bit. If Windows shows "Windows protected your PC", click **More info → Run anyway** (the app is not code-signed yet).
- **Mac**: `CLStudioVDL-1.3.2-mac.dmg`: open it and drag CLStudioVDL into Applications. macOS 13 or newer, Apple M chip or Intel.
- Updating from an older version: use the new file instead of the old one. Your settings, keys and projects stay.

## v1.3.1 (2026-12-24)

### Fixed
- **Google Flow: the sign-in works again.** Google showed "Couldn't sign you in: this browser or app may not be secure", because it does not allow a sign-in inside other apps. Now Flow opens in a window of your own browser (Google Chrome, Edge or Brave). You sign in there once.
- **The app knows the new Google Flow page**, with its new prompt box and agent. Shape, length and start picture are set for you. Clips up to 15 seconds work with the model Omni 1.2 Flash.
- **Your credits are safer**: a prompt that was already sent is never sent a second time by itself. If Flow needs you (sign-in, credits, "unusual activity"), the queue stops, keeps your clips and says why.
- **Repurpose: no more failed jobs for Bilibili and YouTube.** These platforms give no video files to other apps. The app says it before the start now and shows **Attach file**, so you can add the original file.

You need Google Chrome (free: google.com/chrome), Microsoft Edge or Brave on your computer.

### Download
- **Windows**: `CLStudioVDL-1.3.1-portable.exe`: one file, no install. Double-click to start. Or `CLStudioVDL-1.3.1-win-x64.zip`: unzip anywhere, then open `CLStudioVDL.exe` (starts faster than the one-file version). Windows 10 or 11, 64-bit. If Windows shows "Windows protected your PC", click **More info → Run anyway** (the app is not code-signed yet).
- **Mac**: `CLStudioVDL-1.3.1-mac.dmg`: open it and drag CLStudioVDL into Applications. macOS 13 or newer, Apple M chip or Intel.
- Updating from an older version: use the new file instead of the old one. Your settings, keys and projects stay.

## v1.3.0 (2026-12-24)

### New: CLStudioVDL for Mac
- **One file for every Mac**: `CLStudioVDL-1.3.0-mac.dmg` works on Macs with an Apple M chip and with Intel. You need macOS 13 or newer.
- **Everything of the Windows app is in it**: music videos, Story Studio, Video Editor, Repurpose, Dubbing with the free voices, Grow, Review & Post.
- **Made for the Mac**: shortcuts with `⌘`, a menu at the top of the screen, and your videos are saved in `Movies/CLStudioVDL`.
- **The first opening needs one more step**, because the app is not registered with Apple yet: click **Done**, then **System Settings → Privacy & Security → Open Anyway**. The window of the `.dmg` shows it in English and Khmer, and the [User guide](https://github.com/vatanaksambath/CLStudioVDL/blob/main/docs/USER_GUIDE.md#mac) explains every step.

### Better
- **User guide as PDF**: a click on a chapter in the list of contents opens it now, and the PDF has bookmarks.
- **Video Editor**: the buttons Undo and Redo are easier to see.

### Download
- **Windows**: `CLStudioVDL-1.3.0-portable.exe`: one file, no install. Double-click to start. Or `CLStudioVDL-1.3.0-win-x64.zip`: unzip anywhere, then open `CLStudioVDL.exe` (starts faster than the one-file version). Windows 10 or 11, 64-bit. If Windows shows "Windows protected your PC", click **More info → Run anyway** (the app is not code-signed yet).
- **Mac**: `CLStudioVDL-1.3.0-mac.dmg`: open it and drag CLStudioVDL into Applications. macOS 13 or newer, Apple M chip or Intel.
- Updating from an older version: use the new file instead of the old one. Your settings, keys and projects stay.

## v1.2.0 (2026-12-24)

### New: Dubbing, your video in another language
A new page in the menu, **Dubbing**, gives a video new voices in another language, for example English to Khmer, or Khmer to English. The app listens, translates, speaks with new voices and mixes the sound. It is for your own videos and for videos whose owner said yes.
- **Listen**: the app writes down every sentence with its time, finds out who speaks, and if it is a woman or a man. This works on your PC, free and without internet (the first time it downloads 285 MB). Khmer, Lao and Burmese videos get their own model.
- **Translate all** with one click (Gemini or Claude key). The AI knows how much time every sentence has.
- **New voices**
  - **Khmer woman and man** from Microsoft Azure, with your own key. The free plan has 0.5 million letters a month. 23 other languages work too.
  - **30 voices of Google Gemini** with your Gemini key.
  - **10 free voices in 17 languages** (English, Vietnamese, Indonesian, Japanese, Korean, Hindi, Spanish and more) that work on your PC without internet. Khmer is not one of them. You may use these voices in videos that earn money too.
- **Does the voice fit?** Every line shows it, for example `2.5s / 2.8s ✓`. When a voice is too long, one click makes the text shorter and speaks it again.
- **Characters**: every person has a voice, style, pitch, speed, loudness and effect. Add a Hero, Heroine, Narrator or Villain, and give them lines.
- **Your own voice**: speak a line with the microphone, or use a sound file.
- **The old voices go, the music stays.** You can also keep the old sound quietly in the background.
- **Player** with the new voices, the subtitles and the colors as they will be in the finished video. One click plays the original sound.
- **Subtitles in the picture** in one or two languages, **8 color styles** with brightness, contrast, warmth, dark corners and fades, and your **logo**.
- **SRT and VTT**: import subtitles, or save them for YouTube.
- **Export** as MP4 with a progress bar and **Stop**. Then send it to Review & Post or the Video Editor. Nothing is posted by itself.
- **"Voices made with AI"**: Facebook, YouTube and TikTok want to know this. The app writes the line into your post, in the language of the video.
- **The check before posting** knows dubbed videos: it looks at your permission, and it tells you when the same video is already on your Page in another language.

How it works, step by step, and how to get the free key for the Khmer voices: [User guide, chapter 7](https://github.com/vatanaksambath/CLStudioVDL/blob/main/docs/USER_GUIDE.md#7-dubbing-your-video-in-another-language).

### New: the menu in Khmer
Click **ខ្មែរ** at the bottom of the menu. The menu and the Dubbing page are then in Khmer. The other pages are still in English.

### Fixed
- **Review & Post**: when another video arrived or another post was saved, the text that you were typing got lost and all videos loaded again. Now everything stays, and you see the whole post text.
- **Repurpose**: a text field that you had emptied stayed empty on the screen when Undo or the AI wrote a new text into it.

### Download
- `CLStudioVDL-1.2.0-portable.exe`: one file, no install. Double-click to start.
- `CLStudioVDL-1.2.0-win-x64.zip`: unzip anywhere, then open `CLStudioVDL.exe` (starts faster than the one-file version).
- Windows 10 or 11, 64-bit. If Windows shows "Windows protected your PC", click **More info → Run anyway** (the app is not code-signed yet).
- Updating from an older version: use the new file instead of the old one. Your settings, keys and projects stay.

## v1.1.2 (2026-12-24)

Videos from an iPhone, Douyin and many cameras are often saved as "HEVC". Many PCs cannot show such a video inside the app: the export was fine, but the preview stayed black. This version fixes that.

### New
- **The preview works with every video.** When your PC cannot show a video (HEVC, ProRes, old camera formats) or cannot play its sound (Dolby, Apple Lossless), the app makes a small copy for the preview by itself. A note shows how far it is. This takes a few seconds. **Your exports always use the original file** in full quality. It works in the Video Editor, Repurpose and Shorts. Old copies are deleted automatically.

### Fixed
- **Nothing gets lost while the app is busy**: changes you made in the Video Editor while automatic captions or a big import were still running could disappear. Now they stay. While Claude works on an edit, the app asks you to wait.
- **"Delete?" and other questions** count only for the project they are about, also when another project opens at that moment.
- **Right song length**: some MP3 and AAC files do not say how long they are, and the app guessed wrong. Now it reads the real length.
- **iPhone 16 videos and screen recordings with two sound tracks**: every tool uses the same (first) sound track.
- **Old camera and TV recordings** (interlaced video) have no stripes on moving things any more.
- **Remove silences** also finds the quiet part at the start of a recording whose sound begins late.

### Download
- `CLStudioVDL-1.1.2-portable.exe`: one file, no install. Double-click to start.
- `CLStudioVDL-1.1.2-win-x64.zip`: unzip anywhere, then open `CLStudioVDL.exe` (starts faster than the one-file version).
- Windows 10 or 11, 64-bit. If Windows shows "Windows protected your PC", click **More info → Run anyway** (the app is not code-signed yet).
- Updating from an older version: use the new file instead of the old one. Your settings, keys and projects stay.

## v1.1.1 (2026-12-24)

This version makes the app work with more kinds of files. If you edit phone videos, screen recordings or photos, please update.

### New
- **GIF** pictures in the Video Editor and in Repurpose (extra shots, reaction window). They move, and start again when they end. BMP, JFIF and AVIF pictures work too.
- **Clear message when a file cannot be used**: the Video Editor tells you which file was not added, and why. Before, this was only written in the Log.
- **Reverse** works on clips of any length (before: up to 60 seconds).

### Fixed
- **Sound and captions in time**: in some recordings the sound starts later than the picture. In the Video Editor this sound came too early, and automatic captions too (also in Repurpose). Now everything stays in its place.
- **True colors**: photos in the Video Editor, music videos and long mixes had slightly wrong colors (for example darker greens). Now they look like the original.
- **iPhone HDR videos** have normal colors in every tool. Before, only Repurpose did this.
- **Right shape**: videos from some old cameras looked squeezed in the Video Editor.
- **Recordings from a browser** (webm files that do not say how long they are) can be imported.
- **See-through pictures** (PNG) stand on the background color you chose. Before, a hidden color could show.
- The export no longer stops when the whole edit is silent and shorter than 3 seconds, or when a picture has signs like `%03d` in its name.
- If you moved or deleted a file after you added it, the export now says which clip needs it.

### Download
- `CLStudioVDL-1.1.1-portable.exe`: one file, no install. Double-click to start.
- `CLStudioVDL-1.1.1-win-x64.zip`: unzip anywhere, then open `CLStudioVDL.exe` (starts faster than the one-file version).
- Windows 10 or 11, 64-bit. If Windows shows "Windows protected your PC", click **More info → Run anyway** (the app is not code-signed yet).
- Updating from an older version: use the new file instead of the old one. Your settings, keys and projects stay.

Looking for Repurpose, the new page that makes many short clips from one video? Read [what is new in 1.1.0](https://github.com/vatanaksambath/CLStudioVDL/releases/tag/v1.1.0).

## v1.1.0 (2026-12-24)

### New: Repurpose, many short clips from one video
A new page in the menu, **Repurpose**, turns one long or wide video into 1 to 10 portrait clips (9:16, 1080×1920) for TikTok, Instagram Reels and Facebook Reels. It is for your own videos, licensed videos and videos whose creator said yes.
- **Add videos**: drop files, paste links, or search on YouTube, Bilibili, TikTok, Instagram, Facebook, Douyin, Kuaishou, Xiaohongshu and in your licensed libraries.
  - Works at once: your own files, Bilibili's popular list, and the title and picture of TikTok and YouTube links.
  - YouTube search needs a free key. Your own Facebook Page and Instagram need your Facebook token.
  - Search on TikTok, Douyin, Kuaishou, Xiaohongshu and Instagram needs your own TikHub key (a paid service of another company).
- **Check rights first**: every found video waits in a list until you say how you may use it (my own, license, the creator said yes, public domain) and write the proof. Until then the app does not download or edit it.
- **Download one or many**: progress for each video, stop, and retry for only what failed.
- **Clips by themselves**: 15, 30 or 60 seconds, or "Smart", which looks for the best moments. Clips never overlap.
- **Fits the phone**: the picture follows the person's face, or shows a blurred background, or two views on one screen. Texts stay away from the apps' buttons, and the hook does not cover a face.
- **Your own touch**: three styles (Light cut, Commentary, Full remix), a hook that also shows on the cover, captions in 4 looks (Khmer too), translation (for example Chinese to English or Khmer), AI voice or your own recorded voice, extra shots, a reaction window, music that gets quieter while somebody speaks, an end card.
- **Check and change each clip**: cut, picture, texts, captions and voice, with a preview of what the apps cover. A checklist looks at rights, credit, AI label, captions, sound and more.
- **Export**: a ZIP with the videos, subtitles, post texts with hashtags and a list for Excel. Or send a clip to Review & Post or the Video Editor. Nothing is posted by itself.
- **Rights stay with the video**: the monetization check in Review & Post knows these clips, also when you change them in the Video Editor or cut them into Shorts. If the permission has ended, the post is stopped. If the creator's name is missing in the caption, it tells you.

### New: Auto-fetch
Saved searches (words, hashtag, niche, creator or trending) that run every few hours or at a fixed time while the app is open. New videos go to the list "Check rights". Nothing is downloaded or posted by itself.

### New: local API for your own tools
Programs on your computer (n8n, scripts) can search, download, make clips and get the ZIP. It is off until you switch it on, works only on your own computer and needs a key. Rights are still confirmed by you in the app. See the [API page](https://github.com/vatanaksambath/CLStudioVDL/blob/main/docs/API.md).

### Fixed
- Video Editor: in a small window the buttons under the preview (Zoom, Split, Delete) were cut off. Now every button fits, on every page.
- "Open Settings → Connections" always goes to the right place on the page.

### Good to know
- Automatic captions, translation, hooks and the AI voice need a Gemini key. Without a key you still get clips with simple texts, and you can type the captions yourself.
- YouTube, Bilibili and other people's Facebook videos cannot be downloaded in the app. Ask the owner for the file and press **Attach file**.
- The connections to other services (YouTube, Facebook, TikHub, your own server) were tested with test copies of these services, not yet with real accounts. After you add a key, press **Test** in Repurpose → Sources first. If something does not work, tell us.
- The keyboard shortcuts `Ctrl + 1 … 9` follow the menu. Repurpose is number 5, so the pages after it moved by one.

### Download
- `CLStudioVDL-1.1.0-portable.exe`: one file, no install. Double-click to start.
- `CLStudioVDL-1.1.0-win-x64.zip`: unzip anywhere, then open `CLStudioVDL.exe` (starts faster than the one-file version).
- Windows 10 or 11, 64-bit. If Windows shows "Windows protected your PC", click **More info → Run anyway** (the app is not code-signed yet).
- Updating from an older version: use the new file instead of the old one. Your settings, keys and projects stay.

## v1.0.2 (2026-12-24)

### Fixed: Gemini works again
Google changed its Gemini service this year. With a Gemini key, version 1.0.1 could answer with "model not found". This version fixes it. If you use a Gemini key, please update.
- **Songs, stories, ideas, titles and lyric timing** with the standard Gemini model work again.
- **Pictures**: Nano Banana Pro has a new name at Google. The app uses the new name now and changes your saved setting by itself.
- **Paid videos with a Gemini key**: Google closed Veo there and replaced it with **Gemini Omni** (3 to 15 seconds, sound included). Choose it in Settings → Music video → *Animate with* → *Gemini Omni*. A paid video is asked for only once, never twice by itself.
- Google Flow (Veo) with your Google AI Pro/Ultra account is not changed. It stays the standard way to make the videos.

### New picture models to choose from
- Nano Banana 3 (the newest), Nano Banana 2.1 (fast) and Nano Banana 2 Lite (lowest cost), in Settings → Music video → *Picture model*.

### Better test button
- Settings → Connections → Gemini → **Test** now shows if your key has the text model, the picture model and the video model you chose.

### Download
- `CLStudioVDL-1.0.2-portable.exe`: one file, no install. Double-click to start.
- `CLStudioVDL-1.0.2-win-x64.zip`: unzip anywhere, then open `CLStudioVDL.exe` (starts faster than the one-file version).
- Windows 10 or 11, 64-bit. If Windows shows "Windows protected your PC", click **More info → Run anyway** (the app is not code-signed yet).
- Updating from an older version: use the new file instead of the old one. Your settings, keys and projects stay.

## v1.0.1 (2026-12-23)

### Fixed
- Thumbnails, Shorts, compilations and two-language subtitles now work when a folder or file name has an apostrophe (for example `Zara's videos`). Before, they stopped with an "ffmpeg failed" message.

### Safer releases
- Every version is now tested on a real Windows computer before it is published: the app must start, export a video with a title, and make thumbnails and a compilation.

New here? Everything the app can do is listed under [v1.0.0](https://github.com/vatanaksambath/CLStudioVDL/releases/tag/v1.0.0).

### Download
- `CLStudioVDL-1.0.1-portable.exe`: one file, no install. Double-click to start.
- `CLStudioVDL-1.0.1-win-x64.zip`: unzip anywhere, then open `CLStudioVDL.exe` (starts faster than the one-file version).
- Windows 10 or 11, 64-bit. If Windows shows "Windows protected your PC", click **More info → Run anyway** (the app is not code-signed yet).
- Updating from 1.0.0: use the new file instead of the old one. Your settings, keys and projects stay.

## v1.0.0 (2026-12-23)

The first public release.

### New in this version
- **Target countries with high ad rates (CPM).** Pick the countries you want views from: US, Canada, UK, Australia, New Zealand, Ireland, Germany, Switzerland, Austria, Norway, Sweden, Denmark, Finland, Netherlands, Belgium, France, Japan, Singapore, UAE. One click for "English, high CPM", "Europe, high CPM" or "Top CPM worldwide".
  - Trends come from every chosen country (YouTube trending music, your niche on YouTube, Google Trends). The same trend in several countries is shown once, with all its countries.
  - Ideas, titles and tags are written for those countries.
  - The post kit adds the title and description translated into your countries' languages (German, French, Norwegian, Swedish, Danish, Dutch, Finnish…) for YouTube Studio → Translations.
  - Subtitle languages follow your countries.
  - The best posting times are worked out for all your countries together and shown in each country's local time (calendar, Home, Review).
  - Analytics shows your countries with a rough ad-rate tier and where to see views and earnings per country.
- **New modern design** with light and dark mode, a clean font, icons and a grouped menu.
- **Home page**: one big "New music video" button, drop a song to start, quick actions, a setup checklist, your recent projects and what is planned next.
- **Setup guide on first start**: choose your countries and niche, add and test your AI keys, sign in to Google Flow.
- **Simple and Pro mode**: Simple hides the advanced options. Pro shows everything.
- **Step bar for music videos**: see which steps are done, jump to any step, "Next" buttons. The bar stays on screen while you scroll.
- **Friendly messages** instead of pop-ups, with a hint on how to fix each problem and a button to the right place.
- **Drag and drop** files from your computer: songs (Home, Music Video), character pictures, videos into the Video Editor, the post kit and compilations, logos and intro/outro clips into brand kits.
- **Brand kit live preview** (logo place and size, watermark, lyric colors).
- **Keyboard shortcuts**: press `?` to see them. `Ctrl+1…9` opens the pages in the menu.
- **Updates**: the app tells you when a new version is ready and shows what changed. A "User guide" button opens this guide.
- **Smaller download**: only the video tool (ffmpeg) is packed next to the app; everything else is built in.

### Everything in the app
- **Music Video**: write the song for Suno with AI (Gemini or Claude), drop the MP3, beat and tempo detection, automatic lyric timing, scene pictures with Nano Banana Pro, animation with your Google Flow (Veo) account, cuts on the beat, karaoke lyrics, color looks, a 30–60 s chorus clip. Two videos from one song: 9:16 for TikTok / Reels / Shorts and 16:9 for YouTube.
- **Lip-sync**: singing close-ups where the character's mouth follows the song (fal.ai or Kling, your own key).
- **Video Editor**: timeline with video, picture, text and music tracks, split, trim, speed, transitions, filters, captions from the lyrics, long videos, export up to 4K. **Claude in the editor** does the edit for you from one sentence and can undo everything.
- **Grow**: trends and AI video ideas, post kit (A/B titles, description with chapters, tags, hashtags, pinned comment, captions), thumbnails, automatic Shorts from the best moments, subtitles in many languages and a two-language video, song rights record, music release files, 30–60 minute compilations with chapters, content calendar, analytics with monetization goals, brand kits.
- **Review & Post**: nothing is posted without your OK. Each video gets a monetization check first (song rights, AI label, reused content, caption problems). Post now or schedule on your Facebook Page.
- **Story Studio + Batch queue**: write story episodes with one locked character and send every shot to Google Flow in a queue.
- **Settings → Connections**: your own accounts and keys (Google Flow, Gemini, Claude, fal.ai, Kling, Facebook Page, YouTube Data API), each with a Test button. Keys are encrypted on your computer.

### Download
- `CLStudioVDL-1.0.0-portable.exe`: one file, no install. Double-click to start.
- `CLStudioVDL-1.0.0-win-x64.zip`: unzip anywhere, then open `CLStudioVDL.exe` (starts faster than the one-file version).
- Windows 10 or 11, 64-bit. The app is not code-signed yet: if Windows shows "Windows protected your PC", click **More info → Run anyway**.
