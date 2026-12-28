import { test } from 'node:test'; import assert from 'node:assert/strict'; import { mk, run, add } from './helpers.js'; import { DEFS } from '../src/sim/defs.js';
const go = (w, us, x, z) => w.command(0, { c: 'move', u: us.map(u => u.id), x, z }), W = map => mk({ map, comEnds: false });
test('a tank drives round parked vehicles, friend or foe, instead of shoving them', () => {
  for (const foe of [0, 1]) {
    const w = W('metalheart'), park = [-2, 0, 2].map(k => add(w, (foe ? 'd' : 'a') + '_tank', foe, 48, 66 + k * 1.05)), t = add(w, 'a_heavytank', 0, 40, 66), at = park.map(q => [q.x, q.z]); t.fire = 0; for (const q of park) { q.fire = 0; q.move = 0; }
    go(w, [t], 58, 66); assert.ok(run(w, 20, () => !t.orders.length), 'arrives'); assert.ok(Math.hypot(t.x - 58, t.z - 66) < 1.5); park.forEach((q, i) => assert.ok(Math.hypot(q.x - at[i][0], q.z - at[i][1]) < 0.3, 'pushed ' + Math.hypot(q.x - at[i][0], q.z - at[i][1]).toFixed(1)));
  }
});
test('a friend who is boxed in still gets out', () => {
  const w = W('metalheart'), t = add(w, 'a_heavytank', 0, 48, 66); t.fire = 0; for (let i = 0; i < 8; i++) add(w, 'a_tank', 0, 48 + Math.sin(i * 0.785) * 2.7, 66 + Math.cos(i * 0.785) * 2.7).fire = 0; go(w, [t], 62, 66); assert.ok(run(w, 40, () => Math.hypot(t.x - 62, t.z - 66) < 3), `got to ${t.x.toFixed(0)},${t.z.toFixed(0)}`);
});
test('planes never land on buildings or on each other, and move off if something is built there', () => {
  const w = W('greenhaven'), p = w.players[0], clash = u => w.units.some(q => q !== u && (q.def.building ? Math.max(Math.abs(q.x - u.x), Math.abs(q.z - u.z)) < q.def.r + u.def.r * 0.6 : q.def.air && !q.flying && Math.hypot(q.x - u.x, q.z - u.z) < (q.def.r + u.def.r) * 0.8));
  for (let i = 0; i < 24; i++) { const [x, z] = w.snap(DEFS.a_solar, p.sx + 8 + (i % 6) * 5, p.sz - 4 + (i / 6 | 0) * 5); if (w.canPlace(DEFS.a_solar, x, z, 0)) add(w, 'a_solar', 0, x, z); }
  const us = ['fighter', 'bomber', 'acon', 'gunship', 'spy', 'aradar', 'hbomber', 'aacon'].map((k, i) => add(w, 'a_' + k, 0, p.sx - 20, p.sz + i * 3)); go(w, us, p.sx + 20, p.sz + 4); run(w, 60); for (const u of us) { assert.equal(u.flying, false, u.def.key + ' landed'); assert.ok(!clash(u), u.def.key + ' landed on something'); }
  const u = us[1], [x, z] = w.snap(DEFS.a_solar, u.x, u.z); add(w, 'a_solar', 0, x, z); run(w, 30); assert.equal(u.flying, false); assert.ok(!clash(u), 'moved off the new building');
});
test('a construction plane stays in the air while it has work', () => {
  const w = W('greenhaven'), p = w.players[0], u = add(w, 'a_acon', 0, p.sx + 5, p.sz + 5), [x, z] = w.snap(DEFS.a_solar, p.sx + 14, p.sz + 6); w.command(0, { c: 'build', u: [u.id], d: 'a_solar', x, z, f: 0 }); assert.ok(u.orders.length); let low = 0; run(w, 90, () => { w.players[0].metal = w.players[0].energy = 900; if (w.tick > 60 && u.orders.length && !u.flying) low++; return !u.orders.length; });
  assert.equal(low, 0); assert.equal(w.units.find(q => q.def.key === 'solar').prog, 1); run(w, 30); assert.equal(u.flying, false, 'lands when the job is done');
});
