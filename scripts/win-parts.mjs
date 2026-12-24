// Gets the two Windows programs that npm leaves out on another system: ffmpeg.exe and the Windows speech engine.
// `npm run dist:win` calls it first. On Windows (GitHub Actions) both are there already, and it does nothing.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8")).packages, win = process.platform === "win32";
const run = (cmd, args, o = {}) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "inherit"], ...o }).toString();

if (!fs.existsSync("node_modules/ffmpeg-static/ffmpeg.exe")) {
  console.log("Getting ffmpeg for Windows…");
  run(process.execPath, ["install.js"], { cwd: "node_modules/ffmpeg-static", env: { ...process.env, npm_config_platform: "win32", npm_config_arch: "x64" } });
}

const NAME = "sherpa-onnx-win-x64", dir = path.join("node_modules", NAME), { version, integrity } = lock[dir.replaceAll("\\", "/")];
const have = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).version; } catch { return ""; } };
if (have() !== version) {
  if (win) throw new Error(`${NAME} ${version} is missing. Run "npm ci" again.`);
  console.log(`Getting the speech engine for Windows (${version})…`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "clstudio-parts-"));
  try {
    const file = path.join(tmp, JSON.parse(run("npm", ["pack", `${NAME}@${version}`, "--json", "--pack-destination", tmp]))[0].filename);
    const [kind, sum] = integrity.split(/-(.*)/s), got = crypto.createHash(kind).update(fs.readFileSync(file)).digest("base64");
    if (got !== sum) throw new Error(`${NAME}: the check sum is not the one in package-lock.json.`);
    run("tar", ["-xzf", file, "-C", tmp]);
    fs.rmSync(dir, { recursive: true, force: true }); fs.cpSync(path.join(tmp, "package"), dir, { recursive: true });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
for (const f of ["node_modules/ffmpeg-static/ffmpeg.exe", ...["sherpa-onnx.node", "sherpa-onnx-c-api.dll", "onnxruntime.dll"].map(f => path.join(dir, f))]) if (!fs.existsSync(f)) throw new Error(`Missing: ${f}`);
console.log("The Windows parts are there.");
