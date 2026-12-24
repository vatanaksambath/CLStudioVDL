// The guides are part of every release: a missing picture or a dead link in them is a bug.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

/** The name GitHub gives a heading in a link. */
const anchor = (h: string) => h.trim().toLowerCase().replace(/[^\p{L}\p{N}_\- ]/gu, "").replace(/ /g, "-");

test("guides: every picture, link and heading they point to exists", () => {
  const bad: string[] = [];
  for (const f of ["README.md", "CHANGELOG.md", "docs/USER_GUIDE.md", "docs/API.md"]) {
    for (const [, link] of fs.readFileSync(f, "utf8").matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(https?:|mailto:)/.test(link)) continue;
      const [file, heading] = link.split("#"), to = file ? path.join(path.dirname(f), file) : f;
      if (!fs.existsSync(to)) { bad.push(`${f}: ${link}`); continue; }
      if (heading && !fs.readFileSync(to, "utf8").split("\n").some(l => /^#+ /.test(l) && anchor(l.replace(/^#+ /, "")) === heading)) bad.push(`${f}: no heading for ${link}`);
    }
  }
  assert.deepEqual(bad, []);
});

test("what's new: the newest section belongs to the version of the app", () => {
  const { version } = JSON.parse(fs.readFileSync("package.json", "utf8")) as { version: string }, log = fs.readFileSync("CHANGELOG.md", "utf8");
  assert.equal(/^## v(\S+)/m.exec(log)?.[1], version);
  assert.match(log, new RegExp(`CLStudioVDL-${version.replaceAll(".", "\\.")}-portable\\.exe`), "the download names have the new version");
});
