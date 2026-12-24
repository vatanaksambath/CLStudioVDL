// Bundles main, preload and renderer with esbuild into dist/.
import { build } from "esbuild";
import fs from "node:fs";

const watch = process.argv.includes("--watch");
fs.rmSync("dist", { recursive: true, force: true });
fs.mkdirSync("dist/renderer", { recursive: true });

const common = { bundle: true, sourcemap: true, target: "es2022", logLevel: "info", minifyWhitespace: !watch };
await Promise.all([
  build({ ...common, entryPoints: ["src/main/main.ts"], outfile: "dist/main.js", platform: "node", format: "cjs", external: ["electron", "ffmpeg-static"] }),
  // the speech engine runs in a process of its own (src/main/speech/client.ts)
  build({ ...common, entryPoints: ["src/main/speech/worker.ts"], outfile: "dist/speech.js", platform: "node", format: "cjs", external: ["sherpa-onnx-node"] }),
  build({ ...common, entryPoints: ["src/preload/preload.ts"], outfile: "dist/preload.js", platform: "node", format: "cjs", external: ["electron"] }),
  build({ ...common, entryPoints: ["src/renderer/renderer.ts"], outfile: "dist/renderer/renderer.js", platform: "browser", format: "iife" }),
]);
for (const f of ["index.html", "styles.css"]) fs.copyFileSync(`src/renderer/${f}`, `dist/renderer/${f}`);
// UI font (Inter, OFL) next to the page: no network needed
fs.mkdirSync("dist/renderer/fonts", { recursive: true });
for (const f of ["inter-latin-wght-normal.woff2", "inter-latin-ext-wght-normal.woff2"]) fs.copyFileSync(`node_modules/@fontsource-variable/inter/files/${f}`, `dist/renderer/fonts/${f}`);
fs.copyFileSync("node_modules/@fontsource-variable/kantumruy-pro/files/kantumruy-pro-khmer-wght-normal.woff2", "dist/renderer/fonts/kantumruy-pro-khmer-wght-normal.woff2");
console.log("built dist/");
