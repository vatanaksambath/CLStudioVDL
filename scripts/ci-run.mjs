// Runs a command in GitHub Actions. When it fails, the important lines also go into an annotation on the run page,
// so the reason can be read there (and through the public API) without opening the log.
// Usage: node scripts/ci-run.mjs "Title" npm test
import { spawn } from "node:child_process";

const [title, ...cmd] = process.argv.slice(2);
let log = "";
const p = spawn(cmd.join(" "), { shell: true, stdio: ["ignore", "pipe", "pipe"] });
for (const s of [p.stdout, p.stderr]) s.on("data", d => { process.stdout.write(d); log = (log + d).slice(-400_000); });
p.on("close", code => {
  if (code) {
    const lines = log.split(/\r?\n/).filter(l => l.trim());
    const key = lines.filter(l => /^\s*not ok|^\s*error:|failed|AssertionError|Error:/i.test(l)).map(l => l.slice(0, 400)).slice(0, 25);
    const text = [...key, "--- last lines ---", ...lines.slice(-12).map(l => l.slice(0, 300))].join("\n");
    console.log(`::error title=${title}::${text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A")}`);
  }
  process.exit(code ?? 1);
});
