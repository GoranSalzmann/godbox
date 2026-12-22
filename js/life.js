// The living: people who notice, love, fear and pray to you, and the beasts around them.
// Pure module (worker or node). Position is the centre of the feet; y is the bottom of the body.
// Yaw: local +z is forward, forward = (sin yaw, 0, cos yaw).
import { W, H, D, SY, SZ, BOX, idx, inb } from './constants.js';
import { MATS, MID } from './materials.js';

const NM = 256;
const BLOCK = new Uint8Array(NM), LIQ = new Uint8Array(NM), WATER = new Uint8Array(NM), HOT = new Uint8Array(NM), FIRE = new Uint8Array(NM),
  HOLY = new Uint8Array(NM), HEAL = new Uint8Array(NM), FLAM = new Uint8Array(NM), SOFT = new Uint8Array(NM), BUILDABLE = new Uint8Array(NM), OPEN = new Uint8Array(NM), HURT = new Float32Array(NM);
const flag = (a, keys, v = 1) => keys.split(' ').forEach(k => { a[MID[k]] = v; });
for (const m of MATS) {
  BLOCK[m.id] = m.p === 'solid' || m.p === 'powder' ? 1 : 0;
  LIQ[m.id] = m.p === 'liquid' ? 1 : 0;
  FIRE[m.id] = m.p === 'fire' && m.k !== 'spark' ? 1 : 0;
  HOT[m.id] = FIRE[m.id] || m.tag === 'hot' ? 1 : 0;
  FLAM[m.id] = m.flam > 0 ? 1 : 0;
  OPEN[m.id] = m.p === 'empty' || m.p === 'gas' || m.p === 'fire' ? 1 : 0;
}
flag(BLOCK, 'flower mushroom vine leaves fuse fairydust seed', 0); // people push through plants and dust
flag(WATER, 'water saltwater holywater');
flag(HOLY, 'holywater holyfire fairydust'); flag(HEAL, 'honey holywater fairydust');
flag(HURT, 'acid', 2.2); flag(HURT, 'toxicgas', .45); flag(HURT, 'spark', 5); flag(HURT, 'mercury', .3); flag(HURT, 'uranium', .12); flag(HURT, 'flesh', .12); flag(HURT, 'drain', 20);
flag(SOFT, 'grass dirt flower mushroom vine leaves snow sand ash seed fairydust gravel');
flag(BUILDABLE, 'dirt grass sand gravel stone snow basalt clay ash obsidian brick salt ice');

const A = MID, TAU = Math.PI * 2;
// h height in cells, climb step, spd walking, run fleeing or hunting
const KIND = {
  villager: { h: 3, climb: 1, spd: .065, run: .125, hp: 100, stat: 'people' },
  sheep: { h: 2, climb: 1, spd: .035, run: .115, hp: 45, stat: 'sheep' },
  wolf: { h: 2, climb: 2, spd: .06, run: .15, hp: 70, stat: 'wolves' },
  bird: { h: 1, climb: 1, spd: .2, run: .4, hp: 12, stat: 'birds' },
  fish: { h: 1, climb: 0, spd: .05, run: .12, hp: 12, stat: 'fish' },
  demon: { h: 4, climb: 2, spd: .06, run: .095, hp: 260, stat: 'demons' },
  golem: { h: 5, climb: 2, spd: .055, run: .1, hp: 600, stat: 'golems' },
};
const SKIN = [[.96, .78, .62], [.86, .64, .46], [.66, .45, .3], [.45, .3, .2], [.99, .85, .72]];
const TUNIC = [[.78, .25, .2], [.2, .42, .7], [.85, .65, .2], [.3, .55, .3], [.55, .3, .6], [.9, .88, .8], [.85, .45, .2], [.2, .55, .55]];
const HAIR = [[.15, .1, .08], [.4, .24, .12], [.75, .55, .25], [.6, .25, .12], [.75, .75, .75]];
const KIND_ACT = { rain: .1, bloom: .05, heal: .12, temple: .16, manna: .14, parting: .16 };
const WRATH = { lightning: .08, meteor: .14, meteorshower: .24, firebreath: .1, nuke: .5, blackhole: .3, tornado: .22, earthquake: .24, volcano: .24, tsunami: .28, blizzard: .18, plague: .16, demon: .14, wolf: .05 };
const MAX_PEOPLE = 90, MAX_OTHER = 60, PRAYER_OPEN = 5400;

// Prayers. want(L) is a weight (0 = does not fit). note: power ids that answer it. base/done: answered by world state.
const PRAYERS = [
  { k: 'demon', want: L => L.kinds.demon.length ? 9 : 0, text: ['There is a demon. We are being very brave. Hurry.', 'Please smite the demon. It set fire to the good chair.', 'The red one with horns is not a guest. Remove it?'], done: L => !L.kinds.demon.length, thanks: 'The demon is gone! We were never worried. Much.' },
  { k: 'fires', want: L => L.fireNear() ? 8 : 0, text: ['Everything is on fire. Please make it less so.', 'Put out the fires! We only have the one bucket.', 'O Great One, it is a bit warm. By which we mean burning.'], note: ['rain', 'heal'], done: L => L.cnt('fire') < 8, thanks: 'The fires are out! We shall rebuild. Again.' },
  { k: 'wolves', want: L => L.kinds.wolf.length ? 5 : 0, text: ['Smite the wolves. They have been looking at Grandmother.', 'The wolves are back, and we are made of meat.', 'Please do something about the wolves. The sheep have written a petition.'], base: L => L.kinds.wolf.length, done: (L, b) => L.kinds.wolf.length <= b >> 1, thanks: 'No more teeth in the dark! Bless you!' },
  { k: 'corruption', want: L => L.cnt('flesh') > 30 ? 6 : 0, text: ['The ground has gone purple and it is breathing. Help?', 'Something is growing that nobody planted.'], base: L => L.cnt('flesh'), note: ['heal'], done: (L, b) => L.cnt('flesh') < b * .3, thanks: 'The land is clean! We shall burn these shoes.' },
  { k: 'mercy', want: L => L.fear > .5 && L.love < .5 ? 5 : 0, text: ['Whatever we did, we are sorry. Could it be quiet for a bit?', 'Please, thirty seconds without anything exploding.', 'We would like one calm afternoon. Just the one.'], done: L => L.t - Math.max(L.lastWrath, L.prayT) > 1800, thanks: 'Listen... nothing. Oh, that is lovely. Thank you.' },
  { k: 'cold', want: L => L.chill > .3 ? 6 : 0, text: ['We are cold. Even the sheep are borrowing blankets.', 'Our toes have stopped answering. A little warmth?', 'It is so cold that the prayers freeze halfway up. Send fire. A small one.'], done: L => L.warmNear(), thanks: 'Warm toes! Praise be! Warm toes!' },
  { k: 'light', want: L => L.w.night > .55 ? 4 : 0, text: ['It is dark and Olaf keeps telling ghost stories. Give us light!', 'Could you turn the sky back on?', 'Something out there is hooting. A light, please?'], base: L => L.cnt('lightstone') + L.cnt('crystal'), done: (L, b) => L.w.night < .35 || L.cnt('lightstone') + L.cnt('crystal') >= b + 3, thanks: 'Light! Now we can see what we were stepping in.' },
  { k: 'hurt', want: L => L.hurt > .25 ? 5 : 0, text: ['Many of us are poorly. The healer is also poorly.', 'We ache, Great One. Have you a blessing to spare?'], note: ['heal'], done: L => L.hurt < .05, thanks: 'My knee! My other knee! It is a miracle!' },
  { k: 'people', want: L => L.kinds.villager.length < 8 ? 4 : 0, text: ['It is rather quiet here. Could you make more of us?', 'We tried to play a team game. There were not enough for teams.'], base: L => L.kinds.villager.length, note: ['villager'], done: (L, b) => L.kinds.villager.length >= b + 4, thanks: 'New neighbours! Quick, hide the good cheese.' },
  { k: 'rain', want: L => L.t - L.lastRain > 4800 ? 3 : .6, text: ['The land is dry. Send rain, and we shall complain about it properly.', 'Our turnips have begun to pray by themselves. Rain, please.', 'Not to rush you, but the well is just a hole now.'], note: ['rain'], thanks: 'Rain! Glorious rain! Who left the washing out?' },
  { k: 'sheep', want: L => L.kinds.sheep.length < 5 ? 3 : .3, text: ['More sheep, please. The one we have is tired of being counted.', 'Send sheep! We have knitted all we can.', 'We cannot sleep. There are not enough sheep to count.'], base: L => L.kinds.sheep.length, note: ['sheep'], done: (L, b) => L.kinds.sheep.length >= b + 2, thanks: 'Sheep! So many sheep! Jumpers for everyone!' },
  { k: 'temple', want: L => L.worship > 25 && !L.shrines.some(s => s.big) ? 3 : 0, text: ['Raise us a temple! We would do it, but have you seen our huts?', 'We have been praying in a shed. It feels disrespectful.'], base: L => L.cnt('marble'), note: ['temple'], done: (L, b) => L.cnt('marble') > b + 120, thanks: 'It has COLUMNS! Look at the columns!' },
  { k: 'sign', want: L => 1.6, text: ['Show us a sign! Lightning would do. Not ON us.', 'Bertil says you are not real. A bolt nearby would settle it.', 'If you can hear us, strike something. Something that is not us.'], thanks: 'A SIGN! We saw it! Bertil has apologised.' },
  { k: 'gold', want: L => 1.2, text: ['We do not need gold. We would simply like some.', 'A little gold? For, ah, religious purposes.', 'Could you make something shiny? Morale is brown.'], base: L => L.cnt('gold') + L.cnt('golddust'), note: ['midas', 'manna'], done: (L, b) => L.cnt('gold') + L.cnt('golddust') > b + 12, thanks: 'Gold! We are rich! What do we buy? There are no shops!' },
  { k: 'flowers', want: L => 1.2, text: ['Ingrid is getting married. Could the hills bloom?', 'Some flowers would be nice. Or a tree. We are not fussy.'], base: L => L.cnt('flower'), note: ['bloom'], done: (L, b) => L.cnt('flower') > b + 15, thanks: 'Flowers everywhere! Everyone is sneezing with joy!' },
  { k: 'feast', want: L => 1, text: ['We dreamt of food falling from the sky. Is that something you do?', 'It is turnips again. We thought you should know.'], note: ['manna'], thanks: 'It is raining lunch! Open your mouths!' },
  { k: 'birds', want: L => L.kinds.bird.length ? 0 : .9, text: ['The sky looks empty. Did you forget the birds?'], note: ['bird'], done: L => L.kinds.bird.length > 2, thanks: 'Birds! One of them has already blessed my hat.' },
  { k: 'sea', want: L => L.cnt('water') + L.cnt('saltwater') > 5000 ? .8 : 0, text: ['Sven dropped his ring in the water. Could you move the sea? Only briefly.'], note: ['parting'], thanks: 'The sea stood aside! Sven has found his ring, and also a boot.' },
];

const pick = a => a[(Math.random() * a.length) | 0];
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const num = v => Number.isFinite(v) ? v : 0;

export class Life {
  static PRAYERS = PRAYERS;
  constructor(world) {
    this.w = world; this.mat = world.mat; this.heat = world.heat; this.nextId = 1;
    this.clear();
    world.onBlast?.push((x, y, z, r) => this.onBlast(x, y, z, r));
    world.onStrike?.push((x, y, z, r) => this.onStrike(x, y, z, r));
  }
  clear() {
    this.t = 0; this.list = []; this.byId = new Map(); this.kinds = {}; for (const k in KIND) this.kinds[k] = [];
    this.huts = []; this.shrines = []; this.threats = []; this.shots = []; this.cool = {};
    this.love = .35; this.fear = 0; this.worship = 0; this.wood = 0;
    this.miracle = null; this.service = null; this.flock = null;
    this.lastRain = -3000; this.lastWrath = -9999; this.wrathAt = null; this.prayT = 0; this.nextPrayer = 1500; this.recent = []; this.cur = null; this.sign = null;
    this.chill = 0; this.hurt = 0; this.blasts = 0; this.nextBirth = 900; this.nextLamb = 1500; this.nextPlant = 300; this.nextSite = 200;
    this.stats = { people: 0, sheep: 0, wolves: 0, birds: 0, fish: 0, demons: 0, golems: 0, huts: 0, worship: 0, love: this.love, fear: 0, born: 0, died: 0, prayer: null };
  }
  // Rewind support: a deep copy of everything except the shared grid.
  // An open prayer's def holds functions, which cannot be cloned: leave it out and find it again by its key.
  snapshot() {
    const o = {}; for (const k of Object.keys(this)) if (k !== 'w' && k !== 'mat' && k !== 'heat' && typeof this[k] !== 'function') o[k] = this[k];
    if (o.cur) { const { def, ...cur } = o.cur; o.cur = cur; }
    return structuredClone(o);
  }
  restore(s) {
    Object.assign(this, s);
    if (this.cur) this.cur.def = PRAYERS.find(q => q.k === this.cur.k);
    for (const p of this.list) if (p.K) p.K = KIND[p.kind];
  }
  // ---- helpers
  at(x, y, z) { return x < 0 || z < 0 || x >= W || z >= D || y < 0 ? A.bedrock : y >= H ? 0 : this.mat[x + SZ * z + SY * y]; }
  cnt(k) { return this.w.counts ? this.w.counts[A[k]] : 0; }
  say(type, x, y, z, power, extra, gap = 0) {
    if (gap) { if ((this.cool[type] || -1) > this.t) return; this.cool[type] = this.t + gap; }
    this.w.emit(type, x, y, z, power, extra);
  }
  scream(p) { this.say('scream', p.x, p.y + 2, p.z, 1, { kind: p.kind }, 25); }
  // Foot level of the ground near height y, or -1.
  ground(x, z, y, up = 6, down = 14) {
    x |= 0; z |= 0; if (x < 0 || z < 0 || x >= W || z >= D) return -1;
    let q = clamp(y | 0, 1, H - 2), top = Math.min(H - 2, q + up);
    if (BLOCK[this.at(x, q, z)]) { while (q <= top && BLOCK[this.at(x, q, z)]) q++; return q > top ? -1 : q; }
    const bot = Math.max(1, q - down); while (q >= bot && !BLOCK[this.at(x, q - 1, z)]) q--;
    return q < bot ? -1 : q;
  }
  nearest(list, x, z, r) { let b = null, bd = r * r; for (const o of list) { if (o.dead) continue; const dx = o.x - x, dz = o.z - z, d = dx * dx + dz * dz; if (d < bd) { bd = d; b = o; } } return b; }

  // ---- making and unmaking
  spawn(kind, x, y, z, count = 1) {
    const K = KIND[kind]; if (!K) return 0;
    x = clamp(num(x), 1, W - 2); z = clamp(num(z), 1, D - 2);
    if (!Number.isFinite(y)) y = (this.w.surfaceY?.(x | 0, z | 0) ?? 30) + 1;
    let made = 0; const spread = Math.sqrt(count) * 1.4;
    for (let n = 0; n < count; n++) {
      if (kind === 'villager' ? this.kinds.villager.length >= MAX_PEOPLE : this.list.length - this.kinds.villager.length >= MAX_OTHER) break;
      const a = Math.random() * TAU, r = count > 1 ? Math.sqrt(Math.random()) * spread : 0;
      let px = clamp(x + Math.cos(a) * r, 1.5, W - 1.5), pz = clamp(z + Math.sin(a) * r, 1.5, D - 1.5), py = y;
      if (kind === 'bird') py = clamp(y + 10 + Math.random() * 6, 2, H - 6);
      else if (kind === 'fish') {
        for (let k = 0; k < 24; k++) { const fx = clamp((px + (Math.random() - .5) * k) | 0, 1, W - 2), fz = clamp((pz + (Math.random() - .5) * k) | 0, 1, D - 2), fy = clamp((y + 1 - Math.random() * 6) | 0, 1, H - 2); if (WATER[this.at(fx, fy, fz)]) { px = fx + .5; py = fy + .3; pz = fz + .5; break; } }
      } else { let g = this.ground(px, pz, y, 24, 90); if (g < 0) { g = this.ground(x, z, y, 24, 90); px = x + .5; pz = z + .5; } if (g > 0) py = g; }
      this.make(kind, px, clamp(num(py), 1, H - 2), pz); made++;
    }
    if (made) this.say(kind === 'demon' ? 'demon' : kind === 'golem' ? 'golem' : 'birth', x, y, z, 1, { kind }, 10);
    return made;
  }
  make(kind, x, y, z) {
    const K = KIND[kind], p = {
      id: this.nextId++, kind, K, h: K.h, x, y, z, ry: y, vx: 0, vy: 0, vz: 0, yaw: Math.random() * TAU, hp: K.hp, dead: false,
      tx: x, tz: z, go: 0, run: false, state: 'wander', until: 0, avoid: 0, avoidT: 0, stuck: 0, ground: false, wet: false, slow: 1,
      burn: 0, cold: 0, air: 300, swim: 0, held: 0, ox: 0, oy: 0, oz: 0, gx: 0, gy: 0, gz: 0, phase: Math.random() * TAU, moved: 0, dryX: x, dryZ: z,
      hx: x, hz: z, safe: 0, denX: x, denZ: z, hut: null, site: null, age: 9999, cd: 0, full: 0, prey: 0, cheer: 0, s: 1, flip: 0,
      c1: pick(SKIN), c2: pick(TUNIC), c3: pick(HAIR), tint: .88 + Math.random() * .2,
    };
    this.list.push(p); this.byId.set(p.id, p); this.kinds[kind].push(p); this.stats[K.stat] = this.kinds[kind].length; return p;
  }
  hit(p, dmg, cause) { if (p.dead || !(dmg > 0)) return; p.hp -= dmg; if (p.hp <= 0) this.die(p, cause); }
  die(p, cause) {
    if (p.dead) return; p.dead = true; p.held = 0;
    const x = p.x | 0, y = clamp(p.y | 0, 1, H - 3), z = p.z | 0, w = this.w;
    const left = p.kind === 'golem' ? 'gravel' : p.kind === 'demon' || p.burn > 0 || cause === 'fire' ? 'ash' : cause === 'cold' ? 'ice' : p.kind === 'bird' || p.kind === 'fish' || cause === 'drown' || cause === 'void' ? null : 'blood';
    if (left) { const n = p.kind === 'golem' ? 5 : 2; for (let k = 0; k < n; k++) { const cx = x + (k ? (Math.random() * 3 | 0) - 1 : 0), cz = z + (k ? (Math.random() * 3 | 0) - 1 : 0), cy = y + (k > 2 ? 1 : 0); if (inb(cx, cy, cz) && OPEN[this.at(cx, cy, cz)]) w.set(cx, cy, cz, A[left]); } }
    this.say('death', p.x, p.y + 1, p.z, 1, { kind: p.kind, cause }, p.kind === 'villager' ? 3 : 10);
    if (p.kind === 'villager') {
      this.stats.died++; this.fear = Math.min(1, this.fear + .012); this.love *= .99; this.scream(p);
    } else if ((p.kind === 'wolf' || p.kind === 'demon') && this.kinds.villager.length) {
      const g = p.kind === 'demon' ? 1 : .3; this.love = Math.min(1, this.love + .08 * g); this.gain(6 * g);
      const v = this.nearest(this.kinds.villager, p.x, p.z, 40); if (v && p.kind === 'demon') this.miracle = { x: p.x, z: p.z, y: p.y, until: this.t + 260 };
    }
  }
  gain(v) { const n = this.kinds.villager.length; if (n) this.worship += v * Math.min(1.6, .3 + n / 40); }

  // ---- the god acts
  notePower(id, x, y, z) {
    x = num(x); y = num(y); z = num(z);
    const ppl = this.kinds.villager; let near = 0; for (const p of ppl) if (Math.abs(p.x - x) < 45 && Math.abs(p.z - z) < 45) near++;
    const f = ppl.length ? .25 + .75 * near / ppl.length : 0;
    if (id === 'rain') this.lastRain = this.t;
    if (id in KIND_ACT) {
      this.love = Math.min(1, this.love + KIND_ACT[id] * f); this.fear = Math.max(0, this.fear - KIND_ACT[id] * .7);
      if (near && (this.cool.miracle || 0) < this.t) { this.cool.miracle = this.t + 240; this.gain(KIND_ACT[id] * 45); this.miracle = { x, y, z, until: this.t + 420 }; this.say('worship', x, y + 3, z, 1, null, 60); }
      if (id === 'temple' && ppl.length) { this.shrines.push({ x, y, z, r: 9, big: true, done: true, plan: null }); if (this.shrines.length > 8) this.shrines.shift(); this.service = { x, z, r: 11, until: this.t + 900 }; }
    } else if (id in WRATH) {
      const asked = this.cur && this.cur.k === 'sign' && id === 'lightning';
      const helpful = (this.kinds.demon.length || this.kinds.wolf.length) && id !== 'demon' && id !== 'wolf' && (this.nearest(this.kinds.demon, x, z, 14) || this.nearest(this.kinds.wolf, x, z, 14));
      if (!asked && !helpful) {
        this.lastWrath = this.t; this.wrathAt = { x, z };
        this.fear = Math.min(1, this.fear + WRATH[id] * f); this.love = Math.max(0, this.love - WRATH[id] * .3 * f);
      }
      if (near) this.gain(WRATH[id] * 12);
      if (id !== 'demon' && id !== 'wolf') this.threat(x, y, z, 6 + WRATH[id] * 50, 420);
    } else if (id === 'raise' || id === 'midas') { if (near) this.gain(.8); }
    const c = this.cur; if (c && c.def.note?.includes(id)) this.answer();
  }
  threat(x, y, z, r, dur) {
    for (const h of this.threats) if (Math.abs(h.x - x) + Math.abs(h.z - z) < 8) { h.r = Math.max(h.r, r); h.until = Math.max(h.until, this.t + dur); return; }
    if (this.threats.length >= 16) this.threats.shift(); this.threats.push({ x, y, z, r, until: this.t + dur });
  }
  onBlast(x, y, z, r) {
    if (this.blasts++ > 30) return;
    const R = r * 1.8 + 2; let people = 0;
    for (const p of this.list) {
      if (p.dead) continue; const dx = p.x - x, dy = p.y + p.h / 2 - y, dz = p.z - z, d = Math.hypot(dx, dy, dz); if (p.kind === 'villager' && d < R + 25) people++;
      if (p.kind === 'bird' && d < R + 30) { p.flip = 200; p.vx += dx / (d || 1) * .3; p.vz += dz / (d || 1) * .3; }
      if (d >= R) continue; const f = 1 - d / R, q = f * Math.min(1.5, .3 + r * .08) * (p.kind === 'golem' ? .3 : 1);
      p.vx += dx / (d || 1) * q; p.vz += dz / (d || 1) * q; p.vy += q * .6 + .1; p.ground = false;
      this.hit(p, f * f * (50 + r * 18), 'blast'); if (!p.dead && f > .45 && r > 4) this.ignite(p);
    }
    this.threat(x, y, z, r + 8, 260);
    if (people) this.fear = Math.min(1, this.fear + Math.min(.06, .004 * r) * Math.min(1, people / 10));
  }
  onStrike(x, y, z, r = 3) {
    for (const p of this.list) { if (p.dead) continue; const d = Math.hypot(p.x - x, p.y - y, p.z - z); if (d < Math.max(2.5, num(r)) + 1) { this.hit(p, 130 - d * 20, 'lightning'); this.ignite(p); } }
    if (this.cur?.k === 'sign' && !this.sign) this.sign = { died: this.stats.died, at: this.t + 60 };
  }
  ignite(p) { if (p.kind === 'demon' || p.kind === 'golem' || p.wet || p.burn > 0 || p.safe > this.t) return; this.scream(p); p.burn = 160; p.safe = this.t + 330; }

  // ---- hand of god. Handles are creature ids.
  grab(x, y, z, r) {
    const out = [];
    for (const p of this.list) { if (p.dead) continue; const dx = p.x - x, dy = p.y + p.h / 2 - y, dz = p.z - z; if (dx * dx + dy * dy + dz * dz > (r + 1) * (r + 1)) continue; p.ox = dx * .6; p.oy = dy * .6 - p.h / 2; p.oz = dz * .6; p.gx = p.x; p.gy = p.y; p.gz = p.z; p.held = 45; p.site = null; out.push(p.id); if (p.kind === 'villager') this.scream(p); }
    if (out.length && this.kinds.villager.length) this.fear = Math.min(1, this.fear + .01);
    return out;
  }
  moveGrabbed(handles, x, y, z) { if (!handles) return; for (const id of handles) { const p = this.byId.get(id); if (!p || p.dead || !p.held) continue; p.held = 45; p.gx = num(x) + p.ox; p.gy = num(y) + p.oy; p.gz = num(z) + p.oz; } }
  release(handles, vx = 0, vy = 0, vz = 0) {
    if (!handles) return; for (const id of handles) { const p = this.byId.get(id); if (!p || p.dead || !p.held) continue; p.held = 0; p.ground = false; p.vx = clamp(num(vx), -2, 2); p.vy = clamp(num(vy), -2, 2); p.vz = clamp(num(vz), -2, 2); if (p.kind === 'villager' && Math.hypot(p.vx, p.vy, p.vz) > .4) this.scream(p); }
  }
  impulse(x, y, z, r, vx = 0, vy = 0, vz = 0) {
    for (const p of this.list) { if (p.dead || p.held) continue; const d = Math.hypot(p.x - x, p.y + 1 - y, p.z - z); if (d > r) continue; const f = (1 - d / (r + 1)) * (p.kind === 'golem' ? .35 : 1); p.vx = clamp(p.vx + num(vx) * f, -1.6, 1.6); p.vy = clamp(p.vy + num(vy) * f, -1.6, 1.6); p.vz = clamp(p.vz + num(vz) * f, -1.6, 1.6); if (vy > 0) p.ground = false; if (p.kind === 'villager' && Math.random() < .02) this.scream(p); }
  }
  heal(x, y, z, r) {
    for (const p of this.list) { if (p.dead || Math.hypot(p.x - x, p.y - y, p.z - z) > r + 1) continue; if (p.kind === 'demon') { this.hit(p, 160, 'holy'); continue; } p.hp = p.K.hp; p.burn = 0; p.cold = 0; p.air = 300; p.cheer = Math.max(p.cheer, 120); }
  }

  // ---- one tick
  update() {
    const w = this.w; this.mat = w.mat; this.heat = w.heat; this.t++; this.blasts = 0;
    const t = this.t, list = this.list;
    for (let i = 0; i < list.length; i++) {
      const p = list[i]; if (p.dead) continue;
      if (p.held > 0) { this.dangle(p); continue; }
      if (((t + p.id) & 7) === 0) this.think(p);
      if (p.dead) continue;
      if (p.kind === 'bird') this.fly(p); else if (p.kind === 'fish') this.swimFish(p); else this.walk(p);
      if (!p.dead) this.env(p);
      if (!(p.x >= 1)) p.x = 1; else if (p.x > W - 1.01) p.x = W - 1.01;
      if (!(p.z >= 1)) p.z = 1; else if (p.z > D - 1.01) p.z = D - 1.01;
      if (!(p.y >= 1)) { p.y = 1; p.vy = 0; } else if (p.y > H - p.h) { p.y = H - p.h; p.vy = 0; }
    }
    if (this.shots.length) this.fireballs();
    let dead = false; for (const p of list) if (p.dead) { dead = true; this.byId.delete(p.id); }
    if (dead) { this.list = list.filter(p => !p.dead); for (const k in this.kinds) this.kinds[k] = this.kinds[k].filter(p => !p.dead); }
    this.society();
  }
  dangle(p) {
    if (--p.held <= 0) { p.held = 0; p.ground = false; return; }
    p.x = clamp(p.x + (p.gx - p.x) * .35, 1, W - 1.01); p.y = clamp(p.y + (p.gy - p.y) * .35, 1, H - p.h); p.z = clamp(p.z + (p.gz - p.z) * .35, 1, D - 1.01); p.ry = p.y; p.vx = p.vy = p.vz = 0; p.phase += .3;
    if (p.kind === 'villager' && Math.random() < .012) this.scream(p);
  }
  clearAt(x, y, z, h) { for (let k = 0; k < h; k++) if (BLOCK[this.at(x, y + k, z)]) return false; return true; }
  // Try to enter column (nx,nz). will: walking by choice, so refuse cliffs, deep water and fire.
  enter(p, nx, nz, will) {
    if (!(nx >= 1 && nz >= 1 && nx < W - 1 && nz < D - 1)) return false;
    const X = nx | 0, Z = nz | 0; if (X === (p.x | 0) && Z === (p.z | 0)) { p.x = nx; p.z = nz; return true; }
    const y = Math.floor(p.y + .001); let up = 0;
    if (!this.clearAt(X, y, Z, p.h)) {
      if (!will && !p.ground && !p.wet) return false;
      const c = p.K.climb + (p.wet ? 1 : 0); for (up = 1; up <= c; up++) if (this.clearAt(X, y + up, Z, p.h)) break;
      if (up > c || BLOCK[this.at(p.x | 0, y + p.h - 1 + up, p.z | 0)]) return false;
    }
    if (will && !p.wet && p.kind !== 'golem') {
      let q = y + up, d = 0, liq = 0; const max = p.run ? 6 : 3;
      if (HOT[this.at(X, q, Z)] && p.kind !== 'demon' && !p.burn) return false;
      while (d <= max + 1) { const m = this.at(X, q - 1, Z); if (BLOCK[m]) break; if (LIQ[m]) { liq++; if (HOT[m] && p.kind !== 'demon' || m === A.acid) return false; } q--; d++; }
      if (liq < 2 && d > max) return false;
      if (liq > 1 && !p.burn && !(p.run && p.stuck > 3)) return false;
      if (p.kind !== 'demon' && this.heat[idx(X, Math.max(0, q - 1), Z)] > 150) return false;
    }
    if (up) p.y = y + up; p.x = nx; p.z = nz; return true;
  }
  walk(p) {
    const g = this.w.gravity < 0 ? -1 : 1; let ix = p.x | 0, iy = Math.floor(p.y + .001), iz = p.z | 0;
    // liquid
    const m0 = this.at(ix, iy, iz), m1 = this.at(ix, iy + 1, iz), deep = LIQ[m1] || (p.h < 3 && LIQ[m0]), was = p.wet;
    p.wet = !!deep; p.slow = LIQ[m0] ? (m0 === A.honey || m0 === A.mud || m0 === A.slime ? .3 : .65) : 1;
    if (WATER[m0]) p.burn = 0;
    if (deep) {
      if (!was && p.vy < -.4) this.say('splash', p.x, p.y + 1, p.z, .3, null, 8);
      const under = LIQ[this.at(ix, iy + p.h - 1, iz)]; p.vy = p.kind === 'golem' ? Math.max(p.vy - .02, -.2) : p.vy * .8 + (under ? .022 : -.004); p.vx *= .9; p.vz *= .9;
      if (p.kind !== 'golem') { if (under) { if (--p.air < 0) this.hit(p, .5, 'drown'); } else p.air = Math.min(300, p.air + 2); if (++p.swim > 900) this.hit(p, .06, 'drown'); if (p.dead) return; }
    } else { p.swim = 0; if (p.air < 300) p.air++; p.vy -= .035 * g; if (this.at(ix, iy, iz) === A.leaves) p.vy *= .7; }
    p.vy = clamp(p.vy, -1.7, 1.7);
    // vertical
    const vy = p.vy; p.ground = false;
    if (vy <= 0) {
      let ny = p.y + vy, y = iy; while (y > ny - 1 && !BLOCK[this.at(ix, y - 1, iz)] && y > 1) y--;
      if (ny <= y) { ny = y; p.ground = true; p.vy = 0; if (vy < -.72 && p.kind !== 'demon') this.land(p, -vy); if (p.dead) return; }
      p.y = ny;
    } else {
      const top = iy + p.h; let ny = p.y + vy, y = top; const lim = Math.ceil(ny + p.h);
      while (y < lim && !BLOCK[this.at(ix, y, iz)] && y < H) y++;
      if (ny + p.h > y) { ny = Math.max(p.y, y - p.h); p.vy = 0; if (g < 0 && vy > .72) this.land(p, vy); if (p.dead) return; } p.y = ny;
    }
    // buried
    iy = Math.floor(p.y + .001);
    if (BLOCK[this.at(ix, iy + p.h - 1, iz)] || BLOCK[this.at(ix, iy, iz)]) {
      let k = 1; while (k < 9 && BLOCK[this.at(ix, iy + k, iz)]) k++;
      const free = k < 9 && !BLOCK[this.at(ix, iy + k + 1, iz)];
      if (free) { p.y += .08; p.vy = 0; p.ground = true; this.hit(p, .04, 'buried'); } else if (p.kind !== 'golem') this.hit(p, .5, 'buried');
      if (!free && !p.dead && (this.t & 3) === 0) { // squeeze sideways when a wall appeared around it
        const a = Math.random() * 4 | 0, sx = clamp(ix + (a === 0) - (a === 1), 1, W - 2), sz = clamp(iz + (a === 2) - (a === 3), 1, D - 2); if (this.clearAt(sx, iy, sz, p.h)) { p.x = sx + .5; p.z = sz + .5; }
      }
      p.ry += (p.y - p.ry) * .3; return;
    }
    // horizontal: own legs, then whatever threw it
    let mv = 0;
    if (p.go > 0 && (p.ground || p.wet) && g > 0) {
      const dx = p.tx - p.x, dz = p.tz - p.z, d = Math.hypot(dx, dz);
      if (d < .6) p.go = 0;
      else {
        let a = Math.atan2(dx, dz); if (p.avoidT > 0) { p.avoidT--; a += p.avoid; }
        let da = a - p.yaw; da -= Math.round(da / TAU) * TAU; p.yaw += da * .2;
        const s = p.go * p.slow * (p.cold > 60 ? .5 : 1) * (p.wet ? .6 : 1) * p.s ** .5, sx = Math.sin(a) * s, sz = Math.cos(a) * s;
        if (this.enter(p, p.x + sx, p.z + sz, true)) { mv = s; if (p.stuck > 0) p.stuck -= .05; }
        else if (p.avoidT <= 0 || Math.random() < .2) { p.stuck++; p.avoid = (Math.random() < .5 ? -1 : 1) * (.8 + Math.random() * 1.5); p.avoidT = 12 + Math.random() * 30 | 0; }
      }
    }
    p.phase += mv * 4; p.moved = mv;
    const sp = Math.abs(p.vx) + Math.abs(p.vz);
    if (sp > .01) {
      const n = Math.ceil(sp); for (let k = 0; k < n; k++) { if (!this.enter(p, p.x + p.vx / n, p.z, false)) { if (Math.abs(p.vx) > .8) this.land(p, Math.abs(p.vx)); p.vx *= -.3; } if (!p.dead && !this.enter(p, p.x, p.z + p.vz / n, false)) { if (Math.abs(p.vz) > .8) this.land(p, Math.abs(p.vz)); p.vz *= -.3; } if (p.dead) return; }
      const f = p.ground ? .8 : .992; p.vx *= f; p.vz *= f;
    } else p.vx = p.vz = 0;
    if (p.ground && !p.wet && ((this.t + p.id) & 31) === 0) { p.dryX = p.x; p.dryZ = p.z; }
    p.ry = p.ground ? p.ry + (p.y - p.ry) * .35 : p.y;
  }
  land(p, v) { const k = p.kind === 'golem' ? 40 : p.kind === 'sheep' ? 90 : 150; this.hit(p, (v - .7) * k, 'fall'); if (!p.dead) { p.go = 0; if (p.kind === 'villager') this.scream(p); } }
  fly(p) {
    const dx = p.tx - p.x, dy = p.ty - p.y || 0, dz = p.tz - p.z, d = Math.hypot(dx, dy, dz) || 1, q = p.flip > 0 ? .02 : .008; if (p.flip > 0) p.flip--;
    p.vx += dx / d * q; p.vy += dy / d * q; p.vz += dz / d * q;
    const v = Math.hypot(p.vx, p.vy, p.vz), m = p.flip > 0 ? .42 : .22; if (v > m) { const f = 1 - (1 - m / v) * .15; p.vx *= f; p.vy *= f; p.vz *= f; }
    const nx = clamp(p.x + p.vx, 1, W - 1.01), ny = clamp(p.y + p.vy, 1, H - 2), nz = clamp(p.z + p.vz, 1, D - 1.01);
    if (BLOCK[this.at(nx | 0, ny | 0, nz | 0)]) { p.vy = .15; p.vx *= -.4; p.vz *= -.4; if (!BLOCK[this.at(p.x | 0, (p.y + .3) | 0, p.z | 0)]) p.y += .15; else this.hit(p, .3, 'buried'); }
    else { p.x = nx; p.y = ny; p.z = nz; }
    p.yaw = Math.atan2(p.vx, p.vz); p.phase += .25 + (p.vy > 0 ? .2 : 0); p.ry = p.y;
  }
  swimFish(p) {
    if (WATER[this.at(p.x | 0, p.y | 0, p.z | 0)]) {
      p.wet = true; const dx = p.tx - p.x, dz = p.tz - p.z, d = Math.hypot(dx, dz) || 1, s = p.run ? .12 : .045;
      p.vx = p.vx * .9 + dx / d * s * .1; p.vz = p.vz * .9 + dz / d * s * .1; p.vy = p.vy * .9 + Math.sin(this.t * .02 + p.id) * .0012;
      const nx = p.x + p.vx, ny = p.y + p.vy, nz = p.z + p.vz;
      if (WATER[this.at(nx | 0, p.y | 0, nz | 0)]) { p.x = nx; p.z = nz; } else { p.vx *= -.5; p.vz *= -.5; p.tx = p.x - dx; p.tz = p.z - dz; }
      if (WATER[this.at(p.x | 0, ny | 0, p.z | 0)]) p.y = ny; else p.vy = -p.vy * .5;
      p.yaw = Math.atan2(p.vx, p.vz); p.phase += .15 + s; p.ry = p.y; if (p.hp < 12) p.hp += .02; return;
    }
    p.wet = false; p.vy = Math.max(-1, p.vy - .03 * (this.w.gravity < 0 ? -1 : 1)); const ny = p.y + p.vy;
    if (BLOCK[this.at(p.x | 0, Math.floor(ny), p.z | 0)]) { if (p.vy < 0) { p.y = Math.floor(ny) + 1; if (BLOCK[this.at(p.x | 0, p.y, p.z | 0)]) this.hit(p, .5, 'buried'); p.vy = Math.random() < .08 ? .22 : 0; p.vx = (Math.random() - .5) * .16; p.vz = (Math.random() - .5) * .16; } else p.vy = 0; } else p.y = clamp(ny, 1, H - 1);
    if (p.vy !== 0) { const nx = p.x + p.vx, nz = p.z + p.vz; if (!BLOCK[this.at(nx | 0, p.y | 0, nz | 0)]) { p.x = nx; p.z = nz; } }
    p.phase += .5; p.ry = p.y; if (!p.dead) this.hit(p, .02, 'air');
  }
  // What the cells around the body do to it. Checks one body cell a tick.
  env(p) {
    const k = (this.t + p.id) % p.h, x = p.x | 0, y = clamp((p.y | 0) + k, 0, H - 1), z = p.z | 0, i = idx(x, y, z), m = this.mat[i], ht = this.heat[i], n = p.h, demon = p.kind === 'demon', golem = p.kind === 'golem';
    if (m) {
      if (HOLY[m] && demon) { this.hit(p, 3 * n, 'holy'); if (p.dead) return; }
      if (HEAL[m] && !demon) { p.hp = Math.min(p.K.hp, p.hp + .6 * n); p.burn = 0; p.cold = 0; }
      if (HOT[m] && !demon && m !== A.holyfire) { if (LIQ[m]) this.hit(p, (golem ? 1 : 7) * n, 'fire'); if (p.dead) return; this.ignite(p); }
      if (HURT[m] && !(golem && m !== A.acid) && !(demon && m !== A.acid)) { this.hit(p, HURT[m] * n, m === A.toxicgas ? 'poison' : m === A.acid ? 'acid' : m === A.drain ? 'void' : 'strange'); if (p.dead) return; if (m === A.toxicgas || m === A.acid) this.threat(p.x, p.y, p.z, 7, 100); }
    }
    if (k === 0) { const b = this.at(x, y - 1, z); if (HURT[b] && !golem && !demon) this.hit(p, HURT[b] * n, 'strange'); if (p.dead) return; }
    if (demon || golem) return;
    if (ht > 135) this.ignite(p);
    if (ht < 26 && p.kind !== 'fish') { p.cold = Math.min(140, p.cold + (p.kind === 'villager' ? .12 : .06) * n); if (p.cold > 110) this.hit(p, .09 * n, 'cold'); } else if (p.cold > 0) p.cold -= .15;
    if (p.dead) return;
    if (p.burn > 0) {
      p.burn--; this.hit(p, .36 * (p.K.hp / 100), 'fire'); if (p.dead) return;
      if (Math.random() < .018) { const cx = clamp(x + (Math.random() * 3 | 0) - 1, 0, W - 1), cz = clamp(z + (Math.random() * 3 | 0) - 1, 0, D - 1), cy = clamp((p.y | 0) + (Math.random() * 3 | 0) - 1, 1, H - 1), c = this.at(cx, cy, cz); if (FLAM[c]) this.w.addHeat(cx, cy, cz, 90); else if (c === 0 && Math.random() < .3) this.w.set(cx, cy, cz, A.fire); }
    } else if (p.hp < p.K.hp && p.cold < 60) p.hp += .008;
  }

  // ---- minds
  aim(p, x, z, s) { p.tx = clamp(x, 2, W - 2); p.tz = clamp(z, 2, D - 2); p.go = s; }
  away(p, x, z, s) { let dx = p.x - x, dz = p.z - z; const d = Math.hypot(dx, dz) || 1; if (p.x < 6 || p.x > W - 6) dx = (W / 2 - p.x) * .2; if (p.z < 6 || p.z > D - 6) dz = (D / 2 - p.z) * .2; const j = (Math.random() - .5) * 8; this.aim(p, p.x + dx / d * 16 + j, p.z + dz / d * 16 - j, s); p.run = true; }
  calm(x, z) { for (const h of this.threats) if (Math.hypot(h.x - x, h.z - z) < h.r + 15) return false; return true; }
  danger(p) { let b = null, bd = 1e9; for (const h of this.threats) { const d = Math.hypot(h.x - p.x, h.z - p.z); if (d < h.r && d < bd) { bd = d; b = h; } } return b; }
  roam(p, r) { if (p.go > 0 && this.t < p.until) return; p.run = false; if (Math.random() < .12) { const a = Math.random() * TAU, q = 3 + Math.random() * r; this.aim(p, p.hx + Math.cos(a) * q, p.hz + Math.sin(a) * q, p.K.spd); p.until = this.t + 300; } }
  think(p) {
    if (p.wet && p.kind !== 'golem' && p.kind !== 'fish' && p.kind !== 'bird') { if (p.stuck > 6) { const a = Math.random() * TAU; p.dryX = p.x + Math.cos(a) * 30; p.dryZ = p.z + Math.sin(a) * 30; p.stuck = 0; } this.aim(p, p.dryX + (Math.random() - .5) * 4, p.dryZ + (Math.random() - .5) * 4, p.K.run); p.run = true; return; }
    if (p.burn > 0) { const a = Math.random() * TAU; p.run = true; if (Math.random() < .5) this.aim(p, p.x + Math.cos(a) * 10, p.z + Math.sin(a) * 10, p.K.run * 1.15); return; }
    switch (p.kind) {
      case 'villager': return this.thinkVillager(p);
      case 'sheep': {
        const d = this.danger(p) || this.nearest(this.kinds.wolf, p.x, p.z, 13) || this.nearest(this.kinds.demon, p.x, p.z, 14); if (d) { this.away(p, d.x, d.z, p.K.run); return; }
        if (p.run) { p.run = false; p.go = 0; } if (Math.random() < .004) { const o = pick(this.kinds.sheep); if (Math.hypot(o.x - p.x, o.z - p.z) < 40) { p.hx = o.x; p.hz = o.z; } } this.roam(p, 9); return;
      }
      case 'wolf': {
        if (p.full > this.t) { this.roam(p, 22); return; }
        const d = this.danger(p) || this.nearest(this.kinds.golem, p.x, p.z, 9); if (d) { this.away(p, d.x, d.z, p.K.run); return; }
        const v = this.nearest(this.kinds.sheep, p.x, p.z, 42) || this.nearest(this.kinds.villager, p.x, p.z, 34); if (!v) { // hungry packs drift towards the smell of supper
          if (Math.random() < .004) { const s = this.nearest(this.kinds.sheep, p.x, p.z, 140) || this.nearest(this.kinds.villager, p.x, p.z, 140); if (s) { p.hx += (s.x - p.hx) * .2; p.hz += (s.z - p.hz) * .2; } }
          this.roam(p, 26); return;
        }
        const q = Math.hypot(v.x - p.x, v.z - p.z); p.run = true; this.aim(p, v.x, v.z, q < 16 ? p.K.run : p.K.spd * 1.3);
        if (q < 2 && Math.abs(v.y - p.y) < 3 && p.cd < this.t) {
          p.cd = this.t + 32; this.hit(v, 17, 'wolf'); if (v.kind === 'villager') { this.scream(v); let mob = 0; for (const o of this.kinds.villager) if (Math.abs(o.x - p.x) + Math.abs(o.z - p.z) < 6) mob++; if (mob > 2) this.hit(p, mob * 4, 'mob'); }
          if (v.dead) { p.full = this.t + 4500; p.hx = p.denX; p.hz = p.denZ; p.go = 0; }
        } return;
      }
      case 'bird': {
        const f = this.flock || (this.flock = { x: p.x, z: p.z, y: p.y, a: Math.random() * TAU }); const n = p.id % 7, a = f.a + n * .22, r = 13 + (p.id % 5) * 1.8;
        if (p.flip > 0) { p.tx = p.x + p.vx * 60; p.tz = p.z + p.vz * 60; p.ty = H - 8; } else { p.tx = f.x + Math.cos(a) * r; p.tz = f.z + Math.sin(a) * r; p.ty = f.y + (n - 3) * .8; }
        p.tx = clamp(p.tx, 5, W - 5); p.tz = clamp(p.tz, 5, D - 5); return;
      }
      case 'fish': if (Math.random() < .08) { const a = Math.random() * TAU; p.tx = p.x + Math.cos(a) * 14; p.tz = p.z + Math.sin(a) * 14; } p.run = !!this.danger(p); return;
      case 'demon': {
        const v = this.nearest(this.kinds.villager, p.x, p.z, 90) || this.nearest(this.kinds.sheep, p.x, p.z, 60); const g = this.nearest(this.kinds.golem, p.x, p.z, 4);
        if (g && p.cd < this.t) { p.cd = this.t + 50; this.hit(g, 28, 'demon'); }
        if (Math.random() < .006) this.say('demon', p.x, p.y + 3, p.z, .7, null, 300);
        if (Math.random() < .03) { const c = this.at(p.x | 0, (p.y | 0) - 1, p.z | 0); if (FLAM[c]) this.w.addHeat(p.x | 0, (p.y | 0) - 1, p.z | 0, 80); }
        if (!v) { this.roam(p, 25); return; } const q = Math.hypot(v.x - p.x, v.z - p.z); p.run = true;
        if (q > 11) this.aim(p, v.x, v.z, p.K.run); else if (Math.random() < .1) this.aim(p, v.x + (Math.random() - .5) * 14, v.z + (Math.random() - .5) * 14, p.K.spd);
        if (q < 24 && p.cd < this.t && this.shots.length < 24) { p.cd = this.t + 170 + (Math.random() * 90 | 0); p.cheer = 14; const T = clamp(q / .45, 12, 55); this.shots.push({ x: p.x, y: p.y + 3.6, z: p.z, vx: (v.x - p.x) / T, vy: (v.y + 1 - p.y - 3.6) / T + .009 * T, vz: (v.z - p.z) / T, t: 160, own: p.id }); p.yaw = Math.atan2(v.x - p.x, v.z - p.z); this.say('whoosh', p.x, p.y + 3, p.z, .4, null, 20); }
        return;
      }
      case 'golem': {
        const v = this.nearest(this.kinds.demon, p.x, p.z, 200) || this.nearest(this.kinds.wolf, p.x, p.z, 200);
        if (!v) { const o = Math.random() < .005 && pick(this.kinds.villager); if (o) { p.hx = o.x; p.hz = o.z; } this.roam(p, 18); return; }
        this.aim(p, v.x, v.z, p.K.run * (v.kind === 'wolf' ? 1.35 : 1)); p.run = true; const q = Math.hypot(v.x - p.x, v.z - p.z);
        if (q < 3.6 && Math.abs(v.y - p.y) < 6 && p.cd < this.t) { p.cd = this.t + 45; p.cheer = 14; v.vx += (v.x - p.x) / (q || 1) * .7; v.vz += (v.z - p.z) / (q || 1) * .7; v.vy += .4; this.hit(v, 62, 'golem'); this.say('golem', v.x, v.y, v.z, .8, null, 30); }
      }
    }
  }
  thinkVillager(p) {
    const t = this.t; if (p.age < 9999) { p.age += 8; p.s = Math.min(1, .5 + p.age / 7000); p.h = p.s < .7 ? 2 : 3; if (p.s >= 1) p.age = 9999; }
    if (p.cheer > 0) p.cheer -= 8;
    // danger first
    let d = this.danger(p) || this.nearest(this.kinds.demon, p.x, p.z, 16) || this.nearest(this.kinds.wolf, p.x, p.z, 8);
    if (!d) for (let k = 0; k < 3; k++) { const x = (p.x + (Math.random() - .5) * 9) | 0, z = (p.z + (Math.random() - .5) * 9) | 0; if (HOT[this.at(x, (p.y | 0) + (Math.random() * 3 | 0), z)]) { d = { x: x + .5, z: z + .5 }; break; } }
    if (d) {
      if (this.fear > .55 && this.worship > 30 && p.id % 5 === 0 && Math.hypot(d.x - p.x, d.z - p.z) > 10) { p.state = 'pray'; p.go = 0; p.until = t + 90; return; } // some beg instead of running
      if (p.state !== 'flee' && Math.random() < .3) this.scream(p); p.state = 'flee'; p.until = t + 90; p.site = null; this.away(p, d.x, d.z, p.K.run); return;
    }
    if (p.state === 'flee') { if (t < p.until) return; p.state = 'wander'; p.go = 0; p.run = false; }
    if (this.fear > .7 && this.love < .22 && this.wrathAt && Math.random() < .05) { p.state = 'flee'; p.until = t + 240; this.away(p, this.wrathAt.x, this.wrathAt.z, p.K.run); return; }
    p.run = false;
    // wonder
    const mi = this.miracle; if (mi && t < mi.until && Math.hypot(mi.x - p.x, mi.z - p.z) < 55) { const q = Math.hypot(mi.x - p.x, mi.z - p.z), ring = 6 + p.id % 6; p.state = 'cheer'; p.site = null; if (q > ring + 2) this.aim(p, mi.x, mi.z, p.K.run * .85); else { p.go = 0; this.face(p, mi.x, mi.z); p.cheer = 24; } return; }
    const sv = this.service; if (sv && t < sv.until && Math.hypot(sv.x - p.x, sv.z - p.z) < 60) { const q = Math.hypot(sv.x - p.x, sv.z - p.z); p.site = null; if (q > sv.r + p.id % 5 && p.stuck < 12) { p.state = 'walk'; this.aim(p, sv.x, sv.z, p.K.spd * 1.3); } else { p.state = 'pray'; p.go = 0; p.until = t + 40; this.face(p, sv.x, sv.z); } return; }
    if (p.state === 'cheer') { p.state = 'wander'; p.until = 0; p.stuck = 0; }
    if (p.state === 'pray') { if (t < p.until) { p.go = 0; return; } p.state = 'wander'; }
    if (this.cur && this.cur.by === p.id && Math.random() < .3) { p.state = 'pray'; p.go = 0; p.until = t + 200; return; }
    // night: home to bed
    if (this.w.night > .55) {
      if (p.state === 'sleep') { p.go = 0; return; } p.site = null;
      if (p.state !== 'home') { p.state = 'home'; p.until = t + 700 + p.id * 37 % 500; }
      const h = p.hut; if (h && !h.gone) { const q = Math.hypot(h.x - p.x, h.z - p.z); if (q < 2.4) { p.state = 'sleep'; return; } const out = Math.hypot(h.dx - p.x, h.dz - p.z); if (out < 1.6 || (q < 4.4 && p.tx === h.x)) this.aim(p, h.x, h.z, p.K.spd); else if (p.tx !== h.x || p.go === 0) this.aim(p, h.dx, h.dz, p.K.spd * 1.2); } else if (p.go === 0) this.roam(p, 6);
      if (t > p.until) { p.state = 'sleep'; p.go = 0; } return;
    }
    if (p.state === 'sleep' || p.state === 'home') { p.state = 'wander'; p.go = 0; p.stuck = 0; }
    // work
    if (p.site) { this.work(p); return; }
    if (p.state === 'gather') {
      if (Math.hypot(p.tx - p.x, p.tz - p.z) < 2.4) { this.harvest(p); p.state = 'wander'; p.go = 0; } else if (t > p.until || p.go === 0) { p.state = 'wander'; p.go = 0; } return;
    }
    const r = Math.random();
    if (r < .06) { const s = this.huts.find(h => !h.done && h.hands < 5 && Math.hypot(h.x - p.x, h.z - p.z) < 60) || this.shrines.find(h => !h.done && h.hands < 6 && Math.hypot(h.x - p.x, h.z - p.z) < 60); if (s) { p.site = s; s.hands++; p.state = 'build'; p.stuck = 0; p.until = t + 900; return; } }
    else if (r < .1) { for (let k = 0; k < 14; k++) { const x = (p.x + (Math.random() - .5) * 30) | 0, z = (p.z + (Math.random() - .5) * 30) | 0, m = this.at(x, (p.y | 0) + (Math.random() * 4 | 0), z); if ((m === A.wood || m === A.golddust || m === A.gold) && !this.built(x, z)) { p.state = 'gather'; this.aim(p, x + .5, z + .5, p.K.spd * 1.1); p.until = t + 500; return; } } }
    else if (r < .108 && this.nextPlant < t && this.fear < .6) { const x = p.x | 0, y = p.y | 0, z = p.z | 0, b = this.at(x, y - 1, z); if ((b === A.dirt || b === A.grass) && this.mat[idx(x, y, z)] === 0 && !this.huts.some(h => Math.hypot(h.x - x, h.z - z) < 8)) { this.w.set(x, y, z, A.seed); this.nextPlant = t + 500; p.state = 'pray'; p.go = 0; p.until = t + 50; return; } }
    else if (r < .111 && this.love > .5 && this.worship > 60) { p.state = 'pray'; p.go = 0; p.until = t + 240; return; }
    this.roam(p, 15);
  }
  face(p, x, z) { const a = Math.atan2(x - p.x, z - p.z); let da = a - p.yaw; da -= Math.round(da / TAU) * TAU; p.yaw += da * .6; }
  built(x, z) { return this.huts.some(h => Math.abs(h.x - x) < 5 && Math.abs(h.z - z) < 5) || this.shrines.some(h => Math.hypot(h.x - x, h.z - z) < (h.r || 5) + 3); } // never pull down our own houses
  harvest(p) {
    const cx = p.tx | 0, cz = p.tz | 0; if (this.built(cx, cz)) return; for (let y = Math.max(1, (p.y | 0) - 1); y < Math.min(H - 1, (p.y | 0) + 5); y++) {
      let m = this.at(cx, y, cz); if (m === A.wood) { while (this.at(cx, y + 1, cz) === A.wood) y++; this.w.set(cx, y, cz, 0); this.wood = Math.min(200, this.wood + 6); return; }
      if (m === A.golddust || m === A.gold) { this.w.set(cx, y, cz, 0); this.love = Math.min(1, this.love + .004); p.cheer = 60; return; }
    }
  }
  work(p) {
    const s = p.site; if (s.done || s.gone || this.t > p.until) { p.site = null; s.hands = Math.max(0, s.hands - 1); p.state = 'wander'; p.go = 0; return; }
    const q = Math.hypot(s.dx - p.x, s.dz - p.z), reach = p.stuck > 5 ? 18 : 6; if (q > reach) { this.aim(p, s.dx, s.dz, p.K.spd * 1.3); return; }
    p.go = 0; this.face(p, s.x, s.z); p.phase += .9; s.work += this.wood > 0 ? .9 : .55; if (this.wood > 0) this.wood -= .15;
    const plan = s.plan; while (s.i < plan.length) {
      const c = plan[s.i], cur = this.at(c[0], c[1], c[2]);
      if (cur === c[3] || (c[3] ? !(OPEN[cur] || SOFT[cur]) : !(SOFT[cur] || cur === A.stone || cur === A.clay))) { s.i++; continue; }
      if (s.work < 1) return; s.work -= c[3] ? 1 : .3; this.w.set(c[0], c[1], c[2], c[3]); s.i++; if (c[3]) this.say('build', c[0], c[1], c[2], .4, null, 14);
    }
    s.done = true; s.hands = 0; this.love = Math.min(1, this.love + .01); p.cheer = 90; this.say('build', s.x, s.y + 5, s.z, 1); if (s.shrine) { this.gain(8); this.miracle = { x: s.x, y: s.y, z: s.z, until: this.t + 240 }; }
  }
  fireballs() {
    for (const s of this.shots) {
      s.x += s.vx; s.y += s.vy; s.z += s.vz; s.vy -= .018; s.t--; const x = s.x | 0, y = s.y | 0, z = s.z | 0; if (!inb(x, y, z) || s.y < 1) { s.t = 0; continue; }
      const m = this.at(x, y, z); let hit = BLOCK[m] || LIQ[m] || m === A.leaves; if (WATER[m]) { s.t = 0; continue; }
      if (!hit) for (const p of this.list) if (p.id !== s.own && !p.dead && Math.abs(p.x - s.x) < 1.1 && Math.abs(p.z - s.z) < 1.1 && s.y > p.y && s.y < p.y + p.h) { hit = 1; break; }
      if (!hit && s.t > 0) continue; s.t = 0;
      for (const p of this.list) if (p.id !== s.own && !p.dead && Math.hypot(p.x - s.x, p.y + 1 - s.y, p.z - s.z) < 3) { this.hit(p, 14, 'fire'); if (!p.dead) this.ignite(p); }
      for (let k = 0; k < 7; k++) { const a = x + (Math.random() * 5 | 0) - 2, b = y + (Math.random() * 4 | 0) - 1, c = z + (Math.random() * 5 | 0) - 2; if (!inb(a, b, c)) continue; const q = this.at(a, b, c); if (q === 0) this.w.set(a, b, c, A.fire); else if (FLAM[q]) this.w.addHeat(a, b, c, 80); }
      this.say('ignite', s.x, s.y, s.z, .6);
    }
    this.shots = this.shots.filter(s => s.t > 0);
  }

  // ---- the village as a whole
  society() {
    const t = this.t, S = this.stats, ppl = this.kinds.villager, n = ppl.length;
    this.love += (.3 - this.love) * .00004; this.fear *= .99965; if (this.w.gravity < 0 && n) this.fear = Math.min(1, this.fear + .0003);
    this.worship += n * (this.love + this.fear * .5) * .00016;
    if (this.threats.length && (t & 15) === 0) this.threats = this.threats.filter(h => h.until > t);
    if (this.miracle && t > this.miracle.until) this.miracle = null;
    if (this.flock) { const f = this.flock; f.a += .012; if ((t & 63) === 0) { if (!this.kinds.bird.length) this.flock = null; else { f.x = clamp(f.x + (Math.random() - .5) * 14, 25, W - 25); f.z = clamp(f.z + (Math.random() - .5) * 14, 25, D - 25); const g = this.w.surfaceY?.(f.x | 0, f.z | 0) ?? 30; f.y += (clamp(g + 24, 30, H - 12) - f.y) * .2; } } }
    if (t % 30 === 7) this.census(ppl);
    if (t % 60 === 11 && n) this.site(ppl);
    if (t % 40 === 23) this.inspect();
    if (t >= this.nextBirth) {
      this.nextBirth = t + 90; const room = this.huts.reduce((a, h) => a + (h.done ? 7 : 0), 14);
      if (n >= 2 && n < MAX_PEOPLE && n < room && this.love > this.fear * .8) {
        const m = pick(ppl), o = this.calm(m.x, m.z) && this.nearest(ppl.filter(q => q !== m && q.s >= 1), m.x, m.z, 12);
        if (m.s >= 1 && o) { const c = this.make('villager', m.x, m.y, m.z); c.s = .5; c.age = 0; c.h = 2; c.hx = m.hx; c.hz = m.hz; c.hut = m.hut; c.c1 = m.c1; c.c3 = o.c3; S.born++; this.say('birth', m.x, m.y + 2, m.z, 1, { kind: 'villager' }); this.nextBirth = t + clamp(9000 / (n * (.25 + this.love)), 220, 1500) | 0; }
      }
    }
    if (t >= this.nextLamb) { this.nextLamb = t + 1300; const k = this.kinds.sheep; if (k.length > 1 && k.length < 22 && this.list.length - n < MAX_OTHER) { const m = pick(k); const c = this.make('sheep', m.x, m.y, m.z); c.hx = m.hx; c.hz = m.hz; this.say('birth', m.x, m.y + 1, m.z, .5, { kind: 'sheep' }, 10); } }
    // gatherings
    if (t % 1500 === 900 && n > 4 && this.worship > 50 && this.love > .35 && !this.service && !this.threats.length && this.w.night < .5) { const s = pick(this.shrines.filter(q => q.done)); const o = s || pick(ppl); this.service = { x: o.x, z: o.z, r: s ? (s.r || 5) + 1 : 4, until: t + 620 }; }
    if (this.service) { if (t > this.service.until) this.service = null; else if (t % 100 === 0) { let k = 0, q = null; for (const p of ppl) if (p.state === 'pray') { k++; q = p; } if (k > 2) { this.say('worship', q.x, q.y + 2, q.z, Math.min(1, k / 20), null, 90); this.gain(k * .03); } } }
    this.prayers(ppl);
    S.people = n; S.sheep = this.kinds.sheep.length; S.wolves = this.kinds.wolf.length; S.birds = this.kinds.bird.length; S.fish = this.kinds.fish.length; S.demons = this.kinds.demon.length; S.golems = this.kinds.golem.length;
    S.huts = this.huts.reduce((a, h) => a + (h.done ? 1 : 0), 0); S.worship = this.worship; S.love = this.love; S.fear = this.fear;
  }
  census(ppl) {
    let c = 0, h = 0; for (const p of ppl) { if (p.cold > 25 || this.heat[idx(p.x | 0, clamp(p.y | 0, 0, H - 1), p.z | 0)] < 42) c++; if (p.hp < 65) h++; }
    this.chill = ppl.length ? c / ppl.length : 0; this.hurt = ppl.length ? h / ppl.length : 0;
    for (const p of ppl) if (!p.hut || p.hut.gone) { p.hut = null; for (const q of this.huts) if (q.done && !q.gone && q.beds < 7 && Math.hypot(q.x - p.x, q.z - p.z) < 50) { p.hut = q; q.beds++; p.hx = q.dx; p.hz = q.dz; break; } }
  }
  inspect() { // compare one building with its plan: repair it, or give it up as rubble
    const all = this.huts.length + this.shrines.length; if (!all) return; const k = (this.t / 40 | 0) % all, shr = k >= this.huts.length, L = shr ? this.shrines : this.huts, s = L[shr ? k - this.huts.length : k];
    if (!s.plan) { let m = 0; for (let y = -2; y < 12; y += 2) for (let q = -9; q <= 9; q += 3) for (let u = -9; u <= 9; u += 3) if (this.at((s.x + q) | 0, (s.y + y) | 0, (s.z + u) | 0) === A.marble) m++; if (this.t - (s.t0 ??= this.t) > 900 && m < 3) L.splice(L.indexOf(s), 1); return; }
    if (!s.done) { if (this.t - s.born > 9000) { s.gone = true; L.splice(L.indexOf(s), 1); } return; }
    let ok = 0, tot = 0; for (const c of s.plan) if (c[3]) { tot++; if (this.at(c[0], c[1], c[2]) === c[3]) ok++; }
    if (ok < tot * .4) { s.gone = true; L.splice(L.indexOf(s), 1); this.say('collapse', s.x, s.y + 2, s.z, .4, null, 60); } else if (ok < tot * .93 && this.calm(s.x, s.z) && this.t > (s.next || 0)) { s.done = false; s.i = 0; s.work = 0; s.hands = 0; s.born = this.t; s.next = this.t + 2400; }
  }
  site(ppl) {
    if (this.fear > .6 && this.love < .3) return; const n = ppl.length;
    const wantShrine = n >= 8 && this.shrines.filter(s => s.shrine).length < (this.worship > 900 ? 3 : this.worship > 300 ? 2 : this.worship > 45 ? 1 : 0);
    const open = this.huts.filter(h => !h.done).length + this.shrines.filter(h => !h.done).length; if (open >= (n > 25 ? 3 : n > 8 ? 2 : 1)) return;
    if (!wantShrine && this.huts.length >= Math.min(15, Math.ceil(n / 5.5))) return;
    for (let k = 0; k < 6; k++) {
      const p = pick(ppl), a = Math.random() * TAU, r = 7 + Math.random() * 20, x = clamp(p.hx + Math.cos(a) * r, 8, W - 9) | 0, z = clamp(p.hz + Math.sin(a) * r, 8, D - 9) | 0;
      if (this.huts.some(h => Math.abs(h.x - x) < 11 && Math.abs(h.z - z) < 11) || this.shrines.some(h => Math.hypot(h.x - x, h.z - z) < (h.r || 5) + 8)) continue;
      if (!this.calm(x, z)) continue;
      const dx = p.hx - x, dz = p.hz - z, dir = Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 0 : 1) : (dz > 0 ? 2 : 3), ux = dir === 0 ? 1 : dir === 1 ? -1 : 0, uz = dir === 2 ? 1 : dir === 3 ? -1 : 0;
      const base = this.ground(x + ux * 4, z + uz * 4, p.y, 8, 12); if (base < 2 || base > H - 14) continue;
      let ok = true; for (let i = -4; i <= 4 && ok; i++) for (let j = -4; j <= 4; j++) { const g = this.ground(x + i, z + j, base, 4, 4); if (g < 0 || Math.abs(g - base) > 2 || !BUILDABLE[this.at(x + i, g - 1, z + j)] || LIQ[this.at(x + i, g, z + j)]) { ok = false; break; } }
      if (!ok) continue;
      const s = { x: x + .5, y: base, z: z + .5, dx: x + .5 + ux * 5, dz: z + .5 + uz * 5, ux, uz, i: 0, work: 0, hands: 0, beds: 0, done: false, gone: false, born: this.t, shrine: wantShrine, r: 5, plan: null };
      s.plan = wantShrine ? this.planShrine(x, base, z) : this.planHut(x, base, z, ux, uz); (wantShrine ? this.shrines : this.huts).push(s); return;
    }
  }
  planHut(x, y, z, ux, uz) {
    const P = [], put = (i, j, k, m) => P.push([x + i, y + j, z + k, m]), roof = Math.random() < .35 + this.worship / 600 ? A.brick : A.leaves;
    for (let i = -3; i <= 3; i++) for (let k = -3; k <= 3; k++) { put(i, -2, k, A.planks); put(i, -1, k, A.planks); }
    for (let j = 0; j < 4; j++) for (let i = -2; i <= 2; i++) for (let k = -2; k <= 2; k++) put(i, j, k, 0);
    for (let j = 0; j < 3; j++) { put(ux * 3, j, uz * 3, 0); put(ux * 4, j, uz * 4, 0); }
    for (let j = 0; j < 4; j++) for (let i = -3; i <= 3; i++) for (let k = -3; k <= 3; k++) {
      if (Math.max(Math.abs(i), Math.abs(k)) !== 3) continue; if (j < 3 && i === ux * 3 && k === uz * 3) continue;
      const side = ux ? i === 0 && Math.abs(k) === 3 : k === 0 && Math.abs(i) === 3; put(i, j, k, side && j === 2 ? A.glass : Math.abs(i) === 3 && Math.abs(k) === 3 ? A.wood : A.planks);
    }
    for (let q = 3; q >= 0; q--) for (let i = -q; i <= q; i++) for (let k = -q; k <= q; k++) if (Math.max(Math.abs(i), Math.abs(k)) === q) put(i, 7 - q, k, roof);
    return P;
  }
  planShrine(x, y, z) {
    const P = [], put = (i, j, k, m) => P.push([x + i, y + j, z + k, m]);
    for (let j = -2; j <= 0; j++) for (let i = -3; i <= 3; i++) for (let k = -3; k <= 3; k++) put(i, j, k, A.marble);
    for (let j = 1; j < 6; j++) for (const i of [-3, 3]) for (const k of [-3, 3]) put(i, j, k, A.marble);
    put(0, 1, 0, A.marble); put(0, 2, 0, A.gold); put(0, 3, 0, A.lightstone);
    for (let i = -3; i <= 3; i++) for (let k = -3; k <= 3; k++) if (Math.max(Math.abs(i), Math.abs(k)) === 3) put(i, 6, k, A.marble);
    for (const i of [-3, 3]) for (const k of [-3, 3]) put(i, 7, k, A.gold);
    return P;
  }
  // ---- prayers
  fireNear() { if (this.cnt('fire') < 25) return false; let k = 0; for (const p of this.kinds.villager) { if (p.burn > 0) return true; if (p.state === 'flee') k++; } return k > 2; }
  warmNear() { const P = this.stats.prayer; if (!P) return false; if (this.chill < .05) return true; const x0 = P.x | 0, y0 = P.y | 0, z0 = P.z | 0; let hot = 0; for (let y = Math.max(0, y0 - 5); y < Math.min(H, y0 + 6); y += 2) for (let z = Math.max(0, z0 - 12); z < Math.min(D, z0 + 13); z += 2) for (let x = Math.max(0, x0 - 12); x < Math.min(W, x0 + 13); x += 2) if (this.heat[idx(x, y, z)] > 100 && ++hot > 2) return true; return false; }
  prayers(ppl) {
    const t = this.t, S = this.stats, c = this.cur;
    if (c) {
      if (!ppl.length) { this.cur = null; S.prayer = null; return; }
      if (c.k === 'sign' && this.sign && t >= this.sign.at) {
        const hurt = S.died > this.sign.died; this.sign = null; if (!hurt) return this.answer();
        this.fear = Math.min(1, this.fear + .06); this.say('answered', S.prayer.x, S.prayer.y, S.prayer.z, .3, { text: 'That was a sign. Next time, a smaller one. Further away.' }); this.gain(3); return this.close();
      }
      if (t % 30 === 19 && t - this.prayT > 45 && c.def.done?.(this, c.base)) return this.answer();
      if (t - this.prayT > PRAYER_OPEN) { this.love = Math.max(0, this.love - .04); this.worship = Math.max(0, this.worship - Math.min(8, this.worship * .03)); this.close(); }
      return;
    }
    if (t < this.nextPrayer) return; if (ppl.length < 3) { this.nextPrayer = t + 120; return; }
    let sum = 0; const w = PRAYERS.map(q => { const v = this.recent.includes(q.k) ? 0 : +q.want(this) || 0; sum += v * v; return v * v; }); if (!sum) { this.recent.shift(); this.nextPrayer = t + 300; return; }
    let r = Math.random() * sum, i = 0; while (i < w.length - 1 && (r -= w[i]) > 0) i++; while (!w[i]) i--;
    this.pray(PRAYERS[i], pick(ppl));
  }
  pray(def, p) {
    const text = pick(def.text); this.cur = { k: def.k, def, base: def.base ? def.base(this) : 0, by: p.id }; this.sign = null; this.prayT = this.t; this.recent.push(def.k); if (this.recent.length > 4) this.recent.shift();
    this.stats.prayer = { text, id: def.k, x: p.x, y: p.y + 3, z: p.z }; this.say('prayer', p.x, p.y + 3, p.z, 1, { text });
  }
  answer() {
    const c = this.cur, P = this.stats.prayer; if (!c || !P) return;
    this.love = Math.min(1, this.love + .12); this.fear = Math.max(0, this.fear - .1); this.gain(28); this.say('answered', P.x, P.y, P.z, 1, { text: c.def.thanks }); this.miracle = { x: P.x, y: P.y, z: P.z, until: this.t + 480 }; this.close();
  }
  close() { this.cur = null; this.sign = null; this.stats.prayer = null; this.nextPrayer = this.t + 2400 + (Math.random() * 1800 | 0); }

  // ---- bodies
  writeBoxes(arr, off) {
    this.arr = arr; this.o = off; const night = this.w.night || 0, t = this.t;
    for (const p of this.list) {
      if (p.dead) continue; if (this.o + BOX * 11 > arr.length) break;
      this.px = p.x; this.py = p.ry; this.pz = p.z; this.cs = Math.cos(p.yaw); this.sn = Math.sin(p.yaw); this.yaw = p.yaw; this.sc = p.s; this.tr = this.tg = this.tb = p.tint;
      if (p.cold > 40) { this.tr *= .6; this.tg *= .8; this.tb *= 1.25; } if (p.burn > 0) { this.tr *= .8; this.tg *= .45; this.tb *= .3; }
      this['draw_' + p.kind](p, night, t);
      if (p.burn > 0) { const f = Math.sin(t * .7 + p.id) * .2, k = p.h / 3; this.tr = this.tg = this.tb = 1; this.b(f, p.h + .1, -f, .7 * k + .2, .9 + f, .7 * k + .2, 1, .5, .1, 3, .85); }
    }
    this.sc = 1; this.tr = this.tg = this.tb = 1; this.yaw = 0; this.cs = 1; this.sn = 0;
    for (const s of this.shots) { if (this.o + BOX * 2 > arr.length) break; this.px = s.x; this.py = s.y; this.pz = s.z; this.b(0, 0, 0, .9, .9, .9, 1, .45, .08, 3.5); this.b(-s.vx * 2, -s.vy * 2, -s.vz * 2, .6, .6, .6, 1, .75, .2, 2.5, .7); }
    if (night > .4) for (const h of this.huts) { if (!h.done || this.o + BOX > arr.length) continue; const f = 1.5 + Math.sin(t * .11 + h.x) * .3; this.px = h.x; this.py = h.y; this.pz = h.z; this.b(0, 2.6, 0, 1, .7, 1, 1, .72, .3, f); } // lamp inside, seen through door and windows
    this.arr = null; return this.o;
  }
  b(ox, oy, oz, sx, sy, sz, r, g, b, e = 0, a = 1) {
    const A = this.arr, o = this.o, s = this.sc; ox *= s; oz *= s;
    A[o] = this.px + ox * this.cs + oz * this.sn; A[o + 1] = this.py + oy * s; A[o + 2] = this.pz - ox * this.sn + oz * this.cs; A[o + 3] = sx * s; A[o + 4] = sy * s; A[o + 5] = sz * s; A[o + 6] = this.yaw;
    A[o + 7] = Math.min(1, r * this.tr); A[o + 8] = Math.min(1, g * this.tg); A[o + 9] = Math.min(1, b * this.tb); A[o + 10] = e; A[o + 11] = a; this.o = o + BOX;
  }
  draw_villager(p, night, t) {
    const [r, g, b] = p.c2, [sr, sg, sb] = p.c1, [hr, hg, hb] = p.c3, lr = r * .45, lg = g * .4, lb = b * .4;
    if (p.state === 'sleep' && !p.held && p.ground) { const br = Math.sin(t * .04 + p.id) * .03; this.b(0, .35, -.2, .95, .55 + br, 1.3, r, g, b); this.b(0, .25, -1.2, .7, .4, .8, lr, lg, lb); this.b(0, .4, .8, .62, .6, .62, sr, sg, sb); this.b(0, .45, 1.1, .68, .62, .22, hr, hg, hb); return; }
    if (p.state === 'pray' && !p.held && p.ground) {
      const w = (Math.sin(t * .05 + p.id) + 1) * .5, f = w * .45, d = w * .4; this.b(0, .2, -.25, .8, .4, 1.1, lr, lg, lb); this.b(0, .95 - d * .3, f * .4, .92, 1.1, .6, r, g, b); this.b(0, 1.8 - d, f, .62, .62, .62, sr, sg, sb); this.b(0, 2.15 - d, f - .04, .68, .22, .68, hr, hg, hb); this.b(-.14, 1.3 - d * .8, .5 + f * .6, .22, .7, .24, sr, sg, sb); this.b(.14, 1.3 - d * .8, .5 + f * .6, .22, .7, .24, sr, sg, sb); return;
    }
    const air = p.held > 0 || (!p.ground && !p.wet), up = p.cheer > 0 || air, hop = p.cheer > 0 && p.ground ? Math.abs(Math.sin(t * .2 + p.id)) * .45 : 0, sw = air ? Math.sin(t * .5 + p.id) * .3 : p.moved > 0 ? Math.sin(p.phase * 1.6) * .38 : 0, wave = up ? Math.sin(t * .35 + p.id) * .16 : 0;
    this.b(-.23, .45 + hop + Math.max(0, sw) * .3, sw, .36, .9, .38, lr, lg, lb); this.b(.23, .45 + hop + Math.max(0, -sw) * .3, -sw, .36, .9, .38, lr, lg, lb);
    this.b(0, 1.42 + hop, 0, .95, 1.12, .6, r, g, b); this.b(0, 2.28 + hop, .03, .62, .62, .62, sr, sg, sb); this.b(0, 2.62 + hop, -.05, .7, .24, .7, hr, hg, hb);
    const torch = night > .45 && !air, work = p.state === 'build' && !p.go ? Math.sin(p.phase) * .4 : 0;
    if (up) { this.b(-.6 - wave, 2.35 + hop, 0, .24, .95, .26, sr, sg, sb); this.b(.6 + wave, 2.35 + hop, 0, .24, .95, .26, sr, sg, sb); }
    else { this.b(-.6, 1.5, -sw * .8, .24, .9, .26, r * .85, g * .85, b * .85); if (torch) this.b(.6, 1.65, .4, .24, .28, .85, sr, sg, sb); else this.b(.6, 1.5 + Math.max(0, work), sw * .8 + Math.abs(work), .24, .9, .26, r * .85, g * .85, b * .85); }
    if (torch) { const ty = up ? 3.1 + hop : 2.1, tz = up ? 0 : .8, f = Math.sin(t * .6 + p.id) * .06; this.b(.6 + (up ? wave : 0), ty, tz, .14, .9, .14, .35, .22, .12); this.b(.6 + (up ? wave : 0), ty + .6, tz, .34 + f, .45 + f, .34 + f, 1, .65, .2, 3); }
  }
  draw_sheep(p) {
    const s = p.moved > 0 || p.held ? Math.sin(p.phase * 2) * .2 : 0; this.b(-.3, .3, .45 + s, .22, .6, .22, .2, .18, .18); this.b(.3, .3, .45 - s, .22, .6, .22, .2, .18, .18); this.b(-.3, .3, -.45 - s, .22, .6, .22, .2, .18, .18); this.b(.3, .3, -.45 + s, .22, .6, .22, .2, .18, .18);
    this.b(0, 1.02, 0, 1.15, .95, 1.6, .95, .94, .9); this.b(0, 1.5, -.05, .85, .22, 1.2, 1, .99, .95); const eat = !p.moved && Math.sin(this.t * .01 + p.id) > .3 ? -.55 : 0; this.b(0, 1.25 + eat, 1.02, .5, .55, .55, .22, .2, .2); this.b(0, 1.55 + eat, .92, .56, .22, .4, .95, .94, .9);
  }
  draw_wolf(p) {
    const s = p.moved > 0 || p.held ? Math.sin(p.phase * 1.5) * .35 : 0; this.b(-.24, .35, .6 + s, .2, .7, .22, .3, .31, .35); this.b(.24, .35, .6 - s, .2, .7, .22, .3, .31, .35); this.b(-.24, .35, -.6 - s, .2, .7, .22, .3, .31, .35); this.b(.24, .35, -.6 + s, .2, .7, .22, .3, .31, .35);
    this.b(0, .92, 0, .72, .62, 1.8, .42, .43, .48); this.b(0, 1.2, 1.1, .58, .56, .6, .48, .49, .54); this.b(0, 1.08, 1.52, .28, .26, .42, .25, .25, .28); this.b(0, 1.56, 1.0, .5, .2, .14, .28, .28, .32); this.b(0, 1.1, -1.2, .2, .22, .8, .34, .35, .4);
    this.b(0, 1.28, 1.41, .36, .08, .04, 1, .8, .2, 1.5);
  }
  draw_bird(p) { const f = Math.sin(p.phase), c = p.id % 3 ? 1 : .35; this.b(0, .3, 0, .36, .34, .9, .92 * c, .92 * c, .95 * c); this.b(0, .42, .55, .28, .28, .28, .95 * c, .95 * c, .95 * c); this.b(0, .4, .78, .1, .1, .22, 1, .65, .15); this.b(-.6, .4 + f * .3, 0, .9 - Math.abs(f) * .2, .1, .5, .75 * c, .78 * c, .85 * c); this.b(.6, .4 + f * .3, 0, .9 - Math.abs(f) * .2, .1, .5, .75 * c, .78 * c, .85 * c); }
  draw_fish(p) { const f = Math.sin(p.phase * 2) * .16, c = TUNIC[p.id % 8], y = p.wet ? .3 : .25 + Math.abs(f); this.b(0, y, 0, .3, .5, .95, .5 + c[0] * .5, .4 + c[1] * .5, .2 + c[2] * .5); this.b(f, y, -.65, .1, .55, .4, c[0], c[1], c[2]); this.b(0, y + .32, .05, .08, .24, .4, c[0], c[1], c[2]); }
  draw_demon(p, night, t) {
    const s = p.moved > 0 || p.held ? Math.sin(p.phase * 1.3) * .5 : 0, up = p.cheer > 0 ? 1.1 : 0; if (p.cheer > 0) p.cheer--;
    this.b(-.36, .7, s, .5, 1.4, .55, .32, .04, .05); this.b(.36, .7, -s, .5, 1.4, .55, .32, .04, .05); this.b(0, 2.2, 0, 1.6, 1.7, .95, .72, .08, .06, .15); this.b(0, 3.5, .1, .95, .9, .85, .82, .12, .08, .15); this.b(-.5, 4.15, .1, .2, .75, .22, .95, .88, .7); this.b(.5, 4.15, .1, .2, .75, .22, .95, .88, .7); this.b(0, 3.6, .54, .66, .16, .06, 1, .85, .15, 3.5);
    this.b(-1.02, 2.1, -s * .6, .4, 1.6, .45, .6, .06, .05); this.b(1.02, 2.1 + up, s * .6 + up * .4, .4, 1.6, .45, .6, .06, .05);
  }
  draw_golem(p, night, t) {
    const s = p.moved > 0 || p.held ? Math.sin(p.phase * 1.1) * .5 : 0, up = p.cheer > 0 ? 1.3 : 0; if (p.cheer > 0) p.cheer--;
    this.b(-.65, .8, s, .95, 1.6, 1, .4, .4, .43); this.b(.65, .8, -s, .95, 1.6, 1, .4, .4, .43); this.b(0, 2.75, 0, 2.6, 2.3, 1.6, .54, .54, .57); this.b(0, 3.95, -.05, 2.3, .2, 1.4, .32, .5, .24); this.b(0, 4.4, .25, 1.15, .95, 1.05, .6, .6, .63); this.b(0, 4.45, .8, .75, .18, .06, .35, .9, 1, 3); this.b(0, 2.9, .82, .5, .5, .06, .35, .9, 1, 1.6);
    this.b(-1.75, 2.3 + up, s * -.6 + up * .5, .85, 2.7, .95, .47, .47, .5); this.b(1.75, 2.3 + up, s * .6 + up * .5, .85, 2.7, .95, .47, .47, .5);
  }
}
