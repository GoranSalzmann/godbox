// node test/life.test.mjs : people on terrain for 6000 ticks, then every god-facing call.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { W, H, D, N, CN, BOX, idx, inb } from '../js/constants.js';
import { MATS, MID } from '../js/materials.js';
import { Life } from '../js/life.js';

class Mock { // just enough of World when world.js is not there
  constructor() { this.mat = new Uint8Array(N); this.heat = new Uint8Array(N).fill(60); this.life = new Uint8Array(N); this.counts = new Uint32Array(256); this.gravity = 1; this.night = 0; this.wind = [0, 0]; this.events = []; this.onBlast = []; this.onStrike = []; this.tick = 0; this.chunkActive = new Uint8Array(CN); this.chunkDirty = new Uint8Array(CN); this.mock = true; }
  get(x, y, z) { return inb(x, y, z) ? this.mat[idx(x, y, z)] : MID.bedrock; }
  set(x, y, z, id, h) { if (!inb(x, y, z)) return; assert(Number.isInteger(x) && Number.isInteger(y) && Number.isInteger(z) && id >= 0, `bad set ${x},${y},${z},${id}`); this.mat[idx(x, y, z)] = id; this.heat[idx(x, y, z)] = h ?? MATS[id].h0; }
  addHeat(x, y, z, d) { const i = idx(x, y, z); this.heat[i] = Math.max(0, Math.min(255, this.heat[i] + d)); }
  surfaceY(x, z) { for (let y = H - 1; y >= 0; y--) { const p = MATS[this.mat[idx(x, y, z)]].p; if (p !== 'empty' && p !== 'gas' && p !== 'fire') return y; } return -1; }
  emit(type, x, y, z, power = 1, extra) { if (this.events.length < 64) this.events.push({ type, x, y, z, power, ...extra }); }
  explode(x, y, z, r) { for (const f of this.onBlast) f(x, y, z, r); }
  bolt(x, z) { const y = this.surfaceY(x, z); for (const f of this.onStrike) f(x, y, z, 3); this.emit('lightning', x, y, z); }
  step() { if (this.tick++ % 30 === 0) { this.counts.fill(0); for (let i = 0; i < N; i++) this.counts[this.mat[i]]++; } }
}
const World = existsSync(new URL('../js/world.js', import.meta.url)) && !process.env.MOCK ? (await import('../js/world.js')).World : Mock;
const STEP = +(process.env.STEP || 4); // the grid sim runs every STEPth tick here, for speed

function terrain(w) {
  for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
    const h = 20 + Math.round(4 * Math.sin(x * .045) * Math.cos(z * .05) + 1.5 * Math.sin(x * .11 + z * .07)), lake = Math.hypot(x - 120, z - 120) < 20;
    for (let y = 0; y <= (lake ? 12 : h); y++) w.set(x, y, z, y === 0 ? MID.bedrock : y < h - 3 ? MID.stone : y < h || lake ? MID.dirt : MID.grass);
    if (lake) for (let y = 13; y <= 17; y++) w.set(x, y, z, MID.water);
  }
  for (let k = 0; k < 30; k++) { const x = 20 + (k * 37) % 110, z = 20 + (k * 53) % 110, y = w.surfaceY(x, z); if (w.get(x, y, z) === MID.grass) for (let j = 1; j < 6; j++) w.set(x, y + j, z, MID.wood); }
}
const seen = {}, texts = [];
export const causes = {};
const drain = w => { for (const e of w.events) { if (e.type === 'death') causes[e.kind + '/' + e.cause] = (causes[e.kind + '/' + e.cause] || 0) + 1; seen[e.type] = (seen[e.type] || 0) + 1; if (e.text) texts.push(e.type + ': ' + e.text); structuredClone(e); } w.events.length = 0; };
function check(l) {
  for (const p of l.list) { for (const k of ['x', 'y', 'z', 'vx', 'vy', 'vz', 'yaw', 'hp', 'ry']) assert(Number.isFinite(p[k]), `${p.kind}.${k} ${p[k]} ${p.state}`); assert(p.x >= 0 && p.x < W && p.z >= 0 && p.z < D && p.y >= 0 && p.y < H, `out of bounds ${p.kind} ${p.x},${p.y},${p.z}`); }
  for (const k of ['love', 'fear']) assert(l.stats[k] >= 0 && l.stats[k] <= 1, k + l.stats[k]); assert(Number.isFinite(l.stats.worship)); structuredClone(l.stats);
}
const buf = new Float32Array(BOX * 12000);
function draw(l) { const n = l.writeBoxes(buf, BOX * 3); assert(n % BOX === 0); for (let i = BOX * 3; i < n; i++) assert(Number.isFinite(buf[i]), 'NaN box'); return n / BOX - 3; }
function run(w, l, n, each) { let ms = 0, max = 0; for (let i = 0; i < n; i++) { const a = performance.now(); l.update(); const d = performance.now() - a; ms += d; if (d > max) max = d; if (i % STEP === 0) w.step(); drain(w); if (i % 20 === 0) { check(l); draw(l); } each?.(i); } return { avg: +(ms / n).toFixed(3), max: +max.toFixed(2) }; }
const brief = l => { const s = l.stats, by = {}; for (const p of l.kinds.villager) by[p.state] = (by[p.state] || 0) + 1; return JSON.stringify({ ...s, worship: +s.worship.toFixed(1), love: +s.love.toFixed(2), fear: +s.fear.toFixed(2), shrines: l.shrines.length, by }); };

const w = new World(), l = new Life(w); terrain(w); console.log('world:', w.mock ? 'mock' : 'real', 'grid step every', STEP);
l.spawn('villager', 70, 30, 70, 40); assert.equal(l.stats.people, 40);
for (let k = 0; k < 6; k++) { const T = run(w, l, 1000); console.log((k + 1) * 1000, T, brief(l)); }
assert(l.stats.huts > 0, 'no huts'); assert(l.stats.people >= 35, 'people died in peace: ' + l.stats.people); assert(seen.prayer > 0, 'no prayer');

// night: they go to bed
w.night = 1; run(w, l, 1500); console.log('night', brief(l)); assert(l.kinds.villager.some(p => p.state === 'sleep')); w.night = 0; run(w, l, 60);
// prayers: answered by note, by state, ignored
l.close(); l.pray(l.constructor.PRAYERS.find(p => p.k === 'rain'), l.kinds.villager[0]); let W0 = l.worship; l.notePower('rain', 70, 30, 70); assert.equal(l.stats.prayer, null); assert(l.worship > W0 + 10);
run(w, l, 200); assert(l.kinds.villager.some(p => p.cheer > 0), 'nobody cheers');
l.pray(l.constructor.PRAYERS.find(p => p.k === 'sheep'), l.kinds.villager[0]); l.spawn('sheep', 60, 30, 60, 10); run(w, l, 100); assert.equal(l.stats.prayer, null, 'sheep unanswered');
l.pray(l.constructor.PRAYERS.find(p => p.k === 'sign'), l.kinds.villager[0]); w.bolt(10, 10); run(w, l, 100); assert.equal(l.stats.prayer, null, 'sign unanswered');
l.pray(l.constructor.PRAYERS.find(p => p.k === 'feast'), l.kinds.villager[0]); l.prayT = l.t - 5399; run(w, l, 3); assert.equal(l.stats.prayer, null, 'prayer did not expire');
// the zoo
for (const [k, n, x, z] of [['wolf', 4, 40, 40], ['bird', 12, 80, 80], ['fish', 8, 120, 120], ['demon', 2, 100, 60], ['golem', 2, 30, 90]]) l.spawn(k, x, 30, z, n);
l.spawn('villager', 90, 30, 60, 60); console.log('zoo', l.list.length, 'creatures', draw(l), 'boxes'); assert(l.stats.fish === 8 && l.kinds.fish.every(f => f.wet !== undefined));
const T = run(w, l, 2000); console.log('busy', T, brief(l), JSON.stringify(causes)); assert(T.avg < 1.5, 'too slow');
// hand of god
l.spawn('villager', 70, 30, 70, 20); const v = l.kinds.villager[0], h = l.grab(v.x, v.y + 1, v.z, 4); assert(h.length); for (let i = 0; i < 90; i++) { l.moveGrabbed(h, v.x + .1, 70, v.z); l.update(); w.events.length = 0; } assert(v.y > 60, 'not lifted'); draw(l); l.release(h, .5, .3, .2); run(w, l, 300); assert(v.dead, 'survived a fall from ' + 68);
const u = l.kinds.villager[0]; if (u) { l.grab(u.x, u.y, u.z, 3); run(w, l, 60); assert(!u.held, 'never let go'); }
l.impulse(70, 25, 70, 20, NaN, .8, undefined); l.heal(70, 25, 70, 30); run(w, l, 200);
// wrath
const c0 = l.stats.people; for (const id of ['meteor', 'earthquake', 'hand', 'nonsense', 'nuke']) l.notePower(id, 80, 25, 60); w.explode(85, 24, 60, 10); w.bolt(70, 70); run(w, l, 600); console.log('wrath', c0, brief(l));
w.gravity = -1; run(w, l, 400); w.gravity = 1; run(w, l, 600); console.log('gravity', brief(l));
// fire, acid, burial
l.clear(); l.spawn('villager', 40, 30, 40, 8); l.spawn('villager', 120, 40, 40, 4); for (const p of l.kinds.villager.slice(0, 2)) for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) for (let c = 0; c < 2; c++) w.set((p.x | 0) + a, (p.y | 0) + c, (p.z | 0) + b, MID.lava); const bur = l.kinds.villager[4]; for (let y = 0; y < 5; y++) w.set(bur.x | 0, (bur.y | 0) + y, bur.z | 0, MID.sand); run(w, l, 900); console.log('hazards', brief(l)); assert(l.stats.died >= 1);
l.clear(); assert.equal(l.list.length, 0); assert.equal(draw(l), 0); run(w, l, 30);
console.log('events', JSON.stringify(seen)); console.log([...new Set(texts)].join('\n')); console.log('ok');
