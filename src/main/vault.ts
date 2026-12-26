// Keeps the user's API keys encrypted on this computer.
// Windows and Linux: the system encrypts them (Electron safeStorage), without any question.
// Mac: an own key file. The Mac's keychain knows an app by Apple's signature; this app has none, so macOS took every new version for
// another program and asked for the password of the Mac again and again.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const MARK = "own:";
export interface System { isEncryptionAvailable(): boolean; encryptString(v: string): Buffer; decryptString(b: Buffer): string }
export interface VaultOpts { dir: string; mac: boolean; system: System }

export class Vault {
  private key?: Buffer;
  constructor(private o: VaultOpts) {}

  /** The key: 32 random bytes in a file that only this user of the computer can read. */
  private own(make: boolean): Buffer | undefined {
    if (this.key) return this.key;
    const f = path.join(this.o.dir, "keys.bin");
    let raw: Buffer | undefined;
    try { raw = fs.readFileSync(f); } catch { /* not made yet */ }
    if (raw?.length !== 32) {
      if (!make) return undefined;
      raw = crypto.randomBytes(32);
      fs.mkdirSync(this.o.dir, { recursive: true });
      fs.writeFileSync(f, raw, { mode: 0o600 });
    }
    return (this.key = raw);
  }

  lock(v: string): string {
    if (!this.o.mac) return this.o.system.isEncryptionAvailable() ? this.o.system.encryptString(v).toString("base64") : "plain:" + Buffer.from(v).toString("base64");
    const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", this.own(true)!, iv), body = Buffer.concat([c.update(v, "utf8"), c.final()]);
    return MARK + Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
  }

  open(v?: string): string | undefined {
    if (!v || this.inKeychain(v)) return undefined;
    if (v.startsWith("plain:")) return Buffer.from(v.slice(6), "base64").toString();
    try {
      if (!v.startsWith(MARK)) return this.o.system.decryptString(Buffer.from(v, "base64"));
      const b = Buffer.from(v.slice(MARK.length), "base64"), d = crypto.createDecipheriv("aes-256-gcm", this.own(false)!, b.subarray(0, 12));
      d.setAuthTag(b.subarray(12, 28));
      return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
    } catch { return undefined; }
  }

  /** Saved by version 1.3.2 or older on a Mac: it can only be read with the keychain. */
  inKeychain = (v?: string): boolean => !!v && this.o.mac && !v.startsWith(MARK) && !v.startsWith("plain:");
  /** Takes such a key out of the keychain. macOS asks for the password of the Mac now. Undefined when the user says no. */
  fromKeychain(v: string): string | undefined { try { return this.o.system.isEncryptionAvailable() ? this.o.system.decryptString(Buffer.from(v, "base64")) : undefined; } catch { return undefined; } }
}
