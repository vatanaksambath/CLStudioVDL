# CLStudioVDL user guide

CLStudioVDL makes AI music videos and story videos, then helps you grow your page: trends, titles, thumbnails, Shorts, subtitles, a posting plan and a safety check before every post. It works with **your own** accounts (Google Flow / Veo, Gemini, Claude, Facebook, YouTube), so you keep full control.

**Contents**
1. [Download and start](#1-download-and-start)
2. [First start: the setup guide](#2-first-start-the-setup-guide)
3. [The screen](#3-the-screen)
4. [Make a music video (step by step)](#4-make-a-music-video-step-by-step)
5. [Video Editor and Claude](#5-video-editor-and-claude)
6. [Grow: ideas, post kit, calendar, analytics](#6-grow-ideas-post-kit-calendar-analytics)
7. [Review & Post](#7-review--post)
8. [Story Studio, Flow account and Batch queue](#8-story-studio-flow-account-and-batch-queue)
9. [Settings and your keys](#9-settings-and-your-keys)
10. [High-paying countries (CPM)](#10-high-paying-countries-cpm)
11. [Rules that keep your page safe](#11-rules-that-keep-your-page-safe)
12. [Problems and fixes](#12-problems-and-fixes)
13. [Updates](#13-updates)

---

## 1. Download and start

1. Open the [Releases page](https://github.com/vatanaksambath/CLStudioVDL/releases) and take the newest version.
2. Download one of these:
   - **`CLStudioVDL-<version>-portable.exe`**: one file, nothing to install. Double-click it to start.
   - **`CLStudioVDL-<version>-win-x64.zip`**: unzip it to a folder (for example `D:\CLStudioVDL`), then open `CLStudioVDL.exe`. This one starts faster.
3. The first time, Windows may say **"Windows protected your PC"** (the app is not code-signed yet). Click **More info → Run anyway**.

You need Windows 10 or 11 (64-bit) and an internet connection.

**Where your work is saved**
- Your settings and encrypted keys: your Windows user folder (`%APPDATA%\CLStudioVDL`). They stay when you update the app.
- Your projects and videos: `Documents\CLStudioVDL` (change it in **Settings → Generation → Output folder**). In Music Video, the **Folder** button opens the project's folder.

---

## 2. First start: the setup guide

The setup guide opens the first time you start the app. It takes about two minutes. You can open it again later with the **?** button at the bottom of the menu.

![Setup guide: welcome](screenshots/00a-setup-welcome.png)

1. **Your countries.** Pick the countries you want views from. Countries with high ad rates (CPM) pay more for every 1,000 views. Use a quick button ("English, high CPM", "Europe, high CPM", "Top CPM worldwide") or click countries one by one. The **first** country is your main market: posting times are shown in its time zone. Also type your niche (for example "jungle bamboo building, calm nature songs").

   ![Choose your countries](screenshots/00b-setup-countries.png)

2. **AI keys.** Paste your Gemini key (needed) and your Claude key (optional), then press **Test**. See [Settings and your keys](#9-settings-and-your-keys) for where to get them.

   ![AI keys](screenshots/00c-setup-ai-keys.png)

3. **Accounts.** Click **Open Flow and sign in**. A Google Flow window opens: sign in with the Google account that has Google AI Pro or Ultra. The login is remembered. You can also add a YouTube Data API key here.

   ![Accounts](screenshots/00d-setup-accounts.png)

4. **Ready.** Click **New music video** to start, or **Go to Home**.

---

## 3. The screen

![Home](screenshots/00e-home.png)

**Menu (left)**
- **Home**: start here. The big **New music video** button, a place to drop a song, quick actions, the setup checklist, your recent videos and what is planned next.
- **Create**: Music Video, Story Studio, Video Editor.
- **Grow & publish**: Grow (trends, post kit, calendar, analytics, brand kits) and Review & Post.
- **Automation**: Flow account and Batch queue.
- **Settings** and **Log** (Log shows in Pro mode).

**At the bottom of the menu**
- **Simple / Pro**: Simple hides the advanced options. Pro shows everything. Start with Simple.
- Sun / moon: **light or dark mode**.

  ![Light mode](screenshots/00f-home-light.png)

- Keyboard: **keyboard shortcuts** (or press `?`).
- **?**: open the setup guide again.
- Book: open this **user guide**.
- Download arrow: **check for a new version**.

**Messages.** Short messages appear at the bottom right. Green = done, yellow = please check, red = a problem with a hint on how to fix it (often with a button that takes you to the right place).

**Drag and drop.** You can drag files from your computer into the app: a song onto Home or Music Video step 2, character pictures onto step 4, videos onto the Video Editor, the post kit or a compilation, a logo or intro clip onto a brand kit.

**Keyboard shortcuts** (press `?` to see them all)

| Keys | What it does |
|---|---|
| `Ctrl + 1 … 9` | Open a page in the menu |
| `Space` | Play / pause (Video Editor) |
| `S` | Split the clip at the playhead (Video Editor) |
| `Delete` | Delete the selected clip or text |
| `Ctrl + Z` / `Ctrl + Y` | Undo / redo |
| `Ctrl + D` | Duplicate a clip |
| `Shift + ← / →` | Back / forward 1 second |
| `Esc` | Close a window |

![Keyboard shortcuts](screenshots/18b-keyboard-shortcuts.png)

---

## 4. Make a music video (step by step)

Open **Music Video** and click **New** (or **New music video** on Home). The step bar at the top shows the five steps. A green check means the step is done. Click a step to jump to it, or use the **Next** button at the bottom of each step.

![Music video steps](screenshots/18c-music-steps.png)

### Step 1: Song
1. Write the **song idea** in Khmer or English (the song will be in English). Example: *"A woman builds her bamboo home alone in the jungle and finds peace there."*
2. Check the **main character** text. It is used in every scene, so the character looks the same everywhere (face, hair, clothes).
3. Choose genre, mood, voice and length, then click **Write song**.
4. You get the title, the **Style of Music** and **Exclude styles** for Suno, the **lyrics**, a Facebook caption with hashtags and a YouTube title. Change anything you like and click **Save changes**.
5. Click **Open suno.com**, paste the style and the lyrics into Suno (Custom mode) and make the song.

![Song kit](screenshots/04a-music-song-kit.png)

> Suno songs made on the **free** plan cannot be used to earn money. Use Suno Pro or Premier for songs you will monetize.

### Step 2: Song file
Download the MP3 (or WAV) from Suno and drop it into the box, or click **Choose file**. The app finds the tempo (BPM), the beats and the song parts.

![Song file and beats](screenshots/04b-music-beats.png)

### Step 3: Lyrics timing
- **Auto-time (Gemini listens)**: the AI listens to the song and times every line. Best choice.
- **Spread evenly**: a quick start that you can fix by hand.
- **Tap to sync**: the song plays; press `Space` when each line starts (`Backspace` = back one line, `Esc` = stop).

Suno sometimes changes words. Fix the lyrics in step 1 first, then time them.

![Lyrics timing](screenshots/04c-music-lyrics-sync.png)

### Step 4: Scenes (pictures and animation)
1. Add 1–3 **character reference pictures** (drag them in, or click **Add picture**). They keep the same face in every scene.
2. Choose **Videos to make**: Portrait 9:16 (TikTok, Reels, Shorts) and/or Landscape 16:9 (YouTube). With both, you get two videos from the same song, each framed for its screen.
3. Click **Plan scenes (AI prompts)**. Every scene gets a picture prompt and a motion prompt. You can edit any prompt.
4. Click **Make all pictures** (Nano Banana Pro, uses your Gemini key), then **Animate all** (your Google Flow / Veo account, or the option chosen in Settings).
5. Singing close-ups can get **lip-sync**, so the character's mouth follows the song. Click **Lip-sync singing scenes** (needs a fal.ai key, or Kling for Kling clips). Each lip-sync is a paid job.

![Scenes](screenshots/04d-music-scenes-lipsync.png)

### Step 5: Edit & export
Choose the quality, color look and lyric style (karaoke, big bold, minimal, lyric card), position, size and colors, and your watermark. Then:
- **Quick preview**: a fast low-quality check.
- **Render final video**: the full video(s), cut on the beat with the lyrics on screen. You can also get a 30–60 second chorus clip for Reels.
- **Open in Video Editor**: fine-tune every cut, text and sound.
- **Publish kit**: titles, tags, thumbnails, Shorts and subtitles (see Grow).
- **Send to Review** (under each finished video): puts it in Review & Post. Nothing is posted until you approve it.

![Export](screenshots/04e-music-export.png)

---

## 5. Video Editor and Claude

![Video Editor](screenshots/06a-editor-timeline-inspector.png)

- **＋ New** makes an empty edit (choose the shape next to it: 9:16, 16:9, 1:1 or 4:5). **Import media** (or drag files in) adds videos, pictures and songs. From Music Video, **Open in Video Editor** brings the whole music video in, already cut on the beat.
- The **timeline** has video, picture, text and music tracks. Drag clips to move them, drag their edges to trim, press `S` to split.
- Select a clip or a text to change it on the right (**Edit** tab): speed, volume, filter, color, transition, text style and animation. The **Project** tab sets the shape, background and size.
- Tools: **＋ Text / title**, **Remove silences**, **Auto captions** (Gemini listens and writes timed captions), **Fit music to video**, **Fade between all clips**.
- **Export MP4**: Draft (fast), Standard or High quality, up to 4K. Long videos are fine. After the export, **Send to Review & Post** puts it in the posting queue.

**Claude in the editor.** Open the **Claude** tab on the right and write what you want in one sentence, for example *"Cut the pauses, add a hook title in the first 3 seconds, warm look, soft fades."* Press **Send** (or `Ctrl + Enter`). Claude looks at your timeline and does the edit. If you do not like it, press undo (↶ or `Ctrl + Z`). (Needs a Claude key.)

![Claude in the editor](screenshots/07-editor-claude-assistant.png)

---

## 6. Grow: ideas, post kit, calendar, analytics

Grow helps you choose what to make and how to post it. **Nothing is posted from Grow**: videos go to Review & Post and wait for your OK.

### Ideas & trends
1. Tick the sources: YouTube trending music, the top YouTube videos for your niche (last 30 days), Google Trends. They are checked in **every country you chose**. A trend seen in several countries shows all of them.
2. TikTok has no public trends API: open TikTok Creative Center → Trends and paste songs or hashtags into the box.
3. Click **Find trends**, then **Suggest ideas**. Each idea has a title, a song theme, a hook for the first 3 seconds and why it should work.
4. **Make this song** opens a new music project with the idea. **Plan a week with the ticked ideas** puts them into the calendar.

![Trends and ideas](screenshots/12a-grow-trends-ideas.png)

### Post kit
Choose a video (or drop any video file), then:
- **Make post kit**: three title options to test (A/B/C), a YouTube description with chapters, tags, hashtags, a pinned comment and captions for Facebook and TikTok. It also gives the **title and description translated** into your countries' languages: paste them in YouTube Studio → your video → **Translations**.
- **Thumbnails**: YouTube size (1280×720) and a cover, with your text. Optionally a new AI picture (paid).
- **Shorts**: the app finds the best moments (chorus, energy) and cuts 15–60 second Shorts with a hook and captions.
- **Subtitles**: `.srt` files in the languages you tick (by default, your countries' languages) and an optional two-language video.
- **Song rights**: record the Suno plan, date and song link. The safety check uses it.
- **Brand**: put your brand kit on this project.
- **Music release**: the files for a music distributor (WAV, cover 3000×3000, lyrics, details).

![Post kit](screenshots/13a-grow-post-kit.png)

### Compilation
Make one long video (30–60 minutes) from your own videos, with smooth fades, a "now playing" title and YouTube chapters. Long videos get more ad breaks. Drag videos in, set the order, click **Make compilation** and copy the chapters into the description.

![Compilation](screenshots/15-grow-compilation.png)

### Calendar
Choose the start day, the number of days and videos per day, and the platforms. Click **Plan**: videos are spread over the days at the **best times for your countries** (shown in your main market's time, plus the same moment in other countries). Then, for the ticked rows:
1. **Make music projects + song text for Suno**
2. **Make the videos** (pictures, Flow clips, render; uses your AI credits)
3. **Send Facebook videos to Review with their time**

![Calendar](screenshots/16a-grow-calendar.png)

### Analytics
Click **Refresh numbers** to see your YouTube and Facebook numbers, your progress toward the monetization goals, what works best (Shorts or long videos, best length, best time) and your top videos. The **countries** box shows each target country with a rough ad-rate tier and your posting times there. Views and earnings **per country** are only in your own dashboards: YouTube Studio → Analytics → Audience, and Meta's Insights → Audience (buttons are there).

![Analytics](screenshots/16b-grow-analytics.png)

### Brand kits
A brand kit keeps your look the same in every video: name, watermark (@page), lyric colors, logo (place and size), intro and outro clips, the character (name, look, reference pictures), the style of every scene and hashtags that are always added. The live preview shows how it looks.

![Brand kit](screenshots/14b-grow-brand-form.png)

---

## 7. Review & Post

Every finished video waits here. **Nothing is posted until you click Approve & post.**

1. Read and change the caption and title.
2. Click **Check before posting**. The monetization check looks at the song rights, the AI label, reused content, risky words in the caption and more. A red item blocks posting until you fix it. Yellow items need your OK.
3. Leave the time empty to post now, or choose a time (the list shows good times for your countries).
4. Click **Approve & post**. The video goes to your Facebook Page (now, or scheduled).

For YouTube, TikTok and Instagram, use the files and text from the post kit and post them yourself.

![Review & Post](screenshots/17-review-safety-check.png)

---

## 8. Story Studio, Flow account and Batch queue

- **Flow account**: open the Flow window and sign in once with your Google AI Pro/Ultra account. The cards show if the window is open, signed in and ready.
- **Story Studio**: write an idea and the character's look, choose a format and the number of episodes and shots, click **Write story**. Then **Send all shots to queue**.
- **Batch queue**: every prompt becomes one Flow clip made with your account. Click **Start**. You can pause, retry failed ones and open the output folder.

![Story Studio](screenshots/02-story-studio.png)

---

## 9. Settings and your keys

![Settings](screenshots/10-settings.png)

**Connections.** Each service uses your own account. Paste a key, press **Test**, then **Save settings**. Keys are encrypted on your computer and only sent to that service.

| Service | What it is for | Where to get it |
|---|---|---|
| Google Flow (Veo) | Animates the scenes with your Google AI Pro/Ultra plan | No key: sign in in the Flow window |
| Gemini API | Pictures (Nano Banana Pro), lyric timing, songs, ideas, translations | aistudio.google.com → Get API key |
| Claude API (optional) | Claude in the Video Editor, best stories and songs | platform.claude.com → API keys |
| fal.ai (optional) | Lip-sync for Flow / Veo clips | fal.ai → Dashboard → Keys |
| Kling (optional, Pro mode) | Animation and lip-sync with Kling | Kling developer console → API keys |
| Facebook Page | Posting after your approval | Page ID + a Page access token with `pages_manage_posts`, `pages_read_engagement`, `publish_video` |
| YouTube Data API (optional) | Trends and your channel's numbers | Google Cloud Console → enable "YouTube Data API v3" → Credentials → API key. Free: 10,000 units a day |

**Target countries.** Pick or change your countries here at any time (right-click a country to make it the main one). **Use the best times** fills in the posting times for them. Subtitle languages follow your countries (you can change them).

**Music video settings.** Picture model (Nano Banana Pro is best), what animates the scenes (Google Flow / Veo, Gemini Omni through the Gemini API, Kling, or a free slow zoom), which videos to make for new projects, and lip-sync.

> Some options cost money on your own accounts: Nano Banana Pro pictures (about $0.13 each), Gemini Omni videos, Kling and fal.ai. The app always asks before a paid job.

---

## 10. High-paying countries (CPM)

CPM is what advertisers pay for 1,000 ad views. It is much higher in some countries, so the same number of views can earn several times more. The app helps you reach those viewers:

- **Trends** come from each chosen country.
- **Ideas, titles and tags** are written for those countries; the post kit adds tags in their languages.
- **Translated titles and descriptions** (YouTube Studio → Translations) and **subtitles** let people in Germany, Norway, France and other countries find and watch your videos.
- **Posting times** are the best hours for all your countries together. The calendar shows each time in your main market and in other countries.

| Tier (rough guide) | Countries |
|---|---|
| Top | United States, Australia, Norway, Switzerland |
| High | Canada, United Kingdom, Germany, New Zealand, Ireland, Denmark, Sweden, Netherlands, Austria, Finland, Belgium |
| Medium | France, Japan, Singapore, United Arab Emirates |

The tiers are only a guide: real CPM changes with the niche, the season (higher before Christmas) and the platform.

**Tips**
- Songs in English with strong pictures and few words on screen work in all these countries.
- Add subtitles in your countries' languages and the translated title and description.
- Post at the times the app suggests, 1–2 videos a day, and keep the same character and look (brand kit).
- Make Shorts from your best moments, and a long compilation every few weeks for watch time.

---

## 11. Rules that keep your page safe

- **You approve every post.** The app never posts by itself.
- **Use your own content.** The app makes original songs and videos. Do not re-upload other people's videos: it breaks platform rules and stops monetization.
- **Song rights.** Use a paid Suno plan for songs you will monetize and record it in Post kit → Song rights. The app never logs in to Suno (no ban risk): you make the song on suno.com and drop the file in.
- **AI label.** Keep "Music and video made with AI" in captions (Settings → Facebook Page), and use the platforms' AI label when they ask.
- **Your keys stay yours.** They are encrypted on your computer and only sent to their own service.

---

## 12. Problems and fixes

| Problem | Fix |
|---|---|
| "Windows protected your PC" | Click **More info → Run anyway** (the app is not code-signed yet). |
| Antivirus stops the portable `.exe` | Use the `.zip` version instead. |
| "No Gemini API key" / "Add a key in Settings" | Settings → Connections: paste the key, press **Test**, then **Save settings**. |
| "Flow window is closed" or clips do not start | Flow account → **Open Flow window** and sign in with your Google AI Pro/Ultra account. |
| "Quota exceeded" (YouTube) | The free daily quota is used up. It resets at midnight Pacific time (about 3 PM in Cambodia). |
| Lyrics are early or late | Fix the words in step 1, then **Auto-time** again, or use **Tap to sync**. |
| The tempo (BPM) looks wrong | Switch to Pro mode and use **÷2** or **×2** in step 2. |
| No translated titles in the post kit | Add a Gemini or Claude key. |
| Rendering is slow | Close other apps, use **Quick preview** while you work, and Draft quality in the editor. |
| A red message you do not understand | Read the hint under it, or open **Log** (Pro mode) and send it to support. |

---

## 13. Updates

The app checks for a new version when it starts. When one is ready, a message shows a **Download** button. You can also click the download arrow at the bottom of the menu.

To update: download the new portable `.exe` (or `.zip`) from the [Releases page](https://github.com/vatanaksambath/CLStudioVDL/releases) and use it instead of the old one. Your settings, keys and projects stay. After an update, the app shows **What's new**. Every change is listed in the [changelog](../CHANGELOG.md).
