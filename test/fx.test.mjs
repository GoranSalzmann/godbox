import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { W, H, D, N, BOX, idx } from '../js/constants.js';
import { MID } from '../js/materials.js';
import { Camera } from '../js/camera.js';
import { Fx, FX_CAP, EVENT_TYPES, POWER_TYPES } from '../js/fx.js';

const EVENTS = 'explosion lightning sizzle freeze ignite holy splash rumble meteor impact nuke collapse eruption firework chime build birth death prayer answered scream worship tsunami blackhole demon golem whoosh'.split(' ');
const POWERS = 'tornado blackhole beam hand rain blizzard volcano tsunami parting wind meteor'.split(' ');
const mirror = new Uint8Array(N * 2), surf = ['grass', 'lava', 'water', 'leaves', 'fire', 'crystal', 'flesh', 'uranium', 'snow', 'holywater', 'tesla', 'drain'].map(k => MID[k]);
for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) for (let y = 0; y < 24; y++) { const m = surf[((x >> 3) + (z >> 3) * 5) % surf.length], i = idx(x, y, z) * 2; mirror[i] = y > 12 ? m : MID.stone; mirror[i + 1] = 60; }
const rows = () => POWERS.map((type, i) => ({ type, x: 20 + i * 12, y: 26, z: 80, r: 14, power: 1, t: .5 }));
function finite(fx, cam, tag) {
  assert.ok(fx.nboxes <= FX_CAP && Number.isInteger(fx.nboxes), tag + ' cap');
  for (let i = 0; i < fx.nboxes * BOX; i++) if (!Number.isFinite(fx.boxes[i])) assert.fail(`${tag}: box ${i / BOX | 0} field ${i % BOX}`);
  for (let i = 0; i < fx.nboxes; i++) { const o = i * BOX; for (let k = 3; k < 6; k++) assert.ok(fx.boxes[o + k] >= 0, tag + ' size'); assert.ok(fx.boxes[o + 10] >= 0 && fx.boxes[o + 10] <= 4 && fx.boxes[o + 11] >= 0 && fx.boxes[o + 11] <= 1, tag + ' emissive/alpha'); }
  assert.ok(fx.lights.length <= 16); let last = Infinity;
  for (const l of fx.lights) { for (const k of ['x', 'y', 'z', 'r', 'g', 'b', 'radius']) assert.ok(Number.isFinite(l[k]), tag + ' light ' + k); const v = (l.r + l.g + l.b) * l.radius; assert.ok(v <= last + 1e-6, 'light order'); last = v; }
  for (const b of fx.bolts) { assert.ok(b.pts.every(Number.isFinite) && b.pts.length % 3 === 0 && b.pts.length >= 6 && b.a >= 0 && b.a <= 1, tag + ' bolt'); }
  assert.ok(fx.flash >= 0 && fx.flash <= 1 && fx.storm >= 0 && fx.storm <= 1); assert.ok(cam.shake >= 0 && cam.shake <= 5, tag + ' shake');
  if (fx.distort) assert.ok(Object.values(fx.distort).every(Number.isFinite));
}

test('fx: every contract event and power is handled', () => { for (const e of EVENTS) assert.ok(EVENT_TYPES.includes(e), e); for (const p of POWERS) assert.ok(POWER_TYPES.includes(p), p); });
test('fx: each event at any power, with odd fields', () => {
  for (const type of [...EVENTS, 'nonsense']) for (const power of [undefined, 0, 1, 40, NaN]) {
    const fx = new Fx(), cam = new Camera();
    fx.onEvents([{ type, x: 80, y: 30, z: 80, power }, { type, x: 0, y: 0, z: 159, power, color: [255, 40, 0], kind: 'demon', vx: 1, vy: -2, vz: 0, dur: 90 }, null], cam);
    if (type !== 'nonsense' && power === 1) assert.ok(fx.n > 0 || fx.bolts.length || fx.emitters.length, type + ' shows nothing');
    for (const dt of [.016, 0, 1, .016, .016]) { fx.update(dt, null, null, mirror, cam); cam.update(dt); finite(fx, cam, type); }
  }
});
test('fx: each lasting power, then silence', () => {
  for (const row of rows()) { const fx = new Fx(), cam = new Camera(); for (let i = 0; i < 90; i++) { fx.update(.016, [{ ...row, t: i / 90 }], {}, mirror, cam, 1); cam.update(.016); finite(fx, cam, row.type); } assert.ok(fx.nboxes > 10, row.type); for (let i = 0; i < 600; i++) { fx.update(.016, [], {}, null, cam); cam.update(.016); } assert.equal(fx.nboxes, 0, row.type + ' leaks'); assert.ok(cam.shake < .01); assert.equal(fx.distort, null); }
});
test('fx: no mirror, camera or stats', () => { const fx = new Fx(); fx.onEvents(EVENTS.map(type => ({ type, x: 1, y: 1, z: 1 }))); fx.update(.016); fx.update(NaN); assert.ok(fx.nboxes > 0); });
test('fx: under 1.5 ms at a full pool', () => {
  const fx = new Fx(), cam = new Camera(), t = [], fill = []; let least = 1e9; const all = rows();
  for (let i = 0; i < 700; i++) {
    fx.onEvents(Array.from({ length: 60 }, (_, j) => ({ type: EVENTS[(i + j) % EVENTS.length], x: 80 + j - 30, y: 30, z: 80, power: 8 })), cam);
    const a = performance.now(); fx.update(.016, all, {}, mirror, cam, 1); const d = performance.now() - a; cam.update(.016);
    if (i > 300) { t.push(d); fill.push(fx.n); least = Math.min(least, fx.n); } if (i % 50 === 0) finite(fx, cam, 'load');
  }
  t.sort((a, b) => a - b); fill.sort((a, b) => a - b); const med = t[t.length >> 1]; console.log(`fx update median ${med.toFixed(2)} ms, p95 ${t[t.length * .95 | 0].toFixed(2)} ms, particles median ${fill[fill.length >> 1]} min ${least}`);
  assert.ok(fill[fill.length >> 1] > (FX_CAP - 360) * .95, 'pool was not full'); assert.ok(med < 1.5);
});

// ---- audio, against a deliberately strict mock
const { Audio, SOUND_TYPES } = await import('../js/audio.js');
let live = 0, made = 0, clock = 0;
const F = (v, m) => { if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError('non-finite ' + m); return v; };
class Param {
  constructor(v = 0) { this._v = v; } get value() { return this._v; } set value(v) { this._v = F(v, 'value'); }
  setValueAtTime(v, t) { F(v, 'v'); if (F(t, 't') < 0) throw new RangeError('time'); return this; }
  linearRampToValueAtTime(v, t) { return this.setValueAtTime(v, t); }
  exponentialRampToValueAtTime(v, t) { if (F(v, 'v') <= 0) throw new RangeError('exp ramp to ' + v); return this.setValueAtTime(v, t); }
  setTargetAtTime(v, t, c) { if (F(c, 'tc') < 0) throw new RangeError('tc'); return this.setValueAtTime(v, t); }
  cancelScheduledValues(t) { F(t, 't'); return this; }
}
class Node { constructor(p = []) { made++; for (const k of p) this[k] = new Param(); } connect(n) { if (!(n instanceof Node || n instanceof Param)) throw new TypeError('connect'); return n; } disconnect() {} }
class Src extends Node { start(t = 0, off = 0) { if (this.on) throw new Error('started twice'); if (F(t, 't') < 0 || F(off, 'off') < 0) throw new RangeError('start'); this.on = 1; this.t0 = t; if (this.loopForever !== false) live++; } stop(t) { if (!this.on) throw new Error('stop before start'); if (F(t, 't') < this.t0) throw new RangeError('stop'); ends.push(t); } }
const ends = [];
class Mock {
  constructor() { this.sampleRate = 8000; this.state = 'suspended'; this.destination = new Node(); } get currentTime() { return clock; } resume() { this.state = 'running'; return Promise.resolve(); } close() { return Promise.resolve(); }
  createGain() { return new Node(['gain']); } createBiquadFilter() { return new Node(['frequency', 'Q', 'gain', 'detune']); } createStereoPanner() { return new Node(['pan']); } createWaveShaper() { return new Node(); } createConvolver() { return new Node(); }
  createDynamicsCompressor() { return new Node(['threshold', 'knee', 'ratio', 'attack', 'release']); } createOscillator() { return new Src(['frequency', 'detune']); } createBufferSource() { return new Src(['playbackRate', 'detune']); }
  createBuffer(ch, n, sr) { const d = Array.from({ length: ch }, () => new Float32Array(F(n, 'len'))); return { getChannelData: i => d[i], sampleRate: sr, length: n }; }
}
const strict = a => { a.safe = f => f(); return a; }; // let the errors the class would swallow reach the test
test('audio: silent and safe before start and without an AudioContext', () => { const a = strict(new Audio()); a.setVolume(.4); a.play('click'); a.pour(3, true); a.onEvents([{ type: 'nuke' }], null); a.update(.016, [], {}, null, 0); a.start(); assert.equal(a.ready, false); });
test('audio: every sound, loop and pour timbre is valid WebAudio', () => {
  globalThis.AudioContext = Mock; const cam = new Camera(), a = strict(new Audio()); a.setVolume(.4); a.start(); assert.ok(a.ready); const n = made; a.start(); assert.equal(made, n, 'second start builds nothing');
  for (const type of EVENTS) { assert.ok(SOUND_TYPES.includes(type), type); for (const power of [undefined, 0, 1, 40, NaN]) for (const kind of [undefined, 'demon', 'golem', 'sheep', 'wolf']) { clock += 20; const b = made; a.onEvents([{ type, x: 9, y: 9, z: 9, power, kind }], cam); assert.ok(made > b, type + ' is silent'); } }
  const counts = new Uint32Array(256).fill(900); for (let i = 0; i < MID_N; i++) { a.pour(i, true); for (let k = 0; k < 8; k++) { clock += .1; a.update(.1, rows(), { counts, love: k / 8, fear: 1 - k / 8, birds: 3 }, cam, k / 8); } a.pour(0, false); }
  for (const p of ['click', 'select', 'place', 'error', 'x']) a.play(p); a.update(.1, [null], null, null, undefined); a.update(.1);
});
const MID_N = Object.keys(MID).length;
test('audio: 60 events a frame stays bounded', () => {
  const cam = new Camera(), a = strict(new Audio()); a.start(); live = 0; ends.length = 0; made = 0; let peak = 0, spent = 0;
  for (let i = 0; i < 1200; i++) { clock += 1 / 60; const ev = Array.from({ length: 60 }, (_, j) => ({ type: EVENTS[(i * 7 + j) % EVENTS.length], x: j, y: 20, z: j, power: 9 })); const t = performance.now(); a.onEvents(ev, cam); a.update(1 / 60, rows(), {}, cam, 0); spent += performance.now() - t; peak = Math.max(peak, ends.filter(e => e > clock).length); }
  console.log(`audio peak ${peak} timed voices, ${(made / 20) | 0} nodes/s, ${(spent / 1200).toFixed(3)} ms/frame on the mock`); assert.ok(peak <= 130, 'voices ' + peak); assert.ok(made / 20 < 1500, 'nodes ' + made / 20);
});
test('audio: beds hold when counts arrive only every 20th frame', () => {
  const cam = new Camera(), a = strict(new Audio()); a.start(); const counts = new Array(256).fill(0); counts[MID.fire] = 2500; let low = 1;
  for (let i = 0; i < 300; i++) { clock += 1 / 60; a.update(1 / 60, [], i % 20 ? {} : { counts }, cam, 0); if (i > 30) low = Math.min(low, a.loops.fire.v); } assert.ok(low > .1, 'fire bed ' + low);
});
