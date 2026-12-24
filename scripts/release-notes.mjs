// Prints the GitHub release text for a version, taken from CHANGELOG.md.
// Usage: node scripts/release-notes.mjs [v1.2.3]   (default: the version in package.json)
import fs from "node:fs";

const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
const version = (process.argv[2] ?? pkg.version).replace(/^v/, "");
const log = fs.readFileSync("CHANGELOG.md", "utf8");
const start = log.indexOf(`## v${version} `) >= 0 ? log.indexOf(`## v${version} `) : log.indexOf(`## v${version}\n`);
if (start < 0) { console.error(`CHANGELOG.md has no section "## v${version}". Add one before releasing.`); process.exit(1); }
const next = log.indexOf("\n## v", start + 4);
const section = log.slice(start, next < 0 ? undefined : next).trim().split("\n").slice(1).join("\n").trim();
const repo = (pkg.repository?.url ?? "").replace(/^.*github\.com\//, "").replace(/\.git$/, "");
console.log(`${section}

### How to start
- **Windows**: download \`CLStudioVDL-${version}-portable.exe\` below (or the \`.zip\`) and double-click it.
- **Mac**: download \`CLStudioVDL-${version}-mac.dmg\`, open it, and drag CLStudioVDL into Applications. The first time you open the app, click **Done**, then **System Settings → Privacy & Security → Open Anyway** ([all steps](https://github.com/${repo}/blob/v${version}/docs/USER_GUIDE.md#mac)).

The setup guide opens on the first start. Everything else is in the [User guide](https://github.com/${repo}/blob/v${version}/docs/USER_GUIDE.md) (also attached as a PDF).
`);
