# What's new in CLStudioVDL

Every version is published on the [Releases page](https://github.com/vatanaksambath/CLStudioVDL/releases) with a portable Windows app (no install needed).
Read the [User guide](docs/USER_GUIDE.md) to get started.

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
