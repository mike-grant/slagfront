// Autosave for skirmishes. A battle is stored as a snapshot of the simulation, so loading is
// instant however long the game has run. Shared data (unit and weapon definitions, the map) is
// stored by name and looked up again on load.
import { World } from './sim/world.js';
import { DEFS, W_BY_ID } from './sim/defs.js';

export const SAVE_V = 4; // 4: new weapons on old ships. 3: block terrain. Older battles cannot be resumed
const defs = new Set(Object.values(DEFS)), plain = v => { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; };
const statics = map => { const m = new Map(); for (const k in map) if (map[k] && typeof map[k] === 'object') { m.set(map[k], [k]); if (Array.isArray(map[k])) map[k].forEach((o, i) => { if (o && typeof o === 'object') m.set(o, [k, i]); }); } return m; };
// Search scratch space and caches are rebuilt rather than stored.
const SKIP = new Set(['map', 'path', 'rng', 'ev', 'cfg']);

export function freeze(w) {
  const memo = new Map([[w, { $: 'world' }]]), fixed = statics(w.map), wid = new Map(Object.entries(W_BY_ID).map(([id, d]) => [d, id]));
  const enc = v => {
    if (typeof v === 'function') throw new Error('cannot save a function'); if (v === null || typeof v !== 'object') return v;
    if (memo.has(v)) return memo.get(v); const put = o => { memo.set(v, o); return o; };
    if (defs.has(v)) return put({ $: 'def', id: v.id }); if (wid.has(v)) return put({ $: 'wd', id: wid.get(v) }); if (v === w.map) return put({ $: 'map' }); if (fixed.has(v)) return put({ $: 'map', at: fixed.get(v) });
    if (ArrayBuffer.isView(v)) return put(v.slice());
    if (Array.isArray(v)) { const o = put([]); for (const x of v) o.push(enc(x)); return o; }
    if (v instanceof Map) { const o = put(new Map()); for (const [k, x] of v) o.set(enc(k), enc(x)); return o; }
    if (v instanceof Set) { const o = put(new Set()); for (const x of v) o.add(enc(x)); return o; }
    if (v.constructor && v.constructor.name && w.players.some(p => p.brain === v)) { const o = put({ $: 'ai', i: v.p.i, f: {} }); for (const k in v) if (k !== 'w' && k !== 'p') o.f[k] = enc(v[k]); return o; }
    if (!plain(v)) throw new Error('cannot save this kind of object'); const o = put({}); for (const k in v) o[k] = enc(v[k]); return o;
  };
  const f = {}; for (const k in w) if (!SKIP.has(k) && k[0] !== '_') f[k] = enc(w[k]);
  return { cfg: structuredClone(w.cfg), rng: w.rng.s, block: w.path.block.slice(), near: w.path.near.slice(), f };
}

export function thaw(s) {
  const w = new World(s.cfg), brains = w.players.map(p => p.brain), memo = new Map();
  const dec = v => {
    if (v === null || typeof v !== 'object' || ArrayBuffer.isView(v)) return v; if (memo.has(v)) return memo.get(v); const put = o => { memo.set(v, o); return o; };
    if (Array.isArray(v)) { const o = put([]); for (const x of v) o.push(dec(x)); return o; }
    if (v instanceof Map) { const o = put(new Map()); for (const [k, x] of v) o.set(dec(k), dec(x)); return o; }
    if (v instanceof Set) { const o = put(new Set()); for (const x of v) o.add(dec(x)); return o; }
    if (v.$ === 'world') return w; if (v.$ === 'map') return v.at ? v.at.reduce((o, k) => o[k], w.map) : w.map;
    if (v.$ === 'def' || v.$ === 'wd') { const d = (v.$ === 'def' ? DEFS : W_BY_ID)[v.id]; if (!d) throw new Error('this save uses a unit that no longer exists'); return d; }
    if (v.$ === 'ai') { const b = put(brains[v.i]); for (const k in v.f) b[k] = dec(v.f[k]); return b; }
    const o = put({}); for (const k in v) o[k] = dec(v[k]); return o;
  };
  for (const k in s.f) w[k] = dec(s.f[k]);
  for (const p of w.players) if (p.brain) p.brain.p = p;
  w.rng.s = s.rng; w.path.block.set(s.block); w.path.near.set(s.near); w.ev = []; return w;
}

// ---- browser storage -------------------------------------------------------
// The connection stays open so a save made while the page is closing is issued at once.
let db = null;
const connect = name => new Promise((ok, no) => { const o = indexedDB.open(name, 1); o.onupgradeneeded = () => o.result.createObjectStore('saves'); o.onerror = () => no(o.error); o.onsuccess = () => ok(o.result); });
let opening = null;
const open = () => opening ||= (async () => {
  const d = await connect('slagfront');
  db = d; d.onclose = d.onversionchange = () => { d.close(); if (db === d) db = null; };
})().finally(() => { opening = null; });
const run = (mode, f) => new Promise((ok, no) => { const t = db.transaction('saves', mode), r = f(t.objectStore('saves')); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); if (mode === 'readwrite' && t.commit) t.commit(); });
const store = (mode, f) => (db ? run(mode, f) : open().then(() => run(mode, f)));
export const writeSave = s => store('readwrite', o => o.put({ v: SAVE_V, ...s }, 'skirmish'));
export const readSave = () => store('readonly', o => o.get('skirmish')).then(s => (s && s.v === SAVE_V ? s : null));
// How the last battle ended, kept until the next one ends.
export const writeEnding = e => store('readwrite', o => o.put({ v: SAVE_V, ...e }, 'ending'));
export const readEnding = () => store('readonly', o => o.get('ending')).then(e => (e && e.v === SAVE_V ? e : null));
export const dropSave = () => store('readwrite', o => o.delete('skirmish'));
