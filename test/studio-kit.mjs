// What the two click-through tests of the Repurpose tab share: the app with local stand-ins for all platforms and the AI,
// painted test videos, and short names for common steps.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { launch } from "./ui-kit.mjs";
import { fakePlatforms } from "./fixtures/fake-platforms.mjs";
import { fakeGemini } from "./fixtures/fake-gemini.mjs";

export const must = (ok, what) => { if (!ok) throw new Error(what); };

export async function studioTest(folder) {
  const shots = path.resolve(folder);
  fs.mkdirSync(shots, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "clstudio-re Zara's វីដេអូ-"));      // a difficult folder name on purpose
  const ff = (await import("ffmpeg-static")).default, at = n => path.join(tmp, n);
  const run = (...a) => new Promise((ok, no) => { const p = spawn(ff, ["-v", "error", "-y", ...a], { stdio: ["ignore", "ignore", "pipe"] }); let e = ""; p.stderr.on("data", d => (e += d)); p.on("close", c => (c ? no(new Error(e.slice(-800))) : ok())); });
  const plat = await fakePlatforms(), ai = await fakeGemini();
  const start = () => launch({
    tmp, shots, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"], cleanup: async () => { await plat.close(); await ai.close(); fs.rmSync(tmp, { recursive: true, force: true }); },
    env: { FAS_STUDIO_BASE: plat.base, GEMINI_API_KEY: "test-gemini", GOOGLE_GEMINI_BASE_URL: ai.base, YOUTUBE_API_KEY: "yt-good", ANTHROPIC_API_KEY: "", FB_PAGE_TOKEN: "", FAS_UPDATE_URL: `${plat.base}/none` },
  });
  let kit = await start(), lost = 0;                       // lost = failed steps before a restart (UI_KEEP_GOING)
  kit.win.setDefaultTimeout(12_000);
  /** The window of the app that runs now (also after a restart). */
  const win = new Proxy({}, { get: (_t, k) => { const v = kit.win[k]; return typeof v === "function" ? v.bind(kit.win) : v; } });
  const step = (...a) => kit.step(...a), shot = (...a) => kit.shot(...a), tab = t => kit.tab(t), stubDialog = f => kit.stubDialog(f), clipboard = () => kit.clipboard(), cutOff = () => kit.cutOff(), end = async name => { if (lost) { console.log(`${lost} step(s) failed before the restart`); await kit.finish(1); } await kit.end(name); };
  /** Closes the app like a user does and opens it again with the same folder. */
  const restart = async () => {
    await kit.check(); await kit.close(); lost += kit.failures();
    if (kit.problems().length) { console.error(kit.problems().join("\n")); process.exit(1); }
    kit = await start(); kit.win.setDefaultTimeout(12_000);
  };

  const sub = n => win.click(`#rSubs button[data-sub="${n}"]`), studio = (fn, ...a) => win.evaluate(([f, a]) => window.api.studio[f](...a), [fn, a]);
  const top = () => win.evaluate(() => document.querySelector("main").scrollTo(0, 0)), pics = () => win.evaluate(() => Promise.all([...document.querySelectorAll("#tab-repurpose img, .modal img")].map(i => i.decode().catch(() => undefined))));
  const films = () => win.waitForFunction(() => [...document.querySelectorAll(".modal video")].every(v => v.readyState > 1 || v.error), null, { timeout: 5000 }).catch(() => undefined);
  const still = async (name, sel) => { await pics(); await films(); await win.waitForTimeout(await win.$(".modal video") ? 1500 : 250); await shot(name, sel); };          // the player shows its loading circle a little longer
  const until = (fn, arg, ms = 12_000) => win.waitForFunction(fn, arg, { timeout: ms });
  const jobDone = async id => { for (const late = Date.now() + 240_000; Date.now() < late; await win.waitForTimeout(250)) { const j = await studio("job", id); if (!["queued", "processing"].includes(j.status)) return j; } throw new Error("the job does not end"); };
  const newestJob = async () => (await studio("state")).jobs.sort((a, b) => b.created_at.localeCompare(a.created_at))[0];

  /** Paints a jungle scene, so the test videos and preview pictures look like real ones. */
  const paint = ([w, h, n]) => {
    const c = Object.assign(document.createElement("canvas"), { width: w, height: h }), x = c.getContext("2d"), P = [["#f7c873", "#f2855a", "#54707a"], ["#bfe3ea", "#7fbac6", "#3f6f68"], ["#f3b6a3", "#b06c8b", "#4a4a73"], ["#dfeccb", "#9ccba0", "#3f7a55"], ["#ffd9a0", "#e79a5f", "#7a5a44"], ["#9fb6d8", "#5c77a8", "#28365c"]][n % 6];
    let s = n * 97 + 13; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647), g = x.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, P[0]); g.addColorStop(0.55, P[1]); g.addColorStop(1, P[2]); x.fillStyle = g; x.fillRect(0, 0, w, h);
    x.fillStyle = "#fff6dc"; x.beginPath(); x.arc(w * (0.25 + 0.5 * r()), h * 0.24, Math.min(w, h) * 0.07, 0, 7); x.fill();
    [["#6f9187", 0.46, 0.16], ["#48705f", 0.56, 0.12], ["#2c5143", 0.66, 0.08]].forEach(([col, y, a]) => { x.fillStyle = col; x.beginPath(); x.moveTo(0, h); for (let i = 0; i <= 14; i++) x.lineTo((w * i) / 14, h * (y - a * r())); x.lineTo(w, h); x.fill(); });
    x.fillStyle = "#1f3d31"; x.fillRect(0, h * 0.78, w, h); x.fillStyle = "#8fd0d6"; x.beginPath(); x.ellipse(w * 0.5, h * 0.93, w * 0.6, h * 0.06, 0, 0, 7); x.fill();
    const u = Math.min(w, h), hx = w * (0.35 + 0.25 * r()), hy = h * 0.8, hw = u * 0.36;
    x.fillStyle = "#c89a4e"; for (let i = 0; i < 9; i++) x.fillRect(hx - hw / 2 + (hw * i) / 9, hy - hw * 0.55, hw / 11, hw * 0.55);
    x.fillStyle = "#3a2a18"; x.fillRect(hx - hw * 0.1, hy - hw * 0.36, hw * 0.2, hw * 0.36); x.fillStyle = "#7d5a2a"; x.beginPath(); x.moveTo(hx - hw * 0.68, hy - hw * 0.5); x.lineTo(hx, hy - hw); x.lineTo(hx + hw * 0.68, hy - hw * 0.5); x.fill();
    for (let i = 0; i < 9; i++) { const px = i % 2 ? w * (0.02 + 0.2 * r()) : w * (0.78 + 0.2 * r()), pw = u * (0.014 + 0.012 * r()); x.fillStyle = ["#5f9a45", "#7fb24f", "#46813c"][i % 3]; x.fillRect(px, 0, pw, h); x.fillStyle = "#2f5a2a"; for (let y = h * r() * 0.1; y < h; y += u * 0.13) x.fillRect(px - 1, y, pw + 2, 3); for (let k = 0; k < 5; k++) { x.save(); x.translate(px + pw / 2, h * (0.05 + 0.5 * r())); x.rotate(r() * 6); x.fillStyle = "#6fae4a"; x.beginPath(); x.ellipse(u * 0.05, 0, u * 0.055, u * 0.009, 0, 0, 7); x.fill(); x.restore(); } }
    return c.toDataURL("image/jpeg", 0.9).split(",")[1];
  };
  /** Draws a friendly person on a see-through picture (nobody real, because these pictures are in the user guide). The app's face finder recognizes the drawing. */
  const person = ([w, look]) => {
    const c = Object.assign(document.createElement("canvas"), { width: w, height: Math.round(w * 1.4) }), x = c.getContext("2d"), L = [{ hair: "#33211a", hair2: "#5a3b2a", skin: ["#f3c9a4", "#dba27a", "#b87c58"], top: "#f4f2ec", fold: "#d8d3c6", lip: "#b8514b" }, { hair: "#1d1a1c", hair2: "#3b3336", skin: ["#eebf98", "#cf9569", "#a86d49"], top: "#2f6f8f", fold: "#24566f", lip: "#a8524a" }][look];
    x.scale(w / 1000, w / 1000); x.lineCap = x.lineJoin = "round";
    const shape = (fill, d) => { x.fillStyle = fill; x.fill(new Path2D(d)); }, soft = (col, cx, cy, rx, ry, a = 1) => { x.save(); x.globalAlpha = a; x.translate(cx, cy); x.scale(1, ry / rx); const g = x.createRadialGradient(0, 0, 0, 0, 0, rx); g.addColorStop(0, col); g.addColorStop(1, col + "00"); x.fillStyle = g; x.fillRect(-rx, -rx, 2 * rx, 2 * rx); x.restore(); };
    const line = (col, wide, d) => { x.strokeStyle = col; x.lineWidth = wide; x.stroke(new Path2D(d)); };
    // hair behind, neck, shoulders, shirt
    shape(L.hair, look ? "M300 420 C280 180 390 110 505 110 C640 110 730 200 706 430 C700 520 660 560 640 580 L360 580 C330 550 304 500 300 420 Z" : "M268 470 C240 210 360 96 505 96 C660 96 768 220 736 470 C730 600 772 700 756 830 C700 880 640 800 620 760 L390 760 C360 810 300 880 246 830 C232 700 276 600 268 470 Z");
    const sk = x.createLinearGradient(0, 560, 0, 1000); sk.addColorStop(0, L.skin[2]); sk.addColorStop(0.3, L.skin[1]); sk.addColorStop(1, L.skin[1]);
    shape(sk, "M418 560 L582 560 C584 650 592 690 650 714 C760 748 842 780 872 1000 L886 1400 L114 1400 L128 1000 C158 780 240 748 350 714 C408 690 416 650 418 560 Z");
    shape(L.top, look ? "M350 716 C400 776 600 776 650 716 C770 750 850 790 884 1000 L900 1400 L100 1400 L116 1000 C150 790 230 750 350 716 Z" : "M322 742 L372 722 C384 838 440 880 500 880 C560 880 616 838 628 722 L678 742 C694 830 724 880 736 1000 L742 1400 L258 1400 L264 1000 C276 880 306 830 322 742 Z");
    for (let i = 0; i < 11; i++) line(L.fold, 4, `M${300 + i * 40} 1400 L${312 + i * 37.6} ${930 + 12 * Math.abs(i - 5)}`);
    for (const s of [-1, 1]) line(look ? L.fold : L.skin[2], 5, `M${500 + s * 262} 1400 C${500 + s * 262} 1200 ${500 + s * 256} 1040 ${500 + s * 246} 960`);          // arms
    // face
    const f = x.createRadialGradient(480, 380, 20, 500, 400, 250); f.addColorStop(0, L.skin[0]); f.addColorStop(0.6, L.skin[0]); f.addColorStop(1, L.skin[1]);
    shape(L.skin[1], "M338 380 C312 372 316 452 350 470 Z M662 380 C688 372 684 452 650 470 Z");
    const face = "M340 360 C336 220 420 176 500 176 C580 176 664 220 660 360 C660 470 620 560 560 604 C530 626 470 626 440 604 C380 560 340 470 340 360 Z";
    shape(f, face);
    x.save(); x.clip(new Path2D(face));
    soft(L.skin[2], 428, 372, 74, 44, 0.75); soft(L.skin[2], 572, 372, 74, 44, 0.75);                 // eye sockets
    soft("#e98f7c", 396, 474, 60, 44, 0.55); soft("#e98f7c", 604, 474, 60, 44, 0.55);                 // cheeks
    soft(L.skin[2], 500, 486, 52, 26, 0.7); soft(L.skin[2], 500, 582, 66, 20, 0.45); soft(L.skin[2], 500, 636, 170, 50, 0.7);          // under the nose, the lip and the chin
    soft("#fff3df", 500, 420, 20, 66, 0.7); soft("#fff3df", 500, 282, 110, 50, 0.45);                 // light on nose and forehead
    x.restore();
    for (const s of [-1, 1]) {
      const e = 500 + s * 70;
      line(L.hair, 15, `M${e - s * 38} 336 Q${e + s * 6} 314 ${e + s * 48} 338`);
      shape("#fdfaf4", `M${e - 36} 384 Q${e} 354 ${e + 36} 384 Q${e} 406 ${e - 36} 384 Z`);
      x.save(); x.clip(new Path2D(`M${e - 36} 384 Q${e} 354 ${e + 36} 384 Q${e} 406 ${e - 36} 384 Z`));
      x.fillStyle = "#4a2c1a"; x.beginPath(); x.arc(e, 381, 17, 0, 7); x.fill(); x.fillStyle = "#120b08"; x.beginPath(); x.arc(e, 381, 9, 0, 7); x.fill(); x.restore();
      x.fillStyle = "#fff"; x.beginPath(); x.arc(e + 6, 375, 4.5, 0, 7); x.fill();
      line("#24140e", 8, `M${e - 38} 385 Q${e} 351 ${e + 38} 385`); line("#24140e", 6, `M${e + s * 36} 384 L${e + s * 48} 374`); line(L.skin[2], 3, `M${e - 32} 391 Q${e} 409 ${e + 32} 391`);
    }
    line(L.skin[2], 5, "M480 474 Q500 488 520 474"); shape("#7a4630", "M476 472 Q484 464 490 474 Z M524 472 Q516 464 510 474 Z"); line(L.skin[2], 4, "M470 462 Q462 474 474 480 M530 462 Q538 474 526 480");
    // smile
    shape("#6d2a28", "M442 524 Q500 540 558 524 Q500 582 442 524 Z"); shape("#fffaf2", "M452 527 Q500 541 548 527 Q500 556 452 527 Z");
    shape(L.lip, "M438 523 Q474 508 500 516 Q526 508 562 523 Q500 536 438 523 Z M442 525 Q500 586 558 525 Q500 606 442 525 Z");
    // hair in front
    shape(L.hair, look ? "M322 400 C300 220 400 130 520 134 C650 140 706 240 684 400 C672 330 650 290 620 262 C560 280 450 270 410 240 C370 280 340 330 322 400 Z" : "M500 150 C420 200 356 280 340 420 C336 520 330 590 300 640 C262 560 256 440 272 340 C300 190 400 110 500 110 C610 110 704 190 730 340 C746 440 740 560 700 640 C672 590 664 520 660 420 C646 280 580 200 500 150 Z");
    x.globalAlpha = 0.6; for (const d of look ? ["M350 300 C390 200 470 168 540 170", "M400 220 C470 170 580 170 640 250"] : ["M470 146 C380 190 320 280 304 420", "M530 146 C620 190 680 280 696 420"]) line(L.hair2, 7, d);
    return c.toDataURL("image/png").split(",")[1];
  };
  const save = async (name, draw, a) => { fs.writeFileSync(at(name), Buffer.from(await win.evaluate(draw, a), "base64")); return at(name); }, picture = (name, w, h, n) => save(name, paint, [w, h, n]);
  const x264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"];
  /** A tone that sounds a little like speech, with a pause every few seconds. */
  const voice = (sec, hz = 180) => ["-f", "lavfi", "-i", `aevalsrc='0.4*sin(2*PI*${hz}*t)*max(0,sin(2*PI*3.5*t))*lt(mod(t,3.4),3)':d=${sec}`];

  /** Closes the setup guide and paints the videos and preview pictures of the test. */
  const media = async () => {
    await win.click("#oSkip"); await win.waitForSelector("#onb", { state: "detached" });
    const [tall, tall2, tall3] = [await picture("tall.jpg", 720, 1280, 1), await picture("tall2.jpg", 720, 1280, 3), await picture("tall3.jpg", 720, 1280, 4)];
    const covers = []; for (let i = 0; i < 6; i++) covers.push(Buffer.from(await win.evaluate(paint, [540, 960, i]), "base64"));
    let c = 0; plat.state.cover = () => covers[c++ % covers.length];
    const zoom = (img, sec, out, hz) => run("-loop", "1", "-framerate", "25", "-i", img, ...voice(sec, hz), "-vf", "scale=864:1536,crop=720:1280:x='t*5':y='t*8'", "-t", String(sec), ...x264, "-c:a", "aac", out);
    const [wide, her, him] = [await picture("wide.jpg", 1280, 720, 3), await save("her.png", person, [520, 0]), await save("him.png", person, [600, 1])];
    await run("-i", wide, "-vf", "gblur=7", at("room.png"));
    await Promise.all([
      // an "interview": the person moves slowly from the left to the right, so following the person can be seen
      run("-loop", "1", "-framerate", "25", "-i", at("room.png"), "-loop", "1", "-framerate", "25", "-i", her, ...voice(42), "-filter_complex", "[0][1]overlay=x='380-300*cos(t/7)':y=45", "-t", "42", ...x264, "-c:a", "aac", at("Zara interview, day 40.mp4")),
      zoom(tall, 24, at("River raft.mp4"), 220), zoom(tall2, 26, at("fetched-a.mp4"), 200), zoom(tall3, 20, at("fetched-b.mp4"), 240),
      run("-f", "lavfi", "-i", "color=0xd9b48a:s=480x600:r=25", "-loop", "1", "-framerate", "25", "-i", him, ...voice(12, 260), "-filter_complex", "[0][1]overlay=x=-60:y=20", "-t", "12", ...x264, "-c:a", "aac", at("my reaction.mp4")),
      run("-f", "lavfi", "-i", "sine=f=262:d=30", "-f", "lavfi", "-i", "sine=f=330:d=30", "-f", "lavfi", "-i", "sine=f=392:d=30", "-filter_complex", "amix=inputs=3,volume=0.6", at("calm guitar.mp3")),
    ]);
    plat.state.files.set("*", at("fetched-a.mp4")); for (const id of ["marked-7413", "ks", "ig"]) plat.state.files.set(`${id}.mp4`, at("fetched-b.mp4"));
    must((await studio("state")).ai && (await studio("state")).hears && (await studio("state")).speaks, "the fake Gemini is not connected");
  };

  return { win, step, shot, tab, cutOff, stubDialog, clipboard, end, restart, sub, studio, top, still, until, jobDone, newestJob, media, plat, ai, at, run, tmp };
}
