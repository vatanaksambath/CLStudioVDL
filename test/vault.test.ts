// Where the API keys are kept: on a Mac without the keychain, on Windows with the system's own encryption.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Vault } from "../src/main/vault";

const KEY = "AQ.Ab8RN6-ចំការឫស្សី-0123456789";
/** Plays the system's encryption and counts how often it is asked (on a Mac every time can be a question for the password). */
const system = (yes = true) => { const s = { asked: 0, isEncryptionAvailable: () => { s.asked++; return yes; }, encryptString: (v: string) => { s.asked++; return Buffer.from("sys" + v); }, decryptString: (b: Buffer) => { s.asked++; if (!yes) throw new Error("denied"); return b.toString().slice(3); } }; return s; };
const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), "vault "));

test("a Mac: keys are encrypted in the app's own file and the keychain is never asked", () => {
  const dir = folder(), sys = system(), v = new Vault({ dir, mac: true, system: sys }), saved = v.lock(KEY);
  assert.match(saved, /^own:/); assert.ok(!Buffer.from(saved.slice(4), "base64").toString().includes("Ab8RN6")); assert.notEqual(saved, v.lock(KEY));
  assert.equal(new Vault({ dir, mac: true, system: sys }).open(saved), KEY);          // the app was started again
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(dir, "keys.bin")).mode & 0o777, 0o600);
  assert.equal(new Vault({ dir: folder(), mac: true, system: sys }).open(saved), undefined);          // another computer
  assert.equal(v.open(saved.slice(0, -6) + "AAAA=="), undefined);
  assert.equal(sys.asked, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a Mac: keys of an older version wait in the keychain until the user says yes", () => {
  const sys = system(), v = new Vault({ dir: folder(), mac: true, system: sys }), old = Buffer.from("sys" + KEY).toString("base64");
  assert.ok(v.inKeychain(old)); assert.equal(v.open(old), undefined); assert.equal(sys.asked, 0);
  assert.equal(v.fromKeychain(old), KEY); assert.ok(!v.inKeychain(v.lock(KEY))); assert.ok(!v.inKeychain(undefined));
  assert.equal(new Vault({ dir: folder(), mac: true, system: system(false) }).fromKeychain(old), undefined);          // "Deny"
});

test("Windows: the system encrypts the keys, as before", () => {
  const sys = system(), v = new Vault({ dir: folder(), mac: false, system: sys }), saved = v.lock(KEY);
  assert.equal(saved, Buffer.from("sys" + KEY).toString("base64")); assert.equal(v.open(saved), KEY); assert.ok(!v.inKeychain(saved));
  const none = new Vault({ dir: folder(), mac: false, system: { ...system(), isEncryptionAvailable: () => false } }); assert.equal(none.open(none.lock(KEY)), KEY);
});
