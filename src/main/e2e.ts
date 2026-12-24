// End-to-end self-test against the practice copy of Flow in test/flow-kit.mjs (run by `npm run test:e2e`).
// Drives the real FlowDriver + JobQueue in the user's browser: sign-in, typing, clicking, waiting for clips, downloading, closing.
import fs from "node:fs";
import { app } from "electron";
import type { FlowDriver } from "./flow/driver";
import type { JobQueue } from "./queue";

export async function runE2E({ driver, queue, log }: { driver: FlowDriver; queue: JobQueue; log: (m: string) => void }) {
  const out = process.env.FAS_E2E_OUT || "e2e-result.json";
  try {
    await driver.open();
    let st = await driver.status();
    for (let n = 0; n < 200 && !st.loggedIn; n++) { await new Promise(r => setTimeout(r, 300)); st = await driver.status(); }
    log(`status: ${JSON.stringify(st)}`);
    queue.opts = { concurrency: Number(process.env.FAS_E2E_CONCURRENCY || 2), maxAttempts: 2, delayMinMs: 200, delayMaxMs: 400 };
    queue.add([
      { project: "e2e", name: "EP01_S1", kind: "text2video", aspect: "9:16", prompt: "Drone shot of a bamboo forest at sunrise, a woman walks in." },
      { project: "e2e", name: "EP01_S2", kind: "text2video", aspect: "16:9", prompt: "Close-up of hands tying bamboo with vine, satisfying." },
      { project: "e2e", name: "EP01_S3", kind: "text2video", prompt: "FAIL: this prompt makes the practice page report an error." },
    ]);
    queue.start();
    await new Promise<void>((ok, no) => { queue.once("paused", why => no(new Error(`The queue stopped: ${why}`))); void queue.idle().then(ok); });
    const insp = await driver.inspect(process.env.FAS_E2E_DIR || "e2e-out");
    // something that only the user can do: the queue keeps the clip and stops
    const [last] = queue.add([{ project: "e2e", name: "EP01_S4", kind: "text2video", prompt: "UNUSUAL activity." }]);
    const why = await new Promise<string>(r => queue.once("paused", r));
    fs.writeFileSync(out, JSON.stringify({ ok: true, status: st, jobs: queue.list(), inspect: insp, paused: { why, job: queue.list().find(j => j.id === last.id), active: queue.isActive() } }, null, 2));
  } catch (e) {
    fs.writeFileSync(out, JSON.stringify({ ok: false, error: (e as Error).stack }, null, 2));
  }
  app.quit();          // like the user does it: the Flow window closes too
}
