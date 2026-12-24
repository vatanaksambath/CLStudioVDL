// Bundles test/*.test.ts with esbuild and runs them with node:test.
import { build } from "esbuild";
import fs from "node:fs";
import { spawnSync } from "node:child_process";

const only = process.argv.slice(2);   // npm test -- editor   runs only test/editor.test.ts
const files = fs.readdirSync("test").filter(f => f.endsWith(".test.ts") && (!only.length || only.some(o => f.includes(o)))).map(f => `test/${f}`);
const out = `.test-build/${process.pid}`;   // own folder: two runs at the same time do not disturb each other
fs.rmSync(out, { recursive: true, force: true });
await build({ entryPoints: files, outdir: out, bundle: true, platform: "node", format: "esm", target: "node20",
  packages: "external", outExtension: { ".js": ".mjs" }, logLevel: "warning",
  banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' } });
const r = spawnSync(process.execPath, ["--test", "--test-concurrency=2", ...fs.readdirSync(out).filter(f => f.endsWith(".mjs")).map(f => `${out}/${f}`)], { stdio: "inherit" });
fs.rmSync(out, { recursive: true, force: true });
process.exit(r.status ?? 1);
