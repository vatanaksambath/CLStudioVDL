# Local API of the Repurpose Studio

Other programs on **your own computer** (n8n, a script, your own dashboard) can use the Repurpose Studio: find videos, download them, make 9:16 clips and get the ZIP. Everything you start through the API also shows in the app, in **Repurpose → Jobs & export**.

- It is **off** until you switch it on: **Repurpose → Sources → Local API for your own tools → On**.
- Address: `http://127.0.0.1:8765` (you can change the port). It listens only on this computer. It is not on your network or on the internet.
- Every request needs the key from the same place (**Copy the key**). **New key** makes the old one stop working.
- Web pages cannot use it: requests with an `Origin` header or another `Host` are refused.
- **Rights are confirmed by a person in the app, never through the API.** A video without confirmed rights is refused (`rights_not_confirmed`); in a batch only those videos are skipped.
- The API never posts anything. Clips go to **Review & Post** only when you send them there.

```bash
curl -H "Authorization: Bearer cls_your_key" http://127.0.0.1:8765/api
```

`X-API-Key: cls_your_key` works too. All answers are JSON (UTF-8), except files and ZIPs.

## The routes

| Route | What it does |
|---|---|
| `GET /api/discovery/trends` | Asks the connected platforms for trending videos or a search |
| `POST /api/discovery/fetch` | Adds videos from pasted links, or runs a saved search now |
| `GET /api/discovery/queue` | The list of found videos, with rights, filters and pages |
| `POST /api/downloads` | Downloads **one** video, and makes clips if you want |
| `POST /api/downloads/batch` | Downloads **several** videos |
| `GET /api/jobs` | The last 100 jobs (short) |
| `GET /api/jobs/{job_id}` | One job: progress of every video, files, clips |
| `POST /api/jobs/{job_id}/cancel` | Stops a job. Finished videos and clips stay |
| `POST /api/jobs/{job_id}/retry` | Does only what failed, was stopped or was skipped. Finished parts are not made again |
| `POST /api/repurpose` | Makes clips from a downloaded video or a file on this computer |
| `GET /api/exports/{job_id}/zip` | All finished clips + lists as one ZIP |
| `GET /api/files/{name}` | One finished clip (`output_url` of a clip). Can be read in parts (`Range`) |

### GET /api/discovery/trends

| Parameter | Example | Meaning |
|---|---|---|
| `platform` | `free` | `free` = public videos with an open license, no key needed (`commons` Wikimedia Commons, `nasa`, `archive` Internet Archive); or one of these three, `peertube` (open licenses too, but only the uploader says so: `license.by` is `uploader`), `douyin`, `kuaishou`, `xiaohongshu`, `bilibili`, `tiktok`, `instagram`, `facebook`, `youtube`, `other` (your licensed libraries) or `all` (standard) |
| `mode` | `hashtag` | `trending`, `keyword`, `hashtag`, `creator`, `niche`. Standard: `keyword` when there is a keyword, else `trending` |
| `keyword` | `bamboo house` | words, #hashtag, creator name or link, or your niche |
| `limit` | `20` | videos per platform, at most 50 (standard 20) |
| `min_views`, `min_likes` | `100000` | only videos with at least this many |
| `min_duration`, `max_duration` | `60` | seconds |
| `since_days` | `7` | posted in the last days |
| `region` | `US` | country, when the platform tells it |
| `orientation` | `landscape` | `portrait`, `landscape`, `square` |
| `cc_only` | `true` | only Creative Commons (YouTube) |

```bash
curl -H "Authorization: Bearer cls_your_key" "http://127.0.0.1:8765/api/discovery/trends?platform=douyin&keyword=竹子&min_likes=10000&max_duration=60&limit=20"
```

Answer: `{ "items": [ …videos ], "added": 12, "updated": 3, "filtered": 5, "notes": [ … ] }`. A platform that cannot answer (no key, limit reached, blocked country) does not break the search: it is explained in `notes`, and the other platforms still answer.

### POST /api/discovery/fetch

```json
{ "url": "https://www.douyin.com/video/7412345678900000000" }
```

`{ "urls": ["…", "…"] }` for several links (video or creator links; the whole share text is fine too), or `{ "watch_id": "…" }` to run a saved search (Auto-fetch) now. The answer has the same form as above.

### GET /api/discovery/queue

`platform`, `rights_status` (`unverified`, `owned`, `licensed`, `approved`, `public_domain`, `rejected`, or `ready` = may be used now), `q` (search in title, creator, hashtags), `has_file` (`true`/`false`), `page`, `per_page` (or `limit`; standard 24, at most 100), `sort` (`new`, `views`, `likes`, `published`), and the filters from above.

```json
{
  "items": [
    {
      "id": "douyin_7412345678900000000",
      "platform": "douyin",
      "video_id": "7412345678900000000",
      "source_url": "https://www.douyin.com/video/7412345678900000000",
      "media_url": "https://…",
      "author": { "name": "竹匠阿明", "id": "zhujiang", "url": "https://www.douyin.com/user/…" },
      "title": "一个人在山里盖竹屋",
      "hashtags": ["竹子", "手工"],
      "duration": 30.1,
      "dimensions": { "width": 1080, "height": 1920 },
      "orientation": "portrait",
      "engagement": { "views": 2500000, "likes": 310000, "comments": 4100, "shares": 900, "saves": null },
      "published_at": "2026-12-20T08:00:00.000Z",
      "fetched_at": "2026-12-24T02:00:00.000Z",
      "license": null,
      "rights_status": "unverified"
    }
  ],
  "page": 1, "per_page": 24, "total": 1, "pages": 1,
  "counts": { "unverified": 1, "owned": 0, "licensed": 0, "approved": 0, "public_domain": 0, "rejected": 0 }
}
```

`license` is filled in when the site shows an open license that allows changes and earning money: `{ "name": "CC BY 4.0", "url": "https://creativecommons.org/licenses/by/4.0/", "status": "licensed", "credit": "Video: …" }`. A person still confirms it in the app (**Use this video**).

### POST /api/downloads and /api/downloads/batch

```json
{ "source_id": "douyin_7412345678900000000", "auto_repurpose": true, "preset": "tiktok_9_16" }
```

```json
{ "source_ids": ["douyin_741…", "tiktok_739…"], "auto_repurpose": true, "concurrency": 3, "options": { "count": 3, "length": 30, "language": "en" } }
```

`concurrency` = downloads at the same time (1 to 6). Without `auto_repurpose` the videos are only downloaded. At most 100 videos per request. The answer is `202` with the new job.

### POST /api/repurpose

```json
{ "source_id": "upload_ab12cd34", "count": 5, "length": "smart", "min_sec": 15, "max_sec": 45, "template": "commentary", "language": "km" }
```

`source_ids` for several videos, or `file_path` with the full path of a video on this computer. A new file is added to the list first; the answer is then `403 rights_not_confirmed` with its `source_id`: confirm the rights in the app and send the request again.

### Clip settings

They can stand directly in the request or inside `"options"`. Everything is optional.

| Setting | Values | Standard |
|---|---|---|
| `count` | 1 to 10 clips per video (fewer when the video is short; clips never overlap) | 3 |
| `length` | `15`, `30`, `60` or `"smart"` (complete thoughts and scenes) | `"smart"` |
| `min_sec`, `max_sec` | range for `"smart"`, 5 to 180 | 15, 45 |
| `preset` / `presets` | `all_9_16`, `tiktok_9_16`, `instagram_reels_9_16`, `facebook_reels_9_16` | `all_9_16` |
| `template` | `light` (Light Cut), `commentary`, `remix` (Full Remix) | `light` |
| `layout` | `auto`, `track` (follow the person), `center`, `blur` (blurred background), `split`, `fill`, `safe-pad` (keep clear of buttons) | `auto` |
| `language` | language of captions, hook and voice: `en`, `km`, `th`, `vi`, …; empty = as in the video | empty |
| `captions`, `caption_look` | `true`/`false`; `bold-pop`, `clean`, `boxed`, `karaoke-yellow` | `true`, `bold-pop` |
| `hook` | `none`, `text`, `card` | `text` |
| `outro` | text of the end card | empty |
| `zoom`, `tighten` | slow zooms; cut long silences | `true`, `false` |
| `narration`, `voice` | `none`, `ai`, `own`; name of the AI voice | `none`, `Kore` |
| `source_volume`, `music`, `music_volume` | 0 to 1; full path of a music file you may use; 0 to 1 | 1, none, 0.25 |
| `credit` | write the credit line on the video | `true` |

### GET /api/jobs/{job_id}

```json
{
  "job_id": "job_MJK3…",
  "type": "batch_download_and_repurpose",
  "status": "processing",
  "created_at": "2026-12-24T15:30:00.000Z",
  "updated_at": "2026-12-24T15:31:12.000Z",
  "summary": { "total": 3, "queued": 1, "downloading": 1, "repurposing": 0, "completed": 1, "failed": 0, "cancelled": 0, "skipped": 0 },
  "items": [
    {
      "item_id": "itm_001",
      "source_id": "douyin_741234567890",
      "platform": "douyin",
      "title": "一个人在山里盖竹屋",
      "status": "completed",
      "stage": "ready_to_export",
      "progress_pct": 100,
      "attempts": 1,
      "source_file": "storage/douyin/2026-12-24/741234567890.mp4",
      "metadata_file": "storage/douyin/2026-12-24/741234567890.json",
      "clips": [
        {
          "clip_id": "clip_MJK3…_001_a",
          "status": "ready",
          "output_url": "/api/files/clip_MJK3…_001_a.mp4",
          "duration_sec": 30,
          "aspect_ratio": "9:16",
          "resolution": "1080x1920",
          "start_sec": 0,
          "end_sec": 30,
          "hook_title": "Draft hook title",
          "caption_draft": "Localized caption draft",
          "hashtags": ["#tag1", "#tag2"],
          "attribution": "Video: @zhujiang (Douyin)",
          "checks": [{ "id": "rights", "level": "ok", "label": "Rights", "detail": "…" }]
        }
      ],
      "notes": [],
      "error": null
    }
  ]
}
```

- **Job `status`**: `queued`, `processing`, `completed`, `partial` (some videos failed or were skipped), `failed`, `cancelled`.
- **Item `status`**: `queued`, `downloading`, `repurposing`, `completed`, `failed`, `cancelled`, `skipped` (rights not confirmed).
- **`type`**: `download`, `batch_download`, `download_and_repurpose`, `batch_download_and_repurpose`, `repurpose`.
- **`stage`**: `waiting`, `finding_link`, `site_pause` (the site wants a short pause), `fetching_stream`, `checking_file`, `already_downloaded`, `downloaded`, `waiting_for_render`, `analyzing`, `listening`, `choosing_moments`, `writing_texts`, `rendering_clips`, `ready_to_export`, `cancelled`, `failed`, `interrupted` (the app was closed), `rights_not_confirmed`.
- File paths start in the Studio folder: `Documents\CLStudioVDL\Studio` on Windows, `Movies/CLStudioVDL/Studio` on a Mac.

Ask every 1 to 2 seconds. That is enough.

### GET /api/exports/{job_id}/zip

The ZIP has the MP4 files, subtitles (`.srt`), a ready post text per clip, `manifest.json` and `manifest.csv`. It is refused with `409 checklist_failed` when a clip has a red point in the checklist (for example: the permission has ended), and with `409 conflict` while the job is still running.

## Errors

```json
{ "error": { "code": "rights_not_confirmed", "message": "…", "hint": "Open Repurpose → Check rights …" } }
```

| HTTP | `code` | Meaning |
|---|---|---|
| 400 | `bad_request` | something in the request is missing or wrong |
| 401 | `unauthorized` | the key is missing or wrong |
| 403 | `rights_not_confirmed`, `download_not_allowed`, `forbidden` | confirm the rights in the app; the owner switched off downloads; the request comes from a web page |
| 404 | `not_found`, `private` | no such job, video or file; the post is private or deleted |
| 405 | `method_not_allowed` | GET instead of POST, or the other way round |
| 409 | `conflict`, `checklist_failed`, `interrupted`, `cancelled` | the job is still running; a red point in the checklist |
| 413 | `too_large` | the request is bigger than 1 MB |
| 422 | `too_short`, `corrupt_file`, `not_supported` | the video cannot be used |
| 424 | `auth`, `cookie_expired`, `not_ready`, `no_media_link` | a key or cookie of a source is missing or old; the platform gives no file (use **Attach file** in the app) |
| 429 | `rate_limited`, `quota` | too many requests at the source; see `retry_after` (seconds) |
| 451 | `region_blocked` | not available in your country |
| 502, 504, 507 | `network`, `server`, `bad_response`, `timeout`, `disk_full` | the source does not answer; the disk is full |

## Example: find, wait, download, ZIP (Node.js 22)

```js
const base = "http://127.0.0.1:8765", headers = { Authorization: `Bearer ${process.env.CLSTUDIO_KEY}`, "Content-Type": "application/json" };
const call = async (method, path, body) => {
  const r = await fetch(base + path, { method, headers, body: body && JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`${j.error.code}: ${j.error.message} ${j.error.hint ?? ""}`);
  return j;
};
// videos a person has already confirmed in the app
const ready = await call("GET", "/api/discovery/queue?rights_status=ready&sort=views&limit=5");
let job = await call("POST", "/api/downloads/batch", { source_ids: ready.items.map(v => v.id), auto_repurpose: true, preset: "tiktok_9_16", options: { count: 3, language: "en" } });
while (["queued", "processing"].includes(job.status)) {
  await new Promise(r => setTimeout(r, 2000));
  job = await call("GET", `/api/jobs/${job.job_id}`);
  console.log(job.status, job.summary);
}
const zip = await fetch(`${base}/api/exports/${job.job_id}/zip`, { headers });
await (await import("node:fs/promises")).writeFile("clips.zip", Buffer.from(await zip.arrayBuffer()));
```
