// Plays the classic turtle against a computer opponent: a modest base, a line of towers,
// advanced units, then one big push. Usage: node test/turtle.mjs <map> <seed> <level> [faction] [mines] [heavies] [enemy faction] [seconds to notice an idle builder] [builders]
import { World } from '../src/sim/world.js';
import { DEFS } from '../src/sim/defs.js';
const [map = 'greenhaven', seed = 1, level = 'easy', F = 'd', MINES = 10, PUSH = 10, FOE = 'a', SLOW = 4, CONS = 3] = process.argv.slice(2), D = Math.hypot;
export function turtle({ map, seed, level, F, MINES, PUSH, FOE, SLOW = 4, CONS = 3, mins = 60 }) {
  const w = new World({ map, seed, comEnds: true, players: [{ name: 'turtle', faction: F, team: 0 }, { name: 'ai', faction: FOE, team: 1, ai: level }] });
  const p = w.players[0], foe = w.players[1], c = w.byId.get(p.com), [ex, ez] = [foe.sx, foe.sz], L = D(ex - p.sx, ez - p.sz), fx = (ex - p.sx) / L, fz = (ez - p.sz) / L, id = k => F + '_' + k, at = {}, idle = new Map(), claimed = new Map();
  const cmd = (us, o) => w.command(0, { ...o, u: us.map(u => u.id) });
  const site = (k, x, z) => { const d = DEFS[id(k)]; for (let r = 4; r < 42; r += 2) for (let a = 0; a < 6.28; a += 0.4) { const [sx, sz] = w.snap(d, x + Math.cos(a) * r, z + Math.sin(a) * r); if (w.canPlace(d, sx, sz, 0, 2) === 1 && w.openFace(d, sx, sz, 0) >= 0 && (w.map.allMetal || !w.map.spots.some(s => D(s.x - sx, s.z - sz) < d.r + 3))) return [sx, sz]; } };
  const put = (b, k, x = p.sx, z = p.sz) => { if (!b.def.builds.includes(id(k))) return false; const s = site(k, x, z); if (!s) return false; cmd([b], { c: 'build', d: id(k), x: s[0], z: s[1] }); return b.orders.length > 0; };
  const mex = b => { const s = w.map.spots.map((s, i) => [s, i]).filter(([s, i]) => (claimed.get(i) || 0) < w.tick && D(s.x - p.sx, s.z - p.sz) < L * 0.45 && w.canPlace(DEFS[id('mine')], ...w.snap(DEFS[id('mine')], s.x, s.z), 0)).sort((a, q) => D(a[0].x - b.x, a[0].z - b.z) - D(q[0].x - b.x, q[0].z - b.z))[0]; if (!s) return false; claimed.set(s[1], w.tick + 1200); cmd([b], { c: 'build', d: id('mine'), x: s[0].x, z: s[0].z }); return b.orders.length > 0; };
  const L2 = w.path.comp[2], home = L2[Math.floor(p.sz) * w.W + Math.floor(p.sx)], drivable = u => { const r = Math.ceil(u.def.r) + 2; return [[r, 0], [-r, 0], [0, r], [0, -r]].some(([x, z]) => L2[Math.floor(u.z + z) * w.W + Math.floor(u.x + x)] === home); }; // skip what tanks cannot reach
  let peak = 0, worst = 0, go = 0, pushes = 0, lostB = 0, seen = new Set();
  for (let i = 1; i <= mins * 1200 && !w.over; i++) {
    w.step(); w.ev.length = 0; if (i % 20) continue;
    const mine = w.units.filter(u => u.owner === 0 && !u.dead), n = k => mine.filter(u => u.def.key === k).length, fin = k => mine.filter(u => u.def.key === k && u.prog >= 1);
    const now = new Set(mine.filter(u => u.def.building && u.prog >= 1).map(u => u.id)); for (const q of seen) if (!now.has(q)) lostB++; seen = now;
    const raid = w.units.filter(u => u.owner === 1 && !u.dead && u.def.armed && u.def.mobile && u.def.key !== 'com' && D(u.x - p.sx, u.z - p.sz) < 60).reduce((s, u) => s + u.def.m, 0); worst = Math.max(worst, raid); if (raid > 150) at.raid ||= i;
    const heavy = fin('heavytank'), con = mine.filter(u => u.def.bp && !u.def.factory && u.prog >= 1);
    if (fin('avplant')[0]) at.t2 ||= i; if (fin('fusion')[0]) at.fusion ||= i; if (heavy.length >= PUSH) at.army ||= i;
    for (const b of con) {
      if (b.orders.length) { idle.set(b.id, i); continue; } if (i - (idle.get(b.id) || 0) < SLOW * 20) continue; // a person takes a few seconds to notice
      const eLow = p.eInc < p.eUse * 1.05 || p.eInc < 40 + n('mine') * 12, tow = k => put(b, k, p.sx + fx * 20, p.sz + fz * 20), T2 = b.def.tier === 2;
      if (n('mine') < 2 && mex(b) || n('solar') < 2 && put(b, 'solar') || !n('vplant') && put(b, 'vplant')) continue;
      const open = mine.find(u => u.prog < 1 && u.def.building && u.def.m > 400); if (open) { cmd([b], { c: 'repair', id: open.id }); continue; }
      if (T2 && (n('fusion') < 1 && put(b, 'fusion') || n('deepmine') < 4 && fin('mine')[0] && (cmd([b], { c: 'build', d: id('deepmine'), x: fin('mine')[0].x, z: fin('mine')[0].z }), b.orders.length))) continue;
      if (eLow && put(b, 'solar') || n('mine') + n('deepmine') < MINES && mex(b) || n('ltower') < 4 && tow('ltower') || !n('radar') && put(b, 'radar') || n('htower') < 2 && tow('htower') || n('aa') < 2 && put(b, 'aa')) continue;
      if (!n('avplant') && put(b, 'avplant') || n('plasma') < 1 && fin('avplant')[0] && tow('plasma')) continue;
      const f = fin('avplant')[0] || fin('vplant')[0]; if (f) cmd([b], { c: 'guard', id: f.id });
    }
    for (const f of mine.filter(u => u.def.factory && u.prog >= 1 && !u.queue.length && !u.cur)) {
      const k = f.def.key === 'avplant' ? n('avcon') < 1 ? 'avcon' : 'heavytank' : n('vcon') < CONS ? 'vcon' : n('tank') < 4 ? 'tank' : null; if (k) cmd([f], { c: 'queue', d: id(k), n: 1 });
    }
    if (go && heavy.length < PUSH / 3) { go = 0; if (heavy.length) cmd(heavy, { c: 'move', x: p.sx + fx * 14, z: p.sz + fz * 14 }); } // the push failed: regroup
    if (heavy.length >= PUSH || go) { if (!go) { go = i; pushes++; } const rest = heavy.filter(u => !u.orders.length); if (rest.length && (rest.length >= 4 || rest.length === heavy.length)) { const t = w.units.filter(u => u.owner === 1 && !u.dead && (u.def.building || u.def.key === 'com') && !u.def.inert && drivable(u)).sort((a, b) => D(a.x - rest[0].x, a.z - rest[0].z) - D(b.x - rest[0].x, b.z - rest[0].z))[0]; if (t) cmd(rest, { c: 'fight', x: t.x, z: t.z }); } }
    peak = Math.max(peak, p.mInc);
    at[i / 1200] = [8, 15, 25].includes(i / 1200) ? `${i / 1200}m: ${p.mInc.toFixed(0)}v${foe.mInc.toFixed(0)}` : undefined;
  }
  return { result: w.over ? w.over.team === 0 ? 'WIN' : 'LOSS' : 'NONE', end: w.tick / 1200, at, worst, lostB, pushes, w };
}
if (process.argv[1].endsWith('turtle.mjs')) {
  const r = turtle({ map, seed: +seed, level, F, MINES: +MINES, PUSH: +PUSH, FOE, SLOW: +SLOW, CONS: +CONS }), m = t => t ? (t / 1200).toFixed(1) + 'm' : '-';
  console.log(`${map} s${seed} ${level} ${F}v${FOE} mines ${MINES} push ${PUSH} slow ${SLOW} builders ${CONS}`.padEnd(66), r.result, r.end.toFixed(1) + 'm', '| first raid', m(r.at.raid), 'biggest', r.worst, 'buildings lost', r.lostB, 'pushes', r.pushes, '| advanced plant', m(r.at.t2), 'fusion', m(r.at.fusion), 'army', m(r.at.army), '| metal/s', [8, 15, 25].map(k => r.at[k]).filter(Boolean).join(' '));
}
