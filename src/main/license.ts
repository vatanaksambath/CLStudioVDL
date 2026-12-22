// License check (Week 4 connects this to the license server + KHQR payments).
// For now: a stable machine ID and a pluggable verify() that runs in "dev" mode without a server.
import os from "node:os";
import { createHash } from "node:crypto";

export function machineId(): string {
  const nets = Object.values(os.networkInterfaces()).flat()
    .filter(n => n && !n.internal && n.mac !== "00:00:00:00:00:00").map(n => n!.mac).sort();
  const raw = [os.hostname(), os.platform(), os.arch(), os.cpus()[0]?.model ?? "", nets[0] ?? ""].join("|");
  return createHash("sha256").update(raw).digest("hex").slice(0, 24).toUpperCase();
}

export interface LicenseState { valid: boolean; plan: string; expiresAt?: string; message: string; machineId: string }

export async function verifyLicense(key: string, serverUrl = process.env.FAS_LICENSE_URL || ""): Promise<LicenseState> {
  const id = machineId();
  if (!serverUrl) return { valid: true, plan: "dev", machineId: id, message: "Development build (no license server configured)" };
  try {
    const r = await fetch(`${serverUrl.replace(/\/$/, "")}/v1/activate`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ key, machineId: id, app: "flow-auto-studio" }),
      signal: AbortSignal.timeout(10000),
    });
    const j = await r.json() as Partial<LicenseState>;
    return { valid: !!j.valid, plan: j.plan ?? "none", expiresAt: j.expiresAt, message: j.message ?? (r.ok ? "" : `HTTP ${r.status}`), machineId: id };
  } catch (e) {
    return { valid: false, plan: "none", machineId: id, message: `License server not reachable: ${(e as Error).message}` };
  }
}
