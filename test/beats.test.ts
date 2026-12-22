import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzePcm, retempo } from "../src/main/music/beats.ts";

const RATE = 22050;

/** Synthetic song: kick on every beat (stronger on bar starts), hi-hat off-beats, a pad and noise. */
function song(bpm: number, seconds: number, startOffset = 0.3): Float32Array {
  const pcm = new Float32Array(Math.floor(seconds * RATE));
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 0; i < pcm.length; i++) pcm[i] = 0.05 * Math.sin((2 * Math.PI * 220 * i) / RATE) + 0.01 * rnd();
  const period = 60 / bpm;
  for (let k = 0, t = startOffset; t < seconds - 0.2; k++, t += period) {
    const amp = k % 4 === 0 ? 0.9 : 0.6;
    const a = Math.floor(t * RATE);
    for (let j = 0; j < 0.12 * RATE && a + j < pcm.length; j++) {
      const env = Math.exp(-j / (0.03 * RATE));
      pcm[a + j] += amp * env * Math.sin((2 * Math.PI * (60 + 90 * Math.exp(-j / 400)) * j) / RATE);
    }
    const h = Math.floor((t + period / 2) * RATE);
    for (let j = 0; j < 0.03 * RATE && h + j < pcm.length; j++) pcm[h + j] += 0.15 * Math.exp(-j / 150) * rnd();
  }
  return pcm;
}

for (const bpm of [128, 95, 140, 75]) {
  test(`finds ${bpm} BPM and the beat positions`, () => {
    let a = analyzePcm(song(bpm, 40), RATE);
    // slow songs may come out at double tempo (common for beat trackers): the user fixes it with "÷2"
    if (bpm < 90 && Math.abs(a.bpm - 2 * bpm) < 3) a = retempo(a, 0.5);
    assert.ok(Math.abs(a.bpm - bpm) < 2, `bpm ${a.bpm} vs ${bpm}`);
    const period = 60 / bpm;
    // every detected beat in the middle of the song lies within 40 ms of a true beat
    const mid = a.beats.filter(t => t > 5 && t < 35);
    const err = mid.map(t => { const k = Math.round((t - 0.3) / period); return Math.abs(t - (0.3 + k * period)); });
    assert.ok(Math.max(...err) < 0.04, `max error ${Math.max(...err).toFixed(3)} s`);
    // bar starts: one every 4 beats, on the accented kick
    const dbErr = a.downbeats.filter(t => t > 5 && t < 35).map(t => { const k = Math.round((t - 0.3) / (4 * period)); return Math.abs(t - (0.3 + k * 4 * period)); });
    assert.ok(Math.max(...dbErr) < 0.05, `downbeat error ${Math.max(...dbErr).toFixed(3)}`);
    assert.equal(a.energy.length, a.beats.length);
  });
}

test("double tempo adds mid-beats and keeps bar starts", () => {
  const a = analyzePcm(song(100, 20), RATE);
  const d = retempo(a, 2);
  assert.ok(Math.abs(d.bpm - 200) < 4);
  assert.equal(d.beats.length, a.beats.length * 2 - 1);
  assert.equal(d.energy.length, d.beats.length);
});
