// Runs the click-through tests of the real app: the test of all screens, two parts for Repurpose, two parts for Dubbing, and everything without a key.
// Three lines run at the same time (each app has its own home folder, screen and fake servers), so it takes much less time.
// UI_SIZE=1220x792 UI_LAYOUT=/tmp/bad.txt UI_SHOTS=/tmp/shots: at the size of a normal window, writes down what is not shown properly, pictures to another folder.
// Run: npm run test:ui   (screenshots go to docs/screenshots)      npm run test:ui -- studio   runs only the files whose name fits
// UI_MINUTES=40: more time for each test on a slow computer (GitHub Actions). Normally 15 minutes. UI_SLOW=4: every step may take 4 times as long.
import { spawn } from "node:child_process";

const SHOTS = process.env.UI_SHOTS || "docs/screenshots", MINUTES = Number(process.env.UI_MINUTES) || 15, only = process.argv.slice(2), all = [["ui-all"], ["ui-studio", "ui-studio-clips"], ["ui-dub", "ui-dub-more", "ui-nokeys"]];
const wanted = n => !only.length || only.some(o => (all.flat().includes(o) ? n === o : n.includes(o)));          // a full name means only this test
const lines = all.map(l => l.filter(wanted)).filter(l => l.length);
if (!lines.length) { console.error(`No UI test has "${only.join(" ")}" in its name.`); process.exit(1); }
const win = process.platform === "win32", results = [], running = new Set();
const stop = p => { try { if (win) p.kill("SIGKILL"); else process.kill(-p.pid, "SIGKILL"); } catch { /* it has ended */ } };          // with the app and the screen it started
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { running.forEach(stop); process.exit(1); });

/** One test file. Its lines are shown with its name in front, because two tests write at the same time. */
const run = name => new Promise(done => {
  const t = Date.now(), p = spawn(process.execPath, [`test/${name}.mjs`, SHOTS], { stdio: ["ignore", "pipe", "pipe"], detached: !win });
  let rest = "", late = false;
  running.add(p);
  const show = d => { const l = (rest + d).split("\n"); rest = l.pop(); for (const x of l) console.log(`[${name}] ${x}`); };
  p.stdout.on("data", show); p.stderr.on("data", show);
  const timer = setTimeout(() => { late = true; stop(p); }, MINUTES * 60_000);
  const end = code => {
    if (!running.delete(p)) return;
    clearTimeout(timer); stop(p);
    if (rest) console.log(`[${name}] ${rest}`);
    const ok = code === 0 && !late;
    results.push({ name, ok }); console.log(`[${name}] ${ok ? "passed" : late ? `FAILED: stopped after ${MINUTES} minutes` : `FAILED: exit code ${code}`} (${Math.round((Date.now() - t) / 1000)} s)`);
    done(ok);
  };
  p.on("close", end);
  p.on("exit", code => setTimeout(end, 5000, code));          // a helper process of the app may keep the output open after the test has ended
});

await Promise.all(lines.map(async l => { for (const n of l) await run(n); }));
const bad = results.filter(r => !r.ok).map(r => r.name);
console.log(bad.length ? `UI tests FAILED: ${bad.join(", ")}` : `UI tests passed: ${results.map(r => r.name).join(", ")}. Screenshots in ${SHOTS}`);
process.exit(bad.length ? 1 : 0);
