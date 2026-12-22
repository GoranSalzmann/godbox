// Particles, lights, bolts, flashes and shake. Units: cells and seconds. No allocation per frame, only per event.
import { W, H, D, BOX } from './constants.js';
import { MATS, MID } from './materials.js';

const CAP = 6800, EXTRA = 360, S = 19; // particle cap, extra rows for pillars etc., stride
// row: 0-2 pos  3-5 vel  6 size  7 life left  8 life max  9-11 rgb  12 emissive  13 alpha  14 gravity  15 drag  16 flags  17 yaw  18 aux
const COL = 1,       // collides with the grid
  SPLAT = 2,         // on contact dies in a tiny splash
  DIE = 4,           // on contact just dies
  GROW = 8,          // swells while it fades (smoke, dust)
  SHRINK = 16,
  COOL = 32,         // white hot -> orange -> dark
  TWINKLE = 64,
  VSTREAK = 128,     // tall thin box
  HSTREAK = 256,     // long box along the horizontal velocity
  TRAIL = 512,       // sheds sparks
  SWAY = 1024,       // wanders like a leaf
  ORBIT = 2048,      // rides tornado `aux`
  PULL = 4096,       // spirals into hole `aux`
  LIQ = 8192,        // lives only inside liquid (bubbles)
  FADEIN = 16384,
  SPIN = 32768;
const LIQUID = new Uint8Array(256), BLOCK = new Uint8Array(256), THIN = new Uint8Array(256);
for (const m of MATS) { LIQUID[m.id] = m.p === 'liquid' ? 1 : 0; BLOCK[m.id] = m.p === 'solid' || m.p === 'powder' || m.p === 'liquid' ? 1 : 0; THIN[m.id] = m.p === 'empty' || m.p === 'gas' ? 1 : 0; }
const TAU = Math.PI * 2, R = Math.random, rr = (a, b) => a + R() * (b - a), sr = a => (R() - .5) * 2 * a;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v, num = (v, d) => Number.isFinite(v) ? v : d;
const EMPTY = [];
const HUES = [[1, .25, .3], [1, .75, .2], [.35, 1, .45], [.3, .65, 1], [.8, .4, 1], [1, .45, .8], [.4, 1, 1], [1, .95, .8]];
export function colour(c, d) {
  if (!c || c.length < 3) return d;
  const r = num(+c[0], 1), g = num(+c[1], 1), b = num(+c[2], 1), k = Math.max(r, g, b) > 1.001 ? 1 / 255 : 1;
  return [clamp(r * k, 0, 1), clamp(g * k, 0, 1), clamp(b * k, 0, 1)];
}

export class Fx {
  constructor() {
    this.P = new Float32Array(CAP * S); this.n = 0; this.steal = 0;
    this.boxes = new Float32Array((CAP + EXTRA) * BOX); this.nboxes = 0;
    this.lights = []; this.bolts = []; this.flash = 0; this.distort = null; this.storm = 0; this.night = 0;
    this._dist = { x: 0, y: 0, z: 0, r: 0, strength: 0 };
    this.lp = Array.from({ length: 64 }, () => ({ x: 0, y: 0, z: 0, r: 0, g: 0, b: 0, radius: 0, life: 0, max: 1, R: 0, G: 0, B: 0, rad: 0, flick: 0, v: 0 }));
    this.live = []; this.shakers = []; this.emitters = []; this.pillars = [];
    this.orb = new Float32Array(8 * 4); this.norb = 0; this.hole = new Float32Array(4 * 4); this.nhole = 0;
    this.time = 0; this.k = 1; this.hold = 0; this.gust = 0; this.lastTs = null; this.glow = 0;
    this.right = [1, 0, 0]; this.target = [W / 2, 30, D / 2]; this.zoom = 190;
  }

  // ---- primitives
  p(x, y, z, vx, vy, vz, s, life, r, g, b, e, a, grav, drag, fl, aux = 0) {
    let i = this.n;
    if (i >= CAP) { this.steal = (this.steal + 37) % CAP; i = this.steal; } else this.n++;
    const P = this.P, o = i * S;
    P[o] = x; P[o + 1] = y; P[o + 2] = z; P[o + 3] = vx; P[o + 4] = vy; P[o + 5] = vz; P[o + 6] = s; P[o + 7] = P[o + 8] = life;
    P[o + 9] = r; P[o + 10] = g; P[o + 11] = b; P[o + 12] = e; P[o + 13] = a; P[o + 14] = grav; P[o + 15] = drag; P[o + 16] = fl; P[o + 17] = fl & HSTREAK ? Math.atan2(vx, vz) : R() * 6.28; P[o + 18] = aux;
  }
  cnt(n) { return Math.max(1, Math.round(n * this.k)); }
  light(x, y, z, r, g, b, radius, life, flick = 0) {
    let best = this.lp[0];
    for (const l of this.lp) { if (l.life <= 0) { best = l; break; } if (l.life < best.life) best = l; }
    best.x = x; best.y = y; best.z = z; best.R = r; best.G = g; best.B = b; best.rad = radius; best.life = best.max = life; best.flick = flick;
  }
  near(x, y, z) { const t = this.target, d = Math.hypot(x - t[0], y - t[1], z - t[2]); return clamp(this.zoom / 130, .3, 1.3) / (1 + (d / 80) * (d / 80)); }
  shake(e, amt, dur) { if (this.shakers.length < 24) this.shakers.push({ x: e.x, y: e.y, z: e.z, amt, t: dur, dur }); }
  pillar(x, y, z, w, r, g, b, life, top = 130) { if (this.pillars.length > 14) this.pillars.shift(); this.pillars.push({ x, y, z, w, r, g, b, t: life, life, top }); }
  emitter(kind, e, r, dur) { if (this.emitters.length < 40) this.emitters.push({ kind, x: e.x, y: e.y, z: e.z, r, t: 0, dur, acc: 0 }); }
  puff(x, y, z, n, spread, sp, up, s, life, r, g, b, a) {
    n = this.cnt(n);
    for (let i = 0; i < n; i++) { const c = rr(.85, 1.12); this.p(x + sr(spread), y + sr(spread * .5), z + sr(spread), sr(sp), up * rr(.4, 1.2), sr(sp), s * rr(.6, 1.4), life * rr(.6, 1.3), r * c, g * c, b * c, 0, a, -2, 1.4, GROW | SPIN); }
  }
  sparks(x, y, z, n, sp, s, life, r, g, b, fl = COL | COOL, grav = 55) {
    n = this.cnt(n);
    for (let i = 0; i < n; i++) { const a = R() * TAU, u = sr(1), q = Math.sqrt(1 - u * u), v = sp * rr(.35, 1.1); this.p(x, y, z, Math.cos(a) * q * v, Math.abs(u) * v + sp * .25, Math.sin(a) * q * v, s * rr(.6, 1.3), life * rr(.5, 1.2), r, g, b, 3, 1, grav, .5, fl | SHRINK); }
  }
  ring(x, y, z, n, sp, s, life, r, g, b, e, a, drag, up = 0) {
    n = this.cnt(n); const o = R() * TAU;
    for (let i = 0; i < n; i++) { const t = o + i / n * TAU, v = sp * rr(.9, 1.06); this.p(x + Math.cos(t), y + rr(0, 1.2), z + Math.sin(t), Math.cos(t) * v, up * R(), Math.sin(t) * v, s * rr(.7, 1.3), life * rr(.7, 1.1), r, g, b, e, a, 0, drag, GROW | SPIN); }
  }
  motes(x, y, z, n, rad, up, s, life, r, g, b, e = 2.4) {
    n = this.cnt(n);
    for (let i = 0; i < n; i++) { const t = R() * TAU, q = Math.sqrt(R()) * rad; this.p(x + Math.cos(t) * q, y + rr(-1, 3), z + Math.sin(t) * q, sr(1.5), up * rr(.4, 1.3), sr(1.5), s * rr(.6, 1.4), life * rr(.6, 1.3), r, g, b, e, .95, -3, .5, TWINKLE | SWAY | FADEIN); }
  }
  bolt(x, y, z, top, width, r, g, b, life) {
    const mk = (ax, ay, az, bx, by, bz, seg, jag, w, dep) => {
      const pts = [ax, ay, az]; let ox = 0, oz = 0;
      for (let i = 1; i <= seg; i++) {
        const t = i / seg, env = Math.sin(Math.PI * Math.min(t * .95 + .05, 1)); ox = ox * .75 + sr(jag); oz = oz * .75 + sr(jag);
        const px = ax + (bx - ax) * t + ox * env, py = ay + (by - ay) * t + sr(.6) * env, pz = az + (bz - az) * t + oz * env;
        pts.push(px, py, pz);
        if (dep && i < seg - 1 && R() < (dep > 1 ? .28 : .15)) { const L = rr(12, 34) * (dep > 1 ? 1 : .5), t2 = R() * TAU; mk(px, py, pz, px + Math.cos(t2) * L, py - L * rr(.5, 1.1), pz + Math.sin(t2) * L, 6, jag * .7, w * .45, dep - 1); }
      }
      this.bolts.push({ pts, width: w, r, g, b, a: 1, t: life, life, d: dep });
    };
    if (this.bolts.length > 60) return;
    mk(x + sr(18), top, z + sr(18), x, y, z, 20, 4, width, 2);
  }

  // a rough ball of hot spinning blocks, so that a flash never reads as one big cube
  ball(x, y, z, r, n, life, cr, cg, cb) { for (let i = 0; i < n; i++) { const u = 1 - 2 * (i + .5) / n, a = i * 2.39996 + R(), w = Math.sqrt(1 - u * u), d = r * rr(.3, .6); this.p(x + Math.cos(a) * w * d, y + u * d, z + Math.sin(a) * w * d, Math.cos(a) * w * r, u * r + 1, Math.sin(a) * w * r, r * rr(.35, .7), life * rr(.6, 1.1), cr, cg, cb, 4, .9, 0, 2, SHRINK | SPIN); } }

  // ---- events
  onEvents(events, camera) {
    if (!events || !events.length) return;
    this.sense(camera);
    const seen = {}; let heavy = 0; for (const e of events) if (e && EV[e.type]) seen[e.type] = (seen[e.type] || 0) + 1, heavy += e.type === 'explosion' || e.type === 'firework' ? 1 : .15;
    const base = clamp(9 / Math.max(heavy, 1), .18, 1) * (this.n > CAP * .7 ? .5 : 1);
    const q = this.q || (this.q = {});
    for (const e of events) {
      const f = e && EV[e.type]; if (!f) continue;
      this.k = base / Math.sqrt(Math.max(1, seen[e.type] / 3)); // a flood of one kind must not evict the rest
      Object.assign(q, { x: num(e.x, W / 2) + .5, y: num(e.y, 30) + .5, z: num(e.z, D / 2) + .5, e });
      f(this, q, clamp(num(e.power, 1), 0, 100), e);
    }
    this.k = 1;
  }
  sense(cam) {
    if (!cam) return; const s = cam.s || cam; if (s.target) this.target = s.target;
    this.zoom = num(s.dist, 190); if (cam.right) this.right = cam.right;
  }

  firework(q, power, c) {
    const x = q.x, y = q.y, z = q.z, v = 20 + 7 * clamp(power, .5, 4), kind = R() * 7 | 0, c2 = HUES[R() * HUES.length | 0], rt = this.right;
    const star = (vx, vy, vz, col, life = 1.5, s = .7, fl = TRAIL, g = 9) => this.p(x, y, z, vx, vy, vz, s, life * rr(.8, 1.15), col[0], col[1], col[2], 3.2, 1, g, 1.3, fl | SHRINK | TWINKLE);
    const sphere = (n, sp, col, life, s, fl, g) => { n = this.cnt(n); for (let i = 0; i < n; i++) { const u = 1 - 2 * (i + .5) / n, a = i * 2.39996, w = Math.sqrt(1 - u * u); star(Math.cos(a) * w * sp, u * sp, Math.sin(a) * w * sp, col, life, s, fl, g); } };
    if (kind === 0) { sphere(110, v, c); sphere(45, v * .5, c2, 1.2, .55, 0); }                    // peony with a second heart
    else if (kind === 1) { sphere(70, v * .8, [1, .75, .35], 2.6, .6, TRAIL, 16); }                // willow
    else if (kind === 2) {                                                                        // ringed planet
      sphere(50, v * .5, c2, 1.3, .8, 0); const n = this.cnt(70), tx = sr(.6), tz = sr(.6);
      for (let i = 0; i < n; i++) { const a = i / n * TAU, cx = Math.cos(a), cz = Math.sin(a); star(cx * v * 1.15, (cx * tx + cz * tz) * v, cz * v * 1.15, c); }
    } else if (kind === 3) {                                                                      // heart, facing the viewer
      const n = this.cnt(80); for (let i = 0; i < n; i++) { const a = i / n * TAU, h = Math.sin(a) ** 3 * v * 1.1, u = (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) / 15 * v; star(rt[0] * h, u + 2, rt[2] * h, c, 1.7, .8, 0, 5); }
    } else if (kind === 4) {                                                                      // palm: a few thick arms
      const n = this.cnt(13); for (let i = 0; i < n; i++) { const a = i / n * TAU, up = rr(.2, .9); for (let j = 0; j < 7; j++) star(Math.cos(a) * v * (.5 + j * .09), up * v * (.6 + j * .07), Math.sin(a) * v * (.5 + j * .09), j > 4 ? c2 : c, 1.7, .85, TRAIL, 18); }
    } else if (kind === 5) {                                                                      // five-pointed star, facing the viewer
      const n = this.cnt(90); for (let i = 0; i < n; i++) { const f = i / n * 10, k = f | 0, t = f - k, a0 = k / 10 * TAU, a1 = (k + 1) / 10 * TAU, r0 = k % 2 ? .45 : 1.15, r1 = k % 2 ? 1.15 : .45, h = Math.sin(a0) * r0 * (1 - t) + Math.sin(a1) * r1 * t, u = Math.cos(a0) * r0 * (1 - t) + Math.cos(a1) * r1 * t; star(rt[0] * h * v, u * v, rt[2] * h * v, c, 1.6, .75, 0, 4); }
    } else { sphere(90, v, c, 1.1, .6, 0); const n = this.cnt(70); for (let i = 0; i < n; i++) this.p(x + sr(v * .55), y + sr(v * .55), z + sr(v * .55), sr(5), sr(5), sr(5), .5, rr(.9, 2), 1, .95, .8, 4, 1, 5, 1, TWINKLE | FADEIN | SHRINK); } // crackle
    this.light(x, y, z, c[0] * 2.2, c[1] * 2.2, c[2] * 2.2, 60, .9);
    this.p(x, y, z, 0, 0, 0, 4, .18, 1, 1, 1, 4, .9, 0, 0, SHRINK); this.flash = Math.max(this.flash, .05);
  }

  // ---- per frame
  update(dt, power, stats, mirror, camera, night) {
    dt = clamp(num(dt, 0), 0, .05); this.time += dt; this.sense(camera);
    const nt = num(night, num(stats?.night, num(this.night, 0)));
    power = Array.isArray(power) ? power : EMPTY;
    this.k = this.n > CAP * .85 ? .3 : this.n > CAP * .6 ? .65 : 1;
    this.live.length = 0; let row = 0; this.norb = this.nhole = 0;
    let storm = 0, distort = null;
    for (const s of power) {
      if (!s || !Number.isFinite(s.x + s.z)) continue;
      const f = PW[s.type]; if (!f) continue;
      const q = this.sq || (this.sq = {}); q.x = s.x; q.y = num(s.y, 40); q.z = s.z; q.r = clamp(num(s.r, 10), 1, 120); q.p = clamp(num(s.power, 1), 0, 4); q.n = Math.min(1.5, q.p); q.t = clamp(num(s.t, .5), 0, 1); q.s = s;
      if (s.type === 'rain') storm = Math.max(storm, .75); else if (s.type === 'blizzard') storm = Math.max(storm, .85); else if (s.type === 'tornado') storm = Math.max(storm, .55); else if (s.type === 'tsunami') storm = Math.max(storm, .3);
      if (s.type === 'blackhole') { const o = this._dist; o.x = q.x; o.y = q.y; o.z = q.z; o.r = q.r; o.strength = Math.min(1, .25 + q.t * 20); distort = o; }
      row = f(this, q, dt, row, mirror) ?? row;
    }
    this.distort = distort; this.gust = Math.max(0, this.gust - dt * .35);
    storm = Math.max(storm, this.gust); this.storm += (storm - this.storm) * (1 - Math.exp(-dt * 1.2)); if (this.storm < .001) this.storm = 0;
    // flash
    if (this.hold > 0) this.hold -= dt; else this.flash = this.flash < .004 ? 0 : this.flash * Math.exp(-dt * 5);
    // timed emitters
    for (let i = this.emitters.length - 1; i >= 0; i--) { const m = this.emitters[i]; m.t += dt; if (m.t >= m.dur) { this.emitters[i] = this.emitters[this.emitters.length - 1]; this.emitters.pop(); } else EM[m.kind](this, m, dt, m.t / m.dur); }
    // shake: held up against the camera's own decay
    let want = 0;
    for (let i = this.shakers.length - 1; i >= 0; i--) { const s = this.shakers[i]; s.t -= dt; if (s.t <= 0) { this.shakers[i] = this.shakers[this.shakers.length - 1]; this.shakers.pop(); } else want += s.amt * Math.min(1, s.t / s.dur * 1.6) * this.near(s.x, s.y, s.z); }
    if (camera) { want = Math.min(5, want); camera.shake = Math.min(5, Math.max(num(camera.shake, 0), want)); }
    // bolts
    let nb = 0;
    for (let i = 0; i < this.bolts.length; i++) { const b = this.bolts[i]; b.t -= dt; if (b.t <= 0) continue; const t = b.t / b.life; b.a = clamp(t * 1.5, 0, 1) * (R() < .3 ? .35 : 1); this.bolts[nb++] = b; }
    this.bolts.length = nb;
    if (mirror && dt > 0) this.ambient(dt, mirror, nt, stats);
    row = this.drawPillars(dt, row);
    this.nboxes = this.sim(dt, mirror, row);
    this.pickLights(dt);
  }
  rows(row, x, y, z, sx, sy, sz, yaw, r, g, b, e, a) { // extra (non-particle) row
    if (row >= EXTRA) return row; const B = this.boxes, o = row * BOX;
    B[o] = x; B[o + 1] = y; B[o + 2] = z; B[o + 3] = sx; B[o + 4] = sy; B[o + 5] = sz; B[o + 6] = yaw; B[o + 7] = r; B[o + 8] = g; B[o + 9] = b; B[o + 10] = e; B[o + 11] = a; return row + 1;
  }
  column(row, x, y0, y1, z, w, r, g, b, a) {
    const h = Math.max(.5, y1 - y0), m = y0 + h / 2, t = this.time;
    row = this.rows(row, x, m, z, w * .3, h, w * .3, t * 2, 1, 1, .95, 4, a);
    row = this.rows(row, x, m, z, w * .62, h, w * .62, -t * 1.3, (r + 1) / 2, (g + 1) / 2, (b + 1) / 2, 2.6, a * .4);
    return this.rows(row, x, m, z, w, h, w, t * .7, r, g, b, 1.8, a * .2);
  }
  drawPillars(dt, row) {
    const L = this.pillars; let n = 0;
    for (let i = 0; i < L.length; i++) { const q = L[i]; q.t -= dt; if (q.t <= 0) continue; const t = q.t / q.life, env = Math.min(1, (1 - t) * 8, t * 2.5); row = this.column(row, q.x, q.y, q.top, q.z, q.w * (.4 + .6 * env), q.r, q.g, q.b, env * .5); L[n++] = q; }
    L.length = n; return row;
  }
  sim(dt, mir, row) {
    const P = this.P, B = this.boxes, orb = this.orb, hole = this.hole, T = this.time; let i = 0, o = 0, w = row * BOX;
    while (i < this.n) {
      let life = P[o + 7] - dt; const fl = P[o + 16];
      let x = P[o], y = P[o + 1], z = P[o + 2], vx = P[o + 3], vy = P[o + 4], vz = P[o + 5];
      if (fl & (ORBIT | PULL)) {
        if (fl & ORBIT) {
          const c = P[o + 18] * 4; if (P[o + 18] < this.norb) {
            const dx = x - orb[c], dz = z - orb[c + 2], d = Math.hypot(dx, dz) + .01, h = Math.max(0, y - orb[c + 1]), rad = orb[c + 3] * (.22 + h * .022) + Math.sin(P[o + 17] * 7) * 1.5, sp = 26 + 260 / (d + 4), k = (rad - d) * 3 / d;
            vx = -dz / d * sp + dx * k; vz = dx / d * sp + dz * k;
          }
        } else if (P[o + 18] < this.nhole) {
          const c = P[o + 18] * 4, dx = x - hole[c], dy = y - hole[c + 1], dz = z - hole[c + 2], d = Math.hypot(dx, dy, dz) + .01, sp = 12 + 190 / (d + 2), inn = 5 + 70 / (d + 3);
          vx = -dz / d * sp - dx / d * inn; vz = dx / d * sp - dz / d * inn; vy = -dy * 2.2 - dy / d * inn * .3;
          if (d < hole[c + 3] * .95) life = 0;
        }
      } else {
        const dr = 1 - P[o + 15] * dt; vx *= dr; vz *= dr; vy = vy * dr - P[o + 14] * dt;
        if (fl & SWAY) { const ph = T * 2.2 + P[o + 17] * 5; vx += Math.sin(ph) * 6 * dt; vz += Math.cos(ph * 1.13) * 6 * dt; }
      }
      const nx = x + vx * dt, ny = y + vy * dt, nz = z + vz * dt;
      if (fl & (COL | SPLAT | DIE | LIQ) && mir) {
        if (nx >= 0 && nz >= 0 && ny >= 0 && nx < W && nz < D && ny < H) {
          const m = mir[((nx | 0) + W * ((nz | 0) + D * (ny | 0))) << 1];
          if (fl & LIQ) { if (!LIQUID[m]) life = 0; }
          else if (BLOCK[m]) {
            if (fl & COL) { if (vy < 0) { vy = -vy * .32; vx *= .6; vz *= .6; } else { vx = -vx * .4; vz = -vz * .4; } P[o + 7] = life; }
            else { life = 0; if (fl & SPLAT && R() < .35 && this.n < CAP * .9) this.p(x, y + .3, z, sr(5), rr(4, 9), sr(5), .28, .22, .75, .85, 1, .15, .6, 50, 0, 0); }
          } else { x = nx; y = ny; z = nz; }
          if (fl & LIQ) { x = nx; y = ny; z = nz; }
        } else { x = nx; y = ny; z = nz; if (y < -12) life = 0; }
      } else { x = nx; y = ny; z = nz; }
      if (!(life > 0)) { // swap with the last
        const l = (--this.n) * S; if (l !== o) for (let j = 0; j < S; j++) P[o + j] = P[l + j];
        // a swapped-in row has not been stepped yet, so it is handled on the next pass of the loop
        continue;
      }
      P[o] = x; P[o + 1] = y; P[o + 2] = z; P[o + 3] = vx; P[o + 4] = vy; P[o + 5] = vz; P[o + 7] = life;
      const t = life / P[o + 8]; let s = P[o + 6], r = P[o + 9], g = P[o + 10], b = P[o + 11], e = P[o + 12], a = P[o + 13];
      if (fl & GROW) { s *= 1 + (1 - t) * 1.7; a *= t < .7 ? t / .7 : 1; } else if (fl & SHRINK) s *= t < .6 ? t / .6 : 1; else if (t < .3) a *= t / .3;
      if (fl & FADEIN && t > .8) a *= (1 - t) * 5;
      if (fl & COOL) { g *= .25 + t * .75; b *= t * t; e *= .15 + t * .85; r *= .35 + Math.min(.65, t * 1.4); }
      if (fl & TWINKLE) { const k = .55 + .45 * Math.sin(T * 17 + P[o + 17] * 31); e *= k; s *= .75 + .25 * k; }
      if (fl & TRAIL && R() < dt * 26 && this.n < CAP * .92) this.p(x, y, z, vx * .08, vy * .08, vz * .08, P[o + 6] * .55, .5, r, g, b, e * .55, .8, 4, 1, SHRINK);
      let sx = s, sy = s, sz = s;
      if (fl & VSTREAK) { sx = sz = s * .4; sy = s * 7; } else if (fl & HSTREAK) { sx = sy = s * .35; sz = s * 9; }
      B[w] = x; B[w + 1] = y; B[w + 2] = z; B[w + 3] = sx; B[w + 4] = sy; B[w + 5] = sz; B[w + 6] = fl & SPIN ? P[o + 17] + T * 1.5 : P[o + 17];
      B[w + 7] = r; B[w + 8] = g; B[w + 9] = b; B[w + 10] = e > 4 ? 4 : e; B[w + 11] = a > 1 ? 1 : a;
      w += BOX; i++; o += S;
    }
    return w / BOX;
  }
  // lights of this frame: lasting ones were pushed to `live` by PW, timed ones come from the pool; keep the 16 strongest
  frameLight(x, y, z, r, g, b, radius) { let l = (this.fl || (this.fl = Array.from({ length: 24 }, () => ({ x: 0, y: 0, z: 0, r: 0, g: 0, b: 0, radius: 0, v: 0 }))))[this.live.length]; if (!l) return; l.x = x; l.y = y; l.z = z; l.r = r; l.g = g; l.b = b; l.radius = radius; l.v = (r + g + b) * radius; this.live.push(l); }
  pickLights(dt) {
    const L = this.lights, C = this.live;
    for (const l of this.lp) if (l.life > 0) { l.life -= dt; if (l.life <= 0) continue; const t = l.life / l.max, k = t * (l.flick ? 1 - l.flick * R() : 1); l.r = l.R * k; l.g = l.G * k; l.b = l.B * k; l.radius = l.rad * (.6 + .4 * t); l.v = (l.r + l.g + l.b) * l.radius; C.push(l); }
    let n = 0;
    for (; n < 16 && n < C.length; n++) { let b = n; for (let j = n + 1; j < C.length; j++) if (C[j].v > C[b].v) b = j; const t = C[n]; C[n] = C[b]; C[b] = t; L[n] = C[n]; }
    L.length = n;
  }

  // ---- ambient life, a few probes a frame around the camera target
  ambient(dt, mir, night, stats) {
    if (this.n > CAP * .55) return;
    const t = this.target, rad = clamp(this.zoom * .5, 22, 85), probes = 7; this.glow -= dt;
    for (let k = 0; k < probes; k++) {
      const x = (t[0] + sr(rad)) | 0, z = (t[2] + sr(rad)) | 0; if (x < 0 || z < 0 || x >= W || z >= D) continue;
      let y = k < 5 ? H - 1 : R() * H | 0, i = (x + W * (z + D * y)) * 2, m = mir[i];
      if (k < 5) while (y > 0 && THIN[m]) { y--; i -= W * D * 2; m = mir[i]; }
      if (!m) continue;
      this.live1(m, x + R(), y, z + R(), mir, i, night);
    }
  }
  live1(m, x, y, z, mir, i, night) {
    const top = y + 1.2, q = R();
    switch (m) {
      case MID.lava: case MID.molteniron: case MID.moltengold: case MID.moltenglass: case MID.spoutlava:
        if (y < H - 1 && !THIN[mir[i + W * D * 2]]) return;
        if (q < .5) this.p(x, top, z, sr(3), rr(6, 15), sr(3), rr(.3, .6), rr(1, 2.2), 1, .6, .2, 3, 1, 3, .4, COOL | SHRINK | SWAY);
        if (q < .06) this.sparks(x, top, z, 7, 14, .45, .8, 1, .7, .3);
        if (this.glow <= 0) { this.glow = .11; this.light(x, y + 3, z, 1.5, .55, .14, 26, 1.3, .15); } return;
      case MID.fire: case MID.spoutfire: this.p(x, top, z, sr(4), rr(9, 20), sr(4), rr(.25, .5), rr(.7, 1.7), 1, .65, .25, 3, 1, -3, .5, COOL | SHRINK | SWAY); if (this.glow <= 0) { this.glow = .11; this.light(x, y + 3, z, 1.6, .75, .22, 24, .9, .35); } return;
      case MID.holyfire: this.p(x, top, z, sr(3), rr(8, 16), sr(3), .4, 1.4, .6, .8, 1, 3.4, 1, -3, .5, SHRINK | SWAY | TWINKLE); if (this.glow <= 0) { this.glow = .15; this.light(x, y + 3, z, .6, .9, 1.8, 24, .9, .2); } return;
      case MID.plasma: this.sparks(x, top, z, 2, 12, .35, .5, .85, .5, 1, 0, 10); return;
      case MID.grass: case MID.flower: case MID.vine:
        if (night > .45 && q < .16) this.p(x, top + rr(0, 5), z, sr(1.5), rr(.2, 1.4), sr(1.5), .38, rr(3, 6), .75, 1, .3, 3.4, 1, 0, .6, TWINKLE | SWAY | FADEIN);
        else if (night < .4 && m === MID.flower && q < .25) this.p(x, top, z, sr(2), rr(1, 3), sr(2), .3, 4, 1, .75, .85, .1, .9, .6, .5, SWAY | SPIN | FADEIN); return;
      case MID.leaves: if (q < .16) this.p(x, y - .6, z, sr(2), -1, sr(2), rr(.4, .65), 6, .38 + R() * .3, .55, .18, 0, 1, 1.2, .4, SWAY | SPIN); return;
      case MID.water: case MID.saltwater: case MID.holywater: case MID.acid: case MID.slime: {
        const dep = 1 + R() * 9 | 0, y2 = y - dep; if (y2 < 1) return; const j = i - dep * W * D * 2;
        if (LIQUID[mir[j]] && q < .45) this.p(x, y2 + .5, z, sr(.6), rr(3, 6), sr(.6), rr(.25, .55), 4, .8, .95, 1, .35, .55, -1, .3, LIQ);
        if (m === MID.acid && q < .4) this.p(x, top, z, sr(1), 4, sr(1), .4, .9, .7, 1, .3, 1.2, .6, -1, .5, GROW); else if (m === MID.holywater && q < .4) this.motes(x, y, z, 1, 1, 5, .35, 2, .7, .92, 1); return;
      }
      case MID.crystal: case MID.lightstone: case MID.gold: case MID.golddust: if (q < .3) { const c = MATS[m].col; this.p(x, top, z, 0, .5, 0, .4, .6, c[0] / 255 * .5 + .5, c[1] / 255 * .5 + .5, c[2] / 255 * .5 + .5, 4, 1, 0, 0, TWINKLE | FADEIN | SHRINK); } return;
      case MID.fairydust: this.motes(x, y, z, 1, 1, 4, .4, 2, 1, .8, 1); return;
      case MID.snow: case MID.ice: if (q < .1) this.p(x, top - .1, z, 0, 0, 0, .28, .5, 1, 1, 1, 2.5, 1, 0, 0, TWINKLE | FADEIN); return;
      case MID.uranium: this.p(x, top, z, sr(1), rr(2, 5), sr(1), .3, 1.6, .5, 1, .3, 3, .9, 0, .4, TWINKLE | SWAY); if (this.glow <= 0) { this.glow = .2; this.light(x, y + 2, z, .3, 1.1, .2, 16, 1); } return;
      case MID.flesh: if (q < .4) this.p(x, top, z, sr(1.5), rr(1, 4), sr(1.5), .45, 2.6, .45, .05, .3, .6, .8, 0, .4, SWAY | FADEIN); return;
      case MID.tesla: if (q < .8) this.sparks(x, top, z, 3, 11, .28, .3, .7, .7, 1, 0, 0); return;
      case MID.drain: this.p(x + sr(3), top + 3, z + sr(3), 0, -6, 0, .35, .7, .5, .2, .9, 1.6, .9, 0, 0, FADEIN); return;
      case MID.sand: if (this.storm > .2 && q < .5) this.p(x, top, z, rr(8, 16), 1, sr(4), .3, 1.2, .88, .74, .47, 0, .5, 0, .2, FADEIN); return;
    }
  }
}

const radius = (p, e) => clamp(num(e?.r, p), 2, 45); // an explosion's power is its radius
const EV = {
  explosion(f, q, p, e) {
    const r = radius(p, e), { x, y, z } = q, k = Math.sqrt(r);
    f.ball(x, y, z, r * .8, f.cnt(7 + r * .6), .2, 1, .95, .8);
    const n = f.cnt(18 * k); for (let i = 0; i < n; i++) { const v = r * 2.6; f.p(x + sr(r * .3), y + sr(r * .3), z + sr(r * .3), sr(v), rr(-.2, 1) * v, sr(v), r * rr(.16, .34), rr(.35, .9), 1, .72, .3, 3.4, .95, -10, 3.4, COOL | GROW | SPIN); }
    f.sparks(x, y, z, 26 * k, 16 + r * 3.4, .5, 1.5, 1, .85, .5); if (r > 7) f.sparks(x, y, z, 5 * k, 18 + r * 2.6, .9, 1.8, 1, .8, .4, COL | COOL | TRAIL, 42);
    f.ring(x, y - r * .2, z, 13 * k, 12 + r * 4.2, .5 + r * .11, .95, .62, .55, .47, 0, .5, 2.6, 4);
    f.puff(x, y + r * .3, z, 5 * k, r * .5, r * .8, 7 + r * .5, .9 + r * .16, 2.2, .24, .22, .22, .5);
    f.light(x, y + 1, z, 3.4, 2, .9, 14 + r * 4.5, .3 + r * .035); f.shake(q, r * .15, .25 + r * .02); if (r > 9) f.flash = Math.max(f.flash, clamp(r * .012, 0, .35) * f.near(x, y, z));
  },
  nuke(f, q, p, e) {
    const { x, y, z } = q; f.flash = 1; f.hold = .45; f.shake(q, 6.5, 5.5);
    f.ball(x, y, z, 17, 70, 1.3, 1, .95, .82); f.ball(x, y, z, 24, 60, .9, 1, .7, .35); f.ring(x, y + 2, z, 240, 105, 2.6, 1.7, 1, .93, .82, 1.4, .6, .35, 2); f.ring(x, y + 5, z, 150, 66, 3.6, 2.6, .72, .62, .52, 0, .55, .5, 9);
    f.sparks(x, y, z, 320, 85, .9, 2.6, 1, .85, .5); f.sparks(x, y, z, 50, 70, 1.2, 3, 1, .8, .4, COL | COOL | TRAIL, 34);
    f.light(x, y + 10, z, 6, 4.6, 3, 220, 2.2); f.light(x, y + 34, z, 3.4, 1.5, .5, 150, 7, .12); f.emitter('mushroom', q, 30, 5.5);
  },
  lightning(f, q, p) {
    const { x, y, z } = q; f.bolt(x, y, z, 132, .9 + .25 * Math.min(p, 3), .78, .86, 1, .42); f.flash = Math.max(f.flash, .3 + .25 * f.near(x, y, z)); f.gust = Math.max(f.gust, .5);
    f.sparks(x, y, z, 50, 30, .4, .8, .8, .9, 1, COL, 60); f.ring(x, y, z, 26, 30, .6, .4, .7, .85, 1, 2.4, .7, 3); f.p(x, y, z, 0, 0, 0, 5, .16, 1, 1, 1, 4, .9, 0, 0, SHRINK); f.puff(x, y, z, 7, 1.5, 3, 7, 1, 1.6, .3, .3, .33, .5);
    f.light(x, y + 5, z, 3, 3.6, 5, 95, .38, .5); f.light(x, y + 50, z, 1.6, 2, 3, 130, .25, .5); f.shake(q, 1.3, .3);
  },
  impact(f, q, p, e) {
    const r = clamp(num(e.r, 7 * p), 1.5, 24), { x, y, z } = q; f.ball(x, y, z, r * .6, 9, .3, 1, .8, .5); f.ring(x, y, z, 50, 22 + r * 3, .8 + r * .1, 1.1, .6, .5, .4, 0, .6, 2, 6); f.sparks(x, y, z, 80, 24 + r * 2.4, .75, 1.7, 1, .7, .3);
    const n = f.cnt(36); for (let i = 0; i < n; i++) f.p(x + sr(r * .4), y, z + sr(r * .4), sr(9), rr(24, 48 + r), sr(9), rr(.5, 1.2), 2, .36, .29, .23, 0, 1, 52, .2, COL | SPIN); // ejecta curtain
    f.light(x, y + 3, z, 3.4, 1.7, .6, 40 + r * 3, .8); f.shake(q, 1 + r * .16, .6); f.flash = Math.max(f.flash, .14 * f.near(x, y, z));
  },
  meteor(f, q) { f.ball(q.x, q.y, q.z, 4, 8, .4, 1, .75, .4); f.sparks(q.x, q.y, q.z, 40, 26, .8, 1.2, 1, .7, .3, COOL, 10); f.light(q.x, q.y, q.z, 3, 1.5, .5, 110, .9); },
  sizzle(f, q) { f.puff(q.x, q.y + 1, q.z, 6, 1, 2.5, 9, .7, 1.4, .93, .96, 1, .42); f.sparks(q.x, q.y, q.z, 2, 8, .25, .4, 1, .8, .5); },
  freeze(f, q) { const n = f.cnt(12); for (let i = 0; i < n; i++) f.p(q.x + sr(2), q.y + rr(0, 2), q.z + sr(2), sr(4), rr(1, 6), sr(4), rr(.2, .45), rr(.6, 1.4), .75, .93, 1, 2.6, 1, 8, 1.2, TWINKLE | SPIN | SHRINK); f.puff(q.x, q.y, q.z, 2, 1, 3, .5, .8, 1.2, .8, .92, 1, .25); },
  ignite(f, q) { f.sparks(q.x, q.y + .5, q.z, 7, 13, .35, .7, 1, .8, .4, COOL, 15); f.p(q.x, q.y + .5, q.z, 0, 5, 0, 1.6, .22, 1, .7, .3, 3.5, .7, 0, 0, SHRINK | COOL); f.light(q.x, q.y + 2, q.z, 1.5, .75, .2, 18, .4, .3); },
  holy(f, q, p) { const r = clamp(2 + p * 1.5, 2, 16); f.motes(q.x, q.y, q.z, 12 + r * 5, r, 11, .5, 2, 1, .85, .4); if (p >= .7 && f.time > (f.nextHoly || 0)) { f.nextHoly = f.time + .5; f.pillar(q.x, q.y, q.z, 2 + r * .45, 1, .88, .5, 1.6); } f.ring(q.x, q.y, q.z, 14 + r * 2, r * 4 + 6, .5, .8, 1, .9, .55, 2.2, .7, 2.6); f.light(q.x, q.y + 6, q.z, 2, 1.6, .75, 28 + r * 3, 1.5); },
  answered(f, q) { f.pillar(q.x, q.y, q.z, 7, 1, .9, .55, 3.4); f.pillar(q.x, q.y, q.z, 13, 1, .8, .35, 2.4); f.motes(q.x, q.y, q.z, 170, 11, 15, .6, 3.2, 1, .87, .42, 3); for (let i = 0; i < 3; i++) f.ring(q.x, q.y + i * 2, q.z, 60, 16 + i * 13, .7, 1.4, 1, .9, .5, 2.6, .8, 1.5); f.light(q.x, q.y + 12, q.z, 3, 2.4, 1.1, 90, 3); f.emitter('gold', q, 9, 2.6); f.flash = Math.max(f.flash, .12); },
  prayer(f, q) { f.pillar(q.x, q.y, q.z, 1.6, .7, .85, 1, 4, q.y + 34); f.motes(q.x, q.y, q.z, 26, 2.5, 9, .4, 3, .7, .88, 1); f.light(q.x, q.y + 4, q.z, .8, 1.1, 1.6, 24, 3); },
  worship(f, q) { f.motes(q.x, q.y + 1, q.z, 5, 1.5, 8, .35, 2.2, 1, .85, .45); },
  birth(f, q, p, e) { if (e.kind === 'tree') { f.motes(q.x, q.y, q.z, 9, 1.6, 6, .4, 1.2, .5, 1, .4, 1.6); return; } f.motes(q.x, q.y, q.z, 14, 1.6, 6, .38, 1.3, 1, .7, .8); f.ring(q.x, q.y, q.z, 16, 9, .3, .6, 1, .85, .7, 2.2, .9, 2.4); f.light(q.x, q.y + 2, q.z, 1.3, .9, .8, 16, .7); },
  death(f, q, p, e) {
    const k = e.kind; if (k === 'demon') { f.sparks(q.x, q.y + 1, q.z, 45, 20, .5, 1.1, 1, .4, .15); f.puff(q.x, q.y, q.z, 9, 1.5, 4, 9, 1.2, 2, .16, .06, .1, .7); f.light(q.x, q.y + 2, q.z, 2, .4, .2, 28, .6); return; }
    if (k === 'golem') { f.puff(q.x, q.y, q.z, 12, 2, 5, 4, 1.2, 1.6, .5, .5, .52, .6); return; } if (k === 'bird' || k === 'fish') { f.puff(q.x, q.y, q.z, 5, .4, 3, 2, .35, .9, .9, .9, .92, .8); return; }
    f.puff(q.x, q.y + .5, q.z, 4, .5, 1.5, 3, .5, .9, .6, .58, .6, .5); for (let i = 0; i < 5; i++) f.p(q.x, q.y + 1 + i * .3, q.z, 0, 4.5, 0, .5 - i * .06, 2.2, .75, .88, 1, 1.6, .6, -1, .3, SWAY | FADEIN); // a soul leaving
  },
  scream(f, q) { for (let i = 0; i < 3; i++) f.p(q.x, q.y + 2, q.z, sr(4), 5, sr(4), .3, .35, 1, 1, 1, .8, .8, 0, 1, 0); },
  splash(f, q, p) { const v = 13 + 4 * Math.min(p, 8), n = f.cnt(16 + 8 * Math.min(p, 8)); for (let i = 0; i < n; i++) { const a = R() * TAU, s = v * rr(.2, .55); f.p(q.x, q.y + 1, q.z, Math.cos(a) * s, v * rr(.5, 1.2), Math.sin(a) * s, rr(.3, .7), 1.4, .6, .82, 1, .2, .8, 55, .3, DIE); } f.ring(q.x, q.y + .6, q.z, 16, v * .8, .4, .7, .85, .95, 1, .2, .6, 2.4); },
  collapse(f, q, p) { const r = clamp(3 + p, 3, 16); f.puff(q.x, q.y, q.z, 18 + r * 2, r, 7, 4, 1.7, 2.6, .58, .53, .47, .5); f.ring(q.x, q.y, q.z, 26, 14 + r, 1.3, 1.5, .55, .5, .44, 0, .45, 2, 3); f.shake(q, .7 + r * .06, .7); },
  chime(f, q) { const n = f.cnt(9); for (let i = 0; i < n; i++) { const c = R(); f.p(q.x + sr(1.6), q.y + rr(0, 2), q.z + sr(1.6), sr(5), rr(2, 8), sr(5), .4, rr(.5, 1.1), .6 + c * .3, .65 + (1 - c) * .3, 1, 4, 1, 5, 1, TWINKLE | SHRINK); } f.light(q.x, q.y + 1, q.z, 1, .8, 1.8, 18, .6); },
  build(f, q) { f.puff(q.x, q.y, q.z, 4, 1, 3, 2, .55, .8, .75, .62, .45, .5); f.sparks(q.x, q.y + 1, q.z, 3, 8, .25, .4, 1, .85, .5); },
  firework(f, q, p, e) { f.firework(q, p, colour(e.color, HUES[R() * HUES.length | 0])); },
  rumble(f, q, p, e) { const d = num(e.dur, 1.2), dur = clamp(d > 20 ? d / 60 : d, .3, 12); f.shake(q, clamp(p * 1.5, .2, 3.4), dur); f.emitter('dust', q, clamp(num(e.r, 26), 6, 60), dur); },
  eruption(f, q, p) { f.sparks(q.x, q.y + 2, q.z, 170, 52, .95, 2.4, 1, .75, .3, COL | COOL, 40); f.sparks(q.x, q.y + 2, q.z, 22, 56, 1.4, 2.6, 1, .75, .3, COL | COOL | TRAIL, 36); f.puff(q.x, q.y + 5, q.z, 32, 4, 9, 24, 2.8, 4, .2, .18, .19, .6); f.light(q.x, q.y + 8, q.z, 3.6, 1.5, .4, 100, 1.6, .25); f.shake(q, 2.4, 1.6); f.flash = Math.max(f.flash, .1); f.emitter('fountain', q, 4, 1.4); },
  tsunami(f, q) { f.puff(q.x, q.y, q.z, 50, 14, 14, 10, 1.6, 1.8, .85, .94, 1, .5); f.shake(q, 1.7, 4); },
  blackhole(f, q, p, e) { f.ring(q.x, q.y, q.z, 90, 55, 1, .9, .7, .4, 1, 3, .8, 1.6); f.ring(q.x, q.y, q.z, 50, 30, .8, .7, 1, .7, .4, 3, .8, 1.6); f.ball(q.x, q.y, q.z, 8, 16, .3, .8, .6, 1); f.light(q.x, q.y, q.z, 2, 1, 3.4, 90, 1); f.shake(q, 2, 1.2); f.flash = Math.max(f.flash, .12); },
  demon(f, q) { f.sparks(q.x, q.y, q.z, 60, 24, .6, 1.4, 1, .35, .12, COOL, 20); f.puff(q.x, q.y, q.z, 14, 2, 4, 8, 1.3, 2.2, .2, .04, .07, .7); f.ring(q.x, q.y + .3, q.z, 40, 18, .7, .9, 1, .2, .08, 3, .9, 2.2); f.pillar(q.x, q.y, q.z, 3, 1, .15, .08, .8, q.y + 26); f.light(q.x, q.y + 3, q.z, 3, .5, .15, 42, 1.2, .3); f.shake(q, .8, .4); },
  golem(f, q) { f.puff(q.x, q.y, q.z, 16, 2.5, 6, 5, 1.3, 1.8, .52, .5, .48, .6); f.ring(q.x, q.y, q.z, 30, 17, .8, 1, .5, .48, .45, 0, .6, 2.2); f.sparks(q.x, q.y + 3, q.z, 18, 11, .45, 1, .4, 1, .85, 0, 6); f.light(q.x, q.y + 3, q.z, .5, 1.8, 1.5, 28, 1); f.shake(q, 1, .5); },
  whoosh(f, q, p) { const n = f.cnt(26), a = R() * TAU; for (let i = 0; i < n; i++) { const v = rr(35, 60), t = a + sr(.35); f.p(q.x + sr(8), q.y + sr(6), q.z + sr(8), Math.sin(t) * v, sr(3), Math.cos(t) * v, .4, rr(.3, .6), .92, .96, 1, .7, .4, 0, 1, HSTREAK | FADEIN); } },
};

const pois = v => { const n = v | 0; return n + (R() < v - n ? 1 : 0); };
const EM = {
  mushroom(f, m, dt, t) {
    const h = 8 + 58 * (1 - (1 - t) ** 2.2), hot = 1 - t; let n = pois(dt * 230 * f.k);
    while (n--) { const a = R() * TAU, cap = R() < .62, q = cap ? rr(3, 9 + 17 * Math.sqrt(t)) : rr(0, 4.5), y = m.y + (cap ? h + sr(4) : R() * h), c = rr(.8, 1.15), hh = cap ? hot : hot * .6; f.p(m.x + Math.cos(a) * q, y, m.z + Math.sin(a) * q, Math.cos(a) * (cap ? 8 : 1), cap ? 5 : 16, Math.sin(a) * (cap ? 8 : 1), cap ? rr(3, 5) : rr(2, 3.4), rr(1.6, 3.2), (.3 + .7 * hh) * c, (.25 + .33 * hh) * c, (.23 + .02 * hh) * c, 2.6 * hh * hh, .62, -1, .9, GROW | SPIN); }
    if (R() < dt * 5) f.ring(m.x, m.y + h * .55, m.z, 34, 13, 1.7, 1.4, .8, .74, .68, 0, .35, 1);
  },
  gold(f, m, dt) { f.motes(m.x, m.y, m.z, pois(dt * 60) || 1, m.r, 14, .5, 2.4, 1, .87, .45); },
  dust(f, m, dt) { let n = pois(dt * 110 * f.k); while (n--) { const a = R() * TAU, q = Math.sqrt(R()) * m.r, c = rr(.85, 1.1); f.p(m.x + Math.cos(a) * q, m.y + rr(0, 3), m.z + Math.sin(a) * q, sr(3), rr(3, 11), sr(3), rr(.6, 1.5), rr(.8, 1.8), .55 * c, .48 * c, .4 * c, 0, .45, 4, 1.4, GROW | SPIN); } },
  fountain(f, m, dt) { let n = pois(dt * 220 * f.k); while (n--) f.p(m.x + sr(m.r * .5), m.y + 2, m.z + sr(m.r * .5), sr(13), rr(28, 58), sr(13), rr(.6, 1.4), rr(1.4, 2.8), 1, .7, .28, 3, 1, 38, .15, COL | COOL | SHRINK); },
};
Fx.prototype.trail = function (x, y, z, r, dt) { let n = pois(dt * 170 * this.k); while (n--) this.p(x + sr(r * .5), y + sr(r * .5), z + sr(r * .5), sr(4), rr(0, 6), sr(4), r * rr(.3, .7), rr(.4, 1.3), 1, .7, .3, 3.4, .85, -2, 1, COOL | GROW | SPIN); this.frameLight(x, y, z, 3, 1.5, .5, 70); };

// lasting powers. q = {x,y,z,r,p power,t progress,s raw row}; may write extra rows and return the new row count
const PW = {
  meteor(f, q, dt) { f.trail(q.x, q.y, q.z, clamp(q.r, 1, 8), dt); },
  tornado(f, q, dt, row) {
    const id = f.norb; if (id >= 8) return; f.norb++; const o = id * 4; f.orb[o] = q.x; f.orb[o + 1] = q.y; f.orb[o + 2] = q.z; f.orb[o + 3] = q.r;
    let n = pois(dt * 420 * f.k * q.n); while (n--) { const a = R() * TAU, h = R() * R() * 40, c = rr(.35, .6), rad = q.r * (.22 + h * .022); f.p(q.x + Math.cos(a) * rad, q.y + h, q.z + Math.sin(a) * rad, 0, rr(9, 22), 0, rr(.5, 1.5), rr(1.2, 2.8), c * 1.05, c, c * .92, 0, .6, 0, 0, ORBIT | SPIN | FADEIN, id); }
    n = pois(dt * 70 * f.k); while (n--) { const a = R() * TAU; f.p(q.x + Math.cos(a) * q.r, q.y + 1, q.z + Math.sin(a) * q.r, -Math.sin(a) * 14, rr(2, 8), Math.cos(a) * 14, rr(1, 2.2), 1.2, .55, .48, .4, 0, .4, 0, 1.5, GROW | SPIN); }
    if (R() < dt * .5) { f.bolt(q.x + sr(6), q.y + 30, q.z + sr(6), 100, .4, .7, .8, 1, .2); f.frameLight(q.x, q.y + 50, q.z, 1.4, 1.7, 2.4, 70); }
    f.sustain(q, .55 * q.n);
  },
  blackhole(f, q, dt, row) {
    const id = f.nhole; if (id < 4) {
      f.nhole++; const o = id * 4; f.hole[o] = q.x; f.hole[o + 1] = q.y; f.hole[o + 2] = q.z; f.hole[o + 3] = q.r;
      let n = pois(dt * 520 * f.k); while (n--) { const a = R() * TAU, d = q.r * rr(1.7, 4.2) + 1, c = R(); f.p(q.x + Math.cos(a) * d, q.y + sr(q.r * .25), q.z + Math.sin(a) * d, 0, 0, 0, rr(.3, .75), 3, 1, .5 + c * .4, c > .6 ? 1 : .3, 3.4, .95, 0, 0, PULL | FADEIN | SPIN, id); }
      n = pois(dt * 60 * f.k); while (n--) { const a = R() * TAU, d = q.r * rr(4, 7) + 4; f.p(q.x + Math.cos(a) * d, q.y + sr(q.r * 2), q.z + Math.sin(a) * d, 0, 0, 0, rr(.4, .8), 4, .6, .35, 1, 2.6, .9, 0, 0, PULL | FADEIN, id); }
    }
    const k = .8 + .2 * Math.sin(f.time * 9); f.frameLight(q.x, q.y + 2, q.z, 2.2 * k, 1.1 * k, 2.8 * k, q.r * 9 + 24); f.sustain(q, .9 + q.t * .8);
  },
  beam(f, q, dt, row) {
    const w = clamp(q.r, 1, 14) * 1.5 * (1 + .12 * Math.sin(f.time * 40)); row = f.column(row, q.x, q.y, 135, q.z, w, 1, .5, .16, .85);
    f.sparks(q.x, q.y + 1, q.z, pois(dt * 230) || 1, 30, .5, .9, 1, .8, .45); let n = pois(dt * 60 * f.k); while (n--) { const a = R() * TAU; f.p(q.x + Math.cos(a) * w * .7, rr(q.y, q.y + 70), q.z + Math.sin(a) * w * .7, 0, -70, 0, .4, .4, 1, .75, .4, 3.6, .9, 0, 0, VSTREAK); }
    if (R() < dt * 14) f.ring(q.x, q.y + .6, q.z, 16, 26, .7, .45, 1, .6, .25, 3, .8, 2); if (R() < dt * 20) f.puff(q.x, q.y + 2, q.z, 1, 2, 4, 12, 1.5, 1.8, .22, .2, .2, .45);
    f.frameLight(q.x, q.y + 4, q.z, 4, 2.1, .8, 62 + R() * 12); f.sustain(q, .7); return row;
  },
  hand(f, q, dt) {
    let n = pois(dt * 75 * f.k); while (n--) { const a = R() * TAU, u = sr(1), w = Math.sqrt(1 - u * u) * q.r; f.p(q.x + Math.cos(a) * w, q.y + u * q.r, q.z + Math.sin(a) * w, -Math.sin(a) * 7 - Math.cos(a) * 3, rr(1, 5), Math.cos(a) * 7 - Math.sin(a) * 3, rr(.25, .5), rr(.6, 1.4), 1, .84, .42, 3.2, .95, 0, .8, TWINKLE | FADEIN | SHRINK); }
    const k = 1 + .15 * Math.sin(f.time * 5); f.frameLight(q.x, q.y + 2, q.z, 1.5 * k, 1.15 * k, .5 * k, 18 + q.r * 2.4);
  },
  rain(f, q, dt) {
    let n = pois(dt * clamp(q.r * 34, 200, 1000) * f.k * q.n); while (n--) { const a = R() * TAU, d = Math.sqrt(R()) * q.r * 1.05; f.p(q.x + Math.cos(a) * d - 5, rr(68, 94), q.z + Math.sin(a) * d, 6, -rr(80, 105), 0, .38, 1.4, .62, .78, .98, .3, .5, 0, 0, VSTREAK | SPLAT); }
  },
  blizzard(f, q, dt) {
    let n = pois(dt * clamp(q.r * 26, 200, 800) * f.k * q.n); const w = f.time * .4, wx = 24 + 8 * Math.sin(w), wz = 12 * Math.cos(w * 1.3); while (n--) { const a = R() * TAU, d = Math.sqrt(R()) * q.r * 1.2; f.p(q.x + Math.cos(a) * d - wx * .8, rr(30, 88), q.z + Math.sin(a) * d - wz * .8, wx, -rr(16, 30), wz, rr(.3, .65), 2.4, .95, .98, 1, .35, .9, 0, 0, SWAY | DIE | FADEIN); }
    n = pois(dt * 30 * f.k); while (n--) f.p(q.x + sr(q.r), q.y + rr(2, 26), q.z + sr(q.r), wx * 1.6, 0, wz * 1.6, .5, .7, .9, .95, 1, .2, .35, 0, 0, HSTREAK | FADEIN);
    n = pois(dt * 12 * f.k); while (n--) f.puff(q.x + sr(q.r), q.y + 4, q.z + sr(q.r), 1, 2, 8, 1, 3, 2, .9, .95, 1, .16);
  },
  volcano(f, q, dt) {
    const k = Math.min(1.6, .15 + q.p); let n = pois(dt * 95 * k * f.k); while (n--) f.p(q.x + sr(q.r * .22), q.y + 2, q.z + sr(q.r * .22), sr(9), rr(12, 26 + 22 * k), sr(9), rr(.4, .9), rr(1.4, 3), 1, .7, .28, 3, 1, 24, .2, COOL | SHRINK | COL);
    n = pois(dt * 34 * k * f.k); while (n--) f.p(q.x + sr(q.r * .2), q.y + 4, q.z + sr(q.r * .2), sr(3) + 3, rr(9, 17), sr(3), rr(1.8, 3.4), rr(2.5, 4.5), .2, .18, .2, 0, .5, -1, .3, GROW | SPIN);
    f.frameLight(q.x, q.y + 6, q.z, 2.8 * k * rr(.85, 1), 1.1 * k, .28 * k, 70); f.sustain(q, .7 * k);
  },
  tsunami(f, q, dt) {
    const s = q.s, l = f.lastTs || (f.lastTs = { x: q.x, z: q.z, dx: 1, dz: 0 }); let dx = num(s.dx, 0), dz = num(s.dz, 0);
    if (!dx && !dz) { const mx = q.x - l.x, mz = q.z - l.z, h = Math.hypot(mx, mz); if (h > .01 && h < 20) { l.dx += (mx / h - l.dx) * .2; l.dz += (mz / h - l.dz) * .2; } dx = l.dx; dz = l.dz; } l.x = q.x; l.z = q.z;
    let n = pois(dt * 620 * f.k); while (n--) { const u = sr(q.r); f.p(q.x - dz * u + sr(2), q.y + rr(-2, 3), q.z + dx * u + sr(2), dx * rr(8, 24) + sr(4), rr(6, 20), dz * rr(8, 24) + sr(4), rr(.3, .85), rr(.7, 1.5), .85, .95, 1, .3, .8, 42, .2, 0); }
    n = pois(dt * 60 * f.k); while (n--) { const u = sr(q.r); f.puff(q.x - dz * u, q.y, q.z + dx * u, 1, 2, 5, 5, 1.8, 1.4, .9, .96, 1, .3); } f.sustain(q, 1);
  },
  parting(f, q, dt) {
    const s = q.s, dx = num(s.dx, NaN), dz = num(s.dz, NaN), line = Number.isFinite(dx + dz), L = clamp(num(s.len, 80), 10, 160); let n = pois(dt * 170 * f.k);
    while (n--) { let x, z; if (line) { const u = sr(L), sd = R() < .5 ? -q.r : q.r; x = q.x + dx * u - dz * sd; z = q.z + dz * u + dx * sd; } else { const a = R() * TAU; x = q.x + Math.cos(a) * q.r; z = q.z + Math.sin(a) * q.r; } f.p(x, q.y + rr(-8, 8), z, sr(1), rr(3, 10), sr(1), rr(.3, .55), rr(.7, 1.5), .6, .92, 1, 3, .9, 0, .5, TWINKLE | FADEIN | SHRINK); }
    f.frameLight(q.x, q.y + 5, q.z, .7, 1.2, 1.6, 24 + q.r * 2);
  },
  wind(f, q, dt) {
    const s = q.s, gx = num(s.dx, 1), gz = num(s.dz, 0), h = Math.hypot(gx, gz), dx = gx / h, dz = gz / h; if (!(h > .01)) return; let n = pois(dt * 110 * f.k);
    while (n--) { const v = rr(45, 75); f.p(q.x + sr(q.r) - dx * 6, q.y + sr(q.r * .6) + 2, q.z + sr(q.r) - dz * 6, dx * v, sr(3), dz * v, rr(.28, .5), rr(.25, .5), .93, .97, 1, .6, .4, 0, .8, HSTREAK | FADEIN); }
    n = pois(dt * 40 * f.k); while (n--) f.p(q.x + sr(q.r), q.y + rr(0, 3), q.z + sr(q.r), dx * 30, rr(2, 8), dz * 30, .5, .8, .75, .7, .6, 0, .45, 0, 1, SPIN);
  },
};
// lasting powers keep one shaker alive each instead of pushing a new one every frame
Fx.prototype.sustain = function (q, amt) { for (const s of this.shakers) if (s.key === q.s.type) { s.x = q.x; s.y = q.y; s.z = q.z; s.t = s.dur; s.amt = amt; return; } this.shakers.push({ key: q.s.type, x: q.x, y: q.y, z: q.z, amt, t: .4, dur: .4 }); };
export const EVENT_TYPES = Object.keys(EV), POWER_TYPES = Object.keys(PW), FX_CAP = CAP + EXTRA;
