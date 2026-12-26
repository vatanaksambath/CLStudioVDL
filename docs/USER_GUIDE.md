# CLStudioVDL user guide

CLStudioVDL makes AI music videos and story videos, cuts long videos into short 9:16 clips, gives videos new voices in other languages (Khmer too), then helps you grow your page: trends, titles, thumbnails, Shorts, subtitles, a posting plan and a safety check before every post. It works with **your own** accounts (Google Flow / Veo, Gemini, Claude, Azure Speech, Facebook, YouTube), so you keep full control.

**Contents**
1. [Download and start](#1-download-and-start)
2. [First start: the setup guide](#2-first-start-the-setup-guide)
3. [The screen](#3-the-screen)
4. [Make a music video (step by step)](#4-make-a-music-video-step-by-step)
5. [Video Editor and Claude](#5-video-editor-and-claude)
6. [Repurpose: many short clips from one video](#6-repurpose-many-short-clips-from-one-video)
7. [Dubbing: your video in another language](#7-dubbing-your-video-in-another-language)
8. [Grow: ideas, post kit, calendar, analytics](#8-grow-ideas-post-kit-calendar-analytics)
9. [Review & Post](#9-review--post)
10. [Story Studio, Flow account and Batch queue](#10-story-studio-flow-account-and-batch-queue)
11. [Settings and your keys](#11-settings-and-your-keys)
12. [High-paying countries (CPM)](#12-high-paying-countries-cpm)
13. [Rules that keep your page safe](#13-rules-that-keep-your-page-safe)
14. [Problems and fixes](#14-problems-and-fixes)
15. [Updates](#15-updates)

---

## 1. Download and start

1. Open the [Releases page](https://github.com/vatanaksambath/CLStudioVDL/releases) and take the newest version.
2. Download the file for your computer:

| Computer | File |
|---|---|
| **Windows** 10 or 11 (64-bit) | **`CLStudioVDL-<version>-portable.exe`**: one file, nothing to install |
| Windows, starts faster | **`CLStudioVDL-<version>-win-x64.zip`** |
| **Mac** with macOS 13 or newer | **`CLStudioVDL-<version>-mac.dmg`**: works on every Mac, Apple M chips and Intel |

You also need an internet connection.

### Windows

1. Double-click the portable `.exe`. Or unzip the `.zip` to a folder (for example `D:\CLStudioVDL`) and open `CLStudioVDL.exe`.
2. The first time, Windows may say **"Windows protected your PC"** (the app is not code-signed yet). Click **More info → Run anyway**.

### Mac

1. Open the `.dmg` file. Drag **CLStudioVDL** into **Applications**.

   ![The window of the .dmg file](screenshots/00g-mac-dmg.png)

2. Open **CLStudioVDL** in the Applications folder. macOS first checks the app; this can take a minute or two. Then it says **"CLStudioVDL" Not Opened**, because the app is not registered with Apple yet. Click **Done** (not "Move to Trash").
3. Open **System Settings → Privacy & Security** and scroll down to **Security**. Next to *"CLStudioVDL" was blocked to protect your Mac* click **Open Anyway**. The button stays there for about one hour after step 2.

4. macOS asks one more time. Click **Open Anyway** again (not the blue button "Move to Trash") and type the password of your Mac.

   ![Click Done, then Open Anyway, then Open Anyway again](screenshots/00h-mac-first-opening.png)

You do this only one time for each version. After that the app opens like every other app.

### Where your work is saved

- Your settings and encrypted keys: on Windows in `%APPDATA%\CLStudioVDL`, on a Mac in `~/Library/Application Support/CLStudioVDL`. They stay when you update the app.
- Your projects and videos (the **output folder**): on Windows `Documents\CLStudioVDL`, on a Mac `Movies/CLStudioVDL` (change it in **Settings → Generation → Output folder**). In Music Video, the **Folder** button opens the project's folder.

---

## 2. First start: the setup guide

The setup guide opens the first time you start the app. It takes about two minutes. You can open it again later with the **?** button at the bottom of the menu.

![Setup guide: welcome](screenshots/00a-setup-welcome.png)

1. **Your countries.** Pick the countries you want views from. Countries with high ad rates (CPM) pay more for every 1,000 views. Use a quick button ("English, high CPM", "Europe, high CPM", "Top CPM worldwide") or click countries one by one. The **first** country is your main market: posting times are shown in its time zone. Also type your niche (for example "jungle bamboo building, calm nature songs").

   ![Choose your countries](screenshots/00b-setup-countries.png)

2. **AI keys (optional).** You can skip this page: [everything important also works without a key](#no-key-it-works-too). With a key the app writes, translates and makes pictures by itself. Paste your Gemini key or your Claude key, then press **Test**. Copy the Gemini key with the copy button on Google's page (its list shows only a part of the key), and give a new key one minute to start. See [Settings and your keys](#11-settings-and-your-keys) for where to get them.

   ![AI keys](screenshots/00c-setup-ai-keys.png)

3. **Accounts.** Click **Open Google Flow**. It opens in a new window of your own browser (Google Chrome; Edge or Brave work too). Click **Create with Google Flow** there and sign in with your Google account. The app sees it by itself and remembers it. You can also add a YouTube Data API key here.

   ![Accounts](screenshots/00d-setup-accounts.png)

4. **Ready.** Click **New music video** to start, or **Go to Home**.

### No key? It works too

| You want | Without a key |
|---|---|
| Stories, songs, scene prompts, translations | A **free AI chat** writes them. The app gives you the request, you copy and paste (see below) |
| Automatic captions (Video Editor, Repurpose, Dubbing) | The app listens **on your computer**. It asks first, then downloads a free speech model once |
| An AI voice (Repurpose, Dubbing) | 10 **free voices** on your computer for 17 languages (129 MB, once). For Khmer record your own voice, or add a key with a free plan: [Azure Speech](#what-you-need) |
| Clips for a music video | **Google Flow** makes them from the words, without a picture first. You only sign in once |
| Lyrics timing | **Spread evenly**, then **Tap to sync** |
| Public videos for clips | [Repurpose](#step-1-find-videos) finds them without a login |
| Posting | **Post it yourself**: the app gives you the file and the text, you upload it on the website |

Only these need a key: pictures from Nano Banana Pro, lip-sync, Claude in the Video Editor, the numbers of your YouTube channel, and posting from inside the app.

**The free AI chat.** When a text is needed and you have no key, this window opens:

![Free AI chat](screenshots/23a-free-ai-chat.png)

1. Press **Gemini**, **ChatGPT** or **Claude**. The website opens, and the request is already copied. Press `Ctrl + V` there (`⌘ V` on a Mac), then Enter. These chats are free; some want you to sign in.
2. Wait until the chat has finished, then copy its answer.
3. Come back and press **Paste the answer**. The app checks it and goes on. If something is missing, it tells you what, and gives you a message for the chat.

A long story comes in parts, so the chat can write it: the window then says *part 1 of 3*.

The same window opens when you have a key but Gemini is busy, or when the free limit of your key is used up. Automatic captions are then made on your computer. So you do not have to wait for Google.

No time now? Press **Later**. The work waits, and a small note stays at the edge of the window: press **Open** there when you are ready.

---

## 3. The screen

![Home](screenshots/00e-home.png)

**Menu (left)**
- **Home**: start here. The big **New music video** button, a place to drop a song, quick actions, the setup checklist, your recent videos and what is planned next.
- **Create**: Music Video, Story Studio, Video Editor, Repurpose (short clips from one video), Dubbing (new voices in another language).
- **Grow & publish**: Grow (trends, post kit, calendar, analytics, brand kits) and Review & Post.
- **Automation**: Flow account and Batch queue.
- **Settings** and **Log** (Log shows in Pro mode).

**At the bottom of the menu**
- **English / ខ្មែរ**: the language of the menu and the Dubbing page.
- **Simple / Pro**: Simple hides the advanced options. Pro shows everything. Start with Simple.
- Sun / moon: **light or dark mode**.

  ![Light mode](screenshots/00f-home-light.png)

- Keyboard: **keyboard shortcuts** (or press `?`).
- **?**: open the setup guide again.
- Book: open this **user guide**.
- Download arrow: **check for a new version**.

**Messages.** Short messages appear at the bottom right. Green = done, yellow = please check, red = a problem with a hint on how to fix it (often with a button that takes you to the right place).

**Drag and drop.** You can drag files from your computer into the app: a song onto Home or Music Video step 2, character pictures onto step 4, videos onto the Video Editor, Repurpose, Dubbing, the post kit or a compilation, a logo or intro clip onto a brand kit.

**Keyboard shortcuts** (press `?` to see them all). On a Mac use `⌘` where this guide says `Ctrl`.

| Keys | What it does |
|---|---|
| `Ctrl + 1 … 9` | Open a page in the menu |
| `Space` | Play / pause (Video Editor, Dubbing) |
| `S` | Split the clip at the playhead (Video Editor) |
| `Delete` | Delete the selected clip, text or lines |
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
4. Click **Make all pictures** (Nano Banana Pro, uses your Gemini key), then **Animate all** (your Google Flow / Veo account, or the option chosen in Settings). **Without a Gemini key** press **Animate all** right away: Flow makes the clips from the words.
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

- **＋ New** makes an empty edit (choose the shape next to it: 9:16, 16:9, 1:1 or 4:5). **Import media** (or drag files in) adds videos (mp4, mov, webm, mkv, m4v), pictures (jpg, png, webp, bmp, avif, GIF that moves) and songs (mp3, wav, m4a and more). If a file cannot be used, a message tells you which one and why. From Music Video, **Open in Video Editor** brings the whole music video in, already cut on the beat.
- **"This PC cannot show HEVC videos here"**: videos from an iPhone, Douyin or some cameras need a small copy for the preview. The app makes it by itself in a few seconds. Your export uses the original file in full quality.
- The **timeline** has video, picture, text and music tracks. Drag clips to move them, drag their edges to trim, press `S` to split.
- Select a clip or a text to change it on the right (**Edit** tab): speed, volume, filter, color, transition, text style and animation. The **Project** tab sets the shape, background and size.
- Tools: **＋ Text / title**, **Remove silences**, **Auto captions** (the app listens and writes timed captions: with your Gemini key, or free on your computer), **Fit music to video**, **Fade between all clips**.
- **Export MP4**: Fast draft, Standard or High quality, up to 4K. Long videos are fine. After the export, **Send to Review & Post** puts it in the posting queue.

**Claude in the editor.** Open the **Claude** tab on the right and write what you want in one sentence, for example *"Cut the pauses, add a hook title in the first 3 seconds, warm look, soft fades."* Press **Send** (or `Ctrl + Enter`). Claude looks at your timeline and does the edit. If you do not like it, press **Undo** (or `Ctrl + Z`). (Needs a Claude key.)

![Claude in the editor](screenshots/07-editor-claude-assistant.png)

---

## 6. Repurpose: many short clips from one video

Repurpose turns one long or wide video into several portrait clips (9:16, 1080×1920) for TikTok, Instagram Reels and Facebook Reels. Use it for **your own videos**, videos you have a **license** for, and videos whose **creator said yes**. Nothing is posted by itself.

The buttons at the top show the steps: **1 Find videos → 2 Check rights → 3 Make clips → 4 Jobs & export**.

> **Quickest way with your own video:** drop the file in **Find videos**, answer **"Yes, it is mine"**, press **Make clips**. When the job is done, press **Export ZIP**.

### Step 1: Find videos

![Find videos](screenshots/20a-repurpose-find.png)

- **Your own videos**: drop mp4, mov, webm, mkv or m4v files. Wide and portrait both work.
- **Paste links**: links to videos or creators, one per line. You can paste the whole share text.
- **Find public videos**: write one or two words (English works best, for example *bamboo*) and press **Find videos**. No login, no key.

**Public videos: free to use.** The app searches three sites where the rights are checked: **Wikimedia Commons, NASA and the old films and stock shots of Internet Archive**. It shows only videos that you may **change** and **post on pages that earn money**, and it gets the real file. Press **Use this video**, read the short text, then **Yes, use it**. The video is ready for **Make clips**. You can tick several videos and use them together.

![Use this video](screenshots/20a2-repurpose-use.png)

- The line with the name of the creator goes into the text of your post by itself. Leave it there: for "CC BY" videos it is the rule.
- More videos: choose **PeerTube** in **Where**, or paste a link from Internet Archive. There everybody can upload, so these cards say **Uploader says**. Press **Open the page** and check that this person made the video. A copied film, TV show or song is not free, also when the page says so.
- "Too much to do right now": a site is busy or wants a pause. The videos of the other sites are there; press **Find videos** again after a minute.
- Make the clip your own: your voice, your captions, your order. The apps show copied videos to fewer people and may not pay for them.

**TikTok, Douyin, Bilibili, YouTube, Instagram, Facebook.** Everybody can watch these videos, but they belong to their creators. In **Where** you can choose these platforms to see what is popular. Cards with **Idea only, no file** cannot be loaded: press **Use the idea** to make your own story from it in Story Studio, or **I have the file** when it is your own video or the owner sent it to you. Some platforms need a key first: see [Sources](#sources-connect-platforms) below.

**Look for** changes the kind of search (trending now, words, hashtag, creator, my niche). **Filters** keep only the videos you want: views, likes, length, date, country, shape. **Show hot topics** lists hot search words.

### Step 2: Check rights

![Check rights](screenshots/20b-repurpose-rights.png)

Every found video waits here. For public videos with an open license one click is enough: **Use this video**. For all other videos the app does not download or edit anything until you say how you may use them:

| Choice | When | Proof to write down |
|---|---|---|
| **My own video** | You filmed or made it. Videos from the internet must come from an account in **Sources → My accounts** | – |
| **I have a license** | Stock site, contract, Creative Commons | License number or link |
| **The creator said yes** | The creator wrote that you may edit and post it | Who, where and when. A link to the message is best |
| **Public domain** | Free for everyone, for example NASA or CC0 | Where it says so |

![Rights window](screenshots/20b2-repurpose-rights-dialog.png)

- You can tick many videos and use the buttons above the list: **Confirm rights**, **Skip**, **Make clips**, **Download**, **Download + clips**.
- A permission can have an end date. After it, the app stops using the video.
- **Giving credit alone is not a permission.** Ask first. A simple message: *"Hello, I like your video. May I use it on my page with your name, also when the page earns money?"* Keep the answer.
- **Attach file** (paper clip button): when the app cannot download a video, ask the owner for the file and attach it here. Videos from platforms that give no files (Bilibili, YouTube) show **Idea only, no file**. With **I have the file** you add the original.

### Step 3: Make clips

![Make clips](screenshots/20c-repurpose-make.png)

Choose the videos, then the settings. The phone on the right shows how it will look.

- **Style**: *Light cut* (best moments with captions, for your own videos), *Commentary* (a voice explains the video), *Full remix* (fast cuts, title card, voice, new music, extra shots). For videos of other people choose Commentary or Full remix: apps show copied videos to fewer people and may not pay for them.
- **Clips**: 1 to 10 per video. 15, 30 or 60 seconds, or **Smart**, which looks for the best moments. Clips never overlap, so a short video can give fewer clips.
- **Make files for**: one file that fits all apps, or one file per app (TikTok, Instagram Reels, Facebook Reels).
- **Picture**: *Automatic* is best. You can also choose Follow the person, Middle crop, Blurred background, Split screen, Keep clear of buttons (for portrait videos) or Full screen.
- **Captions and texts**: choose the language. If it is not the language of the video, the captions are translated, for example Chinese to English or Khmer. Add a hook (text or title card) and an end card. The hook is there from the first frame, so it also shows on the cover.
- **Voice and sound**: AI voice, your own voice, the sound of the video, music. The music and the video get quieter while somebody speaks. Use only music you may use in videos that earn money.
- **Extra shots and reaction window**: your own videos, pictures or GIFs in between, and a small window with your face. With "Follow the person", the person in the video moves to the other side, so your window does not cover their face.

**Without a key:** press **Get the free speech model** for automatic captions, and **Get the free voices** for an AI voice (17 languages, not Khmer); both work on your computer. Hooks and post texts come from the video's title, and you write what the voice should say in **Change clip → Voice**. With a **Gemini key** ([Settings](#11-settings-and-your-keys)) the app also translates the captions and writes the hooks and the voice text by itself.

> **Khmer voice:** listen to the AI voice before you post. If it does not sound right, record your own voice (see below). It is free and people like it more.

### Step 4: Jobs & export

![Jobs](screenshots/20d-repurpose-jobs.png)

You see the progress of every video and every clip. **Stop** ends a job, **Retry** does only what is missing. You can close the app: finished clips stay.

Press **Change clip** to check a clip:

![Clip window](screenshots/20g-clip-checklist.png)

- **Checklist**: rights, credit, AI label, captions, safe zone, own value, length, sound, quality. Red must be fixed before the export. Yellow is a hint: you decide. Watch the clip once and tick **I watched it**.
- **Show what the apps cover**: red areas are behind the buttons and texts of TikTok, Instagram or Facebook.
- **Cut and picture**: move the start and the end, choose another picture, or press **Move by hand** and slide the frame.

  ![Cut and picture](screenshots/20h-clip-cut.png)

- **Texts and captions**: hook, credit, post text, hashtags, and every caption with its time.

  ![Texts and captions](screenshots/20i-clip-texts.png)

- **Voice**: press **Record** and speak while the clip plays, use a sound file, or write a text for the AI voice.
- After a change press **Make again**. The video shows the change after that. If this clip already waits in Review & Post, send it again and remove the older one there.

When you are happy:
- **Export ZIP**: all videos, subtitles (`.srt`), a ready text for every post (caption, credit, hashtags) and a list for Excel (`manifest.csv`, also as JSON).
- **Send to Review & Post** (paper plane): the clip waits for your OK.
- **Open in the Video Editor** (scissors): more editing, or let Claude edit it.

![Export](screenshots/20m-export.png)

The files are in your [output folder](#1-download-and-start), in `Studio` (button **Open the folder**).

### Auto-fetch: searches that run by themselves

![Auto-fetch](screenshots/20e-autofetch.png)

**New saved search** → choose the words, the platforms, the filters and when it runs (every hour to every 12 hours, or a fixed time each day). It runs while the app is open. New videos go to **Check rights**. Nothing is downloaded or posted by itself.

### Sources: connect platforms

![Sources](screenshots/20f-repurpose-sources.png)

| Source | What you get | Cost |
|---|---|---|
| **Wikimedia Commons, NASA, Internet Archive** | Public videos you may change and use on pages that earn money, with the file | Free, no key, no login |
| **PeerTube** | The same from thousands of small video sites. Only the uploader says that a video is free, so check its page | Free, no key, no login |
| **YouTube** | Trending, search, hashtags, creators | Free key (Settings → Connections) |
| **Your Facebook Page and Instagram** | Your own videos with their files, Instagram hashtags | Free, with your Facebook token |
| **Bilibili** | Popular list, hot words, links | Free, no key |
| **TikTok and YouTube links** | Title, creator and picture of a pasted link | Free, no key |
| **TikHub** | One key for Douyin, Kuaishou, Xiaohongshu, Bilibili, TikTok, Instagram: search, trending, creators | **Paid.** A service of another company (tikhub.io). Every request takes credit from **your** TikHub account |
| **Your own server** | Douyin and TikTok links and creators with the free program *Douyin_TikTok_Download_API* | Free, but you must run it yourself |
| **Direct links** | Links to video files, for example from your own website | Free |
| **Licensed library** | A video list (JSON) of a stock library you pay for | Your license |

Paste a key, press **Save sources**, then **Test**. Keys are encrypted on your computer and sent only to their own service.

**Which files can the app download?** Only after you confirmed the rights:

| Platform | Your own videos | Videos of other people (license or a written yes) |
|---|---|---|
| Wikimedia Commons, NASA, Internet Archive, PeerTube | Yes | Yes: they have an open license |
| TikTok, Douyin | Yes | The platform's own download file. If the creator switched downloads off, ask them for the file |
| Kuaishou, Xiaohongshu | Yes | Yes |
| Instagram | Yes | Yes, with TikHub |
| Facebook | Yes, from your own Page | No: ask the owner and press **Attach file** |
| YouTube, Bilibili | No: use the file on your computer and **Attach file** | No: ask the owner and press **Attach file** |

Fill in **My accounts** with the names or links of your own pages. Only videos from these accounts can be marked "My own video".

### Local API (for people who write scripts)

Other programs on your computer (n8n, scripts) can search, download and make clips: **Sources → Local API for your own tools → On**. Only your own computer can reach it. How to use it: [API page](API.md).

---

## 7. Dubbing: your video in another language

Dubbing gives a video **new voices in another language**, for example English to Khmer, or Khmer to English. The app listens to the video, writes down every sentence, translates it, speaks it with new voices and mixes the sound. The music stays. Use it for **your own videos**, and for videos whose **owner said yes**.

![Dubbing](screenshots/21e-dubbing-studio.png)

> **Quickest way:** open **Dubbing**, drop your video, answer whose video it is, press **Listen**, then **Start**. The app does the rest: lines, translation and voices. Watch the video, then press **Export video**.

### What you need

| For | What | Cost |
|---|---|---|
| Listening | Nothing. It works on your PC. The first time it downloads 285 MB | Free |
| Translating | Nothing: a [free AI chat](#no-key-it-works-too) translates, you copy and paste. With a Gemini key or a Claude key ([Settings](#11-settings-and-your-keys)) it runs by itself | Free. Gemini has a free plan |
| **Khmer voices** (also Thai, Chinese and many more) | An **Azure Speech** key from Microsoft (best), or a Gemini key | Azure's free plan: 0.5 million letters a month |
| Voices in 17 languages, for example English, Vietnamese, Indonesian, Japanese, Korean, Hindi, Spanish | Nothing. They work on your PC (129 MB, one time) | Free |

You may use the free voices in videos that earn money too. Their license has rules: write in the post that the voices are made with AI, and never use them to cheat people or to copy a real person. The app shows these rules before it downloads the voices.

**Get the key for the Khmer voices (one time, about 10 minutes)**
1. Open **portal.azure.com** and sign in. A new account needs a phone number and a bank card, so Microsoft knows who you are.
2. Search for **Speech service** and press **Create**. Choose the region **Southeast Asia** and the price **Free F0**.
3. Open it, go to **Keys and Endpoint** and copy **KEY 1**.
4. In the app: **Settings → Connections → Azure Speech**. Paste the key, choose the same region, press **Test**, then **Save settings**.

![Key for the Khmer voices](screenshots/21a-dubbing-key.png)

**No key at all?** It still works: a [free AI chat](#no-key-it-works-too) translates the lines, and the free voices speak 17 languages. For Khmer you can speak the lines with your own voice.

### Step 1: Listen

Drop a video on the page **Dubbing** (mp4, mov, mkv or webm; wide or portrait; as long as you like). First the app asks whose video it is. Then press **Listen**.

![Listen](screenshots/21d-dubbing-listen.png)

- **Balanced** is good for most videos. **Best** makes fewer mistakes, but is slower and needs a PC with 8 GB memory.
- **Khmer, Lao or Burmese in the video?** Choose the language. The app then uses a special model (292 MB, one time). Or use Google Gemini with your key.
- **How many people speak?** Leave **Find out**, or give the number if the app mixes up two people.
- **Then translate it and make the voices too**: all steps with one click.

The app makes a **character** for every person: "Woman 1", "Man 1" and so on. If one is wrong, click the character and change it.

### Step 2: Check the lines

![Lines](screenshots/21h-dubbing-lines.png)

Every line shows the time, who speaks, the original text and the new text. Click a text to change it. Then make its voice again with the round arrow (or press `Ctrl + Enter`).

The badge shows if the new voice **fits into its time**: `2.5s / 2.8s ✓` means the voice needs 2.5 seconds and has 2.8.

| Badge | Meaning |
|---|---|
| Green ✓ | It fits. `1.15×` = the voice speaks a little faster, so it fits |
| Red ⚠ | The voice is too long. **Click it**: the AI makes the text shorter and speaks it again |
| Yellow ↻ | You changed the text or the voice. Make this voice again |
| Grey ≈ | There is no voice yet. This is about how long it will be |

- **Search**, or show only the lines that are too long, have no voice, or belong to one character.
- **Select several lines** with the boxes on the left: translate, make voices, shorten, join, delete, or give them to another character.
- **⋯** has more: speak the line yourself, use a sound file, cut the line in two, join it with the next one, set its start or end to the place where the video stands.

  ![More](screenshots/21g-dubbing-line-menu.png)

- **Your own voice**: choose **⋯ → Record my own voice**. The app counts 3, 2, 1, then you speak while the video runs. It is free, and people like real voices.

  ![Record](screenshots/21i-dubbing-record.png)

- **Import SRT / Save SRT**: subtitles from another program, or for YouTube. SRT and VTT both work.
- **Undo** (`Ctrl + Z`) brings everything back, also deleted lines.

### Step 3: Characters and voices

![Character](screenshots/21f-dubbing-character.png)

Click a character to change the name, the voice, the style (natural, excited, calm, serious, storyteller…), the pitch, the speed, the loudness and an effect (phone call, old radio, big hall, robot…). **▶** speaks a short sample. **＋** adds a character: Hero, Heroine, Narrator, Villain and more. The two-people button finds out again who speaks which line.

### Step 4: Subtitles, sound, colors, logo

The tabs on the right change the finished video. The player shows every change at once.

- **Subtitles**: the translation, the original text or both. Size, place, color, dark box.
- **Sound**: **Keep music, remove voices** takes the old voices out and leaves music and noises. You can also keep the old sound quietly in the background, or leave it out.
- **Effects**: warm, cool, cinema, noir and more, with brightness, contrast, colors, dark corners, fade in and fade out.
- **Logo**: your picture in a corner.

![Subtitles in two languages](screenshots/21j-dubbing-subtitles.png)

### Step 5: Export

![Export](screenshots/21o-dubbing-exported.png)

Press **Export video**. You get an MP4 in full quality, and subtitle files for YouTube if you like. The files are in your [output folder](#1-download-and-start), in `Dubbing`. From here you can send the video to **Review & Post** or open it in the **Video Editor**. For Review & Post the app writes a post text with hashtags in the new language, and the line "Voices made with AI". Nothing is posted by itself.

![Review & Post](screenshots/21p-dubbing-review.png)

**Tips**
- Do you upload the video yourself? Write in the post that the voices are made with AI. Facebook, YouTube and TikTok want this.
- Listen to the whole video once before you post. A person hears mistakes that the app does not.
- One video in two languages belongs on **two Pages**. Two languages on the same Page can count as repeated content.
- **How long does it take?** On a small test computer, a 20-minute video with 318 lines took 12 minutes: 4½ to listen, 4½ for the free voices, 3½ to export.
- The app works on in the background. You can use the other pages meanwhile.

**Keys**: `Space` play, `← →` one second, `Enter` the same field in the next line, `Ctrl + Enter` make this voice and hear it, `Delete` delete the selected lines, `Ctrl + Z / Y` undo and redo.

### The app in Khmer

At the bottom of the menu, click **ខ្មែរ**. The menu and the Dubbing page are then in Khmer. The other pages stay in English for now.

![Dubbing in Khmer](screenshots/21w-dubbing-khmer.png)

---

## 8. Grow: ideas, post kit, calendar, analytics

Grow helps you choose what to make and how to post it. **Nothing is posted from Grow**: videos go to Review & Post and wait for your OK.

### Ideas & trends
1. Tick the sources: YouTube trending music, the top YouTube videos for your niche (last 30 days), Google Trends. They are checked in **every country you chose**. A trend seen in several countries shows all of them.
2. TikTok has no free public trends list for apps: open TikTok Creative Center → Trends and paste songs or hashtags into the box. (With your own TikHub key you can also search TikTok and Chinese platforms in [Repurpose](#6-repurpose-many-short-clips-from-one-video).)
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

## 9. Review & Post

Every finished video waits here. **Nothing is posted until you click Approve & post.**

1. Read and change the caption and title.
2. Click **Check before posting**. The monetization check looks at the song rights, the AI label, reused content, risky words in the caption and more. For videos from Repurpose and Dubbing it also looks at your permission, and that the caption names the creator. A red item blocks posting until you fix it. Yellow items need your OK.
3. Leave the time empty to post now, or choose a time (the list shows good times for your countries).
4. Click **Approve & post**. The video goes to your Facebook Page (now, or scheduled).

**No connection to Facebook, or a video for YouTube, TikTok or Instagram?** Click **Post it yourself**. The app opens the upload page, shows the video file (drag it into the page) and copies the caption and the title. When the video is online, click **I posted it**.

![Post it yourself](screenshots/23c-post-it-yourself.png)

![Review & Post](screenshots/17-review-safety-check.png)

---

## 10. Story Studio, Flow account and Batch queue

- **Flow account**: click **Open Google Flow**. Flow opens in a new window of your own browser, because Google does not allow a sign-in inside other apps. Click **Create with Google Flow** there and sign in. You do this once; the page in CLStudioVDL shows when you are signed in.
  - You need Google Chrome (free: google.com/chrome). Microsoft Edge, Brave and Chromium work too.
  - Leave the Flow window open while the app makes clips. You can use your normal browser at the same time.
  - If Google does not accept the first window, a second one opens by itself. Sign in there, then click **I'm signed in** in the app.
  - **Length**: Veo makes clips of 4, 6 or 8 seconds. For longer clips choose the model **Omni 1.2 Flash** in Flow: up to 15 seconds with a Google AI plan, up to 10 seconds without one. Set the length in Settings → **Clip length in Flow**.
- **Story Studio**: write an idea and the character's look, choose a format and the number of episodes and shots, click **Write story**. Then **Send all shots to queue**.
- **Batch queue**: every prompt becomes one Flow clip made with your account. Click **Start**. You can pause, retry failed ones and open the output folder. Choose the **Shape** (portrait or wide) above the prompts. When something needs you (sign-in, credits, a question of Google), the queue stops, keeps your clips and says why. Then press **Start** again.

![Story Studio](screenshots/02-story-studio.png)

---

## 11. Settings and your keys

![Settings](screenshots/10-settings.png)

**Connections.** All keys are optional: see [No key? It works too](#no-key-it-works-too). Each service uses your own account. Paste a key, press **Test**, then **Save settings**. Keys are encrypted on your computer and only sent to that service.

| Service | What it is for | Where to get it |
|---|---|---|
| Google Flow (Veo) | Animates the scenes with your Google AI Pro/Ultra plan | No key: sign in once in your browser |
| Gemini API (optional, free plan for texts) | Pictures (Nano Banana Pro), lyric timing, songs, ideas, translations, captions and AI voice in Repurpose, translation and voices in Dubbing | aistudio.google.com → Get API key → Create API key, then the copy button |
| Claude API (optional) | Claude in the Video Editor, best stories and songs | platform.claude.com → API keys |
| Azure Speech (optional) | Khmer voices in Dubbing, and voices in 23 other languages | portal.azure.com → Speech service, price F0 (free) → Keys and Endpoint. [Step by step](#what-you-need) |
| fal.ai (optional) | Lip-sync for Flow / Veo clips | fal.ai → Dashboard → Keys |
| Kling (optional, Pro mode) | Animation and lip-sync with Kling | Kling developer console → API keys |
| Facebook Page | Posting after your approval | Page ID + a Page access token with `pages_manage_posts`, `pages_read_engagement`, `publish_video` |
| YouTube Data API (optional) | Trends, search in Repurpose and your channel's numbers | Google Cloud Console → enable "YouTube Data API v3" → Credentials → API key. Free: 10,000 units a day |

**Target countries.** Pick or change your countries here at any time (right-click a country to make it the main one). **Use the best times** fills in the posting times for them. Subtitle languages follow your countries (you can change them).

**Music video settings.** Picture model (Nano Banana Pro is best), what animates the scenes (Google Flow / Veo, Gemini Omni through the Gemini API, Kling, or a free slow zoom), which videos to make for new projects, and lip-sync.

> Some options cost money on your own accounts: Nano Banana Pro pictures (about $0.13 each), Gemini Omni videos, Kling and fal.ai. The app always asks before a paid job.

---

## 12. High-paying countries (CPM)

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

## 13. Rules that keep your page safe

- **You approve every post.** The app never posts by itself.
- **Use your own content.** The app makes original songs and videos. Do not re-upload other people's videos: it breaks platform rules and stops monetization. In Repurpose, use a video of somebody else only with a license or a written yes, and add your own voice or reaction. Credit alone is not a permission.
- **Song rights.** Use a paid Suno plan for songs you will monetize and record it in Post kit → Song rights. The app never logs in to Suno (no ban risk): you make the song on suno.com and drop the file in.
- **AI label.** Keep "Music and video made with AI" in captions (Settings → Facebook Page), and use the platforms' AI label when they ask.
- **Your keys stay yours.** They are encrypted on your computer and only sent to their own service.

---

## 14. Problems and fixes

| Problem | Fix |
|---|---|
| "Windows protected your PC" | Click **More info → Run anyway** (the app is not code-signed yet). |
| Mac: "CLStudioVDL" Not Opened | Click **Done**. Then **System Settings → Privacy & Security → Open Anyway**. See [Mac](#mac). |
| Mac: the button **Open Anyway** is not there | Open the app once more, click **Done**, and look again. The button is there for about one hour. |
| Mac: macOS asks for the password of your keychain | Versions up to 1.3.2 kept your keys there. Install the newest version: it moves them into its own encrypted file, and macOS asks only one last time. |
| Mac: the microphone does not work | **System Settings → Privacy & Security → Microphone**: switch on CLStudioVDL, then open the app again. |
| Antivirus stops the portable `.exe` | Use the `.zip` version instead. |
| "Google does not accept this Gemini API key" (older versions: `API key not valid`, `ACCESS_TOKEN_TYPE_UNSUPPORTED`) | Google does not know the key: it was not copied completely, it was deleted, or it is too new. Go to aistudio.google.com → **Get API key** → **Create API key**, copy it with the copy button, wait one minute, paste it in Settings → Connections and press **Test**. Still not accepted? Create the key in a **new project** there. |
| "Gemini has too much to do right now" | Too many people use Google's Gemini at this moment. The app already tried several times, also with other Gemini models. For texts a window opens, and a [free AI chat](#no-key-it-works-too) writes them; captions are made on your computer. For pictures and voices wait a few minutes and press the button again. Your key is fine. |
| "No Gemini API key" / "Add a key in Settings" | Settings → Connections: paste the key, press **Test**, then **Save settings**. |
| "Couldn't sign you in: this browser or app may not be secure" | You have version 1.3.0 or older. Install the newest version: it opens Flow in your own browser. |
| Clips do not start | Flow account → **Open Google Flow** and sign in. Leave this browser window open. |
| Mac: "Google Chrome" is an app downloaded from the Internet. Are you sure you want to open it? | Your Mac asks this once, when Chrome is new. Click **Open**, then **Open Google Flow** again. |
| "The Flow page did not load" | Look at the browser window: maybe it asks you something, or there is no internet. Then press **Start** again. |
| Flow says "unusual activity" | It was too fast for Google. The queue stops by itself. Wait 30 to 60 minutes, then press **Start**. |
| The app does not find something on the Flow page | Google has changed Flow. Flow account → **Inspect Flow** saves two files without your private data: send them to support. |
| "Quota exceeded" (YouTube) | The free daily quota is used up. It resets at midnight Pacific time (about 3 PM in Cambodia). |
| Lyrics are early or late | Fix the words in step 1, then **Auto-time** again, or use **Tap to sync**. |
| The tempo (BPM) looks wrong | Switch to Pro mode and use **÷2** or **×2** in step 2. |
| Repurpose: "Idea only, no file" | This platform gives its videos to no other app. Choose **Where → Public videos**: these can be loaded. Or press **I have the file** when it is your own video. |
| No translated titles in the post kit | Add a Gemini or Claude key. |
| Repurpose: "Not connected for this search yet" | Open **Repurpose → Sources** and connect the platform, or paste links or your own files. |
| Repurpose: "Bilibili gives no file" or "Needs your file" | Some platforms (Bilibili, YouTube) give no video files to other apps. Your own video: take the original from your phone. Another video: ask its owner. Then press **Attach file**. |
| Repurpose: a cookie or key is too old | Renew it at the service, paste it in **Sources**, press **Save sources** and **Test**, then **Retry**. |
| Repurpose: fewer clips than you asked for | The video is too short for more clips, because clips never overlap. Choose a shorter length. |
| Dubbing: "There is no voice for Khmer yet" | Add an Azure Speech key once (free plan), or a Gemini key: [step by step](#what-you-need). |
| Dubbing: "The speech engine stopped" | The PC has too little free memory. Close other programs, or choose **Balanced** or **Fast** in the window **Listen**. |
| Dubbing: a download stops | Press the button again. It goes on where it stopped. |
| Dubbing: wrong words in the original text | Click the text and correct it, then translate this line again (**⋯**). Or listen again with **Best**. |
| Dubbing: a line belongs to the wrong person | Choose the person in the line. If many are wrong, press the button with two people and say how many people speak. |
| Dubbing: "the free amount of this month is used up", or Google says there are too many requests | Finished voices stay. Go on later with **Make all voices**: only the missing ones are made. |
| Dubbing: you still hear the old voices in the player | Press **Hear it now** under the video. The finished video never has them (when **Keep music, remove voices** is on). |
| The preview says "Making a small copy" | Normal for videos from an iPhone, Douyin or some cameras. Wait a few seconds. The export always uses your original file. |
| "Claude is working on this edit" | Wait until Claude is done, or press **Stop** in the Claude tab. Then you can change the edit again. |
| Rendering is slow | Close other apps, use **Quick preview** while you work, and Draft quality in the editor. |
| A red message you do not understand | Read the hint under it, or open **Log** (Pro mode) and send it to support. |

---

## 15. Updates

The app checks for a new version when it starts. When one is ready, a message shows a **Download** button. You can also click the download arrow at the bottom of the menu.

To update: download the new file from the [Releases page](https://github.com/vatanaksambath/CLStudioVDL/releases) and use it instead of the old one. On a Mac, close the app, drag the new one into **Applications** and click **Replace**; then open it like the [first time](#mac). Your settings, keys and projects stay. After an update, the app shows **What's new**. Every change is listed in the [changelog](../CHANGELOG.md).
