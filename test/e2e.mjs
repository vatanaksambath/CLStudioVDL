// End-to-end test: runs the real Electron app against test/fixtures/fake-flow.html.
// Checks: new project click, trusted typing + clicking (every prompt replaces the one before), 2 videos downloaded, 1 failure detected + retried.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn, execFileSync } from "node:child_process";

const fx = path.resolve("test/fixtures");
const clip = path.join(fx, "clip.mp4");
if (!fs.existsSync(clip)) {
  execFileSync((await import("ffmpeg-static")).default, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=360x640:d=2:r=24", "-pix_fmt", "yuv420p", clip]);
}

const made = [];          // the prompts that the page got
const server = http.createServer((req, res) => {
  const { pathname: p, searchParams } = new URL(req.url, "http://x");
  if (p === "/made") { made.push(searchParams.get("prompt")); return void res.writeHead(204).end(); }
  const f = p === "/clip.mp4" ? clip : path.join(fx, "fake-flow.html");
  res.writeHead(200, { "content-type": p === "/clip.mp4" ? "video/mp4" : "text/html" });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fas-e2e-"));
const out = path.join(tmp, "result.json");
const electron = (await import("electron")).default;
const useXvfb = process.platform === "linux" && !process.env.DISPLAY;
const cmd = useXvfb ? "xvfb-run" : electron;
const args = [...(useXvfb ? ["-a", electron] : []), ".", "--no-sandbox", `--user-data-dir=${path.join(tmp, "profile")}`];
const env = { ...process.env, FAS_E2E: "1", FAS_E2E_OUT: out, FAS_E2E_DIR: path.join(tmp, "inspect"),
  FAS_FLOW_URL: `http://127.0.0.1:${port}/`, HOME: tmp };

const child = spawn(cmd, args, { env, stdio: "inherit" });
const code = await new Promise(r => child.on("exit", r));
server.close();

const result = JSON.parse(fs.readFileSync(out, "utf8"));
if (!result.ok) { console.error(result.error); process.exit(1); }
const byName = Object.fromEntries(result.jobs.map(j => [j.name, j]));
const wanted = ["Drone shot of a bamboo forest at sunrise, a woman walks in.", "Close-up of hands tying bamboo with vine, satisfying.", ...Array(2).fill("FAIL_ME this prompt makes the fake page report an error.")];
const checks = [
  ["every prompt arrived alone, without the one before", JSON.stringify(made) === JSON.stringify(wanted) || void console.error(made)],
  ["S1 downloaded", byName.EP01_S1?.status === "done" && fs.statSync(byName.EP01_S1.outputPath).size > 10000],
  ["S2 downloaded", byName.EP01_S2?.status === "done" && fs.statSync(byName.EP01_S2.outputPath).size > 10000],
  ["S1 and S2 got different videos", byName.EP01_S1?.outputPath !== byName.EP01_S2?.outputPath],
  ["S3 failure detected and retried", byName.EP01_S3?.status === "failed" && byName.EP01_S3.attempts === 2],
  ["inspect files written", fs.existsSync(result.inspect.json) && fs.existsSync(result.inspect.png)],
];
for (const [name, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
console.log("electron exit code", code, "| output in", tmp);
process.exit(checks.every(c => c[1]) ? 0 : 1);
