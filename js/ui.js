// The interface: everything in the DOM except the canvas. Talks to the world only through `game`.
import { MATS, MID, REACTIONS, CATS } from './materials.js';
import { POWERS, POWER_GROUPS, WORLDS, RANKS } from './catalog.js';

// ---------------------------------------------------------------- icons
const C = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
// id: [stroked path, filled path]
export const ICONS = {
  hand: ['M8 13V6.4a1.5 1.5 0 0 1 3 0V11V4.4a1.5 1.5 0 0 1 3 0V11V5.6a1.5 1.5 0 0 1 3 0V12V8.6a1.4 1.4 0 0 1 2.8 0V14c0 4.4-2.6 7-6.3 7-3 0-4.8-1.4-6.2-3.8L4 12.6a1.5 1.5 0 0 1 2.5-1.5L8 13'],
  push: ['M3 8h10.5A2.8 2.8 0 1 0 10.700 5.200M3 12h15a2.800 2.800 0 1 1-2.800 2.800M3 16h6.500A2.500 2.500 0 1 1 7 18.500'],
  raise: ['M2 21l6-8.500 3 4 3-4 8 8.500zM14 9V2M11 5l3-3 3 3'],
  lower: ['M2 10h4l6 10 6-10h4M12 2v9M9 8l3 3 3-3'],
  midas: ['M9.500 21v-3.500L6 13.600a1.500 1.500 0 0 1 2.200-2L10 13V4.500a1.500 1.500 0 0 1 3 0V10.500l4.200 1c1.400.4 2 1.300 2 2.700L18 21M17.500 2.500v5M15 5h5M5 4v3M3.500 5.500h3'],
  lightning: ['M13.500 2L5 13.500h6L9.500 22 19 9.500h-6.500z'],
  meteor: [C(8.500, 15.500, 5) + 'M10.500 8.500L17 2M13.700 11.200L22 3M16 14.500L21 9.500', C(7, 14.500, 1.100) + C(10, 17, .9)],
  meteorshower: [C(5, 12, 2.500) + C(12.500, 18.500, 2.500) + C(17.500, 9.500, 2) + 'M7.500 9.500L14 3M15 16l6-6M19.500 7.500L22 5'],
  firebreath: ['M9.500 2L7.500 15M14.500 2l2 13M12 2v11M3 21h4l1.500-3.500L10.300 21l1.700-5 1.700 5 1.800-3.500L17 21h4'],
  nuke: ['M6 12.500a4 4 0 0 1-.4-7.900 6.800 6.800 0 0 1 12.800 0 4 4 0 0 1-.4 7.900zM10 12.500c0 4-1 6.500-4 8.500h12c-3-2-4-4.500-4-8.500M7.500 16.500h9'],
  blackhole: ['M8 15.200C4 17.300 1.700 17.200 2 15.500c.4-2 4.600-5.500 9.600-7.900S21.700 5 22 6.500c.4 1.700-2.600 4.700-6.500 7', C(12, 11.500, 4.600)],
  tornado: ['M3 4h18M5 8h14M8.500 12h9M10 16h5.500M11 20h2'],
  earthquake: ['M2 9h8L7.500 12.500l4 2L9 21M22 9h-7l-2 3.500 4 2L15 21M4 5V2.500M8.500 5.500v-2M20 5V2.500M15.500 5.500v-2'],
  volcano: ['M2 21.500l7-11h6l7 11zM9 10.500c1.200 3.500 2 .5 3 3.500 1 2.500 1.800-1 3-3.500M12 7.500V2.500M8 7L6 3.500M16 7l2-3.500'],
  tsunami: ['M2 21C2.500 11 7 4 14 4c4.500 0 7.500 3 7.500 6-2-2.500-7-2.300-7 1.800 0 4.200 3 6.200 7.500 6.200M7 21c0-3 .8-5.500 2.500-7.500M11 21h11'],
  blizzard: ['M12 2v20M3.300 7l17.400 10M20.700 7L3.300 17M9.500 3.700L12 6.200l2.500-2.500M9.500 20.300l2.500-2.500 2.500 2.500M3.300 10.500l3.500-1-1-3.500M20.700 13.500l-3.500 1 1 3.500M20.700 10.500l-3.500-1 1-3.500M3.300 13.500l3.500 1-1 3.500'],
  plague: ['M12 3a8 8 0 0 0-8 8c0 3 1.300 4.600 3 5.500V21h10v-4.500c1.700-.9 3-2.500 3-5.500a8 8 0 0 0-8-8zM10.300 21v-2.500M13.700 21v-2.500', C(9, 11.500, 1.800) + C(15, 11.500, 1.800)],
  rain: ['M7 14a4 4 0 0 1-.5-8A6 6 0 0 1 18 7a3.600 3.600 0 0 1-.5 7zM8 17.500L7 21M12.500 17.500l-1 3.500M17 17.500L16 21'],
  bloom: ['M12 8C9 7 8.500 2 12 2s3 5 0 6c2-2.500 7-1.500 6 1.700S13 11 12 8c1 3-2.800 5-5 1.700S9.500 5.500 12 8M12 11v11M12 19c-4 0-6-1.500-6.500-4.500C9 14.500 11.500 16 12 19c.5-2.500 2.500-4 6-4-.5 2.700-2.500 4-6 4'],
  heal: ['M12 21C6 17 3 13.500 3 9.500a4.600 4.600 0 0 1 9-1.500 4.600 4.600 0 0 1 9 1.500c0 4-3 7.500-9 11.500zM12 10.500v6M9 13.500h6'],
  parting: ['M2 4c6 0 7.500 6 7.500 17H2M22 4c-6 0-7.500 6-7.500 17H22M2 11c2.500 0 3.700 3 3.700 7M22 11c-2.500 0-3.700 3-3.700 7M12 21v-3M12 14.500v-2M12 9V7.500'],
  temple: ['M3 9l9-6 9 6zM5.500 9v9M9.800 9v9M14.200 9v9M18.500 9v9M4 18h16M2.500 21h19'],
  manna: ['M5 21v-6.500a3.500 3.500 0 0 1 1-6.800C7.500 7 16.500 7 18 7.700a3.500 3.500 0 0 1 1 6.800V21zM9 11l1.500 3.500M13 11l1.500 3.500M7 4.500V3M12 4V2M17 4.500V3'],
  villager: [C(12, 5, 2.700) + 'M4.500 6.500L12 11l7.500-4.500M12 11v5M12 16l-4 6M12 16l4 6'],
  sheep: ['M14.500 16.500H7a3.600 3.600 0 0 1-1.800-6.700A3.600 3.600 0 0 1 9.500 6a3.600 3.600 0 0 1 6 1.200M8 16.500V21M13.500 16.500V21M15.300 8.200c2 .2 4.500.8 6.200 2-.5 3.800-2 6-4 6s-3-3.500-2.200-8z', C(18.200, 11.500, .9)],
  wolf: ['M4 2.500L8.500 7h7L20 2.500V12l-4.500 4.500L12 21.500 8.500 16.500 4 12zM8 10.500l2.500 1.500M16 10.500L13.500 12', 'M10.300 17h3.400L12 19.800z'],
  bird: ['M2 15c4-4 7.500-3 10 2 2.500-5 6-6 10-2M3 6.500C5.200 4.300 7 5 8.300 7.700 9.500 5 11.300 4.300 13.500 6.500M15.500 9c1.500-1.500 2.500-1 3.300.8.7-1.800 1.700-2.300 3.200-.8'],
  fish: ['M2 12c3.500-6 11-7 15.500-1.500L22 6.500v11l-4.500-4C13 19 5.500 18 2 12zM11.500 8.500c1.300 2.200 1.300 4.800 0 7', C(6.800, 11.300, 1.100)],
  demon: ['M7 8C3.500 7.500 2.500 4.500 3.500 2c1.500 3 3.500 3.500 6 3.500h5c2.500 0 4.500-.5 6-3.500 1 2.500 0 5.500-3.500 6v5c0 4-2.500 7.500-5 9-2.500-1.500-5-5-5-9zM9.500 17c1.500 1.500 3.500 1.500 5 0', 'M8.700 10.500l3 2.200-2.700.8zM15.300 10.500l-3 2.200 2.700.8z'],
  golem: ['M8.500 2.500h7v5.500h-7zM5 8h14v7.500H5zM5 9H2v9h2.500M19 9h3v9h-2.500M6.500 15.500V21.500h4v-6M13.500 15.500v6h4v-6', 'M10 4.500h1.500v1.500H10zM12.700 4.500h1.500v1.500h-1.500z'],
  timestop: ['M6 2.500h12M6 21.500h12M7.500 2.500c0 6 4.500 6.500 4.500 9.500s-4.500 3.500-4.500 9.500M16.500 2.500c0 6-4.500 6.500-4.500 9.500s4.500 3.500 4.500 9.500', 'M9 21c.3-2.500 1.800-3.500 3-3.500s2.700 1 3 3.500zM9.300 7h5.400L12 10.500z'],
  gravity: ['M8 21V3.500M4 7.500l4-4 4 4M16 3v17.500M12 16.500l4 4 4-4'],
  daynight: [C(12, 12, 5) + 'M12 2v2M12 20v2M2 12h2M4.900 4.900l1.500 1.500M4.900 19.100l1.500-1.500', 'M12 7a5 5 0 0 1 0 10z' + C(19.500, 7, .9) + C(20.500, 15, .9)],
  rewind: ['M3.500 3.500V9.500h6M4 9.300a8.700 8.700 0 1 1-.6 4.700M12 8v4.500l3 2'],
  // interface
  pause: ['M8 5v14M16 5v14'], play: ['', 'M7 4l13 8-13 8z'], step: ['M18.500 5v14', 'M5 5l10 7-10 7z'],
  worlds: [C(12, 12, 9) + 'M3 12h18M12 3c-5.500 5.500-5.500 12.500 0 18M12 3c5.500 5.500 5.500 12.500 0 18'],
  settings: ['M3 7h9M18 7h3M3 17h3M12 17h9' + C(15, 7, 2.600) + C(9, 17, 2.600)],
  help: ['M8 8.500a4 4 0 1 1 6 3.500c-1.400.8-2 1.600-2 3.200', C(12, 19.500, 1.200)],
  close: ['M5.500 5.500l13 13M18.500 5.500l-13 13'], search: [C(10.500, 10.500, 6.500) + 'M15.500 15.500L21 21'],
  eye: ['M2 12c4-7 16-7 20 0-4 7-16 7-20 0z' + C(12, 12, 3)], home: ['M3 11.500L12 4l9 7.500M5.500 9.500V20h13V9.500M10 20v-6h4v6'],
  more: [C(12, 12, 8.500) + 'M12 12l4-4.500M12 3.500v2M12 18.500v2M3.500 12h2M18.500 12h2'],
  sphere: [C(12, 12, 8) + 'M4 12c3 3.500 13 3.500 16 0'], cube: ['M12 3l8 4.500v9L12 21l-8-4.500v-9zM4 7.500l8 4.500 8-4.500M12 12v9'],
  disc: ['M3 10c0-5 18-5 18 0s-18 5-18 0zM3 10v4c0 5 18 5 18 0v-4'],
};
const icon = k => { const [s, f] = ICONS[k]; return `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${s ? `<path d="${s}"/>` : ''}${f ? `<path class="f" d="${f}"/>` : ''}</svg>`; };

// ---------------------------------------------------------------- material swatches
// A 3x3x3 block of voxels, shaped by phase: solids fill it, powders heap, liquids lie flat, gases drift, fire climbs.
const FORM = {
  solid: () => 1, liquid: (x, y) => y < 2, powder: (x, y, z) => y < [[1, 2, 1], [2, 3, 2], [1, 2, 1]][x][z],
  gas: (x, y, z) => '020 111 201 022 100 212'.includes(`${x}${y}${z}`), fire: (x, y, z) => y < [[1, 2, 1], [1, 3, 2], [2, 1, 1]][x][z],
};
const swatches = new Map();
export function swatch(m, size = 40) {
  if (swatches.has(m.id)) return swatches.get(m.id);
  const has = FORM[m.p] || FORM.solid, on = (x, y, z) => x >= 0 && y >= 0 && z >= 0 && x < 3 && y < 3 && z < 3 && has(x, y, z);
  const ux = 5.6, uy = 3.2, uh = 6, P = (x, y, z) => `${(20 + (x - z) * ux).toFixed(1)} ${(20.2 + (x + z) * uy - y * uh).toFixed(1)}`;
  const see = m.a < 1 && m.p !== 'solid' || m.a < .7, op = see ? Math.min(.92, .42 + m.a * .6) : 1, lum = Math.max(...m.col, ...m.col2), lift = lum < 90 ? m.p === 'gas' || m.p === 'fire' ? 74 : 26 : 0;
  const glow = Math.min(1, m.e / 2), shade = (c, k) => `rgb(${c.map(v => Math.min(255, Math.round((v + lift) * (k + (1 - k) * glow * .75)))).join()})`;
  let s = '', id = 'g' + m.id;
  if (m.e >= .4) s += `<defs><radialGradient id="${id}"><stop offset="0" stop-color="${shade(m.col, 1)}" stop-opacity="${(.35 + glow * .5).toFixed(2)}"/><stop offset="1" stop-color="${shade(m.col, 1)}" stop-opacity="0"/></radialGradient></defs><circle cx="20" cy="21" r="${20 + glow * 6}" fill="url(#${id})"/>`;
  const face = (pts, c, k) => { s += `<path d="M${pts.join('L')}z" fill="${shade(c, k)}" fill-opacity="${op.toFixed(2)}"/>`; };
  for (let y = 0; y < 3; y++) for (let z = 0; z < 3; z++) for (let x = 0; x < 3; x++) {
    if (!on(x, y, z)) continue;
    const h = Math.abs(Math.sin(x * 12.9 + y * 78.2 + z * 37.7 + m.id * 3.1) * 437.5) % 1, c = m.col.map((v, i) => v + (m.col2[i] - v) * (h > .5 ? .95 : h * .5));
    if (!on(x, y + 1, z)) face([P(x, y + 1, z), P(x + 1, y + 1, z), P(x + 1, y + 1, z + 1), P(x, y + 1, z + 1)], c, 1.08);
    if (!on(x, y, z + 1)) face([P(x, y, z + 1), P(x + 1, y, z + 1), P(x + 1, y + 1, z + 1), P(x, y + 1, z + 1)], c, .8);
    if (!on(x + 1, y, z)) face([P(x + 1, y, z), P(x + 1, y, z + 1), P(x + 1, y + 1, z + 1), P(x + 1, y + 1, z)], c, .58);
  }
  if (see || lum < 90) { // edge light, so that glass and very dark matter read against the night
    const H = m.p === 'liquid' ? 2 : 3;
    if (m.p === 'solid' || m.p === 'liquid') s += `<path d="M${P(0, H, 3)}L${P(3, H, 3)}L${P(3, H, 0)}M${P(3, H, 3)}L${P(3, 0, 3)}M${P(0, H, 3)}L${P(0, H, 0)}L${P(3, H, 0)}" fill="none" stroke="#efe4cc" stroke-opacity="${see ? .7 : .4}" stroke-width=".8"/>`;
  }
  s = `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">${s}</svg>`;
  swatches.set(m.id, s); return s;
}

// ---------------------------------------------------------------- what matter does, in words
const TEMP = [[0, -196], [38, 0], [60, 20], [96, 100], [240, 1200], [255, 2000]];
export function celsius(h) {
  let i = 1; while (i < TEMP.length - 1 && h > TEMP[i][0]) i++;
  const [a, b] = [TEMP[i - 1], TEMP[i]], t = b[1] + (a[1] - b[1]) * (b[0] - h) / (b[0] - a[0]);
  return Math.abs(t) >= 200 ? Math.round(t / 10) * 10 : Math.round(t);
}
const deg = h => `${celsius(h)} °C`.replace('-', '\u2212');
const low = k => { const n = MATS[MID[k]].n; return n === 'TNT' ? n : n.toLowerCase(); };
export function lore(m) {
  const out = [], to = k => MATS[MID[k]];
  if (m.hi) { const t = to(m.hi[1]); out.push(`${m.p === 'liquid' && t.p === 'gas' ? 'Boils to' : m.k === 'mud' ? 'Dries to' : m.k === 'clay' ? 'Bakes to' : t.p === 'liquid' ? 'Melts to' : 'Turns to'} ${low(m.hi[1])} at ${deg(m.hi[0])}.`); }
  if (m.lo) out.push(`${m.p === 'gas' ? 'Condenses to' : m.p === 'liquid' && m.tag === 'hot' ? 'Sets as' : 'Freezes to'} ${low(m.lo[1])} below ${deg(m.lo[0])}.`);
  if (m.flam) out.push(m.tag === 'explosive' ? `Explodes at ${deg(m.ign)}.` : `Burns from ${deg(m.ign)}${m.ash !== 'air' ? `, leaving ${low(m.ash)}` : ''}.`);
  if (m.keepHeat) out.push(`Always ${deg(m.h0)}.`);
  if (m.emits) out.push(`Pours out ${low(m.emits)} for ever.`);
  if (m.tag === 'conductive') out.push('Conducts lightning.');
  const seen = new Map();
  for (const [a, b, ra, rb, p, x] of REACTIONS) {
    if (!p || (ra === '=' && rb === '=') || (a !== m.k && b !== m.k)) continue;
    const o = a === m.k ? b : a, res = [ra, rb].filter(r => r !== '=' && r !== 'air' && r !== m.k && r !== o);
    if (!seen.has(o) || seen.get(o).p < p) seen.set(o, { p, o, res, boom: x?.boom, w: p + res.length * .3 + (x?.ev ? .3 : 0) });
  }
  const all = [...seen.values()].sort((a, b) => b.w - a.w), boom = all.filter(r => r.boom), rs = all.filter(r => !r.boom);
  if (boom.length) out.push(`Explodes on touching ${boom.map(r => low(r.o)).join(', ').replace(/, ([^,]*)$/, ' or $1')}.`);
  const made = rs.filter(r => r.res.length).slice(0, 2), rest = rs.filter(r => !made.includes(r));
  for (const r of made) out.push(`With ${low(r.o)}, makes ${r.res.map(low).join(' and ')}.`);
  if (rest.length) out.push(`${made.length ? 'Also reacts' : 'Reacts'} with ${rest.slice(0, 4).map(r => low(r.o)).join(', ')}${rest.length > 4 ? ' and more' : ''}.`);
  return out.join(' ');
}

// ---------------------------------------------------------------- lists
const POW = Object.fromEntries(POWERS.map(p => [p.id, p]));
const MODES = [['place', 'Place'], ['pour', 'Pour'], ['erase', 'Erase'], ['replace', 'Replace'], ['heat', 'Heat'], ['cool', 'Cool']];
const TABS = [...CATS.map(n => ({ n, fam: 'mat' })), ...POWER_GROUPS.map(n => ({ n, fam: 'power' }))];
const itemsOf = t => t.fam === 'mat' ? MATS.filter(m => m.c === t.n).map(m => ({ m })) : POWERS.filter(p => p.g === t.n).map(p => ({ p }));
const KEYS = [['1 to 9', 'choose from the open tab'], ['Tab', 'next tab, with Shift the last one'], ['/', 'search everything'], ['[ and ]', 'brush size, also \u2212 and +'], ['X', 'erase, and back'], ['Space', 'stop and start time'], ['.', 'one step'], ['Z', 'rewind'], ['F', 'flip gravity'], ['G', 'day or night'], ['W A S D, Q E', 'fly, sink and rise'], ['Arrows', 'turn the view'], ['R', 'return the view'], ['H', 'hide the interface'], ['Esc', 'close'], ['?', 'this page']];
const MOUSE = [['Left drag', 'use the tool'], ['Right drag', 'orbit'], ['Middle drag', 'pan, or Shift and right drag'], ['Wheel', 'zoom'], ['Ctrl + wheel', 'brush size']];
const TOUCH = [['One finger', 'use the tool'], ['Two fingers', 'orbit, pinch to zoom']];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const ring = (r, n, long = 5) => { let d = ''; for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2, l = i % long ? 5 : 12, c = Math.cos(a), s = Math.sin(a); d += `M${(200 + c * r).toFixed(1)} ${(200 + s * r).toFixed(1)}L${(200 + c * (r - l)).toFixed(1)} ${(200 + s * (r - l)).toFixed(1)}`; } return `<svg viewBox="0 0 400 400" aria-hidden="true"><g class="ring"><circle cx="200" cy="200" r="${r}"/><path d="${d}"/><circle cx="200" cy="200" r="${r - 18}" stroke-opacity=".45"/><circle cx="200" cy="${200 - r * .16}" r="${r * .74}" stroke-opacity=".3"/><path d="M200 ${200 - r - 8}V${200 - r + 26}" stroke="#ff7426" stroke-width="3"/></g></svg>`; };

const QUIPS = { // event type -> line, each once per world
  nuke: 'That will be hard to explain in scripture.', blackhole: 'You have given the world a hole. It is hungry.', tsunami: 'The sea would like a word.',
  eruption: 'The mountain agrees with you, loudly.', demon: 'Something with horns has moved in.', golem: 'The rocks are on your side now.',
  collapse: 'Gravity has filed its objection.', firework: 'Celebration. Of what, nobody asked.', impact: 'The sky dropped something.',
};

// ---------------------------------------------------------------- UI
export class UI {
  constructor(game) {
    this.game = game; this.stats = {}; this.tab = 8; this.query = null; this.began = false; this.text = new Map(); this.toasts = []; this.toastAt = -1e9; this.prev = null; this.shown = [];
    this.lastTab = { mat: 0, power: 8 };
    this.touch = !!globalThis.matchMedia?.('(hover: none)').matches;
    this.build(); this.restore(); this.bind(); this.newWorld(); this.showTool(); this.sync();
    this.timer = setInterval(() => this.tick(), 200);
  }

  build() {
    const r = this.root = document.createElement('div'); r.id = 'ui'; r.className = 'closed';
    const ib = (act, ic, label, cls = '') => `<button type="button" class="ib ${cls}" data-act="${act}" aria-label="${label}" title="${label}">${icon(ic)}</button>`;
    const fam = (f, name) => `<div class="fam" data-fam="${f}"><button type="button" data-act="fam" data-v="${f}">${name}</button><div class="tabs" role="tablist" aria-label="${name}">${TABS.map((t, i) => t.fam === f ? `<button type="button" role="tab" data-act="tab" data-v="${i}">${t.n}</button>` : '').join('')}</div></div>`;
    r.innerHTML = `
<div class="sky-scrim"></div>
<section class="standing" aria-label="Your standing"><h1>Godbox</h1><div class="rank" data-r="rank"></div><div class="limbline" data-r="rankbar" role="progressbar" aria-label="Worship towards the next rank" aria-valuemin="0" aria-valuemax="100"><i data-r="rankfill"></i></div>
<div class="census" data-r="census"></div><div class="temper" data-r="temper" role="img"><span>Love</span><span class="beam"><i data-r="needle"></i></span><span>Fear</span></div></section>
<nav class="helm" aria-label="Time and sky">${ib('rewind', 'rewind', 'Rewind the last act (Z)')}${ib('pause', 'pause', 'Stop time (Space)', 'b-pause')}
<div class="more" data-r="more">${ib('step', 'step', 'One step (.)')}<div class="seg" role="group" aria-label="Speed">${[[.25, '¼×', 'Quarter speed'], [1, '1×', 'Normal speed'], [3, '3×', 'Triple speed']].map(([v, t, l]) => `<button type="button" data-act="speed" data-v="${v}" aria-label="${l}">${t}</button>`).join('')}</div>${ib('gravity', 'gravity', 'Flip gravity (F)')}
<label class="dial" title="Day and night (G)"><svg viewBox="0 0 104 44" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><path d="M10 38A46 46 0 0 1 94 38M10 38H94" fill="none" stroke="#efe4cc" stroke-opacity=".55"/><path data-r="ticks" fill="none" stroke="#efe4cc" stroke-opacity=".55"/><g data-r="orb"></g></svg><input type="range" min="0" max="1" step="0.01" data-in="night" aria-label="Day to night"></label></div>
${ib('more', 'more', 'Time and sky', 'b-more')}${ib('worlds', 'worlds', 'Worlds')}${ib('settings', 'settings', 'Settings')}${ib('help', 'help', 'Controls (?)', 'b-help')}</nav>
<div class="panel" data-r="panel" role="dialog" hidden></div>
<div data-r="voice" aria-live="polite"></div>
<div class="prayer" data-r="prayer" role="status" hidden></div>
<div class="reading" data-r="reading"></div>
<section class="dock" aria-label="Materials and powers"><svg class="edge" data-r="edge" aria-hidden="true"></svg>
<div class="tool" data-r="tool"><button type="button" class="what" data-act="reveal" data-r="what" title="Show in the dock"></button>
<div class="seg modes" role="group" aria-label="Brush mode">${MODES.map(([v, t]) => `<button type="button" data-act="mode" data-v="${v}">${t}</button>`).join('')}</div>
<div class="knobs"><label class="knob" data-r="kSize">Size<input type="range" min="1" max="14" step="1" data-in="r" aria-label="Brush size"><output data-r="oSize"></output></label>
<div class="seg shapes" data-r="kShape" role="group" aria-label="Brush shape">${['sphere', 'cube', 'disc'].map(v => `<button type="button" data-act="shape" data-v="${v}" aria-label="${v}" title="${v[0].toUpperCase() + v.slice(1)}">${icon(v)}</button>`).join('')}</div>
<label class="knob" data-r="kDens">Density<input type="range" min="0.05" max="1" step="0.05" data-in="density" aria-label="Density"></label>
<label class="knob" data-r="kStr">Strength<input type="range" min="0.2" max="3" step="0.1" data-in="strength" aria-label="Strength"><output data-r="oStr"></output></label></div></div>
<div class="shelf" data-r="shelf">${fam('mat', 'Matter')}${fam('power', 'Powers')}<label class="find">${icon('search')}<input type="search" data-r="q" placeholder="Search" aria-label="Search materials and powers" autocomplete="off" spellcheck="false" enterkeyhint="search"></label>${ib('find', 'search', 'Search', 'b-find')}</div>
<div class="items" data-r="items" role="group" aria-label="Choose"></div></section>
<div class="tip" data-r="tip" role="tooltip" id="tip" hidden></div>
${ib('photo', 'eye', 'Show the interface (H)', 'b-back')}
<div class="opening" data-r="opening">${ring(190, 120)}<strong>Godbox</strong><p>A small world, and nobody in charge of it but you.</p><button type="button" data-act="begin">Begin</button></div>`;
    document.body.append(r); this.$ = {};
    for (const e of r.querySelectorAll('[data-r]')) this.$[e.dataset.r] = e;
    let d = ''; for (let i = 0; i <= 12; i++) { const a = Math.PI * (1.133 + i / 12 * .734), l = i % 3 ? 3 : 6; d += `M${52 + 46 * Math.cos(a)} ${56.700 + 46 * Math.sin(a)}l${-Math.cos(a) * l} ${-Math.sin(a) * l}`; }
    this.$.ticks.setAttribute('d', d); this.limb();
  }

  // the dock's upper edge: a graduated arc, redrawn only on resize
  limb() {
    const s = this.$.edge, w = innerWidth, h = this.$.dock?.offsetHeight || s.parentNode.offsetHeight || 190; if (!w) return;
    const lift = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--limb')) || 22, y = x => 1 + (lift - 1) * ((x / w - .5) * 2) ** 2;
    let d = '', n = Math.round(w / 9 / 2) * 2; for (let i = 1; i < n; i++) { const x = i / n * w, k = Math.abs(i - n / 2); d += `M${x.toFixed(1)} ${y(x).toFixed(1)}v${k % 10 ? k % 5 ? 3 : 5 : 8}`; }
    const arc = `M0 ${lift}Q${w / 2} ${2 - lift} ${w} ${lift}`;
    s.setAttribute('viewBox', `0 0 ${w} ${h}`); s.setAttribute('preserveAspectRatio', 'none');
    s.innerHTML = `<path d="${arc}V${h}H0z" fill="#0d1024" fill-opacity=".93"/><path d="${arc}" fill="none" stroke="#efe4cc" stroke-opacity=".6"/><path d="${d}" stroke="#efe4cc" stroke-opacity=".38"/><path d="M${w / 2 - 5} 0h10l-5 9z" fill="#ff7426"/>`;
    this.place(h);
  }
  place(h) { this.dockH = h; this.$.reading.style.bottom = h + 6 + 'px'; this.$.prayer.style.bottom = h + (innerWidth < 1100 ? 34 : 14) + 'px'; }

  restore() {
    let v; try { v = JSON.parse(localStorage.getItem('godbox') || 'null'); } catch { /* storage may be unavailable */ }
    if (!v || typeof v !== 'object') return;
    const s = this.game.state, num = (k, a, b) => { if (Number.isFinite(v[k])) s[k] = clamp(v[k], a, b); };
    num('quality', .35, 1); num('volume', 0, 1); num('r', 1, 14);
    if (MID[v.mat] > 0) s.mat = MID[v.mat];
    if (POW[v.power] && POW[v.power].g !== 'Cosmos') s.power = v.power;
    if (v.tool === 'mat' || v.tool === 'power') s.tool = v.tool;
  }
  // called from the player's own actions only: main lowers quality by itself, and that must not stick
  save(extra) {
    const s = this.game.state;
    try { const old = JSON.parse(localStorage.getItem('godbox') || '{}') || {}; localStorage.setItem('godbox', JSON.stringify({ ...old, tool: s.tool, mat: MATS[s.mat].k, power: s.power, r: s.r, volume: s.volume, ...extra })); } catch { /* fine */ }
  }
  sound(n) { try { this.game.audio?.play?.(n); } catch { /* never let sound break the controls */ } }

  // ---- state -> DOM. Never calls game.set.
  sync() {
    const s = this.game.state, isM = s.tool === 'mat', cos = !isM && POW[s.power]?.g === 'Cosmos';
    if (this.world !== s.world + s.seed) this.newWorld();
    this.root.classList.toggle('photo', !!s.photo);
    const press = (sel, on) => { for (const b of this.root.querySelectorAll(sel)) b.setAttribute('aria-pressed', !!on(b)); };
    press('[data-act=speed]', b => +b.dataset.v === s.speed); press('[data-act=mode]', b => isM && b.dataset.v === s.mode); press('[data-act=shape]', b => b.dataset.v === s.shape); press('[data-act=gravity]', () => s.gravity < 0);
    const pb = this.root.querySelector('.b-pause'); pb.setAttribute('aria-pressed', !!s.paused);
    if (this.pauseIcon !== s.paused) { this.pauseIcon = s.paused; pb.innerHTML = icon(s.paused ? 'play' : 'pause'); const l = s.paused ? 'Let time run (Space)' : 'Stop time (Space)'; pb.title = l; pb.setAttribute('aria-label', l); }
    for (const i of this.root.querySelectorAll('[data-in]')) { const v = s[i.dataset.in]; if (v != null && +i.value !== v) i.value = v; }
    const a = Math.PI * (1.133 + s.night * .734), ox = 52 + 46 * Math.cos(a), oy = 56.700 + 46 * Math.sin(a), nt = s.night > .5;
    this.html('orb', nt ? `<path transform="translate(${ox.toFixed(1)} ${oy.toFixed(1)})" d="M3 -7A7.500 7.500 0 1 0 6.500 4.500 6.500 6.500 0 0 1 3 -7z" fill="#efe4cc"/>` : `<circle cx="${ox.toFixed(1)}" cy="${oy.toFixed(1)}" r="6.500" fill="#ff7426"/>`);
    const matless = ['erase', 'heat', 'cool'].includes(s.mode), P = POW[s.power], what = isM ? MODES.find(m => m[0] === s.mode)?.[1] + (matless ? '' : s.mode === 'replace' ? ` with ${low(MATS[s.mat].k)}` : ` ${low(MATS[s.mat].k)}`) : P.n;
    this.set('what', what); this.$.tool.classList.toggle('pow', !isM);
    this.root.querySelector('.modes').hidden = !isM; this.$.kShape.hidden = !isM; this.$.kDens.hidden = !isM || s.mode === 'heat' || s.mode === 'cool'; this.$.kStr.hidden = isM || cos; this.$.kSize.hidden = cos;
    this.set('oSize', isM ? s.r : Math.max(1, Math.round((P.r || 5) * s.r / 5))); this.set('oStr', s.strength.toFixed(1));
    this.marks(); this.panelSync();
    const h = this.$.edge.parentNode.offsetHeight; if (h && h !== this.dockH) this.limb();
  }
  marks() {
    const s = this.game.state;
    for (const b of this.$.items.querySelectorAll('.item')) {
      const v = b.dataset.v, on = b.dataset.act === 'mat' ? s.tool === 'mat' && +v === s.mat && !['erase', 'heat', 'cool'].includes(s.mode)
        : v === 'timestop' ? s.paused : v === 'gravity' ? s.gravity < 0 : v === 'daynight' ? s.night > .5 : v === 'rewind' ? false : s.tool === 'power' && v === s.power;
      b.setAttribute('aria-pressed', !!on);
    }
  }
  set(k, v) { v = String(v); if (this.text.get(k) !== v) { this.text.set(k, v); this.$[k].textContent = v; } }
  html(k, v) { if (this.text.get(k) !== v) { this.text.set(k, v); this.$[k].innerHTML = v; } }

  // ---- dock
  showTool() { const s = this.game.state; this.openTab(s.tool === 'mat' ? CATS.indexOf(MATS[s.mat].c) : CATS.length + POWER_GROUPS.indexOf(POW[s.power].g)); }
  openTab(i) {
    this.tab = i = (i + TABS.length) % TABS.length; const t = TABS[i]; this.lastTab[t.fam] = i; this.query = null; this.$.q.value = ''; this.$.shelf.classList.remove('finding');
    for (const f of this.root.querySelectorAll('.fam')) f.classList.toggle('on', f.dataset.fam === t.fam);
    for (const b of this.root.querySelectorAll('[data-act=tab]')) { const on = +b.dataset.v === i; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; if (on) this.reveal(b.parentNode, b); }
    this.fill(itemsOf(t));
  }
  reveal(box, el) { box.scrollLeft = el.offsetLeft - box.offsetLeft * (el.offsetParent !== box) - (box.clientWidth - el.offsetWidth) / 2; }
  fill(list) {
    this.hideTip(); this.shown = list; const box = this.$.items;
    box.innerHTML = list.length ? list.map(({ m, p }, i) => `<button type="button" class="item" data-act="${m ? 'mat' : 'power'}" data-v="${m ? m.id : p.id}" aria-describedby="tip">${i < 9 ? `<span class="no" aria-hidden="true">${i + 1}</span>` : ''}<span class="pic">${m ? swatch(m) : icon(p.id)}</span><span class="nm">${esc((m || p).n)}</span></button>`).join('') : '<p class="none">Nothing by that name. Try “metal”, “liquid” or “burns”.</p>';
    this.marks(); const on = box.querySelector('[aria-pressed=true]'); if (on) this.reveal(box, on); else box.scrollLeft = 0;
  }
  search(q) {
    q = q.trim().toLowerCase(); if (!q) { if (this.query) { const f = this.$.shelf.classList.contains('finding'); this.openTab(this.tab); this.$.shelf.classList.toggle('finding', f); } return; }
    this.query = q; for (const b of this.root.querySelectorAll('[data-act=tab]')) b.setAttribute('aria-selected', false);
    const extra = { metal: ['iron', 'gold', 'mercury', 'molteniron', 'moltengold', 'rust', 'golddust', 'sodium', 'uranium'], bomb: ['tnt', 'c4', 'nitro', 'gunpowder'] };
    const score = o => { const x = o.m || o.p, n = x.n.toLowerCase(); if (n.startsWith(q)) return 4; if (n.includes(q)) return 3; if (o.m && extra[q]?.includes(x.k)) return 3; if ([x.c, x.g, x.p, x.tag, x.id, x.k].some(v => typeof v === 'string' && v.toLowerCase().startsWith(q))) return 2; return q.length > 2 && `${x.desc} ${o.m ? lore(x) : ''}`.toLowerCase().includes(q) ? 1 : 0; };
    this.fill([...MATS.filter(m => m.c).map(m => ({ m })), ...POWERS.map(p => ({ p }))].map(o => [score(o), o]).filter(a => a[0]).sort((a, b) => b[0] - a[0]).slice(0, 40).map(a => a[1]));
    this.$.items.scrollLeft = 0;
  }
  pick(o) {
    const g = this.game, s = g.state;
    if (o.p?.g === 'Cosmos') return this.act({ timestop: 'pause', gravity: 'gravity', daynight: 'daynight', rewind: 'rewind' }[o.p.id]);
    if (o.p) g.set({ tool: 'power', power: o.p.id });
    else g.set({ tool: 'mat', mat: o.m.id, mode: ['erase', 'heat', 'cool'].includes(s.mode) ? 'place' : s.mode });
    this.sound('select'); this.save();
  }
  showTip(b) {
    const o = this.shown[[...this.$.items.children].indexOf(b)]; if (!o) return; const x = o.m || o.p, l = o.m ? lore(o.m) : { hold: 'Hold and drag.', tap: o.p.g === 'Cosmos' ? 'Acts the moment you choose it.' : 'Click once in the world.' }[o.p.mode], t = this.$.tip;
    t.innerHTML = `<b>${esc(x.n)}</b><p>${esc(x.desc)}</p>${l ? `<p>${esc(l)}</p>` : ''}`; t.hidden = false;
    const r = b.getBoundingClientRect(), w = t.offsetWidth; t.style.left = clamp(r.left + r.width / 2 - w / 2, 8, Math.max(8, innerWidth - w - 8)) + 'px'; t.style.bottom = this.dockH + 6 + 'px';
  }
  hideTip() { clearTimeout(this.tipT); this.$.tip.hidden = true; }

  // ---- panels
  panel(kind) {
    const p = this.$.panel, was = this.open; this.open = kind === was ? null : kind;
    for (const b of this.root.querySelectorAll('.helm [data-act=worlds],.helm [data-act=settings],.helm [data-act=help]')) b.setAttribute('aria-expanded', b.dataset.act === this.open);
    p.hidden = !this.open; if (!this.open) { if (was && p.contains(document.activeElement)) document.activeElement.blur(); return; }
    this.$.more.classList.remove('open'); this.hideTip(); const dl = a => `<dl class="keys">${a.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`, s = this.game.state;
    const [title, body] = {
      worlds: ['Worlds', WORLDS.map(w => `<button type="button" class="world" data-act="world" data-v="${w.id}"><b>${w.n}</b><span>${w.desc}</span></button>`).join('') + `<button type="button" class="wide" data-act="again">Make this one anew</button>`],
      settings: ['Settings', `<label class="row">Volume<input type="range" min="0" max="1" step="0.05" data-in="volume"></label><label class="row">Picture quality<input type="range" min="0.35" max="1" step="0.05" data-in="quality"></label><button type="button" class="wide" data-act="photo">${icon('eye')}Hide the interface</button><button type="button" class="wide" data-act="home">${icon('home')}Return the view</button><button type="button" class="wide" data-act="help">${icon('help')}Controls</button>`],
      help: ['Controls', this.touch ? `<h3>Touch</h3>${dl(TOUCH)}<h3>Mouse</h3>${dl(MOUSE)}<h3>Keys</h3>${dl(KEYS)}` : `<h3>Mouse</h3>${dl(MOUSE)}<h3>Keys</h3>${dl(KEYS)}<h3>Touch</h3>${dl(TOUCH)}`],
    }[this.open];
    p.setAttribute('aria-label', title); p.innerHTML = `<h2>${title}</h2><button type="button" class="ib shut" data-act="shut" aria-label="Close">${icon('close')}</button>${body}`; p.scrollTop = 0;
    for (const i of p.querySelectorAll('[data-in]')) i.value = s[i.dataset.in]; this.panelSync();
  }
  panelSync() { if (this.open === 'worlds') for (const b of this.$.panel.querySelectorAll('.world')) b.setAttribute('aria-current', b.dataset.v === this.game.state.world); }

  // ---- every command, whether from a button or a key
  act(a, v) {
    const g = this.game, s = g.state;
    switch (a) {
      case 'begin': return this.begin();
      case 'pause': g.set({ paused: !s.paused }); break;
      case 'step': if (!s.paused) g.set({ paused: true }); g.stepOnce(); break;
      case 'speed': g.set({ speed: +v, paused: false }); break;
      case 'gravity': g.set({ gravity: -s.gravity }); break;
      case 'daynight': g.set({ night: s.night > .5 ? .05 : 1 }); break;
      case 'rewind': this.quiet(); g.rewind(); break;
      case 'more': this.panel(null); this.root.querySelector('.b-more').setAttribute('aria-expanded', this.$.more.classList.toggle('open')); break;
      case 'worlds': case 'settings': case 'help': this.panel(a); break;
      case 'shut': this.panel(null); break;
      case 'world': this.panel(null); g.loadWorld(v); break;
      case 'again': this.panel(null); g.loadWorld(s.world); break;
      case 'photo': this.panel(null); this.hideTip(); g.set({ photo: !s.photo }); break;
      case 'home': g.homeCamera(); break;
      case 'mode': g.set({ tool: 'mat', mode: v }); this.save(); break;
      case 'shape': g.set({ shape: v }); break;
      case 'size': g.set({ r: clamp(s.r + v, 1, 14) }); this.save(); return;
      case 'erase':
        if (s.tool === 'mat' && s.mode === 'erase') g.set(this.before || { mode: 'place' });
        else { this.before = { tool: s.tool, mode: s.mode === 'erase' ? 'place' : s.mode }; g.set({ tool: 'mat', mode: 'erase' }); } break;
      case 'fam': this.openTab(TABS[this.tab].fam === v && !this.query ? this.tab : this.lastTab[v]); break;
      case 'tab': this.openTab(+v); break;
      case 'reveal': this.showTool(); break;
      case 'find': this.$.shelf.classList.add('finding'); this.$.q.focus(); return;
      case 'mat': this.pick({ m: MATS[+v] }); return;
      case 'power': this.pick({ p: POW[v] }); return;
      case 'show': { const p = this.prayer; if (p) g.focus(p.x, p.y, p.z); break; }
      default: return;
    }
    this.sound('click');
  }
  begin() {
    if (this.began) return; this.began = true; const o = this.$.opening;
    this.root.classList.remove('closed'); o.classList.add('gone'); setTimeout(() => o.remove(), 800); document.activeElement?.blur?.();
    try { const p = this.game.audio?.start?.(); p?.catch?.(() => {}); } catch { /* silence is acceptable */ }
    this.showTool(); this.sync(); this.limb(); this.tick();
    this.say(this.touch ? 'One finger acts. Two fingers turn the world.' : 'Drag to act. Right-drag to turn the world.');
  }

  bind() {
    const r = this.root;
    r.addEventListener('click', e => {
      if (!this.began) return this.begin();
      const b = e.target.closest('button[data-act]'); if (!b) return;
      this.act(b.dataset.act, b.dataset.v);
      if (e.detail > 0) b.blur(); // pointer clicks give the keyboard back to the world
      if (e.pointerType === 'touch' && b.isConnected && b.classList.contains('item')) { this.showTip(b); this.tipT = setTimeout(() => this.hideTip(), 3200); }
    });
    r.addEventListener('input', e => {
      const t = e.target; if (t === this.$.q) return this.search(t.value);
      const k = t.dataset.in; if (!k) return; this.game.set({ [k]: +t.value });
      if (k === 'quality') this.save({ quality: +t.value }); else if (k === 'volume' || k === 'r') this.save();
    });
    r.addEventListener('pointerup', e => { if (e.target.type === 'range') setTimeout(() => e.target.blur(), 0); });
    r.addEventListener('contextmenu', e => e.preventDefault());
    const it = this.$.items;
    it.addEventListener('pointerover', e => { if (e.pointerType === 'touch') return; const b = e.target.closest('.item'); if (!b) return; clearTimeout(this.tipT); this.tipT = setTimeout(() => b.isConnected && this.showTip(b), this.$.tip.hidden ? 280 : 40); });
    it.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') this.hideTip(); });
    it.addEventListener('focusin', e => { if (e.target.matches('.item:focus-visible')) this.showTip(e.target); }); it.addEventListener('focusout', () => this.hideTip());
    it.addEventListener('scroll', () => { if (!this.$.tip.hidden) this.$.tip.hidden = true; }, { passive: true });
    for (const box of [it, ...r.querySelectorAll('.tabs')]) box.addEventListener('wheel', e => { if (box.scrollWidth > box.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { box.scrollLeft += e.deltaY * (e.deltaMode ? 30 : 1); e.preventDefault(); } }, { passive: false });
    this.$.q.addEventListener('blur', () => { if (!this.$.q.value) this.$.shelf.classList.remove('finding'); });
    document.getElementById('view')?.addEventListener('pointerdown', () => { if (this.open) this.panel(null); if (this.$.more.classList.contains('open')) this.act('more'); this.hideTip(); });
    addEventListener('keydown', e => this.key(e)); addEventListener('resize', () => { this.hideTip(); this.limb(); });
  }
  key(e) {
    const k = e.key, el = document.activeElement, typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) && e.target.type !== 'range', alt = '[]'.includes(k); // brackets need AltGr on many layouts
    if (!this.began) { if (!e.ctrlKey && !e.metaKey && !e.altKey && !['Shift', 'Control', 'Alt', 'Meta', 'Tab'].includes(k)) { e.preventDefault(); this.begin(); } return; }
    if (k === 'Escape') {
      if (this.query || this.$.shelf.classList.contains('finding')) this.showTool(); else if (this.open) this.panel(null); else if (this.$.more.classList.contains('open')) this.act('more'); else if (this.game.state.photo) this.act('photo');
      el?.blur?.(); this.hideTip(); return;
    }
    if (typing) { if (k === 'Enter' && e.target === this.$.q && this.shown[0] && this.query) { const o = this.shown[0]; this.pick(o); if (o.p?.g !== 'Cosmos') this.showTool(); e.target.blur(); e.preventDefault(); } return; }
    if ((e.ctrlKey || e.metaKey || e.altKey) && !alt) return;
    const free = !el || el === document.body || el.id === 'view';
    if (k === 'Tab') { if (free && !this.game.state.photo) { e.preventDefault(); this.openTab(this.tab + (e.shiftKey ? -1 : 1)); } return; }
    if ((k === ' ' || k === 'Enter') && !free) return; // the focused button takes it
    const cmd = { ' ': 'pause', '.': 'step', x: 'erase', f: 'gravity', z: 'rewind', g: 'daynight', h: 'photo', r: 'home', '?': 'help' }[k.toLowerCase()];
    if (cmd) { if (!e.repeat || cmd === 'step') { if (cmd === 'help' && this.game.state.photo) this.act('photo'); this.act(cmd); } }
    else if (k === '[' || k === '-') this.act('size', -1); else if (k === ']' || k === '+') this.act('size', 1);
    else if (k === '/') { if (this.game.state.photo) this.act('photo'); this.act('find'); this.$.q.select(); }
    else if (/^[1-9]$/.test(k)) { const o = this.shown[k - 1]; if (o && !e.repeat) this.pick(o); } else return;
    e.preventDefault();
  }

  // ---- voices of the world
  newWorld() { const s = this.game.state; this.world = s.world + s.seed; this.quips = new Set(); this.toasts = []; this.quiet(2500); this.dismissPrayer(); }
  quiet(ms = 1200) { this.prev = null; this.settle = performance.now() + ms; } // jumps in the statistics after a load or rewind are not news
  say(t) { if (this.toasts.length < 2 && !this.toasts.includes(t)) this.toasts.push(t); }
  quip(k, t) { if (this.quips.has(k)) return; this.quips.add(k); this.say(t); }
  onFrame(stats, events, fps) {
    this.stats = stats || {}; this.fps = fps;
    if (this.began && events) for (const e of events) {
      if (e.type === 'answered') this.answer(e.text);
      else if (QUIPS[e.type] && performance.now() > this.settle) this.quip(e.type, QUIPS[e.type]);
    }
  }
  tick() {
    if (!this.began) return; const now = performance.now(), st = this.stats, g = this.game;
    if (now - this.toastAt > 6500 && this.toasts.length && !this.ascending) this.toast(this.toasts.shift(), now);
    if (g.state.photo) return;
    const p = g.pick; this.html('reading', p?.hit && p.mat && MATS[p.mat] ? `<b>${esc(MATS[p.mat].n)}</b> ${deg(p.heat)}` : '');
    if (st.worship == null) return;
    // rank
    const w = Math.max(0, st.worship || 0); let i = 0; while (i < RANKS.length - 1 && w >= RANKS[i + 1][0]) i++;
    const a = RANKS[i][0], b = RANKS[i + 1]?.[0], f = b ? clamp((w - a) / (b - a), 0, 1) : 1, pc = Math.round(f * 100);
    this.set('rank', RANKS[i][1]);
    if (this.pc !== pc) { this.pc = pc; this.$.rankfill.style.transform = `scaleX(${pc / 100})`; this.$.rankbar.setAttribute('aria-valuenow', pc); }
    const tip = b ? `${Math.floor(w)} worship. ${RANKS[i + 1][1]} at ${b}.` : `${Math.floor(w)} worship. There is nothing above you.`; if (this.rt !== tip) { this.rt = tip; this.$.rankbar.setAttribute('aria-valuetext', tip); }
    // love and fear
    const love = st.love || 0, fear = st.fear || 0, lean = Math.round(clamp((fear - love) / Math.max(.25, love + fear), -1, 1) * 46);
    if (this.lean !== lean) { this.lean = lean; this.$.needle.style.transform = `translateX(${lean}%)`; }
    const tl = `Love ${Math.round(love * 100)} %, fear ${Math.round(fear * 100)} %`; if (this.tl !== tl) { this.tl = tl; this.$.temper.setAttribute('aria-label', tl); }
    const beasts = (st.sheep || 0) + (st.wolves || 0) + (st.birds || 0) + (st.fish || 0) + (st.golems || 0), c = [plural(st.people || 0, 'person', 'people'), plural(beasts, 'creature', 'creatures')]; if (st.demons) c.push(plural(st.demons, 'demon', 'demons'));
    this.html('census', c.map(x => `<span>${x}</span>`).join(''));
    // news
    if (now > this.settle) {
      const o = this.prev;
      if (o) {
        if (i > this.topRank) this.ascend(RANKS[i][1]);
        if (o.people > 0 && !st.people) this.quip('extinct', 'Nobody is left to blame you.');
        if (!o.huts && st.huts > 0) this.quip('hut', 'Somebody has built a hut. Expect opinions.');
        if (o.sheep > 0 && !st.sheep) this.quip('sheep', 'That was the last sheep.');
        for (const n of [25, 50, 100]) if (o.people < n && st.people >= n) this.quip('p' + n, `${n} people, and every one of them wants something.`);
        this.topRank = Math.max(this.topRank, i);
      } else this.topRank = i;
      this.prev = { people: st.people || 0, huts: st.huts || 0, sheep: st.sheep || 0 };
    }
    // prayer
    const pr = st.prayer, id = pr ? pr.id ?? pr.text : null;
    if (pr) this.prayer = pr;
    if (id !== this.prayerId && !(id == null && now < (this.ackUntil || 0))) {
      if (id != null) { this.prayerId = id; this.ackUntil = 0; this.$.prayer.innerHTML = `<p>“${esc(pr.text)}”</p><button type="button" data-act="show">Show me</button>`; this.$.prayer.hidden = false; }
      else this.dismissPrayer();
    } else if (this.ackUntil && now > this.ackUntil) this.dismissPrayer();
  }
  answer(text) { this.ackUntil = performance.now() + 4500; this.$.prayer.innerHTML = `<p class="done">${esc(text || 'Heard, and answered.')}</p>`; this.$.prayer.hidden = false; }
  dismissPrayer() { this.prayerId = null; this.prayer = null; this.ackUntil = 0; this.$.prayer.hidden = true; }
  toast(t, now) {
    this.toastAt = now; const d = document.createElement('p'); d.className = 'toast'; d.style.margin = 0; d.textContent = t; this.$.voice.append(d);
    setTimeout(() => d.classList.add('out'), 5000); setTimeout(() => d.remove(), 5600);
  }
  ascend(name) {
    this.ascending?.remove(); const d = this.ascending = document.createElement('div'); d.className = 'ascend'; d.innerHTML = `${ring(170, 90)}<p>They now call you</p><strong>${esc(name)}</strong>`;
    this.$.voice.append(d); this.sound('select'); setTimeout(() => { d.remove(); if (this.ascending === d) this.ascending = null; }, 3800);
  }
}
