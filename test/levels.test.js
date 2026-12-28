import { test } from 'node:test'; import assert from 'node:assert/strict'; import { mk, run, add, com } from './helpers.js'; import { DEFS } from '../src/sim/defs.js'; import { turtle } from './turtle.mjs';
test('hiding behind towers and massing heavy tanks beats the easy opponent', () => {
  for (const o of [{ map: 'metalheart', seed: 401, F: 'd', FOE: 'd' }, { map: 'divide', seed: 402, F: 'a', FOE: 'd' }]) { const r = turtle({ level: 'easy', MINES: 10, PUSH: 10, ...o }); assert.equal(r.result, 'WIN', `${o.map}: ${r.result} at ${r.end.toFixed(0)} minutes`); assert.ok(r.worst < 1500, 'raids stay small: ' + r.worst); }
});
test('units can always drive out of a new factory', () => {
  const w = mk({ map: 'metalheart' }), p = w.players[0], d = DEFS.a_vplant; let turned = 0, tried = 0;
  for (let z = -30; z <= 30 && turned < 6; z += 2) for (let x = -30; x <= 30 && turned < 6; x += 2) {
    const [sx, sz] = w.snap(d, p.sx + x, p.sz + z); if (w.canPlace(d, sx, sz, 0, 3) !== 1 || Math.hypot(x, z) < 12) continue; const f = w.openFace(d, sx, sz, 0); if (f <= 0) continue; turned++; // facing 0 is walled in here
    const W = mk({ map: 'metalheart' }), c = com(W); c.x = sx + 8; c.z = sz; for (const q of W.players) { q.metal = q.energy = 1e6; q.mStore = q.eStore = 1e6; }
    const fac = W.spawn(d, 0, sx, sz, f * Math.PI / 2, true, f); W.command(0, { c: 'queue', u: [fac.id], d: 'a_tank', n: 2 }); const tanks = () => W.units.filter(u => u.def.key === 'tank' && u.prog >= 1 && Math.hypot(u.x - sx, u.z - sz) > 4.5).length;
    W.players[0].metal = 1e5; run(W, 120, () => { W.players[0].metal = 900; W.players[0].energy = 900; return tanks() === 2; }); assert.equal(tanks(), 2, `stuck at ${sx},${sz}`); tried++;
  }
  assert.ok(tried > 0, 'found a site that needs turning');
});
test('nothing may be built on a factory doorstep', () => {
  const w = mk(), p = w.players[0], d = DEFS.a_vplant; let s = null; for (let r = 12; r < 40 && !s; r += 2) for (let a = 0; a < 6; a += 0.5) { const q = w.snap(d, p.sx + Math.cos(a) * r, p.sz + Math.sin(a) * r); if (w.canPlace(d, ...q, 0, 6) === 1 && w.openFace(d, ...q, 0) === 0) { s = q; break; } }
  const [x, z] = w.snap(DEFS.a_solar, s[0], s[1] + 7), before = w.canPlace(DEFS.a_solar, x, z, 0); assert.equal(before, 1); w.spawn(d, 0, s[0], s[1], 0, true, 0); assert.equal(w.canPlace(DEFS.a_solar, x, z, 0), 0);
});
