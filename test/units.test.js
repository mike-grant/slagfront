import { test } from 'node:test'; import assert from 'node:assert/strict'; import { mk, run, add, field, com } from './helpers.js'; import { DEFS } from '../src/sim/defs.js'; import { revivable } from '../src/sim/world.js'; import { freeze, thaw } from '../src/save.js';
const rich = w => { for (const p of w.players) { p.metal = p.energy = 900; } }, still = u => { u.fire = u.move = 0; return u; };
const power = (w, p, x, z) => add(w, (p ? 'd' : 'a') + '_fusion', p, x, z);
// A sheet of deep water.
const sea = () => { const w = mk({ map: 'straits', comEnds: false }); w.map = { ...w.map, heights: new Float32Array(w.map.heights.length).fill(w.map.water - 5) }; w.path.pass.fill(8); for (const p of w.players) { const c = com(w, p.i); c.fire = 0; c.x = c.px = p.i ? 180 : 10; c.z = c.pz = p.i ? 180 : 10; } return w; };
const dome = () => { const w = field(0); power(w, 1, 150, 150); const g = add(w, 'd_shield', 1, 100.5, 96.5); g.sh = g.def.shield.max; return { w, g }; };

test('a shield soaks up shells from outside', () => {
  const { w, g } = dome(), m = add(w, 'd_mstore', 1, 97, 96), a = add(w, 'a_arty', 0, 62, 96); w.command(0, { c: 'attack', u: [a.id], x: 97, z: 96 }); let low = g.sh; run(w, 12, () => { rich(w); low = Math.min(low, g.sh); });
  assert.equal(m.hp, m.def.hp); assert.equal(g.hp, g.def.hp); assert.ok(low < g.def.shield.max, 'the dome paid for it');
});
test('tanks drive in under a shield and kill the generator', () => { const { w, g } = dome(), ts = [0, 1, 2].map(i => add(w, 'a_tank', 0, 93, 92 + i * 4)); for (const t of ts) w.command(0, { c: 'attack', u: [t.id], id: g.id, x: g.x, z: g.z }); run(w, 15, () => { rich(w); return g.dead; }); assert.ok(g.dead); });
test('tanks sent from outside close in until the generator dies', () => { const { w, g } = dome(), ts = Array.from({ length: 8 }, (_, i) => add(w, 'a_tank', 0, 50 + i % 2 * 3, 88 + i * 2.5)); w.command(0, { c: 'attack', u: ts.map(t => t.id), id: g.id, x: g.x, z: g.z }); add(w, 'a_spy', 0, 90, 96); w.updateFog(0); w.command(0, { c: 'attack', u: ts.map(t => t.id), id: g.id, x: g.x, z: g.z }); assert.ok(run(w, 90, () => { rich(w); return g.dead; })); });
test('bombers fly over a shield and hit what is under it', () => { const { w, g } = dome(), b = [0, 1].map(i => add(w, 'a_bomber', 0, 60, 92 + i * 6)); w.command(0, { c: 'attack', u: b.map(u => u.id), x: g.x, z: g.z }); assert.ok(run(w, 60, () => { rich(w); return g.hp < g.def.hp; })); });
test('enough fire drops the shield, and it comes back', () => {
  const { w, g } = dome(), P = [0, 1, 2].map(i => add(w, 'a_plasma', 0, 50, 84 + i * 6)); g.sh = 600; for (const p of P) w.command(0, { c: 'attack', u: [p.id], x: 100, z: 96 }); assert.ok(run(w, 30, () => { rich(w); return g.down > 0; }), 'collapsed'); for (const p of P) w.kill(p, null, 'cancel');
  run(w, 20, () => rich(w)); assert.ok(g.up && g.sh > 1000);
});
test('a shield without power is no shield', () => { const { w, g } = dome(); w.units.find(u => u.def.key === 'fusion').hp = 0; w.kill(w.units.find(u => u.def.key === 'fusion'), null, 'cancel'); w.players[1].eStore = 100; run(w, 1, () => { w.players[1].energy = 0; }); assert.equal(g.up, false); });

test('a jump-jet walker goes over a cliff that stops everyone else', () => {
  const w = field(4, 90, 100), j = add(w, 'a_jumper', 0, 80, 96), l = add(w, 'a_light', 0, 80, 100); let top = 0; w.path.pass.fill(0); // rebuild passability for the made-up field
  const S = w.W; for (let z = 1; z < S - 1; z++) for (let x = 1; x < S - 1; x++) w.path.pass[z * S + x] = x === 89 || x === 100 ? 16 : 31; for (const c of [1, 2, 4, 8, 16]) for (let k = 0; k < S * S; k++) w.path.comp[c][k] = w.path.pass[k] & c ? (c === 16 ? 1 : k % S < 89 ? 1 : k % S < 100 ? 2 : 3) : 0;
  w.command(0, { c: 'move', u: [j.id], x: 95, z: 96 }); w.command(0, { c: 'move', u: [l.id], x: 95, z: 100 }); run(w, 12, () => { top = Math.max(top, j.y); }); assert.ok(Math.abs(j.x - 95) < 1.5 && j.y > 3.9, `${j.x} ${j.y}`); assert.ok(top > 4.5); assert.ok(l.x < 89);
  w.command(0, { c: 'move', u: [j.id], x: 110, z: 96 }); run(w, 15); assert.ok(Math.abs(j.x - 110) < 1.5 && j.y < 0.5, 'and down the far side');
});
test('jump-jet walkers cross every real map to the enemy base without getting stuck', () => {
  for (const map of ['greenhaven', 'mesas', 'metalheart', 'crucible']) { const w = mk({ map, comEnds: false }), [a, b] = w.players, js = [0, 1, 2].map(i => still(add(w, 'a_jumper', 0, a.sx + 4 + i * 2, a.sz + 5))); com(w, 1).fire = 0; w.command(0, { c: 'move', u: js.map(j => j.id), x: b.sx, z: b.sz - 6 }); run(w, 160, () => js.every(j => !j.orders.length && !j.jmp)); for (const j of js) { assert.ok(Math.hypot(j.x - b.sx, j.z - b.sz) < 14, `${map}: ${j.x | 0},${j.z | 0}`); assert.ok(w.path.pass[Math.floor(j.z) * w.W + Math.floor(j.x)] & 1, 'standing on level ground'); } }
});

test('a transport carries units over, and they arrive whole', () => {
  const w = field(8, 90, 100), c = add(w, 'a_lifter', 0, 60, 96), us = ['a_light', 'a_light', 'a_tank'].map((d, i) => add(w, d, 0, 66 + i * 3, 100)); w.command(0, { c: 'load', u: [c.id, ...us.map(u => u.id)] }); assert.ok(run(w, 40, () => c.cargo.length === 3), `${c.cargo.length} aboard`);
  assert.equal(w.vis(1, us[0]), 0); w.command(0, { c: 'move', u: [us[0].id], x: 20, z: 20 }); assert.equal(us[0].orders.length, 0, 'passengers take no orders');
  w.command(0, { c: 'unload', u: [c.id], x: 120, z: 96 }); assert.ok(run(w, 40, () => !c.cargo.length)); for (const u of us) { assert.ok(!u.in && !u.dead && u.y === 0 && Math.hypot(u.x - 120, u.z - 96) < 9); } w.command(0, { c: 'move', u: us.map(u => u.id), x: 130, z: 96 }); run(w, 12); assert.ok(us.every(u => Math.abs(u.x - 130) < 5));
});
test('a transport takes six walkers and no more', () => { const w = field(0), c = add(w, 'a_lifter', 0, 60, 96), us = Array.from({ length: 8 }, (_, i) => add(w, 'a_light', 0, 62 + i * 2, 100)); w.command(0, { c: 'load', u: [c.id, ...us.map(u => u.id)] }); run(w, 60); assert.equal(c.cargo.length, 6); assert.equal(w.room(c), 0); });
test('passengers die with a transport shot down, and walk off one caught on the ground', () => {
  for (const up of [true, false]) { const w = field(0), c = add(w, 'a_lifter', 0, 60, 96), u = add(w, 'a_tank', 0, 62, 96); w.command(0, { c: 'load', id: c.id, u: [u.id] }); assert.ok(run(w, 20, () => c.cargo.length)); if (up) { w.command(0, { c: 'move', u: [c.id], x: 90, z: 96 }); run(w, 2); } else run(w, 6); assert.equal(!!c.flying, up); w.damage(c, 9999, null, 1); assert.ok(c.dead); assert.equal(u.dead, up); run(w, 1); assert.equal(w.byId.has(u.id), !up); }
});

test('land mines stay hidden until somebody looks, and go off under tanks', () => {
  const w = field(0), m = add(w, 'a_trap', 0, 70.5, 96.5), t = still(add(w, 'd_tank', 1, 82, 96.5)); run(w, 0.5); assert.equal(w.vis(1, m), 0); const own = still(add(w, 'a_tank', 0, 60, 96.5)); w.command(0, { c: 'move', u: [own.id], x: 70.5, z: 96.5 }); run(w, 5); assert.ok(!m.dead, 'ours may cross'); w.command(0, { c: 'move', u: [own.id], x: 50, z: 80 }); run(w, 6);
  const s = still(add(w, 'd_scout', 1, 70, 104)); run(w, 0.5); assert.equal(w.vis(1, m), 2, 'a scout finds it'); w.kill(s, null, 'cancel'); w.command(1, { c: 'move', u: [t.id], x: 60, z: 96.5 }); run(w, 8); assert.ok(m.dead); assert.ok(t.hp < t.def.hp - 350 && !t.dead);
});
test('a minelayer lays a row on a ramp', () => { const w = mk({ comEnds: false }), r = w.map.ramps[0], u = add(w, 'a_layer', 0, r.x, r.z); for (let i = -1; i < 2; i++) w.command(0, { c: 'build', d: 'a_trap', u: [u.id], x: r.x + i * 3, z: r.z, q: 1 }); assert.ok(u.orders.length >= 2, 'ramps can be mined'); const n = u.orders.length; run(w, 30, () => rich(w)); assert.equal(w.units.filter(q => q.def.trap && q.prog >= 1).length, n); });
test('mines alone do not keep a beaten player in the game', () => { const w = mk({ comEnds: false }); add(w, 'd_trap', 1, 60.5, 60.5); w.kill(com(w, 1), null, 'dead'); run(w, 1); assert.equal(w.players[1].alive, false); });

test('a submarine is seen only on sonar, or just after firing', () => {
  const w = sea(), s = still(add(w, 'd_sub', 1, 100, 96)), c = still(add(w, 'a_cruiser', 0, 90, 96)); run(w, 1); assert.equal(w.vis(0, s), 0); s.fire = 2; run(w, 3); assert.ok(c.hp < c.def.hp, 'hit'); let seen = false; run(w, 5, () => { seen = seen || w.vis(0, s) === 2; }); assert.ok(seen); s.fire = 0; run(w, 5); assert.equal(w.vis(0, s), 0); assert.equal(w.canHit(DEFS.a_cruiser.weapons[0], s), false);
  const b = add(w, 'a_sonar', 0, 80, 96); power(w, 0, 20, 30); run(w, 1, () => rich(w)); assert.ok(b.on && w.vis(0, s) > 0);
});
test('destroyers hunt and sink submarines', () => { const w = sea(), s = add(w, 'd_sub', 1, 112, 96), d = add(w, 'a_destroyer', 0, 92, 96); assert.ok(run(w, 60, () => s.dead)); assert.ok(!d.dead); });
test('torpedoes stop at the shore', () => { const w = sea(), s = add(w, 'd_sub', 1, 100, 96); for (let z = 0; z < w.map.N; z++) for (let x = 92; x < 95; x++) w.map.heights[z * w.map.N + x] = w.map.water + 2; assert.equal(w.clear(s, s.def.weapons[0], 85, 0, 96), false); assert.equal(w.clear(s, s.def.weapons[0], 110, 0, 96), true); });

test('a salvage walker revives an enemy wreck as its own', () => {
  const w = field(0), t = add(w, 'd_heavytank', 1, 80, 96), s = add(w, 'a_salvager', 0, 70, 96); power(w, 0, 30, 60); w.damage(t, t.hp + 10, null, 0); run(w, 0.2); const f = [...w.features.values()].find(f => revivable(f)); assert.ok(f); w.command(0, { c: 'revive', u: [s.id], id: f.id }); let got = null; assert.ok(run(w, 200, () => { rich(w); w.players[0].eStore = 5000; w.players[0].energy = 4000; return got = w.units.find(u => u.def.key === 'heavytank' && !u.dead); })); assert.equal(got.owner, 0); assert.ok(got.hp < got.def.hp && got.hp > 0); assert.ok(!w.features.has(f.id));
});
test('a battle with every new machine survives saving', () => {
  const w = field(0), c = add(w, 'a_lifter', 0, 60, 96), t = add(w, 'a_tank', 0, 62, 96); power(w, 0, 30, 60); add(w, 'a_shield', 0, 50.5, 90.5); add(w, 'a_trap', 0, 70.5, 90.5); w.command(0, { c: 'load', id: c.id, u: [t.id] }); run(w, 15); assert.equal(c.cargo.length, 1); const s = freeze(w), r = thaw(structuredClone(s)); r.map = w.map; r.fh = w.fh; assert.equal(r.hash(), w.hash()); for (const q of [w, r]) { q.command(0, { c: 'unload', u: [c.id], x: 90, z: 96 }); run(q, 20); } assert.equal(r.hash(), w.hash()); assert.equal(r.byId.get(c.id).cargo.length, 0);
});

test('your own Commander cannot be recycled by your builders', () => { const w = mk(), c = w.byId.get(w.players[0].com), b = add(w, 'a_wcon', 0, c.x + 4, c.z); w.command(0, { c: 'reclaim', u: [b.id], id: c.id }); assert.equal(b.orders.length, 0); });
test('a Commander\'s death says who did it and how', () => {
  const end = f => { const w = mk(), c = w.byId.get(w.players[0].com); f(w, c); return w.ev.find(e => e.t === 'comdead'); };
  let e = end((w, c) => w.damage(c, 99999, add(w, 'd_tank', 1, c.x + 5, c.z))); assert.deepEqual([e.owner, e.by, e.src, e.how], [0, 1, 'd_tank', 'dead']);
  e = end((w, c) => w.kill(c, null, 'selfd')); assert.deepEqual([e.by, e.src, e.how], [-1, '', 'selfd']);
  e = end((w, c) => { const t = add(w, 'a_lifter', 0, c.x, c.z); w.board(t, c); t.flying = true; w.damage(t, 99999, add(w, 'd_aa', 1, c.x + 9, c.z)); }); assert.deepEqual([e.by, e.src, e.how], [1, 'd_aa', 'cargo']);
});
test('killing a Commander never costs you your own', () => {
  for (const n of [2, 3]) { const w = mk({ map: n > 2 ? 'mesas' : 'greenhaven', players: Array.from({ length: n }, (_, i) => ({ name: 'P' + i, faction: i % 2 ? 'd' : 'a', team: i, start: i })) }), me = com(w, 0), foe = com(w, 1); me.fire = foe.fire = 0; me.hp = me.def.hp * 0.3; me.x = me.px = foe.x + 4; me.z = me.pz = foe.z;
    for (let i = 0; i < 8; i++) add(w, 'd_solar', 1, foe.x + 4 + (i % 4 - 1.5) * 4, foe.z + 4 + Math.floor(i / 4) * 4); w.step(); w.damage(foe, 99999, me, 0, true); assert.ok(foe.dead && !me.dead); run(w, 6); assert.ok(!me.dead && w.players[0].alive, `${n} players`); if (n === 2) assert.equal(w.over.team, 0); }
});
test('once a battle is won, losing your Commander does not undo it', () => { const w = mk(); w.kill(com(w, 1), 0, 'dead'); assert.equal(w.over.team, 0); w.kill(com(w, 0), 1, 'dead'); run(w, 2); assert.equal(w.over.team, 0); assert.ok(w.players[0].alive); });
