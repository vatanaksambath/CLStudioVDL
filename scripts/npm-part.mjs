// Gets one program package that npm leaves out on another system (it only installs the ones for the computer it runs on).
// The version and the check sum are those of package-lock.json.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

export const run = (cmd, args, o = {}) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "inherit"], ...o })?.toString();
export const withTemp = fn => { const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "clstudio-parts-")); try { return fn(tmp); } finally { fs.rmSync(tmp, { recursive: true, force: true }); } };

/** Puts the package `name` into node_modules when it is not there. Returns its folder. */
export function npmPart(name, what) {
  const dir = path.join("node_modules", name), { version, integrity } = JSON.parse(fs.readFileSync("package-lock.json", "utf8")).packages[dir.replaceAll("\\", "/")];
  const have = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).version; } catch { return ""; } };
  if (have() === version) return dir;
  if (process.platform === "win32") throw new Error(`${name} ${version} is missing. Run "npm ci" again.`);
  console.log(`Getting ${what} (${version})…`);
  withTemp(tmp => {
    const file = path.join(tmp, JSON.parse(run("npm", ["pack", `${name}@${version}`, "--json", "--pack-destination", tmp]))[0].filename);
    const [kind, sum] = integrity.split(/-(.*)/s), got = crypto.createHash(kind).update(fs.readFileSync(file)).digest("base64");
    if (got !== sum) throw new Error(`${name}: the check sum is not the one in package-lock.json.`);
    run("tar", ["-xzf", file, "-C", tmp]);
    fs.rmSync(dir, { recursive: true, force: true }); fs.cpSync(path.join(tmp, "package"), dir, { recursive: true });
  });
  return dir;
}
export const mustExist = files => { for (const f of files) if (!fs.existsSync(f)) throw new Error(`Missing: ${f}`); };
