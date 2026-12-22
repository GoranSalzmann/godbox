// All sound is synthesised here. Everything is a no-op until start() and nothing throws.
import { MATS, MID } from './materials.js';

const clamp = (v, a, b) => v < a ? a : v > b ? b : v, num = (v, d) => Number.isFinite(v) ? v : d;
const R = Math.random, rr = (a, b) => a + R() * (b - a), hz = m => 440 * 2 ** ((m - 69) / 12), pick = a => a[R() * a.length | 0];
const MAXV = 72, EPS = .0001;
// [priority, least seconds between two of the kind]
const RULE = {
  nuke: [10, 3], blackhole: [8, 1], answered: [8, 1.5], eruption: [7, .5], tsunami: [7, 2], lightning: [7, .09], meteor: [6, .2], impact: [6, .12], demon: [6, .4], golem: [6, .4], explosion: [5, .055],
  collapse: [4, .22], rumble: [4, 1], holy: [4, .22], prayer: [4, .8], firework: [4, .07], whoosh: [3, .15], scream: [3, .13], death: [3, .12], birth: [3, .16], chime: [2, .07], splash: [2, .08], ignite: [2, .09], build: [2, .1], sizzle: [1, .1], freeze: [1, .1], worship: [1, .7],
};

export class Audio {
  constructor() { this.ctx = null; this.ready = false; this.vol = .7; this.ends = []; this.last = {}; this.loops = {}; this.tick = 0; this.pourId = 0; this.pouring = false; this.next = {}; this.quietUntil = 0; this.mood = .5; this.step = 0; this.counts = null; this.quakeEnd = 0; this.quakeAmp = 0; this.nodes = 0; }

  start() {
    try {
      if (this.ready) { if (this.ctx.state !== 'running' && this.ctx.resume) this.ctx.resume()?.catch?.(() => {}); return; }
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext; if (!AC) return;
      const c = this.ctx = new AC({ latencyHint: 'interactive' });
      this.build(c); this.ready = true;
      if (c.state !== 'running' && c.resume) c.resume()?.catch?.(() => {});
    } catch (err) { try { this.ctx?.close?.()?.catch?.(() => {}); } catch { /* nothing to close */ } this.ctx = null; this.ready = false; }
  }
  setVolume(v) { this.vol = clamp(num(+v, .7), 0, 1); if (this.ready) this.safe(() => this.master.gain.setTargetAtTime(this.vol * this.vol * 1.1, this.ctx.currentTime, .03)); }
  safe(f) { try { return f(); } catch { return undefined; } }

  build(c) {
    const G = (v, to) => { const g = c.createGain(); g.gain.value = v; if (to) g.connect(to); return g; };
    // master: glue compressor -> hard limiter -> soft clip, so nothing can go over
    const clip = c.createWaveShaper(), curve = new Float32Array(1025); for (let i = 0; i < 1025; i++) curve[i] = Math.tanh((i / 512 - 1) * 1.25) * .93; clip.curve = curve;
    this.master = G(this.vol * this.vol * 1.1, clip); clip.connect(c.destination);
    const lim = c.createDynamicsCompressor(); lim.threshold.value = -5; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = .001; lim.release.value = .12; lim.connect(this.master);
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -20; comp.knee.value = 14; comp.ratio.value = 4; comp.attack.value = .006; comp.release.value = .25; comp.connect(lim);
    this.duck = G(1, comp); this.sfx = G(.85, this.duck); this.bed = G(.8, this.duck); this.music = G(.34, this.duck); this.direct = G(1, comp); // `direct` is not ducked (nuke, ui)
    // buffers
    const sr = c.sampleRate, buf = (sec, ch, fn) => { const b = c.createBuffer(ch, Math.max(1, sr * sec | 0), sr); for (let k = 0; k < ch; k++) fn(b.getChannelData(k)); return b; };
    this.white = buf(3, 1, d => { for (let i = 0; i < d.length; i++) d[i] = R() * 2 - 1; });
    this.brown = buf(5, 1, d => { let v = 0; for (let i = 0; i < d.length; i++) { v = (v + .02 * (R() * 2 - 1)) / 1.02; d[i] = v * 3.4; } const n = sr * .1 | 0; for (let i = 0; i < n; i++) { const k = i / n; d[d.length - n + i] = d[d.length - n + i] * (1 - k) + d[i] * k; } });
    this.crack = buf(4, 1, d => { let v = 0; for (let i = 0; i < d.length; i++) { if (R() < 26 / sr) v = (R() < .5 ? -1 : 1) * R() ** 2; d[i] = v * (R() * .8 + .2); v *= 1 - 260 / sr; } });
    const ir = buf(3.2, 2, d => { let lp = 0; for (let i = 0; i < d.length; i++) { const t = i / d.length, k = .75 - .62 * t; lp += ((R() * 2 - 1) - lp) * k; d[i] = lp * (1 - t) ** 2.8 * (i < sr * .012 ? i / (sr * .012) : 1); } });
    const rev = c.createConvolver(); rev.buffer = ir; const back = G(.8, this.duck); rev.connect(back); this.rev = G(1, rev);
    const mw = G(.7, this.rev); this.music.connect(mw);
    // endless beds: name -> gain node, idle at 0
    const loop = (name, src, type, f, q = .7, rate = 1) => {
      const s = c.createBufferSource(); s.buffer = src; s.loop = true; s.playbackRate.value = rate; const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; const g = G(0, this.bed); s.connect(fl); fl.connect(g); s.start(0, R() * 2);
      return this.loops[name] = { g: g.gain, f: fl.frequency, q: fl.Q, rate: s.playbackRate, v: 0, out: g };
    };
    const lfo = (param, f, depth) => { const o = c.createOscillator(); o.frequency.value = f; const g = G(depth); o.connect(g); g.connect(param); o.start(); };
    loop('wind', this.brown, 'bandpass', 420, .8, .9); lfo(this.loops.wind.f, .07, 170); lfo(this.loops.wind.f, .19, 80);
    loop('fire', this.crack, 'bandpass', 1900, .5); loop('roar', this.brown, 'lowpass', 260, .5); loop('water', this.white, 'bandpass', 640, .45, .55); lfo(this.loops.water.f, .33, 160);
    loop('rain', this.white, 'highpass', 2300, .4); loop('patter', this.crack, 'highpass', 1500, .4, 1.9); loop('snow', this.white, 'bandpass', 900, 3.5, .7); lfo(this.loops.snow.f, .23, 420);
    loop('tornado', this.brown, 'bandpass', 210, 1.1, 1.3); lfo(this.loops.tornado.f, .8, 90); loop('quake', this.brown, 'lowpass', 85, 1.4, .6); loop('wave', this.brown, 'lowpass', 900, .5, 1.6);
    loop('pour', this.white, 'bandpass', 2000, .8); loop('grit', this.crack, 'bandpass', 2600, .8, 2);
    const drone = (name, list, type, cut) => { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cut; const g = G(0, this.bed); f.connect(g); for (const [fr, a] of list) { const o = c.createOscillator(); o.type = type; o.frequency.value = fr; const k = G(a); o.connect(k); k.connect(f); o.start(); } this.loops[name] = { g: g.gain, f: f.frequency, v: 0, out: g }; };
    drone('hole', [[36.7, .6], [37.1, .6], [55.3, .35], [73.9, .22], [104, .1]], 'sawtooth', 170); lfo(this.loops.hole.f, .13, 90);
    drone('beam', [[82, .4], [82.7, .4], [164.6, .25], [329, .12], [495, .07]], 'sawtooth', 1300); lfo(this.loops.beam.f, 11, 420);
    drone('hand', [[hz(69), .3], [hz(69) * 1.004, .3], [hz(76), .2], [hz(81), .14]], 'sine', 3000);
    drone('part', [[hz(57), .3], [hz(64), .25], [hz(64) * 1.005, .25], [hz(71), .15]], 'triangle', 1100);
    for (const n of ['wind', 'rain', 'hand', 'part', 'hole', 'tornado']) { const s = G(.3, this.rev); this.loops[n].out.connect(s); }
    const t = c.currentTime; this.next = { chord: t + .4, bell: t + 6, blip: 0, bird: t + 5 };
  }

  // ---- building blocks. a channel is where one event's layers meet
  chan(gain = 1, pan = 0, cut = 20000, wet = .2, bus = this.sfx) {
    const c = this.ctx, g = c.createGain(); g.gain.value = clamp(num(gain, 0), 0, 2); let o = g; this.nodes += 2;
    if (cut < 15000) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = clamp(cut, 80, 20000); o.connect(f); o = f; this.nodes++; }
    if (c.createStereoPanner && Math.abs(pan) > .02) { const p = c.createStereoPanner(); p.pan.value = clamp(num(pan, 0), -1, 1); o.connect(p); o = p; }
    o.connect(bus); if (wet > .01) { const w = c.createGain(); w.gain.value = wet; o.connect(w); w.connect(this.rev); }
    return g;
  }
  voice(end, pri) { const now = this.ctx.currentTime; if (this.ends.length >= MAXV * .6) this.ends = this.ends.filter(t => t > now); if (this.ends.length >= (pri ? MAXV + 24 : MAXV)) return false; this.ends.push(end); return true; }
  env(p, t, a, d, g) { a = Math.max(.002, a); d = Math.max(.01, d); g = Math.max(EPS * 2, num(g, 0)); p.setValueAtTime(EPS, t); p.linearRampToValueAtTime(g, t + a); p.exponentialRampToValueAtTime(EPS, t + a + d); }
  // noise burst through a sweeping filter
  noise(ch, o) {
    const c = this.ctx, t = c.currentTime + Math.max(0, o.t || 0), a = o.a ?? .003, d = o.d ?? .3, end = t + a + d + .03; if (!this.voice(end, o.pri)) return;
    const s = c.createBufferSource(); s.buffer = o.src || this.white; s.loop = true; s.playbackRate.value = o.rate || 1; const f = c.createBiquadFilter(); f.type = o.type || 'lowpass'; f.Q.value = o.q ?? .7;
    f.frequency.setValueAtTime(clamp(o.f0, 20, 18000), t); if (o.f1) f.frequency.exponentialRampToValueAtTime(clamp(o.f1, 20, 18000), t + a + d);
    const g = c.createGain(); this.env(g.gain, t, a, d, o.g ?? .5); s.connect(f); f.connect(g); g.connect(ch); s.start(t, R() * 2); s.stop(end); this.nodes += 3;
  }
  tone(ch, o) {
    const c = this.ctx, t = c.currentTime + Math.max(0, o.t || 0), a = o.a ?? .003, d = o.d ?? .3, end = t + a + d + .03; if (!this.voice(end, o.pri)) return;
    const s = c.createOscillator(); s.type = o.w || 'sine'; if (o.det) s.detune.value = o.det; s.frequency.setValueAtTime(clamp(o.f0, 10, 16000), t); if (o.f1) s.frequency.exponentialRampToValueAtTime(clamp(o.f1, 10, 16000), t + (o.ft || a + d));
    const g = c.createGain(); this.env(g.gain, t, a, d, o.g ?? .3); s.connect(g); g.connect(ch); this.nodes += 2;
    if (o.fm) { this.ends.push(end); const m = c.createOscillator(), k = c.createGain(); m.frequency.value = o.fm[0]; k.gain.setValueAtTime(Math.max(EPS, o.fm[1]), t); k.gain.exponentialRampToValueAtTime(Math.max(EPS, o.fm[1] * (o.fm[2] ?? 1)), end); m.connect(k); k.connect(s.frequency); m.start(t); m.stop(end); this.nodes += 2; }
    s.start(t); s.stop(end);
  }
  bell(ch, f, g, d, t = 0) { this.tone(ch, { t, f0: f, d, g, fm: [f * 2.76, f * 1.3, .02] }); this.tone(ch, { t, f0: f * 2.01, d: d * .5, g: g * .3 }); }
  // detuned saws through vowel formants
  choir(ch, notes, g, a, d, t = 0, vowel = 0) {
    const c = this.ctx, F = [[720, 1150, 2700], [420, 820, 2600], [320, 1900, 2900]][vowel], mix = c.createGain(); mix.gain.value = 1;
    F.forEach((f, i) => { const b = c.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = f; b.Q.value = 5 + i * 2; const k = c.createGain(); k.gain.value = [1.5, .9, .4][i]; mix.connect(b); b.connect(k); k.connect(ch); });
    const low = c.createGain(); low.gain.value = .14; mix.connect(low); low.connect(ch); this.nodes += 8;
    for (const n of notes) for (const det of [-9, 8]) this.tone(mix, { t: t + R() * .06, w: 'sawtooth', f0: hz(n), det: det + rr(-3, 3), a, d, g, fm: [rr(4.6, 5.6), hz(n) * .006], pri: 1 });
  }

  // ---- events
  place(e, cam) {
    const p = cam?.pos, r = cam?.right, x = num(e.x, 80), y = num(e.y, 30), z = num(e.z, 80); if (!p || !r) return { g: .6, pan: 0, cut: 12000, d: 150 };
    const dx = x - p[0], dy = y - p[1], dz = z - p[2], d = Math.hypot(dx, dy, dz) || 1;
    return { g: 1 / (1 + (d / 210) ** 1.6), pan: clamp((dx * r[0] + dy * r[1] + dz * r[2]) / d * 1.7, -.85, .85), cut: clamp(19000 * Math.exp(-d / 150), 700, 19000), d };
  }
  onEvents(events, camera) {
    if (!this.ready || !events || !events.length) return;
    this.safe(() => {
      const now = this.ctx.currentTime, best = {}; if (this.ctx.state && this.ctx.state !== 'running') return;
      // one candidate per type: the loudest; how many there were makes it a little bigger
      for (const e of events) { if (!e || !RULE[e.type] || !SND[e.type]) continue; const s = this.place(e, camera), v = s.g * (1 + clamp(num(e.power, 1), 0, 40) * .1), b = best[e.type]; if (!b) best[e.type] = { e, s, v, n: 1 }; else { b.n++; if (v > b.v) { b.e = e; b.s = s; b.v = v; } } }
      let left = 7; const list = Object.values(best).sort((a, b) => RULE[b.e.type][0] - RULE[a.e.type][0]);
      for (const { e, s, n } of list) {
        const ty = e.type, [pri, gap] = RULE[ty]; if (now - (this.last[ty] ?? -99) < gap * rr(.85, 1.3)) continue; if (left-- <= 0) break;
        if (now < this.quietUntil && ty !== 'nuke') continue; this.last[ty] = now;
        const many = 1 + Math.min(.5, (n - 1) * .06); this.safe(() => SND[ty](this, clamp(num(e.power, 1), 0, 60), e, s, many));
      }
    });
  }

  // ---- frame
  set(name, v, tc = .35) { const l = this.loops[name]; if (!l) return; v = clamp(num(v, 0), 0, 1); if (Math.abs(v - l.v) < .006 && !(v === 0 && l.v > 0)) return; l.v = v; l.g.setTargetAtTime(v, this.ctx.currentTime, tc); }
  update(dt, power, stats, camera, night) {
    if (!this.ready) return; if (stats?.counts) this.counts = stats.counts; this.tick -= num(dt, 0); if (this.tick > 0) return; this.tick = .07;
    this.safe(() => this.beds(Array.isArray(power) ? power : [], stats || {}, camera, clamp(num(night, 0), 0, 1)));
    this.safe(() => this.score(stats || {}, clamp(num(night, 0), 0, 1)));
    this.safe(() => this.pourBlips());
  }
  beds(power, st, cam, night) {
    const lv = {}, zoom = num(cam?.s?.dist, num(cam?.dist, 190)), close = clamp(1.25 - zoom / 330, .3, 1), high = clamp(zoom / 380, 0, 1), add = (k, v) => { lv[k] = Math.max(lv[k] || 0, v); };
    const cn = this.counts, ct = (...k) => { let s = 0; if (cn) for (const n of k) s += num(cn[MID[n]] ?? cn[n], 0); return s; }, lvl = (n, full) => clamp(Math.sqrt(n / full), 0, 1);
    const fire = lvl(ct('fire', 'holyfire', 'plasma'), 2500), lava = lvl(ct('lava', 'molteniron', 'moltengold'), 9000), wet = lvl(ct('water', 'saltwater', 'holywater'), 60000);
    add('fire', (fire * .55 + lava * .16) * close); add('roar', (fire * .4 + lava * .34) * close); add('water', wet * .055 * close); add('wind', .05 + high * .1 + night * .03); add('rain', lvl(ct('stormcloud'), 6000) * .05);
    for (const p of power) {
      if (!p) continue; const g = this.place(p, cam).g * 1.5, t = clamp(num(p.t, .5), 0, 1), fade = Math.min(1, t * 12 + .1, (1 - t) * 12 + .1);
      switch (p.type) {
        case 'rain': add('rain', .13 * g * fade); add('patter', .3 * g * fade); break;
        case 'blizzard': add('snow', .4 * g * fade); add('wind', .5 * g * fade); break;
        case 'tornado': add('tornado', .95 * g * fade); add('wind', .35 * g); add('grit', .12 * g); break;
        case 'blackhole': add('hole', .34 * g * fade); this.loops.hole.f.setTargetAtTime(150 + t * 320, this.ctx.currentTime, .4); break;
        case 'beam': add('beam', .2 * g); add('roar', .7 * g); add('fire', .5 * g); break;
        case 'hand': add('hand', .045); break;
        case 'volcano': { const k = clamp(num(p.power, 1), .3, 1.3); add('quake', .5 * g * k); add('roar', .7 * g * k); } break;
        case 'tsunami': add('wave', .75 * g * fade); add('quake', .35 * g); break;
        case 'parting': add('part', .075 * fade); add('water', .16 * g); break;
        case 'wind': add('wind', .75 * g); break;
      }
    }
    if (this.quakeEnd > this.ctx.currentTime) add('quake', this.quakeAmp * Math.min(1, (this.quakeEnd - this.ctx.currentTime) * 1.5));
    for (const k in this.loops) if (k !== 'pour' && (k !== 'grit' || !this.pouring)) this.set(k, lv[k] || 0, k === 'beam' || k === 'hand' ? .09 : .4);
  }
  score(st, night) {
    const now = this.ctx.currentTime, love = clamp(num(st.love, .5), 0, 1), fear = clamp(num(st.fear, 0), 0, 1); this.mood += (clamp(.5 + love * .45 - fear * .6 - night * .25, 0, 1) - this.mood) * .02;
    const m = this.mood, modes = m > .62 ? [[0, 7, 12, 16, 23], [5, 12, 16, 21, 24], [7, 11, 14, 19, 26], [-3, 9, 12, 16, 19], [2, 9, 14, 18, 21]] : m > .33 ? [[0, 7, 14, 15, 22], [-4, 8, 12, 15, 19], [5, 12, 15, 17, 24], [3, 10, 14, 19, 22]] : [[0, 7, 12, 13, 19], [-4, 8, 11, 15, 20], [1, 8, 12, 17, 20], [0, 6, 12, 15, 18]];
    if (now >= this.next.chord) {
      this.next.chord = now + rr(9, 13); this.step++; const root = 45 + (night > .5 ? -2 : 0), ch = modes[(R() < .35 ? 0 : this.step + (R() * 2 | 0)) % modes.length]; this.chord = ch.map(n => n + root);
      const out = this.chan(.55, 0, 380 + m * 1500, .35, this.music); this.chord.forEach((n, i) => { this.tone(out, { t: i * .5, w: i ? 'triangle' : 'sine', f0: hz(n), det: rr(-7, 7), a: rr(3.5, 5), d: 9, g: i ? .13 : .3 }); if (i > 0 && i < 4) this.tone(out, { t: i * .5 + .2, w: 'sawtooth', f0: hz(n), det: rr(5, 12), a: 5, d: 8, g: .035 + m * .02 }); });
      if (m > .7 && R() < .3) this.choir(this.chan(.3, 0, 3000, .6, this.music), this.chord.slice(1, 4), .05, 3, 6, 1, 1);
    }
    if (now >= this.next.bell && this.chord) {
      this.next.bell = now + rr(2.5, 9) * (1.6 - m * .8); const out = this.chan(rr(.25, .5), rr(-.6, .6), 6000, .9, this.music), n = pick(this.chord) + (R() < .5 ? 24 : 12) + (m > .33 ? 12 : 0);
      this.bell(out, hz(n), .16, 3.5); if (R() < .4) this.bell(out, hz(n + pick([7, 12, -5])), .1, 3.2, rr(.25, .7));
    }
    if (now >= this.next.bird) { // birdsong by day, crickets by night, only when the world is kind
      this.next.bird = now + rr(3, 11); if (num(st.birds, 0) > 0 && night < .5) { const out = this.chan(.05, rr(-.8, .8), 9000, .5, this.bed), f = rr(2300, 3900), k = 2 + R() * 4 | 0; for (let i = 0; i < k; i++) this.tone(out, { t: i * rr(.09, .15), f0: f * rr(.85, 1.2), f1: f * rr(.9, 1.35), d: .07, g: .5 }); }
      else if (night > .5 && fear < .6) { const out = this.chan(.018, rr(-.8, .8), 9000, .2, this.bed); for (let i = 0; i < 6; i++) this.tone(out, { t: i * .055, f0: 4300, d: .03, g: .6 }); }
    }
  }

  // ---- pour and ui
  pour(id, on) {
    if (!this.ready) return;
    this.safe(() => {
      const L = this.loops.pour, C = this.loops.grit, t = this.ctx.currentTime, m = MATS[id] || MATS[0]; this.pouring = !!on; this.pourId = id | 0; if (!on) { this.set('pour', 0, .07); this.set('grit', 0, .07); return; }
      let f = 2000, q = .8, g = .16, cr = 0, rate = 1; const heavy = clamp((num(m.d, 100) - 30) / 220, 0, 1);
      if (!id) { f = 420; q = 1.6; g = .22; rate = .6; }                                              // erasing: hollow suck
      else if (m.tag === 'hot' || m.p === 'fire') { f = 380; q = .5; g = .24; cr = .5; rate = .6; }
      else if (m.p === 'powder') { f = 5200 - heavy * 3900; q = .6; g = .15; cr = .12 + heavy * .4; if (m.k === 'snow' || m.k === 'ash' || m.tag === 'holy') { f = 6500; g = .06; cr = 0; } }
      else if (m.p === 'liquid') { f = 300 + 900 * num(m.flow, 1); q = 1.4; g = .1 + .12 * num(m.flow, 1); rate = .7; }
      else if (m.p === 'gas') { f = 3400; q = .4; g = .08; rate = .8; } else { f = 260 + heavy * 300; q = 1.2; g = .13; cr = .25; rate = .5; }
      L.f.setTargetAtTime(f, t, .03); L.q.setTargetAtTime(q, t, .03); L.rate.setTargetAtTime(rate, t, .03); C.f.setTargetAtTime(clamp(f * 1.2, 700, 6000), t, .03); this.set('pour', g, .06); this.set('grit', cr, .06); this.next.blip = 0;
    });
  }
  pourBlips() {
    const now = this.ctx.currentTime; if (!this.pouring || !this.pourId || now < this.next.blip) return; const m = MATS[this.pourId], o = this.chan(.32, rr(-.15, .15), 20000, .2); if (!m) return; this.next.blip = now + rr(.07, .2);
    if (m.tag === 'holy' || m.tag === 'crystal' || m.k === 'lightstone' || m.k === 'glass') this.bell(o, hz(pick([84, 86, 88, 91, 93, 96])), .14, .5);
    else if (m.tag === 'electric' || m.tag === 'tesla' || m.k === 'plasma') this.tone(o, { w: 'square', f0: rr(70, 900), f1: rr(60, 1500), d: .05, g: .12 });
    else if (m.tag === 'conductive' && m.p === 'solid') { const f = rr(420, 900); this.tone(o, { f0: f, d: .22, g: .2 }); this.tone(o, { f0: f * 2.71, d: .14, g: .1 }); }
    else if (m.p === 'liquid') { const v = .3 + .7 * num(m.flow, 1), f = rr(220, 620) * v; this.tone(o, { f0: f, f1: f * rr(1.5, 2.4), d: rr(.05, .11) / v, g: .26 }); }
    else if (m.p === 'solid') this.tone(o, { w: 'triangle', f0: m.d < 110 ? rr(260, 420) : rr(110, 190), f1: 80, d: .07, g: .4 });
    else if (m.tag === 'radioactive') this.noise(o, { type: 'highpass', f0: 4000, d: .012, g: .5 });
  }
  play(name) {
    if (!this.ready) return;
    this.safe(() => {
      const o = this.chan(.4, 0, 20000, .08, this.direct);
      if (name === 'click') { this.tone(o, { f0: 1500, f1: 900, d: .035, g: .22 }); this.noise(o, { type: 'highpass', f0: 5000, d: .012, g: .12 }); }
      else if (name === 'select') { const n = pick([76, 79, 81]); this.bell(o, hz(n), .16, .35); this.bell(o, hz(n + 7), .12, .45, .055); }
      else if (name === 'place') { this.tone(o, { w: 'triangle', f0: rr(190, 240), f1: 90, d: .09, g: .5 }); this.noise(o, { f0: 1800, f1: 400, d: .05, g: .2 }); }
      else if (name === 'error') { this.tone(o, { w: 'square', f0: 196, d: .1, g: .1 }); this.tone(o, { t: .1, w: 'square', f0: 147, d: .18, g: .1 }); }
    });
  }
}

const HOLY = [[60, 64, 67, 72], [65, 69, 72, 77], [57, 64, 69, 73], [62, 67, 71, 74]];
const boom = (A, ch, r, t = 0) => { // layered blast for radius r
  const k = clamp(r / 20, .1, 1.4), d = .35 + k * 1.3;
  A.noise(ch, { t, type: 'highpass', f0: 1800, d: .03, g: .5 }); A.tone(ch, { t, f0: 150 - k * 50, f1: 32 - k * 8, ft: .16 + k * .3, d, g: .95, pri: 1 });
  A.noise(ch, { t, f0: 5200 - k * 1800, f1: 90, d: d * 1.1, g: .75, pri: 1 }); A.noise(ch, { t: t + .02, src: A.brown, f0: 420, f1: 60, a: .02, d: d * 1.7, g: .8 }); A.noise(ch, { t: t + .08, src: A.crack, type: 'bandpass', f0: 2400, f1: 700, a: .05, d: d * 1.4, g: .55, rate: rr(.8, 1.5) });
};
// (audio, power, event, spatial {g,pan,cut,d}, many)
const SND = {
  explosion(A, p, e, s, m) { const r = clamp(num(e.r, p), 2, 40); boom(A, A.chan(clamp(.42 + r * .035, .4, 1.2) * s.g * m, s.pan, s.cut, .16 + r * .008), r, Math.min(.35, s.d / 1400)); },
  nuke(A, p, e, s) {
    const c = A.ctx, t = c.currentTime, g = A.duck.gain; A.tone(A.chan(.5, 0, 20000, 0, A.direct), { f0: 3400, f1: 2900, a: .01, d: 1.15, g: .09, pri: 1 }); // the ringing in your ears
    A.noise(A.chan(.7, 0, 20000, 0, A.direct), { type: 'highpass', f0: 1200, d: .05, g: .8, pri: 1 });
    g.cancelScheduledValues(t); g.setTargetAtTime(EPS, t, .035); g.setTargetAtTime(1, t + 1.15, .6); A.quietUntil = t + 1.05;
    const o = A.chan(1.25, s.pan * .4, 16000, .25, A.direct); boom(A, o, 34, 1.05); A.tone(o, { t: 1.05, f0: 58, f1: 19, a: .02, d: 5.5, g: 1, pri: 1 });
    A.noise(o, { t: 1.05, src: A.brown, f0: 1500, f1: 55, a: .12, d: 7.5, g: 1, pri: 1 }); A.noise(o, { t: 1.5, f0: 900, f1: 80, a: .9, d: 5, g: .35, pri: 1 }); A.noise(o, { t: 1.7, src: A.crack, type: 'bandpass', f0: 1500, f1: 500, a: .6, d: 5, g: .5, pri: 1 });
    A.quakeEnd = t + 7; A.quakeAmp = .6;
  },
  lightning(A, p, e, s) {
    const o = A.chan(.95 * (.4 + s.g), s.pan, Math.max(s.cut, 6000), .3), dl = clamp(s.d / 900, .03, .5);
    A.noise(o, { type: 'highpass', f0: 2600, d: .09, g: .75, pri: 1 }); A.tone(o, { w: 'sawtooth', f0: 1900, f1: 60, d: .12, g: .3 }); for (let i = 0; i < 3; i++) A.noise(o, { t: .03 + i * rr(.03, .07), type: 'bandpass', f0: rr(1200, 4500), q: 1.5, d: .05, g: .55 });
    A.noise(o, { t: dl, f0: 2400, f1: 110, d: .7, g: .7, pri: 1 }); A.tone(o, { t: dl, f0: 80, f1: 30, d: .8, g: .6 }); for (let i = 0; i < 3; i++) A.noise(o, { t: dl + .25 + i * rr(.35, .6), src: A.brown, f0: rr(180, 420), f1: 60, a: rr(.1, .3), d: rr(1, 2), g: .75 - i * .17 }); // the roll
  },
  impact(A, p, e, s) { const r = clamp(p * 14, 4, 28), o = A.chan((.55 + r * .035) * s.g, s.pan, s.cut, .3); boom(A, o, r); A.tone(o, { f0: 90, f1: 24, d: 1.3, g: .8 }); for (let i = 0; i < 5; i++) A.noise(o, { t: .35 + R() * 1.1, type: 'bandpass', f0: rr(300, 1100), q: 2, d: .08, g: .3 }); },
  meteor(A, p, e, s) { const o = A.chan(.7 * (.3 + s.g), s.pan, 14000, .25); A.noise(o, { type: 'bandpass', f0: 3200, f1: 260, q: 1.2, a: .5, d: 1.3, g: .6 }); A.tone(o, { w: 'sawtooth', f0: 900, f1: 120, a: .4, d: 1.3, g: .08 }); A.noise(o, { src: A.brown, f0: 300, f1: 900, a: 1, d: .7, g: .7 }); },
  sizzle(A, p, e, s, m) { A.noise(A.chan(.34 * s.g * m, s.pan, s.cut, .06), { type: 'highpass', f0: rr(3200, 5000), f1: 7500, a: .02, d: rr(.25, .6), g: .5 }); },
  freeze(A, p, e, s) { const o = A.chan(.35 * s.g, s.pan, 16000, .35); for (let i = 0; i < 3; i++) A.tone(o, { t: i * rr(.02, .06), f0: rr(2400, 5200), f1: rr(3000, 6000), d: rr(.08, .25), g: .14 }); A.noise(o, { src: A.crack, type: 'highpass', f0: 3500, d: .3, g: .6, rate: 2.2 }); },
  ignite(A, p, e, s) { const o = A.chan(.5 * s.g, s.pan, s.cut, .06); A.noise(o, { type: 'bandpass', f0: 300, f1: 1300, a: .05, d: .28, g: .6 }); A.noise(o, { src: A.crack, type: 'highpass', f0: 1500, d: .4, g: .5 }); },
  holy(A, p, e, s) { const o = A.chan(.55 * (.3 + s.g), s.pan * .6, 9000, .6), c = pick(HOLY); A.choir(o, c.slice(0, 3), .085, .25, 1.7, 0, 0); c.forEach((n, i) => A.bell(o, hz(n + 24), .06, 1.4, .06 * i)); },
  answered(A, p, e, s) { const o = A.chan(.75, s.pan * .4, 12000, .8); A.choir(o, [48, 55, 60, 64], .075, .5, 2.2, 0, 1); A.choir(o, [53, 60, 65, 69, 72], .075, .7, 3.6, 1.3, 0); [72, 76, 79, 84, 88, 91].forEach((n, i) => A.bell(o, hz(n), .1, 2.2, .2 + i * .13)); A.tone(o, { f0: hz(36), a: .6, d: 4, g: .3 }); },
  prayer(A, p, e, s) { const o = A.chan(.5 * (.4 + s.g), s.pan, 8000, .7); [67, 72, 71].forEach((n, i) => A.choir(o, [n], .1, .16, .6, i * .32, 2)); A.bell(o, hz(91), .09, 1.8, .9); },
  worship(A, p, e, s) { A.choir(A.chan(.28 * s.g, s.pan, 3500, .6), [pick([57, 60, 62, 64, 67])], .12, .3, 1, 0, pick([0, 1])); },
  birth(A, p, e, s) { if (e.kind === 'tree') { A.tone(A.chan(.2 * s.g, s.pan, 9000, .2), { w: 'triangle', f0: 240, f1: 520, a: .05, d: .18, g: .4 }); return; } const o = A.chan(.45 * s.g, s.pan, 12000, .35), n = pick([72, 74, 77]); [0, 4, 7, 12].forEach((k, i) => A.bell(o, hz(n + k), .12, .5, i * .07)); },
  death(A, p, e, s) {
    const k = e.kind, o = A.chan(.5 * s.g, s.pan, s.cut, .35); if (k === 'demon') { growl(A, o, 140, 38, 1.1); A.noise(o, { type: 'highpass', f0: 3000, a: .1, d: .8, g: .3 }); return; } if (k === 'golem') { for (let i = 0; i < 6; i++) A.noise(o, { t: i * rr(.05, .12), type: 'bandpass', f0: rr(180, 600), q: 2, d: .15, g: .7 }); return; }
    if (k === 'wolf') { A.tone(o, { w: 'sawtooth', f0: 620, f1: 300, a: .05, d: .5, g: .12 }); return; } if (k === 'sheep') { A.tone(o, { w: 'sawtooth', f0: 340, f1: 270, a: .03, d: .4, g: .12, fm: [22, 45] }); return; }
    if (k === 'bird' || k === 'fish') { A.tone(o, { f0: k === 'bird' ? 2600 : 420, f1: k === 'bird' ? 1100 : 180, d: .16, g: .25 }); return; }
    A.tone(o, { w: 'triangle', f0: 392, f1: 180, a: .02, d: .5, g: .25 }); A.bell(o, hz(pick([57, 60])), .1, 1.6, .15);
  },
  scream(A, p, e, s) { const o = A.chan(.3 * s.g, s.pan, s.cut, .25), f = rr(620, 1250), d = rr(.22, .5); for (const [q, g] of [[1, .16], [2.02, .07]]) A.tone(o, { w: 'sawtooth', f0: f * q, f1: f * q * rr(.55, .8), a: .03, d, g, fm: [rr(9, 15), f * .07] }); },
  splash(A, p, e, s) { const o = A.chan(clamp(.4 + p * .06, .4, .9) * s.g, s.pan, s.cut, .15); A.noise(o, { type: 'bandpass', f0: 1500, f1: 420, q: .6, a: .01, d: .35 + p * .04, g: .7 }); for (let i = 0; i < 3; i++) { const f = rr(280, 700); A.tone(o, { t: .05 + R() * .25, f0: f, f1: f * 2, d: .06, g: .2 }); } },
  collapse(A, p, e, s) { const o = A.chan(.75 * s.g, s.pan, s.cut, .22); A.noise(o, { src: A.brown, f0: 700, f1: 120, a: .05, d: 1.4, g: .9 }); for (let i = 0; i < 7; i++) A.noise(o, { t: R() * .9, type: 'bandpass', f0: rr(160, 1300), q: 2.5, d: rr(.05, .14), g: .55 }); A.tone(o, { f0: 75, f1: 32, d: .7, g: .5 }); },
  build(A, p, e, s) { const o = A.chan(.42 * s.g, s.pan, s.cut, .15), f = rr(520, 760); for (let i = 0; i < 3; i++) { A.tone(o, { t: i * .15, w: 'triangle', f0: f, f1: f * .5, d: .05, g: .5 }); A.noise(o, { t: i * .15, type: 'bandpass', f0: 2300, q: 2, d: .025, g: .5 }); } },
  chime(A, p, e, s) { const o = A.chan(.42 * s.g, s.pan, 16000, .6), n = pick([79, 81, 84, 86, 88, 91, 93]); A.bell(o, hz(n), .17, 1.5); if (R() < .6) A.bell(o, hz(n + pick([5, 7, 12])), .1, 1.8, rr(.04, .12)); },
  firework(A, p, e, s) { const o = A.chan(.8 * s.g, s.pan, s.cut, .4), t = Math.min(.25, s.d / 1400); A.tone(o, { t, f0: 170, f1: 42, d: .3, g: .7 }); A.noise(o, { t, f0: 4200, f1: 260, d: .4, g: .6 }); A.noise(o, { t: t + .3, src: A.crack, type: 'highpass', f0: 2800, a: .2, d: 1.1, g: .8, rate: 2.4 }); if (R() < .4) A.tone(o, { t: t + .1, f0: 2200, f1: 900, a: .05, d: .7, g: .05 }); },
  rumble(A, p, e, s) { const d = num(e.dur, 1.2); A.quakeEnd = Math.max(A.quakeEnd || 0, A.ctx.currentTime + clamp(d > 20 ? d / 60 : d, .4, 12)); A.quakeAmp = clamp(.2 + p * .45, .2, 1) * clamp(s.g * 1.5, .4, 1); A.tone(A.chan(clamp(.3 + p * .4, .3, .9) * s.g, s.pan, 900, .15), { f0: 48, f1: 25, a: .1, d: 1.6, g: .8 }); },
  eruption(A, p, e, s) { const o = A.chan(1.1 * (.25 + s.g), s.pan, s.cut, .3); boom(A, o, 22); A.noise(o, { src: A.brown, f0: 260, f1: 900, a: .5, d: 2.8, g: 1 }); A.noise(o, { t: .2, src: A.crack, type: 'bandpass', f0: 1600, a: .2, d: 2.4, g: .7 }); },
  tsunami(A, p, e, s) { const o = A.chan(.9, s.pan, 7000, .3); A.noise(o, { f0: 160, f1: 1900, a: 2.2, d: 3, g: .7 }); A.tone(o, { f0: 34, f1: 52, a: 1.8, d: 2.5, g: .6 }); [45, 46].forEach(n => A.tone(o, { w: 'sawtooth', f0: hz(n), a: .3, d: 1.8, g: .08 })); }, // a distant horn
  blackhole(A, p, e, s) { const o = A.chan(.95, s.pan, 9000, .5); A.tone(o, { f0: 420, f1: 24, a: .5, d: 2.4, g: .7 }); A.noise(o, { type: 'bandpass', f0: 5000, f1: 90, q: 3, a: .6, d: 1.8, g: .7 }); [38, 39, 44].forEach(n => A.tone(o, { w: 'sawtooth', f0: hz(n), f1: hz(n - 12), a: .9, d: 2.4, g: .09 })); },
  demon(A, p, e, s) { const o = A.chan(.85 * (.3 + s.g), s.pan, 6000, .4); growl(A, o, 62, 40, 1.5); growl(A, o, 93, 52, 1.2); A.noise(o, { type: 'bandpass', f0: 400, f1: 1500, a: .1, d: .7, g: .45 }); },
  golem(A, p, e, s) { const o = A.chan(.85 * (.3 + s.g), s.pan, 4000, .35); for (let i = 0; i < 4; i++) A.noise(o, { t: i * .16, type: 'bandpass', f0: rr(140, 420), q: 3, d: .2, g: .9 }); A.tone(o, { f0: 55, f1: 41, a: .15, d: 1.2, g: .7 }); A.choir(o, [40, 47], .08, .3, 1, .4, 1); },
  whoosh(A, p, e, s) { const o = A.chan(.6 * (.3 + s.g), s.pan, 14000, .25); A.noise(o, { type: 'bandpass', f0: 350, f1: 2400, q: 1.3, a: .16, d: .3, g: .8 }); A.noise(o, { t: .12, type: 'bandpass', f0: 1900, f1: 260, q: 1.1, a: .06, d: .45, g: .5 }); },
};
function growl(A, o, f0, f1, d) { A.tone(o, { w: 'sawtooth', f0, f1, a: .08, d, g: .4, fm: [rr(19, 27), f0 * .6, .6], pri: 1 }); A.tone(o, { w: 'square', f0: f0 * 1.51, f1: f1 * 1.5, a: .12, d: d * .8, g: .1, fm: [31, f0 * .4] }); }
export const SOUND_TYPES = Object.keys(SND);
