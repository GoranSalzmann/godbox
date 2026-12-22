// node test/worlds.test.mjs [ids] [ticks]   Checks generation, then reports how still each world is.
import { existsSync } from 'fs';
import assert from 'assert';
import { W, H, D, N, CN, SY, SZ } from '../js/constants.js';
import { MATS, MID as I } from '../js/materials.js';
import { WORLDS } from '../js/catalog.js';
import { generate } from '../js/worlds.js';
const World = existsSync(new URL('../js/world.js', import.meta.url)) ? (await import('../js/world.js')).World : null;
const fresh = () => World ? new World() : { mat: new Uint8Array(N), heat: new Uint8Array(N), life: new Uint8Array(N), chunkDirty: new Uint8Array(CN), chunkActive: new Uint8Array(CN) };
const ids = process.argv[2] ? process.argv[2].split(',') : WORLDS.map(w => w.id), ticks = +(process.argv[3] ?? 600), detail = process.argv[4];
const open = MATS.map(m => m.p === 'empty' || m.p === 'gas' || m.p === 'fire');
for (const id of ids) {
  let ref, ms = 0;
  for (const seed of [1, 2, 77, 123456]) {
    const w = fresh(), sp = [], t = performance.now();
    generate(w, { spawn: (...a) => sp.push(a), clear() {} }, id, seed);
    const el = performance.now() - t; ms = Math.max(ms, el);
    const again = fresh(); generate(again, null, id, seed);
    assert.deepEqual(Buffer.compare(w.mat, again.mat), 0, id + ' is deterministic');
    for (let i = 0; i < 2 * SY; i++) assert(w.mat[i] === I.bedrock);
    for (let i = 0; i < N; i++) assert(w.mat[i] < MATS.length && w.heat[i] === MATS[w.mat[i]].h0);
    let leaks = 0, where = {}, floating = 0;
    for (let y = 2; y < H; y++) for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
      const i = x + z * SZ + y * SY, m = w.mat[i], p = MATS[m].p;
      if (p === 'powder' && open[w.mat[i - SY]]) floating++;
      if (p !== 'liquid') continue;
      if (open[w.mat[i - SY]] || x && open[w.mat[i - 1]] || x < W - 1 && open[w.mat[i + 1]] || z && open[w.mat[i - SZ]] || z < D - 1 && open[w.mat[i + SZ]]) { leaks++; const k = MATS[m].k + ' ' + [x >> 3 << 3, y, z >> 3 << 3]; where[k] = (where[k] || 0) + 1; }
    }
    for (const [k, x, y, z] of sp) { const m = w.mat[(x | 0) + (z | 0) * SZ + (y | 0) * SY], wet = MATS[m].p === 'liquid'; if (k === 'fish' ? !wet : !open[m]) console.log('   blocked spawn', id, seed, k, x, y, z, MATS[m].k); }
    if (seed === 1) ref = w;
    console.log(`${id} seed ${seed}: ${el.toFixed(0)} ms, floating powder ${floating}, liquid cells with an open side ${leaks}`, detail ? JSON.stringify(where).slice(0, 500) : '');
    assert.equal(floating, 0);
  }
  if (World && ticks) {
    const w = ref, a = w.mat.slice(); let t = performance.now(), worst = 0;
    for (let i = 0; i < ticks; i++) { const q = performance.now(); w.step(); worst = Math.max(worst, performance.now() - q); w.events.length = 0; }
    t = (performance.now() - t) / ticks;
    let ch = 0, act = 0; const d = {}; for (let i = 0; i < N; i++) if (w.mat[i] !== a[i]) { ch++; const k = MATS[a[i]].k + '>' + MATS[w.mat[i]].k; d[k] = (d[k] || 0) + 1; }
    for (const c of w.chunkActive) act += c ? 1 : 0;
    const top = Object.entries(d).sort((p, q) => q[1] - p[1]).slice(0, 9).map(e => e.join(' ')).join(', ');
    console.log(`  after ${ticks} ticks: ${act}/${CN} chunks active, ${ch} cells changed (${(ch / N * 100).toFixed(2)}%), ${t.toFixed(2)} ms/tick, worst ${worst.toFixed(1)}\n  ${top}`);
  }
}
