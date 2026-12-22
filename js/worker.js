// Simulation thread: owns the grid, the powers and the creatures. Sends only changed chunks.
import { W, H, D, CS, CW, CH, CD, CN, CHUNK_BYTES, BOX, inb, idx, SY, SZ } from './constants.js';
import { MATS, MID } from './materials.js';
import { World } from './world.js';
import { Powers } from './powers.js';
import { Life } from './life.js';
import { generate } from './worlds.js';

const world = new World(), life = new Life(world), powers = new Powers(world, life);
const KINDS = { villager: 5, sheep: 5, wolf: 3, bird: 9, fish: 8, demon: 1, golem: 1 };
let ready = false, paused = false, speed = 1, acked = true, acc = 0, last = performance.now(), ms = 0, stepOnce = 0, frame = 0;
let undo = [], evs = [];
const guard = (name, fn) => { try { return fn(); } catch (e) { console.error('[' + name + ']', e); } };

function mark() { if (!ready) return; undo.push({ w: world.snapshot(), l: life.snapshot() }); if (undo.length > 6) undo.shift(); }
function load(id, seed) {
  powers.clear(); undo = []; world.barrier = null; world.gravity = 1; world.wind = [0, 0];
  generate(world, life, id, seed); world.chunkDirty.fill(1); full = true; ready = true;
}
const PH = MATS.map(m => m.p);
function brush(m) {
  const id = m.mode === 'erase' ? 0 : m.mat, r = m.r, r2 = (r + .3) ** 2, def = MATS[id], loose = def.p !== 'solid';
  // Place grows out of the surface; pour drops from above; the rest act on what is there.
  const off = m.mode === 'place' ? Math.max(0, r * .6) : 0;
  let cx = Math.round(m.x + m.nx * off), cy = Math.round(m.y + m.ny * off), cz = Math.round(m.z + m.nz * off);
  if (m.mode === 'pour') cy = Math.min(H - 2 - (r >> 1), Math.max(cy + 26, 60));
  const hy = m.shape === 'disc' || m.mode === 'pour' ? Math.min(r, 1) : r;
  for (let y = -hy; y <= hy; y++) for (let z = -r; z <= r; z++) for (let x = -r; x <= r; x++) {
    const d2 = m.shape === 'cube' ? 0 : x * x + z * z + (m.shape === 'disc' || m.mode === 'pour' ? 0 : y * y);
    if (d2 > r2) continue;
    const X = cx + x, Y = cy + y, Z = cz + z; if (!inb(X, Y, Z)) continue;
    const cur = world.mat[idx(X, Y, Z)];
    if (m.mode === 'heat') { world.addHeat(X, Y, Z, 14); continue; }
    if (m.mode === 'cool') { world.addHeat(X, Y, Z, -14); continue; }
    if (m.mode === 'erase') { if (cur && Y > 0) world.set(X, Y, Z, 0); continue; }
    if (Math.random() > m.density) continue;
    if (m.mode === 'replace') { if (cur && cur !== id && cur !== MID.bedrock) world.set(X, Y, Z, id); continue; }
    if (m.mode === 'pour' && Math.random() > .35) continue;
    if (cur === 0 || PH[cur] === 'gas' || PH[cur] === 'fire') world.set(X, Y, Z, id);
  }
}
onmessage = e => {
  const m = e.data;
  guard(m.t, () => {
    if (m.t === 'ack') acked = true;
    else if (m.t === 'world') load(m.id, m.seed);
    else if (m.t === 'set') {
      if ('paused' in m) paused = m.paused; if ('speed' in m) speed = m.speed; if ('night' in m) world.night = m.night; if ('wind' in m) world.wind = m.wind;
      if ('gravity' in m && m.gravity !== world.gravity) { world.gravity = m.gravity; world.chunkActive.fill(1); }
    }
    else if (!ready) return;
    else if (m.t === 'brush') brush(m);
    else if (m.t === 'mark') mark();
    else if (m.t === 'step') stepOnce++;
    else if (m.t === 'rewind') { const s = undo.pop(); if (s) { powers.clear(); world.restore(s.w); life.restore(s.l); world.chunkDirty.fill(1); full = true; world.chunkActive.fill(1); world.emit('whoosh', W / 2, H / 2, D / 2, 1); } }
    else if (m.t === 'power') {
      const p = m.p;
      if (KINDS[m.id]) { if (m.phase === 'down') { life.spawn(m.id, p.x + p.nx, p.y + p.ny, p.z + p.nz, Math.max(1, Math.round(KINDS[m.id] * (p.s || 1)))); life.notePower(m.id, p.x, p.y, p.z); } return; }
      powers[m.phase](m.id, p);
      if (m.phase === 'down') life.notePower(m.id, p.x, p.y, p.z);
    }
  });
};
function tick() { guard('powers', () => powers.update()); guard('life', () => life.update()); guard('step', () => world.step()); }

const MAXC = 160; let cursor = 0, full = true;
let boxes = new Float32Array(BOX * 16000);
function send() {
  // At most MAXC chunks a frame, resuming where the last one stopped, so chaos costs the page a fixed amount.
  const ids = [], max = full ? CN : MAXC; let k = 0;
  for (; k < CN && ids.length < max; k++) { const c = (cursor + k) % CN; if (world.chunkDirty[c]) ids.push(c); }
  cursor = (cursor + k) % CN; full = false;
  const out = new Uint8Array(ids.length * CHUNK_BYTES), { mat, heat } = world; let o = 0;
  for (const c of ids) {
    const cy = (c / (CW * CD)) | 0, cz = ((c / CW) | 0) % CD, cx = c % CW; world.chunkDirty[c] = 0;
    for (let y = cy * CS; y < cy * CS + CS; y++) for (let z = cz * CS; z < cz * CS + CS; z++) {
      let i = cx * CS + z * SZ + y * SY; for (let x = 0; x < CS; x++, i++) { out[o++] = mat[i]; out[o++] = heat[i]; }
    }
  }
  let n = 0;
  n = guard('box', () => world.writeBoxes(boxes, n)) ?? n; n = guard('box', () => life.writeBoxes(boxes, n)) ?? n; n = guard('box', () => powers.writeBoxes(boxes, n)) ?? n;
  const b = boxes.slice(0, n), idArr = Uint16Array.from(ids);
  let active = 0; for (let c = 0; c < CN; c++) active += world.chunkActive[c] ? 1 : 0;
  const stats = { ...life.stats, tick: world.tick, div: world.div, ms, active, debris: world.debris.n };
  if (frame++ % 20 === 0) stats.counts = Array.from(world.counts.subarray(0, MATS.length));
  postMessage({ t: 'frame', ids: idArr, chunks: out, boxes: b, nboxes: n / BOX, events: world.events.splice(0), power: guard('state', () => powers.state) || [], stats }, [idArr.buffer, out.buffer, b.buffer]);
  acked = false;
}
const ch = new MessageChannel(); ch.port1.onmessage = loop;
function loop() {
  const now = performance.now(); acc += Math.min(60, now - last) * speed; last = now;
  if (ready) {
    let did = 0; const t0 = performance.now();
    if (paused) { acc = 0; if (stepOnce) { stepOnce--; tick(); did = 1; } else guard('powers', () => powers.updatePaused?.()); }
    else while (acc >= 1000 / 60 && did < 4 && performance.now() - t0 < 24) { tick(); did++; acc -= 1000 / 60; }
    if (acc > 50) acc = 50;
    if (did) ms = ms * .9 + (performance.now() - t0) / did * .1;
    if (acked) guard('send', send);
  }
  setTimeout(loop, 4);
}
loop();
postMessage({ t: 'ready' });
