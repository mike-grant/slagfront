import test from 'node:test'; import assert from 'node:assert/strict'; import { World } from '../src/sim/world.js'; import { LocalSession, ReplaySession, Tape } from '../src/net/session.js'; import { freeze, thaw } from '../src/save.js';
test('a replay is the battle itself, orders and all, and can be watched twice', () => {
  const s = new LocalSession({ map: 'metalheart', seed: 8, comEnds: true, players: [{ name: 'You', faction: 'a', team: 0 }, { name: 'Foe', faction: 'd', team: 1, ai: 'hard' }] }), w = s.world, t = s.tape = new Tape(), c = w.byId.get(w.players[0].com);
  const play = (x, n) => { for (let i = 0; i < n; i++) x.update(1 / 20, () => {}); }; t.snap(w.tick, freeze(w));
  for (let i = 0; i < 24; i++) { s.send({ c: 'move', u: [c.id], x: c.x + (i % 2 ? 9 : -7), z: c.z + i % 5 }); play(s, 150); if (i % 4 === 3) t.snap(w.tick, freeze(w)); }
  const from = t.snaps[0].tick; assert.ok(w.tick - from >= 1200 && w.tick - from <= 2400, `${w.tick - from} ticks kept`); assert.ok(t.orders.length && t.orders.every(o => o[0] > from), 'older orders dropped');
  const e = { me: 0, end: w.tick, orders: t.orders, world: t.snaps[0].world }, h = w.hash();
  for (let k = 0; k < 2; k++) { const r = new ReplaySession(e, thaw(structuredClone(e.world))); r.send({ c: 'stop', u: [c.id] }); while (r.world.tick < e.end) play(r, 1); assert.equal(r.world.hash(), h, `viewing ${k + 1}`); let done = false; r.ended = () => { done = true; }; play(r, 200); assert.ok(done && r.paused); }
});
