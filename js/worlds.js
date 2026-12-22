// World generators: each one builds a deterministic diorama from a seed.
// Convention: hm[x,z] = h means solid cells fill y 0..h-1; a body at level L fills y h..L-1, shores have h > L.
import { W, H, D, N, SZ, SY, idx } from './constants.js';
import { MATS, MID as I } from './materials.js';

const A = W * D, col = (x, z) => x + z * W;
const H0 = Uint8Array.from(MATS, m => m.h0), PH = MATS.map(m => m.p), DENS = MATS.map(m => m.d);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v, lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const R = Math.round, F = Math.floor;

// ---- per-generation state ----
let m, life, rnd, perm, hm, surf, extra;
function seedRng(seed) {
  let s = (Number(seed) || 0) >>> 0; s = Math.imul(s ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  rnd = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) { const j = F(rnd() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  perm = Uint8Array.from([...p, ...p]);
}
const ri = (a, b) => a + F(rnd() * (b - a + 1)), pick = a => a[F(rnd() * a.length)];
// 2D gradient noise, about -1..1
const GX = [1, -1, 1, -1, 1.4, -1.4, 0, 0], GY = [1, 1, -1, -1, 0, 0, 1.4, -1.4];
function noise(x, y) {
  const x0 = F(x), y0 = F(y), fx = x - x0, fy = y - y0, X = x0 & 255, Y = y0 & 255;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const g = (a, b, dx, dy) => { const h = perm[perm[(X + a) & 255] + ((Y + b) & 255)] & 7; return GX[h] * dx + GY[h] * dy; };
  return lerp(lerp(g(0, 0, fx, fy), g(1, 0, fx - 1, fy), u), lerp(g(0, 1, fx, fy - 1), g(1, 1, fx - 1, fy - 1), u), v);
}
const fbm = (x, y, o = 3) => { let s = 0, a = .6; for (let i = 0; i < o; i++) { s += a * noise(x, y); x = x * 2 + 17.3; y = y * 2 + 9.1; a *= .5; } return s; };

// ---- primitives ----
const ok = (x, y, z) => x >= 0 && z >= 0 && y > 1 && x < W && z < D && y < H;
const P = (x, y, z, id) => { if (ok(x, y, z)) m[idx(x, y, z)] = id; };
const G = (x, y, z) => x >= 0 && z >= 0 && y >= 0 && x < W && z < D && y < H ? m[idx(x, y, z)] : I.bedrock;
const Pair = (x, y, z, id) => { if (G(x, y, z) === 0) P(x, y, z, id); };
function box(x0, y0, z0, x1, y1, z1, id) { for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) P(x, y, z, id); }
function shell(x0, y0, z0, x1, y1, z1, id) { for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) if (x === x0 || x === x1 || z === z0 || z === z1) P(x, y, z, id); }
function blob(cx, cy, cz, rx, ry, rz, fn) {
  for (let y = F(cy - ry); y <= cy + ry; y++) for (let z = F(cz - rz); z <= cz + rz; z++) for (let x = F(cx - rx); x <= cx + rx; x++) {
    const q = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 + ((z - cz) / rz) ** 2;
    if (q <= 1 && ok(x, y, z)) fn(x, y, z, q);
  }
}
function cyl(cx, cz, r, y0, y1, id, hollow) {
  for (let z = -r; z <= r; z++) for (let x = -r; x <= r; x++) { const d = Math.hypot(x, z); if (d <= r + .3 && (!hollow || d > r - .8)) for (let y = y0; y <= y1; y++) P(cx + x, y, cz + z, id); }
}
function line(x0, y0, z0, x1, y1, z1, id) { const n = Math.max(1, R(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0)))); for (let i = 0; i <= n; i++) P(R(lerp(x0, x1, i / n)), R(lerp(y0, y1, i / n)), R(lerp(z0, z1, i / n)), id); }
const ember = (x, y, z) => { if (G(x, y, z) === I.lava && G(x, y - 1, z) !== I.lava) P(x, y - 1, z, I.heater); };
const top = (x, z) => hm[col(clamp(x, 0, W - 1), clamp(z, 0, D - 1))];
const spawn = (kind, x, y, z, n) => { if (life && life.spawn) life.spawn(kind, x, y, z, n); };

// ---- height field tools ----
const each = fn => { for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) fn(x, z, col(x, z)); };
function pathDist(pts, x, z) {
  let b = 1e9;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1], dx = bx - ax, dz = bz - az;
    const t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    b = Math.min(b, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return b;
}
function flatten(cx, cz, r, h, f = 9) { each((x, z, i) => { const d = Math.hypot(x - cx, z - cz); if (d < r + f) hm[i] = lerp(h, hm[i], smooth(r, r + f, d)); }); }
function carve(pts, w, bed, bank, k = .8) { // a channel with sloping banks
  each((x, z, i) => { const d = pathDist(pts, x, z); if (d < w) hm[i] = Math.min(hm[i], bed + d * .4); else if (d < w + 40) hm[i] = Math.min(hm[i], bank + (d - w) * k); });
}
function relax(max = 1, mask) { // limit slopes so that loose ground rests
  const g = (i, j) => { if ((!mask || mask[i]) && hm[i] > hm[j] + max) hm[i] = hm[j] + max; };
  for (let k = 0; k < 2; k++) {
    for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) { const i = col(x, z); if (x) g(i, i - 1); if (z) g(i, i - W); }
    for (let z = D - 1; z >= 0; z--) for (let x = W - 1; x >= 0; x--) { const i = col(x, z); if (x < W - 1) g(i, i + 1); if (z < D - 1) g(i, i + W); }
  }
}
const roundH = () => { for (let i = 0; i < A; i++) hm[i] = clamp(R(hm[i]), 6, H - 12); };
function shores(L) { for (let i = 0; i < A; i++) if (hm[i] === L) hm[i] = L + 1; }
const slope = (x, z) => { const h = top(x, z); return Math.max(Math.abs(h - top(x - 1, z)), Math.abs(h - top(x + 1, z)), Math.abs(h - top(x, z - 1)), Math.abs(h - top(x, z + 1))); };

// Fill the ground under hm. o: {soil, soilD, rock(y,wave)->id or null, deep}
function strata(o = {}) {
  const soil = o.soil ?? I.dirt;
  each((x, z, i) => {
    const h = hm[i], n1 = noise(x * .03 + 5, z * .03), n2 = noise(x * .06 + 40, z * .06 + 9), steep = slope(x, z) > 2 || surf[i] === I.stone || surf[i] === I.basalt;
    const sd = steep ? 0 : (o.soilD ?? 3) + R(n2 * 1.5), clay = sd + (steep ? 0 : 2 + R(n1 * 2)), coal = R(12 + n1 * 5), grav = R(17 + n2 * 4 - n1 * 3), deep = R(6 + n2 * 3), mar = R(9 - n1 * 6);
    const s = surf[i];
    for (let y = 0; y < h; y++) {
      const d = h - 1 - y; let id;
      if (y < 2) id = I.bedrock;
      else if (d === 0 && s) id = s;
      else if (d <= sd && !steep) id = soil;
      else if (d <= clay && !steep) id = I.clay;
      else if (o.rock && (id = o.rock(y + n1 * 3, n2, d))) ;
      else if (y < deep) id = I.basalt;
      else if (n2 > -.25 && (y === coal || y === coal + 1)) id = I.coal;
      else if (y === grav && n1 < .3) id = I.gravel;
      else if (y === mar && n2 < .1) id = I.marble;
      else id = I.stone;
      m[i + y * SY] = id;
    }
  });
  const rocky = id => id === I.stone || id === I.basalt || id === I.coal || id === I.gravel || id === I.marble || id === I.brick;
  for (let k = 0; k < 34; k++) { // ore pockets, mostly where the cut shows them
    const f = k % 4, x = f === 0 ? W - 1 : ri(4, W - 5), z = f === 1 ? D - 1 : ri(4, D - 5), y = ri(5, 17), id = pick([I.gold, I.gold, I.crystal, I.crystal, I.obsidian]);
    const r = 1.4 + rnd() * 1.8;
    blob(x, y, z, r * 1.4, r, r * 1.4, (X, Y, Z, q) => { if (q < .5 + rnd() * .5 && rocky(G(X, Y, Z))) P(X, Y, Z, id); });
  }
}
// A small sealed cavern, half full. Placed on the cut faces it is a window into the ground.
function cavern(cx, cy, cz, rx, ry, rz, liq) {
  const wall = liq === I.lava ? I.obsidian : I.stone;
  blob(cx, cy, cz, rx + 1.6, ry + 1.6, rz + 1.6, (x, y, z) => { if (G(x, y, z)) P(x, y, z, wall); });
  blob(cx, cy, cz, rx, ry, rz, (x, y, z) => P(x, y, z, y < cy ? liq : 0));
  if (liq === I.lava) blob(cx, cy, cz, rx, ry, rz, (x, y, z) => ember(x, y, z));
  if (liq !== I.lava) for (let k = 0; k < 7; k++) { const x = R(cx + (rnd() * 2 - 1) * rx * .7), z = R(cz + (rnd() * 2 - 1) * rz * .7); for (let y = R(cy + ry + 1); y > cy + 1; y--) if (G(x, y, z) === 0) { P(x, y, z, I.crystal); if (rnd() < .5) P(x, y - 1, z, I.crystal); break; } }
}
function edgeCaverns() {
  cavern(W - 1, 9, ri(100, 130), 7, 4, 13, I.lava);
  cavern(ri(30, 60), 10, D - 1, 13, 5, 7, I.water);
  cavern(ri(100, 125), 9, D - 1, 9, 3.6, 6, I.lava);
  cavern(W - 1, 11, ri(30, 60), 6, 5, 11, I.water);
}
function water(L, liq = I.water, test) { each((x, z, i) => { if (hm[i] < L && (!test || test(x, z))) for (let y = hm[i]; y < L; y++) if (m[i + y * SY] === 0) m[i + y * SY] = liq; }); }

// Overflow drains on the bank, one layer above level L, every step-th shore cell within r of a point.
function skim(cx, cz, r, L, step) {
  let k = 0; const wet = (x, z) => G(x, L - 1, z) === I.water;
  for (let z = R(cz - r); z <= cz + r; z++) for (let x = R(cx - r); x <= cx + r; x++) {
    if (Math.hypot(x - cx, z - cz) > r || !ok(x, L, z) || wet(x, z) || !(wet(x + 1, z) || wet(x - 1, z) || wet(x, z + 1) || wet(x, z - 1))) continue;
    if (k++ % step === 0) P(x, L, z, I.drain);
  }
}

// ---- plants ----
function crown(x, y, z, rx, ry, id = I.leaves) { blob(x, y, z, rx, ry, rx, (X, Y, Z, q) => { if (q < .62 + rnd() * .4) Pair(X, Y, Z, id); }); }
function oak(x, y, z, s = 1) {
  const h = R(ri(6, 8) * s);
  for (let i = 0; i < h; i++) { P(x, y + i, z, I.wood); if (s > 1.2) { P(x + 1, y + i, z, I.wood); P(x, y + i, z + 1, I.wood); P(x + 1, y + i, z + 1, I.wood); } }
  crown(x, y + h, z, 3.6 * s, 2.8 * s); crown(x + ri(-2, 2), y + h + 2 * s, z + ri(-2, 2), 2.6 * s, 2.2 * s);
  if (s > 1) for (let k = 0; k < 3; k++) crown(x + ri(-4, 4), y + h - 1 + ri(0, 2), z + ri(-4, 4), 2.4, 1.8);
}
function birch(x, y, z) { const h = ri(8, 11); for (let i = 0; i < h; i++) P(x, y + i, z, i % 4 === 2 ? I.wood : I.planks); crown(x, y + h - 1, z, 2.5, 4.2); }
function pine(x, y, z, h = ri(10, 16), snowy) {
  for (let i = 0; i < h; i++) P(x, y + i, z, I.wood);
  for (let i = 2; i <= h + 1; i++) {
    const t = 1 - (i - 2) / h, r = Math.max(.4, t * h * .3 * (i % 3 === 0 ? 1.15 : i % 3 === 1 ? .8 : .55)), q = Math.ceil(r);
    for (let a = -q; a <= q; a++) for (let b = -q; b <= q; b++) if (Math.hypot(a, b) <= r + .2) Pair(x + a, y + i, z + b, I.leaves);
  }
  if (snowy) { const q = Math.ceil(h * .36); for (let a = -q; a <= q; a++) for (let b = -q; b <= q; b++) for (let i = h + 2; i > 1; i--) if (G(x + a, y + i, z + b) === I.leaves) { if (rnd() < .8) Pair(x + a, y + i + 1, z + b, I.snow); break; } }
}
function palm(x, y, z) {
  const h = ri(8, 12), a = rnd() * 6.28, bend = 2 + rnd() * 2; let px = x, pz = z;
  for (let i = 0; i < h; i++) { const t = (i / h) ** 2 * bend; px = R(x + Math.cos(a) * t); pz = R(z + Math.sin(a) * t); P(px, y + i, pz, I.wood); }
  for (let k = 0; k < 8; k++) { const b = k * .785, l = k & 1 ? 4 : 5; for (let r = 0; r <= l; r++) { const yy = y + h + (r < 2 ? 1 : r < 4 ? 0 : -1); const qx = R(px + Math.cos(b) * r), qz = R(pz + Math.sin(b) * r); Pair(qx, yy, qz, I.leaves); if (r === 3) Pair(qx, yy - 1, qz, I.leaves); } }
  P(px + 1, y + h - 1, pz, I.planks); P(px - 1, y + h - 1, pz, I.planks);
}
function shroom(x, y, z, h, r) {
  for (let i = 0; i < h; i++) { P(x, y + i, z, I.marble); if (r > 4) { P(x + 1, y + i, z, I.marble); P(x, y + i, z + 1, I.marble); P(x + 1, y + i, z + 1, I.marble); } }
  blob(x, y + h - 1, z, r, r * .62, r, (X, Y, Z, q) => { if (Y >= y + h - 1 && q > .3) Pair(X, Y, Z, rnd() < .06 ? I.lightstone : I.mushroom); });
}
function crystals(x, y, z, n, h) { for (let k = 0; k < n; k++) { const a = rnd() * 6.28, l = h * (.5 + rnd() * .5), t = rnd() * .55, bx = x + ri(-2, 2), bz = z + ri(-2, 2); for (let i = -2; i < l; i++) { const X = R(bx + Math.cos(a) * i * t), Z = R(bz + Math.sin(a) * i * t); P(X, y + i, Z, I.crystal); if (i < l * .6) { P(X + 1, y + i, Z, I.crystal); P(X, y + i, Z + 1, I.crystal); } } } }
// Scatter fn over random dry spots accepted by test, keeping a distance between them.
function scatter(n, gap, test, fn) {
  const used = []; let c = 0;
  for (let t = 0; t < n * 12 && c < n; t++) {
    const x = ri(3, W - 4), z = ri(3, D - 4);
    if (!test(x, z) || used.some(u => Math.abs(u[0] - x) < gap && Math.abs(u[1] - z) < gap)) continue;
    used.push([x, z]); c++; fn(x, top(x, z), z);
  }
}
const onGrass = (x, z) => surf[col(x, z)] === I.grass && slope(x, z) < 2 && G(x, top(x, z), z) === 0;
function meadow(n) { for (let k = 0; k < n; k++) { const cx = ri(2, W - 3), cz = ri(2, D - 3), id = rnd() < .6 ? I.flower : I.leaves; for (let j = 0; j < 9; j++) { const x = cx + ri(-3, 3), z = cz + ri(-3, 3); if (x >= 0 && z >= 0 && x < W && z < D && onGrass(x, z)) P(x, top(x, z), z, id); } } }

// ---- buildings ---- (y = first free cell above the floor level)
function hut(x, y, z, o = {}) { // centre, door towards +z or +x
  const a = o.a ?? 4, b = o.b ?? 3, wall = o.wall ?? I.planks, roof = o.roof ?? I.wood, h = o.h ?? 4, alongX = o.axis !== 'z';
  const ax = alongX ? a : b, az = alongX ? b : a;
  if (!o.raised) box(x - ax, y - 3, z - az, x + ax, y - 1, z + az, o.base ?? I.stone);
  box(x - ax, y, z - az, x + ax, y + h + b + 1, z + az, 0);
  shell(x - ax, y, z - az, x + ax, y + h - 1, z + az, wall);
  for (const sx of [-ax, ax]) for (const sz of [-az, az]) box(x + sx, y, z + sz, x + sx, y + h - 1, z + sz, o.post ?? I.wood);
  for (let r = 0; r <= b + 1; r++) { // gable
    const yy = y + h - 1 + r, s = b + 1 - r;
    for (let l = -a - 1; l <= a + 1; l++) for (const q of [-s, s]) alongX ? P(x + l, yy, z + q, roof) : P(x + q, yy, z + l, roof);
    if (r) for (let q = -s + 1; q < s; q++) for (const l of [-a, a]) alongX ? P(x + l, yy, z + q, wall) : P(x + q, yy, z + l, wall);
    if (o.snowy) for (let l = -a - 1; l <= a + 1; l++) for (const q of [-s, s]) alongX ? P(x + l, yy + 1, z + q, I.snow) : P(x + q, yy + 1, z + l, I.snow);
  }
  if (o.snowy) for (let l = -a - 1; l <= a + 1; l++) if (rnd() < .6) for (const q of [-b - 1, b + 1]) for (let k = 1; k <= ri(1, 2); k++) alongX ? P(x + l, y + h - 1 - k, z + q, I.ice) : P(x + q, y + h - 1 - k, z + l, I.ice);
  if (alongX) { box(x, y, z + az, x + 1, y + 2, z + az, 0); P(x - 2, y + 2, z + az, I.glass); P(x + ax, y + 2, z, I.glass); P(x + ax, y + 2, z + 1, I.glass); P(x - ax, y + 2, z, I.glass); }
  else { box(x + ax, y, z, x + ax, y + 2, z + 1, 0); P(x + ax, y + 2, z - 2, I.glass); P(x, y + 2, z + az, I.glass); P(x + 1, y + 2, z + az, I.glass); P(x, y + 2, z - az, I.glass); }
  P(x - 1, y + h + b - 1, z, I.lightstone); P(x, y + h + b - 1, z - (alongX ? 0 : 1), I.lightstone);
  if (o.chimney) box(x - ax + 1, y, z - az + 1, x - ax + 1, y + h + b + 1, z - az + 1, I.brick);
}
function temple(x, y, z, r, o = {}) {
  box(x - r - 1, y - 4, z - r - 1, x + r + 1, y, z + r + 1, I.marble); box(x - r, y + 1, z - r, x + r, y + 1, z + r, I.marble);
  const h = o.h ?? r + 2;
  for (let a = -r; a <= r; a += Math.max(2, F(r / 2))) for (const s of [-r, r]) { box(x + a, y + 2, z + s, x + a, y + 1 + h, z + s, I.marble); box(x + s, y + 2, z + a, x + s, y + 1 + h, z + a, I.marble); }
  for (let k = 0; k <= r; k++) if (!o.ruin || k < 1) shell(x - r - 1 + k, y + 2 + h + (k >> 1), z - r - 1 + k, x + r + 1 - k, y + 2 + h + (k >> 1), z + r + 1 - k, k === 0 ? I.gold : I.marble);
  box(x - 1, y + 2, z - 1, x + 1, y + 2, z + 1, I.gold); P(x, y + 3, z, I.lightstone); P(x, y + 4, z, I.crystal);
}
function path(pts, w, id, L = 0) { each((x, z, i) => { if (hm[i] > L && slope(x, z) < 2 && pathDist(pts, x, z) + noise(x * .3, z * .3) * .7 < w) surf[i] = id; }); }
function boat(x, y, z) { box(x - 3, y, z - 1, x + 3, y, z + 1, I.wood); for (let a = -3; a <= 3; a++) { P(x + a, y + 1, z - 2, I.planks); P(x + a, y + 1, z + 2, I.planks); } for (const s of [-4, 4]) box(x + s, y + 1, z - 1, x + s, y + 1, z + 1, I.planks); box(x, y + 1, z, x, y + 7, z, I.wood); for (let k = 0; k < 5; k++) for (let a = 1; a < 5 - k; a++) P(x + a, y + 3 + k, z, I.marble); }

// ---- worlds ----
function eden() {
  const L = 26, fx = 60, fz = 60; // waterfall lip
  const lake = (x, z) => Math.hypot((x - 110) / 1.12, z - 104) + noise(x * .05, z * .05) * 7;
  each((x, z, i) => {
    let h = 32 + fbm(x * .018 + 3, z * .018, 3) * 13;
    const d = Math.hypot(x - 36, z - 36), a = 1 - d / 62;
    if (a > 0) h += a ** 1.35 * (52 + fbm(x * .05, z * .05, 3) * 22);
    const c = 1 - Math.hypot(x - 140, z - 26) / 46; if (c > 0) h += Math.floor(c * 5 + noise(x * .07, z * .07) * .8) * 4.4; // terraced cliffs
    const q = lake(x, z); if (q < 48) h = lerp(L - 9 + q * .33, h, smooth(22, 48, q));
    hm[i] = h;
  });
  flatten(46, 116, 24, 31, 12); flatten(92, 146, 6, 33, 8);
  // shelf and cliff for the waterfall, in coordinates along the flow (1,1)
  each((x, z, i) => {
    const u = (x - fx + z - fz) * .7071, v = (z - fz - x + fx) * .7071, av = Math.abs(v) + noise(x * .2, z * .2) * 2;
    if (u <= 0 && u > -22 && av < 12) hm[i] = lerp(54 + Math.max(0, -u - 9), hm[i], smooth(8, 12, av));
    if (u > 0) { const d = Math.hypot(u - 6, v * .8); if (d < 7) hm[i] = L - 4; else if (av < 14 && u < 26) hm[i] = Math.min(hm[i], L + 1 + Math.max(0, d - 8) * 1.2); }
  });
  const river = [[64, 64], [76, 66], [84, 80], [95, 92]], out = [[122, 120], [138, 124], [W, 126]];
  each((x, z, i) => { for (const [p, w] of [[river, 3.6], [out, 3.2]]) { const d = pathDist(p, x, z), up = (x - fx + z - fz) * .7071; if (up <= 0) continue; if (d < w) hm[i] = Math.min(hm[i], L - 3 + d * .4); else if (d < w + 30) hm[i] = Math.min(hm[i], L + 1 + (d - w) * .7); } });
  roundH(); shores(L);
  each((x, z, i) => {
    const h = hm[i], s = slope(x, z);
    surf[i] = h <= L ? (h < L - 4 ? I.clay : I.sand) : h <= L + 2 && lake(x, z) < 38 ? I.sand : s > 2 || h > 50 + noise(x * .1, z * .1) * 5 ? I.stone : I.grass;
  });
  path([[46, 116], [66, 118], [86, 110]], 1.8, I.gravel, L); path([[46, 116], [60, 134], [92, 146]], 1.6, I.gravel, L); path([[46, 116], [30, 104]], 1.6, I.gravel, L); path([[46, 116], [34, 134]], 1.6, I.gravel, L);
  each((x, z, i) => { if (Math.hypot(x - 46, z - 116) < 7) surf[i] = I.gravel; });
  strata(); edgeCaverns();
  // snow cap
  each((x, z, i) => { const h = hm[i]; if (h > 55 + noise(x * .12, z * .12) * 6 && surf[i] === I.stone && !(x + z > 88 && x + z < 124)) { P(x, h, z, I.snow); if (h > 66) P(x, h + 1, z, I.snow); } });
  // spring, groove and fall
  for (let z = fz - 10; z < fz + 5; z++) for (let x = fx - 10; x < fx + 5; x++) { const u = (x - fx + z - fz) * .7071, v = (z - fz - x + fx) * .7071; if (u < -10 || Math.abs(v) > 4 || hm[col(x, z)] < 50) continue; for (let y = 50; y < 58; y++) P(x, y, z, y < 52 ? I.stone : Math.abs(v) < 3 && u > -9 ? 0 : y < 56 ? I.stone : 0); }
  for (let k = -3; k <= 3; k++) { const x = fx - 6 + k, z = fz - 6 - k; if (Math.abs(k) < 3) for (const y of [52, 53]) { P(x, y, z, I.spoutwater); P(x + 1, y, z, I.spoutwater); } for (const y of [54, 55]) { P(x, y, z, I.stone); P(x + 1, y, z, I.stone); } }
  for (let k = -2; k <= 2; k++) P(fx - 2 + k, 52, fz - 2 - k, I.spoutwater); // a second row by the lip makes it a curtain
  water(L);
  // outlet: drains skim whatever rises above the lake level
  for (let z = 112; z < 140; z++) if (top(W - 1, z) < L) { for (let y = top(W - 1, z); y < L; y++) P(W - 1, y, z, I.stone); P(W - 1, L, z, I.drain); }
  skim(66, 66, 13, L, 3);
  const huts = [[46, 100, 'x', I.wood], [30, 104, 'z', I.brick], [28, 122, 'z', I.wood], [36, 137, 'z', I.wood], [56, 134, 'z', I.brick], [66, 110, 'x', I.wood], [14, 112, 'z', I.wood]];
  huts.forEach(([x, z, axis, roof], k) => { const y = R(top(x, z)); hut(x, y, z, { axis, roof, chimney: k % 2 === 0, a: k % 3 ? 4 : 5 }); });
  // well in the square, shrine on its knoll
  { const y = top(46, 116); cyl(46, 116, 2, y - 3, y, I.stone); P(46, y, 116, I.water); P(46, y - 1, 116, I.water); for (const s of [-2, 2]) box(46 + s, y + 1, 116, 46 + s, y + 3, 116, I.wood); box(43, y + 4, 115, 49, y + 4, 117, I.wood); box(44, y + 5, 116, 48, y + 5, 116, I.wood); }
  temple(92, top(92, 146), 146, 4);
  // jetty and boat
  for (let x = 82; x < 102; x++) for (let z = 108; z <= 110; z++) if (top(x, z) < L + 2) { P(x, L + 1, z, I.planks); if (x % 5 === 0 && z !== 109) box(x, top(x, z), z, x, L + 2, z, I.wood); }
  boat(112, L, 100);
  // a field of grain and a fence
  for (let x = 58; x < 76; x++) for (let z = 122; z < 132; z++) if (onGrass(x, z)) { P(x, top(x, z) - 1, z, I.dirt); if ((x & 1) === 0) P(x, top(x, z), z, z % 5 === 4 ? 0 : I.vine); }
  const free = (x, z) => onGrass(x, z) && Math.hypot(x - 46, z - 118) > 27 && Math.hypot(x - 92, z - 146) > 9 && top(x, z) > L + 2;
  scatter(13, 9, (x, z) => free(x, z) && z > 60 && top(x, z) < 42, (x, y, z) => oak(x, y, z, rnd() < .4 ? 1.4 : 1));
  scatter(16, 6, (x, z) => free(x, z) && x > 70 && top(x, z) < 46, birch);
  scatter(48, 5, (x, z) => free(x, z) && (top(x, z) > 36 || x < 40), (x, y, z) => pine(x, y, z));
  for (const [x, z] of [[33, 112], [58, 104], [44, 128]]) oak(x, top(x, z), z, 1);
  meadow(150);
  huts.forEach(([x, z]) => spawn('villager', x + (z < 120 ? 6 : 7), top(x + 6, z) + 1, z + 3, 2)); spawn('villager', 50, top(50, 121) + 1, 121, 2);
  spawn('sheep', 80, top(80, 130) + 1, 130, 6); spawn('sheep', 122, top(122, 60) + 1, 60, 5); spawn('fish', 110, L - 3, 104, 9); spawn('bird', 60, 78, 70, 9);
}

function volcano() {
  const L = 26, cx = 62, cz = 62, ch = [[cx + 8, cz + 5], [84, 76], [96, 80], [110, 90], [122, 94]]; // lava channel
  each((x, z, i) => {
    const n = fbm(x * .03 + 7, z * .03, 3), d = Math.hypot(x - cx, (z - cz) * 1.05), dd = d + n * 14;
    let h = L - 13 + noise(x * .05, z * .05) * 3 + 23 * smooth(76, 44, dd);           // shelf
    h += 42 * clamp(1 - (d - 11) / 36, 0, 1) ** 1.45 * (1 + n * .22 * clamp((d - 14) / 10, 0, 1));
    if (d < 11) h = 58 + clamp(d - 7, 0, 4) * 4.4;
    const e = Math.hypot(x - 132, z - 40) + n * 6; h = Math.max(h, L + 5 - Math.max(0, e - 6) * .55); // islet
    const r = Math.hypot(x - 46, z - 134) + n * 7; h = Math.max(h, L + 6 - Math.max(0, r - 7) * .6);
    const b = pathDist(ch, x, z); if (d > 9 && b < 3) h = Math.max(L - 7, h - 3); 
    hm[i] = h;
  });
  roundH(); shores(L);
  each((x, z, i) => {
    const h = hm[i], d = Math.hypot(x - cx, z - cz), b = pathDist(ch, x, z), n = noise(x * .09, z * .09);
    surf[i] = d < 24 + n * 6 || (d < 50 && b < 5.5 + n * 2) ? I.basalt : h <= L + 2 ? I.sand : slope(x, z) > 2 ? I.stone : h > 46 + n * 8 ? I.basalt : I.grass;
  });
  strata({ rock: (y, n, d) => y > 24 && d > 4 ? (F(y / 3) % 3 === 0 ? I.obsidian : I.basalt) : null });
  // magma chamber and feeder pipe on the cut faces, then the crater
  cavern(W - 1, 6.5, 118, 9, 3, 18, I.lava); cavern(100, 6.5, D - 1, 18, 3, 9, I.lava); cavern(40, 7, D - 1, 11, 3, 6, I.water); cavern(W - 1, 7, 50, 6, 3, 11, I.water);
  const lavaL = 66;
  each((x, z, i) => {
    const d = Math.hypot(x - cx, z - cz), b = pathDist(ch, x, z);
    if (d < 13) for (let y = 50; y < hm[i]; y++) P(x, y, z, I.obsidian);
    if (d < 10.5) for (let y = hm[i]; y < lavaL; y++) P(x, y, z, I.lava);
    if (b < 5 && d > 9) for (let y = Math.max(3, hm[i] - 4); y < hm[i]; y++) if (hm[i] > L - 4) P(x, y, z, b < 4 ? I.obsidian : I.basalt);
    if (b < 1.7 && d > 9 && hm[i] > L) { P(x, hm[i], z, I.lava); P(x, hm[i] - 1, z, I.heater); }
  });
  // notch in the rim on the channel side
  for (let z = cz - 4; z < cz + 24; z++) for (let x = cx - 4; x < cx + 24; x++) { const u = (x - cx) * .8 + (z - cz) * .6, v = Math.abs((z - cz) * .8 - (x - cx) * .6), d = Math.hypot(x - cx, z - cz); if (u < 6 || d > 20 || v > 7) continue; const lip = v < 1.6 ? lavaL - 1 : lavaL + 1 + R(Math.max(0, v - 3) * .9); for (let y = lip; y < 84; y++) if (d > 10.4 || y >= lavaL) P(x, y, z, 0); if (v < 1.6 && d > 10 && G(x, lavaL - 2, z)) P(x, lavaL - 2, z, I.obsidian), P(x, lavaL - 1, z, I.lava); }
  each((x, z) => { if (Math.hypot(x - cx, z - cz) < 22) for (let y = 40; y < lavaL; y++) ember(x, y, z); });
  for (const [a, b] of [[0, 0], [4, 2], [-3, 4], [2, -5]]) P(cx + a, lavaL - 1, cz + b, I.spoutlava);
  water(L, I.saltwater);
  // vents hidden in the channel floor just below the rim keep the overflow running
  let vents = 0; each((x, z, i) => { const d = Math.hypot(x - cx, z - cz), f = hm[i] - 1; if (d > 15 && d < 18 && vents < 3 && pathDist(ch, x, z) < 1 && G(x, f, z) === I.heater && G(x, f + 1, z) === I.lava) { vents++; P(x, f, z, I.spoutlava); } });
  // jungle
  const free = (x, z) => onGrass(x, z) && Math.hypot(x - cx, z - cz) > 24 && pathDist(ch, x, z) > 12;
  scatter(60, 5, free, (x, y, z) => { rnd() < .65 ? oak(x, y, z, rnd() < .35 ? 1.3 : .9) : palm(x, y, z); for (let k = 0; k < 4; k++) { const X = x + ri(-3, 3), Z = z + ri(-3, 3); for (let Y = y + 6; Y > y + 2; Y--) if (G(X, Y, Z) === 0 && G(X, Y + 1, Z) === I.leaves) { P(X, Y, Z, I.vine); P(X, Y - 1, Z, G(X, Y - 1, Z) || I.vine); break; } } });
  scatter(22, 6, (x, z) => surf[col(x, z)] === I.sand && top(x, z) > L && slope(x, z) < 2 && pathDist(ch, x, z) > 8, palm);
  meadow(110);
  // reef
  scatter(80, 4, (x, z) => top(x, z) < L - 3 && top(x, z) > L - 14 && (x > 104 && z < 88 || z > 108 && x < 90 || rnd() < .15) && pathDist(ch, x, z) > 9, (x, y, z) => {
    const h = ri(2, Math.max(2, L - 3 - y)); for (let k = 0; k < 4; k++) { const X = x + ri(-1, 1), Z = z + ri(-1, 1); for (let j = 0; j < ri(1, h); j++) if (G(X, top(X, Z) + j, Z) === I.saltwater) P(X, top(X, Z) + j, Z, I.coral); }
    if (h > 3) for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [0, 2]]) if (G(x + a, y + h - 2, z + b) === I.saltwater) P(x + a, y + h - 2, z + b, I.coral), P(x, y + h - 2, z, I.coral);
  });
  // stilt village
  const y = L + 3, deck = (x0, z0, x1, z1) => { box(x0, y - 1, z0, x1, y - 1, z1, I.planks); for (const x of [x0, x1]) for (const z of [z0, z1]) box(x, top(x, z), z, x, y, z, I.wood); };
  const hs = [[104, 124, 'x'], [122, 120, 'z'], [120, 140, 'z'], [98, 142, 'x'], [142, 132, 'z']];
  for (const [x, z, axis] of hs) { deck(x - 7, z - 6, x + 7, z + 6); hut(x, y, z - (axis === 'x' ? 1 : 0), { axis, raised: true, roof: I.wood, a: 4, b: 3 }); }
  deck(104, 129, 106, 137); deck(110, 124, 116, 126); deck(120, 125, 122, 136); deck(104, 140, 114, 142); deck(128, 130, 136, 132); deck(84, 126, 98, 128); deck(66, 124, 84, 126);
  boat(134, L, 112); boat(88, L, 150); boat(148, L, 78);
  hs.forEach(([x, z]) => spawn('villager', x + 6, y + 1, z + 4, 3)); spawn('fish', 130, L - 4, 70, 9); spawn('fish', 80, L - 3, 140, 7); spawn('bird', 80, 80, 60, 8); spawn('sheep', 46, top(46, 134) + 1, 134, 3);
}

const BANDS = [I.brick, I.brick, I.clay, I.marble, I.brick, I.clay, I.clay, I.brick, I.marble, I.marble, I.brick, I.stone];
const band = y => BANDS[((F(y) % 12) + 12) % 12];
function desert() {
  const L = 23, px = 74, pz = 76, ox = 124, oz = 112, mask = new Uint8Array(A);
  const mesa = (x, z) => { let b = 0; const n = noise(x * .06, z * .06) * 7 + noise(x * .2, z * .2) * 1.6; for (const [mx, mz, r, h] of [[24, 34, 21, 62], [14, 70, 11, 50], [118, 18, 19, 56], [150, 44, 10, 46], [66, 14, 10, 47]]) { const d = Math.hypot(x - mx, z - mz) + n; if (d < r) b = Math.max(b, d < r - 7 ? h : d < r - 3 ? h - 9 : h - 21); } return b; };
  each((x, z, i) => {
    const w = x * .8 + z * .6 + noise(x * .02, z * .02) * 26, r = 1 - Math.abs(noise(w * .035, (z - x) * .012)) * 1.7;
    let h = 24 + r * r * 12 + noise(x * .05, z * .05) * 2;
    const o = Math.hypot(x - ox, (z - oz) * 1.15) + noise(x * .09, z * .09) * 4; if (o < 34) h = lerp(L - 5 + Math.max(0, o - 5) * .62, h, smooth(16, 34, o));
    hm[i] = h; mask[i] = 1;
  });
  flatten(px, pz, 31, 27, 10); flatten(96, 138, 9, 27, 8); roundH(); relax(1); shores(L); relax(1); shores(L);
  each((x, z, i) => { const b = mesa(x, z), o = Math.hypot(x - ox, (z - oz) * 1.15); surf[i] = I.sand; if (b > hm[i]) { hm[i] = R(b); mask[i] = 0; surf[i] = band(b); } else if (o < 24 + noise(x * .2, z * .2) * 4 && hm[i] > L && hm[i] < L + 7) surf[i] = I.grass; });
  each((x, z, i) => { // strata by hand: loose sand over banded sandstone
    const h = hm[i], n = noise(x * .03, z * .03) * 3, floor = mask[i] ? h - 5 - F(n) : h;
    for (let y = 0; y < h; y++) m[i + y * SY] = y < 2 ? I.bedrock : y >= floor || y === h - 1 && surf[i] === I.grass ? (y === h - 1 ? surf[i] : I.sand) : y < 5 + n ? I.basalt : band(y + n * .8);
  });
  for (let k = 0; k < 24; k++) { const f = k & 1; blob(f ? W - 1 : ri(4, W - 5), ri(5, 17), f ? ri(4, D - 5) : D - 1, 3, 1.8, 3, (x, y, z, q) => { if (q < .6 + rnd() * .4 && G(x, y, z)) P(x, y, z, pick([I.gold, I.gold, I.marble, I.crystal])); }); }
  cavern(W - 1, 9, 60, 7, 4, 14, I.lava); cavern(120, 11, D - 1, 16, 5, 9, I.water); cavern(50, 10, D - 1, 11, 4, 6, I.oil); cavern(W - 1, 11, 118, 9, 5, 14, I.water);
  water(L);
  // pyramid: 12 steps of 3, hollow, entrance towards the viewer (+z)
  const py = 27, S = 28;
  box(px - S, py - 6, pz - S, px + S, py - 1, pz + S, I.marble);
  for (let k = 0; k < 13; k++) { const s = S - k * 2, y = py + k * 3; for (let yy = 0; yy < 3; yy++) for (let z = -s; z <= s; z++) for (let x = -s; x <= s; x++) P(px + x, y + yy, pz + z, k > 11 ? I.gold : yy === 2 && (Math.abs(x) === s || Math.abs(z) === s) ? I.brick : (x * 7 + z * 13 + y) % 11 === 0 ? I.stone : I.marble); }
  box(px - 2, py + 39, pz - 2, px + 2, py + 40, pz + 2, I.gold); P(px, py + 41, pz, I.lightstone);
  for (let y = 0; y < 14; y++) { const s = 12 - (y > 8 ? y - 8 : 0); box(px - s, py + y, pz - s, px + s, py + y, pz + s, 0); } // chamber
  box(px - 2, py, pz + 12, px + 2, py + 4, pz + S, 0); box(px - 3, py, pz + S - 1, px - 3, py + 6, pz + S, I.gold); box(px + 3, py, pz + S - 1, px + 3, py + 6, pz + S, I.gold); box(px - 3, py + 5, pz + S - 1, px + 3, py + 6, pz + S, I.gold);
  for (let z = pz + 14; z < pz + 26; z++) { P(px - 1, py - 1, z, I.tnt); P(px + 1, py - 1, z, I.tnt); P(px, py - 1, z, I.fuse); if (z % 4 === 0) box(px - 1, py - 3, z, px + 1, py - 2, z, I.tnt); } // the trap
  box(px - 3, py, pz - 3, px + 3, py, pz + 3, I.marble); box(px - 2, py + 1, pz - 1, px + 2, py + 2, pz + 1, I.gold); P(px, py + 3, pz, I.crystal);
  for (const a of [-9, 9]) for (const b of [-9, 0, 9]) { cyl(px + a, pz + b, 1, py, py + 11, I.gold); P(px + a, py + 5, pz + b + 2, I.lightstone); }
  for (const [a, b] of [[-5, -8], [5, -7], [-6, 5], [6, 6]]) for (let r = 0; r < 3; r++) box(px + a - 2 + r, py + r, pz + b - 2 + r, px + a + 2 - r, py + r, pz + b + 2 - r, I.golddust);
  // obelisks and causeway
  for (const s of [-8, 8]) { const x = px + s, z = pz + S + 8, y = top(x, z); box(x - 1, y - 3, z - 1, x + 1, y + 13, z + 1, I.brick); box(x, y + 14, z, x, y + 16, z, I.gold); }
  for (let z = pz + S + 1; z < pz + S + 22; z++) for (let x = px - 2; x <= px + 2; x++) P(x, top(x, z) - 1, z, (x + z) % 5 ? I.marble : I.brick);
  // half-buried ruins
  for (let k = 0; k < 16; k++) { const x = 18 + (k % 4) * 9, z = 112 + (k >> 2) * 9, y = top(x, z), h = ri(2, 11); box(x, y - 4, z, x + 1, y + h, z + 1, I.marble); if (h > 8 && k % 4 < 3) box(x, y + h + 1, z, x + 1, y + h + 1, z + 1, I.gold); }
  for (let k = 0; k < 5; k++) { const x = ri(16, 48), z = ri(110, 142), y = top(x, z); line(x, y - 2, z, x + ri(5, 9), y + ri(0, 3), z + ri(-4, 4), I.marble); }
  { const x = 30, z = 148, y = top(x, z); blob(x, y + 1, z, 5, 6, 5, (X, Y, Z, q) => P(X, Y, Z, q > .55 && Y === y + 4 && Z > z ? I.gold : I.marble)); } // fallen head
  // oasis
  scatter(20, 5, (x, z) => surf[col(x, z)] === I.grass && slope(x, z) < 2, palm); meadow(160);
  // camp
  for (const [x, z, c] of [[86, 142, I.brick], [98, 148, I.marble], [107, 138, I.brick]]) { const y = top(x, z); for (let r = 0; r < 5; r++) for (let l = -4; l <= 4; l++) for (const q of [-(4 - r), 4 - r]) P(x + l, y + r, z + q, l % 3 ? c : I.marble); box(x - 4, y - 2, z - 4, x + 4, y - 1, z + 4, I.brick); }
  { const y = top(96, 136); box(94, y - 2, 134, 98, y - 1, 138, I.stone); shell(94, y, 134, 98, y, 138, I.stone); P(96, y, 136, I.spoutfire); }
  scatter(24, 9, (x, z) => surf[col(x, z)] === I.sand && slope(x, z) < 2 && G(x, top(x, z), z) === 0 && Math.hypot(x - px, z - pz) > 42 && Math.hypot(x - 96, z - 138) > 20, (x, y, z) => { const h = ri(3, 6); box(x, y - 2, z, x, y + h, z, I.leaves); if (h > 3) { P(x + 1, y + 2, z, I.leaves); box(x + 2, y + 2, z, x + 2, y + 4, z, I.leaves); P(x - 1, y + 3, z, I.leaves); } });
  spawn('villager', 97, top(97, 141) + 1, 141, 7); spawn('villager', 112, top(112, 128) + 1, 128, 4); spawn('sheep', 110, top(110, 136) + 1, 136, 5); spawn('fish', ox, L - 2, oz, 4); spawn('bird', 110, 74, 80, 6);
}

function winter() {
  const L = 25, sx = 134, sz = 66, spr = (x, z) => Math.hypot(x - sx, z - sz);
  const lake = (x, z) => Math.hypot((x - 98) / 1.25, z - 108) + noise(x * .05, z * .05) * 9;
  each((x, z, i) => {
    const n = fbm(x * .025, z * .025, 3); let h = 31 + n * 10;
    const back = 1 - (x * .64 + z * .76) / 88, r = 1 - Math.abs(fbm(x * .032 + 9, z * .032, 3)) * 1.9;
    if (back > 0) h += smooth(0, .75, back) * (14 + r * 34);
    const p2 = 1 - Math.hypot(x - 132, z - 22) / 34; if (p2 > 0) h += p2 * 34 + n * 6 * p2;
    const q = lake(x, z); if (q < 46) h = lerp(L - 9 + q * .32, h, smooth(24, 46, q));
    hm[i] = h;
  });
  flatten(36, 122, 22, 31, 11); flatten(sx, sz, 11, 33, 8); roundH();
  each((x, z, i) => { const d = spr(x, z); if (d < 5.5) hm[i] = 29; else if (d < 8) hm[i] = 34; }); shores(L);
  each((x, z, i) => { const d = spr(x, z); surf[i] = d < 9 ? I.stone : hm[i] <= L ? I.gravel : hm[i] === L + 1 || slope(x, z) > 1 ? I.stone : I.dirt; });
  strata(); edgeCaverns(); water(L);
  each((x, z, i) => { // ice lid two thick, snow blankets
    if (hm[i] < L) { P(x, L - 1, z, I.ice); if (hm[i] < L - 1) P(x, L - 2, z, I.ice); if (noise(x * .12, z * .12) > .28) P(x, L, z, I.snow); }
    else if (spr(x, z) > 9) { const h = hm[i], n = noise(x * .08, z * .08); P(x, h, z, I.snow); if (n > -.1) P(x, h + 1, z, I.snow); if (n > .35) P(x, h + 2, z, I.snow); }
  });
  // hot spring: warm stone basin
  for (let z = sz - 6; z <= sz + 6; z++) for (let x = sx - 6; x <= sx + 6; x++) if (spr(x, z) < 5.5) { for (let y = 29; y < 33; y++) P(x, y, z, I.water); }
  P(sx, 26, sz, I.heater); P(sx + 2, 26, sz - 2, I.heater); P(sx - 2, 26, sz + 1, I.heater);
  for (let k = 0; k < 14; k++) { const a = k * .45, x = R(sx + Math.cos(a) * 7), z = R(sz + Math.sin(a) * 7); box(x, 34, z, x, 34 + ri(0, 1), z, k % 3 ? I.stone : I.basalt); }
  const bare = (x, z, r) => { for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) if (Math.hypot(a, b) <= r) { const X = x + a, Z = z + b, h = top(X, Z); P(X, h - 1, Z, I.stone); for (let y = h; y < h + 4; y++) P(X, y, Z, 0); } };
  const flame = (x, z) => { bare(x, z, 4); const y = top(x, z); box(x - 1, y, z - 1, x + 1, y, z + 1, I.stone); P(x, y + 1, z, I.spoutfire); for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) P(x + a, y + 1, z + b, I.brick); };
  const huts = [[36, 105, 'x'], [20, 114, 'z'], [22, 134, 'z'], [40, 142, 'x'], [55, 128, 'x']];
  for (const [x, z, axis] of huts) hut(x, top(x, z), z, { axis, snowy: true, wall: I.wood, post: I.stone, roof: I.marble, a: 5, b: 3, chimney: true });
  flame(38, 122); flame(62, 114); flame(28, 148);
  for (const [x, z] of [[96, 100], [110, 116]]) { box(x - 1, L - 2, z - 1, x + 1, L - 1, z + 1, I.ice); P(x, L - 1, z, I.water); P(x, L - 2, z, I.water); } // fishing holes
  scatter(120, 5, (x, z) => top(x, z) > L + 2 && top(x, z) < 54 && surf[col(x, z)] === I.dirt && ![[38, 122], [62, 114], [28, 148]].some(f => Math.hypot(x - f[0], z - f[1]) < 14) && slope(x, z) < 3 && Math.hypot(x - 36, z - 124) > 24 && spr(x, z) > 13, (x, y, z) => { for (let k = 0; k < 3; k++) P(x, y + k, z, 0); pine(x, y, z, ri(9, 17), true); });
  // icicles under cliff lips
  each((x, z, i) => { const h = hm[i]; if (h > 38 && x < W - 1 && z < D - 1 && rnd() < .5) for (const [a, b] of [[1, 0], [0, 1]]) if (h - top(x + a, z + b) > 4) { const l = ri(1, 4); for (let k = 0; k < l; k++) Pair(x + a, h - 1 - k, z + b, I.ice); } });
  huts.forEach(([x, z]) => spawn('villager', x + 7, top(x + 7, z + 4) + 3, z + 4, 3));
  spawn('wolf', 82, top(82, 60) + 3, 60, 4); spawn('wolf', 140, top(140, 140) + 3, 140, 3); spawn('sheep', 60, top(60, 142) + 3, 142, 5); spawn('fish', 98, L - 6, 108, 8); spawn('bird', 90, 80, 60, 5);
}

function tower(x, z, y, a, b, floors, st) { // footprint half sizes a,b
  const wall = [I.glass, I.brick, I.marble, I.glass][st], frame = [I.iron, I.brick, I.marble, I.stone][st], fh = 5;
  box(x - a, y - 2, z - b, x + a, y - 1, z + b, I.stone);
  let A2 = a, B2 = b;
  for (let f = 0; f < floors; f++) {
    if (st === 2 && f > 0 && f % 4 === 0 && A2 > 4) { A2 -= 2; B2 -= 2; }
    const y0 = y + f * fh;
    for (let yy = 0; yy < fh; yy++) for (let s = -A2; s <= A2; s++) for (let t = -B2; t <= B2; t++) {
      const edge = Math.abs(s) === A2 || Math.abs(t) === B2, corner = Math.abs(s) === A2 && Math.abs(t) === B2; let id = 0;
      if (yy === 4) id = edge ? frame : I.planks;
      else if (corner) id = frame;
      else if (edge) { const k = Math.abs(s) === A2 ? t : s; id = st === 0 ? (k % 4 === 0 ? I.iron : I.glass) : st === 3 ? (yy === 0 ? I.stone : I.glass) : (yy === 1 || yy === 2) && k % 3 !== 0 ? I.glass : wall; if (f === 0 && Math.abs(k) < 2 && yy < 3 && t === B2) id = 0; }
      else if (Math.abs(s) < 2 && Math.abs(t) < 2) id = Math.abs(s) + Math.abs(t) === 2 ? frame : 0;
      P(x + s, y0 + yy, z + t, id);
    }
    if (rnd() < .75) P(x + ri(2, A2 - 1), y0 + 3, z + ri(2, B2 - 1), I.lightstone); if (rnd() < .5) P(x - ri(2, A2 - 1), y0 + 3, z + ri(2, B2 - 1), I.lightstone);
  }
  const t = y + floors * fh; shell(x - A2, t, z - B2, x + A2, t, z + B2, frame);
  if (st === 0) { box(x, t, z, x, Math.min(H - 6, t + 9), z, I.iron); P(x, Math.min(H - 5, t + 10), z, I.lightstone); }
  else if (st === 1) { cyl(x - 2, z - 2, 2, t, t + 4, I.wood); for (const s of [-4, -1]) P(x + s, t, z - 4, I.iron); }
  else if (st === 2) { for (let k = 0; k < 4; k++) box(x - 3 + k, t + k * 2, z - 3 + k, x + 3 - k, t + k * 2 + 1, z + 3 - k, k === 3 ? I.gold : I.marble); }
  else box(x - 2, t, z - 2, x + 1, t + 1, z + 1, I.stone);
}
function city() {
  const g = 22, dz = 30, RL = 47; // street level, dam position, reservoir level
  each((x, z, i) => { hm[i] = z < dz ? 24 + R(noise(x * .06, z * .1) * 3) : g; surf[i] = z < dz ? I.gravel : I.stone; });
  strata({ soilD: 2 }); edgeCaverns();
  // dam: a curved wall of stone with buttresses, holding the reservoir against the slab edges
  const face = x => dz + R(((x - W / 2) / (W / 2)) ** 2 * 6) - 6;
  for (let x = 0; x < W; x++) { const f = face(x);
    for (let y = g - 4; y < 52; y++) { const t = 4 + F((51 - y) / 5); for (let z = f - 1; z < f + t; z++) P(x, y, z, y > 49 ? I.marble : x % 20 === 0 && z >= f + t - 1 ? I.marble : I.stone); if (x % 20 < 3) P(x, y, f + t, I.stone); }
    for (let z = f + 1; z < f + 2; z++) { P(x, 52, z - 2, x % 3 ? 0 : I.iron); P(x, 52, f + 3, x % 3 ? 0 : I.iron); P(x, 53, z - 2, 0); }
    for (let z = 0; z < f - 1; z++) for (let y = top(x, z); y < RL; y++) P(x, y, z, I.water);
    if (x % 20 === 10) P(x, 52, f + 1, I.lightstone);
  }
  each((x, z) => { if (z < face(x) - 1) for (let y = g - 4; y < top(x, z); y++) if (G(x, y, z) === I.dirt) P(x, y, z, I.stone); });
  // streets: five by four blocks
  const p = 26, x0 = 5, z0 = 46, bs = 20;
  for (let z = 42; z < D; z++) for (let x = 0; x < W; x++) {
    const u = (x - x0 + p) % p, v = (z - z0 + p) % p, road = u >= bs || v >= bs, mid = (u === bs + 2 && v < bs && z % 6 < 3) || (v === bs + 2 && u < bs && x % 6 < 3);
    P(x, g - 1, z, mid ? I.marble : road ? I.basalt : I.stone); P(x, g - 2, z, I.stone);
    if (road && ((u >= bs && v < bs - 1 && v % 3 === 1 && v < 3) || 0) ) P(x, g - 1, z, I.marble);
    if (!road) P(x, g, z, I.stone);
  }
  const plan = [ // back row (z=46) to front row; T0..3 tower style + floors, others by name
    ['T1 6', 'T0 10', 'T2 11', 'T3 8', 'plant', 'T0 7'], ['T3 7', 'T2 9', 'T0 12', 'T1 7', 'tanks', 'park'], ['T1 5', 'park', 'T3 8', 'T1 6', 'store', 'low'], ['T3 4', 'T1 4', 'park', 'T3 5', 'low', 'T1 4']];
  if (rnd() < .5) { [plan[0][0], plan[0][3]] = [plan[0][3], plan[0][0]]; [plan[1][0], plan[1][3]] = [plan[1][3], plan[1][0]]; }
  const y = g + 1;
  plan.forEach((row, r) => row.forEach((k, c) => {
    const X = x0 + c * p, Z = z0 + r * p, cx = X + 10, cz = Z + 10;
    if (k[0] === 'T') { const [s, f] = k.slice(1).split(' ').map(Number), fl = f + ri(-1, 1); if (f < 6 || s === 1 && rnd() < .4) { tower(X + 5, cz, y, 4, 8, fl, s); tower(X + 15, Z + 5, y, 4, 4, Math.max(2, fl - 2), 1); tower(X + 15, Z + 15, y, 4, 4, Math.max(2, fl - 1), s === 1 ? 3 : 1); } else tower(cx, cz, y, 8, 8, fl, s); }
    else if (k === 'park') {
      box(X, g - 1, Z, X + bs - 1, g - 1, Z + bs - 1, I.dirt); box(X, g, Z, X + bs - 1, g, Z + bs - 1, I.grass); shell(X, y, Z, X + bs - 1, y, Z + bs - 1, I.leaves);
      for (const [a, b] of [[4, 4], [15, 5], [4, 15], [15, 15]]) oak(X + a, y, Z + b, 1);
      cyl(cx, cz, 4, g - 2, g, I.marble); cyl(cx, cz, 3, g, g, I.water); box(cx, g - 1, cz, cx, y + 2, cz, I.marble); P(cx, y + 3, cz, I.gold); for (const s of [0, 1]) { box(cx + s, g, Z, cx + s, g, cz - 5, I.gravel); box(cx + s, g, cz + 5, cx + s, g, Z + bs - 1, I.gravel); box(cx + s, y, Z, cx + s, y, Z, 0); box(cx + s, y, Z + bs - 1, cx + s, y, Z + bs - 1, 0); }
      for (let j = 0; j < 36; j++) { const a = X + ri(1, 18), b = Z + ri(1, 18); if (G(a, g, b) === I.grass) Pair(a, y, b, I.flower); }
      spawn('villager', cx + 5, y + 1, cz + 5, 4);
    } else if (k === 'tanks') for (const [a, b, h] of [[5, 5, 11], [14, 5, 8], [5, 14, 8], [14, 14, 12]]) { cyl(X + a, Z + b, 4, y, y + h, I.iron, true); cyl(X + a, Z + b, 3, y, y + h - 1, I.oil); cyl(X + a, Z + b, 4, y + h, y + h, I.iron); cyl(X + a, Z + b, 4, y + 4, y + 4, I.brick, true); cyl(X + a, Z + b, 3, y + 4, y + 4, I.oil); P(X + a, y + h + 1, Z + b, I.iron); }
    else if (k === 'store') {
      box(X + 2, y, Z + 2, X + 17, y + 8, Z + 17, 0); shell(X + 2, y, Z + 2, X + 17, y + 7, Z + 17, I.brick); shell(X + 2, y + 4, Z + 2, X + 17, y + 4, Z + 17, I.marble);
      box(X + 3, y, Z + 3, X + 16, y, Z + 16, I.stone); box(X + 4, y + 1, Z + 4, X + 9, y + 4, Z + 15, I.gunpowder); shell(X + 3, y + 1, Z + 3, X + 10, y + 4, Z + 16, I.planks); box(X + 12, y + 1, Z + 4, X + 15, y + 4, Z + 9, I.tnt); box(X + 13, y + 1, Z + 12, X + 15, y + 2, Z + 14, I.c4);
      box(X + 2, y + 8, Z + 2, X + 17, y + 8, Z + 17, I.planks); for (let s = 0; s < 4; s++) box(X + 5 + s, y + 9, Z + 5 + s, X + 14 - s, y + 9, Z + 14 - s, s & 1 ? I.marble : I.tnt); box(X + 11, y + 1, Z + 17, X + 12, y + 3, Z + 17, 0);
    } else if (k === 'plant') {
      for (const [a, b] of [[5, 6], [14, 6]]) for (let h = 0; h < 22; h++) cyl(X + a, Z + b, h < 7 ? 5 : h < 18 ? 4 : 5, y + h, y + h, h === 20 ? I.brick : I.marble, true);
      box(X + 3, y, Z + 12, X + 16, y + 6, Z + 18, I.stone); box(X + 5, y + 1, Z + 13, X + 14, y + 5, Z + 17, 0); for (const a of [6, 9, 12]) box(X + a, y + 1, Z + 15, X + a + 1, y + 2, Z + 15, I.uranium); box(X + 5, y + 2, Z + 18, X + 14, y + 4, Z + 18, I.glass);
      for (const a of [4, 15]) { box(X + a, y + 7, Z + 15, X + a, y + 11, Z + 15, I.iron); P(X + a, y + 12, Z + 15, I.tesla); }
    } else { hut(X + 6, y, Z + 6, { wall: I.brick, roof: I.stone }); hut(X + 6, y, Z + 15, { wall: I.planks, roof: I.brick }); oak(X + 15, y, Z + 10, 1.3); P(X + 15, y - 1, Z + 10, I.dirt); }
  }));
  for (let c = 0; c < 6; c++) { // green verge along the front edge
    const X = x0 + c * p; box(X, g - 1, 151, X + bs - 1, g - 1, D - 1, I.dirt); box(X, g, 151, X + bs - 1, g, D - 1, I.grass);
    for (const a of [4, 14]) oak(X + a, y, 155, .9); for (let j = 0; j < 14; j++) Pair(X + ri(0, bs - 1), y, ri(151, D - 1), I.flower);
  }
  // cars and street lamps
  for (let k = 0; k < 26; k++) { const c = ri(0, 5), x = x0 + c * p - 5 + (k & 1 ? 0 : 3), z = ri(46, D - 8), id = pick([I.brick, I.gold, I.marble, I.coral, I.iron, I.ice, I.brick]) ; if (x < 0 || x > W - 3 || G(x, g, z) || G(x, g, z + 4) || G(x + 1, g, z)|| G(x + 1, g, z + 4)) continue; const q = id === I.ice || id === I.coral ? I.lightstone : id; box(x, g, z, x + 1, g, z + 4, q); box(x, g + 1, z + 1, x + 1, g + 1, z + 3, I.glass); }
  for (let r = 0; r < 5; r++) for (let c = 0; c < 6; c++) for (const s of [0, 10]) { const x = x0 + c * p - 1, z = z0 + r * p - 6 + s; if (z < D && x < W && z > 42 && G(x, g, z) === 0) { box(x, g, z, x, g + 5, z, I.iron); P(x, g + 6, z, I.lightstone); } }
  for (const [x, z] of [[28, 70], [54, 96], [80, 122], [106, 96], [28, 148], [106, 148], [132, 122]]) spawn('villager', x, g + 1, z, 4);
  spawn('bird', 80, 86, 60, 8); spawn('fish', 80, 38, 10, 6);
}

function caverns() {
  const sD = (x, z) => x * .64 + z * .76; // depth towards the viewer, 0..222
  // shelves: [floor bottom, floor top, reach]
  const SH = [[0, 14, 400], [32, 38, 146], [53, 59, 112], [74, 83, 80]], mid = [23, 45, 66];
  const reach = new Float32Array(A), wall = new Float32Array(A), n1 = new Float32Array(A), n2 = new Float32Array(A);
  each((x, z, i) => { n1[i] = fbm(x * .04, z * .04, 3); n2[i] = fbm(x * .07 + 31, z * .07, 2); reach[i] = sD(x, z) + n1[i] * 26; wall[i] = sD(x, z) + n2[i] * 16; });
  const pil = []; for (const [k, a, b] of [[0, 44, 96], [0, 104, 40], [0, 74, 76], [1, 40, 70], [1, 88, 34], [1, 66, 58], [2, 56, 30], [2, 26, 56]]) pil.push([k, a + ri(-3, 3), b + ri(-3, 3), 4 + rnd() * 2]);
  each((x, z, i) => {
    for (let k = 0; k < 4; k++) {
      const [b, t, rc] = SH[k], dd = rc - reach[i]; if (dd < 0) continue;
      const lip = k ? clamp(4 - dd * .3, 0, 3) : 0, y0 = k ? R(b + lip + n2[i] * 2) : 0, y1 = R(t + n1[i] * (k ? 3 : 2) + (k === 3 ? n2[i] * 3 : 0));
      for (let y = y0; y < y1; y++) { const w = y + n1[i] * 4; m[i + y * SY] = y < 2 ? I.bedrock : k === 3 && y >= y1 - 1 ? I.grass : k === 3 && y >= y1 - 4 && y > y0 + 2 ? I.dirt : F(w) % 9 === 0 ? I.basalt : F(w) % 14 === 5 && n2[i] > 0 ? I.marble : I.stone; }
      if (k === 0) hm[i] = y1;
    }
    const e = Math.min(x, z) + n2[i] * 5, tp = wall[i] < 40 || e < 5 ? Math.min(77, 80 - Math.max(0, reach[i] - 72) * .62) : 0;
    for (let y = 14; y < tp; y++) if (!m[i + y * SY]) m[i + y * SY] = F(y + n1[i] * 5) % 8 < 2 ? I.basalt : I.stone;
  });
  for (const [k, x, z, r] of pil) for (let y = SH[k][1] - 2; y < SH[k + 1][0] + 3; y++) { const t = Math.abs(y - mid[k]) / 9, q = r * (.7 + t * t * .9); for (let b = -9; b <= 9; b++) for (let a = -9; a <= 9; a++) if (Math.hypot(a, b) < q + noise((x + a) * .3, (z + b) * .3 + y * .2)) Pair(x + a, y, z + b, F(y) % 7 === 0 ? I.basalt : I.stone); }
  const floorAt = (x, z, k) => { for (let y = mid[k]; y > 1; y--) if (G(x, y, z)) return y + 1; return 2; };
  const seen = (x, z, k) => { const i = col(x, z); return reach[i] < SH[k][2] - 3 && wall[i] > 36 && G(x, mid[k], z) === 0; };
  // gunpowder, coal, gold and crystal seams through the slabs
  each((x, z, i) => { for (let k = 1; k < 4; k++) { const y = R(SH[k][0] + 3.4 + n1[i] * 2); if (m[i + y * SY] === I.stone && m[i + (y - 1) * SY] && m[i + (y + 1) * SY] && Math.abs(n2[i]) < .13) m[i + y * SY] = k === 2 ? I.gunpowder : I.coal; } const y = R(8 + n2[i] * 5); if (m[i + y * SY] === I.stone && Math.abs(n1[i]) < .12 && Math.hypot(x - 126, z - 92) > 46) m[i + y * SY] = I.gunpowder; });
  for (let k = 0; k < 70; k++) { const x = k % 3 ? ri(2, W - 3) : W - 1, z = k % 3 === 1 ? D - 1 : ri(2, D - 3), y = k < 35 ? ri(4, 11) : ri(30, 80), id = pick([I.gold, I.crystal, I.crystal, I.obsidian]), r = 1.5 + rnd() * 2; blob(x, y, z, r, r * .8, r, (X, Y, Z) => { const c = G(X, Y, Z); if (c === I.stone || c === I.basalt) P(X, Y, Z, id); }); }
  // lava lake (screen right) and still water (screen left), both sunk into the bottom floor
  const pool = (cx, cz, rx, rz, L, liq, lin, bed) => { for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) { const q = Math.hypot((x - cx) / rx, (z - cz) / rz) + n2[col(x, z)] * .22; if (q < 1.18) { for (let y = bed - 2; y < L + (q < 1 ? 0 : 1); y++) P(x, y, z, q < 1 && y >= bed + q * 2 ? liq : lin); if (q < 1) for (let y = L; y < L + 5; y++) P(x, y, z, 0); } } };
  pool(126, 92, 27, 23, 13, I.lava, I.obsidian, 6); pool(58, 134, 30, 19, 13, I.water, I.stone, 5);
  each((x, z) => { for (let y = 5; y < 13; y++) ember(x, y, z); });
  // waterfall: spring on the second shelf, down past the first to the lake, skimmed by drains at its edge
  let fx = 40, fz = 100; const ez = (k, x) => { for (let z = D - 1; z > 0; z--) if (reach[col(x, z)] < SH[k][2]) return z; return 0; };
  { const z1 = ez(1, fx), y = floorAt(fx, z1 - 5, 1); for (let z = z1 - 12; z <= z1 + 1; z++) for (let a = -2; a <= 2; a++) { P(fx + a, y - 1, z, I.stone); P(fx + a, y - 2, z, I.stone); for (let q = 0; q < 6; q++) P(fx + a, y + q, z, q < 2 && Math.abs(a) === 2 ? I.stone : 0); } box(fx - 2, y, z1 - 13, fx + 2, y + 5, z1 - 12, I.basalt); for (let a = -1; a <= 1; a++) { P(fx + a, y, z1 - 11, I.spoutwater); P(fx + a, y + 1, z1 - 11, I.spoutwater); P(fx + a, y + 2, z1 - 11, I.basalt); } fz = z1;
    for (let z = z1 + 2; z < 134; z++) for (let a = -4; a <= 4; a++) { for (let yy = 13; yy < y + 2 && yy < 60; yy++) if (yy < 30 || z < z1 + 8) P(fx + a, yy, z, 0); for (let yy = 5; yy < 13; yy++) P(fx + a, yy, z, Math.abs(a) === 4 || yy < 8 ? I.stone : I.water); if (Math.abs(a) === 4) P(fx + a, 13, z, I.stone); }
    box(fx - 4, 5, z1 + 1, fx + 4, 13, z1 + 1, I.stone); }
  skim(fx, fz + 8, 15, 13, 3); skim(58, 134, 40, 13, 9);
  // growth on every level
  for (let k = 0; k < 3; k++) {
    const put = (n, gap, fn, extraTest) => scatter(n, gap, (x, z) => seen(x, z, k) && (!extraTest || extraTest(x, z)) && (() => { const f = floorAt(x, z, k), c = G(x, f - 1, z); return PH[c] === 'solid' && Math.abs(x - fx) > 7 && f < mid[k] - 1 && G(x, f, z) === 0; })(), (x, _, z) => fn(x, floorAt(x, z, k), z));
    const nearLip = (x, z) => reach[col(x, z)] > (k ? SH[k][2] - 44 : 80);
    each((x, z, i) => { if (n2[i] > .08 && seen(x, z, k)) { const f = floorAt(x, z, k); if (G(x, f - 1, z) === I.stone && G(x, f, z) === 0) P(x, f - 1, z, I.grass); } });
    put([12, 11, 9][k], 9, (x, y, z) => shroom(x, y, z, ri(5, k === 0 ? 14 : 10), 2.5 + rnd() * 3.5), nearLip);
    put([14, 12, 8][k], 8, (x, y, z) => crystals(x, y, z, ri(3, 6), k === 0 ? ri(6, 17) : ri(4, 11)), nearLip);
    put(30, 3, (x, y, z) => P(x, y, z, I.mushroom)); put(8, 5, (x, y, z) => { P(x, y, z, I.lightstone); }, nearLip);
    if (k < 2) for (let q = 0; q < 170; q++) { // vines, stalactites and hanging crystals from the slab above
      const x = ri(1, W - 2), z = ri(1, D - 2), i = col(x, z), e = SH[k + 1][2] - reach[i]; if (e < 0 || e > 40 || G(x, mid[k], z)) continue;
      let y = mid[k]; while (y < 90 && !G(x, y, z)) y++; const l = ri(3, 10), id = e < 8 ? I.vine : pick([I.stone, I.stone, I.crystal, I.vine]);
      for (let j = 1; j <= l; j++) { Pair(x, y - j, z, id); if (id !== I.vine && j < l / 2) { Pair(x + 1, y - j, z, id); Pair(x, y - j, z + 1, id); } }
    }
  }
  // forest on the roof
  scatter(26, 6, (x, z) => reach[col(x, z)] < 70, (x, _, z) => { let y = H - 1; while (y > 0 && !G(x, y, z)) y--; if (y < 84 && G(x, y, z) === I.grass) pine(x, y + 1, z, ri(5, 8)); });
  // lost temple on the bottom floor in the middle
  { const x = 96, z = 128, y = 14; box(x - 13, y - 4, z - 13, x + 13, y - 1, z + 13, I.stone); box(x - 13, y, z - 13, x + 13, y + 14, z + 13, 0); box(x - 11, y - 1, z - 11, x + 11, y - 1, z + 11, I.marble); temple(x, y, z, 8, { h: 9, ruin: true }); for (let k = 0; k < 14; k++) { const a = x + pick([-8, -4, 0, 4, 8]), b = z + pick([-8, 8]); for (let j = 0; j < ri(2, 8); j++) Pair(a + 1, y + 10 - j, b, I.vine); } for (let r = 0; r < 3; r++) box(x - 6 + r, y + 2 + r, z + 3 + r, x - 2 - r, y + 2 + r, z + 7 - r, I.golddust); for (let s = 0; s < 5; s++) { box(x - 12 + s, y, z + 12, x - 12 + s, y + ri(0, 4), z + 12, I.marble); } }
  spawn('villager', 96, 16, 146, 5); spawn('villager', 84, 16, 142, 4); spawn('fish', 58, 9, 136, 6); spawn('bird', 90, 88, 110, 4); spawn('golem', 116, 16, 140, 1);
}

function lab() {
  const g = 20;
  each((x, z, i) => { hm[i] = g; surf[i] = I.marble; }); strata({ soilD: 1, soil: I.stone }); edgeCaverns();
  each((x, z) => { P(x, g - 1, z, x % 13 === 0 || z % 13 === 0 ? I.basalt : I.marble); P(x, g - 2, z, I.stone); });
  shell(0, g, 0, W - 1, g, D - 1, I.basalt);
  // tanks: every powder and liquid, thirteen apart, filling the back of the room
  const list = MATS.filter(q => q.p === 'powder' || q.p === 'liquid').map(q => q.id), HOT = new Set([I.lava, I.moltenglass, I.molteniron, I.moltengold]);
  list.forEach((id, n) => {
    const c = n % 11, r = F(n / 11), x = 9 + c * 14, z = 9 + r * 15, y = g, hot = HOT.has(id), few = id === I.uranium || id === I.nitro, d = MATS[id];
    const lv = hot ? 5 : 5 + (n * 7) % 4;
    if (hot) { box(x - 5, y - 1, z - 5, x + 5, y, z + 5, I.bedrock); shell(x - 5, y + 1, z - 5, x + 5, y + lv, z + 5, I.heater); shell(x - 5, y + lv + 1, z - 5, x + 5, y + lv + 1, z + 5, I.obsidian); box(x - 4, y, z - 4, x + 4, y, z + 4, I.heater); }
    else { box(x - 5, y - 1, z - 5, x + 5, y - 1, z + 5, I.obsidian); box(x - 5, y, z - 5, x + 5, y, z + 5, I.glass); shell(x - 5, y + 1, z - 5, x + 5, y + 10, z + 5, I.glass); }
    if (few) box(x - 1, y + 1, z - 1, x + 1, y + 1, z + 1, id); else box(x - 4, y + 1, z - 4, x + 4, y + lv, z + 4, id);
    if (id === I.nitro) shell(x - 2, y + 1, z - 2, x + 2, y + 2, z + 2, I.glass);
    if (d.life) for (const [a, b] of id === I.liquidnitrogen ? [[0, 0], [2, 2], [-2, 2], [2, -2], [-2, -2]] : [[2, 0], [-2, 0]]) { P(x + a, y + 10, z + b, I.cloner); extra.push([idx(x + a, y + 10, z + b), id]); }
    if (d.life || id === I.nitro) box(x - 5, y + 11, z - 5, x + 5, y + 11, z + 5, I.glass);
  });
  const stand = (x, z, r) => box(x - r, g, z - r, x + r, g, z + r, I.stone);
  { let i = 0; for (let x = 14; x < 74; x += 5, i++) { const h = 3 + F(i * .8); box(x, g, 146, x, g + h, 149, I.tnt); } line(6, g, 147, 74, g, 147, I.fuse); for (let x = 14, i = 0; x < 74; x += 5, i++) box(x, g, 146, x, g + 3 + F(i * .8), 149, I.tnt); } // dominoes on a fuse
  { const x = 30, z = 108; for (let k = 0; k < 16; k++) cyl(x, z, 13 - F(k * .62), g + k, g + k, k % 4 === 3 ? I.obsidian : I.basalt); cyl(x, z, 2, g + 4, g + 16, I.obsidian); blob(x, g + 6, z, 6, 4, 6, (a, b, c) => P(a, b, c, I.obsidian)); blob(x, g + 6, z, 4, 2.6, 4, (a, b, c) => P(a, b, c, b < g + 7 ? I.gunpowder : I.coal)); cyl(x, z, 1, g + 9, g + 15, I.sulfur); shell(x - 15, g, z - 15, x + 15, g + 3, z + 15, I.glass); } // volcano beaker
  { const x = 66, z = 108; box(x - 9, g, z - 9, x + 9, g + 6, z + 9, I.glass); box(x - 8, g + 1, z - 8, x + 8, g + 6, z + 8, 0); box(x - 8, g + 1, z - 8, x + 8, g + 4, z + 8, I.water); for (const a of [-9, 9]) for (const b of [-9, 9]) box(x + a, g, z + b, x + a, g + 21, z + b, I.iron); box(x - 9, g + 21, z - 9, x + 9, g + 21, z + 9, I.glass); box(x - 4, g + 15, z - 4, x + 4, g + 15, z + 4, I.wax); shell(x - 4, g + 16, z - 4, x + 4, g + 18, z + 4, I.wax); box(x - 3, g + 16, z - 3, x + 3, g + 18, z + 3, I.sodium); for (const a of [-4, 4]) for (const b of [-4, 4]) box(x + a, g + 16, z + b, x + a, g + 21, z + b, I.iron); } // sodium on a wax tray: melt it
  { const x = 98, z = 106; cyl(x, z, 7, g, g + 1, I.stone); cyl(x, z, 7, g + 1, g + 5, I.glass, true); cyl(x, z, 6, g + 1, g + 5, 0); box(x, g + 1, z, x, g + 26, z, I.iron); for (const [a, b, h, id] of [[1, 0, 24, I.sand], [-1, 0, 19, I.water], [0, 1, 14, I.golddust], [0, -1, 9, I.salt]]) { line(x, g + h, z, x + a * 4, g + h, z + b * 4, I.iron); P(x + a * 4, g + h, z + b * 4, I.cloner); extra.push([idx(x + a * 4, g + h, z + b * 4), id]); } for (const [a, b] of [[4, 0], [-4, 0], [0, 4], [0, -4], [5, 0], [-5, 0], [0, 5], [0, -5], [4, 1], [-4, 1], [1, 4], [1, -4]]) P(x + a, g + 1, z + b, I.drain); } // cloner tower over drains
  { const x = 134, z = 108; stand(x, z, 9); box(x - 1, g, z - 1, x + 1, g + 18, z + 1, I.stone); P(x, g + 19, z, I.tesla); for (let k = 0; k < 40; k++) { const a = k * .39, r = 8; P(R(x + Math.cos(a) * r), g + 1 + F(k * .55), R(z + Math.sin(a) * r), I.iron); P(R(x + Math.cos(a) * r), g + 2 + F(k * .55), R(z + Math.sin(a) * r), I.iron); if (k % 8 === 0) box(R(x + Math.cos(a) * r), g, R(z + Math.sin(a) * r), R(x + Math.cos(a) * r), g + 1 + F(k * .55), R(z + Math.sin(a) * r), I.iron); } } // tesla helix
  { const x = 96, z = 142; stand(x, z, 8); box(x - 5, g + 1, z - 5, x + 5, g + 10, z + 5, I.iron); box(x - 3, g + 4, z - 3, x + 3, g + 8, z + 3, 0); box(x - 3, g + 4, z - 3, x + 3, g + 5, z + 3, I.gunpowder); shell(x - 5, g + 11, z - 5, x + 5, g + 14, z + 5, I.brick); box(x - 4, g + 11, z - 4, x + 4, g + 13, z + 4, I.thermite); } // thermite over an iron safe
  { const x = 134, z = 142; stand(x, z, 11); for (let a = -9; a <= 9; a += 3) for (let b = -9; b <= 9; b += 6) { P(x + a, g + 1, z + b, I.wood); box(x + a, g + 2, z + b, x + a, g + 4 + (Math.abs(a) >> 1), z + b, I.firework); } for (let b = -9; b <= 9; b += 6) line(x - 10, g + 1, z + b + 1, x + 10, g + 1, z + b + 1, I.fuse); line(x + 10, g + 1, z - 8, x + 10, g + 1, z + 10, I.fuse); for (let a = -9; a <= 9; a += 3) for (let b = -9; b <= 9; b += 6) P(x + a, g + 2, z + b + 1, I.fuse); } // firework rack
  for (let x = 13; x < W; x += 26) for (const z of [90, 128]) { box(x, g, z, x, g + 5, z, I.marble); P(x, g + 6, z, I.lightstone); }
  spawn('villager', 82, g + 1, 130, 4);
}

function blank() { each((x, z, i) => { const e = Math.min(x, z, W - 1 - x, D - 1 - z); hm[i] = e < 2 ? 22 : 20; surf[i] = e < 2 ? I.marble : I.stone; }); strata({ soil: I.stone }); }

// ---- finishing ----
const PASS = MATS.map(q => q.p === 'empty' || q.p === 'gas' || q.p === 'fire' || q.p === 'liquid');
const GROWN = { coral: 13, vine: 15, crystal: 8, mushroom: 7 };
const LIFE = Uint8Array.from(MATS, q => GROWN[q.k] ?? (q.life ? Math.min(250, q.life[1]) : 0));
const FIRM = MATS.map(q => q.k === 'snow' ? 0 : q.k === 'dirt' ? I.stone : q.k === 'clay' ? I.brick : q.k === 'coal' ? I.basalt : q.k === 'golddust' ? I.gold : I.stone);
const LAVAOK = new Set([I.obsidian, I.lava, I.spoutlava, I.bedrock, 0]), NOWATER = new Set([I.dirt, I.iron, I.gunpowder, I.coal, I.sodium, I.uranium, I.salt]);
function settle(sandAs, open) {
  const LIQ = MATS.map(q => q.p === 'liquid'), POW = MATS.map(q => q.p === 'powder'), DIR = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const firm = id => id === I.sand ? sandAs : FIRM[id];
  for (let pass = 0; pass < 4; pass++) {
    let ch = 0;
    for (let y = 2; y < H; y++) for (let z = 0; z < D; z++) { let i = idx(0, y, z); for (let x = 0; x < W; x++, i++) {
      const id = m[i]; if (!id) continue;
      if (LIQ[id] && pass === 0) { // line pools: no mud, no rust, no molten walls
        const hot = id === I.lava, wet = id === I.water || id === I.saltwater; if (!hot && !wet || open) continue;
        const f = j => { const c = m[j]; if (hot ? PH[c] === 'solid' && c !== I.obsidian && MATS[c].hard < 1 || PH[c] === 'powder' : NOWATER.has(c)) m[j] = hot ? I.obsidian : I.stone; };
        if (x) f(i - 1); if (x < W - 1) f(i + 1); if (z) f(i - SZ); if (z < D - 1) f(i + SZ); f(i - SY);
      } else if (POW[id]) {
        const b = m[i - SY]; let loose = PASS[b] && DENS[b] < DENS[id];
        if (!loose) for (const [a, c] of DIR) { const X = x + a, Z = z + c; if (X < 0 || Z < 0 || X >= W || Z >= D) continue; const s = m[i + a + c * SZ], u = m[i + a + c * SZ - SY]; if (PASS[s] && PASS[u] && DENS[s] < DENS[id] && DENS[u] < DENS[id]) { loose = true; break; } }
        if (loose) { m[i] = firm(id); ch++; if (id === I.snow && b === I.dirt && open === 0) m[i - SY] = I.stone; }
      }
    } }
    if (!ch && pass) break;
  }
}

// Nearest standing room: two open cells above a solid or powder floor.
function footing(x0, y0, z0) {
  const air = (x, y, z) => G(x, y, z) === 0;
  for (let r = 0; r < 9; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) if (Math.max(Math.abs(dx), Math.abs(dz)) === r) for (let y = y0 + 3; y > y0 - 6; y--) {
    const x = F(x0) + dx, z = F(z0) + dz, f = PH[G(x, y - 1, z)];
    if (air(x, y, z) && air(x, y + 1, z) && air(x, y + 2, z) && (f === 'solid' || f === 'powder') && G(x, y - 1, z) !== I.leaves) return [x, y, z];
  }
  return [x0, y0, z0];
}

const GEN = { eden, volcano, desert, winter, city, caverns, lab, blank };
export function generate(world, lifeSim, id, seed = 1) {
  world.clear?.(); lifeSim?.clear?.();
  m = world.mat; m.fill(0); life = null; hm = new Float32Array(A); surf = new Uint8Array(A); extra = [];
  const queue = []; life = { spawn: (...a) => queue.push(a) }; // creatures arrive once the ground is final
  seedRng(seed); (GEN[id] || blank)(); settle(I.stone, id === 'lab' ? 1 : 0);
  for (let i = 0; i < A; i++) m[i] = m[i + SY] = I.bedrock;
  // Drains eat any neighbour that is not eternal and heaters melt theirs, so both sit in bedrock.
  for (let i = 2 * SY; i < N - SY; i++) if (m[i] === I.drain || m[i] === I.heater) { const x = i % W, z = F(i / W) % D; for (const o of [x ? -1 : 0, x < W - 1 ? 1 : 0, z ? -SZ : 0, z < D - 1 ? SZ : 0, -SY, m[i] === I.heater ? SY : -SY]) { const c = m[i + o]; if (PH[c] === 'solid' && MATS[c].hard < 1 || PH[c] === 'powder') m[i + o] = I.bedrock; } }
  const heat = world.heat, lf = world.life; for (let i = 0; i < N; i++) heat[i] = H0[m[i]];
  // Grown things start nearly full grown; mortal matter gets its span (one byte, as world.js scales it).
  for (let i = 0; i < N; i++) { const c = LIFE[m[i]]; lf[i] = c > 100 ? c - (i * 7919 >>> 3) % (c >> 1) : c; }
  for (const [i, v] of extra) lf[i] = v;
  world.chunkDirty.fill(1); world.chunkActive.fill(1);
  for (const [k, x, y, z, n] of queue) { const [a, b, c] = k === 'fish' || k === 'bird' ? [x, y, z] : footing(x, y, z); lifeSim?.spawn?.(k, a, b, c, n); }
}
