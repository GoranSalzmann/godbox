// node test/powers.test.mjs [power id]   Runs every power on a small landscape with the real World.
import { W, H, D, N, BOX, idx } from '../js/constants.js';
import { MID as m, MATS } from '../js/materials.js';
import { POWERS } from '../js/catalog.js';
import { World } from '../js/world.js';
import { Powers } from '../js/powers.js';

const only = process.argv.slice(2).find(q => !q.startsWith('--'))?.split(','), buf = new Float32Array(BOX * 12000);
const calls = {};
const life = { grab: () => [1], moveGrabbed() {}, release() { calls.release = 1; }, impulse(...a) { if (a.some(v => !Number.isFinite(v))) throw Error('bad impulse ' + a); }, heal() { calls.heal = 1; } };
function build() {
  const w = new World();
  for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
    const g = Math.round(24 + 5 * Math.sin(x * .05) + 4 * Math.cos(z * .06)), lake = Math.hypot(x - 110, z - 80) < 30, top = lake ? 14 : g;
    for (let y = 0; y <= top; y++) w.set(x, y, z, y === 0 ? m.bedrock : y < top - 3 ? m.stone : y < top ? m.dirt : lake ? m.sand : m.grass);
    if (lake) for (let y = 15; y <= 21; y++) w.set(x, y, z, m.water);
  }
  for (let k = 0; k < 6; k++) { const x = 60 + k * 5, z = 60 + k * 7, y = w.surfaceY(x, z); for (let a = 0; a < 4; a++) for (let b = 0; b < 5; b++) for (let c = 0; c < 4; c++) if (a % 3 === 0 || c % 3 === 0) w.set(x + a, y + b, z + c, k % 2 ? m.brick : m.planks); }
  w.events.length = 0; return w;
}
const count = w => { const c = new Uint32Array(256); for (let i = 0; i < N; i++) c[w.mat[i]]++; return c; };
const effect = { // measurable result on the grid, given counts before and after
  midas: (b, a) => a[m.gold] + a[m.golddust] > 30, temple: (b, a) => a[m.marble] > 300 && a[m.gold] > 5, plague: (b, a) => a[m.flesh] > 40, bloom: (b, a) => a[m.flower] + a[m.leaves] > 20,
  firebreath: (b, a) => a[m.lava] + a[m.basalt] > 10, blizzard: (b, a) => a[m.snow] + a[m.ice] > 200, volcano: (b, a) => a[m.basalt] > 800, manna: (b, a) => a[m.golddust] + a[m.seed] + a[m.honey] + a[m.wood] > 40,
  nuke: (b, a) => b[m.stone] + b[m.grass] - a[m.stone] - a[m.grass] > 2000, earthquake: (b, a) => a[m.gravel] > 50,
};
let bad = 0;
const base = build(); for (let k = 0; k < 400; k++) base.step(); const snap = base.snapshot(); // settled, so later changes are the power's doing
const fresh = () => { const w = new World(); w.restore(snap); w.events.length = 0; return w; };
{ const w = fresh(), q = w.mat.slice(); for (let k = 0; k < 400; k++) w.step(); let n = 0; for (let i = 0; i < N; i++) if (w.mat[i] !== q[i]) n++; console.log('control: cells that change by themselves in 400 ticks:', n); }
for (const P of POWERS) {
  if (P.g === 'Life' || P.g === 'Cosmos' || (only && !only.includes(P.id))) continue;
  for (const [big, edge] of only || process.argv.includes('--big') ? [[1, 0], [3, 0], [1, 1]] : [[1, 0], [1, 1]]) {
    const w = fresh(), pw = new Powers(w, life), before = w.mat.slice(), b = count(w), water = P.id === 'parting';
    if (P.id === 'heal') for (let k = 0; k < 400; k++) { const x = 60 + k % 20, z = 70 + (k / 20 | 0); w.set(x, w.surfaceY(x, z), z, k % 2 ? m.flesh : m.ash); }
    const b2 = P.id === 'heal' ? count(w) : b;
    const x = edge ? 1 : water ? 100 : 70, z = edge ? D - 2 : 80, p = { x, y: w.surfaceY(x, z), z, nx: 0, ny: 1, nz: 0, r: P.r * big, s: big > 1 ? 3 : 1, ox: 80, oy: 90, oz: 200, dx: .1, dy: -.6, dz: -.8, hit: true };
    let ms = 0, max = 0, sim = 0, t = 0, over = 0, types = new Set(), ev = new Set(), changed = 0, dry = null, vol = 0, parted = null, note = '', maxDeb = 0, peak = 0;
    const tick = () => {
      const t0 = performance.now(); pw.update(); const t1 = performance.now(); pw.writeBoxes(buf, 0); w.step(); const t2 = performance.now();
      peak = Math.max(peak, w.counts[m.lava]); ms += t1 - t0; max = Math.max(max, t1 - t0); if (t1 - t0 > 6) over++; sim += t2 - t1; t++; maxDeb = Math.max(maxDeb, w.debris.n);
      for (const q of pw.state) { types.add(q.type); for (const k of ['x', 'y', 'z', 'r', 'power', 't']) if (!Number.isFinite(q[k])) throw Error(q.type + ' bad state ' + k); }
      for (const e of w.events.splice(0)) ev.add(e.type);
      if (P.id === 'parting' && t === 500) { let n = 0; for (let q = 70; q <= 90; q++) if (w.mat[idx(100, 17, q)] === m.water) n++; dry = n; }
    };
    try {
      pw.down(P.id, p);
      if (P.mode === 'hold') { for (let k = 0; k < 90; k++) { pw.move(P.id, { ...p, x: Math.min(W - 1, x + (P.id === 'hand' ? k * .4 : k * .05)) }); tick(); } pw.up(P.id, p); }
      do tick(); while (pw.jobs.length && t < 2600);
      if (pw.jobs.length || pw.state.length) note += ' DID NOT END';
      for (let k = 0; k < 120; k++) tick();
      for (let i = 0; i < N; i++) { if (w.mat[i] !== before[i]) changed++; if (w.mat[i] >= MATS.length) throw Error('bad material'); }
      const a = count(w);
      if (changed < (P.id === 'lightning' ? 15 : 60)) note += ' NO EFFECT';
      if (!edge && effect[P.id] && !effect[P.id](b, a)) note += ' EFFECT TOO SMALL';
      if (P.id === 'heal' && !edge && a[m.flesh] + a[m.ash] > 10) note += ' NOT HEALED ' + (a[m.flesh] + a[m.ash]);
      if (P.id === 'parting' && !edge && (dry > 0 || w.barrier)) note += ' NOT DRY ' + dry;
      if (P.id === 'parting') note += ` (water ${b[m.water]} -> ${a[m.water]})`;
      if (w.mat[idx(80, 0, 80)] !== m.bedrock) note += ' BEDROCK BROKEN';
      if (/[A-Z]{3}/.test(note)) bad++;
    } catch (e) { bad++; note = 'THREW ' + e.stack.split('\n').slice(0, 3).join(' | '); }
    if (P.id === 'tsunami' && count(w)[m.water] > b[m.water] * 2.5) { bad++; note += ' STILL FLOODED'; }
    if (P.id === 'tsunami') note += ` (water ${b[m.water]} -> ${count(w)[m.water]})`; if (P.id === 'volcano' || P.id === 'nuke') { const c = count(w); note += ` (lava peak ${peak} end ${c[m.lava]} basalt ${c[m.basalt]})`; }
    console.log(`${P.id.padEnd(13)} x${big}${edge ? ' edge' : '     '} ticks ${String(t).padStart(4)} avg ${(ms / t).toFixed(2)} max ${max.toFixed(1)} >6ms:${over} sim ${(sim / t).toFixed(1)} deb ${maxDeb} changed ${changed} [${[...types]}] {${[...ev]}}${note}`);
    // clear() must leave nothing behind
    pw.down(P.id, p); pw.update(); pw.clear(); if (pw.state.length || w.barrier) { bad++; console.log('  clear() left state'); }
  }
}
console.log(bad ? bad + ' FAILED' : 'all ok'); process.exit(bad ? 1 : 0);
