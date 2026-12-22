// Divine powers. Lasting effects are generators ("jobs") run a slice at a time from update():
//   yield 0 -> a safe pause point: continue now if the tick still has budget
//   yield n -> sleep until n ticks from now
import { W, H, D, SX, SY, SZ, BOX, AMBIENT, idx, inb } from './constants.js';
import { MATS, MID as m } from './materials.js';

const TAU = Math.PI * 2, BUDGET = 3.2; // ms per tick shared by all jobs
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const hyp = Math.hypot, R = Math.random, ri = n => (R() * n) | 0;
const SOLID = 1, POWDER = 2, LIQUID = 3, GAS = 4, FIRE = 5;
const PH = new Uint8Array(256), HARD = new Float32Array(256).fill(1), TERR = new Uint8Array(256), FOL = new Uint8Array(256), RUB = new Uint8Array(256), ITEM = new Uint8Array(256);
for (const q of MATS) {
  PH[q.id] = { empty: 0, solid: SOLID, powder: POWDER, liquid: LIQUID, gas: GAS, fire: FIRE }[q.p];
  HARD[q.id] = q.hard; if (q.hard >= 1) ITEM[q.id] = 1;
}
for (const k of ['sand', 'dirt', 'gravel', 'clay', 'ash', 'salt', 'coal', 'stone', 'basalt', 'obsidian', 'grass', 'mud', 'ice', 'flesh', 'crystal']) TERR[m[k]] = 1;
for (const k of ['leaves', 'vine', 'flower', 'mushroom', 'coral', 'seed']) FOL[m[k]] = 1;
for (const [a, b] of [['stone', 'gravel'], ['brick', 'gravel'], ['marble', 'gravel'], ['basalt', 'gravel'], ['obsidian', 'gravel'], ['glass', 'sand'], ['ice', 'snow'], ['grass', 'dirt'], ['crystal', 'fairydust'], ['lightstone', 'gravel'], ['iron', 'rust'], ['gold', 'golddust']]) RUB[m[a]] = m[b];
const open = id => id === 0 || PH[id] >= GAS;
const NOLIFE = { grab: () => [], moveGrabbed() {}, release() {}, impulse() {}, heal() {} };

export class Powers {
  constructor(world, life) {
    this.w = world; this.life = life || NOLIFE;
    for (const k in NOLIFE) if (typeof this.life[k] !== 'function') { const real = this.life; this.life = new Proxy(real, { get: (t, p) => typeof t[p] === 'function' ? t[p].bind(t) : p in t ? t[p] : NOLIFE[p] }); break; }
    this.acc = new Float32Array(W * D); // fractional column movement for raise and lower
    this.reset();
  }
  reset() { this.jobs = []; this.held = {}; this.rows = new Set(); this.bodies = new Set(); this.holes = new Set(); this.partings = []; this.turn = 0; this.pausedAt = 0; this.acc.fill(0); }
  clear() { this.reset(); this.w.barrier = null; }
  get state() { return [...this.rows]; }

  // ---- input ----
  clean(p) {
    return { ...p, x: clamp(Math.round(p.x) || 0, 0, W - 1), y: clamp(Math.round(p.y) || 0, 0, H - 1), z: clamp(Math.round(p.z) || 0, 0, D - 1), r: clamp(p.r || 1, 1, 60), s: clamp(p.s || 1, .2, 3), dx: p.dx || 0, dy: p.dy ?? -1, dz: p.dz || 0 };
  }
  down(id, p) {
    p = this.clean(p);
    if (this['hold_' + id]) { if (this.held[id]) this.up(id, p); const h = this.held[id] = { p, n: 0 }; this['start_' + id]?.(h); }
    else if (this['job_' + id] && this.jobs.length < 90) {
      const row = { type: id, x: p.x, y: p.y, z: p.z, r: p.r, power: p.s, t: 0 };
      this.run(this['job_' + id](p, row), row);
    }
  }
  move(id, p) { const h = this.held[id]; if (!h) return; const q = this.clean(p); if (p.hit === false) { q.x = h.p.x; q.y = h.p.y; q.z = h.p.z; q.miss = true; } h.p = q; }
  up(id, p) { const h = this.held[id]; if (!h) return; this.move(id, p); this['end_' + id]?.(h); if (h.row) this.rows.delete(h.row); delete this.held[id]; }
  run(gen, row) { this.jobs.push({ gen, row, wait: 0 }); }

  // ---- per tick ----
  holds() { for (const id in this.held) { const h = this.held[id]; h.n++; this['hold_' + id](h, h.p); } }
  update() {
    this.holds();
    const jobs = this.jobs, n = jobs.length; if (!n) return;
    const end = performance.now() + BUDGET; let dead = false;
    this.turn++;
    for (let k = 0; k < n; k++) {
      const j = jobs[(k + this.turn) % n];
      if (j.wait > 0) { j.wait--; continue; }
      for (;;) {
        const s = j.gen.next();
        if (jobs !== this.jobs) return;
        if (s.done) { j.dead = dead = true; if (j.row) this.rows.delete(j.row); break; }
        if (s.value > 0) { j.wait = s.value - 1; break; }
        if (performance.now() > end) break;
      }
    }
    if (dead) this.jobs = this.jobs.filter(j => !j.dead);
  }
  // Time is stopped but the god is not: held powers keep working at 60 Hz.
  updatePaused() { const t = performance.now(); if (t - this.pausedAt < 16) return; this.pausedAt = t; this.holds(); }

  // ---- helpers ----
  terrY(x, z) { let y = this.w.surfaceY(x, z); const a = this.w.mat; for (let i = idx(x, y, z); y >= 0; y--, i -= SY) if (TERR[a[i]]) return y; return -1; }
  // Highest thing that bears weight: skips liquids and foliage.
  floorY(x, z) { let y = this.w.surfaceY(x, z); const a = this.w.mat; for (let i = idx(x, y, z); y >= 0; y--, i -= SY) { const q = a[i]; if ((PH[q] === SOLID || PH[q] === POWDER) && !FOL[q]) return y; } return 0; }
  air(x, y, z, id, heat, life) { if (inb(x, y, z) && open(this.w.mat[idx(x, y, z)])) { this.w.set(x, y, z, id, heat, life); return true; } return false; }
  toss(id, x, y, z, vx, vy, vz, heat = MATS[id].h0) { if (x < 0 || z < 0 || x >= W || z >= D || y < 0) return; this.w.spawnDebris(id, x, Math.min(y, H - 1.5), z, vx, vy, vz, heat); }
  disc(cx, cz, r, fn) {
    const r2 = r * r, a = Math.ceil(r);
    for (let z = Math.max(0, cz - a); z <= Math.min(D - 1, cz + a); z++) for (let x = Math.max(0, cx - a); x <= Math.min(W - 1, cx + a); x++) { const d2 = (x - cx) ** 2 + (z - cz) ** 2; if (d2 <= r2) fn(x, z, Math.sqrt(d2)); }
  }
  spot(cx, cz, r, fn) { const a = R() * TAU, d = Math.sqrt(R()) * r, x = Math.round(cx + Math.cos(a) * d), z = Math.round(cz + Math.sin(a) * d); if (x >= 0 && z >= 0 && x < W && z < D) fn(x, z, d); }
  copy(to, from) { const w = this.w; w.setI(to, w.mat[from], w.heat[from], w.life[from]); }
  // Move one column by a cell. The change happens a few cells down, so grass, trees, huts and water ride along.
  liftCol(x, z) {
    const w = this.w, a = w.mat, t = w.surfaceY(x, z); if (t >= H - 6) return false;
    let g = this.terrY(x, z); if (g < 1) { g = 1; for (let y = t; y >= 1; y--) this.copy(idx(x, y + 1, z), idx(x, y, z)); w.set(x, 1, z, m.stone); return true; }
    for (let k = 0; k < 3 && g > 1 && TERR[a[idx(x, g - 1, z)]]; k++) g--;
    for (let y = t, i = idx(x, t, z); y >= g; y--, i -= SY) this.copy(i + SY, i);
    return true;
  }
  sinkCol(x, z) {
    const w = this.w, a = w.mat, t = w.surfaceY(x, z); let g = this.terrY(x, z); if (g < 2) return false;
    for (let k = 0; k < 3 && g > 1 && TERR[a[idx(x, g - 1, z)]]; k++) g--;
    let i = idx(x, g, z); for (let y = g; y < t; y++, i += SY) this.copy(i, i + SY);
    w.setI(i, 0); return true;
  }
  blast(x, y, z, r) { for (const f of this.w.onBlast || []) f(x, y, z, r); }
  hdir(p) { const l = hyp(p.dx, p.dz); if (l > .02) return [p.dx / l, p.dz / l]; const a = R() * TAU; return [Math.cos(a), Math.sin(a)]; }

  // ---- hand of god ----
  start_hand(h) {
    const w = this.w, { x, y, z } = h.p, r = Math.min(h.p.r, 16), cells = [];
    w.sphere(x, y, z, r, (X, Y, Z, d) => { if (Y < 1 || Y < y - r * .6) return; const id = w.mat[idx(X, Y, Z)]; if (id && id !== m.bedrock && PH[id] < GAS) cells.push([d, X, Y, Z]); });
    if (cells.length > 3000) { cells.sort((a, b) => a[0] - b[0]); cells.length = 3000; }
    const n = h.cnt = cells.length; h.ox = new Float32Array(n); h.oy = new Float32Array(n); h.oz = new Float32Array(n); h.mat = new Uint8Array(n); h.heat = new Uint8Array(n);
    for (let k = 0; k < n; k++) {
      const [, X, Y, Z] = cells[k], i = idx(X, Y, Z); h.ox[k] = X - x; h.oy[k] = Y - y; h.oz[k] = Z - z; h.mat[k] = w.mat[i]; h.heat[k] = w.heat[i];
    }
    for (const c of cells) w.set(c[1], c[2], c[3], 0);
    h.x = x + .5; h.y = y + .5; h.z = z + .5; h.vx = h.vy = h.vz = 0; h.spin = 0; h.r = r;
    h.grab = this.life.grab(x, y, z, r + 1);
    h.row = { type: 'hand', x: h.x, y: h.y, z: h.z, r, power: h.p.s, t: 0 }; this.rows.add(h.row);
    w.emit('whoosh', x, y, z, .6);
  }
  hold_hand(h, p) {
    let tx = p.x + .5, tz = p.z + .5, ty = p.y + h.r + 4;
    if (p.miss && p.dy < -.02 && p.oy !== undefined) { const k = (h.y - p.oy) / p.dy; if (k > 0) { tx = clamp(p.ox + p.dx * k, 0, W); tz = clamp(p.oz + p.dz * k, 0, D); ty = h.y; } }
    ty = Math.min(ty, H - 3);
    const k = .16, dx = (tx - h.x) * k, dy = (ty - h.y) * k, dz = (tz - h.z) * k;
    h.x += dx; h.y += dy; h.z += dz;
    h.vx += (dx - h.vx) * .3; h.vy += (dy - h.vy) * .3; h.vz += (dz - h.vz) * .3;
    h.spin += .012 + hyp(h.vx, h.vz) * .03;
    this.life.moveGrabbed(h.grab, h.x, h.y, h.z);
    const q = h.row; q.x = h.x; q.y = h.y; q.z = h.z; q.t = Math.min(1, h.n / 30);
  }
  handPos(h, k, out) {
    const c = Math.cos(h.spin), s = Math.sin(h.spin), g = Math.min(1, h.n / 20), sq = 1 - .18 * g, bob = Math.sin(h.n * .07 + k * 1.7) * .22 * g;
    out[0] = h.x + (h.ox[k] * c - h.oz[k] * s) * sq; out[1] = h.y + h.oy[k] * sq + bob; out[2] = h.z + (h.ox[k] * s + h.oz[k] * c) * sq;
  }
  end_hand(h) {
    const w = this.w, still = hyp(h.vx, h.vy, h.vz) < .12, f = still ? 0 : 1.5 * Math.sqrt(h.p.s), o = [0, 0, 0];
    const cap = 2.6, vx = clamp(h.vx * f, -cap, cap), vy = clamp(h.vy * f, -cap, cap) + (still ? 0 : .25), vz = clamp(h.vz * f, -cap, cap), j = still ? .02 : .12;
    for (let k = 0; k < h.cnt; k++) {
      this.handPos(h, k, o);
      this.toss(h.mat[k], clamp(o[0], .5, W - .5), clamp(o[1], 1, H - 1.5), clamp(o[2], .5, D - .5), vx + (R() - .5) * j, vy + (R() - .5) * j, vz + (R() - .5) * j, h.heat[k]);
    }
    this.life.release(h.grab, vx, vy, vz);
    w.emit('whoosh', h.x, h.y, h.z, still ? .3 : 1);
  }

  // ---- divine wind ----
  start_push(h) { h.row = { type: 'wind', x: h.p.x, y: h.p.y, z: h.p.z, r: h.p.r, power: h.p.s, t: 0, dx: 0, dz: 0 }; this.rows.add(h.row); }
  hold_push(h, p) {
    const w = this.w, a = w.mat, [dx, dz] = this.hdir(p), r = Math.min(p.r, 30), len = r * 2.2, v = .45 + .55 * p.s;
    Object.assign(h.row, { x: p.x, y: p.y, z: p.z, r, dx, dz, t: Math.min(1, h.n / 30) });
    let left = 90;
    for (let k = 0; k < 900 && left > 0; k++) {
      const f = Math.sqrt(R()), l = f * len - r * .4, half = r * (.35 + .5 * f), s = (R() * 2 - 1) * half;
      const x = Math.round(p.x + dx * l - dz * s), z = Math.round(p.z + dz * l + dx * s), y = Math.round(p.y + (R() * 1.6 - .5) * half);
      if (!inb(x, y, z) || y < 1) continue;
      const i = idx(x, y, z), id = a[i]; if (!id) continue;
      const ph = PH[id], fall = 1 - f * .5;
      if (ph >= GAS) { for (let q = 4; q > 0; q--) { const X = Math.round(x + dx * q), Z = Math.round(z + dz * q); if (inb(X, y, Z) && !a[idx(X, y, Z)]) { w.set(X, y, Z, id, w.heat[i], w.life[i]); w.setI(i, 0); break; } } continue; }
      if (ph === SOLID && !FOL[id] && !(HARD[id] < .3 && !TERR[id] && p.s > 1.4)) continue;
      if (y < H - 1 && !open(a[i + SY]) && !FOL[a[i + SY]] && R() > .06) continue; // only what is exposed
      w.launch(x, y, z, dx * v * fall + (R() - .5) * .25, .2 + R() * .35 * v, dz * v * fall + (R() - .5) * .25); left--;
    }
    this.life.impulse(p.x + dx * r * .6, p.y, p.z + dz * r * .6, r * 1.3, dx * v * .25, .07, dz * v * .25);
    if (h.n % 24 === 1) w.emit('whoosh', p.x, p.y, p.z, p.s);
  }

  // ---- raise and lower ----
  hold_raise(h, p) { this.mould(h, p, 1); }
  hold_lower(h, p) { this.mould(h, p, -1); }
  mould(h, p, sign) {
    const r = Math.min(p.r, 30), rate = .3 * p.s * Math.min(1, h.n / 10), acc = this.acc;
    this.disc(p.x, p.z, r, (x, z, d) => {
      const f = 1 - (d / r) ** 2, k = x + W * z; acc[k] += sign * f * f * rate;
      if (acc[k] >= 1) { acc[k] -= 1; this.liftCol(x, z); } else if (acc[k] <= -1) { acc[k] += 1; this.sinkCol(x, z); }
    });
    if (sign > 0 && h.n % 6 === 0) this.life.impulse(p.x, p.y, p.z, r, 0, .12, 0);
    if (h.n % 40 === 1) this.w.emit('rumble', p.x, p.y, p.z, .35 * p.s, { dur: .8 });
  }

  // ---- midas ----
  hold_midas(h, p) {
    const w = this.w, a = w.mat, r = Math.min(p.r, 18);
    if (h.q) h.g = Math.max(1, h.g - hyp(p.x - h.q.x, p.y - h.q.y, p.z - h.q.z) * .5); else h.g = 1;
    h.q = p; h.g = Math.min(r, h.g + .12 * p.s + .05);
    let done = 0; const g = h.g, chance = .1 + .1 * p.s;
    const gild = (x, y, z) => {
      const i = idx(x, y, z), id = a[i], ph = PH[id]; if (ph === LIQUID ? R() > .12 : ph !== SOLID && ph !== POWDER) return; if (id === m.gold || id === m.golddust || ITEM[id]) return;
      w.setI(i, ph === SOLID ? m.gold : m.golddust, AMBIENT); done++;
    };
    if (g < 9) w.sphere(p.x, p.y, p.z, g, (x, y, z, d) => { if (R() < chance * (1.3 - d / (g + .01))) gild(x, y, z); });
    else for (let k = 0; k < 1500; k++) { const x = (R() * 2 - 1) * g, y = (R() * 2 - 1) * g, z = (R() * 2 - 1) * g; if (x * x + y * y + z * z < g * g && inb(p.x + (x | 0), p.y + (y | 0), p.z + (z | 0))) gild(p.x + (x | 0), p.y + (y | 0), p.z + (z | 0)); }
    if (done && h.n % 9 === 1) w.emit('chime', p.x, p.y, p.z, .6);
    if (done && R() < .3) this.toss(m.golddust, p.x, Math.min(H - 2, p.y + 2), p.z, (R() - .5) * .3, .35, (R() - .5) * .3);
  }

  // ---- hellfire ----
  start_firebreath(h) { h.x = h.p.x; h.z = h.p.z; h.row = { type: 'beam', x: h.x, y: h.p.y, z: h.z, r: h.p.r, power: h.p.s, t: 0 }; this.rows.add(h.row); this.w.emit('whoosh', h.p.x, h.p.y, h.p.z, 1.5); }
  hold_firebreath(h, p) {
    const w = this.w, a = w.mat, r = Math.min(p.r, 12); h.x += (p.x - h.x) * .3; h.z += (p.z - h.z) * .3;
    const cx = Math.round(h.x), cz = Math.round(h.z); let low = H;
    this.disc(cx, cz, r + .3, (x, z, d) => {
      const y0 = w.surfaceY(x, z); if (d < 1.5) low = Math.min(low, y0);
      const f = 1 - d / (r + 1); let i = idx(x, y0, z);
      for (let k = 0; k < 4 && y0 - k > 0; k++, i -= SY) {
        const id = a[i]; if (id === m.bedrock) break; if (open(id)) continue;
        w.addHeat(x, y0 - k, z, 30 * p.s);
        const q = R() / p.s;
        if (id === m.water || id === m.saltwater || id === m.ice || id === m.snow || id === m.holywater) { if (q < .5) w.setI(i, k ? m.steam : 0); }
        else if (MATS[id].blast || MATS[id].flam > .01) { if (q < .4) w.setI(i, m.fire); }
        else if (id === m.lava) { if (k === 0 && q < .28 * f) w.setI(i, R() < .25 ? m.fire : 0); }
        else if (q < .3 * f * (1.15 - Math.min(1, HARD[id]))) w.setI(i, id === m.sand || id === m.glass ? m.moltenglass : id === m.iron ? m.molteniron : id === m.gold ? m.moltengold : m.lava);
      }
      if (y0 < H - 2 && R() < .12 && !a[idx(x, y0 + 1, z)]) w.set(x, y0 + 1, z, R() < .15 ? m.plasma : m.fire);
    });
    if (low === H) low = p.y;
    if (h.n % 2 === 0) { const t = R() * TAU, v = .2 + R() * .5; this.toss(m.lava, cx + .5, low + 2, cz + .5, Math.cos(t) * v, .5 + R() * .7, Math.sin(t) * v); }
    if (h.n % 5 === 0) { this.life.impulse(cx, low, cz, r + 3, 0, .25, 0); w.emit('sizzle', cx, low, cz, 1); }
    if (h.n % 45 === 0) w.explode(cx, low, cz, 2 + r * .4, { ev: false });
    Object.assign(h.row, { x: h.x + .5, y: low, z: h.z + .5, r, power: p.s, t: Math.min(1, h.n / 20) });
  }

  // ---- bloom ----
  hold_bloom(h, p) {
    const w = this.w, a = w.mat, r = Math.min(p.r, 30), n = Math.min(160, 6 + r * r * .16 * p.s);
    for (let k = 0; k < n; k++) this.spot(p.x, p.z, Math.min(r, 2 + h.n * .3), (x, z) => this.green(x, z, .05));
    if (h.n % 8 === 1 && this.jobs.length < 60) this.spot(p.x, p.z, r * .9, (x, z) => { const y = this.floorY(x, z), id = a[idx(x, y, z)]; if (id === m.grass || id === m.dirt) this.plant(x, y, z, r); });
    if (h.n % 5 === 0) this.spot(p.x, p.z, r, (x, z) => { const y = this.floorY(x, z); this.air(x, Math.min(H - 2, y + 6), z, R() < .7 ? m.fairydust : m.seed); });
    if (h.n % 30 === 1) w.emit('chime', p.x, p.y, p.z, .5);
  }
  green(x, z, flower) {
    const w = this.w, a = w.mat, y = this.floorY(x, z), i = idx(x, y, z), id = a[i], up = y < H - 1 ? a[i + SY] : m.stone;
    if (PH[up] === LIQUID) { if (R() < .02 && (up === m.water || up === m.saltwater)) w.set(x, y + 1, z, m.coral); else if (id === m.mud) w.setI(i, m.dirt); return; }
    if (id === m.dirt || id === m.ash || id === m.flesh || id === m.mud || id === m.clay) w.setI(i, m.grass);
    else if (id === m.sand || id === m.gravel || id === m.snow || ((id === m.stone || id === m.basalt) && R() < .4)) w.setI(i, m.dirt, AMBIENT);
    else if (id === m.grass && open(up) && R() < flower) w.set(x, y + 1, z, R() < .92 ? m.flower : m.mushroom);
    if (PH[up] === FIRE) w.set(x, y + 1, z, 0);
  }
  plant(x, y, z, r) {
    const a = this.w.mat;
    for (let Z = Math.max(0, z - 4); Z <= Math.min(D - 1, z + 4); Z++) for (let X = Math.max(0, x - 4); X <= Math.min(W - 1, x + 4); X++) for (let k = 1; k < 6; k += 2) if (y + k < H && (a[idx(X, y + k, Z)] === m.wood || a[idx(X, y + k, Z)] === m.planks)) return false;
    this.run(this.tree(x, y, z, 4 + ri(4) + Math.min(4, r * .2 | 0))); return true;
  }
  *tree(x, y, z, h) {
    const w = this.w; h = Math.min(h, H - 6 - y); if (h < 3) return;
    for (let k = 1; k <= h; k++) { const id = w.mat[idx(x, y + k, z)]; if (!open(id) && !FOL[id]) return; w.set(x, y + k, z, m.wood); yield 3; }
    const cr = 1.8 + h * .16;
    for (let g = 1; g <= cr + .5; g += .7) { w.sphere(x, y + h, z, g, (X, Y, Z, d) => { if (d < cr && Y > y + 1 && R() < .85) this.air(X, Y, Z, m.leaves); }); yield 4; }
  }

  // ---- lightning ----
  *job_lightning(p) {
    const w = this.w, y = Math.max(1, w.surfaceY(p.x, p.z)), r = clamp(1.5 + p.r * .45 * p.s, 2, 9);
    w.bolt(p.x, p.z); w.explode(p.x, y, p.z, r, { heat: 200, launch: 1.3, ev: false });
    this.life.impulse(p.x, y, p.z, r * 2.5, 0, .5, 0);
    for (let k = 0; k < 14 * p.s; k++) { const a = R() * TAU, v = .3 + R() * .6; this.toss(m.spark, p.x + .5, y + 2, p.z + .5, Math.cos(a) * v, .4 + R() * .7, Math.sin(a) * v); }
    // Stronger gods get forks.
    for (let k = 0; k < Math.round(p.s * 2 - 1); k++) { yield 4 + ri(7); this.spot(p.x, p.z, p.r * 2 + 3, (x, z) => w.bolt(x, z)); }
  }

  // ---- meteors ----
  *fall(b, land) { // b: x,y,z,vx,vy,vz,g,br  A burning rock that flies until it meets something.
    const w = this.w, a = w.mat, n = Math.max(1, Math.ceil(hyp(b.vx, b.vy, b.vz)));
    b.cells = []; const q = Math.ceil(b.br); for (let y = -q; y <= q; y++) for (let z = -q; z <= q; z++) for (let x = -q; x <= q; x++) { const d = hyp(x, y, z); if (d <= b.br && d > b.br - 1.3) b.cells.push(x, y, z, R()); }
    b.spin = 0; this.bodies.add(b);
    const row = { type: 'meteor', x: b.x, y: b.y, z: b.z, r: b.br, power: b.s || 1, t: 0 }; this.rows.add(row);
    try {
      for (let t = 0; t < 400; t++) {
        for (let k = 0; k < n; k++) {
          b.x += b.vx / n; b.y += b.vy / n; b.z += b.vz / n;
          const X = b.x | 0, Y = b.y | 0, Z = b.z | 0;
          if (b.y <= 1) { land(clamp(X, 0, W - 1), 1, clamp(Z, 0, D - 1)); return; }
          if (inb(X, Y, Z) && !open(a[idx(X, Y, Z)])) { land(X, Y, Z); return; }
        }
        b.vy -= b.g || 0; b.spin += .11; row.x = b.x; row.y = b.y; row.z = b.z; row.t = Math.min(1, t / 90);
        for (let k = 0; k < 2 + b.br * 2.5; k++) { const j = b.br * 1.2, u = R(); this.air(Math.round(b.x - b.vx * u + (R() - .5) * j), Math.round(b.y - b.vy * u + (R() - .5) * j), Math.round(b.z - b.vz * u + (R() - .5) * j), R() < .4 ? m.fire : m.smoke); }
        if (b.x < -90 || b.z < -90 || b.x > W + 90 || b.z > D + 90) return;
        yield 1;
      }
    } finally { this.bodies.delete(b); this.rows.delete(row); }
  }
  hurl(x, y, z, r, s, ang, delay = 0) {
    const far = 58 + R() * 14, T = 62, sy = H + 6, w = this.w; r = clamp(r * (.7 + .3 * s), 2, 17);
    const b = { x: x + Math.cos(ang) * far, y: sy, z: z + Math.sin(ang) * far, g: 0, br: clamp(r * .42, 1, 6), s };
    b.vx = (x - b.x) / T; b.vy = (y - sy) / T; b.vz = (z - b.z) / T;
    const self = this;
    this.run((function* () {
      if (delay) yield delay; w.emit('meteor', b.x, b.y, b.z, r / 7, { r: b.br, vx: b.vx, vy: b.vy, vz: b.vz });
      let hit = null; yield* self.fall(b, (...q) => { hit = q; }); if (!hit) return;
      const [X, Y, Z] = hit; w.emit('impact', X, Y, Z, r / 7);
      w.explode(X, Y, Z, r, { heat: 235, launch: 1.4 }); self.life.impulse(X, Y, Z, r * 2.5, 0, .5, 0); yield 2;
      // Molten core and rubble in the crater, burning fragments around it.
      const n = r * r * .7;
      for (let k = 0; k < n; k++) self.spot(X, Z, r * .55, (x2, z2, d) => { const q = w.surfaceY(x2, z2) + 1; if (q < H - 1) w.set(x2, q, z2, d < r * .4 ? m.lava : R() < .6 ? m.gravel : m.basalt); });
      for (let k = 0; k < r * 3; k++) { const t = R() * TAU, v = .3 + R() * .7; self.toss(R() < .5 ? m.lava : m.gravel, X + .5, Y + 3, Z + .5, Math.cos(t) * v, .5 + R(), Math.sin(t) * v, 235); }
    })());
  }
  *job_meteor(p) { const [dx, dz] = this.hdir(p); this.hurl(p.x, p.y, p.z, p.r, p.s, Math.atan2(dz, dx) + (R() - .5) * 1.1); }
  *job_meteorshower(p) {
    const [dx, dz] = this.hdir(p), a = Math.atan2(dz, dx) + (R() - .5), n = Math.round(clamp(25 * p.s, 10, 45)), R0 = Math.min(p.r * 1.5, 70);
    for (let k = 0; k < n; k++) { this.spot(p.x, p.z, R0, (x, z) => this.hurl(x, Math.max(1, this.w.surfaceY(x, z)), z, 2.5 + R() * R() * 5, p.s, a + (R() - .5) * .3)); yield Math.max(3, Math.round(600 / n * (.5 + R()))); }
  }

  // ---- nuke ----
  *job_nuke(p, row) {
    const w = this.w, a = w.mat, { x, y, z } = p, r = clamp(p.r * (.6 + .4 * p.s), 8, 46); row.r = r; this.rows.add(row);
    w.emit('nuke', x, y, z, r / 30); w.sphere(x, y + 2, z, 4, (X, Y, Z) => this.air(X, Y, Z, m.plasma)); yield 10;
    this.blast(x, y, z, r * 1.4); w.explode(x, y, z, 7, { heat: 255, ev: false });
    this.run(this.shock(x, y, z, r, p.s)); this.run(this.mushroom(x, y, z, r, row));
    this.rows.delete(row);
    // The crater opens in shells, wide above ground and shallower below it.
    let flung = 0;
    for (let g = 0; g < r; g += 2) {
      const g1 = Math.min(r, g + 2), c = Math.ceil(g1); flung = 0;
      for (let dx = -c; dx <= c; dx++) {
        const X = x + dx; if (X < 0 || X >= W) continue;
        for (let dz = -c; dz <= c; dz++) {
          const Z = z + dz; if (Z < 0 || Z >= D) continue; const d2 = dx * dx + dz * dz; if (d2 > g1 * g1) continue;
          const hi = Math.sqrt(g1 * g1 - d2), lo = d2 < g * g ? Math.sqrt(g * g - d2) : -1;
          for (let q = Math.floor(lo) + 1; q <= hi; q++) for (let sg = 1; sg >= -1; sg -= 2) {
            if (sg < 0 && (q === 0 || q % 2)) continue;
            const Y = sg > 0 ? y + q : y - (q >> 1); if (Y < 1 || Y >= H) continue;
            const i = idx(X, Y, Z), id = a[i]; if (!id || id === m.bedrock) continue;
            if (g1 / r + HARD[id] * .35 * R() > 1.1) { w.addHeat(X, Y, Z, 90); if (R() < .4 && RUB[id]) w.setI(i, RUB[id], 170); continue; }
            if (g > r * .45 && flung < 260 && !open(id) && R() < .16) { flung++; const v = (.5 + R()) * .9 / (hyp(dx, dz) + 1); w.launch(X, Y, Z, dx * v, .7 + R() * 1.1, dz * v); }
            else w.setI(i, 0);
          }
        }
        yield 0;
      }
      yield 1;
    }
    // Scorched, glowing floor.
    for (let k = 0; k < r * r * 2; k++) { this.spot(x, z, r, (X, Z, d) => { const Y = w.surfaceY(X, Z); if (Y < 1 || Y > y + 4) return; const i = idx(X, Y, Z), id = a[i], f = d / r; if (id === m.bedrock || PH[id] === LIQUID) return; const hot = R() > f + .2; w.setI(i, hot ? (R() < .5 ? m.lava : m.obsidian) : id === m.sand ? m.moltenglass : R() < .75 ? m.ash : m.basalt, hot ? 252 : 190); if (hot) for (let q = 1; q < 4 && Y - q > 0; q++) if (a[i - q * SY] !== m.bedrock) w.setI(i - q * SY, m.lava, 252); }); if (k % 60 === 59) yield 0; }
    for (let k = 0; k < 150; k++) { this.spot(x, z, r * 1.6, (X, Z) => this.toss(R() < .16 ? m.uranium : m.ash, X, H - 4 - R() * 14, Z, (R() - .5) * .2, 0, (R() - .5) * .2)); if (k % 2) yield 2; }
  }
  *shock(x, y, z, r, s) {
    const w = this.w, a = w.mat, end = Math.min(150, r * 3.2);
    for (let g = r * .5; g < end; g += 1.7) {
      const f = 1 - g / end, n = Math.ceil(TAU * g); let cap = 170;
      for (let k = 0; k < n && cap > 0; k++) {
        const t = k / n * TAU, c = Math.cos(t), q = Math.sin(t), X = Math.round(x + c * g), Z = Math.round(z + q * g); if (X < 0 || Z < 0 || X >= W || Z >= D) continue;
        let Y = w.surfaceY(X, Z);
        for (let d = 0; d < 5 && Y > 0; d++, Y--) {
          const i = idx(X, Y, Z), id = a[i], ph = PH[id]; if (open(id) || ITEM[id]) continue;
          if (id === m.glass) { w.setI(i, m.sand); w.emit('impact', X, Y, Z, .2); }
          if ((ph === POWDER || ph === LIQUID ? d < 2 && R() < .5 : ph === SOLID && id !== m.grass && R() < f * (1.1 - HARD[id]) * (TERR[id] ? .15 : 1))) { w.launch(X, Y, Z, c * (.3 + f), .3 + R() * .8 * f, q * (.3 + f)); cap--; }
          else if (MATS[id].flam && R() < f * .5) w.addHeat(X, Y, Z, 110);
        }
        if (k % 40 === 39) yield 0;
      }
      for (let k = 0; k < 8; k++) { const t = k / 8 * TAU, c = Math.cos(t), q = Math.sin(t); this.life.impulse(x + c * g, y, z + q * g, 4 + g * .4, c * .5 * f * s, .4 * f, q * .5 * f * s); }
      yield 1;
    }
  }
  *mushroom(x, y, z, r, row) {
    const T = 230, top = Math.min(H - 14, y + r * 1.7), base = y - r * .2;
    for (let t = 0; t < T; t++) {
      const f = Math.min(1, t / 100), e = 1 - (1 - f) ** 2, cy = base + (top - base) * e, cap = r * (.25 + .55 * e), hot = 1 - t / T, n = 30 + r * 2.2 * (t < 150 ? 1 : .4);
      for (let k = 0; k < n; k++) {
        const u = R() * TAU, c = Math.cos(u), s = Math.sin(u); let X, Y, Z;
        if (R() < .3) { const d = Math.sqrt(R()) * r * .16 * (1 + .5 * R()); X = x + c * d; Z = z + s * d; Y = base + (cy - base) * R(); }
        else { const v = R() * TAU, tr = cap * .42 * Math.sqrt(R()), d = cap * .6 + Math.cos(v) * tr; X = x + c * d; Z = z + s * d; Y = cy + Math.sin(v) * tr * .75; }
        this.air(X | 0, Y | 0, Z | 0, R() < hot * .5 ? m.fire : m.smoke);
      }
      yield 1;
    }
  }

  // ---- black hole ----
  *job_blackhole(p, row) {
    const w = this.w, a = w.mat, r = clamp(p.r, 6, 34), cx = p.x + .5, cz = p.z + .5, cy = clamp(p.y + r * .85, 8, H - 10), T = 540;
    const max = 1600, P = { n: 0, x: new Float32Array(max), y: new Float32Array(max), z: new Float32Array(max), vx: new Float32Array(max), vy: new Float32Array(max), vz: new Float32Array(max), mat: new Uint8Array(max) };
    const eaten = new Uint32Array(256), hole = { x: cx, y: cy, z: cz, r: 1, P, spin: 0 }; this.holes.add(hole);
    Object.assign(row, { x: cx, y: cy, z: cz, r: 1 }); this.rows.add(row); w.emit('blackhole', cx, cy, cz, p.s);
    const drop = i => { const n = --P.n; for (const k of ['x', 'y', 'z', 'vx', 'vy', 'vz', 'mat']) P[k][i] = P[k][n]; };
    try {
      for (let t = 0; t < T; t++) {
        const f = t / T, hr = Math.min(1, t / 40) * (1.2 + r * .16 * f + r * .08), reach = r * (.9 + 1.1 * f) * Math.sqrt(p.s); hole.r = row.r = hr; row.t = f; hole.spin += .06;
        // Rays from the hole pluck the nearest exposed matter.
        let cap = 70 * p.s;
        for (let k = 0; k < 150 && cap > 0 && P.n < max; k++) {
          const v = R() * 2 - 1, u = R() * TAU, q = Math.sqrt(1 - v * v), dx = Math.cos(u) * q, dy = v * .9 - .1, dz = Math.sin(u) * q;
          for (let g = 1; g < reach; g += 1) {
            const X = (cx + dx * g) | 0, Y = (cy + dy * g) | 0, Z = (cz + dz * g) | 0; if (!inb(X, Y, Z) || Y < 1) break;
            const i = idx(X, Y, Z), id = a[i]; if (!id) continue; if (id === m.bedrock) break;
            if (R() < HARD[id] * .6) break;
            const n = P.n++; P.x[n] = X + .5; P.y[n] = Y + .5; P.z[n] = Z + .5; P.vx[n] = -dz * .35; P.vy[n] = .1; P.vz[n] = dx * .35; P.mat[n] = id; w.setI(i, 0); cap--; break;
          }
        }
        for (let i = P.n - 1; i >= 0; i--) {
          const dx = cx - P.x[i], dy = cy - P.y[i], dz = cz - P.z[i], d = hyp(dx, dy, dz) + .01;
          if (d < hr + .5) { eaten[P.mat[i]]++; drop(i); continue; }
          const g = Math.min(.16, .05 + 1.1 / (d + 4)) / d, sw = .035 / d;
          P.vx[i] = (P.vx[i] + dx * g - dz * sw) * .93; P.vy[i] = (P.vy[i] + dy * g * 1.2) * .93; P.vz[i] = (P.vz[i] + dz * g + dx * sw) * .93;
          P.x[i] += P.vx[i]; P.y[i] += P.vy[i]; P.z[i] += P.vz[i];
        }
        const B = w.debris; if (B) for (let i = 0; i < B.n; i++) { const dx = cx - B.x[i], dy = cy - B.y[i], dz = cz - B.z[i], d = hyp(dx, dy, dz); if (d < reach * 1.6) { const g = .1 / (d + 1); B.vx[i] += dx * g - dz * .004; B.vy[i] += dy * g + .02; B.vz[i] += dz * g + dx * .004; } }
        if (t % 4 === 0) for (let k = 0; k < 8; k++) { const u = k / 8 * TAU, c = Math.cos(u), s = Math.sin(u), d = reach * .6; this.life.impulse(cx + c * d, p.y, cz + s * d, d * .6, -c * .12 - s * .07, .14 * (.4 + f), -s * .12 + c * .07); }
        if (t % 90 === 89) w.emit('blackhole', cx, cy, cz, p.s * .6);
        yield 1;
      }
      for (let i = 0; i < P.n; i++) eaten[P.mat[i]]++; P.n = 0;
      for (let k = 12; k > 0; k--) { hole.r = row.r = hole.r * .8; yield 1; }
    } finally { this.holes.delete(hole); }
    // It gives everything back at once.
    w.emit('collapse', cx, cy, cz, r / 16); this.blast(cx, cy, cz, r); w.explode(cx | 0, cy | 0, cz | 0, clamp(r * .5, 4, 12), { heat: 240, ev: false }); this.life.impulse(cx, p.y, cz, r * 2, 0, .8, 0);
    const bag = []; for (let id = 1; id < 256; id++) for (let k = Math.min(eaten[id], 20000); k > 0; k--) bag.push(id);
    for (let i = bag.length - 1; i > 0; i--) { const j = ri(i + 1), t = bag[i]; bag[i] = bag[j]; bag[j] = t; }
    this.rows.delete(row);
    while (bag.length) {
      for (let k = Math.min(bag.length, 450, 5600 - (w.debris?.n || 0)); k > 0; k--) {
        const id = bag.pop(), v = R() * 2 - 1, u = R() * TAU, q = Math.sqrt(1 - v * v), sp = .5 + R() * 1.5, c = Math.cos(u) * q, s = Math.sin(u) * q;
        this.toss(id, cx + c * 2, cy + v * 2, cz + s * 2, c * sp, v * sp * .7 + .3, s * sp, R() < .1 ? 200 : undefined);
      }
      for (let k = 0; k < 40; k++) this.air((cx + (R() - .5) * 9) | 0, (cy + (R() - .5) * 9) | 0, (cz + (R() - .5) * 9) | 0, m.plasma);
      yield 1;
    }
  }

  // ---- tornado ----
  *job_tornado(p, row) {
    const w = this.w, a = w.mat, r = clamp(p.r, 3, 24), T = 900; let x = p.x, z = p.z, h = R() * TAU, y = p.y; row.r = r; this.rows.add(row); w.emit('whoosh', x, y, z, 2);
    for (let t = 0; t < T; t++) {
      h += (R() - .5) * .16 + Math.sin(t * .013) * .012; const v = .22 + .08 * p.s;
      if (x < r || x > W - r || z < r || z > D - r) { const to = Math.atan2(D / 2 - z, W / 2 - x); h += Math.sin(to - h) * .15; }
      x = clamp(x + Math.cos(h) * v + (w.wind?.[0] || 0) * .3, 1, W - 2); z = clamp(z + Math.sin(h) * v + (w.wind?.[1] || 0) * .3, 1, D - 2);
      y += (this.floorY(x | 0, z | 0) - y) * .06; const life = Math.min(1, t / 60, (T - t) / 90); Object.assign(row, { x, y, z, t: t / T, power: p.s * life });
      let cap = (w.debris?.n || 0) > 2200 ? 0 : 45 * p.s * life;
      for (let k = 0; k < 110 && cap > 0; k++) this.spot(x, z, r * .75, (X, Z, d) => {
        const Y = w.surfaceY(X, Z); if (Y < 1) return; const i = idx(X, Y, Z), id = a[i], ph = PH[id]; if (ITEM[id]) return;
        const loose = ph === POWDER || ph === LIQUID || FOL[id]; if (!loose && R() > (.75 - HARD[id]) * .35 * p.s) return; if (loose && TERR[id] && R() < .45) return;
        const dx = (X - x) / (d + .5), dz = (Z - z) / (d + .5); w.launch(X, Y, Z, -dz * .7 - dx * .2, .55 + R() * .6, dx * .7 - dz * .2); cap--;
      });
      const B = w.debris; if (B) for (let i = 0; i < B.n; i++) {
        const dx = B.x[i] - x, dz = B.z[i] - z, up = B.y[i] - y, d = hyp(dx, dz) + .3, rad = r * (.35 + Math.max(0, up) * .022); if (d > rad * 2.2 || up > 62) continue;
        if (up > 46 + R() * 12) { B.vx[i] += dx / d * .5; B.vz[i] += dz / d * .5; continue; }
        const sp = .75 + .25 * p.s, pull = (d - rad) * .07; B.vx[i] += (-dz / d * sp - dx / d * pull - B.vx[i]) * .22; B.vz[i] += (dx / d * sp - dz / d * pull - B.vz[i]) * .22; B.vy[i] += (.62 - B.vy[i]) * .15;
      }
      if (t % 3 === 0) for (let k = 0; k < 6; k++) { const u = k / 6 * TAU, c = Math.cos(u), s = Math.sin(u); this.life.impulse(x + c * r * .7, y, z + s * r * .7, r * .7, (-s * .3 - c * .1) * life, .2 * life, (c * .3 - s * .1) * life); }
      if (t % 70 === 0) w.emit('whoosh', x, y, z, 1.4);
      yield 1;
    }
  }

  // ---- earthquake ----
  *job_earthquake(p, row) {
    const w = this.w, a = w.mat, r = clamp(p.r, 6, 70), T = 360; this.rows.add(row); row.r = r;
    w.emit('rumble', p.x, p.y, p.z, 1.5 * p.s, { dur: 6 });
    const pts = [], walk = (x, z, ang, len, wd) => { for (let k = 0; k < len; k++) { ang += (R() - .5) * .7; x += Math.cos(ang); z += Math.sin(ang); pts.push([k + (len < r * .6 ? r * .5 : 0), x, z, wd * (1 - k / len)]); if (wd > 1.2 && R() < .06) walk(x, z, ang + (R() < .5 ? 1 : -1) * (.6 + R() * .6), len * .4, wd * .6); } };
    const n = 3 + ri(3), a0 = R() * TAU; for (let k = 0; k < n; k++) walk(p.x, p.z, a0 + k / n * TAU + (R() - .5) * .5, r, 1.6 + p.s * .7);
    pts.sort((q, s) => q[0] - s[0]); let at = 0;
    for (let t = 0; t < T; t++) {
      const f = 1 - t / T; row.t = t / T; row.power = p.s * f;
      for (const to = Math.min(pts.length, (t + 1) / (T * .7) * pts.length); at < to; at++) {
        const [, x, z, wd] = pts[at]; if (x < 1 || z < 1 || x >= W - 1 || z >= D - 1) continue;
        this.disc(Math.round(x), Math.round(z), wd * .75, (X, Z) => {
          const g = this.floorY(X, Z), bot = Math.max(1, Math.round(g - 4 - wd * 5 * p.s)); let i = idx(X, w.surfaceY(X, Z), Z);
          for (let y = w.surfaceY(X, Z); y >= bot; y--, i -= SY) { const id = a[i]; if (!id || ITEM[id] || PH[id] === LIQUID) continue; if (R() < .05) w.launch(X, y, Z, (R() - .5) * .5, .4 + R() * .6, (R() - .5) * .5); else w.setI(i, 0); }
          if (wd > 1.5 && R() < .3) w.set(X, bot, Z, m.lava);
        });
      }
      yield 0;
      // Buildings crumble from random points; loose ground jumps.
      for (let k = 0; k < 130 * p.s; k++) this.spot(p.x, p.z, r * 1.15, (x, z, d) => {
        const y = w.surfaceY(x, z); if (y < 1) return; const Y = y - ri(12); if (Y < 1) return; const i = idx(x, Y, z), id = a[i]; if (!id || ITEM[id]) return;
        const free = open(a[i + SX]) || open(a[i - SX]) || open(a[i + SZ]) || open(a[i - SZ]);
        if (PH[id] === SOLID && free && x > 0 && z > 0 && x < W - 1 && z < D - 1 && !FOL[id]) { if (RUB[id] && R() < f * .7) w.setI(i, RUB[id]); else if (!TERR[id] && R() < f * .4) w.launch(x, Y, z, (R() - .5) * .3, .1, (R() - .5) * .3); }
        else if (Y === y && (PH[id] === POWDER || PH[id] === LIQUID) && R() < .25 * f) w.launch(x, y, z, (R() - .5) * .2, .25 + R() * .3, (R() - .5) * .2);
      });
      yield 0;
      // Blocks of ground slip up or down.
      if (t % 9 === 0) { const up = R() < .5, pr = 3 + R() * r * .15; this.spot(p.x, p.z, r, (x, z) => this.disc(x, z, pr, (X, Z) => up ? this.liftCol(X, Z) : this.sinkCol(X, Z))); }
      if (t % 12 === 0) this.life.impulse(p.x, p.y, p.z, r * 1.2, (R() - .5) * .25, .2 * f, (R() - .5) * .25);
      yield 1;
    }
  }

  // ---- volcano ----
  *job_volcano(p, row) {
    const w = this.w, a = w.mat, r = clamp(p.r, 6, 34), { x, z } = p, base = Math.max(2, this.terrY(x, z)), hc = Math.round(clamp(r * 1.45, 8, H - 22 - base)), thr = Math.max(1.6, r * .14), grow = 260;
    this.rows.add(row); row.r = r; w.emit('rumble', x, base, z, 1.2, { dur: 4 });
    const cols = []; this.disc(x, z, r, (X, Z, d) => { const f = 1 - d / r; let h = hc * Math.pow(f, 1.25) * (1 + (R() - .5) * .12); if (d < thr * 2.2) h = Math.min(h, hc * Math.pow(1 - thr * 2.2 / r, 1.25) - (d < thr ? 2 : 0)); cols.push([X, Z, d, h]); });
    const rim = Math.round(base + hc * Math.pow(1 - thr * 2.2 / r, 1.25));
    for (let t = 1; t <= grow; t++) {
      const f = t / grow; row.t = f * .2; row.y = base + (rim - base) * f; row.power = .3;
      if (t % 4 === 0) {
        for (let k = 0; k < cols.length; k++) {
          const [X, Z, d, h] = cols[k], top = Math.min(H - 8, Math.round(base + h * f)); let y = Math.min(top, Math.max(1, d < thr ? base - 6 : this.floorY(X, Z) + 1));
          if (d < thr) for (let q = Math.max(1, Math.max(base - 8, top - 8)); q <= top; q++) w.set(X, q, Z, m.lava, 250);
          else for (; y <= top; y++) if (a[idx(X, y, Z)] !== m.bedrock) w.set(X, y, Z, R() < .72 ? m.basalt : R() < .6 ? m.stone : m.obsidian);
          if (k % 40 === 39) yield 0;
        }
        this.life.impulse(x, row.y, z, r, 0, .2, 0);
      }
      if (t % 3 === 0) this.air(x + ri(5) - 2, Math.min(H - 2, row.y + 3 | 0), z + ri(5) - 2, m.smoke);
      yield 1;
    }
    const T = 1200, u0 = R() * TAU; w.emit('eruption', x, rim, z, p.s); w.explode(x, Math.min(H - 6, rim + 1), z, thr + 1.5, { heat: 250, launch: 1.6, ev: false });
    for (let t = 0; t < T; t++) {
      const f = 1 - t / T, pulse = Math.max(0, Math.sin(t * .045)) ** 2; row.t = .2 + .8 * t / T; row.y = rim; row.power = p.s * (.4 + pulse) * Math.min(1, f * 4);
      this.disc(x, z, thr, (X, Z) => { if (R() < .3) for (let q = Math.max(1, rim - 5); q <= rim - 1; q++) { const id = a[idx(X, q, Z)]; if (id !== m.lava && !ITEM[id]) w.set(X, q, Z, m.lava, 250); } });
      this.disc(x, z, r * .6, (X, Z, d) => { if (R() > .2) return; for (let q = d < thr * 2.4 ? rim + 1 : rim + 4, i = idx(X, q, Z), e = w.surfaceY(X, Z); q <= e; q++, i += SY) if (a[i] === m.basalt || a[i] === m.gravel || a[i] === m.obsidian) w.setI(i, 0); });
      for (let k = 0; k < (1 + 7 * pulse) * p.s * Math.min(1, f * 3); k++) { const u = R() * TAU, v = .12 + R() * .5; this.toss(R() < .85 ? m.lava : m.gravel, x + .5, Math.min(H - 3, rim + 2), z + .5, Math.cos(u) * v, .7 + pulse * .7 + R() * .4, Math.sin(u) * v, 250); }
      // A few steady streams stay hot enough to run down the flanks.
      for (let k = 0; k < 3; k++) { const u = u0 + k * 2.1 + Math.sin(t * .004 + k) * .3, X = Math.round(x + Math.cos(u) * thr * 2.7), Z = Math.round(z + Math.sin(u) * thr * 2.7); if (f > .1 && R() < .8 && inb(X, 1, Z)) this.air(X, Math.min(H - 4, w.surfaceY(X, Z) + 1), Z, m.lava, 255); }
      if (t % 5 === 0) this.spot(x, z, thr * 2.4, (X, Z) => { if (this.floorY(X, Z) < rim + 1) this.air(X, w.surfaceY(X, Z) + 1, Z, m.lava, 250); });
      for (let k = 0; k < 5; k++) this.air(Math.round(x + (R() - .5) * thr * 3), Math.min(H - 2, rim + 3 + ri(12)), Math.round(z + (R() - .5) * thr * 3), R() < .15 ? m.fire : m.smoke);
      if (t % 55 === 20) { // a bomb on a ballistic arc
        const u = R() * TAU, v = .35 + R() * .6, b = { x: x + .5, y: Math.min(H - 5, rim + 4), z: z + .5, vx: Math.cos(u) * v, vy: .9 + R() * .5, vz: Math.sin(u) * v, g: .03, br: 1.5, s: .6 }, br = 2.5 + R() * 2 * p.s, self = this;
        this.run((function* () { let q = null; yield* self.fall(b, (...e) => { q = e; }); if (!q || hyp(q[0] - x, q[2] - z) < thr * 2.5) return; w.explode(q[0], q[1], q[2], br, { heat: 230 }); for (let k = 0; k < 16; k++) self.air(q[0] + ri(3) - 1, q[1] + ri(3), q[2] + ri(3) - 1, m.lava); })());
      }
      if (t % 200 === 199) w.emit('eruption', x, rim, z, p.s * .7);
      yield 1;
    }
  }

  // ---- tsunami ----
  *job_tsunami(p, row) {
    // Enters from the edge furthest along the view, rolling toward the god.
    const w = this.w, a = w.mat, [dx, dz] = this.hdir(p), onX = Math.abs(dx) > Math.abs(dz), L = onX ? W : D, V = onX ? D : W, dir = (onX ? dx : dz) > 0 ? -1 : 1, start = dir > 0 ? 0 : L - 1;
    const at = (q, v) => onX ? [start + dir * q, v] : [v, start + dir * q], base = new Int16Array(L * V).fill(-1), TH = 7, AHEAD = 14;
    const lv = []; for (let k = 0; k < 400; k++) lv.push(this.floorWet(ri(W), ri(D))); lv.sort((q, s) => q - s);
    const sea = lv[160], h = clamp(9 + p.r * .4 * p.s, 8, 34), crest = Math.min(H - 6, sea + h), ex = onX ? dir : 0, ez = onX ? 0 : dir;
    this.rows.add(row); Object.assign(row, { r: V / 2, power: p.s, dx: ex, dz: ez, y: crest }); w.emit('tsunami', ...(([X, Z]) => [X, crest, Z])(at(0, V >> 1)), p.s);
    const note = q => { if (q < L) for (let v = 0; v < V; v++) { const [X, Z] = at(q, v); base[q * V + v] = w.surfaceY(X, Z); } };
    for (let q = 0; q < AHEAD; q++) note(q);
    const drain = q => { if (q >= 0 && q < L) for (let v = 0; v < V; v++) { const [X, Z] = at(q, v), b = Math.max(0, base[q * V + v]) + 1; let y = Math.min(H - 1, crest + 3 | 0), i = idx(X, y, Z); for (; y > b; y--, i -= SY) if (a[i] === m.water && R() < .93) w.setI(i, 0); } };
    for (let q = 0; q < L + TH + 14; q++) {
      const t0 = this.w.tick; note(q + AHEAD); row.t = q / (L + TH + 14); const c = at(Math.min(q, L - 1), V >> 1); row.x = c[0]; row.z = c[1];
      const fade = 1 - .25 * q / L; let cap = 110;
      for (let k = 0; k < 4; k++) {
        const e = q - k; if (e < 0 || e >= L) continue;
        for (let v = 0; v < V; v++) {
          const [X, Z] = at(e, v), top = Math.min(H - 5, sea + h * fade * (k ? 1 : .7) + Math.sin(v * .13 + q * .09) * 1.6 + Math.sin(v * .41) * .8) | 0;
          let y = Math.max(1, this.w.surfaceY(X, Z)), i = idx(X, y, Z);
          // Strip whatever is weak and in the way.
          if (k === 0) for (let j = y, n = i; j > 1 && j > y - 9 && cap > 0; j--, n -= SY) {
            const id = a[n]; if (open(id) || ITEM[id] || PH[id] === LIQUID) continue; if (TERR[id] && (PH[id] !== POWDER || R() > .12)) break;
            if (j <= top + 2 && R() < 1.05 - HARD[id]) { w.launch(X, j, Z, ex * (.5 + R() * .5) , .25 + R() * .5, ez * (.5 + R() * .5)); cap--; }
          }
          // Fill every gap below the crest down to the ground.
          const lo = Math.max(1, base[e * V + v]); for (let j = top, n = idx(X, top, Z); j >= lo; j--, n -= SY) { const id = a[n]; if (open(id) && !w.barrier?.(X, j, Z)) w.setI(n, m.water); }
          if (k === 0 && cap > 0 && R() < .16 && y < top + 1) { this.toss(m.water, X + .5, top + 1, Z + .5, ex * (.6 + R() * .5), .3 + R() * .35, ez * (.6 + R() * .5)); cap--; }
          if (v % 40 === 39) yield 0;
        }
      }
      drain(q - TH); yield 0; drain(q - TH - 6); drain(q - TH - 13);
      for (let v = 8; v < V; v += 16) { const [X, Z] = at(Math.min(q, L - 1), v); if (q < L) this.life.impulse(X, sea + 4, Z, 12, ex * .3, .12, ez * .3); }
      if (q % 24 === 12) w.emit('splash', c[0], sea + 4, c[1], 2);
      yield this.w.tick - t0 >= 2 ? 1 : 2;
    }
    // The flood drains away over about five seconds, leaving puddles and the old lakes.
    this.rows.delete(row);
    for (let t = 0; t < 300; t++) {
      for (let k = t % 20; k < L * V; k += 20) { const [X, Z] = at((k / V) | 0, k % V), b = Math.max(0, base[k]); for (let y = w.surfaceY(X, Z), i = idx(X, Math.max(0, y), Z), c = 0; y > b && c < 3; y--, i -= SY, c++) { if (a[i] !== m.water) break; if (R() < .55) w.setI(i, 0); } }
      yield 1;
    }
  }
  floorWet(x, z) { const y = this.w.surfaceY(x, z), f = this.floorY(x, z); return PH[this.w.mat[idx(x, Math.max(0, y), z)]] === LIQUID ? y : f; }

  // ---- weather ----
  *job_rain(p, row) { yield* this.weather(p, row, false); }
  *job_blizzard(p, row) { yield* this.weather(p, row, true); }
  *weather(p, row, cold) {
    const w = this.w, a = w.mat, r = clamp(p.r, 5, 70), T = 900, area = Math.PI * r * r, wx = cold ? .35 : 0, wz = cold ? .2 : 0; this.rows.add(row); row.r = r; row.y = p.y; w.emit('whoosh', p.x, p.y + 20, p.z, 1);
    let owed = 0; const cl = cold ? m.cloud : m.stormcloud;
    for (let t = 0; t < T; t++) {
      const f = Math.min(1, t / 90, (T - t) / 120); row.t = t / T; row.power = p.s * f;
      if (t < 200) for (let k = 0; k < area * .0035; k++) this.spot(p.x, p.z, r * Math.min(1, .3 + t / 120), (x, z) => this.air(x, H - 5 - ri(5), z, R() < .5 ? cl : m.cloud));
      for (owed += Math.min(cold ? 22 : 14, area * (cold ? .0045 : .0014) * p.s) * f; owed > 1; owed--) this.spot(p.x, p.z, r, (x, z) => { const y = H - 12 - ri(6); this.toss(cold ? m.snow : m.water, clamp(x - wx * 30, 0, W - 1), y, clamp(z - wz * 30, 0, D - 1), wx + (R() - .5) * .1, cold ? -.3 : -1, wz); });
      for (let k = 0; k < Math.min(220, area * .05); k++) this.spot(p.x, p.z, r, (x, z) => {
        const y = w.surfaceY(x, z); if (y < 0) return;
        for (let q = Math.min(H - 1, y + 5); q > y - 3 && q >= 0; q--) { const i = idx(x, q, z), id = a[i]; if (PH[id] === FIRE) w.setI(i, R() < .3 ? m.steam : 0); else if (w.heat[i] > 90 && id !== m.lava && q <= y) w.addHeat(x, q, z, -40); }
        const i = idx(x, y, z), id = a[i];
        if (cold) { w.addHeat(x, y, z, -26 * p.s * f); if (y > 0) w.addHeat(x, y - 1, z, -16 * f); if (id === m.lava && R() < .15) w.addHeat(x, y, z, -120); if ((id === m.leaves || id === m.grass) && w.heat[i] < 40 && y < H - 1 && R() < .06) this.air(x, y + 1, z, m.snow); }
        else if (id === m.seed) { if (R() < .3) { const g = this.floorY(x, z); w.setI(i, 0); if (TERR[a[idx(x, g, z)]] && this.jobs.length < 60 && !this.plant(x, g, z, r)) this.air(x, g + 1, z, m.flower); } }
        else if ((id === m.dirt || id === m.ash) && R() < .12) w.setI(i, m.grass);
        else if (id === m.lava && R() < .05) w.addHeat(x, y, z, -90);
      });
      if (cold && t % 6 === 0) this.life.impulse(p.x, p.y, p.z, r, wx * .05, 0, wz * .05);
      if (!cold && p.s > 1.5 && t % 150 === 100) this.spot(p.x, p.z, r, (x, z) => w.bolt(x, z));
      if (t % 100 === 50) w.emit(cold ? 'freeze' : 'splash', p.x, p.y, p.z, .5);
      yield 1;
    }
  }

  // ---- corruption ----
  *job_plague(p) {
    const w = this.w, a = w.mat, r = clamp(p.r, 2, 20); w.emit('scream', p.x, p.y, p.z, p.s);
    const rot = (x, z, dep) => { let y = this.floorY(x, z); if (y < 1) return; const u = y + 1; if (u < H && FOL[a[idx(x, u, z)]]) w.set(x, u, z, 0); for (let k = 0; k < dep && y > 0; k++, y--) { const i = idx(x, y, z), id = a[i]; if (!ITEM[id] && id !== m.lightstone && PH[id] !== LIQUID && !open(id)) w.setI(i, m.flesh); } };
    for (let g = 0; g <= r; g += .5) { this.disc(p.x, p.z, g, (x, z, d) => { if (d > g - .8 && R() < 1.1 - d / r * .5) rot(x, z, 2); }); yield 4; }
    const arms = []; for (let k = 0; k < 5 + p.s * 2; k++) { const t = R() * TAU; arms.push({ x: p.x, z: p.z, t }); }
    for (let k = 0; k < r * 4; k++) { for (const q of arms) { q.t += (R() - .5) * .9; q.x += Math.cos(q.t); q.z += Math.sin(q.t); const x = Math.round(q.x), z = Math.round(q.z); if (x < 0 || z < 0 || x >= W || z >= D) continue; rot(x, z, 1); if (R() < .08) this.air(x, w.surfaceY(x, z) + 1, z, m.blood); } yield 7; }
  }

  // ---- blessing ----
  *job_heal(p) {
    const w = this.w, a = w.mat, end = clamp(p.r * 1.5 * Math.sqrt(p.s), 5, 90); w.emit('holy', p.x, p.y, p.z, p.s); this.life.heal(p.x, p.y, p.z, end);
    for (let g = 0; g < end; g += .5) {
      const n = Math.max(1, Math.ceil(TAU * g * 2));
      for (let k = 0; k < n; k++) {
        const t = k / n * TAU, x = Math.round(p.x + Math.cos(t) * g), z = Math.round(p.z + Math.sin(t) * g); if (x < 0 || z < 0 || x >= W || z >= D) continue;
        const top = w.surfaceY(x, z), hi = Math.min(H - 1, top + 14);
        for (let y = Math.max(0, p.y - 40), i = idx(x, y, z); y <= hi; y++, i += SY) {
          const id = a[i]; if (!id) continue;
          const lit = y >= H - 1 || open(a[i + SY]);
          if (id === m.flesh) w.setI(i, lit ? m.grass : m.dirt, AMBIENT); else if (id === m.ash) w.setI(i, lit ? m.grass : m.dirt, AMBIENT);
          else if (id === m.fire || id === m.plasma || id === m.toxicgas || id === m.smoke) w.setI(i, 0); else if (id === m.blood) w.setI(i, lit && R() < .4 ? m.flower : 0); else if (id === m.slime) w.setI(i, m.water);
          else if (w.heat[i] > 80 && PH[id] < LIQUID && !ITEM[id]) w.setI(i, id, AMBIENT, w.life[i]);
        }
        if (R() < .06) { const id = a[idx(x, Math.max(0, top), z)]; if (top < H - 5 && (id === m.grass || id === m.dirt)) this.air(x, top + 1, z, m.flower); else this.air(x, top + 3, z, m.fairydust); }
        if (k % 24 === 23) yield 0;
      }
      yield 1;
    }
    this.life.heal(p.x, p.y, p.z, end); w.emit('chime', p.x, p.y, p.z, 1);
  }

  // ---- part the sea ----
  *job_parting(p, row) {
    const w = this.w, a = w.mat, [dx, dz] = this.hdir(p), hw = clamp(p.r * .42, 3, 14), len = clamp(p.r * 3.4, 18, 110), z0 = p.z, x0 = p.x, q = { x0, z0, dx, dz, len, w: 0 }, T = 1200;
    this.partings.push(q); const list = this.partings;
    w.barrier = (x, y, z) => { for (let k = 0; k < list.length; k++) { const c = list[k], u = x - c.x0, v = z - c.z0, l = u * c.dx + v * c.dz; if (l < c.len && l > -c.len) { const s = v * c.dx - u * c.dz; if (s < c.w && s > -c.w) return true; } } return false; };
    this.rows.add(row); Object.assign(row, { r: hw, dx, dz, len }); w.emit('whoosh', x0, p.y, z0, 1.6); w.emit('splash', x0, p.y, z0, 2);
    // Lift each cell of liquid out of the corridor onto the wall beside it.
    const self = this, sweep = function* (from) {
      for (let l = -len; l <= len; l += .7) {
        for (let s = -q.w; s <= q.w; s += .7) {
          if (Math.abs(s) < from) continue;
          const x = Math.round(x0 + dx * l - dz * s), z = Math.round(z0 + dz * l + dx * s); if (x < 0 || z < 0 || x >= W || z >= D || !w.barrier(x, 0, z)) continue;
          for (let y = w.surfaceY(x, z), i = idx(x, Math.max(0, y), z); y >= 1; y--, i -= SY) {
            const id = a[i]; if (PH[id] !== LIQUID) { if (open(id) || FOL[id]) continue; break; }
            const he = w.heat[i], li = w.life[i]; w.setI(i, 0);
            const sd = s === 0 ? (R() < .5 ? 1 : -1) : Math.sign(s);
            for (let k = 0; k < 3; k++) {
              const o = sd * (hw + 1.5 + R() * R() * 7) * (k === 2 ? -1 : 1), X = Math.round(x0 + dx * l - dz * o), Z = Math.round(z0 + dz * l + dx * o); if (X < 0 || Z < 0 || X >= W || Z >= D) continue;
              const Y = w.surfaceY(X, Z) + 1; if (Y < H - 3) { w.set(X, Y, Z, id, he, li); break; }
            }
          }
        }
        yield 0;
      }
    };
    try {
      for (let k = 1; k <= 24; k++) { const old = q.w; q.w = hw * k / 24; yield* sweep(Math.max(0, old - 1.2)); this.wash(q, hw + 3); row.t = k * 2 / T; yield 2; }
      for (let t = 50; t < T; t += 10) { yield* sweep(0); row.t = t / T; if (t % 60 === 50) for (let k = 0; k < 5; k++) { const l = (R() * 2 - 1) * len, s = (R() < .5 ? 1 : -1) * (hw + 1), x = Math.round(x0 + dx * l - dz * s), z = Math.round(z0 + dz * l + dx * s); if (x >= 0 && z >= 0 && x < W && z < D) { const y = w.surfaceY(x, z); if (y > 0 && PH[a[idx(x, y, z)]] === LIQUID) w.launch(x, y, z, 0, .4, 0); } } yield 10; }
    } finally { const k = list.indexOf(q); if (k >= 0) list.splice(k, 1); if (!list.length && this.partings === list) w.barrier = null; }
    this.wash(q, hw + 5); w.emit('splash', x0, p.y, z0, 3); w.emit('whoosh', x0, p.y, z0, 1);
  }
  // Wake the strip so liquid beside it starts moving again.
  wash(q, hw) { for (let l = -q.len; l <= q.len; l += 5) for (let s = -hw; s <= hw; s += 5) { const x = Math.round(q.x0 + q.dx * l - q.dz * s), z = Math.round(q.z0 + q.dz * l + q.dx * s); if (x >= 0 && z >= 0 && x < W && z < D) for (let y = 4; y < this.w.surfaceY(x, z) + 8 && y < H; y += 8) this.w.wake(x, y, z); } }

  // ---- temple ----
  *job_temple(p) {
    const w = this.w, a = w.mat, hx = Math.round(clamp(p.r, 5, 22)), hz = Math.round(clamp(p.r * .7, 4, 16)), x0 = clamp(p.x, hx + 2, W - hx - 3), z0 = clamp(p.z, hz + 2, D - hz - 3);
    const g = []; for (let z = -hz - 1; z <= hz + 1; z++) for (let x = -hx - 1; x <= hx + 1; x++) g.push(this.terrY(x0 + x, z0 + z)); g.sort((q, s) => q - s);
    const colH = Math.round(clamp(hx * .75, 5, 13)), rise = Math.ceil(hz / 2) + 1, y0 = clamp(g[(g.length * .7) | 0], 2, H - colH - rise - 8);
    w.emit('rumble', x0, y0, z0, .6, { dur: 2 }); w.emit('holy', x0, y0, z0, .8); this.life.impulse(x0, y0, z0, hx + 2, 0, .3, 0);
    // Foundations: fill hollows, and clear hills and trees out of the space.
    for (let z = -hz - 1; z <= hz + 1; z++) { for (let x = -hx - 1; x <= hx + 1; x++) { const X = x0 + x, Z = z0 + z; for (let y = this.terrY(X, Z) + 1; y <= y0; y++) w.set(X, Math.max(1, y), Z, m.marble); w.set(X, y0, Z, m.marble); for (let y = y0 + 1; y < Math.min(H, y0 + colH + rise + 5); y++) if (a[idx(X, y, Z)] && a[idx(X, y, Z)] !== m.bedrock) w.set(X, y, Z, 0); } yield z % 2 ? 1 : 0; }
    const step = (n, len) => { const k = Math.max(2, Math.round(len * 2 / 4)); for (let q = 0; q <= k; q++) if (Math.round(-len + q * 2 * len / k) === n) return true; return false; };
    const cx = hx - 1, cz = hz - 1, top = y0 + 1 + colH;
    for (let y = y0 + 1; y <= top + rise + 1; y++) {
      for (let z = -hz; z <= hz; z++) for (let x = -hx; x <= hx; x++) {
        const X = x0 + x, Z = z0 + z, edge = Math.abs(x) === cx || Math.abs(z) === cz, inside = Math.abs(x) <= cx && Math.abs(z) <= cz; let id = 0;
        if (y === y0 + 1) id = inside ? ((x + z) & 1 && Math.abs(x) < cx - 1 && Math.abs(z) < cz - 1 ? m.basalt : m.marble) : 0;
        else if (y < top) { if (edge && inside && ((Math.abs(z) === cz && step(x, cx)) || (Math.abs(x) === cx && step(z, cz)))) id = y === top - 1 ? m.gold : m.marble; }
        else if (y === top) id = Math.abs(x) === hx || Math.abs(z) === hz ? m.marble : edge || inside && Math.abs(z) > 1 ? m.marble : 0;
        else { const k = (y - top) * 2, e = hz + 1 - k; if (Math.abs(z) <= e && (Math.abs(z) > e - 2 || Math.abs(x) === cx)) id = m.marble; if (e <= 0 && Math.abs(z) <= 0 && e > -2) id = m.gold; }
        // Altar.
        if (Math.abs(x) <= 1 && Math.abs(z) <= 1) { if (y === y0 + 2 || (y === y0 + 3 && x === 0 && z === 0)) id = m.gold; if (y === y0 + 4 && x === 0 && z === 0) id = m.lightstone; }
        if (y === y0 + 2 && Math.abs(x) === cx - 2 && Math.abs(z) === cz - 2) id = m.lightstone;
        if (id) w.set(X, y, Z, id);
      }
      w.emit('build', x0, y, z0, .8); if (y % 3 === 0) w.emit('chime', x0, y, z0, .5); yield 7;
    }
    for (let k = 0; k < 40; k++) this.spot(x0, z0, hx, (x, z) => this.air(x, Math.min(H - 2, top + rise + 3 + ri(4)), z, m.fairydust));
    w.emit('holy', x0, top, z0, 1.2);
  }

  // ---- manna ----
  *job_manna(p) {
    const w = this.w, r = clamp(p.r, 3, 40), T = 300, n = Math.min(12, r * r * .02 * p.s + .6); w.emit('holy', p.x, p.y + 15, p.z, .8); let owed = 0;
    for (let t = 0; t < T; t++) {
      for (owed += n; owed > 1; owed--) this.spot(p.x, p.z, r, (x, z) => {
        const y = Math.min(H - 3, w.surfaceY(x, z) + 16 + ri(14)), k = R();
        if (k < .34) this.air(x, y, z, m.fairydust); else this.toss(k < .6 ? m.seed : k < .82 ? m.golddust : m.honey, x + .5, y, z + .5, (R() - .5) * .08, .1, (R() - .5) * .08);
      });
      if (t % 40 === 0) w.emit('chime', p.x, p.y + 8, p.z, .6); if (t % 100 === 50) this.life.heal(p.x, p.y, p.z, r);
      yield 1;
    }
  }

  // ---- drawing ----
  writeBoxes(arr, o) {
    const cap = arr.length - BOX, box = (x, y, z, s, yaw, r, g, b, e, al) => { if (o > cap) return; arr[o] = x; arr[o + 1] = y; arr[o + 2] = z; arr[o + 3] = arr[o + 4] = arr[o + 5] = s; arr[o + 6] = yaw; arr[o + 7] = r; arr[o + 8] = g; arr[o + 9] = b; arr[o + 10] = e; arr[o + 11] = al; o += BOX; };
    const cell = (id, k, x, y, z, s, yaw) => { const q = MATS[id], f = ((k * 7919) % 97) / 97 / 255, c = q.col, d = q.col2; box(x, y, z, s, yaw, c[0] / 255 + (d[0] - c[0]) * f, c[1] / 255 + (d[1] - c[1]) * f, c[2] / 255 + (d[2] - c[2]) * f, q.e, Math.max(.45, q.a)); };
    const h = this.held.hand; if (h) { const p = [0, 0, 0]; for (let k = 0; k < h.cnt; k++) { this.handPos(h, k, p); cell(h.mat[k], k, p[0], p[1], p[2], .92, h.spin); } }
    for (const b of this.bodies) {
      if (!b.cells) continue; const c = Math.cos(b.spin), s = Math.sin(b.spin), C = b.cells;
      for (let k = 0; k < C.length; k += 4) { const y = C[k + 1] * c - C[k + 2] * s, z = C[k + 1] * s + C[k + 2] * c, hot = C[k + 3]; box(b.x + C[k], b.y + y, b.z + z, 1.15, b.spin, .35 + hot * .65, .12 + hot * .35, .06, .4 + hot * 3, 1); }
    }
    for (const q of this.holes) {
      for (let k = 0; k < 3; k++) box(q.x, q.y, q.z, q.r * 1.25, q.spin + k * TAU / 12, 0, 0, 0, 0, 1);
      for (let k = 0; k < 90; k++) { const f = (k * .618) % 1, d = q.r * (1.3 + f * 1.5), t = k * 2.4 + q.spin * (3 - f * 1.6); box(q.x + Math.cos(t) * d, q.y + Math.sin(t) * d * .22, q.z + Math.sin(t) * d, .28 + q.r * .05, t, 1, .5 + .4 * (1 - f), .25 + .6 * (1 - f), 3.2 - f * 2, .9); }
      const P = q.P; for (let i = 0; i < P.n; i++) cell(P.mat[i], i, P.x[i], P.y[i], P.z[i], .85, i + q.spin * 2);
    }
    return o;
  }
}
