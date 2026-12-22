// node test/world.test.mjs [bench]
import assert from 'node:assert/strict';
import { World } from '../js/world.js';
import { W, H, D, N, CN, BOX, idx } from '../js/constants.js';
import { MATS, MID } from '../js/materials.js';
const { sand, water, oil, lava, stone, bedrock, wood, obsidian, basalt, steam, tnt, dirt, grass, seed, leaves } = MID;
const count = (w, id) => { let n = 0; for (let i = 0; i < N; i++) if (w.mat[i] === id) n++; return n; };
const box = (w, x0, y0, z0, x1, y1, z1, id, p = 1) => { for (let y = y0; y < y1; y++) for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) if (p === 1 || w.rand() < p) w.set(x, y, z, id); };
const run = (w, n) => { for (let i = 0; i < n; i++) { w.step(); w.events.length = 0; } };
const active = w => w.chunkActive.reduce((a, b) => a + (b ? 1 : 0), 0);
const settle = (w, max) => { for (let i = 0; i < max; i++) { w.step(); w.events.length = 0; if (!active(w) && !w.debris.n) return i; } return -1; };
const floor = (w, h = 1, id = bedrock) => box(w, 0, 0, 0, W, h, D, id);
const only = process.argv[2]; const T = (name, fn) => { if (only && !name.includes(only)) return; const t = performance.now(); try { const r = fn(); console.log('ok  ', name, r ?? '', `(${(performance.now() - t) | 0} ms)`); } catch (e) { console.log('FAIL', name, '\n', e.message); process.exitCode = 1; } };

T('sand piles, conserves, sleeps', () => {
  const w = new World(); floor(w); box(w, 76, 20, 76, 84, 50, 84, sand); const n = count(w, sand), t = settle(w, 1500);
  assert.equal(count(w, sand), n); assert(t > 0, 'never slept'); const top = w.surfaceY(80, 80); assert(top > 4 && top < 20, 'top ' + top); return `peak ${top}, asleep after ${t}`;
});
T('water levels and sleeps', () => {
  const w = new World(); floor(w); box(w, 60, 1, 60, 100, 41, 100, water); const n = count(w, water), t = settle(w, 6000);
  assert.equal(count(w, water), n); assert(t > 0, `never slept, ${active(w)} active`);
  let lo = 99, hi = 0; for (let x = 0; x < W; x++) for (let z = 0; z < D; z++) { const y = w.surfaceY(x, z); lo = Math.min(lo, y); hi = Math.max(hi, y); }
  assert(hi - lo <= 4, `spread ${lo}..${hi}`); return `surface ${lo}..${hi}, asleep after ${t}`;
});
T('viscous and light matter never hangs in the air', () => {
  for (const k of ['honey', 'mud', 'slime', 'snow', 'ash', 'fairydust', 'dirt', 'clay']) {
    const w = new World(); floor(w); box(w, 78, 40, 78, 83, 45, 83, MID[k]); run(w, 900);
    for (let i = 0; i < N - W * D; i++) if (w.mat[i + W * D] === MID[k]) assert(w.mat[i] !== 0, k + ' floating');
  }
});
T('oil floats on water', () => {
  const w = new World(); floor(w); box(w, 70, 1, 70, 91, 20, 91, stone); box(w, 71, 1, 71, 90, 20, 90, 0); box(w, 71, 1, 71, 90, 5, 90, oil); box(w, 71, 5, 71, 90, 9, 90, water); settle(w, 1500);
  let so = 0, sw = 0, no = 0, nw = 0; for (let y = 1; y < 20; y++) for (let z = 71; z < 90; z++) for (let x = 71; x < 90; x++) { const m = w.get(x, y, z); if (m === oil) { so += y; no++; } else if (m === water) { sw += y; nw++; } }
  assert.equal(no, 19 * 19 * 4); assert(so / no > sw / nw + 3, `${so / no} vs ${sw / nw}`);
});
T('lava + water = obsidian + steam', () => {
  const w = new World(); floor(w); box(w, 70, 1, 70, 90, 4, 90, lava); box(w, 70, 6, 70, 90, 9, 90, water); run(w, 40);
  assert(count(w, obsidian) > 20); const s = count(w, steam); assert(s > 20, 'steam ' + s); return `obsidian ${count(w, obsidian)} steam ${s}`;
});
T('explosion throws debris that returns', () => {
  const w = new World(); floor(w); box(w, 0, 1, 0, W, 20, D, dirt); const n0 = count(w, dirt); let heard = 0; w.onBlast.push(() => heard++);
  w.explode(80, 20, 80, 12); const thrown = w.debris.n; assert(thrown > 300, 'thrown ' + thrown); assert(heard === 1 && w.events.some(e => e.type === 'explosion'));
  const left = count(w, dirt); let t = 0; while (w.debris.n && t < 1500) { w.step(); t++; } assert.equal(w.debris.n, 0); assert(count(w, dirt) > left + thrown * .8);
  assert(w.surfaceY(80, 80) < 14, 'crater'); assert(w.surfaceY(80, 80) >= 0); return `${thrown} thrown, all landed by ${t}, dirt ${n0} -> ${count(w, dirt)}`;
});
T('TNT chains, tower collapses', () => {
  const w = new World(); floor(w); box(w, 78, 1, 78, 82, 5, 82, tnt); w.ignite(78, 1, 78); const types = new Set();
  let worst = 0; for (let i = 0; i < 400; i++) { const t = performance.now(); w.step(); worst = Math.max(worst, performance.now() - t); for (const e of w.events) types.add(e.type); w.events.length = 0; }
  assert(types.has('explosion')); assert.equal(count(w, tnt), 0); const v = new World(); floor(v); box(v, 79, 1, 79, 81, 40, 81, MID.brick); box(v, 70, 40, 70, 90, 43, 90, MID.brick); v.explode(80, 3, 80, 9); let fell = 0; for (let i = 0; i < 300; i++) { v.step(); fell += v.events.filter(e => e.type === 'collapse').length; v.events.length = 0; }
  assert(fell, 'no collapse'); assert(v.surfaceY(72, 72) < 12, 'slab still up'); return `worst tick ${worst.toFixed(1)} ms`;
});
T('fire burns wood; seeds become trees; grass spreads and stops', () => {
  let w = new World(); floor(w); box(w, 70, 1, 70, 80, 8, 80, wood); w.set(75, 8, 75, MID.fire); w.ignite(75, 7, 75); run(w, 2500); const left = count(w, wood); assert(left < 350, 'wood left ' + left);
  w = new World(); floor(w); box(w, 40, 1, 40, 120, 4, 120, dirt); box(w, 60, 3, 60, 64, 4, 64, water); w.set(80, 3, 80, grass); w.set(66, 4, 66, seed); w.set(70, 4, 62, seed); run(w, 3000);
  assert(count(w, wood) > 4, 'no tree'); const g = count(w, grass); assert(g > 200, 'grass ' + g); return `wood left ${left}, grass ${g}, active ${active(w)}`;
});
T('charge runs along iron to a fuse; uranium goes critical; firework flies', () => {
  let w = new World(); floor(w); box(w, 40, 3, 80, 80, 4, 81, MID.iron); w.set(80, 3, 80, tnt); w.charge(idx(40, 3, 80)); run(w, 90); assert.equal(count(w, tnt), 0, 'tnt still there');
  w = new World(); floor(w); w.sphere(80, 6, 80, 5, (x, y, z) => w.set(x, y, z, MID.uranium)); let boom = 0; w.onBlast.push(() => boom++); let t = 0; while (!boom && t < 4000) { run(w, 1); t++; } assert(boom, 'no criticality');
  w = new World(); floor(w); w.set(80, 1, 80, MID.firework); w.ignite(80, 1, 80); let f = 0; for (let i = 0; i < 200; i++) { w.step(); f += w.events.filter(e => e.type === 'firework').length; w.events.length = 0; } assert.equal(f, 1); return `critical after ${t}`;
});
T('every spout, drain, cloner and fan works from sleep', () => {
  const w = new World(); floor(w); run(w, 40); w.set(20, 30, 20, MID.spoutwater); w.set(60, 30, 20, MID.cloner); w.set(60, 31, 20, sand); run(w, 200);
  assert(count(w, water) > 50 && count(w, sand) > 20); const a = count(w, water); w.set(20, 30, 20, 0); box(w, 15, 1, 15, 26, 2, 26, MID.drain); run(w, 300); assert(count(w, water) < a);
  w.set(100, 1, 100, MID.fan); w.set(100, 10, 100, sand); run(w, 20); let y = w.surfaceY(100, 100); assert(y > 6 || count(w, sand) > 0);
});
T('flipped gravity', () => { const w = new World(); box(w, 0, 95, 0, W, 96, D, bedrock); w.gravity = -1; box(w, 70, 20, 70, 80, 30, 80, sand); w.explode(75, 25, 75, 5); const t = settle(w, 2500); assert(t > 0); for (let y = 0; y < 60; y++) for (let x = 60; x < 90; x++) assert.notEqual(w.get(x, y, 75), sand); });
T('no wrap across the world edges', () => {
  const w = new World(); const ids = MATS.filter(m => ['powder', 'liquid'].includes(m.p) && !m.blast && !m.life && m.k !== 'sodium').map(m => m.id); floor(w); box(w, 3, 1, 0, 4, 40, D, bedrock); box(w, 0, 1, 3, 4, 40, 4, bedrock); box(w, W - 4, 1, 0, W - 3, 40, D, bedrock);
  for (let k = 0; k < 4000; k++) w.set(w.randInt(3), 1 + w.randInt(24), 4 + w.randInt(D - 4), ids[w.randInt(ids.length)]);
  for (let t = 0; t < 600; t++) { w.step(); w.events.length = 0; } for (let y = 1; y < 38; y++) for (let z = 0; z < D; z++) for (let x = W - 3; x < W; x++) { const p = MATS[w.get(x, y, z)].p; assert(p !== 'powder' && p !== 'liquid', `wrapped at ${x},${y},${z}: ${MATS[w.get(x, y, z)].k}`); }
});
const soup = (w, n) => { floor(w); for (let k = 0; k < n; k++) w.set(w.randInt(W), 1 + w.randInt(H - 1), w.randInt(D), 1 + w.randInt(MATS.length - 1)); };
T('2000 ticks of soup: ids stay valid, snapshot round-trips', () => {
  const w = new World(); soup(w, 250000); run(w, 300); w.barrier = (x) => x === 80; const s = w.snapshot(); let worst = 0;
  for (let i = 0; i < 1700; i++) { const t = performance.now(); w.step(); worst = Math.max(worst, performance.now() - t); assert(w.events.length <= 64); w.events.length = 0; if (i === 900) w.gravity = -1; if (i === 1200) { w.gravity = 1; w.wind = [.4, -.2]; } if (i % 300 === 0) w.bolt(w.randInt(W), w.randInt(D)); }
  for (let i = 0; i < N; i++) if (w.mat[i] >= MATS.length) assert.fail('bad id'); for (const k of ['x', 'y', 'z']) for (let i = 0; i < w.debris.n; i++) assert(Number.isFinite(w.debris[k][i]));
  const b = new Float32Array(BOX * 10); assert(w.writeBoxes(b, 0) <= b.length); w.restore(s); assert.deepEqual(w.mat, s.mat); return `worst tick ${worst.toFixed(1)} ms`;
});

const time = (name, target, w, n, warm = 0) => { run(w, warm); const a = []; for (let i = 0; i < n; i++) { const t = performance.now(); w.step(); a.push(performance.now() - t); w.events.length = 0; } a.sort((p, q) => p - q); const mean = a.reduce((p, q) => p + q) / n; console.log(`bench ${name}: mean ${mean.toFixed(2)} median ${a[n >> 1].toFixed(2)} p95 ${a[n * .95 | 0].toFixed(2)} worst ${a[n - 1].toFixed(2)} ms (target ${target}), active ${active(w)}/${CN}`); };
{ let w = new World(); floor(w); for (let x = 0; x < W; x++) for (let z = 0; z < D; z++) { const h = 20 + Math.round(8 * Math.sin(x / 15) + 7 * Math.cos(z / 19)); for (let y = 1; y < Math.max(h, 20); y++) w.set(x, y, z, y >= h ? water : y < h - 4 ? stone : y < h - 1 ? dirt : grass); } time('a settled terrain', 1, w, 600, 1200);
  w = new World(); floor(w); box(w, 40, 30, 40, 120, 90, 120, sand, .27); time('b ~100k falling sand', 10, w, 60, 2);
  w = new World(); floor(w); box(w, 0, 1, 0, 60, 41, 84, water); console.log('  water cells', count(w, water)); time('c 200k flowing water', 10, w, 300, 2);
  w = new World(); soup(w, 250000); time('d soup, 250k random cells of every material', 25, w, 300, 2); }
