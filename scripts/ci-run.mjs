// Runs a command in GitHub Actions. When it fails, the reason also goes into an annotation on the run page,
// so it can be read there (and through the public API) without opening the log.
// Usage: node scripts/ci-run.mjs [--minutes=20] "Title" npm test     (--minutes: stop it and fail after that time)
import { spawn, spawnSync } from "node:child_process";

const argv = process.argv.slice(2);
const minutes = argv[0]?.startsWith("--minutes=") ? Number(argv.shift().slice(10)) : 0;
const [title, ...cmd] = argv;
const win = process.platform === "win32";
let log = "", late = false;
const p = spawn(cmd.join(" "), { shell: true, stdio: ["ignore", "pipe", "pipe"], detached: !win });
for (const s of [p.stdout, p.stderr]) s.on("data", d => { process.stdout.write(d); log = (log + d).slice(-400_000); });
const timer = minutes && setTimeout(() => {
  late = true;
  if (win) spawnSync("taskkill", ["/pid", String(p.pid), "/T", "/F"]); else process.kill(-p.pid, "SIGKILL");   // with everything it started
}, minutes * 60_000);

let over = false;
p.on("exit", code => setTimeout(finish, 10_000, code));          // a left-over helper process can keep the output open for ever: then do not wait for "close"
p.on("close", code => finish(code));
function finish(code) {
  if (over) return;
  over = true;
  clearTimeout(timer);
  if (code || late) {
    const lines = log.split(/\r?\n/).filter(l => l.trim());
    const why = [];
    for (let i = 0; i < lines.length; i++) {
      if (/^\s*not ok/.test(lines[i])) {   // node:test: the reason is in the block below it, up to "..."
        let end = i + 1; while (end < lines.length && end < i + 30 && !/^\s*\.\.\.\s*$/.test(lines[end])) end++;
        why.push(...lines.slice(i, end)); i = end;
      } else if (/^FAIL /.test(lines[i])) { why.push(...lines.slice(i, i + 16)); i += 15; }          // test/flow-live.mjs and test/e2e.mjs
      else if (/Error:|FAILED|failed \(/.test(lines[i])) why.push(...lines.slice(i, i + 6));
    }
    const text = [late ? `Stopped after ${minutes} minutes.` : `Exit code ${code}`, ...lines.filter(l => /^(PASS|FAIL) /.test(l)).slice(0, 60), "--- why ---", ...why.slice(0, 70), "--- last lines ---", ...lines.slice(-15)].map(l => l.slice(0, 400)).join("\n");
    console.log(`::error title=${title}::${text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A")}`);
  }
  process.exit(late ? 1 : code ?? 1);
}
