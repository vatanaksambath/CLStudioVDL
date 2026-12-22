// End-to-end self-test against the fake Flow page in test/fixtures (run by `npm run test:e2e`).
// Drives the real FlowDriver + JobQueue: typing, clicking, waiting for videos, downloading.
import fs from "node:fs";
import { app } from "electron";
import type { FlowDriver } from "./flow/driver";
import type { JobQueue } from "./queue";

export async function runE2E({ driver, queue, log }: { driver: FlowDriver; queue: JobQueue; log: (m: string) => void }) {
  const out = process.env.FAS_E2E_OUT || "e2e-result.json";
  try {
    driver.open();
    await driver.waitReady();
    const st = await driver.status();
    log(`status: ${JSON.stringify(st)}`);
    queue.opts = { concurrency: Number(process.env.FAS_E2E_CONCURRENCY || 2), maxAttempts: 2, delayMinMs: 200, delayMaxMs: 400 };
    queue.add([
      { project: "e2e", name: "EP01_S1", kind: "text2video", prompt: "Drone shot of a bamboo forest at sunrise, a woman walks in." },
      { project: "e2e", name: "EP01_S2", kind: "text2video", prompt: "Close-up of hands tying bamboo with vine, satisfying." },
      { project: "e2e", name: "EP01_S3", kind: "text2video", prompt: "FAIL_ME this prompt makes the fake page report an error." },
    ]);
    queue.start();
    await queue.idle();
    const insp = await driver.inspect(process.env.FAS_E2E_DIR || "e2e-out");
    fs.writeFileSync(out, JSON.stringify({ ok: true, status: st, jobs: queue.list(), inspect: insp }, null, 2));
  } catch (e) {
    fs.writeFileSync(out, JSON.stringify({ ok: false, error: (e as Error).stack }, null, 2));
  }
  app.exit(0);
}
