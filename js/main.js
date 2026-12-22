// Main thread: wires worker, renderer, fx, audio, UI; owns pointer input and the camera.
import { W, H, D, N, CS, CW, CD, SY, SZ, idx, inb } from './constants.js';
import { MATS, MID } from './materials.js';
import { POWERS } from './catalog.js';
import { Camera } from './camera.js';
import { Renderer } from './renderer.js';
import { Fx } from './fx.js';
import { Audio } from './audio.js';
import { UI } from './ui.js';

const canvas = document.getElementById('view');
const fatal = msg => { const f = document.getElementById('fatal'); if (f) { f.textContent = msg; f.hidden = false; } console.error(msg); };
let renderer;
try { renderer = new Renderer(canvas); } catch (e) { fatal('Godbox needs WebGL 2, which this browser did not provide. ' + e.message); throw e; }

const mirror = new Uint8Array(N * 2), cam = new Camera(), audio = new Audio();
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
worker.onerror = e => fatal('The simulation thread failed to start. ' + (e.message || ''));
const POW = Object.fromEntries(POWERS.map(p => [p.id, p]));
const lin = c => c.map(v => v / 255);
let owed = false, fx = new Fx(), auto = 1, stats = {}, power = [], boxes = new Float32Array(0), nboxes = 0, night = .08, ui = null, fps = 60;

const game = {
  state: { tool: 'power', mat: MID.sand, power: 'hand', mode: 'place', r: 5, shape: 'sphere', density: 1, strength: 1, paused: false, speed: 1, gravity: 1, night: .08, quality: .75, volume: .6, world: 'eden', seed: 7, photo: false },
  audio, camera: cam, pick: { hit: false, x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, mat: 0, heat: 60 },
  set(p) {
    const s = game.state; Object.assign(s, p); const m = { t: 'set' };
    for (const k of ['paused', 'speed', 'gravity', 'night']) if (k in p) m[k] = s[k];
    if (Object.keys(m).length > 1) worker.postMessage(m);
    if ('quality' in p) { auto = 1; renderer.setQuality(s.quality); }
    if ('volume' in p) audio.setVolume(s.volume);
    ui?.sync();
  },
  loadWorld(id, seed = (Math.random() * 1e6) | 0) {
    Object.assign(game.state, { world: id, seed, gravity: 1, paused: false }); worker.postMessage({ t: 'world', id, seed });
    worker.postMessage({ t: 'set', paused: false, gravity: 1, night: game.state.night }); cam.home(); fx = new Fx(); ui?.sync();
  },
  rewind() { fx = new Fx(); worker.postMessage({ t: 'rewind' }); }, stepOnce() { worker.postMessage({ t: 'step' }); }, homeCamera() { cam.home(); },
  focus(x, y, z) { cam.target = [x, y, z]; cam.dist = Math.min(cam.dist, 70); },
};

worker.onmessage = e => {
  const m = e.data; if (m.t !== 'frame') return;
  let o = 0; for (const c of m.ids) {
    const cx = c % CW, cz = ((c / CW) | 0) % CD, cy = (c / (CW * CD)) | 0;
    for (let y = cy * CS; y < cy * CS + CS; y++) for (let z = cz * CS; z < cz * CS + CS; z++) { mirror.set(m.chunks.subarray(o, o + CS * 2), 2 * (cx * CS + z * SZ + y * SY)); o += CS * 2; }
  }
  if (m.ids.length) renderer.uploadChunks(m.ids, m.chunks, mirror);
  boxes = m.boxes; nboxes = m.nboxes; power = m.power; const cts = m.stats.counts || stats.counts; stats = m.stats; stats.counts = cts;
  if (m.events.length) { fx.onEvents(m.events, cam); audio.onEvents(m.events, cam); }
  ui?.onFrame(stats, m.events, fps);
  owed = true;
};

// ---- picking: grid walk against the mirror; gases and fire are ignored
const SKIP = new Uint8Array(256); for (const m of MATS) if (['empty', 'gas', 'fire'].includes(m.p)) SKIP[m.id] = 1;
const ptr = { x: 0, y: 0, over: false };
let last = [0, 1, 0];
let frozen = null; // the grid as it was when a place/erase/replace stroke began, so a stroke never chases its own work
function pick() {
  const nx = ptr.x / innerWidth * 2 - 1, ny = 1 - ptr.y / innerHeight * 2, grid = frozen || mirror, d = last = cam.ray(nx, ny), o = cam.pos, B = [W, H, D], p = game.pick;
  let t0 = 0, t1 = 1e9, ax = 1;
  for (let i = 0; i < 3; i++) { const a = (0 - o[i]) / d[i], b = (B[i] - o[i]) / d[i], lo = Math.min(a, b), hi = Math.max(a, b); if (lo > t0) { t0 = lo; ax = i; } t1 = Math.min(t1, hi); }
  p.hit = false;
  if (t0 < t1) {
    const c = [0, 1, 2].map(i => Math.max(0, Math.min(B[i] - 1, Math.floor(o[i] + d[i] * (t0 + 1e-4))))), s = d.map(Math.sign);
    const tm = d.map((v, i) => ((s[i] > 0 ? c[i] + 1 : c[i]) - o[i]) / v), td = d.map(v => Math.abs(1 / v));
    for (let k = 0; k < 520; k++) {
      const i = 2 * idx(c[0], c[1], c[2]), m = grid[i];
      if (!SKIP[m]) { Object.assign(p, { hit: true, x: c[0], y: c[1], z: c[2], mat: m, heat: grid[i + 1], nx: ax === 0 ? -s[0] : 0, ny: ax === 1 ? -s[1] : 0, nz: ax === 2 ? -s[2] : 0 }); return p; }
      ax = tm[0] < tm[1] ? (tm[0] < tm[2] ? 0 : 2) : (tm[1] < tm[2] ? 1 : 2); c[ax] += s[ax]; tm[ax] += td[ax];
      if (c[ax] < 0 || c[ax] >= B[ax]) break;
    }
    // missed: use the floor plane, else the middle of the ray's path through the box
    const t = d[1] < -.05 ? Math.min(t1, (1 - o[1]) / d[1]) : (t0 + t1) / 2;
    Object.assign(p, { x: Math.floor(o[0] + d[0] * t), y: Math.max(0, Math.floor(o[1] + d[1] * t)), z: Math.floor(o[2] + d[2] * t), nx: 0, ny: 1, nz: 0, mat: 0, heat: 60 });
    p.inside = inb(p.x, p.y, p.z);
  } else p.inside = false;
  return p;
}

// ---- tools
let using = false;
const pw = () => { const p = game.pick, s = game.state, d = last, o = cam.pos, base = POW[s.power]?.r || 6; return { x: p.x, y: p.y, z: p.z, nx: p.nx, ny: p.ny, nz: p.nz, r: Math.max(1, Math.round(base * s.r / 5)), s: s.strength, ox: o[0], oy: o[1], oz: o[2], dx: d[0], dy: d[1], dz: d[2], hit: p.hit }; };
function cosmos(id) {
  const s = game.state;
  if (id === 'timestop') game.set({ paused: !s.paused }); else if (id === 'gravity') game.set({ gravity: -s.gravity });
  else if (id === 'daynight') game.set({ night: s.night > .5 ? .05 : 1 }); else if (id === 'rewind') game.rewind(); else return false;
  audio.play('select'); return true;
}
function brushNow() {
  const s = game.state, p = game.pick; if (!p.hit && !p.inside) return;
  worker.postMessage({ t: 'brush', mode: s.mode, mat: s.mat, x: p.x, y: p.y, z: p.z, nx: p.nx, ny: p.ny, nz: p.nz, r: s.r, shape: s.shape, density: s.density });
}
function begin() {
  const s = game.state, p = pick();
  if (s.tool === 'power') {
    if (cosmos(s.power)) return; if (!p.hit && !p.inside) return;
    worker.postMessage({ t: 'mark' }); worker.postMessage({ t: 'power', phase: 'down', id: s.power, p: pw() }); using = POW[s.power].mode === 'hold' ? s.power : false;
  } else { if (!p.hit && !p.inside) return; worker.postMessage({ t: 'mark' }); using = 'mat'; frozen = ['place', 'erase', 'replace'].includes(s.mode) ? mirror.slice() : null; audio.pour(s.mode === 'erase' ? 0 : s.mat, true); brushNow(); }
}
function during() {
  if (!using) return; pick();
  if (using === 'mat') { if (performance.now() - (during.t || 0) > 30) { during.t = performance.now(); brushNow(); } }
  else worker.postMessage({ t: 'power', phase: 'move', id: using, p: pw() });
}
function end() { frozen = null; if (!using) return; if (using === 'mat') audio.pour(0, false); else worker.postMessage({ t: 'power', phase: 'up', id: using, p: pw() }); using = false; }

// ---- pointer: left uses the tool, right orbits, middle or shift+right pans, two fingers orbit/pinch/pan
const touches = new Map(); let drag = null, gest = null;
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('pointerdown', e => {
  canvas.setPointerCapture?.(e.pointerId); ptr.x = e.clientX; ptr.y = e.clientY; ptr.over = true; document.activeElement?.blur?.();
  if (e.pointerType === 'touch') { touches.set(e.pointerId, [e.clientX, e.clientY]); if (touches.size === 2) { end(); clearTimeout(begin.t); gest = null; } else if (touches.size === 1) begin.t = setTimeout(begin, 70); return; }
  if (e.button === 0 && !e.altKey) begin(); else drag = e.button === 1 || e.shiftKey ? 'pan' : 'orbit';
});
canvas.addEventListener('pointermove', e => {
  if (touches.has(e.pointerId)) {
    touches.set(e.pointerId, [e.clientX, e.clientY]);
    if (touches.size >= 2) { const [a, b] = [...touches.values()], g = { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, d: Math.hypot(a[0] - b[0], a[1] - b[1]) }; if (gest) { cam.orbit(g.x - gest.x, g.y - gest.y); cam.zoom(gest.d / Math.max(1, g.d)); } gest = g; return; }
  }
  const dx = e.clientX - ptr.x, dy = e.clientY - ptr.y; ptr.x = e.clientX; ptr.y = e.clientY; ptr.over = true;
  if (drag === 'orbit') cam.orbit(dx, dy); else if (drag === 'pan') cam.pan(dx, dy);
});
const lift = e => { if (touches.delete(e.pointerId)) gest = null; drag = null; end(); };
canvas.addEventListener('pointerup', lift); canvas.addEventListener('pointercancel', lift); canvas.addEventListener('pointerleave', () => { if (!using) ptr.over = false; });
canvas.addEventListener('wheel', e => { e.preventDefault(); if (e.ctrlKey) game.set({ r: Math.max(1, Math.min(14, game.state.r - Math.sign(e.deltaY))) }); else cam.zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * .0022)); }, { passive: false });
const keys = new Set(), CAMK = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
addEventListener('keydown', e => { if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.ctrlKey || e.metaKey) return; if (CAMK.includes(e.code)) { if (e.code.startsWith('Arrow') && e.target !== document.body && e.target !== canvas) return; keys.add(e.code); e.preventDefault(); } });
addEventListener('keyup', e => keys.delete(e.code)); addEventListener('blur', () => { keys.clear(); end(); });

function resize() { renderer.resize(innerWidth, innerHeight, Math.min(devicePixelRatio || 1, 2)); cam.aspect = innerWidth / innerHeight; }
addEventListener('resize', resize); resize();

// ---- frame loop
let prev = performance.now(), slow = 0, fast = 0; const t0 = prev;
function frame(now) {
  requestAnimationFrame(frame);
  if (owed) { owed = false; worker.postMessage({ t: 'ack' }); } // one grid update per drawn frame
  const dt = Math.min(.1, (now - prev) / 1000); prev = now; if (dt > 0) fps += (1 / dt - fps) * .05;
  const v = dt * Math.max(30, cam.dist * .7), k = c => keys.has(c) ? 1 : 0;
  cam.walk((k('KeyW') - k('KeyS')) * v, (k('KeyD') - k('KeyA')) * v, (k('KeyE') - k('KeyQ')) * v);
  cam.orbit((k('ArrowLeft') - k('ArrowRight')) * dt * 260, (k('ArrowUp') - k('ArrowDown')) * dt * 220);
  cam.update(dt);
  if (using) during(); else if (ptr.over && !drag) pick();
  night += (game.state.night - night) * Math.min(1, dt * 1.6);
  fx.update(dt, power, stats, mirror, cam, night); audio.update(dt, power, stats, cam, night);
  const s = game.state, p = game.pick, P = POW[s.power], isM = s.tool === 'mat';
  const cursor = ptr.over && !s.photo && !drag && (p.hit || p.inside) && !(P?.g === 'Cosmos' && !isM) ? { x: p.x + .5 + (isM && s.mode === 'place' ? p.nx * s.r * .6 : 0), y: p.y + .5 + (isM && s.mode === 'place' ? p.ny * s.r * .6 : 0), z: p.z + .5 + (isM && s.mode === 'place' ? p.nz * s.r * .6 : 0), r: isM ? s.r + .5 : pw().r, shape: isM ? s.shape : 'sphere', color: isM ? (s.mode === 'erase' ? [1, .25, .2] : lin(MATS[s.mat].col)) : { Wrath: [1, .35, .15], Disaster: [1, .5, .2], Miracle: [1, .9, .5], Life: [.5, 1, .5] }[P.g] || [1, .8, .45], pulse: using ? 1 : 0 } : null;
  renderer.render(cam, { time: (now - t0) / 1000, night, boxes, nboxes, fx: fx.boxes, nfx: fx.nboxes, lights: fx.lights, bolts: fx.bolts, flash: fx.flash, distort: fx.distort, cursor, storm: fx.storm || 0 });
  // Trade render scale for frame rate when the GPU cannot keep up, and take it back when it can.
  if (document.visibilityState === 'visible' && now - t0 > 5000) {
    if (fps < 28) { slow += dt; fast = 0; } else if (fps > 50) { fast += dt; slow = 0; } else slow = fast = 0;
    if (slow > 2.5 && s.quality * auto > .4) { auto *= .8; slow = 0; renderer.setQuality(Math.max(.35, s.quality * auto)); }
    else if (fast > 4 && auto < 1) { auto = Math.min(1, auto * 1.25); fast = 0; renderer.setQuality(s.quality * auto); }
  }
}
ui = new UI(game); globalThis.__game = game; game.perf = () => ({ tick: stats.tick, div: stats.div, fps: Math.round(fps), ms: +(stats.ms || 0).toFixed(1), active: stats.active, debris: stats.debris, nboxes, nfx: fx.nboxes, people: stats.people, died: stats.died, worship: stats.worship, love: stats.love, fear: stats.fear, prayer: stats.prayer?.text, counts: stats.counts });
const start = saved => {
  if (saved?.state) { Object.assign(game.state, saved.state); }
  const s = game.state; renderer.setQuality(s.quality); audio.setVolume(s.volume); game.loadWorld(s.world, s.seed);
  if (saved?.cam) Object.assign(cam, saved.cam); ui.sync(); requestAnimationFrame(frame);
};
const hot = window.claude?.hot; hot?.snapshot?.(() => ({ state: { ...game.state, paused: false }, cam: { target: cam.target, yaw: cam.yaw, pitch: cam.pitch, dist: cam.dist } }));
if (hot?.ready) hot.ready(start); else start(hot?.data);
