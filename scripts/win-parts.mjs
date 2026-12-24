// Gets the two Windows programs that npm leaves out on another system: ffmpeg.exe and the Windows speech engine.
// `npm run dist:win` calls it first. On Windows (GitHub Actions) both are there already, and it does nothing.
import fs from "node:fs";
import path from "node:path";
import { mustExist, npmPart, run } from "./npm-part.mjs";

if (!fs.existsSync("node_modules/ffmpeg-static/ffmpeg.exe")) {
  console.log("Getting ffmpeg for Windows…");
  run(process.execPath, ["install.js"], { cwd: "node_modules/ffmpeg-static", env: { ...process.env, npm_config_platform: "win32", npm_config_arch: "x64" } });
}
const dir = npmPart("sherpa-onnx-win-x64", "the speech engine for Windows");
mustExist(["node_modules/ffmpeg-static/ffmpeg.exe", ...["sherpa-onnx.node", "sherpa-onnx-c-api.dll", "onnxruntime.dll"].map(f => path.join(dir, f))]);
console.log("The Windows parts are there.");
