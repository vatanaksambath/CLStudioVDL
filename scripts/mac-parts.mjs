// Gets the programs for the Mac app, which runs on both kinds of Mac (Apple M chips and Intel): one ffmpeg with both in it, and the speech engine for both.
// `npm run dist:mac` calls it first (only on a Mac: a .dmg cannot be made on another system).
// ffmpeg is the one of the Jellyfin project (GPL-3.0). The one that npm brings for M chips was built with "nonfree" parts and may not be given to others.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { mustExist, npmPart, run, withTemp } from "./npm-part.mjs";

const VERSION = "7.1.4-3", HOME = "https://github.com/jellyfin/jellyfin-ffmpeg", to = "node_modules/ffmpeg-static", mark = path.join(to, "ffmpeg.mac");
const FILES = [
  { kind: "macarm64", sum: "99d689816a41075574928a0b3059101fd454fc58f465c99105a73b5c415ac86d" },
  { kind: "mac64", sum: "943f78e94d2760d3925fc0d9cc15f8329b11dbcdae7b0fd0d225b64e5a1aae29" },
];
if (process.platform !== "darwin") throw new Error("The Mac app can only be built on a Mac (GitHub Actions does it: .github/workflows/release.yml).");

if (!fs.existsSync(mark) || fs.readFileSync(mark, "utf8") !== VERSION) withTemp(tmp => {
  const parts = FILES.map(({ kind, sum }) => {
    const url = `${HOME}/releases/download/v${VERSION}/jellyfin-ffmpeg_${VERSION}_portable_${kind}-gpl.tar.xz`, file = path.join(tmp, `${kind}.tar.xz`), dir = path.join(tmp, kind);
    console.log(`Getting ffmpeg for the Mac (${kind})…`);
    run("curl", ["-fsSL", "--retry", "4", "-o", file, url]);
    if (crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") !== sum) throw new Error(`${url}: this is not the file that was tested (other check sum).`);
    fs.mkdirSync(dir); run("tar", ["-xJf", file, "-C", dir, "ffmpeg"]);
    return path.join(dir, "ffmpeg");
  });
  fs.rmSync(path.join(to, "ffmpeg"), { force: true });
  run("lipo", ["-create", ...parts, "-output", path.join(to, "ffmpeg")]); fs.chmodSync(path.join(to, "ffmpeg"), 0o755);
  fs.writeFileSync(path.join(to, "ffmpeg.README"), `ffmpeg ${VERSION} of the Jellyfin project, not changed, for Apple M chips and Intel.\nLicense: GNU GPL version 3 or later (see ffmpeg.LICENSE).\nSource code: ${HOME}/tree/v${VERSION} and ${HOME}/releases/tag/v${VERSION}\n`);
  fs.writeFileSync(mark, VERSION);
});
const engines = ["arm64", "x64"].map(a => npmPart(`sherpa-onnx-darwin-${a}`, `the speech engine for the Mac, ${a}`));
mustExist([path.join(to, "ffmpeg"), path.join(to, "ffmpeg.LICENSE"), ...engines.map(d => path.join(d, "sherpa-onnx.node"))]);
console.log(`The Mac parts are there. ffmpeg: ${run("lipo", ["-archs", path.join(to, "ffmpeg")]).trim()}`);
