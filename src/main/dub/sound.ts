// Sound files of the dubbing: reads and writes wav, brings all voices to the same loudness, and puts them on one track.
import fs from "node:fs";

export interface Wav { rate: number; channels: number; at: number; bytes: number }          // at, bytes = where the sound is in the file
/** Where the sound is inside a wav file (16 bit). */
export function wavInfo(file: string): Wav {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size, b = Buffer.alloc(8), f = Buffer.alloc(16);
    let rate = 48000, channels = 1, bits = 16;
    for (let at = 12; at + 8 <= size;) {
      fs.readSync(fd, b, 0, 8, at);
      const name = b.toString("latin1", 0, 4), len = b.readUInt32LE(4);
      if (name === "fmt ") { fs.readSync(fd, f, 0, 16, at + 8); channels = f.readUInt16LE(2); rate = f.readUInt32LE(4); bits = f.readUInt16LE(14); }
      if (name === "data") { if (bits !== 16) throw new Error("The sound file is not 16 bit."); return { rate, channels, at: at + 8, bytes: Math.min(len, size - at - 8) }; }
      at += 8 + len + (len & 1);
    }
    throw new Error("This is not a sound file.");
  } finally { fs.closeSync(fd); }
}
export function readWav(file: string): { rate: number; channels: number; samples: Int16Array } {
  const w = wavInfo(file), b = Buffer.alloc(w.bytes & ~1), fd = fs.openSync(file, "r");
  try { fs.readSync(fd, b, 0, b.length, w.at); } finally { fs.closeSync(fd); }
  return { rate: w.rate, channels: w.channels, samples: new Int16Array(b.buffer, b.byteOffset, b.length >> 1) };
}
function head(bytes: number, rate: number): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(Math.min(0xffffffff, 36 + bytes), 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(Math.min(0xffffffff, bytes), 40);
  return h;
}
export const writeWav = (file: string, x: Int16Array, rate: number): void => fs.writeFileSync(file, Buffer.concat([head(x.length * 2, rate), Buffer.from(x.buffer, x.byteOffset, x.length * 2)]));

/** How loud somebody speaks, in dB (0 = as loud as possible). Pauses do not count. null = there is nothing to hear. */
export function speechLevel(x: Int16Array, rate: number): number | null {
  const n = Math.max(1, Math.round(rate * 0.05)), blocks: number[] = [];
  for (let i = 0; i + n / 2 < x.length; i += n) { let e = 0; const end = Math.min(x.length, i + n); for (let k = i; k < end; k++) e += (x[k] / 32768) ** 2; blocks.push(e / (end - i)); }
  const mean = (b: number[]) => b.reduce((a, c) => a + c, 0) / Math.max(1, b.length), loud = blocks.filter(e => e > 3e-6);          // -55 dB
  if (!loud.length) return null;
  const limit = mean(loud) * 0.1;
  return 10 * Math.log10(mean(loud.filter(e => e >= limit)));
}
/** All voices speak at this level (dB); it is about -18 LUFS. */
export const VOICE_LEVEL = -18.5;
/** Louder or quieter by this many dB. Only the highest peaks are pressed down a little, so nothing crackles. */
export function louder(x: Int16Array, db: number): Int16Array {
  const k = 10 ** (db / 20) / 32768, out = new Int16Array(x.length);
  for (let i = 0; i < x.length; i++) { const v = x[i] * k, a = Math.abs(v), s = a <= 0.72 ? a : 0.72 + 0.17 * Math.tanh((a - 0.72) / 0.17); out[i] = Math.round((v < 0 ? -s : s) * 32767); }
  return out;
}

export interface Placed { file: string; at: number }
/** Puts all voices on one track that is as long as the video. Works in the file, so a video of two hours needs no more memory than a short one. */
export async function voiceTrack(items: Placed[], seconds: number, out: string, signal?: AbortSignal): Promise<void> {
  const rate = 48000, total = Math.max(1, Math.round(seconds * rate)), fd = fs.openSync(out, "w+");
  try {
    fs.writeSync(fd, head(total * 2, rate), 0, 44, 0);
    fs.ftruncateSync(fd, 44 + total * 2);
    for (const [i, it] of items.entries()) {
      if (signal?.aborted) throw new Error("cancelled");
      const v = readWav(it.file), from = Math.max(0, Math.round(it.at * rate)), n = Math.min(v.samples.length, total - from);
      if (v.rate !== rate || v.channels !== 1) throw new Error("A voice file has the wrong format.");
      if (n <= 0) continue;
      const b = Buffer.alloc(n * 2);
      fs.readSync(fd, b, 0, b.length, 44 + from * 2);
      const here = new Int16Array(b.buffer, b.byteOffset, n);
      for (let k = 0; k < n; k++) here[k] = Math.max(-32768, Math.min(32767, here[k] + v.samples[k]));
      fs.writeSync(fd, b, 0, b.length, 44 + from * 2);
      if (i % 40 === 39) await new Promise(r => setImmediate(r));
    }
  } finally { fs.closeSync(fd); }
}

/**
 * A track that says how loud the old sound is at every moment: 1 normally, `low` while somebody speaks, with soft changes.
 * One value per millisecond; the old sound is multiplied with it.
 */
export function duckTrack(parts: { start: number; end: number }[], low: number, seconds: number, out: string): void {
  const rate = 1000, n = Math.max(1, Math.ceil(seconds * rate) + 1), x = new Int16Array(n).fill(32767), soft = 0.22, joined: { start: number; end: number }[] = [];
  for (const p of [...parts].sort((a, b) => a.start - b.start)) { const l = joined[joined.length - 1]; if (l && p.start - l.end < 0.9) l.end = Math.max(l.end, p.end); else joined.push({ ...p }); }
  for (const p of joined) {
    const a = p.start - 0.1, b = p.end + 0.15;
    for (let i = Math.max(0, Math.floor((a - soft) * rate)); i < Math.min(n, (b + soft) * rate); i++) { const t = i / rate, k = t < a ? (a - t) / soft : t > b ? (t - b) / soft : 0; x[i] = Math.min(x[i], Math.round(32767 * (low + (1 - low) * Math.min(1, k)))); }
  }
  writeWav(out, x, rate);
}
