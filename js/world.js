// The cell simulation. Pure module: no DOM, no worker globals.
//
// How it works, in short:
//  - A step visits only active 16^3 chunks. Any change (or anything pending: hot, burning, ageing, able to
//    move) resets the chunk's idle counter; after IDLE quiet ticks it sleeps.
//  - A sweep passes over the whole grid every SWEEP ticks. It refreshes `counts` and gives slow behaviours
//    (grass, vines, rust, uranium...) their turn, so they never keep a chunk awake.
//  - `life` byte: gas/fire/blood etc. = remaining life (scaled down when over 250). Flammable cells: >=128 means
//    burning (countdown to 128), <128 is free for growth or saturation. Conductors: >=128 charged, 1..127 resting.
import { W, H, D, N, CS, CW, CH, CD, CN, SY, SZ, AMBIENT, BOX, inb } from './constants.js';
import { MATS, MID, REACTIONS } from './materials.js';

const NM = MATS.length, IDLE = 8, SWEEP = 30, MAXD = 6000, LONG = 13, MELTLOSS = .025; // melts crust slowly: share of normal conduction into dry, not-cold matter
const f32 = fn => { const a = new Float32Array(256); MATS.forEach((m, i) => { a[i] = fn(m); }); return a; };
const u8 = fn => { const a = new Uint8Array(256); MATS.forEach((m, i) => { a[i] = fn(m); }); return a; };
const u16 = fn => { const a = new Uint16Array(256); MATS.forEach((m, i) => { a[i] = fn(m); }); return a; };
const EMPTY = 0, SOLID = 1, POWDER = 2, LIQUID = 3, GAS = 4, FIRE = 5;
const PHASES = { empty: 0, solid: 1, powder: 2, liquid: 3, gas: 4, fire: 5 };
const PH = u8(m => PHASES[m.p]), DENS = f32(m => m.d), FLOW = f32(m => m.flow), FLAM = f32(m => m.flam), IGN = u8(m => m.ign);
const H0 = u8(m => m.h0), HARD = f32(m => m.hard), COND = f32(m => m.cond), BLAST = f32(m => m.blast);
const HI = u16(m => m.hi ? m.hi[0] : 999), HITO = u8(m => m.hi ? MID[m.hi[1]] : 0);
const LO = new Int16Array(256).fill(-1), LOTO = u8(m => m.lo ? MID[m.lo[1]] : 0); MATS.forEach((m, i) => { if (m.lo) LO[i] = m.lo[0]; });
const ASH = u8(m => MID[m.ash] || 0), DIE = u8(m => MID[m.dieTo] || 0), BURNHEAT = u8(m => m.burnHeat);
const BURNP = f32(m => m.burn ? Math.min(1, 127 / m.burn) : 1), BURN0 = u8(m => 128 + Math.min(127, m.burn));
const LIFE0 = f32(m => m.life ? m.life[0] : 0), LIFE1 = f32(m => m.life ? m.life[1] : 0);
const LSCALE = f32(m => m.life ? Math.max(1, m.life[1] / 250) : 1), LDEC = f32(m => m.life ? Math.min(1, 250 / m.life[1]) : 1);
const KEEP = u8(m => m.keepHeat || m.p === 'fire' ? 1 : 0);
const REST = u8(m => m.keepHeat || m.p === 'fire' || m.h0 < AMBIENT ? m.h0 : AMBIENT); // temperature at which a cell is quiet
const HOTLIQ = u8(m => m.tag === 'hot' && m.p === 'liquid' ? 1 : 0);
const RELAX = f32(m => m.tag === 'hot' && m.p === 'liquid' ? 0 : m.tag === 'radioactive' ? .0004 : m.k === 'air' ? .04 : .0012);
const AIRLOSS = f32(m => m.tag === 'hot' && m.p === 'liquid' ? .0008 : .006 + m.cond * .02);
const TAG = Object.fromEntries(MATS.map(m => [m.tag, 0])); Object.keys(TAG).forEach((t, i) => { TAG[t] = i; });
const T = u8(m => TAG[m.tag]);
const T_HOT = TAG.hot, T_ACID = TAG.acid, T_RAIN = TAG.rain, T_STORM = TAG.storm, T_EL = TAG.electric, T_EXP = TAG.explosive, T_FW = TAG.firework;
const T_COND = TAG.conductive, T_SPOUT = TAG.spout, T_VOID = TAG.void, T_CLONE = TAG.cloner, T_FAN = TAG.fan, T_GRASS = TAG.grass;
const EMITS = u8(m => m.emits ? MID[m.emits] : 0);
const ETERNAL = u8(m => m.hard >= 1 ? 1 : 0);
const OPEN = u8(m => m.p === 'empty' || m.p === 'gas' || m.p === 'fire' ? 1 : 0);
const LOOSE = u8(m => m.p === 'powder' || m.p === 'liquid' || m.p === 'gas' ? 1 : 0);
const SPECIAL = u8(m => ['spout', 'void', 'cloner', 'fan'].includes(m.tag) ? 1 : 0);
// Solids with nothing to do at rest temperature unless their life byte says burning or charged.
const F_ALIVE = 1, F_BURN = 2, F_CHARGE = 4, F_REACT = 8, F_TOUCH = 16;
const FLAG = u8(m => (m.life ? F_ALIVE : 0) | (m.flam > 0 ? F_BURN : 0) | (m.tag === 'conductive' ? F_CHARGE : 0) | (['hot', 'acid', 'electric'].includes(m.tag) ? F_TOUCH : 0));
const { water: WATER, saltwater: BRINE, holywater: HOLYW, mud: MUD, dirt: DIRT, grass: GRASS, sand: SAND, glass: GLASS, fire: FIRE_, smoke: SMOKE, steam: STEAM,
  spark: SPARK, ash: ASH_, wood: WOOD, leaves: LEAVES, flower: FLOWER, vine: VINE, mushroom: MUSH, coral: CORAL, crystal: CRYSTAL, sponge: SPONGE,
  flesh: FLESH, seed: SEED, uranium: URAN, tesla: TESLA, bedrock: BEDROCK, stone: STONE, gravel: GRAVEL, toxicgas: TOXIC, planks: PLANKS, thermite: THERMITE, lightstone: LIGHT, nitro: NITRO } = MID;
const WET = u8(m => ['water', 'saltwater', 'holywater', 'mud'].includes(m.k) ? 1 : 0);
const SOIL = u8(m => ['dirt', 'grass', 'mud', 'ash'].includes(m.k) ? 1 : 0);
const RUBBLE = Uint8Array.from({ length: 256 }, (_, i) => i); // what a blast makes of things it throws
RUBBLE[STONE] = RUBBLE[MID.basalt] = GRAVEL; RUBBLE[GLASS] = SAND; RUBBLE[GRASS] = DIRT; RUBBLE[MID.ice] = MID.snow;

// Who may move down into whom, and which gas may rise into whom.
const SINK = new Uint8Array(65536), RISE = new Uint8Array(65536);
for (let a = 0; a < NM; a++) for (let b = 0; b < NM; b++) {
  const pa = PH[a], pb = PH[b], k = a << 8 | b; if (a === b) continue;
  if (pa === POWDER || pa === LIQUID) SINK[k] = OPEN[b] || (pb === LIQUID && DENS[a] > DENS[b]) || (pa === LIQUID && pb === POWDER && DENS[a] > DENS[b]) ? 1 : 0;
  if (pa === GAS) { SINK[k] = (pb === EMPTY || pb === GAS) && DENS[a] > DENS[b] ? 1 : 0; RISE[k] = (pb === EMPTY || pb === GAS || pb === LIQUID) && DENS[a] < DENS[b] ? 1 : 0; }
}
// Reactions in both orders. Fast ones run in active chunks and hold them awake; slow ones run in the sweep.
const RFAST = new Uint8Array(65536), RSLOW = new Uint8Array(65536), RA = [0], RB = [0], RP = [0], RO = [null], SLOW = new Uint8Array(256);
for (const [a, b, ra, rb, p, o] of REACTIONS) {
  if (!(p > 0)) continue;
  const A = MID[a], B = MID[b], to = (k, self) => k === '=' ? 255 : MID[k], la = PH[A] !== SOLID, lb = PH[B] !== SOLID, fast = p >= .02 && (la || lb);
  // Each loose side checks one of six neighbours a tick, so scale the chance back to "per tick in contact".
  const q = fast ? Math.min(1, p * (la && lb ? 3 : 6)) : Math.min(1, p * SWEEP * 3);
  const n = RA.length; RA.push(to(ra), to(rb)); RB.push(to(rb), to(ra)); RP.push(q, q); RO.push(o || null, o || null);
  const tab = fast ? RFAST : RSLOW; tab[A << 8 | B] = n; tab[B << 8 | A] = n + 1;
  if (fast) { FLAG[A] |= F_REACT; FLAG[B] |= F_REACT; } else SLOW[A] = 1;
}
for (const k of ['grass', 'seed', 'vine', 'mushroom', 'coral', 'crystal', 'sponge', 'flesh', 'uranium', 'tesla', 'spoutwater', 'spoutlava', 'spoutsand', 'spoutfire', 'drain', 'cloner', 'fan']) SLOW[MID[k]] = 2;

// Cell -> chunk id (10 bits) plus which chunk faces it touches (6 bits), only where a neighbour chunk exists.
const CE = new Uint16Array(N);
for (let y = 0, i = 0; y < H; y++) for (let z = 0; z < D; z++) for (let x = 0; x < W; x++, i++) {
  const lx = x & 15, ly = y & 15, lz = z & 15; let e = 0;
  if (lx === 0 && x > 0) e |= 1; if (lx === 15 && x < W - 1) e |= 2;
  if (lz === 0 && z > 0) e |= 4; if (lz === 15 && z < D - 1) e |= 8;
  if (ly === 0 && y > 0) e |= 16; if (ly === 15 && y < H - 1) e |= 32;
  CE[i] = (x >> 4) + CW * ((z >> 4) + CD * (y >> 4)) | e << 10;
}
const NEAR = Array.from({ length: 64 }, (_, e) => {
  const o = []; const xs = [0], zs = [0], ys = [0];
  if (e & 1) xs.push(-1); if (e & 2) xs.push(1); if (e & 4) zs.push(-CW); if (e & 8) zs.push(CW); if (e & 16) ys.push(-CW * CD); if (e & 32) ys.push(CW * CD);
  for (const a of xs) for (const b of zs) for (const c of ys) if (a + b + c) o.push(a + b + c);
  return Int32Array.from(o);
});
const DX = [1, -1, 0, 0, 0, 0], DZ = [0, 0, 1, -1, 0, 0], DY = [0, 0, 0, 0, 1, -1], DI = [1, -1, SZ, -SZ, SY, -SY];

let S = 0x2545f491; // PRNG state
const R = () => { S ^= S << 13; S ^= S >>> 17; S ^= S << 5; return (S >>> 0) * 2.3283064365386963e-10; };
const nb = (x, y, z, d) => // index of neighbour d, or -1 at the edge of the world
  d === 0 ? (x < W - 1 ? 1 : 0) : d === 1 ? (x > 0 ? -1 : 0) : d === 2 ? (z < D - 1 ? SZ : 0) : d === 3 ? (z > 0 ? -SZ : 0) : d === 4 ? (y < H - 1 ? SY : 0) : (y > 0 ? -SY : 0);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const roundR = v => { const f = Math.floor(v); return f + (R() < v - f ? 1 : 0); };

// Row sleeping. A row is the 16 cells of a chunk along x: cell i lies in row (i >> 4) + RP0. rows[] counts the quiet
// passes a row has left before it sleeps; warm[] does the same for rows with only heat to settle or gas to drift,
// which take a turn every second tick. chunkActive: 0 asleep, 1 wake every row, 2 awake with rows tracked.
const RZ = W >> 4, RY = RZ * D, RP0 = RY + RZ + 1, RN = (N >> 4) + 2 * RP0;
const ALLROWS = (rows, r) => {
  rows[r - RY - RZ] = rows[r - RY] = rows[r - RY + RZ] = rows[r - RZ] = rows[r] = rows[r + RZ] = rows[r + RY - RZ] = rows[r + RY] = rows[r + RY + RZ] = IDLE;
};

// Pairs of cells that never act by themselves at ambient heat with a zero life byte.
const CALM1 = u8(m => m.id === 0 || (m.p === 'solid' && REST[m.id] === AMBIENT && !KEEP[m.id]) ? 1 : 0), CALM = Uint8Array.from({ length: 65536 }, (_, k) => CALM1[k & 255] & CALM1[k >> 8]);

export class World {
  constructor() {
    this.mat = new Uint8Array(N); this.heat = new Uint8Array(N).fill(AMBIENT); this.life = new Uint8Array(N);
    this.m32 = new Uint32Array(this.mat.buffer); this.h32 = new Uint32Array(this.heat.buffer); this.l32 = new Uint32Array(this.life.buffer);
    this.stamp = new Uint8Array(N); this.seen = new Uint8Array(N); this.inSpec = new Uint8Array(N);
    this.chunkActive = new Uint8Array(CN); this.chunkDirty = new Uint8Array(CN).fill(1); this.rows = new Uint8Array(RN); this.warm = new Uint8Array(RN); this.occ = new Uint8Array(CN); this.occNext = new Uint8Array(CN);
    this.counts = new Uint32Array(256); this.counts[0] = N; this.tally = new Uint32Array(256);
    this.tick = 0; this.gravity = 1; this.wind = [0, 0]; this.night = 0; this.events = []; this.barrier = null;
    this.onBlast = []; this.onStrike = []; this.spec = []; this.grow = []; this.blasts = []; this.falls = [];
    const f = () => new Float32Array(MAXD);
    this.debris = { n: 0, x: f(), y: f(), z: f(), vx: f(), vy: f(), vz: f(), mat: new Uint8Array(MAXD), heat: new Uint8Array(MAXD), age: new Uint16Array(MAXD) };
    this.limit = { sizzle: 0, freeze: 0, ignite: 0, splash: 0, chime: 0, holy: 0 }; this.lastBolt = -999; this.st = 1; this.half = 0; this.ph = 0; this.cost = 0; this.div = 1; this.shift = 0; this.listed = new Uint16Array(CN);
  }
  rand() { return R(); }
  randInt(n) { return (R() * n) | 0; }
  get(x, y, z) { x |= 0; y |= 0; z |= 0; return inb(x, y, z) ? this.mat[x + W * (z + D * y)] : BEDROCK; }
  set(x, y, z, id, heat, life) { x = Math.floor(x); y = Math.floor(y); z = Math.floor(z); if (inb(x, y, z)) this.setI(x + W * (z + D * y), id, heat, life); }
  setI(i, id, heat, life) {
    const open = OPEN[this.mat[i]] && OPEN[id]; this.mat[i] = id; this.heat[i] = heat === undefined ? H0[id] : heat;
    this.life[i] = life !== undefined ? life : LIFE1[id] > 0 ? Math.max(1, (LIFE0[id] + R() * (LIFE1[id] - LIFE0[id])) / LSCALE[id]) : 0;
    if (SPECIAL[id] && !this.inSpec[i]) { this.inSpec[i] = 1; this.spec.push(i); }
    if (open) this.markOpen(i); else this.mark(i);
  }
  // A visible change at i: dirty, and wake every chunk within a cell.
  mark(i) {
    const c = CE[i] & 1023; this.chunkDirty[c] = 1; this.occ[c] = 1; this.occNext[c] = 1; this.stir(i);
  }
  // Air, gas and fire trading places: nothing beside them can move that could not before, so only the row itself wakes.
  markOpen(i) {
    const c = CE[i] & 1023; this.chunkDirty[c] = 1; this.occ[c] = 1; this.occNext[c] = 1;
    if (this.chunkActive[c] === 0) this.chunkActive[c] = 2; this.warm[(i >> 4) + RP0] = IDLE;
  }
  // Wake the rows within a cell of i, and the chunks they are in.
  stir(i) {
    const ce = CE[i], c = ce & 1023, act = this.chunkActive, rows = this.rows, r = (i >> 4) + RP0, lx = i & 15;
    if (act[c] === 0) act[c] = 2;
    if (ce > 1023) { const l = NEAR[ce >> 10]; for (let k = 0; k < l.length; k++) if (act[c + l[k]] === 0) act[c + l[k]] = 2; }
    ALLROWS(rows, r); if (lx === 0) ALLROWS(rows, r - 1); else if (lx === 15) ALLROWS(rows, r + 1);
  }
  wake(x, y, z) {
    x = Math.floor(x); y = Math.floor(y); z = Math.floor(z); if (!inb(x, y, z)) return;
    const ce = CE[x + W * (z + D * y)], c = ce & 1023, l = NEAR[ce >> 10]; this.chunkActive[c] = 1;
    for (let k = 0; k < l.length; k++) this.chunkActive[c + l[k]] = 1;
  }
  addHeat(x, y, z, dh) {
    x = Math.floor(x); y = Math.floor(y); z = Math.floor(z); if (!inb(x, y, z)) return;
    const i = x + W * (z + D * y); if (KEEP[this.mat[i]]) return;
    this.heat[i] = clamp(Math.round(this.heat[i] + dh), 0, 255); this.mark(i);
  }
  setHeat(i, h) {
    const o = this.heat[i]; this.heat[i] = h; const c = CE[i] & 1023; this.warm[(i >> 4) + RP0] = IDLE; if (this.chunkActive[c] === 0) this.chunkActive[c] = 2;
    if ((o ^ h) & 0xf8) this.chunkDirty[c] = 1;
  }
  // Change material in place, keeping the heat when the new material can stand it.
  convert(i, id) { const h = this.heat[i]; this.setI(i, id, id === 0 || H0[id] !== AMBIENT || h >= HI[id] || h <= LO[id] ? H0[id] : h); }
  swap(i, j) {
    const { mat, heat, life, stamp } = this, m = mat[i], h = heat[i], l = life[i];
    mat[i] = mat[j]; heat[i] = heat[j]; life[i] = life[j]; mat[j] = m; heat[j] = h; life[j] = l;
    stamp[j] = this.st; if (mat[i]) stamp[i] = this.st;
    if (OPEN[m] && OPEN[mat[i]]) { this.markOpen(i); this.markOpen(j); } else { this.mark(i); this.mark(j); }
  }
  ignite(x, y, z) { if (inb(x, y, z)) this.igniteI(x + W * (z + D * y)); }
  igniteI(i) {
    const m = this.mat[i]; if (!(FLAM[m] > 0) || this.life[i] >= 128) return false;
    this.life[i] = BURN0[m]; if (this.heat[i] < 200) this.heat[i] = 200; this.mark(i);
    if (R() < .1) this.emitI('ignite', i, 1); return true;
  }
  emitI(t, i, p, extra) { this.emit(t, i % W + .5, ((i / SY) | 0) + .5, ((i / SZ) | 0) % D + .5, p, extra); }
  emit(type, x, y, z, power = 1, extra) {
    if (this.events.length >= 64) return;
    const l = this.limit; if (type in l) { if (l[type] > this.tick) return; l[type] = this.tick + (type === 'splash' ? 3 : 2); }
    this.events.push({ type, x, y, z, power, ...extra });
  }
  surfaceY(x, z) {
    x = Math.floor(x); z = Math.floor(z); if (x < 0 || z < 0 || x >= W || z >= D) return -1;
    const col = x + W * z, cc = (x >> 4) + CW * (z >> 4), mat = this.mat;
    for (let cy = CH - 1; cy >= 0; cy--) {
      if (!this.occ[cc + CW * CD * cy]) continue;
      for (let y = cy * CS + CS - 1; y >= cy * CS; y--) if (!OPEN[mat[col + SY * y]]) return y;
    }
    return -1;
  }
  sphere(cx, cy, cz, r, fn) {
    const x0 = Math.max(0, Math.ceil(cx - r)), x1 = Math.min(W - 1, Math.floor(cx + r)), y0 = Math.max(0, Math.ceil(cy - r)), y1 = Math.min(H - 1, Math.floor(cy + r));
    const z0 = Math.max(0, Math.ceil(cz - r)), z1 = Math.min(D - 1, Math.floor(cz + r)), r2 = r * r;
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const d = (x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2; if (d <= r2) fn(x, y, z, Math.sqrt(d));
    }
  }

  // ---------------------------------------------------------------- tick
  step() {
    this.tick++; this.st = this.tick % 255 + 1; const g = this.gravity;
    this.sweep(); this.specials(); if (this.grow.length) this.growTrees(); if (this.blasts.length) this.runBlasts();
    const act = this.chunkActive, list = this.listed; let n = 0;
    // Overload valve: when the cell pass has been running long, each chunk only takes every 2nd, 3rd or 4th tick,
    // so an overloaded world goes into slow motion instead of stuttering. Returns to full rate by itself.
    if (this.tick >= this.shift) {
      const o = this.div; if (this.cost > LONG && o < 4) this.div++; else if (o > 1 && this.cost * o / (o - 1) < LONG * .8) this.div--;
      if (this.div !== o) { this.cost *= o / this.div; this.shift = this.tick + 12; }
    }
    const div = this.div, tk = this.tick; this.ph = (tk / div) | 0;
    for (let k = 0; k < CN; k++) { const c = g > 0 ? k : CN - 1 - k; if (act[c] && (div === 1 || (c % CW + ((c / CW) | 0) % CD + ((c / (CW * CD)) | 0) + tk) % div === 0)) list[n++] = c; }
    const t0 = performance.now();
    this.windX = this.wind ? this.wind[0] || 0 : 0; this.windZ = this.wind ? this.wind[1] || 0 : 0; this.windy = this.windX || this.windZ ? 1 : 0;
    for (let k = 0; k < n; k++) { const c = list[k]; if (!this.stepChunk(c)) act[c] = 0; }
    this.cost += (performance.now() - t0 - this.cost) * .15;
    if (this.debris.n) this.stepDebris(); if (this.falls.length) this.collapse();
  }
  stepChunk(c) {
    const { mat, heat, life, stamp, m32, h32, l32, rows, warm } = this, t = this.ph, st = this.st, g = this.gravity;
    const cx = c % CW, cz = ((c / CW) | 0) % CD, cy = (c / (CW * CD)) | 0, X0 = cx * CS, Z0 = cz * CS, Y0 = cy * CS;
    const fx = t & 1, fz = t >> 1 & 1; let awake = 0; const turn = (t + cx + cy + cz & 1) === 0; // by chunk, so a flame that climbs a row does not get an extra go
    if (this.chunkActive[c] === 1) { this.chunkActive[c] = 2; for (let y = 0; y < CS; y++) for (let z = 0; z < CS; z++) rows[((X0 + (Z0 + z) * SZ + (Y0 + y) * SY) >> 4) + RP0] = IDLE; }
    for (let yy = 0; yy < CS; yy++) {
      const y = g > 0 ? Y0 + yy : Y0 + CS - 1 - yy;
      for (let zz = 0; zz < CS; zz++) {
        const z = fz ? Z0 + CS - 1 - zz : Z0 + zz, row = X0 + z * SZ + y * SY, rr = (row >> 4) + RP0;
        const moves = rows[rr] > 0;
        if (!moves) { if (warm[rr] === 0) continue; awake = 1; if (!turn) continue; } else rows[rr]--;
        awake = 1; if (turn && warm[rr] > 0) warm[rr]--;
        for (let q = 0; q < 4; q++) {
          const qo = fx ? 12 - q * 4 : q * 4, w = (row + qo) >> 2;
          // Four cells of air or idle rock at rest: nothing to do.
          if (h32[w] === 0x3c3c3c3c) { const mw = m32[w]; if (mw === 0 || (CALM[mw & 65535] === 1 && CALM[mw >>> 16] === 1 && l32[w] === 0)) continue; }
          for (let k = 0; k < 4; k++) {
            const lx = qo + (fx ? 3 - k : k), i = row + lx, m = mat[i], h = heat[i];
            if (m === 0) { if (h !== AMBIENT) { heat[i] = h > AMBIENT ? h - 1 - ((h - AMBIENT) >> 4) : h + 1; warm[rr] = IDLE; } continue; }
            const f = FLAG[m], p = PH[m], l = life[i];
            if (p === SOLID && h === REST[m] && KEEP[m] === 0 && l < 128 && (l === 0 || !(f & F_CHARGE))) continue;
            if (stamp[i] === st) continue; // already moved (its move woke the chunk); a stale match after 255 ticks costs one turn
            const x = X0 + lx;
            if (m !== SMOKE && (h !== REST[m] || KEEP[m])) { warm[rr] = IDLE; if (turn && this.heatCell(i, m, x, y, z)) continue; }
            if (p >= GAS && !turn) { warm[rr] = IDLE; continue; } // gas and fire take their turns at twice the rates
            if (f) {
              if (f & F_ALIVE) {
                if (p >= GAS) warm[rr] = IDLE; else rows[rr] = IDLE;
                if (l === 0 || (R() < LDEC[m] && --life[i] === 0) || (p >= GAS && R() < LDEC[m] && --life[i] === 0)) { this.expire(i, m); continue; }
              }
              if (f & F_BURN && life[i] >= 128) { warm[rr] = IDLE; if (turn && (this.burnCell(i, m, x, y, z) || (life[i] >= 128 && this.burnCell(i, m, x, y, z)))) continue; }
              if (f & F_CHARGE && l) { rows[rr] = IDLE; this.chargeCell(i, x, y, z); }
              if (f & (F_REACT | F_TOUCH) && p !== SOLID) { this.half = !moves || p >= GAS ? 1 : 0; if (this.touch(i, m, f, x, y, z, c)) continue; }
            }
            if (p === GAS) { this.gas(i, m, x, y, z, c, g); continue; }
            if (p === FIRE) { this.flame(i, m, x, y, z, g); continue; }
            if (!moves) continue;
            if (p === LIQUID) this.liquid(i, m, x, y, z, c, g);
            else if (p === POWDER) this.powder(i, m, x, y, z, c, g);
          }
        }
      }
    }
    return awake;
  }
  expire(i, m) { const to = PH[m] === FIRE && R() > .35 ? 0 : DIE[m]; if (to) this.convert(i, to); else this.setI(i, 0); }

  // ---------------------------------------------------------------- movement
  powder(i, m, x, y, z, c, g) {
    const mat = this.mat, G = -g * SY, yb = y - g; if (yb < 0 || yb >= H) return;
    const b = i + G, mk = m << 8, tb = mat[b], light = DENS[m] <= 60;
    if (SINK[mk | tb]) {
      this.rows[(i >> 4) + RP0] = IDLE;
      if (tb && PH[tb] === LIQUID) { if (R() < .55 * Math.max(.1, FLOW[tb])) { this.swap(i, b); if (R() < .05 && DENS[tb] < 120) this.emitI('splash', i, .3); } return; }
      if (light) { // flutters down
        if (R() < .4 || this.windy) { const d = this.windy && R() < .7 ? this.windDir() : (R() * 4) | 0, o = nb(x, y, z, d); if (o && mat[i + o] === 0 && R() < .5) { this.swap(i, i + o); return; } }
        if (R() < .45) this.swap(i, b); return;
      }
      const y2 = yb - g; this.swap(i, tb === 0 && y2 >= 0 && y2 < H && mat[b + G] === 0 ? b + G : b); return;
    }
    for (let k = 0, d = (this.ph + x + z) & 3; k < 4; k++, d = d + 1 & 3) {
      const o = nb(x, y, z, d); if (o === 0) continue;
      if (SINK[mk | mat[b + o]] && SINK[mk | mat[i + o]]) { this.rows[(i >> 4) + RP0] = IDLE; if (R() < FLOW[m]) this.swap(i, b + o); return; }
    }
  }
  windDir() { const a = Math.abs(this.windX), b = Math.abs(this.windZ); return R() * (a + b) < a ? (this.windX > 0 ? 0 : 1) : (this.windZ > 0 ? 2 : 3); }
  liquid(i, m, x, y, z, c, g) {
    const mat = this.mat, G = -g * SY, yb = y - g, mk = m << 8, bar = this.barrier, fl = FLOW[m], hasB = yb >= 0 && yb < H, b = i + G;
    if (hasB && SINK[mk | mat[b]] && !(bar && bar(x, yb, z))) {
      this.rows[(i >> 4) + RP0] = IDLE; if (R() > Math.max(fl, .25)) return;
      if (m === NITRO && this.life[i] < 100) this.life[i]++; // counts the fall
      const y2 = yb - g; this.swap(i, fl > .4 && mat[b] === 0 && y2 >= 0 && y2 < H && mat[b + G] === 0 && !(bar && bar(x, y2, z)) ? b + G : b); return;
    }
    if (m === NITRO && this.life[i] > 0 && this.life[i] < 128) { if (this.life[i] >= 6) { this.igniteI(i); return; } this.life[i] = 0; } // a hard landing
    // Interior cells end here: nothing open beside them.
    const s0 = x < W - 1 ? mat[i + 1] : m, s1 = x > 0 ? mat[i - 1] : m, s2 = z < D - 1 ? mat[i + SZ] : m, s3 = z > 0 ? mat[i - SZ] : m;
    if (s0 === m && s1 === m && s2 === m && s3 === m) return;
    if (!hasB) return;
    const d0 = (this.ph + x + z) & 3;
    for (let k = 0, d = d0; k < 4; k++, d = d + 1 & 3) {
      const s = d === 0 ? s0 : d === 1 ? s1 : d === 2 ? s2 : s3; if (!SINK[mk | s]) continue;
      const o = nb(x, y, z, d); if (o === 0 || !SINK[mk | mat[b + o]]) continue;
      if (bar && (bar(x + DX[d], y, z + DZ[d]) || bar(x + DX[d], yb, z + DZ[d]))) continue;
      this.rows[(i >> 4) + RP0] = IDLE; if (R() < fl) this.swap(i, b + o); return;
    }
    if (!(OPEN[s0] | OPEN[s1] | OPEN[s2] | OPEN[s3])) return;
    // Look along the level for a drop. Cells at the surface take turns to look much further, which flattens lakes.
    const far = fl > .4 && ((x + z * 3 + this.ph) & 7) === 0, reach = far ? 80 : fl > .4 ? 7 : fl > .14 ? 5 : 3;
    for (let k = 0, d = d0; k < 4; k++, d = d + 1 & 3) {
      const s = d === 0 ? s0 : d === 1 ? s1 : d === 2 ? s2 : s3; if (!OPEN[s]) continue;
      const o = DI[d], room = Math.min(reach, d === 0 ? W - 1 - x : d === 1 ? x : d === 2 ? D - 1 - z : z);
      for (let r = 2, j = i + o + o; r <= room; r++, j += o) {
        if (!OPEN[mat[j]] || (bar && bar(x + DX[d] * (r - 1), y, z + DZ[d] * (r - 1)))) break;
        if (SINK[mk | mat[j + G]]) {
          if (bar && (bar(x + DX[d] * r, y, z + DZ[d] * r) || bar(x + DX[d] * r, yb, z + DZ[d] * r))) break;
          this.rows[(i >> 4) + RP0] = IDLE; if (R() < fl) this.swap(i, j + G); return;
        }
      }
    }
  }
  gas(i, m, x, y, z, c, g) {
    const mat = this.mat, t = T[m], up = DENS[m] < 1, dy = up ? g : -g, yu = y + dy, mk = m << 8, tab = up ? RISE : SINK, U = dy * SY, cloud = t === T_RAIN || t === T_STORM;
    if (cloud) {
      if (R() < (t === T_STORM ? .008 : .0036)) this.rain(i, x, y, z, g);
      if (t === T_STORM && R() < .00005 && this.tick - this.lastBolt > 70) { this.bolt(x, z); return; }
      if ((g > 0 ? y > H - 12 + ((x * 7 + z * 13 >> 3) & 7) : y < 8) || R() < .6) { this.drift(i, m, x, y, z, .24); return; }
    }
    if (yu >= 0 && yu < H && tab[mk | mat[i + U]]) { this.warm[(i >> 4) + RP0] = IDLE; if (R() < .7) { const y2 = yu + dy; this.swap(i, y2 >= 0 && y2 < H && mat[i + U] === 0 && mat[i + 2 * U] === 0 ? i + 2 * U : i + U); return; } }
    if (LIFE1[m] > 0) { this.drift(i, m, x, y, z, up ? .9 : .6); return; }
    // Ageless gas comes to rest: it only moves sideways when that lets it carry on.
    if (yu < 0 || yu >= H) return;
    for (let k = 0, d = (R() * 4) | 0; k < 4; k++, d = d + 1 & 3) {
      const o = DI[d], room = Math.min(6, d === 0 ? W - 1 - x : d === 1 ? x : d === 2 ? D - 1 - z : z);
      for (let r = 1, j = i + o; r <= room; r++, j += o) { if (mat[j] !== 0) break; if (tab[mk | mat[j + U]]) { this.swap(i, j); return; } }
    }
  }
  drift(i, m, x, y, z, p) {
    const w = this.windy ? Math.min(1, Math.abs(this.windX) + Math.abs(this.windZ)) : 0; let d;
    if (w && R() < w) d = this.windDir(); else if (R() < p) d = (R() * 4) | 0; else return;
    const o = nb(x, y, z, d); if (!o) return; const n = this.mat[i + o]; if (n === 0 || (PH[n] === GAS && n !== m)) this.swap(i, i + o);
  }
  rain(i, x, y, z, g) {
    for (let k = 1, j = i; k < 12; k++) { const yy = y - k * g; if (yy < 0 || yy >= H) return; j -= g * SY; const n = this.mat[j]; if (n === 0) { this.setI(j, WATER); return; } if (PH[n] !== GAS) return; }
  }
  flame(i, m, x, y, z, g) {
    if (T[m] === T_EL) { if (R() < .9) { const d = (R() * 6) | 0, o = nb(x, y, z, d); if (o && this.mat[i + o] === 0) this.swap(i, i + o); } return; }
    if (this.windy && R() < .6) { this.drift(i, m, x, y, z, .1); return; }
    const yu = y + g, r = R(); if (r < .64 && yu >= 0 && yu < H && this.mat[i + g * SY] === 0) this.swap(i, i + g * SY);
    else if (r > .84) this.drift(i, m, x, y, z, 1);
  }

  // ---------------------------------------------------------------- heat, fire, charge, contact
  // Runs every second tick per cell (rates are doubled to match), one neighbour at a time. Returns true when the cell became something else.
  heatCell(i, m, x, y, z) {
    const heat = this.heat, mat = this.mat; let h = heat[i];
    if (h >= HI[m]) { this.convert(i, HITO[m]); return true; }
    if (h <= LO[m]) { this.convert(i, LOTO[m]); return true; }
    const keep = KEEP[m], rest = REST[m], h0 = h;
    if (h >= IGN[m] && FLAM[m] > 0 && this.life[i] < 128) { this.igniteI(i); h = heat[i]; }
    const o = nb(x, y, z, ((this.ph >> 1) + x + y + z) % 6);
    if (o) {
      const j = i + o, n = mat[j];
      if (n === 0) { if (!keep) h = h > rest ? Math.max(rest, h - roundR((h - rest) * AIRLOSS[m] * 2)) : h; }
      else {
        const hn = heat[j], diff = h - hn;
        // Mild cells only relax; they do not disturb a neighbour at rest (snow beside grass stays put).
        if ((diff > 1 || diff < -1) && (hn !== REST[n] || KEEP[n] || h > rest + 20 || h < rest - 20 || keep)) {
          const q = Math.min(.45, COND[m] * COND[n] * 4.4) * (HOTLIQ[m] !== HOTLIQ[n] && hn > 45 && h > 45 && !WET[n] && !WET[m] ? MELTLOSS : 1) * diff, dq = q > 0 ? roundR(q) : -roundR(-q);
          if (dq) { if (!keep) h = clamp(h - dq, 0, 255); if (!KEEP[n]) { this.setHeat(j, clamp(hn + dq, 0, 255)); } }
        }
      }
    }
    if (keep) return false;
    if (h !== rest && !HOTLIQ[m]) { const q = h - rest, a = roundR(Math.abs(q) * RELAX[m] * 2 + (m === URAN ? .08 : q < 25 && q > 0 ? 3 : q < 45 && q > -45 ? .5 : .08)) /* lukewarm fades fast so chunks can sleep */; h = q > 0 ? Math.max(rest, h - a) : Math.min(rest, h + a); }
    if (h !== h0) this.setHeat(i, h);
    return false;
  }
  burnCell(i, m, x, y, z) {
    const { mat, life, heat } = this, bh = BURNHEAT[m]; if (heat[i] < bh) this.setHeat(i, Math.min(bh, heat[i] + 20));
    let air = 0;
    for (let d = 0; d < 6; d++) {
      const o = nb(x, y, z, d); if (!o) continue; const j = i + o, n = mat[j]; if (OPEN[n]) air = 1; if (n === 0) continue;
      if (FLAM[n] > 0) { if (life[j] < 128 && R() < FLAM[n]) this.igniteI(j); }
      else if (WET[n] && PH[m] !== LIQUID && m !== THERMITE && T[m] !== T_EXP && R() < .2) { life[i] = 0; heat[i] = AMBIENT; if (n !== MUD && R() < .3) this.setI(j, STEAM); this.mark(i); this.emitI('sizzle', i, .5); return true; }
    }
    // Buried coal smothers, so coal seams do not burn underground for ever.
    if (!air && m === MID.coal && R() < .06) { life[i] = 0; heat[i] = Math.min(heat[i], 90); this.mark(i); return false; }
    if (R() < .16) { const d = R() < .5 ? (this.gravity > 0 ? 4 : 5) : (R() * 6) | 0, o = nb(x, y, z, d); if (o && mat[i + o] === 0) this.setI(i + o, FIRE_); }
    if (R() >= BURNP[m] || --life[i] > 128) return false;
    if (T[m] === T_EXP) { this.setI(i, 0); this.queueBlast(x, y, z, BLAST[m], 0); }
    else if (T[m] === T_FW) { this.setI(i, 0); this.spawnDebris(m, x + .5, y + .5, z + .5, (R() - .5) * .3, this.gravity * (1.35 + R() * .45), (R() - .5) * .3, 200); this.emitI('whoosh', i, .5); }
    else this.convert(i, ASH[m]);
    return true;
  }
  // Conductors: 128+energy fires once into its neighbours, then rests for a few ticks so pulses run outward and die.
  charge(i, e = 56) { if (T[this.mat[i]] !== T_COND || this.life[i]) return; this.life[i] = 128 + e; this.mark(i); }
  chargeCell(i, x, y, z) {
    const { mat, life } = this, l = life[i]; if (l < 128) { life[i]--; return; }
    const e = l - 128; life[i] = 9;
    for (let d = 0; d < 6; d++) {
      const o = nb(x, y, z, d); if (!o) continue; const j = i + o, n = mat[j];
      if (T[n] === T_COND) { if (life[j] === 0 && e > 1) { life[j] = 128 + e - 1; this.stamp[j] = this.st; this.mark(j); } }
      else if (n === 0) { if (R() < .06) this.setI(j, SPARK); }
      else if (FLAM[n] >= .3) this.igniteI(j);
    }
  }
  // Reactions, acid, hot and electric contact with one neighbour a tick, in rotation. True when i was replaced.
  touch(i, m, f, x, y, z, c) {
    // Fuses, powder and fireworks catch from any side: a rising flame is gone before the rotation reaches them.
    if (T[m] === T_HOT) for (let d = 0; d < 6; d++) { const q = nb(x, y, z, d); if (q && FLAM[this.mat[i + q]] >= .5 && this.life[i + q] < 128) this.igniteI(i + q); }
    const mat = this.mat, two = 1 + this.half /* cells on alternate ticks: twice the odds */, o = nb(x, y, z, ((this.ph >> this.half) + x + y + z) % 6); if (!o) return false;
    const j = i + o, n = mat[j]; if (n === m || n === 0) return false;
    const r = RFAST[m << 8 | n]; if (r) { this.rows[(i >> 4) + RP0] = IDLE; if (R() < RP[r] * two) return this.react(i, j, r); return false; }
    if (!(f & F_TOUCH)) return false;
    const t = T[m];
    if (t === T_ACID) {
      if (WET[n] || n === GLASS || HARD[n] >= .92 || PH[n] >= GAS) return false; this.rows[(i >> 4) + RP0] = IDLE;
      if (R() < (1 - HARD[n]) * .3) { this.setI(j, R() < .06 ? TOXIC : 0); if (R() < .04) this.emitI('sizzle', j, .4); if (R() < .3) { this.setI(i, 0); return true; } }
    } else if (t === T_HOT) { if (FLAM[n] > 0 && this.life[j] < 128 && R() < FLAM[n] * 5 * two) this.igniteI(j); }
    else if (t === T_EL) { if (T[n] === T_COND) this.charge(j); else if (FLAM[n] > 0 && R() < FLAM[n] * 6 + .2) this.igniteI(j); }
    return false;
  }
  react(i, j, r) {
    const a = RA[r], b = RB[r], o = RO[r];
    if (a !== 255) this.convert(i, a); if (b !== 255) this.convert(j, b);
    if (o) {
      if (o.heat !== undefined) { this.heat[i] = this.heat[j] = o.heat; }
      if (o.ev) this.emitI(o.ev, i, 1);
      if (o.boom) this.queueBlast(i % W, (i / SY) | 0, ((i / SZ) | 0) % D, o.boom, 1);
    }
    return a !== 255;
  }

  // ---------------------------------------------------------------- slow life of the world
  sweep() {
    const s = this.tick % SWEEP, a = Math.floor(N / 4 * s / SWEEP), b = Math.floor(N / 4 * (s + 1) / SWEEP), { m32, mat, tally } = this; let air = 0;
    for (let w = a; w < b; w++) {
      if (m32[w] === 0) { air += 4; continue; }
      this.occNext[CE[w * 4] & 1023] = 1;
      for (let i = w * 4, e = i + 4; i < e; i++) { const m = mat[i]; tally[m]++; if (SLOW[m]) this.slow(i, m); }
    }
    tally[0] += air;
    if (s === SWEEP - 1) { this.counts.set(tally); tally.fill(0); this.occ.set(this.occNext); this.occNext.fill(0); }
  }
  slow(i, m) { // about twice a second per cell
    if (SLOW[m] === 1 && R() < .5) return; // plain contact chemistry; half the visits is plenty
    const x = i % W, y = (i / SY) | 0, z = ((i / SZ) | 0) % D, { mat, life } = this;
    if (SPECIAL[m]) { if (!this.inSpec[i]) { this.inSpec[i] = 1; this.spec.push(i); } return; }
    const d = (R() * 6) | 0, o = nb(x, y, z, d), n = o ? mat[i + o] : m, r = RSLOW[m << 8 | n];
    if (r && R() < RP[r] * (SLOW[m] === 1 ? 2 : 1)) {
      // Lake beds get a skin of mud and no more; otherwise every shore would dissolve.
      if (!(n === DIRT && m === WATER && (R() > .1 || this.near(x, y, z, 2, MUD)))) { this.react(i, i + o, r); return; }
    }
    if (SLOW[m] === 1 || life[i] >= 128) return;
    if (m === GRASS) {
      if (R() > .6) return; const ab = y < H - 1 ? mat[i + SY] : 0;
      if (ab && (PH[ab] === POWDER || PH[ab] === LIQUID || PH[ab] === SOLID && MATS[ab].a === 1 && MATS[ab].c !== 'Life') && ab !== SEED) { if (R() < .2) this.convert(i, DIRT); return; }
      for (let k = 0; k < 3; k++) { const X = x + this.randInt(3) - 1, Y = y + this.randInt(3) - 1, Z = z + this.randInt(3) - 1;
        if (!inb(X, Y, Z)) continue; const j = X + W * (Z + D * Y); if (mat[j] === DIRT && (Y === H - 1 || OPEN[mat[j + SY]])) this.setI(j, GRASS); }
      if (ab === 0 && y < H - 1 && (x * 73 ^ z * 151) % 47 === 0 && R() < .01) this.setI(i + SY, FLOWER); // fixed sites, so meadows stop filling
    } else if (m === SEED) {
      const yb = y - this.gravity; if (this.gravity < 0 || yb < 0 || !SOIL[mat[i - SY]]) return;
      let wet = 0; for (let k = 0; k < 24 && !wet; k++) wet = WET[this.get(x + this.randInt(11) - 5, y + this.randInt(7) - 4, z + this.randInt(11) - 5)] && 1;
      if (R() < (wet ? .5 : .025)) this.growTree(x, y, z);
    } else if (m === VINE) {
      if (life[i] >= 16 || R() > .2) return; const e = this.gravity > 0 && R() < .45 ? 5 : (R() * 6) | 0, q = nb(x, y, z, e); if (!q || mat[i + q]) return;
      const X = x + DX[e], Y = y + DY[e], Z = z + DZ[e]; let hold = 0, crowd = 0;
      for (let k = 0; k < 6; k++) { const w = nb(X, Y, Z, k); if (!w) continue; const a = mat[i + q + w]; if (a === VINE) crowd++; else if (a !== 0 && PH[a] <= POWDER) hold = 1; }
      life[i] += 3; if ((hold || e === 5) && crowd < 3) this.setI(i + q, VINE, undefined, Math.min(20, life[i]));
    } else if (m === MUSH) {
      if (life[i] >= 8 || R() > .06) return; const sy = this.surfaceY(x, z), damp = this.near(x, y, z, 3, WATER) || this.near(x, y, z, 3, MUD); if (sy <= y && this.night < .5 && !damp) return;
      const X = x + this.randInt(7) - 3, Z = z + this.randInt(7) - 3; for (let Y = y + 2; Y > y - 4; Y--) if (this.get(X, Y, Z) === 0 && Y > 0) {
        const u = this.get(X, Y - 1, Z); if (u === 0) continue; if (PH[u] <= POWDER && u !== MUSH && !this.near(X, Y, Z, 1, MUSH)) { life[i] += 3; this.set(X, Y, Z, MUSH, undefined, life[i]); } break;
      }
    } else if (m === CORAL) {
      if (life[i] >= 14 || R() > .1) return; const e = R() < .5 ? 4 : (R() * 4) | 0, q = nb(x, y, z, e); if (!q || (mat[i + q] !== WATER && mat[i + q] !== BRINE)) return;
      let crowd = 0; for (let k = 0; k < 6; k++) { const w = nb(x + DX[e], y + DY[e], z + DZ[e], k); if (w && mat[i + q + w] === CORAL) crowd++; }
      life[i]++; if (crowd < 2) this.setI(i + q, CORAL, undefined, life[i] + 1);
    } else if (m === CRYSTAL) {
      if (life[i] >= 8 || R() > .012) return; const e = (R() * 6) | 0, q = nb(x, y, z, e); if (!q || (mat[i + q] && !WET[mat[i + q]])) return;
      let crowd = 0; for (let k = 0; k < 6; k++) { const w = nb(x + DX[e], y + DY[e], z + DZ[e], k); if (w && mat[i + q + w] === CRYSTAL) crowd++; }
      life[i]++; if (crowd < 2) { this.setI(i + q, CRYSTAL, undefined, life[i] + 1); if (R() < .2) this.emitI('chime', i, .4); }
    } else if (m === SPONGE) {
      if (life[i] >= 60) return;
      for (let Y = Math.max(0, y - 2); Y <= Math.min(H - 1, y + 2); Y++) for (let Z = Math.max(0, z - 2); Z <= Math.min(D - 1, z + 2); Z++) for (let X = Math.max(0, x - 2); X <= Math.min(W - 1, x + 2); X++) {
        const j = X + W * (Z + D * Y); if (life[i] < 60 && (mat[j] === WATER || mat[j] === BRINE)) { life[i]++; this.setI(j, 0); }
      }
    } else if (m === FLESH) {
      if (R() > .22) return; const X = x + this.randInt(3) - 1, Y = y + this.randInt(3) - 1, Z = z + this.randInt(3) - 1; if (!inb(X, Y, Z)) return;
      const j = X + W * (Z + D * Y), n = mat[j], organic = n === GRASS || n === WOOD || n === LEAVES || n === FLOWER || n === VINE || n === MUSH || n === PLANKS || n === SEED || n === MID.honey;
      if (organic || ((n === DIRT || n === SAND || n === MUD) && R() < .25 && Y < H - 1 && OPEN[mat[j + SY]])) this.setI(j, FLESH);
    } else if (m === URAN) {
      let k = 0; for (let q = 0; q < 12; q++) if (this.get(x + this.randInt(5) - 2, y + this.randInt(5) - 2, z + this.randInt(5) - 2) === URAN) k++;
      const h = this.heat[i], cap = k >= 6 ? 255 : 60 + k * 9; if (h < cap) { this.heat[i] = Math.min(cap, h + 1 + (k >= 6 ? 16 : k >> 1)); this.mark(i); }
      if (h > 235 && k >= 6) { this.emitI('nuke', i, 18); this.explode(x, y, z, 18, { heat: 255 }); }
    } else if (m === TESLA) {
      if (R() > .5) return;
      for (let k = 0; k < 60; k++) {
        const X = x + this.randInt(19) - 9, Y = y + this.randInt(15) - 7, Z = z + this.randInt(19) - 9, a = this.get(X, Y, Z);
        if (!inb(X, Y, Z) || (T[a] !== T_COND && a !== WATER)) continue;
        const L = Math.max(Math.abs(X - x), Math.abs(Y - y), Math.abs(Z - z)); let clear = 1;
        for (let q = 1; q < L && clear; q++) { const v = this.get(Math.round(x + (X - x) * q / L), Math.round(y + (Y - y) * q / L), Math.round(z + (Z - z) * q / L)); if (!OPEN[v] && v !== TESLA && T[v] !== T_COND && v !== WATER) clear = 0; }
        if (!clear) continue;
        for (let q = 1; q < L; q++) { const qx = Math.round(x + (X - x) * q / L + (R() - .5)), qy = Math.round(y + (Y - y) * q / L + (R() - .5)), qz = Math.round(z + (Z - z) * q / L); if (this.get(qx, qy, qz) === 0) this.set(qx, qy, qz, SPARK); }
        this.charge(X + W * (Z + D * Y)); for (const f of this.onStrike) f(X, Y, Z, 2); return;
      }
      const e = (R() * 6) | 0, q = nb(x, y, z, e); if (q && mat[i + q] === 0) this.setI(i + q, SPARK);
    }
  }
  near(x, y, z, r, id) {
    for (let Y = Math.max(0, y - r); Y <= Math.min(H - 1, y + r); Y++) for (let Z = Math.max(0, z - r); Z <= Math.min(D - 1, z + r); Z++) for (let i = Math.max(0, x - r) + W * (Z + D * Y), e = Math.min(W - 1, x + r) + W * (Z + D * Y); i <= e; i++) if (this.mat[i] === id) return true;
    return false;
  }
  // Emitters and drains act every tick even while their chunk sleeps.
  specials() {
    const { spec, mat, life, inSpec } = this, t = this.tick, g = this.gravity;
    for (let s = 0; s < spec.length; s++) {
      const i = spec[s], m = mat[i]; if (!SPECIAL[m]) { inSpec[i] = 0; spec[s] = spec[spec.length - 1]; spec.pop(); s--; continue; }
      const tag = T[m], x = i % W, y = (i / SY) | 0, z = ((i / SZ) | 0) % D;
      if (tag === T_VOID) { for (let d = 0; d < 6; d++) { const o = nb(x, y, z, d); if (o && mat[i + o] && !ETERNAL[mat[i + o]]) this.setI(i + o, 0); } continue; }
      if (tag === T_FAN) { // lift the column above, topmost first
        let top = 1; while (top < 26 && y + top * g >= 0 && y + top * g < H && PH[mat[i + top * g * SY]] !== SOLID) top++;
        for (let k = top - 2; k > 0; k--) { const j = i + k * g * SY, a = mat[j]; if (!a || !LOOSE[a] && PH[a] !== FIRE) continue;
          if (mat[j + g * SY] === 0 && R() < 1.05 - k / 30) this.swap(j, j + g * SY); else { this.stamp[j] = t % 255 + 1; if (R() < .4) { const d = (R() * 4) | 0, o = nb(x, y + k * g, z, d); if (o && mat[j + o] === 0) this.swap(j, j + o); } } }
        continue;
      }
      if ((t + i) & 1) continue; let out = EMITS[m];
      if (tag === T_CLONE) {
        out = life[i];
        if (!out) { for (let d = 0; d < 6 && !out; d++) { const o = nb(x, y, z, d), a = o ? mat[i + o] : 0; if (a && !ETERNAL[a] && a !== SPARK) out = life[i] = a; } if (!out) continue; this.mark(i); this.emitI('chime', i, .6); }
        if ((t >> 1) & 1) continue;
      }
      if (out === FIRE_ && R() < .5) continue;
      const first = PH[out] === FIRE || PH[out] === GAS ? (g > 0 ? 4 : 5) : (g > 0 ? 5 : 4);
      for (let k = 0, r = (R() * 4) | 0; k < 6; k++) { const d = k === 0 ? first : k === 5 ? first ^ 1 : (r + k) & 3, o = nb(x, y, z, d); if (o && OPEN[mat[i + o]] && mat[i + o] !== out) { this.setI(i + o, out); break; } }
    }
  }
  // Queue a tree; it rises over the next second or two.
  growTree(x, y, z) {
    if (!inb(x, y, z)) return; if (this.get(x, y, z) === SEED) this.set(x, y, z, 0); if (this.grow.length > 160) return;
    const cells = [], put = (X, Y, Z, m) => { X = Math.round(X); Y = Math.round(Y); Z = Math.round(Z); if (inb(X, Y, Z)) cells.push(X + W * (Z + D * Y), m); }, kind = R();
    const blob = (X, Y, Z, r, sq = 1) => { const n = Math.ceil(r); for (let b = -n; b <= n; b++) for (let c = -n; c <= n; c++) for (let a = -n; a <= n; a++) if (a * a + c * c + b * b * sq <= r * r - R() * r * 1.1) put(X + a, Y + b, Z + c, LEAVES); };
    if (kind < .3) { // pine
      const h = 9 + this.randInt(8); for (let k = 0; k < h; k++) put(x, y + k, z, WOOD);
      for (let k = 2; k <= h + 1; k++) { const r = (h + 1.5 - k) / h * 3.6 * (k & 1 ? 1 : .62); const n = Math.ceil(r); for (let a = -n; a <= n; a++) for (let c = -n; c <= n; c++) if (a * a + c * c <= r * r && (a || c || k >= h)) put(x + a, y + k, z + c, LEAVES); }
    } else if (kind < .45) { // tall and slim
      const h = 10 + this.randInt(7); for (let k = 0; k < h; k++) put(x, y + k, z, WOOD); blob(x, y + h - 2, z, 2.6, .25);
    } else if (kind < .6) { // leaning
      const h = 8 + this.randInt(6), a = R() * 6.28; let X = x, Z = z; for (let k = 0; k < h; k++) { const b = k * k / h * .055; X = x + Math.cos(a) * b * 4; Z = z + Math.sin(a) * b * 4; put(X, y + k, Z, WOOD); put(X, y + Math.max(0, k - 1), Z, WOOD); }
      for (let q = 0; q < 6; q++) { const w = a + q * 1.047; for (let k = 1; k < 5; k++) put(X + Math.cos(w) * k, y + h - (k > 2 ? k - 2 : 0), Z + Math.sin(w) * k, LEAVES); }
    } else { // broad
      const big = R() < .2, h = big ? 11 + this.randInt(5) : 5 + this.randInt(5); for (let k = 0; k < h; k++) { put(x, y + k, z, WOOD); if (big) { put(x + 1, y + k, z, WOOD); put(x, y + k, z + 1, WOOD); put(x + 1, y + k, z + 1, WOOD); } }
      const br = big ? 5 : 2 + this.randInt(3); for (let q = 0; q < br; q++) { const w = R() * 6.28, L = big ? 4 : 2.4; for (let k = 1; k <= L; k++) put(x + Math.cos(w) * k, y + h - 3 + k * .7, z + Math.sin(w) * k, WOOD); blob(x + Math.cos(w) * L, y + h - 1 + R(), z + Math.sin(w) * L, big ? 3.2 : 2.2, 1.3); }
      blob(x, y + h, z, big ? 4 : 2.9, 1.2);
    }
    this.grow.push({ cells, at: 0 }); if (R() < .3) this.emit('birth', x, y, z, .5, { kind: 'tree' });
  }
  growTrees() {
    for (let g = this.grow.length - 1; g >= 0; g--) {
      const t = this.grow[g], n = Math.max(2, t.cells.length / 180 | 0) * 2;
      for (let k = 0; k < n && t.at < t.cells.length; k += 2) { const i = t.cells[t.at++], m = t.cells[t.at++], o = this.mat[i]; if (OPEN[o] || o === SEED || o === FLOWER || (o === LEAVES && m === WOOD)) this.setI(i, m); }
      if (t.at >= t.cells.length) { this.grow[g] = this.grow[this.grow.length - 1]; this.grow.pop(); }
    }
  }

  // ---------------------------------------------------------------- violence
  // Chained charges merge with others nearby, so a warehouse of TNT is a few huge blasts, not thousands.
  queueBlast(x, y, z, r, delay = 1) {
    for (const b of this.blasts) if (Math.abs(b.x - x) + Math.abs(b.y - y) + Math.abs(b.z - z) < 4 + b.r * .5) { b.r = Math.min(38, Math.cbrt(b.r ** 3 + r ** 3 * .35)); return; }
    if (this.blasts.length < 80) this.blasts.push({ x, y, z, r, at: this.tick + delay });
  }
  runBlasts() {
    let work = 0;
    for (let k = 0; k < this.blasts.length && work < 60000; k++) { const b = this.blasts[k]; if (b.at > this.tick) continue; this.blasts.splice(k--, 1); work += 4.2 * b.r ** 3; this.explode(b.x, b.y, b.z, b.r, {}); }
  }
  explode(x, y, z, r, opts = {}) {
    const { fire = true, launch = 1, ev = true, heat: hot = 190 } = opts, { mat, heat } = this, big = r * 1.35, room = MAXD - this.debris.n;
    const throwP = launch > 0 ? Math.min(.9, Math.max(120, Math.min(2200, room * .5)) / (1.6 * r ** 3 + 1)) : 0; let wet = 0;
    this.sphere(x, y, z, big, (X, Y, Z, d) => {
      const i = X + W * (Z + D * Y), m = mat[i]; if (m === 0) { if (fire && d < r * .75 && R() < .12) this.setI(i, FIRE_); else if (d < r * .9 && R() < .05) this.setI(i, SMOKE); return; }
      if (ETERNAL[m]) return;
      const s = 1 - d / r + (R() - .5) * .22, dd = d || 1;
      if (BLAST[m] > 0 && d < r * 1.1) { this.setI(i, 0); this.queueBlast(X, Y, Z, BLAST[m], 1 + this.randInt(4)); return; }
      const loose = PH[m] === POWDER || PH[m] === LIQUID;
      if (d > r) { // shock ring: shatter glass, strip leaves, kick up loose matter
        if ((m === GLASS || m === LEAVES || m === FLOWER) && R() < .4) { this.setI(i, RUBBLE[m] === m ? 0 : RUBBLE[m]); return; }
        if (loose && launch > 0 && R() < throwP * .5 && Y < H - 1 && OPEN[mat[i + SY]]) this.launch(X, Y, Z, (X - x) / dd * .5 * launch, (.5 + R() * .5) * launch, (Z - z) / dd * .5 * launch); return;
      }
      if (HARD[m] < s * 1.6 || (loose && s > 0)) {
        if (WET[m]) wet++;
        if (R() < throwP && this.debris.n < MAXD) {
          const v = (.35 + R() * .9) * launch * (.75 + r * .035), up = this.gravity * (.45 + R() * 1.15) * launch * (.7 + r * .03);
          if (PH[m] !== GAS && PH[m] !== FIRE) this.spawnDebris(RUBBLE[m], X + .5, Y + .5, Z + .5, (X - x) / dd * v + (R() - .5) * .3, (Y - y) / dd * v * .6 + up, (Z - z) / dd * v + (R() - .5) * .3, PH[m] === LIQUID ? heat[i] : Math.max(heat[i], (hot * s) | 0));
          this.setI(i, fire && R() < .3 ? FIRE_ : 0);
        } else { const q = R(); this.setI(i, WET[m] ? (q < .4 ? STEAM : 0) : fire && q < .16 ? FIRE_ : q < .3 ? SMOKE : 0); }
      } else { // survived: cracked and scorched
        if ((m === STONE || m === MID.brick || m === MID.marble) && s > .05 && R() < .35) this.setI(i, GRAVEL);
        if (!KEEP[m] && hot > 0) { heat[i] = Math.max(heat[i], Math.min(235, heat[i] + hot * (1.1 - d / r) * .6)); this.mark(i); }
        if (fire && FLAM[m] > 0 && R() < .5) this.igniteI(i);
      }
    });
    if (ev) { this.emit('explosion', x, y, z, r); if (wet > 30) this.emit('splash', x, y, z, Math.min(4, r / 5)); }
    if (r >= 3) this.falls.push({ x, y, z, r: r * 1.4 + 1, at: this.tick + 2 });
    for (const f of this.onBlast) f(x, y, z, r);
  }
  bolt(x, z) {
    x = clamp(Math.floor(x), 0, W - 1); z = clamp(Math.floor(z), 0, D - 1); this.lastBolt = this.tick; const y = Math.max(0, this.surfaceY(x, z)), hit = x + W * (z + D * y);
    const metal = T[this.mat[hit]] === T_COND;
    this.emit('lightning', x + .5, y + 1, z + .5, 1);
    if (!metal) this.explode(x, y + 1, z, 2.6, { ev: false, heat: 120 });
    this.sphere(x, y, z, 4, (X, Y, Z, d) => {
      const i = X + W * (Z + D * Y), m = this.mat[i];
      if (m === SAND && d < 3) this.setI(i, GLASS, 170); else if (T[m] === T_COND) this.charge(i, 100); else if (FLAM[m] > 0 && R() < .6) this.igniteI(i); else if (m === 0 && R() < .1) this.setI(i, SPARK);
      else if (m === CRYSTAL) this.emitI('chime', i, 1);
    });
    for (const f of this.onStrike) f(x, y, z, 4);
  }
  launch(x, y, z, vx, vy, vz) {
    x = Math.floor(x); y = Math.floor(y); z = Math.floor(z); if (!inb(x, y, z)) return false;
    const i = x + W * (z + D * y), m = this.mat[i]; if (m === 0 || ETERNAL[m] || PH[m] >= GAS || this.debris.n >= MAXD) return false;
    this.spawnDebris(m, x + .5, y + .5, z + .5, vx, vy, vz, this.heat[i]); this.setI(i, 0); return true;
  }
  spawnDebris(m, x, y, z, vx, vy, vz, heat = H0[m]) {
    const b = this.debris; if (!m) return false; if (b.n >= MAXD) { this.deposit(m, x, y, z, heat); return false; }
    const k = b.n++; b.x[k] = clamp(x, .01, W - .01); b.y[k] = y; b.z[k] = clamp(z, .01, D - .01); b.vx[k] = clamp(vx, -4, 4); b.vy[k] = clamp(vy, -4, 4); b.vz[k] = clamp(vz, -4, 4); b.mat[k] = m; b.heat[k] = heat; b.age[k] = 0; return true;
  }
  // Put a flying cell back into the grid at the first free cell against gravity.
  deposit(m, x, y, z, h) {
    x = clamp(Math.floor(x), 0, W - 1); z = clamp(Math.floor(z), 0, D - 1); y = clamp(Math.floor(y), 0, H - 1); const g = this.gravity;
    for (let s = 0; s < 9; s++) { const X = x + (s % 3 + 1) % 3 - 1, Z = z + (((s / 3) | 0) + 1) % 3 - 1; if (X < 0 || Z < 0 || X >= W || Z >= D) continue;
      const xx = s === 0 ? x : X, zz = s === 0 ? z : Z;
      for (let Y = y; Y >= 0 && Y < H; Y += g) { const i = xx + W * (zz + D * Y); if (OPEN[this.mat[i]]) { this.setI(i, m, h >= HI[m] || h <= LO[m] ? H0[m] : h); return true; } } }
    return false;
  }
  stepDebris() {
    const b = this.debris, mat = this.mat, G = -.034 * this.gravity;
    for (let k = b.n - 1; k >= 0; k--) {
      const m = b.mat[k]; b.vy[k] += G; let done = false; const age = ++b.age[k];
      if (this.windy) { b.vx[k] += this.windX * .01; b.vz[k] += this.windZ * .01; }
      if (T[m] === T_FW && (b.vy[k] * this.gravity < .12 || age > 70)) { this.burst(k); done = true; }
      const sp = Math.max(Math.abs(b.vx[k]), Math.abs(b.vy[k]), Math.abs(b.vz[k])), n = Math.ceil(sp) || 1, dx = b.vx[k] / n, dy = b.vy[k] / n, dz = b.vz[k] / n;
      for (let s = 0; s < n && !done; s++) {
        let x = b.x[k] + dx, y = b.y[k] + dy, z = b.z[k] + dz;
        if (x < 0 || x >= W) { b.vx[k] *= -.4; break; } if (z < 0 || z >= D) { b.vz[k] *= -.4; break; }
        const Y = Math.floor(y);
        if ((this.gravity > 0 ? Y < 0 : Y >= H) || age > 1200) { this.deposit(m, b.x[k], b.y[k], b.z[k], b.heat[k]); done = true; break; }
        if (Y >= 0 && Y < H) {
          const i = Math.floor(x) + W * (Math.floor(z) + D * Y), a = mat[i];
          if (!OPEN[a]) {
            const fast = Math.abs(b.vy[k]) + Math.abs(b.vx[k]) + Math.abs(b.vz[k]);
            if ((a === LEAVES || a === FLOWER || a === GLASS) && fast > .9) { this.setI(i, a === GLASS ? SAND : 0); b.vx[k] *= .6; b.vy[k] *= .6; b.vz[k] *= .6; break; }
            if (PH[a] === LIQUID && fast > 1 && R() < .1) this.emit('splash', x, y, z, .6);
            const falling = b.vy[k] * this.gravity <= 0, oy = Math.floor(b.y[k]);
            if (!falling || (oy === Y && fast > .5 && age < 400)) { // ceiling or wall: lose speed, carry on
              if (oy !== Y) b.vy[k] *= -.2; if (Math.floor(b.x[k]) !== Math.floor(x)) b.vx[k] *= -.3; if (Math.floor(b.z[k]) !== Math.floor(z)) b.vz[k] *= -.3;
              if (oy === Y && Math.floor(b.x[k]) === Math.floor(x) && Math.floor(b.z[k]) === Math.floor(z)) { this.deposit(m, x, y, z, b.heat[k]); done = true; }
              break;
            }
            this.deposit(m, b.x[k], b.y[k], b.z[k], b.heat[k]); done = true; break;
          }
        }
        b.x[k] = x; b.y[k] = y; b.z[k] = z;
      }
      if (done) { const l = --b.n; if (k !== l) for (const f of ['x', 'y', 'z', 'vx', 'vy', 'vz', 'mat', 'heat', 'age']) b[f][k] = b[f][l]; }
    }
  }
  burst(k) {
    const b = this.debris, h = R() * 6, c = f => clamp(Math.abs((h + f) % 6 - 3) - 1, 0, 1) * .8 + .2;
    this.emit('firework', b.x[k], b.y[k], b.z[k], 1 + R(), { color: [c(0), c(4), c(2)] });
    for (let q = 0; q < 10; q++) this.set(b.x[k] + (R() - .5) * 7, b.y[k] + (R() - .5) * 7, b.z[k] + (R() - .5) * 7, SPARK, undefined, undefined);
  }
  // After a blast, solid islands near it that rest on nothing come down.
  collapse() {
    for (let k = this.falls.length - 1; k >= 0; k--) if (this.falls[k].at <= this.tick) {
      const f = this.falls[k]; this.falls.splice(k, 1); this.dropIslands(f.x, f.y, f.z, f.r); break; // one a tick
    }
  }
  dropIslands(cx, cy, cz, r) {
    const { mat, seen } = this, g = this.gravity, touched = []; let budget = 24000, dropped = 0;
    const flood = s => {
      const q = [s]; seen[s] = 1; let held = false;
      for (let a = 0; a < q.length && !held; a++) {
        const i = q[a], x = i % W, y = (i / SY) | 0, z = ((i / SZ) | 0) % D; budget--; if (ETERNAL[mat[i]] || q.length > 6000 || budget < 0) held = true;
        for (let d = 0; d < 6 && !held; d++) {
          const o = nb(x, y, z, d); if (!o) { if (d === (g > 0 ? 5 : 4)) held = true; continue; }
          const j = i + o, n = mat[j]; if (PH[n] === SOLID) { if (seen[j] === 2) held = true; else if (!seen[j]) { seen[j] = 1; q.push(j); } }
          else if (d === (g > 0 ? 5 : 4) && (PH[n] === POWDER || PH[n] === LIQUID)) held = true;
        }
      }
      for (const i of q) { touched.push(i); seen[i] = 2; }
      if (held) return;
      for (const i of q) { const x = i % W, y = (i / SY) | 0, z = ((i / SZ) | 0) % D; if (this.launch(x, y, z, (R() - .5) * .06, 0, (R() - .5) * .06)) dropped++; }
    };
    this.sphere(cx, cy, cz, r, (x, y, z) => { const i = x + W * (z + D * y); if (budget > 0 && PH[mat[i]] === SOLID && !seen[i]) flood(i); });
    for (const i of touched) seen[i] = 0;
    if (dropped > 25) this.emit('collapse', cx, cy, cz, Math.min(5, dropped / 200 + .5));
  }

  // ---------------------------------------------------------------- whole world
  reset() { this.spec.length = 0; this.inSpec.fill(0); this.grow.length = 0; this.blasts.length = 0; this.falls.length = 0; this.stamp.fill(0); this.rows.fill(0); this.warm.fill(0); this.occNext.fill(0); this.chunkDirty.fill(1); this.tally.fill(0); this.debris.n = 0; }
  recount() { const c = this.counts, mat = this.mat; c.fill(0); for (let i = 0; i < N; i++) { const m = mat[i]; c[m]++; if (SPECIAL[m] && !this.inSpec[i]) { this.inSpec[i] = 1; this.spec.push(i); } } }
  clear() { this.reset(); this.mat.fill(0); this.heat.fill(AMBIENT); this.life.fill(0); this.chunkActive.fill(0); this.occ.fill(0); this.events.length = 0; this.counts.fill(0); this.counts[0] = N; }
  snapshot() {
    const b = this.debris, n = b.n, d = {}; for (const f of ['x', 'y', 'z', 'vx', 'vy', 'vz', 'mat', 'heat', 'age']) d[f] = b[f].slice(0, n);
    return { mat: this.mat.slice(), heat: this.heat.slice(), life: this.life.slice(), n, d };
  }
  restore(s) {
    this.reset(); this.mat.set(s.mat); this.heat.set(s.heat); this.life.set(s.life); this.occ.fill(1); this.chunkActive.fill(1);
    this.debris.n = s.n; for (const f in s.d) this.debris[f].set(s.d[f]); this.recount();
  }
  writeBoxes(arr, o) {
    const b = this.debris;
    for (let k = 0; k < b.n && o + BOX <= arr.length; k++) {
      const m = MATS[b.mat[k]], c = k & 1 ? m.col : m.col2, hot = Math.max(0, (b.heat[k] - 130) / 125), s = m.p === 'solid' ? .95 : .75;
      arr[o] = b.x[k]; arr[o + 1] = b.y[k]; arr[o + 2] = b.z[k]; arr[o + 3] = arr[o + 4] = arr[o + 5] = s; arr[o + 6] = b.age[k] * .11 + b.mat[k];
      arr[o + 7] = c[0] / 255 + (1 - c[0] / 255) * hot; arr[o + 8] = c[1] / 255 * (1 - hot * .4) + hot * .2; arr[o + 9] = c[2] / 255 * (1 - hot * .7); arr[o + 10] = m.e + hot * 1.6; arr[o + 11] = 1; o += BOX;
    }
    return o;
  }
}
