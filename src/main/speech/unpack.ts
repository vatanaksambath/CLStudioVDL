// Unpacks .tar.bz2 files (the speech models are published like this). Older Windows versions have no tool for it.
// Everything here is synchronous on purpose: it runs in the separate speech process, never in the app's main process.
import fs from "node:fs";
import path from "node:path";

const damaged = (why: string) => new Error(`The downloaded file is damaged (${why}).`);

const CRC = new Uint32Array(256);
for (let i = 0; i < 256; i++) { let c = i << 24; for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1; CRC[i] = c >>> 0; }

const FAST = 10;                       // code words up to this length are found with one look at a table
interface Table { fast: Uint16Array; limit: Int32Array; base: Int32Array; perm: Uint16Array; min: number; max: number }

function makeTable(len: Uint8Array, n: number): Table {
  let min = 32, max = 0;
  for (let i = 0; i < n; i++) { if (len[i] > max) max = len[i]; if (len[i] < min) min = len[i]; }
  const perm = new Uint16Array(n), limit = new Int32Array(22).fill(-1), base = new Int32Array(22), fast = new Uint16Array(1 << FAST), count = new Int32Array(22);
  let p = 0;
  for (let l = min; l <= max; l++) for (let i = 0; i < n; i++) if (len[i] === l) perm[p++] = i;
  for (let i = 0; i < n; i++) count[len[i]]++;
  let code = 0, at = 0;
  for (let l = min; l <= max; l++) {
    base[l] = at - code;
    for (let k = 0; k < count[l]; k++, code++, at++) {
      if (l <= FAST) { const from = code << (FAST - l), to = (code + 1) << (FAST - l); for (let x = from; x < to && x < fast.length; x++) fast[x] = (l << 9) | perm[at]; }
    }
    limit[l] = code - 1;
    code <<= 1;
  }
  return { fast, limit, base, perm, min, max };
}

/** Decodes a bzip2 stream. `read` fills the buffer and returns the number of bytes (0 = end); `write` returns true when nothing more is needed. */
export function bunzip(read: (into: Uint8Array) => number, write: (chunk: Uint8Array) => boolean | void): void {
  const buf = new Uint8Array(1 << 18);
  let pos = 0, len = 0, bits = 0, live = 0, over = 0;
  const byte = () => {
    if (pos >= len) { len = read(buf); pos = 0; if (len <= 0) { len = 0; if (++over > 8) throw damaged("it ends too early"); return 0; } }
    return buf[pos++];
  };
  const get = (n: number) => { while (live < n) { bits = (bits << 8) | byte(); live += 8; } live -= n; return (bits >>> live) & ((1 << n) - 1); };        // n up to 24

  const out = new Uint8Array(1 << 20); let o = 0, stop = false;
  const flush = () => { if (o) { if (write(out.subarray(0, o))) stop = true; o = 0; } };
  let tt = new Uint32Array(0);

  for (let first = true; ; first = false) {
    if (!first) { live -= live % 8; }
    const magic = live >= 24 ? get(24) : (get(8) << 16) | (get(8) << 8) | get(8);
    if (!first && (over || magic !== 0x425a68)) return flush();                  // end of the file (or something else after the archive)
    if (magic !== 0x425a68) throw damaged("not a bz2 file");
    const level = get(8) - 48;
    if (level < 1 || level > 9) throw damaged("not a bz2 file");
    const size = level * 100000;
    if (tt.length < size) tt = new Uint32Array(size);
    let all = 0;
    for (;;) {
      const a = get(24), b = get(24);
      if (a === 0x177245 && b === 0x385090) { const crc = ((get(16) << 16) | get(16)) >>> 0; if (crc !== all >>> 0) throw damaged("wrong check sum"); break; }
      if (a !== 0x314159 || b !== 0x265359) throw damaged("a part is not readable");
      const want = ((get(16) << 16) | get(16)) >>> 0, random = get(1), start = get(24);
      if (random) throw damaged("very old format");
      // which byte values are used
      const used = get(16), seq = new Uint8Array(256); let n = 0;
      for (let i = 0; i < 16; i++) if (used & (0x8000 >> i)) { const m = get(16); for (let j = 0; j < 16; j++) if (m & (0x8000 >> j)) seq[n++] = i * 16 + j; }
      if (!n) throw damaged("an empty part");
      const alpha = n + 2, groups = get(3), selectors = get(15);
      if (groups < 2 || groups > 6 || !selectors) throw damaged("a part is not readable");
      const sel = new Uint8Array(selectors), order = [0, 1, 2, 3, 4, 5];
      for (let i = 0; i < selectors; i++) { let j = 0; while (get(1)) if (++j >= groups) throw damaged("a part is not readable"); const v = order[j]; order.splice(j, 1); order.unshift(v); sel[i] = v; }
      const tables: Table[] = [];
      for (let t = 0; t < groups; t++) {
        const l = new Uint8Array(258); let cur = get(5);
        for (let i = 0; i < alpha; i++) { for (;;) { if (cur < 1 || cur > 20) throw damaged("a part is not readable"); if (!get(1)) break; cur += get(1) ? -1 : 1; } l[i] = cur; }
        tables.push(makeTable(l, alpha));
      }
      // Huffman + move-to-front + run lengths
      const freq = new Uint32Array(257), mtf = seq, end = n + 1;
      let count = 0, run = 0, step = 1, g = 0, left = 0, T = tables[0];
      let fast = T.fast;
      for (;;) {
        if (!left) { if (g >= selectors) throw damaged("a part is not readable"); T = tables[sel[g++]]; fast = T.fast; left = 50; }
        left--;
        while (live < 20) { if (pos < len) bits = (bits << 8) | buf[pos++]; else bits = (bits << 8) | byte(); live += 8; }
        let sym: number; const hit = fast[(bits >>> (live - FAST)) & ((1 << FAST) - 1)];
        if (hit) { live -= hit >> 9; sym = hit & 511; }
        else {
          let l = Math.max(T.min, FAST + 1), v = (bits >>> (live - l)) & ((1 << l) - 1);
          while (l <= T.max && v > T.limit[l]) { l++; v = (bits >>> (live - l)) & ((1 << l) - 1); }
          if (l > T.max) throw damaged("a part is not readable");
          live -= l; sym = T.perm[v + T.base[l]];
        }
        if (sym < 2) { run += step << sym; step <<= 1; if (run > size) throw damaged("a part is too long"); continue; }
        if (run) { const c = mtf[0]; if (count + run > size) throw damaged("a part is too long"); freq[c + 1] += run; tt.fill(c, count, count + run); count += run; run = 0; step = 1; }
        if (sym === end) break;
        const k = sym - 1, c = mtf[k];
        if (k < 16) for (let i = k; i > 0; i--) mtf[i] = mtf[i - 1]; else mtf.copyWithin(1, 0, k);
        mtf[0] = c;
        if (count >= size) throw damaged("a part is too long");
        freq[c + 1]++; tt[count++] = c;
      }
      if (start >= count) throw damaged("a part is not readable");
      // back to the original order of the bytes
      for (let i = 1; i < 257; i++) freq[i] += freq[i - 1];
      for (let i = 0; i < count; i++) tt[freq[tt[i] & 255]++] |= i << 8;
      let crc = 0xffffffff, p = tt[start] >>> 8, same = 0, prev = -1;
      for (let i = 0; i < count; i++) {
        const e = tt[p], c = e & 255; p = e >>> 8;
        if (same === 4) {
          for (let k = 0; k < c; k++) { crc = (crc << 8) ^ CRC[(crc >>> 24) ^ prev]; out[o++] = prev; if (o === out.length) flush(); }
          same = 0; prev = -1; continue;
        }
        if (c === prev) same++; else { same = 1; prev = c; }
        crc = (crc << 8) ^ CRC[(crc >>> 24) ^ c]; out[o++] = c;
        if (o === out.length) { flush(); if (stop) return; }
      }
      crc = ~crc >>> 0;
      if (crc !== want) throw damaged("wrong check sum");
      all = ((all << 1) | (all >>> 31)) ^ crc;
      if (stop) return;
    }
  }
}

/** Saves files out of a .tar.bz2. `want` names the file on the disk for a file in the archive, or null to leave it out. Returns the names that were saved. */
export function untarBz2(archive: string, dir: string, want: (name: string) => string | null, o: { count?: number; onProgress?: (share: number) => void } = {}): string[] {
  const total = fs.statSync(archive).size, fd = fs.openSync(archive, "r"), saved: string[] = [];
  let had = 0, shown = -1, out: number | null = null, left = 0, pad = 0, head = new Uint8Array(512), h = 0, long: string | null = null, extra: Uint8Array[] | null = null, kind = "";
  const text = (b: Uint8Array) => { const i = b.indexOf(0); return Buffer.from(i < 0 ? b : b.subarray(0, i)).toString("utf8"); };
  const number = (b: Uint8Array) => (b[0] & 0x80 ? b.subarray(1).reduce((n, x) => n * 256 + x, 0) : parseInt(text(b).trim() || "0", 8));
  const next = (b: Uint8Array): boolean => {                 // a new entry begins
    if (b.every(x => !x)) return false;
    const size = number(b.subarray(124, 136)); kind = String.fromCharCode(b[156]);
    const prefix = text(b.subarray(345, 500)), name = long ?? (/^ustar/.test(text(b.subarray(257, 263))) && prefix ? `${prefix}/${text(b.subarray(0, 100))}` : text(b.subarray(0, 100)));
    left = size; pad = (512 - (size % 512)) % 512;
    if (kind === "L" || kind === "x") { extra = []; return true; }
    if (kind === "g") return true;
    long = null;
    if (kind !== "0" && kind !== "\0" && kind !== "7") return true;
    const file = want(name);
    if (file === null) return true;
    const to = path.join(dir, file);
    if (!path.resolve(to).startsWith(path.resolve(dir) + path.sep)) throw damaged("a strange file name");
    fs.mkdirSync(path.dirname(to), { recursive: true });
    out = fs.openSync(to, "w"); saved.push(file);
    return true;
  };
  const finish = () => {
    if (out !== null) { fs.closeSync(out); out = null; }
    if (extra) {
      const b = Buffer.concat(extra); extra = null;
      if (kind === "L") long = text(b); else { const m = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(b.toString("utf8")); if (m) long = m[1]; }
    }
  };
  try {
    bunzip(into => {
      const n = fs.readSync(fd, into, 0, into.length, null); had += n;
      const share = Math.floor((had / total) * 100); if (share !== shown) { shown = share; o.onProgress?.(had / total); }
      return n;
    }, chunk => {
      let i = 0;
      while (i < chunk.length) {
        if (left) {
          const n = Math.min(left, chunk.length - i), part = chunk.subarray(i, i + n);
          if (out !== null) fs.writeSync(out, part); else if (extra) extra.push(part.slice());
          left -= n; i += n;
          if (!left) { finish(); if (o.count && saved.length >= o.count) return true; }
          continue;
        }
        if (pad) { const n = Math.min(pad, chunk.length - i); pad -= n; i += n; continue; }
        const n = Math.min(512 - h, chunk.length - i);
        head.set(chunk.subarray(i, i + n), h); h += n; i += n;
        if (h === 512) { h = 0; if (!next(head)) return true; head = new Uint8Array(512); if (!left) finish(); }
      }
      return false;
    });
    if (out !== null || left) throw damaged("it ends too early");
  } finally { if (out !== null) fs.closeSync(out); fs.closeSync(fd); }
  return saved;
}
