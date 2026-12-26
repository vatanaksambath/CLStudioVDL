// A local stand-in for the platforms and services the Repurpose Studio talks to (TikHub, a Douyin/TikTok server v4 and v5, YouTube, Meta, Bilibili, oEmbed, a file host).
// The answers have the shape of the real services, cut down to the fields the app reads. Used by the unit tests and the click-through test.
import fs from "node:fs";
import http from "node:http";

const NOW = () => Math.floor(Date.now() / 1000);
/** One Douyin/TikTok post as their app API sends it. */
export const aweme = (id, o = {}) => ({
  aweme_id: String(id), desc: o.desc ?? `竹屋 第${id}集 #竹子 #手工`, create_time: NOW() - (o.age ?? 3600), region: o.region ?? "CN", duration: (o.sec ?? 30) * 1000,
  author: { nickname: o.nick ?? "竹匠阿明", unique_id: o.handle ?? "zhujiang", sec_uid: "MS4wLjABAAAA_test", uid: "99" },
  text_extra: [{ hashtag_name: "竹子" }], statistics: { play_count: o.views ?? 0, digg_count: o.likes ?? 52000, comment_count: 310, share_count: 900, collect_count: 4100 },
  video: { width: o.w ?? 1080, height: o.h ?? 1920, duration: (o.sec ?? 30) * 1000, cover: { url_list: [`${o.base ?? ""}/files/cover.jpg`] }, play_addr: { url_list: [`${o.base ?? ""}/files/clean-${id}.mp4`] }, download_addr: { url_list: [`${o.base ?? ""}/files/marked-${id}.mp4`] } },
  video_control: { allow_download: o.allow ?? true },
});

export async function fakePlatforms(o = {}) {
  const calls = [], state = { flaky: new Set(), limited: 0, cookieExpired: false, files: new Map(), slow: 0, down: new Set(), ...o };
  let base = "";
  const json = (res, body, status = 200, headers = {}) => { res.writeHead(status, { "Content-Type": "application/json", ...headers }); res.end(JSON.stringify(body)); };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, base), p = u.pathname, q = Object.fromEntries(u.searchParams);
    let raw = "";
    req.on("data", d => (raw += d));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : null;
      calls.push({ path: p, q, body, method: req.method, headers: req.headers });
      for (const d of state.down) if (p.startsWith(d)) return json(res, { detail: "Service unavailable" }, 503);

      // ---------------------------------------------------------------- files
      // Internet Archive gives its files at /download/<id>/<file>
      if (/cover/.test(p) && state.coverBusy > 0) { state.coverBusy--; return json(res, {}, 429, { "Retry-After": "2" }); }
      if (p.startsWith("/files/") || p.startsWith("/ia/download/") || p.startsWith("/ia/services/img/")) {
        const name = p.startsWith("/ia/services") ? "cover" : p.split("/").pop();
        if (/cover/.test(name)) { const b = (typeof state.cover === "function" ? state.cover() : state.cover) ?? Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"); res.writeHead(200, { "Content-Type": "image/png" }); return res.end(b); }
        if (/webpage/.test(name)) { res.writeHead(200, { "Content-Type": "text/html" }); return res.end("<html>Please sign in</html>"); }
        if (/garbage/.test(name)) { res.writeHead(200, { "Content-Type": "video/mp4" }); return res.end(Buffer.alloc(5000, 7)); }
        if (/gone/.test(name)) return json(res, { error: "expired" }, 403);
        const file = state.files.get(name) ?? state.files.get("*");
        if (!file) return json(res, { error: "no file" }, 404);
        const all = fs.readFileSync(file), m = /bytes=(\d+)-/.exec(req.headers.range ?? ""), from = m ? Number(m[1]) : 0;
        const part = all.subarray(from);
        res.writeHead(m ? 206 : 200, { "Content-Type": "video/mp4", "Content-Length": part.length, ...(m ? { "Content-Range": `bytes ${from}-${all.length - 1}/${all.length}` } : {}) });
        if (req.method === "HEAD") return res.end();
        if (state.flaky.has(name)) { state.flaky.delete(name); res.write(part.subarray(0, Math.floor(part.length / 2))); return setTimeout(() => res.destroy(), 30); }
        if (state.slow) { let i = 0; const step = Math.ceil(part.length / 20); const t = setInterval(() => { if (res.destroyed) return clearInterval(t); res.write(part.subarray(i, i + step)); i += step; if (i >= part.length) { clearInterval(t); res.end(); } }, state.slow); return; }
        return res.end(part);
      }

      // ---------------------------------------------------------------- public videos with an open license: Internet Archive, Wikimedia Commons, NASA, PeerTube
      const nothing = s => /zebra/.test(s ?? "") && !/ OR /.test(s);          // "bamboo zebra": nothing has both words
      const CC = "https://creativecommons.org", IA = [
        { identifier: "bamboo-workshop-1958", title: "Bamboo Workshop (1958)", creator: "Prelinger Archives", licenseurl: `${CC}/publicdomain/mark/1.0/`, downloads: 48210, publicdate: "2019-04-02T10:00:00Z", subject: ["bamboo", "craft"], runtime: "12:31", collection: ["prelinger"] },
        { identifier: "bamboo_house_timelapse", title: "Bamboo house, one week in two minutes", creator: "Forest Makers", licenseurl: `${CC}/licenses/by/4.0/`, downloads: 9120, publicdate: "2024-05-12T08:00:00Z", subject: "bamboo; house", runtime: "0:02:04", collection: ["stock_footage", "moviesandfilms"] },
        { identifier: "bamboo-film-copy", title: "Bamboo, the whole film", creator: "someone", licenseurl: `${CC}/publicdomain/mark/1.0/`, downloads: 99999, publicdate: "2024-05-12T08:00:00Z", subject: "bamboo", collection: ["opensource_movies", "community"] },
        { identifier: "bamboo-nc", title: "Bamboo, not for money", creator: "X", licenseurl: `${CC}/licenses/by-nc/4.0/`, downloads: 5, publicdate: "2024-05-12T08:00:00Z", collection: ["opensource_movies"] },
      ];
      if (p === "/ia/advancedsearch.php") return json(res, { responseHeader: { status: 0 }, response: { numFound: IA.length, start: 0, docs: nothing(q.q) ? [] : IA.filter(d => !/collection:/.test(q.q) || d.collection.some(x => q.q.includes(x))) } });
      if (p.startsWith("/ia/metadata/")) {
        const d = IA.find(x => x.identifier === p.split("/").pop());
        return json(res, d ? { created: NOW(), server: "ia800.example", dir: "/1/items", metadata: { ...d, mediatype: "movies" }, files: [{ name: `${d.identifier}_meta.xml`, format: "Metadata", size: "800" }, { name: "Master copy.mpeg", source: "original", format: "MPEG2", size: "900000000", width: "720", height: "480", length: "751.2" }, { name: "Master copy.mp4", source: "derivative", format: "h.264", size: "60000000", width: "640", height: "480", length: "751.2" }, { name: "Master copy.ogv", source: "derivative", format: "Ogg Video", size: "50000000", width: "400", height: "300" }] } : {});
      }
      if (p === "/wm/w/api.php" && state.wmBusy > 0) { state.wmBusy--; return json(res, { error: { code: "cirrussearch-too-busy-error", info: "Search is currently too busy. Please try again later." }, servedby: "mw" }); }          // with "200 OK", like the real one
      if (p === "/wm/w/api.php") {
        const file = (pageid, title, lic, x = {}) => ({ pageid, ns: 6, title: `File:${title}.webm`, index: x.index ?? 1, videoinfo: [{ timestamp: "2023-11-03T09:12:00Z", user: "DaraK", size: 512000000, width: 3840, height: 2160, duration: 41.5, thumburl: `${base}/files/cover.jpg`, thumbwidth: 500, thumbheight: 281, url: `${base}/files/wm-${pageid}-original.webm`, descriptionurl: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(title.replace(/ /g, "_"))}.webm`, mime: "video/webm",
          extmetadata: { ObjectName: { value: title }, ImageDescription: { value: "<p>Building a bridge #bamboo</p>" }, Artist: { value: '<a href="//commons.wikimedia.org/wiki/User:DaraK">Dara &amp; Kim</a>' }, LicenseShortName: { value: lic }, ...(x.url ? { LicenseUrl: { value: x.url } } : {}) },
          derivatives: [{ src: `${base}/files/wm-${pageid}-original.webm`, type: "video/webm", width: 3840, height: 2160 }, ...["360p.vp9", "1080p.vp9", "720p.vp9"].map(k => ({ src: `${base}/files/wm-${pageid}-${k}.webm`, type: "video/webm; codecs=\"vp9, opus\"", transcodekey: `${k}.webm`, width: parseInt(k) * 16 / 9, height: parseInt(k) })), { src: `${base}/files/wm-${pageid}.m3u8`, type: "application/vnd.apple.mpegurl", transcodekey: "hls", width: 1920, height: 1080 }] }] });
        const all = [file(101, "Bamboo bridge in the forest", "CC BY-SA 4.0", { url: `${CC}/licenses/by-sa/4.0`, index: 2 }), file(102, "ស្ពានឫស្សី", "CC0", { index: 1 }), file(103, "Bamboo logo film", "Fair use", { index: 3 }), { pageid: 104, ns: 6, title: "File:Bamboo.pdf", index: 4, videoinfo: [{ mime: "application/pdf", width: 100, height: 100, url: "x" }] }];
        const pages = q.generator === "search" ? (nothing(q.gsrsearch) ? [] : all) : q.pageids ? all.filter(x => String(x.pageid) === q.pageids) : all.filter(x => x.title === q.titles);
        return json(res, { batchcomplete: true, ...(q.generator && !pages.length ? {} : { query: { pages: pages.length ? pages : [{ ns: 6, title: q.titles, missing: true }] } }) });
      }
      if (p === "/nasa/search") {
        const item = (nasa_id, title, description) => ({ href: `${base}/nasa/x.json`, data: [{ nasa_id, title, description, media_type: "video", center: "JSC", date_created: "2024-07-20T00:00:00Z", keywords: ["Moon", "Forest"] }], links: [{ href: `${base}/files/cover ${nasa_id}~thumb.jpg`, rel: "preview", render: "image" }] });
        const all = [item("jsc2024m000101", "Forests seen from space", "The green Earth."), item("other 7", "A song from orbit", "Music © 2020 Some Band")];
        return json(res, { collection: { version: "1.0", items: q.nasa_id ? all.filter(x => x.data[0].nasa_id === q.nasa_id) : nothing(q.q) ? [] : all, metadata: { total_hits: 2 } } });
      }
      if (p.startsWith("/nasa/asset/")) return json(res, { collection: { items: ["orig", "large", "medium", "mobile", "preview"].map(k => ({ href: `${base}/files/nasa~${k}.mp4` })).concat([{ href: `${base}/files/cover~thumb.jpg` }, { href: `${base}/files/nasa.srt` }]) } });
      const PT = "9c9de5e8-0a1e-484a-b099-e80766180a6d", tube = (o = {}) => ({ id: 5, uuid: PT, shortUUID: "kkGMgK9ZtnKfYAgnEtQxbv", name: "Building a bamboo raft", url: `${base}/w/kkGMgK9ZtnKfYAgnEtQxbv`, duration: 95, licence: { id: 1, label: "Attribution" }, language: { id: "en", label: "English" }, isLive: false, nsfw: false, aspectRatio: 0.5625, views: 1520, likes: 88, comments: 4, publishedAt: "2026-10-01T08:00:00Z", previewUrl: `${base}/files/cover.jpg`, thumbnailUrl: `${base}/files/cover.jpg`, tags: ["bamboo", "raft"], account: { name: "river", displayName: "River Crafts", url: `${base}/accounts/river` }, channel: { name: "river_channel", displayName: "River Crafts", url: `${base}/video-channels/river_channel` }, ...o });
      if (p === "/pt/api/v1/search/videos") return json(res, { total: 3, data: [tube(), tube({ uuid: "9c9de5e8-0a1e-484a-b099-e80766180a6e", name: "Raft, all rights reserved", licence: { id: 9, label: "All Rights Reserved" } }), tube({ uuid: "9c9de5e8-0a1e-484a-b099-e80766180a6f", name: "Not for everybody", nsfw: true })] });
      if (p.startsWith("/api/v1/videos/")) {
        const f = (id, r, o = {}) => ({ id, resolution: { id: r, label: `${r}p` }, size: r * 40000, fps: 30, hasAudio: true, hasVideo: true, fileUrl: `${base}/files/pt-${r}.mp4`, fileDownloadUrl: `${base}/files/pt-${r}.mp4`, ...o });
        return json(res, [PT, "kkGMgK9ZtnKfYAgnEtQxbv"].includes(p.split("/").pop()) ? { ...tube(), downloadEnabled: state.noDownload !== true, files: state.apart ? [] : [f(1, 480), f(2, 1080), f(3, 2160)], streamingPlaylists: state.apart ? [{ id: 1, files: [f(11, 0, { hasVideo: false }), f(12, 720, { hasAudio: false }), f(13, 1080, { hasAudio: false })] }] : [] } : { error: "Video not found", status: 404 }, [PT, "kkGMgK9ZtnKfYAgnEtQxbv"].includes(p.split("/").pop()) ? 200 : 404);
      }

      // ---------------------------------------------------------------- TikHub
      if (p.startsWith("/tikhub/api/v1/")) {
        const r = p.slice("/tikhub/api/v1/".length), ok = data => json(res, { code: 200, message: "Request successful", data });
        if (req.headers.authorization !== "Bearer tk-good") return json(res, { detail: { code: 401, message: "Invalid API key" } }, 401);
        if (state.limited > 0) { state.limited--; return json(res, { detail: "Too many requests" }, 429, { "Retry-After": "1" }); }
        const A = (id, x) => aweme(id, { base, ...x });
        switch (r) {
          case "tikhub/user/get_user_info": return json(res, { code: 200, api_key_data: { api_key_name: "test" }, user_data: { email: "x", balance: 4.2 } });
          case "douyin/billboard/fetch_hot_total_video_list": return ok({ code: 0, data: { objs: [{ item_id: "1" }], aweme_list: [A(7411, { likes: 900000, desc: "一个人在山里盖竹屋，第三天 #竹子 #手工" }), A(7412, { likes: 200, sec: 400, desc: "竹编篮子完整教程 #竹编" }), A(7413, { desc: "爷爷用竹子做了一座桥 #竹子 #老手艺" })] } });
          case "douyin/search/fetch_video_search_v2": return ok({ business_data: [{ data: { aweme_info: A(7501, { desc: `${body.keyword} 搜索` }) } }, { data: { aweme_info: { ...A(7502), images: [{ url_list: ["x"] }] } } }] });
          case "douyin/search/fetch_challenge_search_v2": return ok({ challenge_list: [{ challenge_info: { cid: "556", cha_name: body.keyword } }] });
          case "douyin/app/v3/fetch_hashtag_video_list": return ok({ aweme_list: q.ch_id === "556" ? [A(7601)] : [] });
          case "douyin/app/v3/fetch_user_post_videos": return ok({ aweme_list: [A(7701), A(7702)] });
          case "douyin/app/v3/fetch_one_video": return ok({ aweme_detail: A(q.aweme_id, { allow: !String(q.aweme_id).endsWith("0") }) });
          case "douyin/app/v3/fetch_hot_search_list": return ok({ data: { word_list: [{ word: "竹子做的房子", hot_value: 11800000 }, { word: "手工达人", hot_value: 9900000 }] } });
          case "tiktok/web/fetch_explore_post": return ok({ itemList: [{ id: "8101", desc: "Bamboo house #diy", createTime: NOW() - 9000, author: { uniqueId: "maker", nickname: "Maker" }, stats: { playCount: 2500000, diggCount: 310000 }, video: { width: 576, height: 1024, duration: 41, cover: `${base}/files/cover.jpg`, downloadAddr: `${base}/files/marked-8101.mp4`, playAddr: `${base}/files/clean-8101.mp4` } }] });
          case "tiktok/app/v3/fetch_video_search_result": return ok({ search_item_list: [{ aweme_info: A(8201, { region: "US", handle: "maker", views: 1200 }) }] });
          case "tiktok/app/v3/fetch_hashtag_search_result": return ok({ challenge_list: [{ challenge_info: { cid: "77", cha_name: "diy" } }] });
          case "tiktok/app/v3/fetch_hashtag_video_list": return ok({ aweme_list: [A(8301, { handle: "maker" })] });
          case "tiktok/app/v3/fetch_user_post_videos": return ok({ aweme_list: [A(8401, { handle: q.unique_id })] });
          case "tiktok/app/v3/fetch_one_video": return ok({ aweme_details: [A(q.aweme_id, { handle: "maker" })] });
          case "tiktok/web/fetch_trending_searchwords": return ok({ data: [{ trendingSearchWord: "bamboo life hack" }, { trendingSearchWord: "tiny home" }] });
          case "kuaishou/app/fetch_hot_board_detail": case "kuaishou/app/search_video_v2": case "kuaishou/app/fetch_user_post_v2": case "kuaishou/app/fetch_one_video_by_url":
            return ok({ mixFeeds: [{ feed: { photo_id: 5551, caption: "竹编教程 #手工#", user_name: "老木匠", user_id: 31, share_info: "userId=3xq&photoId=3xabc99", duration: 48000, view_count: 880000, like_count: 12000, main_mv_urls: [{ url: `${base}/files/ks.mp4` }], cover_thumbnail_urls: [{ url: `${base}/files/cover.jpg` }], ext_params: { w: 720, h: 1280 }, timestamp: Date.now() - 7200_000 } }] });
          case "xiaohongshu/web_v3/fetch_homefeed": case "xiaohongshu/app_v2/search_notes": case "xiaohongshu/app_v2/get_user_posted_notes": case "xiaohongshu/app_v2/get_video_note_detail":
            return ok({ data: { items: [{ model_type: "note", note: { id: "66b0c1d2000000001f00abcd", type: "video", title: "竹子收纳架", desc: "自己做 #收纳[话题]#", xsec_token: "ABtok=", user: { nickname: "小竹", userid: "5f00" }, liked_count: "1.2万", collected_count: 3000, timestamp: NOW() - 1000, video_info_v2: { media: { stream: { h264: [{ master_url: "http://sns-video.example/xhs.mp4", width: 1080, height: 1440, duration: 25000 }] } } }, images_list: [{ url: `${base}/files/cover.jpg` }] } }] } });
          case "bilibili/web/fetch_com_popular": case "bilibili/web/fetch_general_search": case "bilibili/web/fetch_user_post_videos":
            return ok({ data: { list: [{ bvid: "BV1xx411c7mD", title: "竹屋<em>建造</em>", duration: "12:31", play: "35.2万", author: "山里人", mid: 12, pubdate: NOW() - 5000, pic: "//i0.example/x.jpg" }] } });
          case "bilibili/web/fetch_one_video": return ok({ data: { bvid: q.bv_id, title: "竹屋建造", duration: 751, owner: { mid: 12, name: "山里人" }, stat: { view: 352000, like: 9000 }, dimension: { width: 1920, height: 1080, rotate: 0 }, pubdate: NOW() - 5000, copyright: 2 } });
          case "bilibili/web/fetch_hot_search": return ok({ data: { trending: { list: [{ keyword: "竹编", show_name: "竹编挑战" }] } } });
          case "kuaishou/web/fetch_kuaishou_hot_list_v2": return ok({ hots: [{ name: "竹筒饭", hotValue: "980万" }] });
          case "instagram/v3/get_explore": case "instagram/v2/search_reels": case "instagram/v2/fetch_hashtag_posts": case "instagram/v2/fetch_user_reels": case "instagram/v2/fetch_post_info":
            return ok({ items: [{ code: "DAbc123", product_type: "clips", media_type: 2, caption: { text: "Bamboo kitchen #bamboo" }, user: { username: "forestmaker" }, play_count: 640000, like_count: 21000, video_duration: 33.5, original_width: 1080, original_height: 1920, taken_at: NOW() - 80000, video_versions: [{ url: `${base}/files/ig.mp4` }], image_versions2: { candidates: [{ url: `${base}/files/cover.jpg` }] } }] });
        }
        return json(res, { detail: { code: 404, message: `no such endpoint ${r}` } }, 404);
      }

      // ---------------------------------------------------------------- Douyin_TikTok_Download_API, version 4
      if (p.startsWith("/dtk4/")) {
        const r = p.slice(6);
        if (state.cookieExpired && r.startsWith("api/")) return json(res, { detail: { code: 400, message: "Cookie expired, please log in again" } }, 400);
        if (r === "api/hybrid/video_data") { const id = /(\d{6,})/.exec(q.url)?.[1] ?? "1"; return json(res, { code: 200, router: "/api/hybrid/video_data", data: aweme(id, { base }) }); }
        if (r === "api/douyin/web/fetch_user_post_videos") return json(res, { code: 200, data: { aweme_list: [aweme(7701, { base })] } });
        if (r === "api/tiktok/web/get_sec_user_id") return json(res, { code: 200, data: "SEC1" });
        if (r === "api/tiktok/web/fetch_user_post") return json(res, { code: 200, data: { itemList: [{ id: "8501", desc: "x", createTime: NOW(), author: { uniqueId: "me", nickname: "Me" }, video: { duration: 20, width: 576, height: 1024 } }] } });
        return json(res, { detail: "Not Found" }, 404);
      }
      // ---------------------------------------------------------------- version 5
      if (p.startsWith("/dtk5/api/v1/")) {
        const r = p.slice("/dtk5/api/v1/".length), ok = (data, status = 200) => json(res, { success: true, data, error: null, meta: {} }, status), bad = (code, message, status, extra = {}) => json(res, { success: false, data: null, error: { code, message, ...extra } }, status);
        if (req.headers["x-api-key"] !== "dtk_good") return bad("UNAUTHENTICATED", "Missing or invalid API key", 401);
        const post = (platform, id) => ({ platform, content_id: String(id), kind: "video", web_url: "", title: "Bamboo bridge #build", created_at: new Date().toISOString(), duration_ms: 42000, author: { unique_id: "me", nickname: "Me", sec_uid: "S" }, stats: { play_count: 1000, digg_count: 50 }, media: { covers: [`${base}/files/cover.jpg`], video: { urls: [`${base}/files/clean-${id}.mp4`], width: 1080, height: 1920 }, access: { session_bound: platform === "tiktok" } }, tags: ["bamboo"] });
        if (r === "auth/me") return ok({ name: "test" });
        if (r === "parse") return ok({ task_id: "t1", state: "queued" }, 202);
        if (r === "tasks/t1") { state.polls = (state.polls ?? 0) + 1; const link = [...calls].reverse().find(c => c.path.endsWith("/parse"))?.body?.url ?? ""; return ok(state.polls % 2 ? { state: "running" } : { state: "done", data: post(/tiktok/.test(link) ? "tiktok" : "douyin", /(\d{4,})/.exec(link)?.[1] ?? "1") }); }
        if (r === "tasks/tfail") return ok({ state: "failed", error: { code: "CONTENT_PRIVATE", message: "This post is private" } });
        if (r === "douyin/user/posts" || r === "tiktok/user/posts" || r === "tiktok/search/posts" || r === "tiktok/hashtag/posts") return ok({ items: [post(r.split("/")[0], 9001), post(r.split("/")[0], 9002)], cursor: 0, has_more: false });
        if (r === "tiktok/hashtag") return ok({ hashtag_id: "4242", name: q.name });
        if (r === "douyin/trending") return ok({ items: [{ title: "竹子挑战", hot_value: 5000000 }] });
        if (r === "downloads") return bad("NOT_CONFIGURED", "No downloader", 501);
        return bad("NOT_FOUND", "no route", 404);
      }

      // ---------------------------------------------------------------- YouTube
      if (p.startsWith("/yt/")) {
        if (q.key !== "yt-good") return json(res, { error: { code: 400, message: "API key not valid" } }, 400);
        if (p === "/yt/search") return json(res, { items: [{ id: { videoId: "aaaaaaaaaa1" } }, { id: { videoId: "aaaaaaaaaa2" } }] });
        if (p === "/yt/channels") return json(res, { items: [{ id: "UC1", contentDetails: { relatedPlaylists: { uploads: "UU1" } } }] });
        if (p === "/yt/playlistItems") return json(res, { items: [{ contentDetails: { videoId: "aaaaaaaaaa1" } }] });
        if (p === "/yt/videos") return json(res, { items: (q.id ?? "aaaaaaaaaa1").split(",").filter(id => id !== "deleted0000").map((id, i) => ({ id, snippet: { title: `Bamboo short ${id} #bamboo`, channelId: "UCabcdefghijklmnopqrstuv", channelTitle: "BambooZara", publishedAt: new Date(Date.now() - 86400_000).toISOString(), tags: ["bamboo"], thumbnails: { high: { url: `${base}/files/cover.jpg` } } }, statistics: { viewCount: String(5_000_000 - i * 1000), likeCount: "90000" }, contentDetails: { duration: "PT45S" }, status: { license: i ? "youtube" : "creativeCommon" }, player: { embedWidth: "563", embedHeight: "1000" } })) });
      }
      // ---------------------------------------------------------------- Meta
      if (p.startsWith("/graph/")) {
        if (q.access_token !== "EAA-good") return json(res, { error: { message: "Error validating access token: Session has expired", type: "OAuthException", code: 190 } }, 400);
        const r = p.split("/").slice(3).join("/"), media = [{ id: "1", media_type: "VIDEO", media_url: `${base}/files/ig.mp4`, permalink: "https://www.instagram.com/reel/DOwn111/", caption: "My bamboo roof #bamboo", like_count: 10, comments_count: 1, timestamp: "2026-12-20T10:00:00+0000" }, { id: "2", media_type: "IMAGE", permalink: "https://www.instagram.com/p/DPic/", caption: "photo", timestamp: "2026-12-20T10:00:00+0000" }];
        if (r === "ig_hashtag_search") return json(res, { data: [{ id: "h1" }] });
        if (r === "h1/top_media") return json(res, { data: media });
        if (r === "178/media") return json(res, { data: media.map(m => ({ ...m, username: "bamboozara" })) });
        if (r === "178") return json(res, /business_discovery/.test(q.fields) ? { business_discovery: { username: "other", media: { data: media } } } : { username: "bamboozara" });
        const fb = { id: "700100", title: "Bamboo hut", created_time: "2026-12-19T08:00:00+0000", length: 21.5, permalink_url: "/reel/700100/", source: `${base}/files/fb.mp4`, picture: `${base}/files/cover.jpg`, format: [{ width: 720, height: 1280 }], from: { name: "BambooZara" } };
        if (r === "page1/videos") return json(res, { data: [fb] });
        if (r === "page1") return json(res, { id: "page1", name: "BambooZara", username: "bamboozara" });
        if (r === "700100") return json(res, fb);
        return json(res, { error: { message: "Unsupported get request" } }, 400);
      }
      // ---------------------------------------------------------------- no key
      if (p === "/bili/x/web-interface/popular") return json(res, { code: 0, data: { list: [{ bvid: "BV1aa411c7mA", title: "手工竹床", duration: 95, owner: { mid: 7, name: "阿木" }, stat: { view: 2100000, like: 88000 }, dimension: { width: 1080, height: 1920, rotate: 0 }, pubdate: NOW() - 4000, copyright: 1, pic: `${base}/files/cover.jpg` }] } });
      if (p === "/bili/x/web-interface/view") return q.bvid === "BV1zz411c7mZ" ? json(res, { code: 62002, message: "稿件不可见" }) : json(res, { code: 0, data: { bvid: q.bvid, title: "手工竹床", duration: 95, owner: { mid: 7, name: "阿木" }, stat: { view: 2100000 }, dimension: { width: 1920, height: 1080, rotate: 0 }, pubdate: NOW() } });
      if (p === "/bilisearch/main/hotword") return json(res, { code: 0, list: [{ keyword: "竹编", show_name: "竹编挑战" }] });
      if (p === "/ttweb/oembed") return json(res, { title: "Bamboo cup hack #diy", author_name: "Maker", author_url: "https://www.tiktok.com/@maker", thumbnail_url: `${base}/files/cover.jpg` });
      if (p === "/ytweb/oembed") return json(res, { title: "Bamboo roof", author_name: "Zara", author_url: "https://www.youtube.com/@zara", thumbnail_url: `${base}/files/cover.jpg`, width: 113, height: 200 });
      if (p === "/feed.json") return json(res, { items: [{ id: "a1", title: "Forest walk", file: `${base}/files/feed-a1.mp4`, license: "Stock license 5521", tags: "forest, walk", duration: 20, width: 1920, height: 1080, views: 5 }, { id: "a2", title: "Bamboo cut", file: `${base}/files/feed-a2.mp4` }] });
      if (p.startsWith("/s/")) { res.writeHead(302, { Location: { "/s/dy": "https://www.iesdouyin.com/share/video/7419999999999999999/?region=CN", "/s/evil": "https://evil.example/login" }[p] ?? "/" }); return res.end(); }
      json(res, { error: `not faked: ${p}` }, 404);
    });
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  return { base, calls, state, close: () => new Promise(r => { server.closeAllConnections?.(); server.close(r); }) };
}
